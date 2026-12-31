/**
 * @file ide-state.js
 * Single source of truth for one IDE session: form, components, Unit1.pas text, selection,
 * snap-grid flag, DFM export/import and undo/redo. Snapshots are plain JSON so they can be stored in
 * Firestore (`codeSnapshot`, `dfmSnapshot`) and re-run by test-runner.js in isolation.
 *
 * Subscribers receive `(state, reason)` where reason is one of
 * "all" | "select" | "geometry" | "props" | "structure" | "code" | "view".
 */
import { getPaletteSpec, defaultProps, FOCUS_TYPES, WHITE_TYPES, CAPTION_TYPES, TEXT_TYPES, CONTAINER_TYPES, BITBTN_KINDS, isPascalConstant } from "./ide-palette-data.js";
import { buildUnit, ensureHandler, applyRename, syncDeclarations, isIdentifier } from "./unit-codegen.js";

/** @typedef {{id?:string,type:string,name:string,left?:number,top?:number,width?:number,height?:number,caption?:string,text?:string,color?:string,tabOrder?:number,events?:Record<string,string>,[k:string]:any}} ComponentDesc */
/** @typedef {{form:Record<string,any>, components:ComponentDesc[], unitCode:string}} IdeSnapshot */

const HISTORY_LIMIT = 100;
/** Height of the simulated title bar; form.height includes it (client height = height − 28). */
export const FORM_CAPTION_H = 28;
const GRID = 8;

/** Deep clone for JSON-safe data. @template T @param {T} v @returns {T} */
export function clone(v) {
  return typeof structuredClone === "function" ? structuredClone(v) : JSON.parse(JSON.stringify(v));
}

let idCounter = 0;
/** Runtime-only component id. @returns {string} */
const newId = () => `c${Date.now().toString(36)}${(idCounter++).toString(36)}`;

const FORM_DEFAULTS = {
  name: "Form1", caption: "Form1", left: 16, top: 8, width: 500, height: 320, color: "clBtnFace",
  fontSize: 8, fontColor: "clBlack", fontBold: false, fontItalic: false, fontUnderline: false, events: {}
};

/** @param {any} v @returns {string} DFM literal. */
function dfmValue(v) {
  if (typeof v === "number") return String(v);
  if (typeof v === "boolean") return v ? "True" : "False";
  const s = String(v);
  return isPascalConstant(s) ? s : `'${s.replace(/'/g, "''")}'`;
}

/** Holds mutable IDE state with immutable-style snapshots for history. */
export class IdeState {
  /** @param {Partial<IdeSnapshot>} [init] */
  constructor(init = {}) {
    /** @type {Record<string,any>} */ this.form = { ...FORM_DEFAULTS, ...clone(init.form ?? {}) };
    /** @type {ComponentDesc[]} */ this.components = clone(init.components ?? []);
    for (const c of this.components) { c.id ??= newId(); c.events ??= {}; }
    this.unitCode = init.unitCode ?? "";
    /** @type {"design"|"code"|"dfm"} */ this.activeTab = "design";
    /** "form" or a component id. */ this.selectedId = "form";
    this.snapGrid = true;
    /** "delphi" → Button1, Edit1 (real Delphi defaults); "prefix" → btn1, edt1. Tasks may choose. @type {"delphi"|"prefix"} */
    this.namingMode = "delphi";
    /** Component type armed in the palette ("click on the form to place"). @type {string|null} */ this.pendingType = null;
    /** @type {IdeSnapshot[]} */ this.historyStack = [];
    /** @type {IdeSnapshot[]} */ this.redoStack = [];
    /** @type {Set<(s:IdeState, reason:string)=>void>} */ this.listeners = new Set();
  }

  /** Builds state from a task's `starterPreset` (spec §4.1). @param {any} preset @returns {IdeState} */
  static fromPreset(preset) {
    return new IdeState({ form: preset.form, components: preset.components, unitCode: preset.unitCode });
  }

  /** A blank "New Application": empty Form1 and its generated unit. @returns {IdeState} */
  static blank() {
    const s = new IdeState({ form: { caption: "Form1" }, components: [], unitCode: "" });
    s.unitCode = buildUnit(s, "", "");
    return s;
  }

  /** @returns {IdeSnapshot} Deep copy safe to store or hand to the test runner. */
  snapshot() { return clone({ form: this.form, components: this.components, unitCode: this.unitCode }); }

