/**
 * @file ide-compiler.js
 * Static "compiler" for Unit1.pas: parses the unit, then checks identifiers, units, types, parameters,
 * class/handler consistency and the DFM event links, producing Delphi-2010-style messages
 * (`[DCC Error] Unit1.pas(23): E2003 Undeclared identifier: 'Edit1'`). It never runs learner code.
 *
 * Fidelity rules mirrored from DCC32:
 *  - types are static (an Integer cannot receive a Real; Caption needs a string);
 *  - a symbol is only visible if its unit is in the uses clause (Math for Power/RandomRange, Graphics for clRed…);
 *  - components are fields of the form class, so a stand-alone procedure cannot see them;
 *  - a handler prototype needs a body (E2065) and a DFM event link needs a method (simulator "[IDE Link]" row).
 * Hints/warnings (H2164, H2077, W1035, W1036) never block Run. Parse errors stop analysis (as the parser cannot recover).
 */
import { parseUnit, PascalError, ERR } from "./pascal-engine.js";
import { CLASSES, ENUMS, COLOR_NAMES, GLOBAL_CONSTS, ROUTINES, findProp, findMethod, findRoutine, classByName, isSubclass } from "./vcl-catalog.js";
import { MESSAGES, formatMessage, renderMessage } from "./dcc-messages.js";

/** @typedef {{severity:"error"|"warning"|"hint", code:string, internal:string, text:string, line:number}} CompilerMessage */
/**
 * @typedef {Object} CompileResult
 * @property {CompilerMessage[]} messages  Sorted by line.
 * @property {number} errorCount @property {number} warningCount @property {number} hintCount
 * @property {boolean} ok  True when there are no errors (Run is allowed).
 * @property {string[]} codes  Distinct DCC codes (and "LINK") present.
 * @property {string[]} internalCodes  Distinct internal ERR_/WARN_/HINT_ codes (analytics).
 * @property {(c:string)=>boolean} hasCode
 * @property {string[]} lines  Messages rendered as Delphi text.
 * @property {string} summary
 * @property {boolean} [internalError] The analyser itself failed; only parse errors were enforced.
 */

const INT_TYPES = ["Integer", "LongInt", "SmallInt", "Byte", "Word", "Cardinal", "Int64", "ShortInt", "LongWord"];
const REAL_TYPES = ["Real", "Double", "Extended", "Single", "Currency"];
const CANON = Object.fromEntries([...INT_TYPES, ...REAL_TYPES, "String", "Char", "Boolean", "TColor", "Variant", "AnsiString"].map((t) => [t.toLowerCase(), t]));
const isInt = (t) => INT_TYPES.includes(t);
const isReal = (t) => REAL_TYPES.includes(t);
const isNum = (t) => isInt(t) || isReal(t);
const isArr = (t) => typeof t === "object" && t?.array;
const isSet = (t) => typeof t === "string" && t.startsWith("set of ");
const isEnum = (t) => typeof t === "string" && !!ENUMS[t];
const isOrdinal = (t) => isInt(t) || t === "Char" || t === "Boolean" || isEnum(t) || t === "TColor";
const isStrLike = (t) => t === "String" || t === "AnsiString" || t === "Char";
const UNKNOWN = "Unknown";
const isUnknown = (t) => t === UNKNOWN;
/** How a type is printed in E2010 (Delphi prints `string` in lower case). */
const show = (t) => (isArr(t) ? "array" : t === "String" || t === "AnsiString" ? "string" : String(t));

/** Variable/parameter/constant record in a scope. */
class Sym { constructor(raw, type, kind, line, extra = {}) { Object.assign(this, { raw, type, kind, line, read: false, written: false, local: false, warned: false }, extra); } }

class Scope {
  /** @param {Scope|null} parent */
  constructor(parent = null) { this.parent = parent; this.map = new Map(); }
  get(n) { for (let s = this; s; s = s.parent) { const v = s.map.get(n); if (v) return v; } return null; }
  has(n) { return this.map.has(n); }
  set(n, v) { this.map.set(n, v); return v; }
}

class Compiler {
  /** @param {{form:Record<string,any>, components:Record<string,any>[], unitCode:string}} snap @param {{loose?:boolean}} opts */
  constructor(snap, opts) {
    this.snap = snap; this.opts = opts;
    /** @type {CompilerMessage[]} */ this.messages = [];
    this.design = { form: snap.form, components: snap.components };
    this.comps = new Map(snap.components.map((c) => [c.name.toLowerCase(), c]));
    this.enumConsts = new Map();
    for (const [en, d] of Object.entries(ENUMS)) for (const v of d.values) this.enumConsts.set(v.toLowerCase(), { raw: v, type: en, unit: d.unit });
    for (const c of COLOR_NAMES) this.enumConsts.set(c.toLowerCase(), { raw: c, type: "TColor", unit: "Graphics" });
  }

