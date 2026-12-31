/**
 * @file pascal-engine.js
 * Unified Object Pascal (Delphi 2010 subset) interpreter for the browser.
 *
 * Pure tree-walking interpreter: no eval/Function, so learner code is sandboxed by construction.
 * Supports Integer/Real/String/Char/Boolean, 1-D & 2-D static arrays (any lower bound),
 * IF/CASE/FOR/WHILE/REPEAT, user procedures/functions, and the built-ins from spec §5.1.
 *
 * Delphi semantics honoured on purpose (they are CAPS teaching points):
 *  - Strings are 1-BASED: s[0] raises ERR_ZERO_INDEX_STR; Copy/Pos/Delete/Insert are 1-based.
 *  - Arrays use their declared bounds; out-of-range raises ERR_RANGE.
 *  - `=` used as assignment raises ERR_ASSIGN_EQ.
 *  - Loops are guarded: > maxIterations total loop passes raises ERR_INFINITE_LOOP.
 */

import { COLOR_LOOKUP } from "./vcl-colors.js";
import { classByName, isSubclass } from "./vcl-catalog.js";

/** Diagnostic codes surfaced to learners and to error-pattern telemetry (spec §6.2). */
export const ERR = Object.freeze({
  SYNTAX: "ERR_SYNTAX",
  ASSIGN_EQ: "ERR_ASSIGN_EQ",
  MISSING_BEGIN_END: "ERR_MISSING_BEGIN_END",
  UNDECLARED: "ERR_UNDECLARED",
  TYPE: "ERR_TYPE",
  RANGE: "ERR_RANGE",
  ZERO_INDEX_STR: "ERR_ZERO_INDEX_STR",
  INFINITE_LOOP: "ERR_INFINITE_LOOP",
  DIV_ZERO: "ERR_DIV_ZERO",
  CONVERT: "ERR_CONVERT",
  NO_HANDLER: "ERR_NO_HANDLER",
  RECURSION: "ERR_RECURSION",
  TIMEOUT: "ERR_TIMEOUT"
});

/** Error raised by the lexer, parser or interpreter. */
export class PascalError extends Error {
  /**
   * @param {string} code One of {@link ERR}.
   * @param {string} message Human message (Delphi-style where possible).
   * @param {number} [line] 1-based source line.
   */
  constructor(code, message, line = 0) {
    super(message);
    this.name = "PascalError";
    this.code = code;
    this.line = line;
  }
}

/** Default guard limits (spec: 100,000 loop iterations). */
export const DEFAULT_LIMITS = Object.freeze({
  maxIterations: 100000, maxSteps: 2000000, maxCallDepth: 200, maxMillis: 3000
});

/* ───────────────────────────── Lexer ───────────────────────────── */

const KEYWORDS = new Set(("and array as begin case const div do downto else end except exit false finally for function " +
  "if implementation in inherited interface is mod nil not of or procedure program record repeat then to true try type " +
  "unit until uses var while with xor shl shr class private public protected published initialization finalization " +
  "forward overload override virtual string").split(" "));

/**
 * @typedef {{t:"id"|"kw"|"num"|"str"|"op"|"eof", v:any, line:number, raw?:string}} Token
 */

/**
 * Converts source text into tokens. Comments `//`, `{...}`, `(*...*)` are skipped
 * (including `{$R *.dfm}` directives). `#13`-style char codes and 'a''b' quotes are decoded.
 * @param {string} src
 * @returns {Token[]}
 */
export function tokenize(src) {
  /** @type {Token[]} */ const out = [];
  let i = 0, line = 1;
  const n = src.length;
  const push = (t, v, raw) => out.push({ t, v, line, raw });
  while (i < n) {
    const c = src[i];
    if (c === "\n") { line++; i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (c === "/" && src[i + 1] === "/") { while (i < n && src[i] !== "\n") i++; continue; }
    if (c === "{") {
      while (i < n && src[i] !== "}") { if (src[i] === "\n") line++; i++; }
      i++; continue;
    }
    if (c === "(" && src[i + 1] === "*") {
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === ")")) { if (src[i] === "\n") line++; i++; }
      i += 2; continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_]/.test(src[j])) j++;
      const word = src.slice(i, j), low = word.toLowerCase();
      push(KEYWORDS.has(low) && low !== "string" ? "kw" : "id", low, word);
      i = j; continue;
    }
    if (/[0-9]/.test(c) || (c === "$" && /[0-9A-Fa-f]/.test(src[i + 1] ?? ""))) {
      let j = i;
      if (c === "$") { j++; while (/[0-9A-Fa-f]/.test(src[j] ?? "")) j++; push("num", parseInt(src.slice(i + 1, j), 16)); i = j; continue; }
      while (/[0-9]/.test(src[j] ?? "")) j++;
      let isReal = false;
      if (src[j] === "." && /[0-9]/.test(src[j + 1] ?? "")) { isReal = true; j++; while (/[0-9]/.test(src[j] ?? "")) j++; }
      if (/[eE]/.test(src[j] ?? "") && /[0-9+-]/.test(src[j + 1] ?? "")) { isReal = true; j += 2; while (/[0-9]/.test(src[j] ?? "")) j++; }
      push("num", Number(src.slice(i, j)), isReal ? "real" : "int");
      i = j; continue;
    }
    if (c === "'" || c === "#") {
      // A string literal is any run of 'quoted' parts and #nn char codes.
      let s = "", j = i;
      for (;;) {
        if (src[j] === "'") {
          j++;
          for (;;) {
            if (j >= n || src[j] === "\n") throw new PascalError(ERR.SYNTAX, "Unterminated string", line);
            if (src[j] === "'") { if (src[j + 1] === "'") { s += "'"; j += 2; continue; } j++; break; }
            s += src[j++];
          }
        } else if (src[j] === "#") {
          let k = j + 1; while (/[0-9]/.test(src[k] ?? "")) k++;
          s += String.fromCharCode(Number(src.slice(j + 1, k))); j = k;
        } else break;
      }
      push("str", s); i = j; continue;
    }
    const two = src.slice(i, i + 2);
    if ([":=", "<>", "<=", ">=", ".."].includes(two)) { push("op", two); i += 2; continue; }
    if ("+-*/=<>()[],.;:^@".includes(c)) { push("op", c); i++; continue; }
    throw new PascalError(ERR.SYNTAX, `Illegal character '${c}'`, line);
  }
  out.push({ t: "eof", v: "<eof>", line });
  return out;
}

/* ───────────────────────────── Parser ───────────────────────────── */

/** @typedef {{kind:string, [k:string]:any}} Node */

const TYPE_DEFAULTS = {
  integer: 0, longint: 0, smallint: 0, byte: 0, word: 0, cardinal: 0, int64: 0, shortint: 0,
  real: 0, double: 0, extended: 0, single: 0, currency: 0,
  string: "", char: "", ansistring: "", widestring: "", boolean: false
};

/**
 * Recursive-descent parser. Produces a "unit" object:
 * `{ routines: Map<name, Routine>, globals: VarDecl[], consts: ConstDecl[], types: Map<string,TypeSpec> }`.
 */
class Parser {
  /** @param {Token[]} toks */
  constructor(toks) { this.toks = toks; this.p = 0; }

  get cur() { return this.toks[this.p]; }
  peek(k = 1) { return this.toks[Math.min(this.p + k, this.toks.length - 1)]; }
  /** @param {string} v @returns {boolean} */
  isOp(v) { return this.cur.t === "op" && this.cur.v === v; }
  /** @param {string} v @returns {boolean} */
  isKw(v) { return this.cur.t === "kw" && this.cur.v === v; }
  isId(v) { return this.cur.t === "id" && this.cur.v === v; }
  next() { return this.toks[this.p++]; }
  fail(msg, code = ERR.SYNTAX) { const e = new PascalError(code, msg, this.cur.line); e.token = this.cur; throw e; }
  /** Consume an operator or fail with a Delphi-style message. */
  expectOp(v) {
    if (!this.isOp(v)) this.fail(`'${v}' expected but '${this.cur.raw ?? this.cur.v}' found`);
    return this.next();
  }
  expectKw(v, code = ERR.SYNTAX) {
    if (!this.isKw(v)) this.fail(`'${v.toUpperCase()}' expected but '${this.cur.raw ?? this.cur.v}' found`, code);
    return this.next();
  }
  /** Accept an identifier (identifiers that are also type names like `string` count). */
  expectIdent() {
    if (this.cur.t === "id") return this.next();
    this.fail(`Identifier expected but '${this.cur.raw ?? this.cur.v}' found`);
  }

