#!/usr/bin/env python3
"""Resizable/collapsible IDE panels, toolbar icons and File/View/Run/Help menus.
Run from the repository root:  python apply_shell.py [--dry-run]   (safe to rerun)"""
import pathlib, sys

JS = r'''/** @file shell.js — menus and panel layout. Menus click the existing buttons, so ide-ui.js is unchanged. */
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
'''

def icon(body, color):
    svg = ("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='%s' stroke-width='1.8' "
           "stroke-linecap='round' stroke-linejoin='round'>%s</svg>") % (color, body)
    return 'url("data:image/svg+xml,%s")' % svg.replace("#", "%23").replace("<", "%3C").replace(">", "%3E")

BLUE, GREEN, RED = "#2563eb", "#16a34a", "#dc2626"
ICONS = {
    "run": ("<path d='M4 2l9 6-9 6z' fill='%s'/>" % GREEN, GREEN), "stop": ("<path d='M4 4h8v8H4z'/>", RED),
    "compile": ("<path d='M3 8l3 4 7-8'/>", GREEN), "snap": ("<path d='M2 6h12M2 10h12M6 2v12M10 2v12'/>", BLUE),
    "center": ("<path d='M8 1v14M3 5h10M5 11h6'/>", BLUE), "front": ("<path d='M2 2h8v8H2zM10 6h4v8H6v-4'/>", BLUE),
    "back": ("<path d='M6 6h8v8H6zM6 10H2V2h8v4'/>", BLUE), "delete": ("<path d='M4 4l8 8M12 4l-8 8'/>", RED),
    "undo": ("<path d='M6 3L3 6l3 3M3 6h6a4 4 0 010 8H7'/>", BLUE), "redo": ("<path d='M10 3l3 3-3 3M13 6H7a4 4 0 000 8h2'/>", BLUE),
    "taborder": ("<path d='M2 8h9M8 4l4 4-4 4M14 3v10'/>", BLUE), "save": ("<path d='M2 2h10l2 2v10H2zM5 2v4h5M5 14V9h6v5'/>", BLUE),
    "submit": ("<path d='M14 2L7 9M14 2l-5 12-2-5-5-2z'/>", GREEN), "contrast": ("<circle cx='8' cy='8' r='6'/><path d='M8 2v12'/>", "#64748b"),
    "logout": ("<path d='M9 2H3v12h6M7 8h7M11 5l3 3-3 3'/>", "#64748b"),
}
NARROW = ", ".join(".d2 #btn-" + n for n in ("snap", "center", "front", "back", "delete", "undo", "redo", "taborder", "contrast", "logout"))