  /* ───────────── messages ───────────── */
  /** @param {string} code @param {number} line @param {string[]} [args] @param {string} [internal] */
  report(code, line, args = [], internal) {
    const def = MESSAGES[code];
    this.messages.push({ severity: def.severity, code, internal: internal ?? def.internal, text: formatMessage(code, ...args), line: line || 1 });
  }

  /** Is `unit` visible (listed in uses, or System)? Loose mode (no class in the unit) accepts everything. */
  hasUnit(unit) { return this.loose || unit === "System" || this.usesSet.has(unit.toLowerCase()); }

  /* ───────────── entry ───────────── */
  run() {
    let unit;
    try { unit = parseUnit(this.snap.unitCode); } catch (e) { if (e instanceof PascalError) { this.parseError(e); return this.finish(); } throw e; }
    this.unit = unit;
    this.loose = this.opts.loose ?? unit.classes.length === 0;
    this.usesSet = new Set(unit.uses.map((u) => u.name.toLowerCase().replace(/^.*\./, "")));
    this.unitClasses = new Map(unit.classes.map((c) => [c.name, c]));
    this.formClass = unit.classes.find((c) => (c.ancestor ?? "").toLowerCase() === "tform") ?? null;
    this.formClassName = this.formClass?.rawName ?? `T${this.snap.form.name}`;
    this.globals = new Scope(null);
    this.declareGlobals();
    this.checkClasses();
    for (const r of unit.routineList) this.analyzeRoutine(r);
    this.checkLinks();
    return this.finish();
  }

  finish() {
    const rank = { error: 0, warning: 1, hint: 2 };
    this.messages.sort((a, b) => a.line - b.line || rank[a.severity] - rank[b.severity]);
    const count = (s) => this.messages.filter((m) => m.severity === s).length;
    const errorCount = count("error"), warningCount = count("warning"), hintCount = count("hint");
    const codes = [...new Set(this.messages.map((m) => m.code))], internalCodes = [...new Set(this.messages.map((m) => m.internal))];
    return {
      messages: this.messages, errorCount, warningCount, hintCount, ok: errorCount === 0, codes, internalCodes,
      hasCode: (c) => codes.includes(c), lines: this.messages.map((m) => renderMessage(m)),
      summary: `${errorCount} error${errorCount === 1 ? "" : "s"}, ${warningCount} warning${warningCount === 1 ? "" : "s"}, ${hintCount} hint${hintCount === 1 ? "" : "s"}`
    };
  }

  /* ───────────── parse errors → E2029 & friends ───────────── */
  /** @param {PascalError} e */
  parseError(e) {
    const found = (t) => !t ? "" : t.t === "id" ? `identifier '${t.raw}'` : t.t === "kw" ? `'${String(t.raw ?? t.v).toUpperCase()}'` : t.t === "eof" ? "end of file" : t.t === "num" ? `numeric constant '${t.v}'` : t.t === "str" ? "string constant" : `'${t.v}'`;
    const m = /^(.+?) expected but /.exec(e.message);
    if (e.code === ERR.ASSIGN_EQ) { this.messages.push({ severity: "error", code: "E2029", internal: ERR.ASSIGN_EQ, text: "':=' expected but '=' found", line: e.line }); return; }
    if (/Unterminated string/i.test(e.message)) { this.report("E2052", e.line); return; }
    if (/Illegal character/i.test(e.message)) { this.report("E2282", e.line, [/'(.)'/.exec(e.message)?.[1] ?? "?"]); return; }
    const text = m && e.token ? `${m[1]} expected but ${found(e.token)} found` : e.message;
    this.messages.push({ severity: "error", code: "E2029", internal: e.code === ERR.MISSING_BEGIN_END ? ERR.MISSING_BEGIN_END : "ERR_SYNTAX", text, line: e.line });
  }