  /** @returns {{routines:Map<string,any>, globals:any[], consts:any[], types:Map<string,any>}} */
  parseUnit() {
    const unit = { routines: new Map(), globals: [], consts: [], types: new Map(), uses: [], classes: [], unitName: "", routineList: [] };
    while (this.cur.t !== "eof") {
      if (this.isKw("uses")) {
        this.next(); let name = "";
        while (!this.isOp(";") && this.cur.t !== "eof") {
          if (this.cur.t === "id") name += this.cur.raw; else if (this.isOp(".")) name += "."; else if (this.isOp(",")) { if (name) unit.uses.push({ name, line: this.cur.line }); name = ""; }
          this.next();
        }
        if (name) unit.uses.push({ name, line: this.cur.line });
        this.next();
      }
      else if (this.isKw("unit") || this.isKw("program")) { this.next(); unit.unitName = this.cur.raw ?? ""; while (!this.isOp(";") && this.cur.t !== "eof") this.next(); this.next(); }
      else if (this.isKw("interface") || this.isKw("implementation") || this.isKw("initialization") || this.isKw("finalization")) this.next();
      else if (this.isKw("type")) this.parseTypeSection(unit);
      else if (this.isKw("var")) { this.next(); unit.globals.push(...this.parseVarBlock()); }
      else if (this.isKw("const")) { this.next(); unit.consts.push(...this.parseConstBlock()); }
      else if (this.isKw("procedure") || this.isKw("function")) {
        const r = this.parseRoutine();
        if (r) { unit.routines.set(r.name, r); unit.routineList.push(r); }
      }
      else if (this.isKw("begin")) { this.skipBlock(); if (this.isOp(".")) this.next(); }
      else if (this.isKw("end")) { this.next(); if (this.isOp(".")) this.next(); }
      else this.fail(`Declaration expected but '${this.cur.raw ?? this.cur.v}' found`);
    }
    return unit;
  }

  /** Skips a `begin … end` main block we do not execute. */
  skipBlock() {
    let depth = 0;
    do {
      const k = this.next();
      if (k.t === "eof") this.fail("'END' expected but end of file found", ERR.MISSING_BEGIN_END);
      if (k.t === "kw" && (k.v === "begin" || k.v === "case" || k.v === "try" || k.v === "record")) depth++;
      if (k.t === "kw" && k.v === "end") depth--;
    } while (depth > 0);
  }

  parseTypeSection(unit) {
    this.next();
    while (this.cur.t === "id" && this.peek().t === "op" && this.peek().v === "=") {
      const nameTok = this.next(), name = nameTok.v; this.next();
      if (this.isKw("class") || this.isKw("record")) {
        // Class declaration: record its fields and method prototypes so the compiler can cross-check them.
        const isClass = this.cur.v === "class", line = this.cur.line;
        this.next();
        const cls = { name, rawName: nameTok.raw, ancestor: null, fields: [], methods: [], line, isClass };
        if (isClass && this.isOp("(")) { this.next(); cls.ancestor = this.expectIdent().raw; while (!this.isOp(")") && this.cur.t !== "eof") this.next(); this.expectOp(")"); }
        while (!this.isKw("end")) {
          if (this.cur.t === "eof") this.fail("'END' expected but end of file found", ERR.MISSING_BEGIN_END);
          if (this.cur.t === "kw" && ["private", "public", "protected", "published"].includes(this.cur.v)) { this.next(); continue; }
          if (this.isKw("procedure") || this.isKw("function")) { cls.methods.push(this.parseRoutineHeader()); continue; }
          if (this.cur.t === "id") {
            const fline = this.cur.line, names = [this.next()];
            while (this.isOp(",")) { this.next(); names.push(this.expectIdent()); }
            this.expectOp(":");
            const type = this.parseTypeSpec();
            this.expectOp(";");
            for (const n of names) cls.fields.push({ name: n.v, rawName: n.raw, type, line: fline });
            continue;
          }
          this.fail(`'END' expected but '${this.cur.raw ?? this.cur.v}' found`, ERR.MISSING_BEGIN_END);
        }
        this.next();
        if (this.isOp(";")) this.next();
        unit.classes.push(cls);
      } else if (this.isOp("(")) { while (!this.isOp(";")) this.next(); this.next(); }
      else { unit.types.set(name, this.parseTypeSpec()); this.expectOp(";"); }
    }
  }

  /**
   * Parses a type: `Integer`, `string[20]`, `array[1..3, 1..4] of Real`, or an alias.
   * @returns {{kind:"simple",name:string}|{kind:"array",dims:{lo:Node,hi:Node}[],elem:any}}
   */
  parseTypeSpec() {
    if (this.isKw("array")) {
      this.next();
      const dims = [];
      if (this.isOp("[")) {
        this.next();
        do {
          const lo = this.parseExpr(); this.expectOp(".."); const hi = this.parseExpr();
          dims.push({ lo, hi });
          if (this.isOp(",")) { this.next(); continue; }
          break;
        } while (true);
        this.expectOp("]");
      } else this.fail("Dynamic arrays are not supported; use array[lo..hi] of T");
      this.expectKw("of");
      return { kind: "array", dims, elem: this.parseTypeSpec() };
    }
    const t = this.cur;
    if (t.t !== "id") this.fail(`Type identifier expected but '${t.raw ?? t.v}' found`);
    this.next();
    if (t.v === "string" && this.isOp("[")) { this.next(); this.parseExpr(); this.expectOp("]"); }
    return { kind: "simple", name: t.v, raw: t.raw, line: t.line };
  }

  /** @returns {{names:string[], type:any, line:number}[]} */
  parseVarBlock() {
    const decls = [];
    while (this.cur.t === "id") {
      // `x := 1;` right after the var list means the learner forgot BEGIN.
      if (this.peek().t === "op" && (this.peek().v === ":=" || this.peek().v === "(" || this.peek().v === ".")) {
        this.fail("'BEGIN' expected but '" + (this.cur.raw ?? this.cur.v) + "' found", ERR.MISSING_BEGIN_END);
      }
      const line = this.cur.line, toks = [this.next()];
      while (this.isOp(",")) { this.next(); toks.push(this.expectIdent()); }
      const names = toks.map((t) => t.v), rawNames = Object.fromEntries(toks.map((t) => [t.v, t.raw]));
      this.expectOp(":");
      decls.push({ names, rawNames, type: this.parseTypeSpec(), line });
      if (this.isOp("=")) { this.next(); decls[decls.length - 1].init = this.parseExpr(); }
      this.expectOp(";");
    }
    return decls;
  }

  parseConstBlock() {
    const decls = [];
    while (this.cur.t === "id") {
      const name = this.next().v;
      let type = null;
      if (this.isOp(":")) { this.next(); type = this.parseTypeSpec(); }
      this.expectOp("=");
      decls.push({ name, type, expr: this.parseExpr(), line: this.cur.line });
      this.expectOp(";");
    }
    return decls;
  }

  /** `procedure|function [Owner.]Name[(params)][: Type];` plus trailing directives. No body. */
  parseRoutineHeader() {
    const line = this.cur.line;
    const isFn = this.next().v === "function";
    const nameTok = this.expectIdent();
    let name = nameTok.v, rawName = nameTok.raw, owner = null, rawOwner = null;
    if (this.isOp(".")) { this.next(); owner = name; rawOwner = rawName; const n2 = this.expectIdent(); name = n2.v; rawName = n2.raw; } // TfrmMain.btnClick
    const params = [];
    if (this.isOp("(")) {
      this.next();
      while (!this.isOp(")")) {
        let byRef = false;
        if (this.isKw("var")) { this.next(); byRef = true; } else if (this.isKw("const")) this.next();
        const names = [this.expectIdent().v];
        while (this.isOp(",")) { this.next(); names.push(this.expectIdent().v); }
        this.expectOp(":");
        const type = this.parseTypeSpec();
        for (const nm of names) params.push({ name: nm, type, byRef });
        if (this.isOp(";")) this.next();
      }
      this.expectOp(")");
    }
    let returnType = null;
    if (isFn) { this.expectOp(":"); returnType = this.parseTypeSpec(); }
    this.expectOp(";");
    // Skip directives (overload; virtual; …).
    while (this.cur.t === "kw" && ["overload", "override", "virtual", "forward"].includes(this.cur.v)) { this.next(); this.expectOp(";"); }
    return { name, rawName, owner, rawOwner, isFn, params, returnType, line };
  }

  parseRoutine() {
    const header = this.parseRoutineHeader();
    const locals = [], consts = [];
    for (;;) {
      if (this.isKw("var")) { this.next(); locals.push(...this.parseVarBlock()); }
      else if (this.isKw("const")) { this.next(); consts.push(...this.parseConstBlock()); }
      else break;
    }
    if (!this.isKw("begin")) this.fail(`'BEGIN' expected but '${this.cur.raw ?? this.cur.v}' found`, ERR.MISSING_BEGIN_END);
    const body = this.parseCompound();
    this.expectOp(";");
    return { ...header, locals, consts, body, endLine: this.toks[this.p - 1]?.line ?? header.line };
  }

  /** @returns {Node} */
  parseCompound() {
    const line = this.cur.line;
    this.expectKw("begin", ERR.MISSING_BEGIN_END);
    const stmts = this.parseStmtList(["end"]);
    if (!this.isKw("end")) this.fail("'END' expected but end of file found", ERR.MISSING_BEGIN_END);
    this.next();
    return { kind: "block", stmts, line };
  }

