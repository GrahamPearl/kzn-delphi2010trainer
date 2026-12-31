/**
 * @file ide-designer.js
 * The form design surface: 8×8 snap grid, place-on-click and drag-from-palette, drag-to-move,
 * 8 resize handles, double-click event generation, TabOrder overlay and keyboard nudging (spec §5.1.2, §6.6).
 */
import { FORM_CAPTION_H } from "./ide-state.js";
import { getPaletteSpec, CONTAINER_TYPES } from "./ide-palette-data.js";
import { buildControl } from "./vcl-skins.js";
import { cssColor } from "./vcl-colors.js";

const DIRS = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const MIN = 8;

/**
 * Mounts the designer.
 * @param {{pane:HTMLElement, box:HTMLElement, bar:HTMLElement, title:HTMLElement, surface:HTMLElement, formHandle:HTMLElement}} els
 * @param {import("./ide-state.js").IdeState} state
 * @param {{openHandler:(id:string, event:string)=>void, mirror:(text:string)=>void, onCancelArm:()=>void, showTabOrder:()=>boolean}} hooks
 * @returns {{render:()=>void}}
 */
export function mountDesigner(els, state, hooks) {
  /** True while a drag/resize is running: the DOM is updated in place instead of re-rendered. */
  let drag = null;

  /** Pointer position relative to the form surface. @param {PointerEvent|MouseEvent|DragEvent} e */
  const surfacePoint = (e) => { const r = els.surface.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

  function render() {
    if (drag) return;
    const f = state.form;
    Object.assign(els.box.style, { left: `${f.left}px`, top: `${f.top}px`, width: `${f.width}px`, height: `${f.height}px` });
    els.title.textContent = f.caption;
    els.surface.classList.toggle("vcl-grid-8", state.snapGrid);
    els.surface.style.backgroundColor = cssColor(f.color);
    els.surface.classList.toggle("is-placing", !!state.pendingType);
    els.box.classList.toggle("is-selected", state.selectedId === "form");
    const wrappers = new Map();
    state.components.forEach((c, i) => {
      const w = buildControl(c, { live: false });
      w.style.zIndex = String(10 + i);
      w.title = `${c.name}: ${c.type} (double-click to edit its event handler)`;
      const selected = state.selectedId === c.id;
      w.classList.toggle("is-selected", selected);
      w.addEventListener("pointerdown", (e) => { if (state.pendingType) { e.stopPropagation(); placeNear(e, w); } else beginMove(e, c.id); });
      w.addEventListener("dblclick", (e) => { e.stopPropagation(); hooks.openHandler(c.id, getPaletteSpec(c.type).defaultEvent); });
      if (hooks.showTabOrder() && c.tabOrder != null) w.append(Object.assign(document.createElement("b"), { className: "taborder-badge", textContent: String(c.tabOrder) }));
      if (selected) for (const d of DIRS) {
        const hd = Object.assign(document.createElement("div"), { className: `resize-handle ${d}` });
        hd.addEventListener("pointerdown", (e) => beginResize(e, c.id, d));
        w.append(hd);
      }
      wrappers.set(c.name.toLowerCase(), w);
    });
    // Nest children inside their container wrapper; coordinates are parent-relative (as in a real DFM).
    els.surface.replaceChildren();
    for (const c of state.components) {
      const host = c.parent ? wrappers.get(c.parent.toLowerCase()) : null;
      (host ?? els.surface).append(wrappers.get(c.name.toLowerCase()));
    }
  }

  /** Nearest container wrapper at/above a node, or null for the bare form. @param {EventTarget|null} t @returns {HTMLElement|null} */
  function containerOf(t) {
    for (let n = t instanceof HTMLElement ? t.closest(".vcl") : null; n; n = n.parentElement?.closest(".vcl") ?? null) {
      if (CONTAINER_TYPES.includes(n.dataset.type)) return n;
    }
    return null;
  }

  /** Places the armed palette tool inside the container under the pointer (or on the form). */
  function placeNear(e, wrap) {
    const host = containerOf(wrap);
    const r = (host ?? els.surface).getBoundingClientRect();
    place(state.pendingType, e.clientX - r.left, e.clientY - r.top, host?.dataset.name ?? null);
  }

  /* ───── placing ───── */
  function place(type, x, y, parent = null) {
    state.pendingType = null; hooks.onCancelArm();
    const c = state.addComponent(type, x, y, parent ? { parent } : {});
    hooks.mirror(`${c.name}: ${c.type};   // declared in Unit1.pas${parent ? `  — Parent = ${parent}` : ""}`);
  }
  els.surface.addEventListener("click", (e) => {
    if (e.target !== els.surface) return;
    if (state.pendingType) place(state.pendingType, surfacePoint(e).x, surfacePoint(e).y);
    else if (state.selectedId !== "form") state.select("form");
  });
  els.surface.addEventListener("dragover", (e) => e.preventDefault());
  els.surface.addEventListener("drop", (e) => {
    e.preventDefault();
    const type = e.dataTransfer?.getData("application/x-vcl") || e.dataTransfer?.getData("text/plain");
    if (!type) return;
    const host = containerOf(e.target), r = (host ?? els.surface).getBoundingClientRect();
    place(type, e.clientX - r.left, e.clientY - r.top, host?.dataset.name ?? null);
  });
  els.surface.addEventListener("dblclick", (e) => { if (e.target === els.surface) hooks.openHandler("form", "OnCreate"); });
  els.bar.addEventListener("dblclick", () => hooks.openHandler("form", "OnCreate"));

  /* ───── drag helpers ───── */
  /**
   * Starts a pointer-captured drag on `el` (passed explicitly: the original node may have been re-rendered).
   * @param {PointerEvent} e @param {HTMLElement} el @param {string} kind @param {Record<string,any>} extra
   */
  function startDrag(e, el, kind, extra) {
    e.preventDefault(); e.stopPropagation();
    try { el.setPointerCapture?.(e.pointerId); } catch { /* pointer already released: keep dragging via element listeners */ }
    drag = { kind, sx: e.clientX, sy: e.clientY, moved: false, ...extra };
    const move = (ev) => onMove(ev);
    const up = (ev) => {
      el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up);
      const d = drag; drag = null;
      if (d?.moved && d.kind === "move") reparentAt(d, ev?.clientX ?? d.lastX, ev?.clientY ?? d.lastY);
      if (d?.moved) state.emit("all");
    };
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
  }

  /** After a move: if released over a different container, adopt it as the new Parent (keeps screen position). */
  function reparentAt(d, x, y) {
    const stack = typeof document.elementsFromPoint === "function" ? document.elementsFromPoint(x, y) : [];
    const me = state.byId(d.id), banned = new Set([me.name.toLowerCase(), ...state.descendants(me.name).map((c) => c.name.toLowerCase())]);
    const hit = stack.find((n) => n instanceof HTMLElement && n.classList.contains("vcl") && CONTAINER_TYPES.includes(n.dataset.type) && !banned.has(n.dataset.name.toLowerCase()));
    const target = hit?.dataset.name ?? null;
    if ((me.parent ?? null) !== target) { state.setParent(d.id, target, false); hooks.mirror(`${me.name}.Parent := ${target ?? state.form.name};`); }
  }

  function beginMove(e, id) {
    if (e.button !== 0) return;
    if (state.selectedId !== id) { state.selectedId = id; state.emit("select"); }
    const c = state.byId(id);
    // After "select" re-render the original node is gone: re-resolve the live wrapper under the pointer.
    const wrap = /** @type {HTMLElement|null} */ (els.surface.querySelector(`[data-name="${c.name}"]`));
    if (!wrap) return;
    startDrag(e, wrap, "move", { id, ol: c.left, ot: c.top, wrap });
  }

  function beginResize(e, id, dir) {
    if (e.button !== 0) return;
    const c = state.byId(id), wrap = /** @type {HTMLElement} */ (els.surface.querySelector(`[data-name="${c.name}"]`));
    startDrag(e, /** @type {HTMLElement} */ (e.currentTarget), "resize", { id, dir, ol: c.left, ot: c.top, ow: c.width, oh: c.height, wrap });
  }

  /** Form move/resize use the same machinery. */
  els.bar.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    if (state.selectedId !== "form") { state.selectedId = "form"; state.emit("select"); }
    startDrag(e, els.bar, "formMove", { ol: state.form.left, ot: state.form.top });
  });
  els.formHandle.addEventListener("pointerdown", (e) => { if (e.button === 0) startDrag(e, els.formHandle, "formResize", { ow: state.form.width, oh: state.form.height }); });

  function onMove(e) {
    const d = drag; if (!d) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    d.lastX = e.clientX; d.lastY = e.clientY;
    if (!d.moved) { if (Math.abs(dx) + Math.abs(dy) < 3) return; d.moved = true; state.pushHistory(); }
    if (d.kind === "move") {
      const c = state.byId(d.id);
      c.left = Math.max(0, state.snap(d.ol + dx)); c.top = Math.max(0, state.snap(d.ot + dy));
      Object.assign(d.wrap.style, { left: `${c.left}px`, top: `${c.top}px` });
    } else if (d.kind === "resize") {
      const c = state.byId(d.id);
      let { ol: l, ot: t, ow: w, oh: hh } = d;
      if (d.dir.includes("e")) w = Math.max(MIN, state.snap(d.ow + dx));
      if (d.dir.includes("s")) hh = Math.max(MIN, state.snap(d.oh + dy));
      if (d.dir.includes("w")) { const nl = Math.min(d.ol + d.ow - MIN, state.snap(d.ol + dx)); w = d.ol + d.ow - nl; l = nl; }
      if (d.dir.includes("n")) { const nt = Math.min(d.ot + d.oh - MIN, state.snap(d.ot + dy)); hh = d.ot + d.oh - nt; t = nt; }
      Object.assign(c, { left: Math.max(0, l), top: Math.max(0, t), width: w, height: hh });
      Object.assign(d.wrap.style, { left: `${c.left}px`, top: `${c.top}px`, width: `${w}px`, height: `${hh}px` });
    } else if (d.kind === "formMove") {
      state.form.left = Math.max(0, d.ol + dx); state.form.top = Math.max(0, d.ot + dy);
      Object.assign(els.box.style, { left: `${state.form.left}px`, top: `${state.form.top}px` });
    } else if (d.kind === "formResize") {
      state.form.width = Math.max(200, state.snap(d.ow + dx)); state.form.height = Math.max(FORM_CAPTION_H + 80, state.snap(d.oh + dy));
      Object.assign(els.box.style, { width: `${state.form.width}px`, height: `${state.form.height}px` });
    }
    state.emit("geometry"); // inspector/DFM refresh; designer ignores it while dragging
    const t = state.target;
    hooks.mirror(`${t.name}.Left := ${t.left};  ${t.name}.Top := ${t.top};  ${t.name}.Width := ${t.width};  ${t.name}.Height := ${t.height};`);
  }

  /* ───── keyboard (accessible nudging, spec §6.6) ───── */
  els.pane.addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
    if (e.key === "Escape" && state.pendingType) { state.pendingType = null; hooks.onCancelArm(); state.emit("view"); return; }
    if (e.key === "Delete" && state.selectedId !== "form") { e.preventDefault(); state.deleteSelected(); return; }
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (arrows && state.selectedId !== "form") { e.preventDefault(); state.nudgeSelected(arrows[0], arrows[1], e.shiftKey); }
  });
  els.pane.tabIndex = 0;
  els.pane.setAttribute("aria-label", "Form designer. Arrow keys nudge the selected component by 1 pixel, Shift+Arrow by 8. Delete removes it.");

  return { render };
}