  /* ───────────── types ───────────── */
  /**
   * Resolves a parsed type spec. Reports E2003 for unknown names unless `quiet`.
   * @returns {any} type string/object or UNKNOWN
   */
  resolveType(spec, line, quiet = false) {
    if (!spec) return UNKNOWN;
    if (spec.kind === "array") return { array: true, dims: spec.dims.length, elem: this.resolveType(spec.elem, line, quiet) };
    const lower = spec.name, raw = spec.raw ?? spec.name;
    if (CANON[lower]) return CANON[lower];
    if (lower === "string" || lower === "ansistring" || lower === "widestring") return "String";
    if (this.unit.types.has(spec.name) && this.unit.types.get(spec.name) !== spec) return this.resolveType(this.unit.types.get(spec.name), line, quiet);
    const uc = [...this.unitClasses.values()].find((c) => c.name === lower);
    if (uc) return uc.rawName;
    const cc = classByName(raw);
    if (cc) { if (!this.hasUnit(cc.unit)) { if (!quiet) this.report("E2003", spec.line ?? line, [raw]); return UNKNOWN; } return cc.name; }
    const en = Object.keys(ENUMS).find((e) => e.toLowerCase() === lower);
    if (en) { if (!this.hasUnit(ENUMS[en].unit)) { if (!quiet) this.report("E2003", spec.line ?? line, [raw]); return UNKNOWN; } return en; }
    if (lower === "tfontstyles") return "set of TFontStyle";
    if (!quiet) this.report("E2003", spec.line ?? line, [raw]);
    return UNKNOWN;
  }

  /** Class definition for a type name: unit class or catalogue class. */
  classOf(t) { return typeof t === "string" ? (this.unitClasses.get(t.toLowerCase()) ?? null) : null; }
  isClassType(t) { return typeof t === "string" && (!!this.classOf(t) || !!CLASSES[t]); }

  /** Subclass test across unit classes and the catalogue. */
  isSub(a, b) {
    for (let guard = 0, n = a; n && guard < 20; guard++) {
      if (String(n).toLowerCase() === String(b).toLowerCase()) return true;
      const uc = this.classOf(n);
      if (uc) { n = uc.ancestor; continue; }
      return isSubclass(n, classByName(b)?.name ?? b);
    }
    return false;
  }

  /** Can a value of type `s` be stored in a `t`? */
  assignable(t, s) {
    if (isUnknown(t) || isUnknown(s)) return true;
    if (isArr(t) || isArr(s)) return isArr(t) && isArr(s) && t.dims === s.dims && this.assignable(t.elem, s.elem);
    if (t === s) return true;
    if (isReal(t)) return isNum(s);
    if (isInt(t)) return isInt(s) || s === "TColor";
    if (t === "TColor") return isInt(s);
    if (t === "String" || t === "AnsiString") return isStrLike(s);
    if (s === "Pointer") return this.isClassType(t);
    if (isSet(t) && isSet(s)) return t === s || s === "set of ?";
    if (this.isClassType(t) && this.isClassType(s)) return this.isSub(s, t);
    return false;
  }

  /* ───────────── declarations ───────────── */
  declareGlobals() {
    for (const d of this.unit.globals) for (const n of d.names) {
      const rn = d.rawNames?.[n] ?? n;
      if (this.globals.has(n)) this.report("E2004", d.line, [rn]);
      this.globals.set(n, new Sym(rn, this.resolveType(d.type, d.line), "var", d.line, { global: true, written: true, read: true }));
    }
    for (const c of this.unit.consts) this.globals.set(c.name, new Sym(c.name, c.type ? this.resolveType(c.type, c.line) : this.constType(c.expr), "const", c.line, { global: true, written: true, read: true }));
  }

  constType(e) {
    if (e.kind === "lit") return typeof e.v === "number" ? (e.isReal ? "Extended" : "Integer") : typeof e.v === "boolean" ? "Boolean" : e.v === null ? "Pointer" : e.v.length === 1 ? "Char" : "String";
    if (e.kind === "un") return this.constType(e.e);
    return UNKNOWN;
  }

  checkClasses() {
    if (this.loose) return;
    for (const c of this.unit.classes) {
      const seen = new Set();
      for (const f of c.fields) {
        if (seen.has(f.name)) this.report("E2004", f.line, [f.rawName]); seen.add(f.name);
        this.resolveType(f.type, f.line);
      }
      if (c.ancestor && !classByName(c.ancestor) && !this.classOf(c.ancestor)) this.report("E2003", c.line, [c.ancestor]);
      else if (c.ancestor) { const a = classByName(c.ancestor); if (a && !this.hasUnit(a.unit)) this.report("E2003", c.line, [c.ancestor]); }
      for (const m of c.methods) {
        const impl = this.unit.routineList.find((r) => r.owner === c.name && r.name === m.name);
        if (!impl) this.report("E2065", m.line, [`${c.rawName}.${m.rawName}`]);
      }
    }
  }