  /** Parses statements until one of the terminator keywords (not consumed). */
  parseStmtList(terms) {
    const stmts = [];
    while (!(this.cur.t === "kw" && terms.includes(this.cur.v)) && this.cur.t !== "eof") {
      if (this.isOp(";")) { this.next(); continue; }
      stmts.push(this.parseStmt());
      if (this.isOp(";")) this.next();
      else if (!(this.cur.t === "kw" && (terms.includes(this.cur.v) || this.cur.v === "else"))) {
        this.fail(`';' expected but '${this.cur.raw ?? this.cur.v}' found`);
      }
    }
    return stmts;
  }

  /** @returns {Node} */
  parseStmt() {
    const line = this.cur.line;
    // Empty statement (e.g. `while x do ;` or `then ; else`): leave the terminator for the caller.
    if (this.isOp(";") || (this.cur.t === "kw" && ["end", "else", "until", "except", "finally"].includes(this.cur.v))) return { kind: "empty" };
    if (this.isKw("begin")) return this.parseCompound();
    if (this.isKw("if")) {
      this.next();
      const cond = this.parseExpr();
      this.expectKw("then");
      const then = this.isOp(";") ? { kind: "empty" } : this.parseStmt();
      let els = null;
      if (this.isKw("else")) { this.next(); els = this.parseStmt(); }
      return { kind: "if", cond, then, els, line };
    }
    if (this.isKw("while")) { this.next(); const cond = this.parseExpr(); this.expectKw("do"); return { kind: "while", cond, body: this.parseStmt(), line }; }
    if (this.isKw("repeat")) {
      this.next();
      const body = this.parseStmtList(["until"]);
      this.expectKw("until");
      return { kind: "repeat", body, cond: this.parseExpr(), line };
    }
    if (this.isKw("for")) {
      this.next();
      const v = this.parseDesignator();
      this.expectOp(":=");
      const from = this.parseExpr();
      let down = false;
      if (this.isKw("downto")) { down = true; this.next(); } else this.expectKw("to");
      const to = this.parseExpr();
      this.expectKw("do");
      return { kind: "for", v, from, to, down, body: this.parseStmt(), line };
    }
    if (this.isKw("case")) {
      this.next();
      const expr = this.parseExpr();
      this.expectKw("of");
      const arms = []; let els = null;
      while (!this.isKw("end") && !this.isKw("else") && this.cur.t !== "eof") {
        const labels = [];
        do {
          const lo = this.parseExpr();
          if (this.isOp("..")) { this.next(); labels.push({ lo, hi: this.parseExpr() }); } else labels.push({ lo, hi: null });
          if (this.isOp(",")) { this.next(); continue; }
          break;
        } while (true);
        this.expectOp(":");
        arms.push({ labels, body: this.parseStmt() });
        if (this.isOp(";")) this.next();
      }
      if (this.isKw("else")) { this.next(); els = { kind: "block", stmts: this.parseStmtList(["end"]), line }; }
      this.expectKw("end", ERR.MISSING_BEGIN_END);
      return { kind: "case", expr, arms, els, line };
    }
    if (this.isKw("try")) {
      this.next();
      const body = this.parseStmtList(["except", "finally"]);
      let handler = null, fin = null;
      if (this.isKw("except")) { this.next(); handler = this.parseStmtList(["end"]); }
      else { this.expectKw("finally"); fin = this.parseStmtList(["end"]); }
      this.expectKw("end", ERR.MISSING_BEGIN_END);
      return { kind: "try", body, handler, fin, line };
    }
    if (this.isKw("exit")) { this.next(); if (this.isOp("(")) { this.next(); this.parseExpr(); this.expectOp(")"); } return { kind: "exit", line }; }
    if (this.isKw("inherited")) { this.next(); return { kind: "empty" }; }
    if (this.isOp("(")) {
      const des = this.parseDesignator(true);
      if (this.isOp(":=")) { this.next(); return { kind: "assign", target: des, expr: this.parseExpr(), line }; }
      return { kind: "call", target: des, line };
    }
    if (this.cur.t === "id") {
      if ((this.cur.v === "break" || this.cur.v === "continue") && !(this.peek().t === "op" && this.peek().v === ":=")) {
        return { kind: this.next().v, line };
      }
      const des = this.parseDesignator(true);
      if (this.isOp(":=")) { this.next(); return { kind: "assign", target: des, expr: this.parseExpr(), line }; }
      if (this.isOp("=")) this.fail("Use := (assignment), not = (comparison), to store a value", ERR.ASSIGN_EQ);
      return { kind: "call", target: des, line };
    }
    this.fail(`Statement expected but '${this.cur.raw ?? this.cur.v}' found`);
  }

  /**
   * Parses `ident { .member | [i, j] | (args) }`.
   * @param {boolean} [allowCall] When true a trailing `(args)` becomes call args.
   * @returns {Node}
   */
  parseDesignator(allowCall = false) {
    const startLine = this.cur.line;
    let parts;
    if (this.isOp("(")) { // (Sender as TButton).Caption — a parenthesised expression used as the base
      this.next(); const e = this.parseExpr(); this.expectOp(")"); parts = [{ op: "expr", e }];
    } else {
      const first = this.expectIdent();
      parts = [{ op: "id", name: first.v, raw: first.raw }];
    }
    return this.designatorTail(parts, startLine);
  }

  /** Parses `.member`, `[index]` and `(args)` selectors after a designator base. */
  designatorTail(parts, startLine) {
    for (;;) {
      if (this.isOp(".") && this.peek().t === "id") { this.next(); const m = this.next(); parts.push({ op: "member", name: m.v, raw: m.raw }); }
      else if (this.isOp("[")) {
        this.next(); const idx = [this.parseExpr()];
        while (this.isOp(",")) { this.next(); idx.push(this.parseExpr()); }
        this.expectOp("]"); parts.push({ op: "index", idx });
      } else if (this.isOp("(")) {
        this.next(); const args = [];
        if (!this.isOp(")")) { args.push(this.parseExpr()); while (this.isOp(",")) { this.next(); args.push(this.parseExpr()); } }
        this.expectOp(")"); parts.push({ op: "call", args });
      } else break;
    }
    return { kind: "designator", parts, line: startLine };
  }

  /* Expressions: relational < additive < multiplicative < unary/factor */
  parseExpr() {
    const left = this.parseSimple();
    const t = this.cur;
    if (t.t === "kw" && t.v === "is") { this.next(); const cn = this.expectIdent(); return { kind: "is", e: left, cls: cn.raw, line: t.line }; }
    if ((t.t === "op" && ["=", "<>", "<", "<=", ">", ">="].includes(t.v)) || (t.t === "kw" && t.v === "in")) {
      this.next();
      return { kind: "bin", op: t.v, l: left, r: this.parseSimple(), line: t.line };
    }
    return left;
  }
  parseSimple() {
    let left = this.parseTerm();
    for (;;) {
      const t = this.cur;
      if ((t.t === "op" && (t.v === "+" || t.v === "-")) || (t.t === "kw" && (t.v === "or" || t.v === "xor"))) {
        this.next(); left = { kind: "bin", op: t.v, l: left, r: this.parseTerm(), line: t.line };
      } else return left;
    }
  }
  parseTerm() {
    let left = this.parseFactor();
    for (;;) {
      const t = this.cur;
      if (t.t === "kw" && t.v === "as") { this.next(); const cn = this.expectIdent(); left = { kind: "cast", e: left, cls: cn.raw, line: t.line }; continue; }
      if ((t.t === "op" && (t.v === "*" || t.v === "/")) || (t.t === "kw" && ["div", "mod", "and", "shl", "shr"].includes(t.v))) {
        this.next(); left = { kind: "bin", op: t.v, l: left, r: this.parseFactor(), line: t.line };
      } else return left;
    }
  }
  parseFactor() {
    const t = this.cur;
    if (t.t === "num") { this.next(); return { kind: "lit", v: t.v, isReal: t.raw === "real", line: t.line }; }
    if (t.t === "str") { this.next(); return { kind: "lit", v: t.v, str: true, line: t.line }; }
    if (t.t === "kw" && t.v === "true") { this.next(); return { kind: "lit", v: true, line: t.line }; }
    if (t.t === "kw" && t.v === "false") { this.next(); return { kind: "lit", v: false, line: t.line }; }
    if (t.t === "kw" && t.v === "nil") { this.next(); return { kind: "lit", v: null, line: t.line }; }
    if (t.t === "kw" && t.v === "not") { this.next(); return { kind: "un", op: "not", e: this.parseFactor(), line: t.line }; }
    if (t.t === "op" && (t.v === "-" || t.v === "+")) { this.next(); return { kind: "un", op: t.v, e: this.parseFactor(), line: t.line }; }
    if (t.t === "op" && t.v === "(") {
      this.next(); const e = this.parseExpr(); this.expectOp(")");
      if (this.isOp(".") || this.isOp("[")) return this.designatorTail([{ op: "expr", e }], t.line); // (Sender as TButton).Caption
      return e;
    }
    if (t.t === "op" && t.v === "[") { // set literal
      this.next(); const items = [];
      while (!this.isOp("]")) {
        const lo = this.parseExpr();
        if (this.isOp("..")) { this.next(); items.push({ lo, hi: this.parseExpr() }); } else items.push({ lo, hi: null });
        if (this.isOp(",")) this.next(); else break;
      }
      this.expectOp("]");
      return { kind: "set", items, line: t.line };
    }
    if (t.t === "id") return this.parseDesignator(true);
    this.fail(`Expression expected but '${t.raw ?? t.v}' found`);
  }
}