CSS = r'''/* panel sizes, splitters, menus, toolbar icons */
.d2 { --d-left: 272px; --d-right: 220px; --d-bottom: 190px; }
.d2 .menus { gap: 0; } .d2 .menu { position: relative; } .d2 .legacy { display: none; }
.d2 .d2-toolbar, .d2 .d2-menubar { flex-wrap: nowrap; }
.d2 .menu-list { position: absolute; top: 100%; left: 0; z-index: 60; min-width: 250px; padding: 3px; background: var(--d2-dock); border: 1px solid var(--d2-edge); box-shadow: 0 6px 16px rgba(0,0,0,.25); }
.d2 .menu-list button { display: flex; justify-content: space-between; gap: 16px; width: 100%; padding: 4px 10px; border: 0; background: none; text-align: left; cursor: pointer; color: var(--d2-ink); }
.d2 .menu-list button:hover:not(:disabled), .d2 .menu-list button:focus-visible { background: var(--d2-sel); color: #fff; }
.d2 .menu-list button:disabled { opacity: .45; }
.d2 .menu-list hr { border: 0; border-top: 1px solid var(--d2-edge-soft); margin: 3px 0; }
.d2 .menu-list kbd { font: inherit; opacity: .7; }
.d2 .d2-toolbar .d2-btn::before { content: ""; width: 16px; height: 16px; flex: none; background: var(--icon) center / contain no-repeat; }
.d2 .d2-toolbar #btn-tasks-toggle::before { content: none; }
.d2 .split { display: none; }
@media (min-width: 981px) {
  .d2 .d2-side.left { width: var(--s-left, var(--d-left)); }
  .d2 .d2-side.right { width: var(--s-right, var(--d-right)); }
  .d2 .d2-bottom { height: var(--s-bottom, var(--d-bottom)); }
  .d2 .split { display: block; flex: none; touch-action: none; background: transparent; }
  .d2 .split:hover, .d2 .split:focus-visible { background: var(--d2-sel); }
  .d2 .split-left, .d2 .split-right { width: 5px; cursor: col-resize; }
  .d2 .split-bottom { height: 5px; cursor: row-resize; }
  .d2 .d2-work { gap: 0; }
  .d2.hide-left .d2-side.left, .d2.hide-right .d2-side.right, .d2.hide-bottom .d2-bottom { display: none; }
}
@media (min-width: 981px) and (max-width: 1440px) {
  .d2 { --d-left: 225px; --d-right: 170px; }
  .d2 .d2-live { width: 300px; }
  NARROW_BUTTONS { font-size: 0; gap: 0; padding: 3px 5px; }
}
@media (min-width: 981px) and (max-height: 800px) {
  .d2 { --d-bottom: 130px; }
  .d2 .d2-structure { height: 95px; }
  .d2 .d2-tasks { padding-block: 2px; } .d2 .d2-tasks-row { margin-bottom: 2px; }
  .d2 .d2-banner { padding-block: 1px; } .d2 .d2-mirror { padding-block: 0; } .d2 .d2-pane-design { padding: 8px; }
}
'''.replace("NARROW_BUTTONS", NARROW) + "".join(".d2 #btn-%s { --icon: %s; }\n" % (n, icon(*v)) for n, v in ICONS.items())

NEW = {"public/css/ide-shell.css": CSS, "public/js/shell.js": JS}
LINK = '<link rel="stylesheet" href="css/delphi2010.css">'
MAIN = '<script type="module" src="js/pages/ide-ui.js"></script>'
# (marker showing it is done, text to find, replacement) for public/ide.html
EDITS = [("ide-shell.css", LINK, LINK + '\n  <link rel="stylesheet" href="css/ide-shell.css">'),
    ("js/shell.js", MAIN, MAIN + '\n  <script type="module" src="js/shell.js"></script>'),
    # the drawn icons replace these text symbols
    (">Run (F9)</button>\n        <button type=\"button\" class=\"d2-btn stop\"", ">▶ Run (F9)</button>", ">Run (F9)</button>"),
    (">Reset</button>", ">■ Reset</button>", ">Reset</button>"),
    ('title="Syntax check">Compile', '<b class="tick">✓</b> Compile', "Compile")]

def main():
    root, dry = pathlib.Path.cwd(), "--dry-run" in sys.argv
    page = root / "public/ide.html"
    if not page.exists():
        sys.exit("Run this from the repository root.")
    raw = page.read_bytes().decode("utf-8")
    eol = "\r\n" if "\r\n" in raw else "\n"
    text, problems = raw.replace("\r\n", "\n"), []
    for done, old, new in EDITS:
        if done in text:
            continue
        if text.count(old) != 1:
            problems.append(f"public/ide.html: expected 1 match, found {text.count(old)}: {old}")
        text = text.replace(old, new, 1)
    if problems:
        sys.exit("Nothing was changed.\n" + "\n".join(problems))
    for name, body in {"public/ide.html": text.replace("\n", eol), **NEW}.items():
        if not dry:
            (root / name).parent.mkdir(parents=True, exist_ok=True)
            (root / name).write_bytes(body.encode("utf-8"))
        print(("would write " if dry else "wrote ") + name)

if __name__ == "__main__":
    main()