  /** DFM event links: every handler named in the design must exist as a method of the form class. */
  checkLinks() {
    if (this.loose) return;
    const cls = this.formClass, fc = this.formClassName;
    const has = (h) => !!cls?.methods.some((m) => m.name === h.toLowerCase()) || this.unit.routineList.some((r) => r.owner === cls?.name && r.name === h.toLowerCase());
    const line = cls?.line ?? 1;
    const targets = [[this.snap.form, this.snap.form.name], ...this.snap.components.map((c) => [c, c.name])];
    for (const [t, name] of targets) for (const [ev, h] of Object.entries(t.events ?? {})) if (h && !has(h)) this.report("LINK", line, [name, ev, h, fc]);
  }

  /* ───────────── routines ───────────── */
  /** @param {any} r */
  analyzeRoutine(r) {
    const owner = r.owner ? this.unitClasses.get(r.owner) : null;
    if (r.owner && !this.loose) {
      if (!owner) { this.report("E2003", r.line, [r.rawOwner]); return; }
      if (!owner.methods.some((m) => m.name === r.name)) this.report("E2003", r.line, [r.rawName]);
    }
    this.ctx = { r, owner: owner ?? (r.owner ? null : null), isMethod: !!r.owner, loopVars: new Set(), fnName: r.name };
    const scope = new Scope(this.globals);
    for (const p of r.params) { if (scope.has(p.name)) this.report("E2004", r.line, [p.name]); scope.set(p.name, new Sym(p.name, this.resolveType(p.type, r.line), "param", r.line, { written: true, read: true, byRef: p.byRef })); }
    const locals = [];
    for (const d of r.locals) for (const n of d.names) {
      if (scope.has(n)) this.report("E2004", d.line, [n]);
      const sym = scope.set(n, new Sym(n, this.resolveType(d.type, d.line), "var", d.line, { local: true, written: !!d.init }));
      sym.raw = d.rawNames?.[n] ?? n; locals.push(sym);
    }
    for (const c of r.consts) scope.set(c.name, new Sym(c.name, c.type ? this.resolveType(c.type, c.line) : this.constType(c.expr), "const", c.line, { written: true, read: true }));
    this.resultSym = null;
    if (r.isFn) { this.resultSym = scope.set("result", new Sym("Result", this.resolveType(r.returnType, r.line), "result", r.line)); }
    this.fnAssigned = false;
    this.stmt(r.body, scope);
    for (const s of locals) {
      if (!s.read && !s.written) this.report("H2164", s.line, [this.rawLocal(s), r.rawOwner ? `${r.rawOwner}.${r.rawName}` : r.rawName]);
      else if (s.written && !s.read && !s.noDead) this.report("H2077", s.line, [this.rawLocal(s)]);
    }
    if (r.isFn && !this.fnAssigned && !this.resultSym.written) this.report("W1035", r.line, [r.rawName]);
  }
  rawLocal(s) { return this.rawNameOf?.(s) ?? s.raw; }

  /* ───────────── statements ───────────── */
  stmt(s, scope) {
    if (!s) return;
    switch (s.kind) {
      case "block": for (const x of s.stmts) this.stmt(x, scope); return;
      case "empty": case "exit": case "break": case "continue": return;
      case "assign": {
        const rt = this.expr(s.expr, scope);                   // right side first: `i := i + 1` reads i before it is assigned
        const target = this.designator(s.target, scope, "write");
        if (!target.error && !target.noType && !this.assignable(target.type, rt)) this.report("E2010", s.line, [show(target.type), show(rt)]);
        return;
      }
      case "call": this.designator(s.target, scope, "stmt"); return;
      case "if": this.cond(s.cond, scope); this.stmt(s.then, scope); if (s.els) this.stmt(s.els, scope); return;
      case "while": this.cond(s.cond, scope); this.stmt(s.body, scope); return;
      case "repeat": for (const x of s.body) this.stmt(x, scope); this.cond(s.cond, scope); return;
      case "for": {
        const v = this.designator(s.v, scope, "loop");
        if (!isUnknown(v.type) && !isOrdinal(v.type) || isReal(v.type)) this.report("E2001", s.line);
        for (const b of [s.from, s.to]) { const bt = this.expr(b, scope); if (!v.error && !isOrdinal(v.type) ? false : !this.assignable(v.type, bt) && !isUnknown(bt)) this.report("E2010", s.line, [show(v.type), show(bt)]); }
        const name = s.v.parts[0].name; this.ctx.loopVars.add(name); this.stmt(s.body, scope); this.ctx.loopVars.delete(name); return;
      }
      case "case": {
        const t = this.expr(s.expr, scope);
        if (!isUnknown(t) && !isOrdinal(t)) this.report("E2001", s.line);
        for (const arm of s.arms) {
          for (const l of arm.labels) for (const e of [l.lo, l.hi].filter(Boolean)) { const lt = this.expr(e, scope); if (!isUnknown(t) && !this.assignable(t, lt)) this.report("E2010", e.line ?? s.line, [show(t), show(lt)]); }
          this.stmt(arm.body, scope);
        }
        if (s.els) this.stmt(s.els, scope); return;
      }
      case "try": for (const x of s.body) this.stmt(x, scope); for (const x of s.handler ?? []) this.stmt(x, scope); for (const x of s.fin ?? []) this.stmt(x, scope); return;
      default: return;
    }
  }