/**
 * Parses Pascal source into a unit structure.
 * @param {string} src
 * @returns {{routines:Map<string,any>, globals:any[], consts:any[], types:Map<string,any>}}
 * @throws {PascalError}
 */
export function parseUnit(src) {
  return new Parser(tokenize(src)).parseUnit();
}

/* ─────────────────────────── Runtime objects ─────────────────────────── */

/** Static array with declared (possibly non-zero) bounds; supports N dimensions. */
export class PArray {
  /**
   * @param {{lo:number,hi:number}[]} dims
   * @param {() => any} makeElem Factory for default element values.
   */
  constructor(dims, makeElem) {
    this.dims = dims;
    const size = dims.reduce((a, d) => a * (d.hi - d.lo + 1), 1);
    this.data = Array.from({ length: size }, makeElem);
  }
  /**
   * Computes the flat offset, enforcing bounds on every dimension.
   * @param {number[]} idx
   * @param {number} line
   */
  offset(idx, line) {
    if (idx.length !== this.dims.length) throw new PascalError(ERR.TYPE, `Array needs ${this.dims.length} index(es)`, line);
    let off = 0;
    for (let k = 0; k < idx.length; k++) {
      const { lo, hi } = this.dims[k], i = idx[k];
      if (!Number.isInteger(i)) throw new PascalError(ERR.TYPE, "Array index must be an Integer", line);
      if (i < lo || i > hi) throw new PascalError(ERR.RANGE, `Range check error: index ${i} outside ${lo}..${hi}`, line);
      off = off * (hi - lo + 1) + (i - lo);
    }
    return off;
  }
  get(idx, line) { return this.data[this.offset(idx, line)]; }
  set(idx, v, line) { this.data[this.offset(idx, line)] = v; }
}

/** Partially-indexed multi-dimensional array, so `grid[2][3]` works like `grid[2, 3]` (Delphi allows both). */
class PView {
  /** @param {PArray} arr @param {number[]} prefix */
  constructor(arr, prefix) { this.arr = arr; this.prefix = prefix; }
}

/** TStrings-like list (Memo.Lines, ListBox.Items, ComboBox.Items). Index is 0-based as in Delphi. */
export class StringList {
  constructor(items = []) { this.items = items.map(String); }
  get count() { return this.items.length; }
  get text() { return this.items.join("\n"); }
  set text(v) { this.items = v === "" ? [] : String(v).split(/\r?\n/); }
}

/** Default "input" property per VCL class, used by tests (`inputs: {edtAvg: "80"}`). */
const DEFAULT_INPUT_PROP = {
  tedit: "text", tmemo: "text", trichedit: "text", tcombobox: "text", tlabel: "caption", tbutton: "caption",
  tbitbtn: "caption", tcheckbox: "checked", tradiobutton: "checked", tspinedit: "value", tradiogroup: "itemindex",
  tpanel: "caption", tlistbox: "itemindex", tform: "caption"
};

/**
 * @param {string} type VCL class name, e.g. "TEdit".
 * @returns {string} Lower-case property name.
 */
export function defaultInputProp(type) {
  return DEFAULT_INPUT_PROP[String(type).toLowerCase()] ?? "text";
}

/** Runtime stand-in for one VCL component. Property names are case-insensitive. */
export class Control {
  /** @param {Record<string, any>} desc Component descriptor from ide-state / starterPreset. */
  constructor(desc) {
    this.type = desc.type ?? "TForm";
    this.name = desc.name;
    /** @type {Map<string, any>} */ this.props = new Map();
    for (const [k, v] of Object.entries(desc)) {
      if (k === "events" || k === "type") continue;
      this.props.set(k.toLowerCase(), v);
    }
    const t = this.type.toLowerCase();
    if (!this.props.has("caption")) this.props.set("caption", "");
    if (!this.props.has("text")) this.props.set("text", "");
    if (t === "tcheckbox" || t === "tradiobutton") this.props.set("checked", this.props.get("checked") === true || this.props.get("checked") === "true");
    if (t === "tspinedit") this.props.set("value", Number(this.props.get("value") ?? 0));
    if (!this.props.has("itemindex")) this.props.set("itemindex", -1);
    if (!this.props.has("enabled")) this.props.set("enabled", true);
    if (!this.props.has("visible")) this.props.set("visible", true);
    const lines = this.props.get("lines");
    this.props.set("lines", new StringList(Array.isArray(lines) ? lines : []));
    const items = this.props.get("items");
    this.props.set("items", new StringList(Array.isArray(items) ? items : []));
    // Nested Font object (Font.Color, Font.Size …); TFont itself has no further nesting.
    if (this.type !== "TFont") {
      const style = [];
      if (desc.fontBold) style.push("fsBold");
      if (desc.fontItalic) style.push("fsItalic");
      if (desc.fontUnderline) style.push("fsUnderline");
      this.props.set("font", new Control({ type: "TFont", name: "Font", color: desc.fontColor ?? "clWindowText", size: desc.fontSize ?? 8, style }));
    }
  }
}

/* ─────────────────────────── Interpreter ─────────────────────────── */

class BreakSignal {}
class ContinueSignal {}
class ExitSignal {}

/** Delphi "banker's rounding" (round-half-to-even), as used by Round(). */
function roundHalfEven(x) {
  const f = Math.floor(x), d = x - f;
  if (d < 0.5) return f;
  if (d > 0.5) return f + 1;
  return f % 2 === 0 ? f : f + 1;
}

/** Deterministic PRNG so Random()/RandomRange() are reproducible in tests. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FF_CONSTS = { ffgeneral: 0, ffexponent: 1, fffixed: 2, ffnumber: 3, ffcurrency: 4 };

/**
 * Executes parsed Pascal against a set of {@link Control}s.
 */
export class Interpreter {
  /**
   * @param {Object} opts
   * @param {Record<string, any>[]} [opts.components] Component descriptors (ide-state shape).
   * @param {Record<string, any>} [opts.form] Form descriptor.
   * @param {Partial<typeof DEFAULT_LIMITS>} [opts.limits] Override guard limits.
   * @param {number} [opts.seed] PRNG seed (default 12345).
   */
  constructor({ components = [], form = { type: "TForm", name: "frmMain" }, limits = {}, seed = 12345 } = {}) {
    this.limits = { ...DEFAULT_LIMITS, ...limits };
    this.rand = mulberry32(seed);
    this.form = new Control({ type: "TForm", ...form });
    /** @type {Map<string, Control>} */ this.controls = new Map();
    this.controls.set(String(this.form.name).toLowerCase(), this.form);
    /** @type {Map<string, string>} component name → events map */
    this.events = new Map();
    for (const c of components) {
      this.controls.set(String(c.name).toLowerCase(), new Control(c));
      for (const [evt, handler] of Object.entries(c.events ?? {})) this.events.set(`${String(c.name).toLowerCase()}.${evt.toLowerCase()}`, handler);
    }
    /** @type {string[]} Output of ShowMessage etc. (never cleared during a session). */ this.log = [];
    /** Hook for InputBox(title, prompt, default); the live runner swaps in a dialog. @type {(t:string,p:string,d:string)=>string} */
    this.inputBox = (_t, _p, d) => d;
    this.unit = null;
    this.globals = new Map();
    this.consts = new Map();
    this.types = new Map();
    this.iterations = 0; this.steps = 0; this.depth = 0; this.deadline = 0;
    /** @type {any[]} call-frame stack */ this.frames = [];
  }

  /**
   * Parses and loads unit source (declarations only; nothing runs yet).
   * @param {string} src
   * @throws {PascalError}
   */
  load(src) {
    this.unit = parseUnit(src);
    this.types = this.unit.types;
    this.frames = [new Map()];
    for (const c of this.unit.consts) this.consts.set(c.name, this.eval(c.expr));
    for (const d of this.unit.globals) for (const n of d.names) this.globals.set(n, this.defaultFor(d.type));
  }

  /** Lists routine names available to run (lower-case). @returns {string[]} */
  routineNames() { return this.unit ? [...this.unit.routines.keys()] : []; }

