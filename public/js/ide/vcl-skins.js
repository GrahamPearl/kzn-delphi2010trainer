/**
 * @file vcl-skins.js
 * DOM renderer for VCL controls, shared by the design surface (static, non-interactive) and the live
 * running form (real inputs). Never uses innerHTML for learner text — everything goes through textContent/value.
 */
import { cssColor } from "./vcl-colors.js";
import { BITBTN_KINDS } from "./ide-palette-data.js";
import { PICTURES } from "./vcl-assets.js";

/** @typedef {{color?:string, fontSize?:number, fontColor?:string, bold?:boolean, italic?:boolean, underline?:boolean, visible?:boolean, enabled?:boolean}} VisualStyle */

/** @param {string} tag @param {Record<string,any>} [props] @param {...(Node|string)} kids @returns {HTMLElement} */
function h(tag, props = {}, ...kids) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
}

/**
 * Applies colour/font/visibility to a control wrapper or element.
 * @param {HTMLElement} el @param {VisualStyle} s
 */
export function applyVisual(el, s) {
  const color = cssColor(s.color ?? "clBtnFace");
  el.style.setProperty("--vcl-bg", color);
  el.style.setProperty("--vcl-fg", cssColor(s.fontColor ?? "clBlack", "#000"));
  el.style.fontSize = `${Math.max(9, (s.fontSize ?? 8) + 3)}px`;   // Delphi pt → comfortable px
  el.style.fontWeight = s.bold ? "700" : "400";
  el.style.fontStyle = s.italic ? "italic" : "normal";
  el.style.textDecoration = s.underline ? "underline" : "none";
  el.hidden = s.visible === false;
  el.classList.toggle("is-disabled", s.enabled === false);
}

/** Visual style from a design-time component descriptor. @param {Record<string,any>} c @returns {VisualStyle} */
export const styleOfDesc = (c) => ({ color: c.color, fontSize: c.fontSize, fontColor: c.fontColor, bold: c.fontBold, italic: c.fontItalic, underline: c.fontUnderline });

/**
 * Builds the element for one component.
 * @param {Record<string,any>} c Component descriptor (design) or initial values (live).
 * @param {{live:boolean, radioGroup?:string, onEvent?:(event:string, el:HTMLElement)=>void}} opts
 * @returns {HTMLElement} Positioned wrapper `.vcl` with `data-name`.
 */