  cond(e, scope) { const t = this.expr(e, scope); if (!isUnknown(t) && t !== "Boolean") this.report("E2010", e.line ?? 0, ["Boolean", show(t)]); }

  /* ───────────── expressions ───────────── */
  /** @returns {any} type */
  expr(e, scope) {
    switch (e.kind) {
      case "lit": return this.constType(e);
      case "set": { let el = "?"; for (const it of e.items) { const lt = this.expr(it.lo, scope); if (it.hi) this.expr(it.hi, scope); if (el === "?") el = lt === "Char" ? "Char" : lt; } return `set of ${el}`; }
      case "un": {
        const t = this.expr(e.e, scope);
        if (e.op === "not") { if (isUnknown(t) || t === "Boolean" || isInt(t)) return t; this.report("E2015", e.line ?? 0); return UNKNOWN; }
        if (isUnknown(t) || isNum(t)) return t;
        this.report("E2015", e.line ?? 0); return UNKNOWN;
      }
      case "cast": { this.expr(e.e, scope); const c = classByName(e.cls); if (!c) { this.report("E2003", e.line ?? 0, [e.cls]); return UNKNOWN; } return c.name; }
      case "is": this.expr(e.e, scope); return "Boolean";
      case "bin": return this.binary(e, scope);
      case "designator": { const r = this.designator(e, scope, "read"); if (r.isProc) return UNKNOWN; return r.type; }
      default: return UNKNOWN;
    }
  }

  binary(e, scope) {
    const lt = this.expr(e.l, scope), rt = this.expr(e.r, scope), op = e.op, line = e.line ?? 0;
    if (isUnknown(lt) || isUnknown(rt)) return ["=", "<>", "<", "<=", ">", ">=", "in"].includes(op) ? "Boolean" : UNKNOWN;
    const bad = () => { this.report("E2010", line, [show(lt), show(rt)]); return UNKNOWN; };
    const notApplicable = () => { this.report("E2015", line); return UNKNOWN; };
    const promote = () => (isReal(lt) || isReal(rt) || op === "/" ? (isReal(lt) ? lt : isReal(rt) ? rt : "Extended") : "Integer");
    switch (op) {
      case "+": if (isNum(lt) && isNum(rt)) return promote(); if (isStrLike(lt) && isStrLike(rt)) return "String"; if (isSet(lt) && isSet(rt)) return lt;
        return (isNum(lt) && isStrLike(rt)) || (isStrLike(lt) && isNum(rt)) ? bad() : notApplicable();
      case "-": case "*": if (isNum(lt) && isNum(rt)) return promote(); if (isSet(lt) && isSet(rt)) return lt;
        return (isNum(lt) && isStrLike(rt)) || (isStrLike(lt) && isNum(rt)) ? bad() : notApplicable();
      case "/": return isNum(lt) && isNum(rt) ? "Extended" : (isNum(lt) && isStrLike(rt)) || (isStrLike(lt) && isNum(rt)) ? bad() : notApplicable();
      case "div": case "mod": case "shl": case "shr": return isInt(lt) && isInt(rt) ? "Integer" : (isNum(lt) && isNum(rt)) ? notApplicable() : bad();
      case "and": case "or": case "xor": return lt === "Boolean" && rt === "Boolean" ? "Boolean" : isInt(lt) && isInt(rt) ? "Integer" : bad();
      case "=": case "<>": case "<": case "<=": case ">": case ">=":
        if ((isNum(lt) && isNum(rt)) || (isStrLike(lt) && isStrLike(rt)) || lt === rt || (this.isClassType(lt) && this.isClassType(rt)) || (lt === "TColor" && isInt(rt)) || (isInt(lt) && rt === "TColor")) return "Boolean";
        bad(); return "Boolean";
      case "in": if (!isSet(rt)) { this.report("E2010", line, [show(lt), show(rt)]); } return "Boolean";
      default: return UNKNOWN;
    }
  }