  /**
   * Runs an event handler / procedure by name with the loop guard armed.
   * @param {string} name Routine name (case-insensitive), e.g. "btnCheckClick".
   * @param {any[]} [args]
   * @returns {any} Function result, if any.
   * @throws {PascalError}
   */
  run(name, args = []) {
    if (!this.unit) throw new PascalError(ERR.SYNTAX, "No unit loaded");
    const r = this.unit.routines.get(String(name).toLowerCase());
    if (!r) throw new PascalError(ERR.NO_HANDLER, `Procedure '${name}' not found in Unit1.pas`);
    this.iterations = 0; this.steps = 0; this.depth = 0;
    this.deadline = Date.now() + this.limits.maxMillis;
    return this.callRoutine(r, args);
  }

  /** @param {string} name @returns {Control|undefined} */
  getControl(name) { return this.controls.get(String(name).toLowerCase()); }

  /**
   * Resolves the handler registered for `OnXxx` on a component.
   * @param {string} compName @param {string} [evt="OnClick"] @returns {string|undefined}
   */
  handlerFor(compName, evt = "OnClick") { return this.events.get(`${String(compName).toLowerCase()}.${evt.toLowerCase()}`); }

  /** Reads `comp.prop` for assertions (Lines → StringList). @returns {any} */
  readProp(compName, prop) {
    // Pseudo-component for dialog output: "@messages" with props first | text | count.
    if (compName === "@messages") {
      const p = String(prop).toLowerCase();
      return p === "first" ? (this.log[0] ?? "") : p === "count" ? this.log.length : this.log.join("\n");
    }
    const c = this.getControl(compName);
    if (!c) throw new PascalError(ERR.UNDECLARED, `Component '${compName}' not found`);
    const p = String(prop).toLowerCase();
    if (p === "type") return c.type; // design-time structure checks, e.g. lblTitle is a TLabel
    if (p === "name") return c.name;
    if (p === "lines.count") return c.props.get("lines").count;
    if (p === "lines.text") return c.props.get("lines").text;
    if (p === "items.count") return c.props.get("items").count;
    if (p === "items.text") return c.props.get("items").text;
    return c.props.get(p);
  }

  /** Sets `comp.prop` (used by test inputs). Strings are coerced to the property's natural type. */
  writeProp(compName, prop, value) {
    const c = this.getControl(compName);
    if (!c) throw new PascalError(ERR.UNDECLARED, `Component '${compName}' not found`);
    const p = prop.toLowerCase();
    if (p === "lines" || p === "lines.text") c.props.get("lines").text = String(value);
    else if (p === "checked") c.props.set(p, value === true || String(value).toLowerCase() === "true");
    else if (p === "value" || p === "itemindex") c.props.set(p, Number(value));
    else c.props.set(p, value);
  }

  /* ----- guards ----- */
  tick(line) {
    if (++this.steps > this.limits.maxSteps) throw new PascalError(ERR.INFINITE_LOOP, "Execution step limit exceeded (infinite loop or recursion?)", line);
    if ((this.steps & 1023) === 0 && Date.now() > this.deadline) throw new PascalError(ERR.TIMEOUT, "Execution time limit exceeded", line);
  }
  loopTick(line) {
    if (++this.iterations > this.limits.maxIterations) {
      throw new PascalError(ERR.INFINITE_LOOP, `Loop guard: more than ${this.limits.maxIterations.toLocaleString("en-ZA")} iterations. Check your loop condition.`, line);
    }
    this.tick(line);
  }

  /* ----- types & defaults ----- */
  /** Resolve alias types. */
  resolveType(t) {
    while (t.kind === "simple" && this.types.has(t.name) && this.types.get(t.name) !== t) t = this.types.get(t.name);
    return t;
  }
  defaultFor(type) {
    const t = this.resolveType(type);
    if (t.kind === "array") {
      const dims = t.dims.map((d) => ({ lo: this.eval(d.lo), hi: this.eval(d.hi) }));
      return new PArray(dims, () => this.defaultFor(t.elem));
    }
    return t.name in TYPE_DEFAULTS ? TYPE_DEFAULTS[t.name] : null;
  }
  /** Coerce/validate a value stored into a declared type. */
  coerce(type, v, line) {
    const t = type ? this.resolveType(type) : null;
    if (!t || t.kind !== "simple") return v;
    const n = t.name;
    const isInt = ["integer", "longint", "smallint", "byte", "word", "cardinal", "int64", "shortint"].includes(n);
    const isReal = ["real", "double", "extended", "single", "currency"].includes(n);
    if (isInt || isReal) {
      if (typeof v !== "number") throw new PascalError(ERR.TYPE, `Incompatible types: '${n}' and '${typeName(v)}'`, line);
      if (isInt && !Number.isInteger(v)) throw new PascalError(ERR.TYPE, `Incompatible types: 'Integer' and 'Extended' (use Round or Trunc)`, line);
    } else if (n === "string" || n === "ansistring" || n === "widestring") {
      if (typeof v !== "string") throw new PascalError(ERR.TYPE, `Incompatible types: 'String' and '${typeName(v)}'`, line);
    } else if (n === "char") {
      if (typeof v !== "string" || v.length > 1) throw new PascalError(ERR.TYPE, `Incompatible types: 'Char' and '${typeName(v)}'`, line);
    } else if (n === "boolean") {
      if (typeof v !== "boolean") throw new PascalError(ERR.TYPE, `Incompatible types: 'Boolean' and '${typeName(v)}'`, line);
    }
    return v;
  }

  /* ----- routines ----- */
  callRoutine(r, args) {
    if (++this.depth > this.limits.maxCallDepth) throw new PascalError(ERR.RECURSION, "Stack overflow (recursion too deep)", r.body.line);
    const frame = new Map(), refs = new Map();
    this.frames.push(frame);
    try {
      r.params.forEach((p, i) => {
        if (p.byRef) refs.set(p.name, args[i]);
        else frame.set(p.name, this.coerce(p.type, args[i], r.body.line));
      });
      for (const c of r.consts) frame.set(c.name, this.eval(c.expr));
      for (const d of r.locals) for (const n of d.names) frame.set(n, d.init ? this.eval(d.init) : this.defaultFor(d.type));
      if (r.isFn) frame.set("result", this.defaultFor(r.returnType));
      frame.refs = refs; frame.routine = r;
      try { this.exec(r.body); } catch (e) { if (!(e instanceof ExitSignal)) throw e; }
      return r.isFn ? frame.get("result") : undefined;
    } finally { this.frames.pop(); this.depth--; }
  }

  /** Find the frame/map holding variable `lname`. */
  lookupVar(lname, forWrite = false) {
    const f = this.frames[this.frames.length - 1];
    if (f.refs?.has(lname)) return { ref: f.refs.get(lname) };
    if (f.has(lname)) return { map: f };
    // `FuncName := value` writes Result; reading `FuncName(...)` must stay a (recursive) call.
    if (forWrite && f.routine?.isFn && lname === f.routine.name) return { map: f, key: "result" };
    if (this.globals.has(lname)) return { map: this.globals };
    return null;
  }

  /* ----- statements ----- */
  exec(s) {
    if (!s) return;
    this.tick(s.line);
    switch (s.kind) {
      case "empty": return;
      case "block": for (const st of s.stmts) this.exec(st); return;
      case "assign": this.assign(s.target, this.eval(s.expr), s.line); return;
      case "call": this.execCall(s); return;
      case "if": if (this.cond(this.eval(s.cond), s.line)) this.exec(s.then); else if (s.els) this.exec(s.els); return;
      case "while":
        while (this.cond(this.eval(s.cond), s.line)) {
          this.loopTick(s.line);
          try { this.exec(s.body); } catch (e) { if (e instanceof BreakSignal) break; if (!(e instanceof ContinueSignal)) throw e; }
        }
        return;
      case "repeat":
        do {
          this.loopTick(s.line);
          try { for (const st of s.body) this.exec(st); } catch (e) { if (e instanceof BreakSignal) return; if (!(e instanceof ContinueSignal)) throw e; }
        } while (!this.cond(this.eval(s.cond), s.line));
        return;
      case "for": {
        const from = this.eval(s.from), to = this.eval(s.to);
        if (!Number.isInteger(from) || !Number.isInteger(to)) throw new PascalError(ERR.TYPE, "FOR bounds must be ordinal (Integer)", s.line);
        for (let i = from; s.down ? i >= to : i <= to; i += s.down ? -1 : 1) {
          this.loopTick(s.line);
          this.assign(s.v, i, s.line);
          try { this.exec(s.body); } catch (e) { if (e instanceof BreakSignal) break; if (!(e instanceof ContinueSignal)) throw e; }
        }
        return;
      }
      case "case": {
        const v = this.eval(s.expr);
        for (const arm of s.arms) {
          for (const lab of arm.labels) {
            const lo = this.eval(lab.lo);
            if (lab.hi ? (v >= lo && v <= this.eval(lab.hi)) : v === lo) { this.exec(arm.body); return; }
          }
        }
        if (s.els) this.exec(s.els);
        return;
      }
      case "try":
        try { for (const st of s.body) this.exec(st); }
        catch (e) {
          if (s.handler && e instanceof PascalError && e.code !== ERR.INFINITE_LOOP && e.code !== ERR.TIMEOUT) { this.lastError = e; for (const st of s.handler) this.exec(st); }
          else throw e;
        } finally { if (s.fin) for (const st of s.fin) this.exec(st); }
        return;
      case "break": throw new BreakSignal();
      case "continue": throw new ContinueSignal();
      case "exit": throw new ExitSignal();
      default: throw new PascalError(ERR.SYNTAX, `Unsupported statement '${s.kind}'`, s.line);
    }
  }

