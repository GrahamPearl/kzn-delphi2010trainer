/**
 * @file vcl-catalog.js
 * Data table describing the VCL classes, enumerations, constants and RTL routines available to Grade 10
 * Object Pascal code: which unit declares each, property and method types, and events.
 * The static compiler (ide-compiler.js) reads it to resolve identifiers and check types exactly like DCC32
 * would; the palette/inspector can migrate to it later (phase P0-a of the design).
 *
 * Type names used here: Integer, Extended (= Real/Double), String, Char, Boolean, TColor, class names,
 * enumeration names (TShapeType …), `set of X`, and the pseudo-types Number, Ordinal, Any (routine parameters).
 */

/** Enumerations: name → { unit, values }. Their members are global identifiers of that type. */
export const ENUMS = Object.freeze({
  TShapeType: { unit: "ExtCtrls", values: ["stRectangle", "stSquare", "stRoundRect", "stRoundSquare", "stEllipse", "stCircle"] },
  TBitBtnKind: { unit: "Buttons", values: ["bkCustom", "bkOK", "bkCancel", "bkHelp", "bkYes", "bkNo", "bkClose", "bkAbort", "bkRetry", "bkIgnore", "bkAll"] },
  TFontStyle: { unit: "Graphics", values: ["fsBold", "fsItalic", "fsUnderline", "fsStrikeOut"] },
  TFloatFormat: { unit: "SysUtils", values: ["ffGeneral", "ffExponent", "ffFixed", "ffNumber", "ffCurrency"] },
  TComboBoxStyle: { unit: "StdCtrls", values: ["csDropDown", "csSimple", "csDropDownList"] },
  TAlignment: { unit: "Classes", values: ["taLeftJustify", "taRightJustify", "taCenter"] },
  TScrollStyle: { unit: "StdCtrls", values: ["ssNone", "ssHorizontal", "ssVertical", "ssBoth"] }
});

/** Colour constants (unit Graphics), type TColor. */
export const COLOR_NAMES = ["clBtnFace", "clWindow", "clWhite", "clSilver", "clGray", "clBlack", "clSkyBlue", "clMoneyGreen", "clCream", "clYellow", "clNavy",
  "clBlue", "clAqua", "clTeal", "clGreen", "clLime", "clOlive", "clMaroon", "clRed", "clFuchsia", "clPurple", "clWindowText", "clBtnText"];

/** Global constants of the RTL: name → { type, unit }. */
export const GLOBAL_CONSTS = Object.freeze({
  Pi: { type: "Extended", unit: "System" }, MaxInt: { type: "Integer", unit: "System" }
});

/**
 * @typedef {{t:string, index?:string[], ro?:boolean}} PropDef
 * @typedef {{params:string[], returns?:string, min?:number}} MethodDef
 * @typedef {{name:string, unit:string, ancestor:string|null, props:Record<string,PropDef|string>, methods:Record<string,MethodDef>, events:string[], nonVisual?:boolean, container?:boolean}} ClassDef
 */
const cls = (name, unit, ancestor, props = {}, methods = {}, events = []) => ({ name, unit, ancestor, props, methods, events });
const M = (params = [], returns, min = params.length) => ({ params, returns, min });

/** @type {Record<string, ClassDef>} keyed by exact class name */
export const CLASSES = {};
const add = (c) => { CLASSES[c.name] = c; return c; };

add(cls("TObject", "System", null, { ClassName: { t: "String", ro: true } }, { Free: M(), ToString: M([], "String") }));
add(cls("TFont", "Graphics", "TObject", { Size: "Integer", Color: "TColor", Name: "String", Style: "set of TFontStyle", Height: "Integer" }));
add(cls("TBrush", "Graphics", "TObject", { Color: "TColor" }));
add(cls("TPicture", "Graphics", "TObject", {}, { LoadFromFile: M(["String"]), SaveToFile: M(["String"]) }));
add(cls("TStrings", "Classes", "TObject", {
  Count: { t: "Integer", ro: true }, Text: "String", CommaText: "String", Strings: { t: "String", index: ["Integer"] }, Names: { t: "String", index: ["Integer"], ro: true }
}, {
  Add: M(["String"], "Integer"), Clear: M(), Delete: M(["Integer"]), Insert: M(["Integer", "String"]), IndexOf: M(["String"], "Integer"),
  LoadFromFile: M(["String"]), SaveToFile: M(["String"]), Exchange: M(["Integer", "Integer"]), Append: M(["String"])
}));
add(cls("TComponent", "Classes", "TObject", { Name: "String", Tag: "Integer" }));
add(cls("TControl", "Controls", "TComponent", {
  Left: "Integer", Top: "Integer", Width: "Integer", Height: "Integer", Visible: "Boolean", Enabled: "Boolean", Color: "TColor", Font: "TFont",
  Hint: "String", ShowHint: "Boolean", TabStop: "Boolean", TabOrder: "Integer", Parent: "TControl", ClientWidth: "Integer", ClientHeight: "Integer"
}, { SetFocus: M(), Show: M(), Hide: M(), Repaint: M(), Refresh: M(), BringToFront: M(), SendToBack: M() }, ["OnClick", "OnDblClick", "OnEnter", "OnExit", "OnKeyPress", "OnKeyDown", "OnKeyUp"]));