  /** Replace content with a snapshot (no history entry). @param {IdeSnapshot} s */
  restore(s) {
    this.form = { ...FORM_DEFAULTS, ...clone(s.form) };
    this.components = clone(s.components);
    for (const c of this.components) { c.id ??= newId(); c.events ??= {}; }
    this.unitCode = s.unitCode;
    if (this.selectedId !== "form" && !this.components.some((c) => c.id === this.selectedId)) this.selectedId = "form";
    this.emit("all");
  }

  /** Subscribe to changes. @param {(s:IdeState, reason:string)=>void} fn @returns {() => void} */
  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  /** @param {string} [reason] */
  emit(reason = "all") { for (const fn of this.listeners) fn(this, reason); }

  /** Pushes an undo step for the CURRENT content (call once at the start of a drag/edit). */
  pushHistory() {
    this.historyStack.push(this.snapshot());
    if (this.historyStack.length > HISTORY_LIMIT) this.historyStack.shift();
    this.redoStack = [];
  }

  /**
   * Applies a mutation as ONE undo step.
   * @param {(draft:IdeState)=>void} mutate @param {string} [reason]
   */
  commit(mutate, reason = "all") { this.pushHistory(); mutate(this); this.emit(reason); }

  /** Sets Unit1.pas text (one undo step per call; callers should debounce). @param {string} code */
  setUnitCode(code) { if (code !== this.unitCode) this.commit((s) => { s.unitCode = code; }, "code"); }

  /** @returns {boolean} true if something was undone. */
  undo() {
    const prev = this.historyStack.pop();
    if (!prev) return false;
    this.redoStack.push(this.snapshot()); this.restore(prev); return true;
  }
  /** @returns {boolean} true if something was redone. */
  redo() {
    const next = this.redoStack.pop();
    if (!next) return false;
    this.historyStack.push(this.snapshot()); this.restore(next); return true;
  }

  /* ───────────── selection & lookup ───────────── */

  /** @param {string} name @returns {ComponentDesc|undefined} case-insensitive lookup */
  find(name) { return this.components.find((c) => c.name.toLowerCase() === String(name).toLowerCase()); }
  /** @param {string} id @returns {ComponentDesc|undefined} */
  byId(id) { return this.components.find((c) => c.id === id); }
  /** The selected component, or the form. @returns {Record<string,any>} */
  get target() { return this.selectedId === "form" ? this.form : (this.byId(this.selectedId) ?? this.form); }
  get targetIsForm() { return this.target === this.form; }

  /** @param {string} id "form" or component id */
  select(id) { this.selectedId = id; this.emit("select"); }

  /* ───────────── components ───────────── */

  /** Snap helper (8×8 grid when enabled). @param {number} n */
  snap(n) { return this.snapGrid ? Math.round(n / GRID) * GRID : Math.round(n); }

  /** @param {string} type @returns {string} unused Delphi-style name like btn1, edt2 */
  uniqueName(type) {
    const base = this.namingMode === "prefix" ? getPaletteSpec(type).prefix : type.replace(/^T/, "");
    const taken = new Set([this.form.name, ...this.components.map((c) => c.name)].map((n) => n.toLowerCase()));
    let i = 1; while (taken.has(`${base}${i}`.toLowerCase())) i++;
    return `${base}${i}`;
  }

  /** Children (direct) of a container component, by container name. @param {string} name @returns {ComponentDesc[]} */
  children(name) { return this.components.filter((c) => c.parent && c.parent.toLowerCase() === name.toLowerCase()); }

  /** All descendants (children, grandchildren…). @param {string} name @returns {ComponentDesc[]} */
  descendants(name) { return this.children(name).flatMap((c) => [c, ...this.descendants(c.name)]); }

  /** Absolute position on the form surface (sums parent offsets). @param {ComponentDesc} c @returns {{x:number,y:number}} */
  absPos(c) {
    let x = c.left ?? 0, y = c.top ?? 0, p = c.parent && this.find(c.parent);
    for (let guard = 0; p && guard < 20; guard++) { x += p.left ?? 0; y += p.top ?? 0; p = p.parent && this.find(p.parent); }
    return { x, y };
  }

  /**
   * Re-parents a component, keeping its on-screen position (one undo step).
   * @param {string} id @param {string|null} parentName null = the form @param {boolean} [record] false when already inside an undo step (e.g. end of a drag)
   */
  setParent(id, parentName, record = true) {
    const c = this.byId(id); if (!c || (c.parent ?? null) === parentName) return;
    if (parentName && (parentName === c.name || this.descendants(c.name).some((d) => d.name === parentName))) return; // no cycles
    const abs = this.absPos(c), np = parentName ? this.find(parentName) : null, off = np ? this.absPos(np) : { x: 0, y: 0 };
    const apply = (s) => { const t = s.byId(id); if (parentName) t.parent = parentName; else delete t.parent; t.left = Math.max(0, s.snap(abs.x - off.x)); t.top = Math.max(0, s.snap(abs.y - off.y)); };
    if (record) this.commit(apply, "structure"); else { apply(this); this.emit("structure"); }
  }

