/**
 * @file ide-palette-data.js
 * VCL component catalogue: palette groups, default sizes, name prefixes, default events and
 * default property values. Pure data + helpers (no DOM) so state, designer and tests can share it.
 */

/**
 * @typedef {Object} PaletteItem
 * @property {string} type VCL class, e.g. "TButton".
 * @property {string} prefix Hungarian-style name prefix used for new components (btn1, edt2 …).
 * @property {number} w Default width. @property {number} h Default height.
 * @property {"OnClick"|"OnChange"} defaultEvent Event generated on double-click.
 * @property {string} badge Short glyph shown in the palette.
 * @property {string} [desc] One-line description (tooltip, searchable).
 * @property {string[]} [aliases] Extra search words ("textbox" finds TEdit).
 */

/** @type {{name:string, items:PaletteItem[]}[]} */
export const PALETTE_GROUPS = [
  { name: "Standard", items: [
    { type: "TLabel", prefix: "lbl", w: 112, h: 18, defaultEvent: "OnClick", badge: "A" },
    { type: "TEdit", prefix: "edt", w: 120, h: 22, defaultEvent: "OnChange", badge: "ab" },
    { type: "TMemo", prefix: "mem", w: 184, h: 88, defaultEvent: "OnChange", badge: "≡" },
    { type: "TButton", prefix: "btn", w: 96, h: 28, defaultEvent: "OnClick", badge: "OK" },
    { type: "TCheckBox", prefix: "chk", w: 112, h: 18, defaultEvent: "OnClick", badge: "☑" },
    { type: "TRadioButton", prefix: "rad", w: 112, h: 18, defaultEvent: "OnClick", badge: "◉" },
    { type: "TListBox", prefix: "lst", w: 120, h: 72, defaultEvent: "OnClick", badge: "☰" },
    { type: "TComboBox", prefix: "cmb", w: 120, h: 22, defaultEvent: "OnChange", badge: "▾" },
    { type: "TGroupBox", prefix: "gbx", w: 184, h: 104, defaultEvent: "OnClick", badge: "□" },
    { type: "TRadioGroup", prefix: "rgp", w: 184, h: 72, defaultEvent: "OnClick", badge: "◎" },
    { type: "TPanel", prefix: "pnl", w: 168, h: 48, defaultEvent: "OnClick", badge: "[]" }
  ] },
  { name: "Additional", items: [
    { type: "TBitBtn", prefix: "bmb", w: 104, h: 28, defaultEvent: "OnClick", badge: "✓" },
    { type: "TSpinEdit", prefix: "sed", w: 72, h: 22, defaultEvent: "OnChange", badge: "1↕" },
    { type: "TShape", prefix: "shp", w: 64, h: 64, defaultEvent: "OnClick", badge: "◇" },
    { type: "TImage", prefix: "img", w: 64, h: 64, defaultEvent: "OnClick", badge: "▣" }
  ] },
  { name: "Win32", items: [
    { type: "TRichEdit", prefix: "red", w: 184, h: 88, defaultEvent: "OnChange", badge: "Rt" }
  ] }
];

const FALLBACK = { type: "TControl", prefix: "cmp", w: 96, h: 24, defaultEvent: "OnClick", badge: "?" };

/** @param {string} type @returns {PaletteItem} */
export function getPaletteSpec(type) {
  for (const g of PALETTE_GROUPS) { const f = g.items.find((i) => i.type === type); if (f) return f; }
  return { ...FALLBACK, type };
}

/** Types that expose a Caption in the Object Inspector. */
export const CAPTION_TYPES = ["TLabel", "TButton", "TPanel", "TCheckBox", "TRadioButton", "TGroupBox", "TBitBtn", "TRadioGroup"];
/** Types that expose a Text property. */
export const TEXT_TYPES = ["TEdit", "TMemo", "TRichEdit", "TComboBox"];
/** Types holding a string list (Items). */
export const ITEM_TYPES = ["TListBox", "TComboBox", "TRadioGroup"];
/** Types that take keyboard focus and therefore get a TabOrder. */
export const FOCUS_TYPES = ["TEdit", "TMemo", "TRichEdit", "TButton", "TBitBtn", "TCheckBox", "TRadioButton", "TSpinEdit", "TComboBox", "TListBox", "TRadioGroup"];
/** Types whose Color defaults to white. */
export const WHITE_TYPES = ["TEdit", "TMemo", "TRichEdit", "TComboBox", "TListBox", "TSpinEdit"];

/** Events listed per target type in the Events tab. @param {string|null} type null = the form */
export function eventsFor(type) {
  if (type === null) return ["OnCreate", "OnClick"];
  if (["TEdit", "TMemo", "TRichEdit", "TComboBox", "TSpinEdit"].includes(type)) return ["OnChange", "OnClick"];
  return ["OnClick"];
}