  /* ───────────── designators (identifiers, members, calls) ───────────── */
  /**
   * Resolves `a.b[c](d)`. mode: "read" | "write" | "stmt" | "loop" | "ref" (var argument).
   * @returns {{type:any, error?:boolean, isProc?:boolean, noType?:boolean}}
   */
  designator(des, scope, mode) {
    const parts = des.parts, head = parts[0], line = des.line ?? 0;
    const single = parts.length === 1;
    let cur = this.head(head, parts[1], scope, mode, line, single);
    if (cur.error) { this.walkArgs(parts, scope); return { type: UNKNOWN, error: true }; }
    let i = cur.consumed ?? 1;
    for (; i < parts.length; i++) {
      const p = parts[i];
      if (p.op === "member") {
        if (cur.proc) { this.walkArgs(parts.slice(i), scope); return { type: UNKNOWN, error: true }; }
        const m = this.member(cur.type, p, line);
        if (m.error) { this.walkArgs(parts.slice(i + 1), scope); return { type: UNKNOWN, error: true }; }
        cur = m;
        if (m.kind === "method") {
          const callPart = parts[i + 1]?.op === "call" ? parts[i + 1] : null;
          this.checkArgs(m.params.map((t) => ({ t })), callPart?.args ?? [], scope, m.name, line, m.min);
          cur = { type: m.returns ?? "void", proc: !m.returns, kind: "call" };
          if (callPart) i++;
        }
      } else if (p.op === "index") {
        const idx = p.idx.map((x) => this.expr(x, scope));
        cur = this.indexInto(cur, idx, p, line);
        if (cur.error) return { type: UNKNOWN, error: true };
      } else if (p.op === "call") {
        this.walkArgs([p], scope); // call on a value (e.g. function result); not modelled
      }
    }
    if (cur.proc) return { type: "void", isProc: true };
    if (mode === "write" || mode === "loop" || mode === "ref") {
      if (cur.ro || cur.kind === "const" || cur.kind === "call") { this.report("E2064", line); return { type: cur.type, noType: true }; }
      if (single && cur.sym && this.ctx.loopVars.has(head.name) && mode === "write") this.report("E2081", line, [cur.sym.raw]);
    }
    return { type: cur.type, ref: cur };
  }

  walkArgs(parts, scope) { for (const p of parts) { if (p.op === "call") for (const a of p.args) this.expr(a, scope); if (p.op === "index") for (const a of p.idx) this.expr(a, scope); } }

  /** Resolve the first identifier. */
  head(head, next, scope, mode, line, single) {
    if (head.op === "expr") return { type: this.expr(head.e, scope), kind: "value" }; // (Sender as TButton).…
    const name = head.name, raw = head.raw ?? name;
    const call = next?.op === "call" ? next : null;
    // 1. locals / params / consts / Result
    const sym = scope.get(name);
    if (sym && !(sym.global && this.ctx.owner && this.formMember(raw))) {
      return this.useSym(sym, mode, single, line, name);
    }
    // function name inside its own body: assignment = Result, otherwise recursive call
    if (this.ctx.r.isFn && name === this.ctx.fnName) {
      if (mode === "write" && single) { this.fnAssigned = true; this.resultSym.written = true; return { type: this.resultSym.type, sym: this.resultSym, kind: "var" }; }
    }
    // 2. members of the form class (components, form properties, handlers)
    if (this.ctx.isMethod || this.loose) {
      const fm = this.formMember(raw);
      if (fm) {
        if (fm.kind === "method") { this.checkArgs(fm.params.map((t) => ({ t })), call?.args ?? [], scope, fm.name, line, fm.min); return { type: fm.returns ?? "void", proc: !fm.returns, kind: "call", consumed: call ? 2 : 1 }; }
        return fm;
      }
    }
    // 3. unit-level routines
    const ur = this.unit.routineList.find((r) => r.name === name && (!r.owner || this.loose || this.ctx.isMethod));
    if (ur) return this.callUserRoutine(ur, call, scope, line);
    // 4. constants (Pi, MaxInt, clRed, ffFixed, bkOK …)
    const gc = Object.entries(GLOBAL_CONSTS).find(([k]) => k.toLowerCase() === name);
    if (gc) return { type: gc[1].type, kind: "const" };
    const en = this.enumConsts.get(name);
    if (en) { if (!this.hasUnit(en.unit)) { this.report("E2003", line, [raw]); return { error: true }; } return { type: en.type, kind: "const" }; }
    // 5. RTL routines (unit must be in uses)
    const rt = findRoutine(raw);
    if (rt) {
      if (!this.hasUnit(rt.unit)) { this.report("E2003", line, [raw]); return { error: true }; }
      return this.callBuiltin(rt, call, scope, line);
    }
    // 6. typecast / class name
    const cc = classByName(raw);
    if (cc && call) { for (const a of call.args) this.expr(a, scope); if (!this.hasUnit(cc.unit)) { this.report("E2003", line, [raw]); return { error: true }; } return { type: cc.name, kind: "value", consumed: 2 }; }
    if (name === "self") return { type: this.formClassName, kind: "value" };
    // 7. the form variable (Form1) and other globals are in `scope` already; anything else is undeclared
    this.report("E2003", line, [raw]);
    return { error: true };
  }