  /**
   * Drops a new component on the form (one undo step) and selects it.
   * @param {string} type @param {number} x @param {number} y @param {Record<string,any>} [overrides]
   * @returns {ComponentDesc}
   */
  addComponent(type, x, y, overrides = {}) {
    const name = overrides.name ?? this.uniqueName(type);
    const comp = { id: newId(), name, ...defaultProps(type), ...overrides,
      left: Math.max(0, this.snap(x)), top: Math.max(0, this.snap(y)) };
    if (!comp.parent) delete comp.parent;
    // Delphi defaults: Caption/Text/Lines start as the component's name (Button1, Edit1, Memo1…).
    if (CAPTION_TYPES.includes(type) && comp.caption === undefined) comp.caption = name;
    if (TEXT_TYPES.includes(type) && type !== "TMemo" && type !== "TRichEdit" && overrides.text === undefined) comp.text = name;
    if ((type === "TMemo" || type === "TRichEdit") && overrides.lines === undefined) comp.lines = [name];
    if (type === "TBitBtn" && overrides.caption === undefined) comp.caption = BITBTN_KINDS.bkCustom.caption;
    if (FOCUS_TYPES.includes(type) && comp.tabOrder === undefined) comp.tabOrder = this.components.filter((c) => (c.parent ?? null) === (comp.parent ?? null) && FOCUS_TYPES.includes(c.type)).length;
    comp.events = { ...(overrides.events ?? {}) };
    this.commit((s) => {
      s.components.push(comp);
      s.unitCode = syncDeclarations(s.unitCode, s);
      s.selectedId = comp.id;
    }, "structure");
    return comp;
  }

  /** Deletes the selected component (not the form). @returns {boolean} */
  deleteSelected() {
    if (this.selectedId === "form") return false;
    this.commit((s) => {
      const doomed = new Set([s.byId(s.selectedId).name, ...s.descendants(s.byId(s.selectedId).name).map((d) => d.name)]);
      s.components = s.components.filter((c) => !doomed.has(c.name));
      s.selectedId = "form";
      s.unitCode = syncDeclarations(s.unitCode, s);
    }, "structure");
    return true;
  }

  /** Reorders z-order: "front" or "back". @param {"front"|"back"} where */
  reorderSelected(where) {
    const i = this.components.findIndex((c) => c.id === this.selectedId);
    if (i < 0) return;
    this.commit((s) => { const [c] = s.components.splice(i, 1); where === "front" ? s.components.push(c) : s.components.unshift(c); }, "structure");
  }

  /**
   * Sets one property on the selected target, with Name refactoring (code, handlers, declarations).
   * @param {string} key @param {any} value
   * @returns {{ok:boolean, mirror?:string, error?:string}} `mirror` is the "Visual → Code" line.
   */
  setProp(key, value) {
    const t = this.target;
    if (key === "name") {
      const name = String(value).trim();
      if (!isIdentifier(name)) return { ok: false, error: `'${name}' is not a valid Pascal identifier (letters, digits, underscore; not starting with a digit).` };
      if (name === t.name) return { ok: true };
      const clash = name.toLowerCase() === (t === this.form ? "" : this.form.name.toLowerCase()) || this.components.some((c) => c !== t && c.name.toLowerCase() === name.toLowerCase());
      if (clash) return { ok: false, error: `A component named '${name}' already exists.` };
      const old = t.name;
      this.commit((s) => {
        const tt = s.target;
        for (const ch of s.components) if (ch.parent && ch.parent.toLowerCase() === old.toLowerCase()) ch.parent = name; // keep nesting intact
        s.unitCode = applyRename(s.unitCode, s, tt, name);
      }, "structure");
      return { ok: true, mirror: `Renamed ${old} → ${name} (declarations and handlers updated in Unit1.pas)` };
    }
    this.commit((s) => {
      const tt = s.target;
      tt[key] = value;
      if (key === "kind" && BITBTN_KINDS[value]) tt.caption = BITBTN_KINDS[value].caption; // TBitBtn.Kind sets a matching caption
      if (tt.type === "TSpinEdit" && ["value", "minValue", "maxValue"].includes(key)) { // keep Value inside Min..Max
        if (tt.maxValue > tt.minValue) tt.value = Math.min(tt.maxValue, Math.max(tt.minValue, tt.value ?? 0));
      }
    }, "props");
    return { ok: true, mirror: this.mirrorFor(t, key, value) };
  }