/** Default Delphi handler-name suffix for an event. */
export const EVENT_SUFFIX = { OnClick: "Click", OnChange: "Change", OnCreate: "Create" };

/**
 * Default property bag for a new component (everything except id/name/left/top).
 * @param {string} type
 * @returns {Record<string, any>}
 */
export function defaultProps(type) {
  const spec = getPaletteSpec(type);
  const p = {
    type, width: spec.w, height: spec.h, color: WHITE_TYPES.includes(type) ? "clWindow" : "clBtnFace",
    fontSize: 8, fontColor: "clBlack", fontBold: false, fontItalic: false, fontUnderline: false, events: {}
  };
  if (TEXT_TYPES.includes(type)) p.text = "";
  if (type === "TSpinEdit") { p.value = 0; p.minValue = 0; p.maxValue = 100; }
  if (type === "TBitBtn") p.kind = "bkCustom";
  if (type === "TImage") { p.stretch = false; p.picture = "SchoolCrest_140x140"; }
  if (type === "TShape") { p.shape = "stRectangle"; p.color = "clWhite"; }
  if (type === "TCheckBox" || type === "TRadioButton") p.checked = false;
  if (type === "TMemo" || type === "TRichEdit") p.lines = [];
  if (ITEM_TYPES.includes(type)) p.items = type === "TRadioGroup" ? ["Option 1", "Option 2"] : [];
  if (ITEM_TYPES.includes(type)) p.itemIndex = -1;
  return p;
}

/* ---- descriptions & search aliases (searchable palette, Activity 2 tool descriptions) ---- */
const DESC = {"TLabel": ["Displays static or output text", ["text", "caption", "static"]], "TEdit": ["Single-line text input box", ["textbox", "text box", "input", "entry"]], "TMemo": ["Multi-line plain text box", ["textarea", "multiline", "lines"]], "TButton": ["Standard push button", ["command", "click", "push"]], "TCheckBox": ["Boolean Checked (True/False) toggle", ["tick", "toggle", "boolean"]], "TRadioButton": ["Single option in a mutually exclusive set", ["option"]], "TListBox": ["Scrollable list of items", ["list", "items"]], "TComboBox": ["Drop-down list selection", ["dropdown", "drop down", "select", "choice"]], "TGroupBox": ["Titled container for grouping controls", ["group", "container", "frame"]], "TRadioGroup": ["Mutually exclusive radio options", ["options", "radio", "choose one"]], "TPanel": ["Container for grouping controls", ["container", "group", "box", "parent"]], "TBitBtn": ["Button with glyph & Kind property", ["glyph", "icon button", "ok cancel"]], "TSpinEdit": ["Bounded whole-number spinner", ["number", "spinner", "updown", "integer input"]], "TShape": ["Geometric banner/indicator shape", ["rectangle", "circle", "banner"]], "TImage": ["Displays graphic with Stretch toggle", ["picture", "logo", "graphic", "photo"]], "TRichEdit": ["Multi-line receipt/table output", ["receipt", "output", "rich text", "report"]]};
for (const g of PALETTE_GROUPS) for (const it of g.items) { const d = DESC[it.type]; if (d) { it.desc = d[0]; it.aliases = d[1]; } }

/** Types that can contain other components (Parent). */
export const CONTAINER_TYPES = ["TPanel", "TGroupBox"];

/** TBitBtn.Kind → default caption and glyph. */
export const BITBTN_KINDS = {
  bkCustom: { glyph: "⚙", caption: "Custom" }, bkOK: { glyph: "✓", caption: "OK" }, bkCancel: { glyph: "✕", caption: "Cancel" },
  bkRetry: { glyph: "↻", caption: "Retry" }, bkClose: { glyph: "⏻", caption: "Close" }
};

/** TShape.Shape values. */
export const SHAPE_KINDS = ["stRectangle", "stSquare", "stRoundRect", "stEllipse", "stCircle"];

/** Values of values-with-enums that print unquoted in Pascal / DFM (bkOK, stRoundRect, clRed …). */
export const isPascalConstant = (v) => typeof v === "string" && /^(bk|st|cl|fs)[A-Z]\w*$/.test(v);

/**
 * Search match for the palette: class name, prefix, description, aliases, page name.
 * @param {PaletteItem} item @param {string} pageName @param {string} q lower-case query
 * @returns {boolean}
 */
export function paletteMatches(item, pageName, q) {
  if (!q) return true;
  const hay = [item.type, item.type.slice(1), item.prefix, item.desc ?? "", pageName, ...(item.aliases ?? [])].join(" ").toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w));
}