  cond(v, line) {
    if (typeof v !== "boolean") throw new PascalError(ERR.TYPE, "Boolean expression expected", line);
    return v;
  }

  /** Statement-level call: user routine, built-in procedure, or component method. */
  execCall(s) {
    const parts = s.target.parts;
    const last = parts[parts.length - 1];
    const head = parts[0];
    // Plain call: Foo(args) / Foo
    if (parts.length <= 2 && head.op === "id" && (parts.length === 1 || last.op === "call")) {
      const argNodes = last.op === "call" ? last.args : [];
      if (this.callNamed(head.name, argNodes, s.line, true)) return;
    }
    // Method call on a component/list: edtX.SetFocus, memo.Lines.Add(x)
    const callIdx = parts.length - 1;
    const hasCall = last.op === "call";
    const methodPart = hasCall ? parts[callIdx - 1] : last;
    if (methodPart?.op === "member") {
      const owner = this.resolveParts(parts.slice(0, hasCall ? callIdx - 1 : callIdx), s.line);
      const args = hasCall ? last.args.map((a) => this.eval(a)) : [];
      this.invokeMethod(owner, methodPart.name, args, s.line);
      return;
    }
    throw new PascalError(ERR.UNDECLARED, `Undeclared identifier: '${head.raw ?? head.name}'`, s.line);
  }

  /**
   * Calls a user routine or built-in by name. Returns true if handled (procedure form).
   * @private
   */
  callNamed(name, argNodes, line, asStatement) {
    const user = this.unit.routines.get(name);
    if (user) {
      const args = user.params.map((p, i) => (p.byRef ? this.makeRef(argNodes[i], line) : this.eval(argNodes[i])));
      if (argNodes.length !== user.params.length) throw new PascalError(ERR.SYNTAX, `Wrong number of arguments for '${name}'`, line);
      this.callRoutine(user, args);
      return true;
    }
    const proc = BUILTIN_PROCS[name];
    if (proc) { proc(this, argNodes, line); return true; }
    return asStatement ? false : false;
  }

  /** Creates a get/set reference to an lvalue (for var params and Delete/Insert/Inc/Dec). */
  makeRef(node, line) {
    if (!node || node.kind !== "designator") throw new PascalError(ERR.SYNTAX, "Variable identifier expected", line);
    // Bind to the CALLER's frame: the callee's frame is on top of the stack when the ref is used.
    const frame = this.frames[this.frames.length - 1];
    const within = (fn) => { this.frames.push(frame); try { return fn(); } finally { this.frames.pop(); } };
    return { get: () => within(() => this.eval(node)), set: (v) => within(() => this.assign(node, v, line)) };
  }

  /* ----- designators ----- */
  /**
   * Evaluates leading designator parts to a runtime value (variable, Control, list, array…).
   * @private
   */
  resolveParts(parts, line) {
    let cur, i = 1;
    const head = parts[0];
    if (head.op === "expr") { cur = this.eval(head.e); for (; i < parts.length; i++) cur = this.step(cur, parts[i], line); return cur; }
    const lname = head.name;
    const v = this.lookupVar(lname);
    if (v) {
      cur = v.ref ? v.ref.get() : v.map.get(v.key ?? lname);
    } else if (this.consts.has(lname)) cur = this.consts.get(lname);
    else if (lname in FF_CONSTS) cur = FF_CONSTS[lname];
    else if (lname in COLOR_LOOKUP) cur = COLOR_LOOKUP[lname];
    else if (lname === "fsbold" || lname === "fsitalic" || lname === "fsunderline" || lname === "fsstrikeout") cur = "fs" + lname[2].toUpperCase() + lname.slice(3);
    else if (lname === "pi") cur = Math.PI;
    else if (lname === "maxint") cur = 2147483647;
    else if (lname === "self") cur = this.form;
    else if (lname === "sender") cur = this.sender ?? this.form;
    else if (this.controls.has(lname)) cur = this.controls.get(lname);
    else if (this.form.props.has(lname) && parts.length === 1) cur = this.form.props.get(lname);
    else if (lname in FF_CONSTS) cur = FF_CONSTS[lname];
    else {
      // Function call with no/with args handled by caller (see evalDesignator)
      throw new PascalError(ERR.UNDECLARED, `Undeclared identifier: '${head.raw ?? lname}'`, line);
    }
    for (; i < parts.length; i++) cur = this.step(cur, parts[i], line);
    return cur;
  }

  /** One designator step: `.member` or `[index]`. */
  step(cur, part, line) {
    if (part.op === "member") {
      if (cur instanceof Control) {
        if (!cur.props.has(part.name) && !["lines", "items", "font"].includes(part.name)) {
          // Unknown property reads as '' / 0 so partial presets still run; teachers see it in the editor instead.
          return cur.props.get(part.name) ?? "";
        }
        return cur.props.get(part.name);
      }
      if (cur instanceof StringList) {
        if (part.name === "count") return cur.count;
        if (part.name === "text") return cur.text;
      }
      if (part.name === "length" && typeof cur === "string") return cur.length;
      throw new PascalError(ERR.UNDECLARED, `Undeclared identifier: '${part.name}'`, line);
    }
    if (part.op === "index") {
      const idx = part.idx.map((e) => this.eval(e));
      if (cur instanceof PView) { idx.unshift(...cur.prefix); cur = cur.arr; }
      if (cur instanceof PArray) return idx.length < cur.dims.length ? new PView(cur, idx) : cur.get(idx, line);
      if (typeof cur === "string") return strChar(cur, idx[0], line);
      if (cur instanceof StringList) {
        const i = idx[0];
        if (i < 0 || i >= cur.count) throw new PascalError(ERR.RANGE, `List index out of bounds (${i})`, line);
        return cur.items[i];
      }
      throw new PascalError(ERR.TYPE, "Array type required", line);
    }
    throw new PascalError(ERR.SYNTAX, "Unexpected call", line);
  }

  /** Store into a designator. */
  assign(des, value, line) {
    const parts = des.parts;
    const head = parts[0], lname = head.name;
    if (parts.length === 1 && head.op !== "expr") {
      const v = this.lookupVar(lname, true);
      if (v?.ref) { v.ref.set(value); return; }
      if (v) {
        const key = v.key ?? lname;
        const decl = this.declType(lname);
        v.map.set(key, decl ? this.coerce(decl, value, line) : value);
        return;
      }
      if (this.form.props.has(lname)) { this.form.props.set(lname, value); return; }
      throw new PascalError(ERR.UNDECLARED, `Undeclared identifier: '${head.raw ?? lname}'`, line);
    }
    const owner = this.resolveParts(parts.slice(0, -1), line);
    const last = parts[parts.length - 1];
    if (last.op === "member") {
      if (owner instanceof Control) { this.setProp(owner, last.name, value, line); return; }
      if (owner instanceof StringList && last.name === "text") { owner.text = String(value); return; }
      throw new PascalError(ERR.UNDECLARED, `Undeclared identifier: '${last.name}'`, line);
    }
    if (last.op === "index") {
      const idx = last.idx.map((e) => this.eval(e));
      if (owner instanceof PView) { owner.arr.set([...owner.prefix, ...idx], value, line); return; }
      if (owner instanceof PArray) { owner.set(idx, value, line); return; }
      if (owner instanceof StringList) { owner.items[idx[0]] = String(value); return; }
      if (typeof owner === "string") {
        // s[i] := 'x' — rebuild the string through the base designator.
        const base = { kind: "designator", parts: parts.slice(0, -1) };
        const i = idx[0];
        if (i < 1 || i > owner.length) throw new PascalError(i === 0 ? ERR.ZERO_INDEX_STR : ERR.RANGE, i === 0 ? "Strings are 1-based: s[0] is invalid" : `Range check error: index ${i} outside 1..${owner.length}`, line);
        if (typeof value !== "string" || value.length !== 1) throw new PascalError(ERR.TYPE, "Incompatible types: 'Char' and 'String'", line);
        this.assign(base, owner.slice(0, i - 1) + value + owner.slice(i), line);
        return;
      }
    }
    throw new PascalError(ERR.SYNTAX, "Cannot assign to this expression", line);
  }