  /** Form-class member by name (component field, TForm property/method, handler prototype). */
  formMember(raw) {
    const lower = raw.toLowerCase();
    const comp = this.comps.get(lower);
    if (comp) { const t = classByName(comp.type)?.name ?? comp.type; return { type: t, kind: "var", noRead: true }; }
    const uc = this.formClass;
    if (uc) {
      const f = uc.fields.find((x) => x.name === lower); if (f) return { type: this.resolveType(f.type, f.line, true), kind: "var" };
      const m = uc.methods.find((x) => x.name === lower); if (m) return { kind: "method", name: m.rawName, params: m.params.map((p) => this.resolveType(p.type, m.line, true)), returns: m.isFn ? this.resolveType(m.returnType, m.line, true) : null, min: m.params.length };
    }
    const ancestor = "TForm";
    const p = findProp(ancestor, raw); if (p) return { type: p.t, kind: "var", ro: p.ro, name: p.name, index: p.index };
    const me = findMethod(ancestor, raw); if (me) return { kind: "method", ...me };
    if (lower === this.snap.form.name.toLowerCase()) return { type: this.formClassName, kind: "var" };
    return null;
  }

  useSym(sym, mode, single, line, name) {
    if (mode === "read" || mode === "stmt" || !single) {
      if (sym.local && !sym.written && !sym.warned && (isNum(sym.type) || sym.type === "Boolean" || sym.type === "Char") && mode !== "write") { sym.warned = true; this.report("W1036", line, [sym.raw]); }
      sym.read = true;
      if (!single && (mode === "write" || mode === "ref")) sym.written = true;
    }
    if (mode === "ref") { sym.read = true; sym.written = true; }
    if (mode === "write" && single) { sym.written = true; if (sym.kind === "result") this.fnAssigned = true; }
    if (mode === "write" && !single) { sym.written = true; sym.read = true; }
    if (mode === "loop") { sym.written = true; sym.read = true; }
    return { type: sym.type, sym, kind: sym.kind === "const" ? "const" : "var" };
  }

  callUserRoutine(r, call, scope, line) {
    const params = r.params.map((p) => ({ t: this.resolveType(p.type, r.line, true), ref: p.byRef }));
    this.checkArgs(params, call?.args ?? [], scope, r.rawName, line, params.length);
    const rt = r.isFn ? this.resolveType(r.returnType, r.line, true) : null;
    return { type: rt ?? "void", proc: !r.isFn, kind: "call", consumed: call ? 2 : 1 };
  }

  callBuiltin(rt, call, scope, line) {
    const args = call?.args ?? [];
    const types = this.checkArgs(rt.params, args, scope, rt.name, line, rt.params.filter((p) => !p.opt).length, rt.overloaded);
    let ret = rt.returns ?? null;
    if (ret === "Same") ret = types.every(isInt) ? "Integer" : types.find(isReal) ?? "Extended";
    if (ret === "Random") ret = args.length ? "Integer" : "Extended";
    return { type: ret ?? "void", proc: rt.kind === "procedure", kind: "call", consumed: call ? 2 : 1 };
  }

