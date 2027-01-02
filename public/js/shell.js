/** @file shell.js — menus and panel layout. Menus click the existing buttons, so ide-ui.js is unchanged. */
const $ = (id) => document.getElementById(id);
const root = $("ide-root");
const make = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const KEY = "inft-layout";
const SIZES = { left: [180, 420], right: [140, 340], bottom: [80, 420] };
let layout = {};
try { layout = JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { /* storage blocked */ }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(layout)); } catch { /* storage blocked */ } };
function apply() {
  for (const k of Object.keys(SIZES)) {
    layout[k] ? root.style.setProperty(`--s-${k}`, `${layout[k]}px`) : root.style.removeProperty(`--s-${k}`);
    root.classList.toggle(`hide-${k}`, !!layout[`hide-${k}`]);
  }
}
const toggle = (k) => { layout[`hide-${k}`] = !layout[`hide-${k}`]; apply(); save(); };

/* ── splitters (outside the panes, so they never count as a "pane click" in guided tasks) ── */
const panels = { left: root.querySelector(".d2-side.left"), right: root.querySelector(".d2-side.right"), bottom: root.querySelector(".d2-bottom") };
for (const [key, panel] of Object.entries(panels)) {
  const vertical = key !== "bottom", sign = key === "left" ? 1 : -1;
  const bar = make("div", { className: `split split-${key}`, tabIndex: 0, title: "Drag to resize, double-click to hide" });
  bar.setAttribute("role", "separator"); bar.setAttribute("aria-label", `Resize ${key} panel`);
  bar.setAttribute("aria-orientation", vertical ? "vertical" : "horizontal");
  const size = () => (vertical ? panel.offsetWidth : panel.offsetHeight);
  const set = (v) => { layout[key] = Math.round(Math.min(SIZES[key][1], Math.max(SIZES[key][0], v))); apply(); };
  key === "left" ? panel.after(bar) : panel.before(bar);
  bar.addEventListener("pointerdown", (e) => {
    e.preventDefault(); bar.setPointerCapture(e.pointerId);
    const start = vertical ? e.clientX : e.clientY, from = size();
    bar.onpointermove = (m) => set(from + sign * ((vertical ? m.clientX : m.clientY) - start));
    bar.onlostpointercapture = () => { bar.onpointermove = null; save(); };
  });
  bar.addEventListener("keydown", (e) => {
    const step = vertical ? { ArrowLeft: -16, ArrowRight: 16 }[e.key] : { ArrowUp: -16, ArrowDown: 16 }[e.key];
    if (step) { e.preventDefault(); set(size() + sign * step); save(); }
  });
  bar.addEventListener("dblclick", () => toggle(key));
}
apply();
// A hint that highlights a hidden panel brings it back.
new MutationObserver((list) => {
  for (const { target } of list) {
    if (!target.classList?.contains("pane-spotlight")) continue;
    for (const [key, panel] of Object.entries(panels)) if (layout[`hide-${key}`] && panel.contains(target)) toggle(key);
  }
}).observe(root, { subtree: true, attributes: true, attributeFilter: ["class"] });

/* ── menus ── */
const click = (id) => () => $(id).click();
function downloadUnit() {
  const url = URL.createObjectURL(new Blob([$("code-input").value.replace(/\r?\n/g, "\r\n")], { type: "text/plain" }));
  make("a", { href: url, download: "Unit1.pas" }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
// [label, action, shortcut, id of the button whose disabled state to copy]; null = separator
const MENUS = {
  File: [["New application", click("mnu-new")], ["Save draft", click("btn-save"), "Ctrl+S"], ["Download Unit1.pas", downloadUnit], null,
    ["Submit for grading", click("btn-submit"), "", "btn-submit"], ["Sign out", click("btn-logout")]],
  View: [["Form", click("tab-design")], ["Code", click("tab-code")], ["Toggle form/code", click("mnu-toggle"), "F12"], ["DFM text", click("tab-dfm")], null,
    ["Show/hide Structure and Inspector", () => toggle("left")], ["Show/hide Tool Palette", () => toggle("right")],
    ["Show/hide Messages and Live Form", () => toggle("bottom")], ["Show/hide Tasks", click("btn-tasks-toggle")],
    ["Reset layout", () => { layout = {}; apply(); save(); }]],
  Run: [["Run", click("btn-run"), "F9"], ["Compile", click("btn-compile"), "Ctrl+F9"], ["Program reset", click("btn-stop"), "Ctrl+F2"]],
  Help: [["Pascal cheat sheet", click("mnu-cheat")]]
};
const menus = make("div", { className: "d2-group menus" });
let open = null;
function close() { if (!open) return; open.list.hidden = true; open.head.setAttribute("aria-expanded", "false"); open = null; }
for (const [name, items] of Object.entries(MENUS)) {
  const list = make("div", { className: "menu-list", hidden: true });
  const head = make("button", { type: "button", className: "d2-btn", textContent: name });
  head.setAttribute("aria-expanded", "false");
  const show = () => {
    close(); list.hidden = false; head.setAttribute("aria-expanded", "true"); open = { head, list };
    list.replaceChildren(...items.map((item) => {
      if (!item) return make("hr");
      const [label, action, keys = "", source] = item;
      return make("button", { type: "button", disabled: !!source && $(source).disabled, onclick: () => { close(); action(); } }, make("span", { textContent: label }), make("kbd", { textContent: keys }));
    }));
  };
  head.onclick = () => (open?.head === head ? close() : show());
  head.onpointerenter = () => { if (open && open.head !== head) show(); };
  menus.append(make("div", { className: "menu" }, head, list));
}
const bar = root.querySelector(".d2-menubar");
bar.firstElementChild.classList.add("legacy");
bar.prepend(menus);
document.addEventListener("pointerdown", (e) => { if (!menus.contains(e.target)) close(); });
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") return close();
  const target = e.ctrlKey && { F9: "btn-compile", F2: "btn-stop" }[e.key];
  if (target) { e.preventDefault(); e.stopImmediatePropagation(); $(target).click(); }
}, true);
for (const b of root.querySelectorAll(".d2-toolbar .d2-btn")) if (!b.title) b.title = b.textContent.trim();