  /** Declared type of a variable (for assignment checks). */
  declType(lname) {
    const f = this.frames[this.frames.length - 1];
    const search = (decls) => { for (const d of decls) if (d.names.includes(lname)) return d.type; return null; };
    if (f.routine) {
      const p = f.routine.params.find((q) => q.name === lname);
      if (p) return p.type;
      const t = search(f.routine.locals);
      if (t) return t;
      if (f.routine.isFn && lname === f.routine.name) return f.routine.returnType;
    }
    return search(this.unit.globals);
  }

  /** Component property write with Delphi-style type checks. */
  setProp(ctl, name, value, line) {
    const textual = ["caption", "text", "name", "hint"];
    if (textual.includes(name) && typeof value !== "string") throw new PascalError(ERR.TYPE, `Incompatible types: 'String' and '${typeName(value)}' (use IntToStr/FloatToStr)`, line);
    if (name === "checked" && typeof value !== "boolean") throw new PascalError(ERR.TYPE, "Incompatible types: 'Boolean'", line);
    if ((name === "value" || name === "itemindex") && typeof value !== "number") throw new PascalError(ERR.TYPE, "Incompatible types: 'Integer'", line);
    if (ctl.props.get(name) instanceof StringList) { ctl.props.get(name).text = String(value); return; }
    ctl.props.set(name, value);
  }

  /** Component/list method invocation (SetFocus, Clear, Lines.Add …). */
  invokeMethod(owner, method, args, line) {
    if (owner instanceof StringList) {
      if (method === "add") { owner.items.push(String(args[0])); return owner.count - 1; }
      if (method === "clear") { owner.items = []; return; }
      if (method === "delete") { owner.items.splice(args[0], 1); return; }
      if (method === "insert") { owner.items.splice(args[0], 0, String(args[1])); return; }
      if (method === "indexof") return owner.items.indexOf(String(args[0]));
    }
    if (owner instanceof Control) {
      if (method === "setfocus" || method === "show" || method === "hide" || method === "bringtofront" || method === "repaint") return;
      if (method === "clear") { owner.props.set("text", ""); owner.props.get("lines").items = []; owner.props.get("items").items = []; return; }
      if (method === "close") return;
    }
    throw new PascalError(ERR.UNDECLARED, `Undeclared identifier: '${method}'`, line);
  }

  /* ----- expressions ----- */
  /** @returns {any} */
  eval(e) {
    switch (e.kind) {
      case "lit": return e.v;
      case "designator": return this.evalDesignator(e);
      case "un": {
        const v = this.eval(e.e);
        if (e.op === "not") {
          if (typeof v === "boolean") return !v;
          if (typeof v === "number") return ~v;
          throw new PascalError(ERR.TYPE, "Operator NOT not applicable to this operand", e.line);
        }
        if (typeof v !== "number") throw new PascalError(ERR.TYPE, "Operator not applicable to this operand type", e.line);
        return e.op === "-" ? -v : v;
      }
      case "cast": return this.eval(e.e); // TButton(Sender) / Sender as TButton: components are plain objects at runtime
      case "is": { const v = this.eval(e.e); return v instanceof Control && !!classByName(e.cls) && isSubclass(v.type, classByName(e.cls).name); }
      case "set": return e.items.map((it) => (it.hi ? { lo: this.eval(it.lo), hi: this.eval(it.hi) } : this.eval(it.lo)));
      case "bin": return this.binary(e);
      default: throw new PascalError(ERR.SYNTAX, "Bad expression", e.line);
    }
  }

  evalDesignator(e) {
    const parts = e.parts, head = parts[0], lname = head.name;
    if (head.op === "expr") return this.resolveParts(parts.filter((p) => p.op !== "call"), e.line);
    const second = parts[1];
    // Function call: Name(args) or bare no-arg function (Random, Pi handled above)
    const isCallShape = (second?.op === "call" && parts.length === 2) || parts.length === 1;
    if (isCallShape && !this.lookupVar(lname) && !this.controls.has(lname) && !this.consts.has(lname)) {
      const argNodes = second?.op === "call" ? second.args : [];
      const user = this.unit.routines.get(lname);
      if (user && user.isFn) {
        const args = user.params.map((p, i) => (p.byRef ? this.makeRef(argNodes[i], e.line) : this.eval(argNodes[i])));
        return this.callRoutine(user, args);
      }
      const fn = BUILTIN_FUNCS[lname];
      if (fn) return fn(this, argNodes, e.line);
      if (second?.op === "call" && argNodes.length === 1 && classByName(head.raw ?? lname)) return this.eval(argNodes[0]); // TButton(Sender)
    }
    // `memo.Lines.Count`, `lst.Items.Count`, `edt.Text[i]`, `arr[i,j]`, `s[i]`
    return this.resolveParts(parts.filter((p) => p.op !== "call"), e.line);
  }

  binary(e) {
    const { op, line } = e;
    // Short-circuit boolean evaluation (Delphi default {$B-}).
    if (op === "and" || op === "or") {
      const l = this.eval(e.l);
      if (typeof l === "boolean") {
        if (op === "and" && !l) { this.eval(e.r); return false; }
        const r = this.eval(e.r);
        if (typeof r !== "boolean") throw new PascalError(ERR.TYPE, "Boolean expected", line);
        return op === "and" ? l && r : l || r;
      }
      const r = this.eval(e.r);
      if (typeof l === "number" && typeof r === "number") return op === "and" ? l & r : l | r;
      throw new PascalError(ERR.TYPE, `Operator ${op.toUpperCase()} not applicable to these operands`, line);
    }
    const l = this.eval(e.l), r = this.eval(e.r);
    switch (op) {
      case "+": if (typeof l === "string" && typeof r === "string") return l + r;
        if (typeof l === "number" && typeof r === "number") return l + r;
        throw new PascalError(ERR.TYPE, `Incompatible types: '${typeName(l)}' and '${typeName(r)}'`, line);
      case "-": case "*": case "/": case "div": case "mod": case "shl": case "shr": {
        if (typeof l !== "number" || typeof r !== "number") throw new PascalError(ERR.TYPE, `Operator ${op.toUpperCase()} not applicable to '${typeName(l)}' and '${typeName(r)}'`, line);
        if (op === "-") return l - r;
        if (op === "*") return l * r;
        if (op === "shl") return l << r;
        if (op === "shr") return l >>> r;
        if (r === 0) throw new PascalError(ERR.DIV_ZERO, op === "/" ? "Floating point division by zero" : "Division by zero", line);
        if (op === "/") return l / r;
        if (!Number.isInteger(l) || !Number.isInteger(r)) throw new PascalError(ERR.TYPE, `Operator ${op.toUpperCase()} needs Integer operands`, line);
        return op === "div" ? Math.trunc(l / r) : l % r;
      }
      case "xor": return typeof l === "boolean" ? l !== r : l ^ r;
      case "=": return equalVals(l, r);
      case "<>": return !equalVals(l, r);
      case "<": case "<=": case ">": case ">=": {
        if (typeof l !== typeof r) throw new PascalError(ERR.TYPE, `Incompatible types: '${typeName(l)}' and '${typeName(r)}'`, line);
        return op === "<" ? l < r : op === "<=" ? l <= r : op === ">" ? l > r : l >= r;
      }
      case "in": {
        if (!Array.isArray(r)) throw new PascalError(ERR.TYPE, "Set expected after IN", line);
        return r.some((it) => (typeof it === "object" && it !== null ? l >= it.lo && l <= it.hi : l === it));
      }
      default: throw new PascalError(ERR.SYNTAX, `Unknown operator ${op}`, line);
    }
  }
}

/* ─────────────────────────── helpers & built-ins ─────────────────────────── */

function typeName(v) {
  if (typeof v === "string") return v.length === 1 ? "Char" : "String";
  if (typeof v === "number") return Number.isInteger(v) ? "Integer" : "Extended";
  if (typeof v === "boolean") return "Boolean";
  return "Pointer";
}
function equalVals(l, r) {
  if (typeof l !== typeof r && !(l === null || r === null)) throw new PascalError(ERR.TYPE, `Incompatible types: '${typeName(l)}' and '${typeName(r)}'`);
  return l === r;
}
/** 1-based character access with Delphi range semantics. */
function strChar(s, i, line) {
  if (!Number.isInteger(i)) throw new PascalError(ERR.TYPE, "String index must be an Integer", line);
  if (i === 0) throw new PascalError(ERR.ZERO_INDEX_STR, "Strings are 1-based: s[0] is invalid, use s[1] for the first character", line);
  if (i < 1 || i > s.length) throw new PascalError(ERR.RANGE, `Range check error: index ${i} outside 1..${s.length}`, line);
  return s[i - 1];
}
const needStr = (v, fn, line) => { if (typeof v !== "string") throw new PascalError(ERR.TYPE, `${fn}: String expected`, line); return v; };
const needNum = (v, fn, line) => { if (typeof v !== "number") throw new PascalError(ERR.TYPE, `${fn}: numeric argument expected`, line); return v; };