export function buildControl(c, opts) {
  const { live } = opts;
  const wrap = h("div", { className: `vcl vcl-${c.type.toLowerCase().slice(1)}` });
  wrap.dataset.name = c.name;
  wrap.dataset.type = c.type;
  Object.assign(wrap.style, { left: `${c.left ?? 0}px`, top: `${c.top ?? 0}px`, width: `${c.width ?? 75}px`, height: `${c.height ?? 25}px` });
  const inert = (el) => { if (!live) { el.tabIndex = -1; el.setAttribute("aria-hidden", "true"); if ("readOnly" in el) el.readOnly = true; } return el; };
  const fire = (ev) => (e) => { if (live) opts.onEvent?.(ev, wrap); };
  let inner;
  switch (c.type) {
    case "TLabel": inner = h("span", { className: "vcl-text", textContent: c.caption ?? "" }); break;
    case "TEdit":
      inner = inert(h("input", { type: "text", value: c.text ?? "", className: "vcl-field" })); inner.addEventListener("input", fire("OnChange")); break;
    case "TSpinEdit":
      inner = inert(h("input", { type: "number", value: String(c.value ?? 0), className: "vcl-field" }));
      if (c.maxValue > c.minValue) { inner.min = String(c.minValue); inner.max = String(c.maxValue); }
      inner.addEventListener("input", fire("OnChange")); break;
    case "TMemo": case "TRichEdit":
      inner = inert(h("textarea", { className: "vcl-field", value: (c.lines?.length ? c.lines.join("\n") : c.text) ?? "", spellcheck: false })); inner.addEventListener("input", fire("OnChange")); break;
    case "TButton": case "TBitBtn":
      inner = h("button", { type: "button", className: "vcl-btn" }, ...(c.type === "TBitBtn" ? [h("i", { className: "vcl-glyph", textContent: (BITBTN_KINDS[c.kind] ?? BITBTN_KINDS.bkCustom).glyph })] : []), h("span", { textContent: c.caption ?? "" }));
      inert(inner); inner.addEventListener("click", fire("OnClick")); break;
    case "TCheckBox": case "TRadioButton": {
      const input = inert(h("input", { type: c.type === "TCheckBox" ? "checkbox" : "radio", checked: !!c.checked }));
      if (c.type === "TRadioButton") input.name = opts.radioGroup ?? "rg";
      input.disabled = !live; input.addEventListener("change", fire("OnClick"));
      inner = h("label", { className: "vcl-choice" }, input, h("span", { textContent: c.caption ?? "" })); break;
    }
    case "TPanel": inner = h("div", { className: "vcl-panelface" }, h("span", { textContent: c.caption ?? "" })); if (live) inner.addEventListener("click", fire("OnClick")); break;
    case "TGroupBox": inner = h("fieldset", { className: "vcl-group" }, h("legend", { textContent: c.caption ?? "" })); if (live) inner.addEventListener("click", fire("OnClick")); break;
    case "TRadioGroup": {
      inner = h("fieldset", { className: "vcl-group" }, h("legend", { textContent: c.caption ?? "" }));
      (c.items ?? []).forEach((txt, i) => {
        const r = h("input", { type: "radio", name: `${opts.radioGroup ?? "rg"}-${c.name}`, checked: i === c.itemIndex, disabled: !live });
        if (live) r.addEventListener("change", () => { wrap.dataset.itemIndex = String(i); opts.onEvent?.("OnClick", wrap); });
        inner.append(h("label", { className: "vcl-choice" }, r, h("span", { textContent: txt })));
      });
      break;
    }
    case "TComboBox": case "TListBox": {
      const sel = inert(h("select", { className: "vcl-field", size: c.type === "TListBox" ? Math.max(2, Math.floor((c.height ?? 72) / 16)) : 1 }));
      sel.disabled = !live;
      for (const it of c.items ?? []) sel.append(h("option", { textContent: it }));
      sel.selectedIndex = typeof c.itemIndex === "number" ? c.itemIndex : -1;
      sel.addEventListener("change", () => { fire("OnChange")(); opts.onEvent?.("OnClick", wrap); });
      inner = sel; break;
    }
    case "TShape": inner = h("div", { className: "vcl-shapeface" }); shapeGeometry(inner, c); if (live) inner.addEventListener("click", fire("OnClick")); break;
    case "TImage": {
      const pic = PICTURES[c.picture ?? "SchoolCrest_140x140"];
      const img = h("img", { className: "vcl-picture", alt: "", draggable: false });
      if (pic) img.src = pic.uri;
      img.classList.toggle("is-stretched", !!c.stretch); // Stretch=False shows the 140px crest clipped to the control
      inner = h("div", { className: "vcl-imageface" }, img); break;
    }
    default: inner = h("div", { className: "vcl-unknown", textContent: c.name });
  }
  wrap.append(inner);
  applyVisual(wrap, styleOfDesc(c));
  return wrap;
}

/**
 * Sizes/rounds a TShape face: square/circle use the shorter side; round-rect and ellipse fill the bounds.
 * @param {HTMLElement} face @param {Record<string,any>} c
 */
export function shapeGeometry(face, c) {
  const w = c.width ?? 65, hh = c.height ?? 65, side = Math.min(w, hh), kind = c.shape ?? "stRectangle";
  const square = kind === "stSquare" || kind === "stCircle";
  face.style.flex = "none";
  face.style.width = `${square ? side : w}px`; face.style.height = `${square ? side : hh}px`;
  face.style.borderRadius = kind === "stEllipse" || kind === "stCircle" ? "50%" : kind === "stRoundRect" ? "14px" : "0";
}

/** Interactive element inside a wrapper, if any. @param {HTMLElement} wrap @returns {HTMLElement|null} */
const field = (wrap) => /** @type {HTMLElement|null} */ (wrap.querySelector("input:not([type=radio]):not([type=checkbox]), textarea, select"));

/**
 * Reads what the learner typed/ticked in a live control into an interpreter Control.
 * @param {HTMLElement} wrap @param {import("./pascal-engine.js").Control} ctl
 */
