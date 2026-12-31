/**
 * @file ide-inspector.js
 * Object Inspector: Properties / Events tabs for the selected object. Property edits go through
 * IdeState.setProp (so renames refactor Unit1.pas) and report a "Visual → Code" mirror line.
 */
import { h } from "../dom.js";
import { DELPHI_COLORS } from "./vcl-colors.js";
import { CAPTION_TYPES, TEXT_TYPES, ITEM_TYPES, FOCUS_TYPES, BITBTN_KINDS, SHAPE_KINDS, eventsFor, EVENT_SUFFIX } from "./ide-palette-data.js";
import { handlerNames } from "./unit-codegen.js";

/** @param {string} tag @param {Record<string,any>} [props] @param {...(Node|string)} kids @returns {HTMLElement} */

/**
 * @param {{rows:HTMLElement, targetName:HTMLElement, tabProps:HTMLButtonElement, tabEvents:HTMLButtonElement}} els
 * @param {import("./ide-state.js").IdeState} state
 * @param {{mirror:(t:string)=>void, error:(t:string)=>void, openHandler:(id:string, event:string)=>void}} hooks
 * @returns {{render:()=>void}}
 */
export function mountInspector(els, state, hooks) {
  let tab = "properties";

  function setTab(t) {
    tab = t;
    for (const [btn, name] of [[els.tabProps, "properties"], [els.tabEvents, "events"]]) { btn.setAttribute("aria-selected", String(name === t)); btn.classList.toggle("is-active", name === t); }
    render();
  }
  els.tabProps.addEventListener("click", () => setTab("properties"));
  els.tabEvents.addEventListener("click", () => setTab("events"));

  /** Applies a property edit and reports mirror/errors. */
  function apply(key, value) {
    const r = state.setProp(key, value);
    if (!r.ok) { hooks.error(`[Object Inspector] ${r.error}`); render(); return; }
    if (r.mirror) hooks.mirror(r.mirror);
  }

  const row = (label, control) => h("div", { className: "oi-row" }, h("div", { className: "oi-key", textContent: label, title: label }), h("div", { className: "oi-val" }, control));
  const text = (key, label) => { const t = state.target; const i = h("input", { type: "text", className: "oi-input", value: String(t[key] ?? ""), ariaLabel: label }); i.addEventListener("change", () => apply(key, i.value)); return row(label, i); };
  const num = (key, label) => { const t = state.target; const i = h("input", { type: "number", className: "oi-input", value: String(Number(t[key] ?? 0)), ariaLabel: label }); i.addEventListener("change", () => apply(key, parseInt(i.value || "0", 10))); return row(label, i); };
  const bool = (key, label) => { const t = state.target; const s = h("select", { className: "oi-input", ariaLabel: label }, h("option", { textContent: "False" }), h("option", { textContent: "True" })); s.value = t[key] ? "True" : "False"; s.addEventListener("change", () => apply(key, s.value === "True")); return row(label, s); };
  const color = (key, label) => { const t = state.target; const s = h("select", { className: "oi-input", ariaLabel: label }, ...Object.keys(DELPHI_COLORS).map((c) => h("option", { value: c, textContent: c }))); s.value = DELPHI_COLORS[t[key]] ? t[key] : "clBtnFace"; s.addEventListener("change", () => apply(key, s.value)); return row(label, s); };
  const choice = (key, label, options) => { const t = state.target; const sel = h("select", { className: "oi-input", ariaLabel: label }, ...options.map((o) => h("option", { value: o, textContent: o }))); sel.value = t[key] ?? options[0]; sel.addEventListener("change", () => apply(key, sel.value)); return row(label, sel); };
  const readonly = (label, value) => row(label, h("span", { className: "oi-input", textContent: String(value), ariaLabel: label }));
  const list = (key, label, sep = /\|/) => { const t = state.target; const i = h("input", { type: "text", className: "oi-input", value: (t[key] ?? []).join("|"), ariaLabel: label }); i.addEventListener("change", () => apply(key, i.value.split(sep).map((x) => x.trim()).filter(Boolean))); return row(label, i); };

  function renderProps() {
    const t = state.target, isForm = state.targetIsForm, type = isForm ? "TForm" : t.type;
    const rows = [text("name", "Name")];
    if (isForm || CAPTION_TYPES.includes(type)) rows.push(text("caption", "Caption"));
    if (!isForm && TEXT_TYPES.includes(type)) rows.push(text("text", "Text"));
    rows.push(num("left", "Left"), num("top", "Top"), num("width", "Width"), num("height", "Height"));
    if (!isForm && FOCUS_TYPES.includes(type)) rows.push(num("tabOrder", "TabOrder"));
    if (!isForm && t.parent) rows.push(readonly("Parent", t.parent));
    if (type === "TBitBtn") rows.push(choice("kind", "Kind", Object.keys(BITBTN_KINDS)));
    if (type === "TShape") rows.push(choice("shape", "Shape", SHAPE_KINDS));
    if (type === "TImage") rows.push(bool("stretch", "Stretch"), choice("picture", "Picture", ["SchoolCrest_140x140"]));
    rows.push(color("color", "Color"), num("fontSize", "Font.Size"), color("fontColor", "Font.Color"),
      bool("fontBold", "Font.Style [fsBold]"), bool("fontItalic", "Font.Style [fsItalic]"), bool("fontUnderline", "Font.Style [fsUnderline]"));
    if (type === "TCheckBox" || type === "TRadioButton") rows.push(bool("checked", "Checked"));
    if (type === "TSpinEdit") rows.push(num("value", "Value"), num("minValue", "MinValue"), num("maxValue", "MaxValue"));
    if (type === "TMemo" || type === "TRichEdit") rows.push(list("lines", "Lines (| sep)"));
    if (ITEM_TYPES.includes(type)) rows.push(list("items", "Items (comma or |)", /[,|]/), num("itemIndex", "ItemIndex"));
    els.rows.replaceChildren(...rows);
  }

  function renderEvents() {
    const t = state.target, isForm = state.targetIsForm, id = state.selectedId;
    const known = [...new Set(handlerNames(state))];
    els.rows.replaceChildren(...eventsFor(isForm ? null : t.type).map((ev) => {
      const cur = t.events?.[ev] ?? "";
      const suggested = ev === "OnCreate" ? "FormCreate" : `${t.name}${EVENT_SUFFIX[ev]}`;
      const sel = h("select", { className: "oi-input", ariaLabel: `${ev} handler` },
        h("option", { value: "", textContent: "(none)" }),
        ...known.map((n) => h("option", { value: n, textContent: n })),
        ...(known.includes(suggested) ? [] : [h("option", { value: `__new__${suggested}`, textContent: `+ ${suggested}` })]));
      sel.value = cur;
      sel.addEventListener("change", () => {
        if (sel.value.startsWith("__new__")) { hooks.openHandler(id, ev); return; }
        // Assign (or clear) an existing/shared handler without touching its body.
        state.commit((s) => { const tt = s.target; tt.events ??= {}; if (sel.value) tt.events[ev] = sel.value; else delete tt.events[ev]; s.unitCode = s.unitCode; }, "structure");
        hooks.mirror(sel.value ? `${t.name}.${ev} := ${sel.value};   // assigned in the Events tab` : `${t.name}.${ev} := nil;`);
      });
      const gen = h("button", { type: "button", className: "oi-mini", textContent: "…", title: `Generate/open ${suggested}` });
      gen.addEventListener("click", () => hooks.openHandler(id, ev));
      const r = row(ev, h("span", { className: "oi-split" }, sel, gen));
      r.addEventListener("dblclick", () => hooks.openHandler(id, ev));
      return r;
    }));
  }

  function render() {
    els.targetName.textContent = state.target.name;
    if (tab === "events") renderEvents(); else renderProps();
  }
  setTab("properties");
  return { render };
}