const text = { Text: "String", ReadOnly: "Boolean", MaxLength: "Integer", SelStart: "Integer", SelLength: "Integer" };
add(cls("TLabel", "StdCtrls", "TControl", { Caption: "String", AutoSize: "Boolean", WordWrap: "Boolean", Alignment: "TAlignment", Transparent: "Boolean" }));
add(cls("TEdit", "StdCtrls", "TControl", { ...text, PasswordChar: "Char", CharCase: "Integer" }, { Clear: M(), SelectAll: M(), Focused: M([], "Boolean") }, ["OnChange"]));
add(cls("TMemo", "StdCtrls", "TControl", { ...text, Lines: "TStrings", ScrollBars: "TScrollStyle", WordWrap: "Boolean" }, { Clear: M(), SelectAll: M() }, ["OnChange"]));
add(cls("TRichEdit", "ComCtrls", "TControl", { ...text, Lines: "TStrings", ScrollBars: "TScrollStyle", WordWrap: "Boolean" }, { Clear: M(), SelectAll: M() }, ["OnChange"]));
add(cls("TButton", "StdCtrls", "TControl", { Caption: "String", Default: "Boolean", Cancel: "Boolean", ModalResult: "Integer" }, { Click: M() }));
add(cls("TBitBtn", "Buttons", "TButton", { Kind: "TBitBtnKind" }));
add(cls("TCheckBox", "StdCtrls", "TControl", { Caption: "String", Checked: "Boolean" }, { }, ["OnClick"]));
add(cls("TRadioButton", "StdCtrls", "TControl", { Caption: "String", Checked: "Boolean" }));
add(cls("TListBox", "StdCtrls", "TControl", { Items: "TStrings", ItemIndex: "Integer", Sorted: "Boolean", MultiSelect: "Boolean", SelCount: { t: "Integer", ro: true }, Selected: { t: "Boolean", index: ["Integer"] } }, { Clear: M() }, ["OnClick"]));
add(cls("TComboBox", "StdCtrls", "TControl", { Items: "TStrings", ItemIndex: "Integer", Text: "String", Sorted: "Boolean", Style: "TComboBoxStyle", DroppedDown: "Boolean" }, { Clear: M(), SelectAll: M() }, ["OnChange", "OnSelect"]));
add(cls("TGroupBox", "StdCtrls", "TControl", { Caption: "String" }));
add(cls("TRadioGroup", "ExtCtrls", "TControl", { Caption: "String", Items: "TStrings", ItemIndex: "Integer", Columns: "Integer" }));
add(cls("TPanel", "ExtCtrls", "TControl", { Caption: "String", Alignment: "TAlignment" }));
add(cls("TSpinEdit", "Spin", "TControl", { Value: "Integer", MinValue: "Integer", MaxValue: "Integer", Increment: "Integer", ReadOnly: "Boolean" }, { }, ["OnChange"]));
add(cls("TShape", "ExtCtrls", "TControl", { Shape: "TShapeType", Brush: "TBrush" }));
add(cls("TImage", "ExtCtrls", "TControl", { Picture: "TPicture", Stretch: "Boolean", Center: "Boolean", Proportional: "Boolean" }));
add(cls("TTimer", "ExtCtrls", "TComponent", { Interval: "Integer", Enabled: "Boolean" }, {}, ["OnTimer"]));
add(cls("TStringGrid", "Grids", "TControl", {
  ColCount: "Integer", RowCount: "Integer", FixedCols: "Integer", FixedRows: "Integer", Col: "Integer", Row: "Integer",
  DefaultColWidth: "Integer", DefaultRowHeight: "Integer", Cells: { t: "String", index: ["Integer", "Integer"] }
}, {}, ["OnSelectCell"]));
add(cls("TForm", "Forms", "TControl", { Caption: "String", Position: "Integer", BorderStyle: "Integer" }, { Close: M(), ShowModal: M([], "Integer") }, ["OnCreate", "OnShow", "OnClose", "OnActivate"]));
for (const n of ["TPanel", "TGroupBox", "TForm"]) CLASSES[n].container = true;
CLASSES.TTimer.nonVisual = true;

/** Walks the ancestor chain and returns a property definition or null. @param {string} cn @param {string} prop */
export function findProp(cn, prop) {
  const p = prop.toLowerCase();
  for (let c = CLASSES[cn]; c; c = c.ancestor ? CLASSES[c.ancestor] : null) {
    for (const [k, v] of Object.entries(c.props)) if (k.toLowerCase() === p) return { name: k, ...(typeof v === "string" ? { t: v } : v), owner: c.name };
  }
  return null;
}
/** Method lookup along the ancestor chain. @param {string} cn @param {string} m */
export function findMethod(cn, m) {
  const p = m.toLowerCase();
  for (let c = CLASSES[cn]; c; c = c.ancestor ? CLASSES[c.ancestor] : null) {
    for (const [k, v] of Object.entries(c.methods)) if (k.toLowerCase() === p) return { name: k, ...v, owner: c.name };
  }
  return null;
}
/** Is `a` the same class as or a descendant of `b`? */
export function isSubclass(a, b) {
  for (let c = CLASSES[a]; c; c = c.ancestor ? CLASSES[c.ancestor] : null) if (c.name === b) return true;
  return false;
}
/** Case-insensitive class lookup (Pascal is case-insensitive). @param {string} name @returns {ClassDef|undefined} */
export function classByName(name) {
  const l = String(name).toLowerCase();
  return Object.values(CLASSES).find((c) => c.name.toLowerCase() === l);
}