export function readIntoControl(wrap, ctl) {
  const p = ctl.props, f = field(wrap);
  switch (ctl.type) {
    case "TEdit": p.set("text", /** @type {HTMLInputElement} */ (f).value); break;
    case "TSpinEdit": p.set("value", Number(/** @type {HTMLInputElement} */ (f).value) || 0); break;
    case "TMemo": case "TRichEdit": p.get("lines").text = /** @type {HTMLTextAreaElement} */ (f).value; break;
    case "TCheckBox": case "TRadioButton": p.set("checked", /** @type {HTMLInputElement} */ (wrap.querySelector("input")).checked); break;
    case "TComboBox": case "TListBox": { const s = /** @type {HTMLSelectElement} */ (f); p.set("itemindex", s.selectedIndex); p.set("text", s.value); break; }
    case "TRadioGroup": if (wrap.dataset.itemIndex != null) p.set("itemindex", Number(wrap.dataset.itemIndex)); break;
    default: break;
  }
}

/** Visual style from a runtime Control. @param {import("./pascal-engine.js").Control} ctl @returns {VisualStyle} */
export function styleOfControl(ctl) {
  const p = ctl.props, font = p.get("font"), st = font?.props.get("style") ?? [];
  return { color: p.get("color"), fontSize: font?.props.get("size"), fontColor: font?.props.get("color"), bold: st.includes("fsBold"), italic: st.includes("fsItalic"), underline: st.includes("fsUnderline"), visible: p.get("visible"), enabled: p.get("enabled") };
}

/**
 * Pushes interpreter state (what the code changed) back into the live DOM.
 * @param {HTMLElement} wrap @param {import("./pascal-engine.js").Control} ctl
 */
export function writeFromControl(wrap, ctl) {
  const p = ctl.props, f = field(wrap), text = (sel, v) => { const n = wrap.querySelector(sel); if (n) n.textContent = v; };
  switch (ctl.type) {
    case "TLabel": text(".vcl-text", p.get("caption")); break;
    case "TButton": text("button > span", p.get("caption")); break;
    case "TBitBtn": text("button > span", p.get("caption")); { const g = wrap.querySelector(".vcl-glyph"); if (g) g.textContent = (BITBTN_KINDS[p.get("kind")] ?? BITBTN_KINDS.bkCustom).glyph; } break;
    case "TPanel": text(".vcl-panelface > span", p.get("caption")); break;
    case "TGroupBox": case "TRadioGroup": text("legend", p.get("caption")); break;
    case "TEdit": /** @type {HTMLInputElement} */ (f).value = p.get("text"); break;
    case "TSpinEdit": /** @type {HTMLInputElement} */ (f).value = String(p.get("value")); break;
    case "TMemo": case "TRichEdit": /** @type {HTMLTextAreaElement} */ (f).value = p.get("lines").text || p.get("text"); break;
    case "TCheckBox": case "TRadioButton": /** @type {HTMLInputElement} */ (wrap.querySelector("input")).checked = !!p.get("checked"); text(".vcl-choice > span", p.get("caption")); break;
    case "TComboBox": case "TListBox": {
      const s = /** @type {HTMLSelectElement} */ (f), items = p.get("items").items;
      if ([...s.options].map((o) => o.text).join("\u0000") !== items.join("\u0000")) { s.replaceChildren(...items.map((t) => h("option", { textContent: t }))); }
      s.selectedIndex = p.get("itemindex"); break;
    }
    case "TShape": shapeGeometry(wrap.querySelector(".vcl-shapeface"), { width: p.get("width"), height: p.get("height"), shape: p.get("shape") }); break;
    case "TImage": wrap.querySelector(".vcl-picture")?.classList.toggle("is-stretched", !!p.get("stretch")); break;
    case "TRadioGroup": wrap.querySelectorAll("input[type=radio]").forEach((r, i) => { /** @type {HTMLInputElement} */ (r).checked = i === p.get("itemindex"); }); break;
    default: break;
  }
  applyVisual(wrap, styleOfControl(ctl));
  for (const k of ["left", "top", "width", "height"]) if (p.has(k) && typeof p.get(k) === "number") wrap.style[k] = `${p.get(k)}px`;
}
