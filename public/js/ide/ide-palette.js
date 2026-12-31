/**
 * @file ide-palette.js
 * Searchable Tool Palette (click-to-arm, drag-and-drop, double-click-to-add) and the Structure tree.
 * Both are views over {@link IdeState}; they never hold their own copy of the design.
 */
import { h } from "../dom.js";
import { PALETTE_GROUPS, paletteMatches } from "./ide-palette-data.js";

/** @param {string} tag @param {Record<string,any>} [props] @param {...(Node|string)} kids @returns {HTMLElement} */

/**
 * Mounts the tool palette.
 * @param {{container:HTMLElement, filter:HTMLInputElement}} els
 * @param {import("./ide-state.js").IdeState} state
 * @param {{onArm:(type:string|null)=>void, onQuickAdd:(type:string)=>void}} hooks
 * @returns {{render:()=>void}}
 */
export function mountPalette(els, state, hooks) {
  /** @type {Record<string, boolean>} */ const collapsed = {};

  function render() {
    const q = els.filter.value.trim().toLowerCase();
    const groups = PALETTE_GROUPS.map((g) => {
      const items = g.items.filter((i) => paletteMatches(i, g.name, q));
      if (!items.length) return null;
      const isCollapsed = !!collapsed[g.name] && !q;
      const head = h("button", { type: "button", className: "pal-group-head", ariaExpanded: String(!isCollapsed) },
        h("span", { textContent: `${isCollapsed ? "▸" : "▾"} ${g.name}` }), h("span", { className: "pal-count", textContent: String(items.length) }));
      head.addEventListener("click", () => { collapsed[g.name] = !collapsed[g.name]; render(); });
      const list = h("div", { className: "pal-items", hidden: isCollapsed });
      for (const it of items) {
        const armed = state.pendingType === it.type;
        const row = h("div", { className: `pal-item${armed ? " is-armed" : ""}`, draggable: true, tabIndex: 0, role: "button", ariaPressed: String(armed),
          title: `${it.desc ?? it.type}. Click, then click the form (or a panel) to place it; drag it onto the form; or double-click to add it.` },
          h("span", { className: "pal-badge", textContent: it.badge }), h("span", { className: "pal-name", textContent: it.type }), h("span", { className: "pal-prefix", textContent: it.prefix }));
        row.addEventListener("click", () => { state.pendingType = state.pendingType === it.type ? null : it.type; hooks.onArm(state.pendingType); render(); }); // read the CURRENT arm state, not the one captured at render time
        row.addEventListener("dblclick", () => { state.pendingType = null; hooks.onArm(null); hooks.onQuickAdd(it.type); render(); });
        row.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); row.click(); } });
        row.addEventListener("dragstart", (e) => { e.dataTransfer?.setData("text/plain", it.type); e.dataTransfer?.setData("application/x-vcl", it.type); });
        list.append(row);
      }
      return h("div", { className: "pal-group" }, head, list);
    }).filter(Boolean);
    els.container.replaceChildren(...(groups.length ? groups : [h("p", { className: "pal-empty", textContent: "No components match." })]));
  }
  els.filter.addEventListener("input", render);
  render();
  return { render };
}

/**
 * Mounts the Structure tree (Form → components) and the Object Inspector's object dropdown.
 * @param {{tree:HTMLElement, count:HTMLElement, dropdown:HTMLSelectElement}} els
 * @param {import("./ide-state.js").IdeState} state
 * @returns {{render:()=>void}}
 */
export function mountStructure(els, state) {
  function render() {
    const f = state.form;
    const item = (id, label, type, depth) => {
      const sel = state.selectedId === id;
      const row = h("div", { className: `tree-row${sel ? " is-selected" : ""}`, role: "treeitem", ariaSelected: String(sel), tabIndex: 0 },
        h("span", { className: depth ? "tree-branch" : "tree-form", textContent: depth ? "└" : "F" }),
        h("span", { className: "tree-name", textContent: label }), h("span", { className: "tree-type", textContent: `: ${type}` }));
      if (depth) row.style.paddingLeft = "14px";
      row.addEventListener("click", () => state.select(id));
      row.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); state.select(id); } });
      return row;
    };
    els.tree.setAttribute("role", "tree");
    els.tree.replaceChildren(item("form", f.name, `T${f.name}`, 0), ...state.components.map((c) => item(c.id, c.name, c.type, 1)));
    els.count.textContent = `${1 + state.components.length} item(s)`;
    els.dropdown.replaceChildren(h("option", { value: "form", textContent: `${f.name}: T${f.name}` }), ...state.components.map((c) => h("option", { value: c.id, textContent: `${c.name}: ${c.type}` })));
    els.dropdown.value = state.selectedId;
  }
  els.dropdown.addEventListener("change", () => state.select(els.dropdown.value));
  render();
  return { render };
}