  /** "Visual Action → Pascal Line Mirror" text for a property change. */
  mirrorFor(t, key, value) {
    const prop = { fontSize: "Font.Size", fontColor: "Font.Color", fontBold: "Font.Style", fontItalic: "Font.Style", fontUnderline: "Font.Style", itemIndex: "ItemIndex", minValue: "MinValue", maxValue: "MaxValue", tabOrder: "TabOrder" }[key]
      ?? key[0].toUpperCase() + key.slice(1);
    if (key === "fontBold" || key === "fontItalic" || key === "fontUnderline") {
      const st = { fontBold: "fsBold", fontItalic: "fsItalic", fontUnderline: "fsUnderline" }[key];
      return `${t.name}.Font.Style := [${t.fontBold ? "fsBold" : ""}${[t.fontItalic && "fsItalic", t.fontUnderline && "fsUnderline"].filter(Boolean).map((x, i) => (t.fontBold || i ? ", " : "") + x).join("")}];  // ${st}`;
    }
    if (Array.isArray(value)) return `${t.name}.${prop}.CommaText := '${value.join(",").replace(/'/g, "''")}';`;
    const lit = typeof value === "string" && !isPascalConstant(value) ? `'${value.replace(/'/g, "''")}'` : typeof value === "boolean" ? (value ? "True" : "False") : value;
    return `${t.name}.${prop} := ${lit};`;
  }

  /**
   * Generates (if missing) the event handler and returns where to put the caret in Unit1.pas.
   * @param {string} eventName @param {string} [id] Defaults to the selection.
   * @returns {{handler:string, caret:number}}
   */
  openHandler(eventName, id = this.selectedId) {
    const t = id === "form" ? this.form : this.byId(id);
    if (!t) throw new Error("No such component");
    let res;
    this.commit((s) => {
      const tt = id === "form" ? s.form : s.byId(id);
      res = ensureHandler(s.unitCode, s, tt, eventName);
      s.unitCode = res.code;
    }, "code");
    return { handler: res.handler, caret: res.caret };
  }

  /** Select + z/tab helpers for keyboard nudging (spec §6.6). @param {number} dx @param {number} dy @param {boolean} big */
  nudgeSelected(dx, dy, big) {
    const c = this.byId(this.selectedId); if (!c) return;
    const step = big ? GRID : 1;
    this.commit((s) => { const t = s.byId(s.selectedId); t.left = Math.max(0, t.left + dx * step); t.top = Math.max(0, t.top + dy * step); }, "geometry");
  }

  /* ───────────── DFM ───────────── */

  /**
   * Serialises the form to Unit1.dfm text. Nested components (Parent) are written as nested `object … end`
   * blocks, exactly like Delphi; their Left/Top are relative to the parent.
   * @returns {string}
   */
  exportDFM() {
    const lines = [];
    const font = (c, pad) => {
      if (c.fontColor && c.fontColor !== "clBlack") lines.push(`${pad}Font.Color = ${c.fontColor}`);
      if (c.fontSize && c.fontSize !== 8) lines.push(`${pad}Font.Size = ${c.fontSize}`);
      const st = [c.fontBold && "fsBold", c.fontItalic && "fsItalic", c.fontUnderline && "fsUnderline"].filter(Boolean);
      if (st.length) lines.push(`${pad}Font.Style = [${st.join(", ")}]`);
    };
    const events = (c, pad) => { for (const [e, h] of Object.entries(c.events ?? {})) if (h) lines.push(`${pad}${e} = ${h}`); };
    const strings = (key, label, c, pad) => { if (c[key]?.length) lines.push(`${pad}${label} = (`, ...c[key].map((x, i, a) => `${pad}  ${dfmValue(x)}${i === a.length - 1 ? ")" : ""}`)); };
    const f = this.form;
    lines.push(`object ${f.name}: T${f.name}`,
      `  Left = ${f.left}`, `  Top = ${f.top}`, `  Caption = ${dfmValue(f.caption)}`,
      `  ClientHeight = ${Math.max(100, f.height - FORM_CAPTION_H)}`, `  ClientWidth = ${f.width}`, `  Color = ${f.color}`);
    font(f, "  "); events(f, "  ");
    const emit = (c, depth) => {
      const pad = "  ".repeat(depth), p2 = `${pad}  `;
      lines.push(`${pad}object ${c.name}: ${c.type}`, `${p2}Left = ${c.left}`, `${p2}Top = ${c.top}`, `${p2}Width = ${c.width}`, `${p2}Height = ${c.height}`);
      if (c.caption) lines.push(`${p2}Caption = ${dfmValue(c.caption)}`);
      if (c.text) lines.push(`${p2}Text = ${dfmValue(c.text)}`);
      const defColor = WHITE_TYPES.includes(c.type) ? "clWindow" : "clBtnFace";
      if (c.color && c.color !== defColor && !(c.color === "clWhite" && defColor === "clWindow")) lines.push(`${p2}Color = ${c.color}`);
      font(c, p2);
      if (c.checked) lines.push(`${p2}Checked = True`);
      if (c.type === "TSpinEdit") lines.push(`${p2}MaxValue = ${c.maxValue ?? 100}`, `${p2}MinValue = ${c.minValue ?? 0}`, `${p2}Value = ${c.value ?? 0}`);
      if (c.kind && c.kind !== "bkCustom") lines.push(`${p2}Kind = ${c.kind}`);
      if (c.type === "TImage" && c.stretch) lines.push(`${p2}Stretch = True`);
      if (c.type === "TShape" && c.shape && c.shape !== "stRectangle") lines.push(`${p2}Shape = ${c.shape}`);
      if (FOCUS_TYPES.includes(c.type)) lines.push(`${p2}TabOrder = ${c.tabOrder ?? 0}`);
      if (typeof c.itemIndex === "number" && c.itemIndex >= 0) lines.push(`${p2}ItemIndex = ${c.itemIndex}`);
      strings("lines", "Lines.Strings", c, p2); if (c.type !== "TMemo" && c.type !== "TRichEdit") strings("items", "Items.Strings", c, p2);
      events(c, p2);
      for (const ch of this.children(c.name)) emit(ch, depth + 1);
      lines.push(`${pad}end`);
    };
    for (const c of this.components.filter((x) => !x.parent || !this.find(x.parent))) emit(c, 1);
    lines.push("end");
    return lines.join("\n");
  }