  /** Checks argument count and types; returns the argument types. */
  checkArgs(params, args, scope, name, line, min = params.length, overloaded = false) {
    const types = args.map((a, i) => (params[i]?.ref && a.kind === "designator" ? this.designator(a, scope, "ref").type : this.expr(a, scope)));
    if (args.length < min) { this.report("E2035", line); return types; }
    if (args.length > params.length) { this.report("E2034", line); return types; }
    args.forEach((a, i) => {
      const p = params[i], t = types[i];
      if (isUnknown(t)) return;
      if (p.ref) {
        if (a.kind !== "designator") { this.report("E2036", line); return; }
        if (p.t !== "Ordinal" && p.t !== "Any" && !isUnknown(p.t) && t !== p.t && !(isReal(p.t) && isReal(t))) this.report("E2033", line);
        return;
      }
      const ok = p.t === "Number" ? isNum(t) : p.t === "Ordinal" ? isOrdinal(t) : p.t === "Any" ? true : p.t === "StrOrArray" ? (t === "String" || isArr(t) || t === "Char") : this.assignable(p.t, t);
      if (!ok) {
        if (overloaded) this.report("E2250", line, [name]);
        else this.report("E2010", line, [show(p.t === "Number" ? "Extended" : p.t === "Ordinal" ? "Integer" : p.t === "StrOrArray" ? "string" : p.t), show(t)]);
      }
    });
    return types;
  }

  /** Property / method / field of a class type. */
  member(type, part, line) {
    const raw = part.raw ?? part.name;
    if (!this.isClassType(type)) {
      if (isUnknown(type)) return { error: true };
      this.report("E2018", line); return { error: true };
    }
    // unit class: fields/methods first, then its catalogue ancestor
    const uc = this.classOf(type);
    if (uc) {
      const f = uc.fields.find((x) => x.name === part.name);
      if (f) return { type: this.resolveType(f.type, f.line, true), kind: "var" };
      const m = uc.methods.find((x) => x.name === part.name);
      if (m) return { kind: "method", name: m.rawName, params: m.params.map((p) => this.resolveType(p.type, m.line, true)), returns: m.isFn ? this.resolveType(m.returnType, m.line, true) : null, min: m.params.length };
      return this.member(uc.ancestor ? classByName(uc.ancestor)?.name ?? uc.ancestor : "TObject", part, line);
    }
    const p = findProp(type, raw);
    if (p) return { type: p.t, kind: "var", ro: p.ro, index: p.index, name: p.name, needsIndex: !!p.index };
    const m = findMethod(type, raw);
    if (m) return { kind: "method", ...m };
    this.report("E2003", line, [raw]);
    return { error: true };
  }

  indexInto(cur, idx, part, line) {
    const t = cur.type;
    if (cur.needsIndex) { // indexed property such as Cells[c, r] or Selected[i]
      if (idx.length !== cur.index.length) { this.report(idx.length < cur.index.length ? "E2035" : "E2034", line); return { error: true }; }
      idx.forEach((it, k) => { if (!isUnknown(it) && !this.assignable(cur.index[k], it)) this.report("E2010", line, [cur.index[k], show(it)]); });
      return { type: cur.type, kind: "var", ro: cur.ro };
    }
    if (t === "String" || t === "AnsiString") {
      if (idx.length !== 1) { this.report("E2034", line); return { error: true }; }
      if (!isUnknown(idx[0]) && !isInt(idx[0])) this.report("E2010", line, ["Integer", show(idx[0])]);
      return { type: "Char", kind: "var" };
    }
    if (isArr(t)) {
      if (idx.length > t.dims) { this.report("E2034", line); return { error: true }; }
      idx.forEach((it) => { if (!isUnknown(it) && !isOrdinal(it)) this.report("E2001", line); });
      return { type: idx.length === t.dims ? t.elem : { ...t, dims: t.dims - idx.length }, kind: "var" };
    }
    if (t === "TStrings") { if (!isUnknown(idx[0]) && !isInt(idx[0])) this.report("E2010", line, ["Integer", show(idx[0])]); return { type: "String", kind: "var" }; }
    if (isUnknown(t)) return { error: true };
    this.report("E2018", line); return { error: true };
  }
}

/**
 * Compiles a snapshot ({form, components, unitCode}) and returns Delphi-style messages.
 * @param {{form:Record<string,any>, components:Record<string,any>[], unitCode:string}} snapshot
 * @param {{loose?:boolean}} [opts] `loose` skips class/uses rules (units without a class declaration are loose automatically).
 * @returns {CompileResult}
 */
export function compile(snapshot, opts = {}) {
  const c = new Compiler(snapshot, opts);
  try { return c.run(); }
  catch (e) {
    // An analyser bug must never block a learner: fall back to "parse only" and flag it.
    console.error("compiler failure", e);
    const parseOnly = new Compiler(snapshot, opts);
    try { parseUnit(snapshot.unitCode); } catch (pe) { if (pe instanceof PascalError) { parseOnly.parseError(pe); return parseOnly.finish(); } }
    return { ...parseOnly.finish(), internalError: true };
  }
}