/**
 * @typedef {{unit:string, kind:"function"|"procedure", params:{t:string, ref?:boolean, opt?:boolean}[], returns?:string, overloaded?:boolean}} RoutineDef
 */
const R = (unit, kind, params, returns, extra = {}) => ({ unit, kind, params: params.map((p) => (typeof p === "string" ? { t: p } : p)), returns, ...extra });
const V = (t) => ({ t, ref: true });
const O = (t) => ({ t, opt: true });

/** RTL routines. `returns` may be "Same" (type of first argument after numeric promotion) or "Random". @type {Record<string, RoutineDef>} */
export const ROUTINES = {
  Length: R("System", "function", ["StrOrArray"], "Integer"), Copy: R("System", "function", ["String", "Integer", "Integer"], "String"),
  Pos: R("System", "function", ["String", "String"], "Integer"), Delete: R("System", "procedure", [V("String"), "Integer", "Integer"]),
  Insert: R("System", "procedure", ["String", V("String"), "Integer"]), UpCase: R("System", "function", ["Char"], "Char"),
  Chr: R("System", "function", ["Integer"], "Char"), Ord: R("System", "function", ["Ordinal"], "Integer"),
  Round: R("System", "function", ["Number"], "Integer"), Trunc: R("System", "function", ["Number"], "Integer"),
  Frac: R("System", "function", ["Number"], "Extended"), Int: R("System", "function", ["Number"], "Extended"),
  Abs: R("System", "function", ["Number"], "Same", { overloaded: true }), Sqr: R("System", "function", ["Number"], "Same", { overloaded: true }),
  Sqrt: R("System", "function", ["Number"], "Extended"), Odd: R("System", "function", ["Integer"], "Boolean"),
  Succ: R("System", "function", ["Ordinal"], "Same"), Pred: R("System", "function", ["Ordinal"], "Same"),
  Inc: R("System", "procedure", [V("Ordinal"), O("Integer")]), Dec: R("System", "procedure", [V("Ordinal"), O("Integer")]),
  Random: R("System", "function", [O("Integer")], "Random"), Randomize: R("System", "procedure", []), Halt: R("System", "procedure", [O("Integer")]),
  IntToStr: R("SysUtils", "function", ["Integer"], "String"), StrToInt: R("SysUtils", "function", ["String"], "Integer"),
  StrToIntDef: R("SysUtils", "function", ["String", "Integer"], "Integer"), StrToFloat: R("SysUtils", "function", ["String"], "Extended"),
  FloatToStr: R("SysUtils", "function", ["Number"], "String"), FloatToStrF: R("SysUtils", "function", ["Number", "TFloatFormat", "Integer", "Integer"], "String"),
  Trim: R("SysUtils", "function", ["String"], "String"), UpperCase: R("SysUtils", "function", ["String"], "String"), LowerCase: R("SysUtils", "function", ["String"], "String"),
  SameText: R("SysUtils", "function", ["String", "String"], "Boolean"),
  TryStrToInt: R("SysUtils", "function", ["String", V("Integer")], "Boolean"), TryStrToFloat: R("SysUtils", "function", ["String", V("Extended")], "Boolean"),
  Power: R("Math", "function", ["Number", "Number"], "Extended"), Floor: R("Math", "function", ["Number"], "Integer"), Ceil: R("Math", "function", ["Number"], "Integer"),
  Min: R("Math", "function", ["Number", "Number"], "Same", { overloaded: true }), Max: R("Math", "function", ["Number", "Number"], "Same", { overloaded: true }),
  RandomRange: R("Math", "function", ["Integer", "Integer"], "Integer"),
  ShowMessage: R("Dialogs", "procedure", ["String"]), InputBox: R("Dialogs", "function", ["String", "String", "String"], "String")
};

/** Case-insensitive routine lookup → { name, ...def } or null. @param {string} n */
export function findRoutine(n) {
  const l = n.toLowerCase();
  for (const [k, v] of Object.entries(ROUTINES)) if (k.toLowerCase() === l) return { name: k, ...v };
  return null;
}

/** Default units every Delphi 2010 VCL form unit starts with (Delphi adds others as components are dropped). */
export const DEFAULT_USES = ["Windows", "Messages", "SysUtils", "Variants", "Classes", "Graphics", "Controls", "Forms", "Dialogs"];

/** Units always visible without being listed. */
export const IMPLICIT_UNITS = ["System"];

/** Unit needed for a component class (for the automatic `uses` management). @param {string} type @returns {string|null} */
export function unitOfClass(type) { return CLASSES[type]?.unit ?? null; }