  /**
   * Parses DFM text produced by {@link IdeState#exportDFM} back into form + components (one undo step).
   * Nested `object` blocks become components whose `parent` is the enclosing object's name.
   * @param {string} text
   * @throws {Error} On malformed input.
   */
  importDFM(text) {
    const form = {}, comps = [], stack = [];
    let cur = null, listKey = null;
    const parseVal = (raw) => {
      if (/^'.*'$/.test(raw)) return raw.slice(1, -1).replace(/''/g, "'");
      if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw);
      if (/^(True|False)$/i.test(raw)) return raw.toLowerCase() === "true";
      return raw;
    };
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      if (listKey) { // multi-line string list: 'a'\n 'b')
        const closes = line.endsWith(")");
        cur[listKey].push(String(parseVal(closes ? line.slice(0, -1) : line)));
        if (closes) listKey = null;
        continue;
      }
      const obj = /^object\s+(\w+)\s*:\s*(\w+)$/i.exec(line);
      if (obj) {
        if (!stack.length) { cur = form; form.name = obj[1]; }
        else { cur = { type: obj[2], name: obj[1] }; if (stack.length > 1) cur.parent = stack[stack.length - 1].name; comps.push(cur); }
        stack.push(cur); continue;
      }
      if (/^end$/i.test(line)) { stack.pop(); cur = stack[stack.length - 1] ?? null; continue; }
      const prop = /^([\w.]+)\s*=\s*(.*)$/.exec(line);
      if (!prop || !cur) throw new Error(`Bad DFM line: ${line}`);
      const [, key, rawVal] = prop;
      if (/^(Lines|Items)\.Strings$/.test(key) && rawVal === "(") { listKey = key.startsWith("Lines") ? "lines" : "items"; cur[listKey] = []; continue; }
      if (key === "Font.Style") { const st = rawVal.replace(/[[\]\s]/g, "").split(","); cur.fontBold = st.includes("fsBold"); cur.fontItalic = st.includes("fsItalic"); cur.fontUnderline = st.includes("fsUnderline"); continue; }
      const val = parseVal(rawVal);
      if (/^On[A-Z]/.test(key)) (cur.events ??= {})[key] = String(val);
      else if (key === "ClientHeight") cur.height = Number(val) + FORM_CAPTION_H;
      else if (key === "ClientWidth") cur.width = Number(val);
      else cur[key.startsWith("Font.") ? "font" + key.slice(5) : key[0].toLowerCase() + key.slice(1)] = val;
    }
    this.commit((s) => { s.form = { ...FORM_DEFAULTS, ...s.form, ...form }; s.components = comps.map((c) => ({ id: newId(), events: {}, ...c })); s.selectedId = "form"; }, "all");
  }
}