/** Parses Delphi-style numeric text (no thousands separator, '.' decimal). */
function parseNumberText(s, int, line) {
  const t = needStr(s, "StrToInt/StrToFloat", line).trim();
  const ok = int ? /^[+-]?\d+$/.test(t) : /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t);
  if (!ok) throw new PascalError(ERR.CONVERT, `'${s}' is not a valid ${int ? "integer" : "floating point"} value`, line);
  return int ? parseInt(t, 10) : parseFloat(t);
}

/** Formats a number the way FloatToStrF does for the common formats. */
function floatToStrF(v, fmt, prec, digits) {
  if (fmt === FF_CONSTS.fffixed) return v.toFixed(digits);
  if (fmt === FF_CONSTS.ffnumber) return v.toFixed(digits).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (fmt === FF_CONSTS.ffcurrency) return "R" + v.toFixed(digits).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (fmt === FF_CONSTS.ffexponent) return v.toExponential(Math.max(0, prec - 1)).toUpperCase().replace("E+", "E+").replace(/E([+-])(\d)$/, "E$10$2");
  return String(parseFloat(v.toPrecision(prec || 15)));
}

/** @type {Record<string, (it:Interpreter, a:any[], line:number)=>any>} functions (args are AST nodes) */
const BUILTIN_FUNCS = {
  length: (it, a, ln) => { const v = it.eval(a[0]); if (typeof v === "string") return v.length; if (v instanceof StringList) return v.count; throw new PascalError(ERR.TYPE, "Length: String expected", ln); },
  copy: (it, a, ln) => {
    const s = needStr(it.eval(a[0]), "Copy", ln), st = needNum(it.eval(a[1]), "Copy", ln), n = needNum(it.eval(a[2]), "Copy", ln);
    return s.substr(Math.max(st, 1) - 1, Math.max(n, 0)); // Delphi clamps a start < 1 to 1
  },
  pos: (it, a, ln) => needStr(it.eval(a[1]), "Pos", ln).indexOf(needStr(it.eval(a[0]), "Pos", ln)) + 1, // 1-based, 0 = not found
  upcase: (it, a, ln) => needStr(it.eval(a[0]), "UpCase", ln).toUpperCase(),
  uppercase: (it, a, ln) => needStr(it.eval(a[0]), "UpperCase", ln).toUpperCase(),
  lowercase: (it, a, ln) => needStr(it.eval(a[0]), "LowerCase", ln).toLowerCase(),
  trim: (it, a, ln) => needStr(it.eval(a[0]), "Trim", ln).trim(),
  chr: (it, a, ln) => String.fromCharCode(needNum(it.eval(a[0]), "Chr", ln)),
  ord: (it, a, ln) => { const v = it.eval(a[0]); if (typeof v === "string" && v.length === 1) return v.charCodeAt(0); if (typeof v === "boolean") return +v; if (typeof v === "number") return v; throw new PascalError(ERR.TYPE, "Ord: ordinal expected", ln); },
  strtoint: (it, a, ln) => parseNumberText(it.eval(a[0]), true, ln),
  strtofloat: (it, a, ln) => parseNumberText(it.eval(a[0]), false, ln),
  strtointdef: (it, a, ln) => { try { return parseNumberText(it.eval(a[0]), true, ln); } catch { return needNum(it.eval(a[1]), "StrToIntDef", ln); } },
  trystrtoint: (it, a, ln) => { const ref = it.makeRef(a[1], ln); try { ref.set(parseNumberText(it.eval(a[0]), true, ln)); return true; } catch { return false; } },
  trystrtofloat: (it, a, ln) => { const ref = it.makeRef(a[1], ln); try { ref.set(parseNumberText(it.eval(a[0]), false, ln)); return true; } catch { return false; } },
  inttostr: (it, a, ln) => { const v = needNum(it.eval(a[0]), "IntToStr", ln); if (!Number.isInteger(v)) throw new PascalError(ERR.TYPE, "IntToStr: Integer expected, got Real (use FloatToStr or Round)", ln); return String(v); },
  floattostr: (it, a, ln) => String(parseFloat(needNum(it.eval(a[0]), "FloatToStr", ln).toPrecision(15))),
  floattostrf: (it, a, ln) => floatToStrF(needNum(it.eval(a[0]), "FloatToStrF", ln), it.eval(a[1]), it.eval(a[2]), it.eval(a[3])),
  round: (it, a, ln) => roundHalfEven(needNum(it.eval(a[0]), "Round", ln)),
  trunc: (it, a, ln) => Math.trunc(needNum(it.eval(a[0]), "Trunc", ln)),
  frac: (it, a, ln) => { const v = needNum(it.eval(a[0]), "Frac", ln); return v - Math.trunc(v); },
  int: (it, a, ln) => Math.trunc(needNum(it.eval(a[0]), "Int", ln)),
  abs: (it, a, ln) => Math.abs(needNum(it.eval(a[0]), "Abs", ln)),
  sqr: (it, a, ln) => { const v = needNum(it.eval(a[0]), "Sqr", ln); return v * v; },
  sqrt: (it, a, ln) => Math.sqrt(needNum(it.eval(a[0]), "Sqrt", ln)),
  power: (it, a, ln) => Math.pow(needNum(it.eval(a[0]), "Power", ln), needNum(it.eval(a[1]), "Power", ln)),
  floor: (it, a, ln) => Math.floor(needNum(it.eval(a[0]), "Floor", ln)),
  ceil: (it, a, ln) => Math.ceil(needNum(it.eval(a[0]), "Ceil", ln)),
  odd: (it, a, ln) => Math.abs(needNum(it.eval(a[0]), "Odd", ln)) % 2 === 1,
  succ: (it, a) => { const v = it.eval(a[0]); return typeof v === "string" ? String.fromCharCode(v.charCodeAt(0) + 1) : v + 1; },
  pred: (it, a) => { const v = it.eval(a[0]); return typeof v === "string" ? String.fromCharCode(v.charCodeAt(0) - 1) : v - 1; },
  min: (it, a) => Math.min(it.eval(a[0]), it.eval(a[1])),
  max: (it, a) => Math.max(it.eval(a[0]), it.eval(a[1])),
  sametext: (it, a, ln) => needStr(it.eval(a[0]), "SameText", ln).toLowerCase() === needStr(it.eval(a[1]), "SameText", ln).toLowerCase(),
  random: (it, a, ln) => (a.length ? Math.floor(it.rand() * needNum(it.eval(a[0]), "Random", ln)) : it.rand()),
  randomrange: (it, a, ln) => { const lo = needNum(it.eval(a[0]), "RandomRange", ln), hi = needNum(it.eval(a[1]), "RandomRange", ln); return lo + Math.floor(it.rand() * (hi - lo)); }, // hi exclusive, as in Delphi
  inputbox: (it, a, ln) => {
    const [title, prompt, def] = a.map((n) => needStr(it.eval(n), "InputBox", ln));
    return String(it.inputBox(title, prompt, def) ?? def);
  },
  isdigit: (it, a) => /^[0-9]$/.test(it.eval(a[0]))
};

/** @type {Record<string, (it:Interpreter, a:any[], line:number)=>void>} procedures (args are AST nodes) */
const BUILTIN_PROCS = {
  delete: (it, a, ln) => {
    const ref = it.makeRef(a[0], ln), s = needStr(ref.get(), "Delete", ln), i = it.eval(a[1]), n = it.eval(a[2]);
    if (i < 1 || i > s.length) { if (i === 0) throw new PascalError(ERR.ZERO_INDEX_STR, "Strings are 1-based: Delete index 0 is invalid", ln); return; }
    ref.set(s.slice(0, i - 1) + s.slice(i - 1 + n));
  },
  insert: (it, a, ln) => {
    const src = needStr(it.eval(a[0]), "Insert", ln), ref = it.makeRef(a[1], ln), s = needStr(ref.get(), "Insert", ln), i = it.eval(a[2]);
    if (i === 0) throw new PascalError(ERR.ZERO_INDEX_STR, "Strings are 1-based: Insert index 0 is invalid", ln);
    const at = Math.min(Math.max(i, 1), s.length + 1) - 1;
    ref.set(s.slice(0, at) + src + s.slice(at));
  },
  inc: (it, a, ln) => { const r = it.makeRef(a[0], ln); const by = a[1] ? it.eval(a[1]) : 1; const v = r.get(); r.set(typeof v === "string" ? String.fromCharCode(v.charCodeAt(0) + by) : v + by); },
  dec: (it, a, ln) => { const r = it.makeRef(a[0], ln); const by = a[1] ? it.eval(a[1]) : 1; const v = r.get(); r.set(typeof v === "string" ? String.fromCharCode(v.charCodeAt(0) - by) : v - by); },
  showmessage: (it, a) => { it.log.push(String(it.eval(a[0]))); },
  randomize: () => {},
  halt: () => { throw new ExitSignal(); }
};
