#!/usr/bin/env python3
"""Fixes the always-open cheat sheet and adds selectable IDE themes.
Run from the repository root:  python apply_theme.py [--dry-run]   (safe to rerun)"""
import pathlib, sys

CSS = r'''/* IDE skins. Loaded after delphi2010.css. High contrast (data-theme="hc") always wins. */
:root:not([data-theme="hc"]) .d2 {
  --d2-bg: #d4dce8; --d2-dock: #e4eaf2; --d2-dock-2: #dce4ef; --d2-edge: #8fa1b8; --d2-edge-soft: #c3cfdf;
  --d2-head-1: #4b7bb5; --d2-head-2: #2e5d96; --d2-title-2: #204573;
  --title: linear-gradient(90deg, #1b4475, #2c65a6 55%, #1d4a80);
  --bar: linear-gradient(#eef3f9, #d8e2ef); --menu: #eef2f8;
  --task: linear-gradient(90deg, #0f294a, #173d6e); --task-ink: #fff; --accent: #f59e0b;
  --panel: #fff; --btn: #f8fafc; --hover: #dbeafe; --hover-edge: #3b82f6;
  font-size: 12px;
}
:root[data-skin="silver"]:not([data-theme="hc"]) .d2 {
  --d2-bg: #d4d0c8; --d2-dock: #ece9d8; --d2-dock-2: #e2dfd3; --d2-edge: #808080; --d2-edge-soft: #c0bcb0;
  --d2-head-1: #0a246a; --d2-head-2: #3a6ea5; --d2-title-2: #0a246a;
  --title: linear-gradient(90deg, #0a246a, #a6caf0); --bar: #d4d0c8; --menu: #ece9d8;
  --task: #ece9d8; --task-ink: #111; --accent: #0a246a; --btn: #ece9d8; --hover: #c1d2ee; --hover-edge: #316ac5;
}
:root[data-skin="sand"]:not([data-theme="hc"]) .d2 {
  --d2-bg: #e8e0d0; --d2-dock: #f3ede0; --d2-dock-2: #ebe3d3; --d2-edge: #a8987a; --d2-edge-soft: #d8ccb4;
  --d2-head-1: #8a6d45; --d2-head-2: #6d5333; --d2-title-2: #533f26;
  --title: linear-gradient(90deg, #533f26, #8a6d45); --bar: linear-gradient(#f7f2e7, #e8dfcc); --menu: #f3ede0;
  --task: #4a3a25; --panel: #fdfaf3; --btn: #fdfaf3; --hover: #f6e4b8; --hover-edge: #c99b32;
}
:root[data-skin="midnight"]:not([data-theme="hc"]) .d2 {
  --d2-bg: #12161f; --d2-dock: #1b2130; --d2-dock-2: #222a3b; --d2-edge: #3d4a63; --d2-edge-soft: #2d374c;
  --d2-ink: #e5e9f2; --d2-muted: #9fabc2; --d2-head-1: #2f4a70; --d2-head-2: #243a5a; --d2-title-2: #182842;
  --title: linear-gradient(90deg, #0b1220, #1f3a60); --bar: #1b2130; --menu: #161c29;
  --task: #0f1b30; --panel: #171d2a; --btn: #242d40; --hover: #31405c; --hover-edge: #60a5fa;
}
:root:not([data-theme="hc"]) .d2 {
  .d2-titlebar { background: var(--title); }
  .d2-menubar { background: var(--menu); border-color: var(--d2-edge-soft); }
  .d2-toolbar { background: var(--bar); }
  .d2-btn { background: var(--btn); border-color: var(--d2-edge); border-radius: 3px; color: var(--d2-ink); }
  .d2-btn:hover, .d2-btn[aria-pressed="true"] { background: var(--hover); border-color: var(--hover-edge); }
  .d2-btn.run { background: #ecfdf5; border-color: #16a34a; color: #14532d; }
  .d2-btn.amber { background: #fef3c7; color: #1c1917; }
  .d2-btn.on-dark { background: transparent; border-color: transparent; color: #fff; }
  .d2-tasks { background: var(--task); color: var(--task-ink); border-bottom: 2px solid var(--accent); }
  .d2-banner { background: transparent; border-color: rgba(128,128,128,.45); border-radius: 4px; }
  .d2-banner p, .d2-part { color: var(--task-ink); }
  .d2-banner .code { background: var(--accent); color: #fff; }
  .d2-banner .status { background: #fff; color: #1e293b; padding: 0 6px; }
  .d2-banner .status.ok { color: #15803d; } .d2-banner .status:empty { display: none; }
  .d2-pill, .d2-action:not(.check, .hint) { color: #1e293b; }
  .d2-head, .d2-messages .d2-head, .d2-live .d2-head { background: linear-gradient(var(--d2-head-1), var(--d2-head-2)); }
  .d2-work { gap: 4px; padding: 4px 4px 0; }
  .d2-side, .d2-center { border: 1px solid var(--d2-edge); border-radius: 3px; overflow: hidden; }
  .d2-mirror { background: var(--d2-dock); border-color: var(--d2-edge-soft); }
  .d2-mirror code { color: var(--d2-ink); }
  .d2-tree, .d2-oi, .d2-pal, .d2-messages, .d2-pane-dfm { background: var(--panel); }
  .d2-tab { background: var(--d2-dock-2); color: var(--d2-ink); }
  .d2-tab[aria-selected="true"] { background: var(--panel); color: var(--d2-ink); border-top-color: var(--accent); }
}
:root[data-skin="midnight"]:not([data-theme="hc"]) .d2 {
  input, select, textarea, .d2-file, .d2-oi-tabs button, .d2-cheat-body, .d2-cheat-body section { background: var(--panel); color: var(--d2-ink); }
  .code-input { background: transparent; } .code-input:not(.is-overlaid) { color: var(--d2-ink); -webkit-text-fill-color: var(--d2-ink); }
  .code-input { caret-color: #fff; }
  .d2-pane-code, .code-stack, .code-overlay { background: var(--panel); color: var(--d2-ink); }
  .code-gutter { background: var(--d2-dock); color: var(--d2-muted); }
  .syn-kw { color: #7cb7ff; } .syn-str { color: #ffb86c; } .syn-num { color: #f78c8c; } .syn-com { color: #7ec699; }
  .oi-val, .oi-input, .oi-key, .d2-pane-dfm pre, .d2-cheat-body h3, .d2-status, .d2-log .info { color: var(--d2-ink); }
  .oi-row:hover, .tree-row:hover, .tree-row.is-selected, .pal-item:hover, .pal-group-head { background: var(--hover); color: var(--d2-ink); }
  .pal-badge { background: var(--d2-dock); color: var(--d2-ink); } .pal-item.is-armed { color: #111; }
  .d2-log .ok { color: #6ee7a0; } .d2-log .error { color: #ff8f8f; } .d2-log .warn { color: #fbbf24; }
  .d2-pane-design { background: #232b3b; }
}
.d2-skin { display: inline-flex; gap: 4px; align-items: center; margin-right: 8px; }
'''

JS = r'''/** @file skin.js — theme picker for the IDE. To add a theme: one CSS block in ide-themes.css and one entry here. */
const SKINS = { delphi: "Delphi 2010", silver: "Classic Silver", sand: "Warm Sand", midnight: "Midnight" };
const select = Object.assign(document.createElement("select"), { className: "d2-select" });
for (const [value, text] of Object.entries(SKINS)) select.append(new Option(text, value));
const apply = (v) => { select.value = SKINS[v] ? v : "delphi"; document.documentElement.dataset.skin = select.value; };
try { apply(localStorage.getItem("inft-skin")); } catch { apply(); }
select.addEventListener("change", () => { apply(select.value); try { localStorage.setItem("inft-skin", select.value); } catch { /* storage blocked */ } });
const label = Object.assign(document.createElement("label"), { className: "d2-skin" });
label.append("Theme:", select);
document.querySelector(".d2-menubar .d2-group:last-child")?.prepend(label);
'''

NEW = {"public/css/ide-themes.css": CSS, "public/js/skin.js": JS}
LINK = '<link rel="stylesheet" href="css/delphi2010.css">'
MAIN = '<script type="module" src="js/pages/ide-ui.js"></script>'
# file: (marker showing it is done, text to find, replacement)
EDITS = {
  "public/css/delphi2010.css": [(".d2-cheat[open]", "max-height: 86vh; display: flex; flex-direction: column; }",
      "max-height: 86vh; }\n.d2-cheat[open] { display: flex; flex-direction: column; }")],
  "public/ide.html": [("ide-themes.css", LINK, LINK + '\n  <link rel="stylesheet" href="css/ide-themes.css">'),
      ("js/skin.js", MAIN, MAIN + '\n  <script type="module" src="js/skin.js"></script>')],
}

def main():
    root, dry = pathlib.Path.cwd(), "--dry-run" in sys.argv
    if not (root / "public/ide.html").exists():
        sys.exit("Run this from the repository root.")
    out, problems = {}, []
    for name, edits in EDITS.items():
        raw = (root / name).read_bytes().decode("utf-8")
        eol = "\r\n" if "\r\n" in raw else "\n"
        text = raw.replace("\r\n", "\n")
        for done, old, new in edits:
            if done in text:
                continue
            if text.count(old) != 1:
                problems.append(f"{name}: expected 1 match, found {text.count(old)}: {old}")
            text = text.replace(old, new, 1)
        out[name] = text.replace("\n", eol)
    if problems:
        sys.exit("Nothing was changed.\n" + "\n".join(problems))
    out.update(NEW)
    for name, text in out.items():
        if not dry:
            (root / name).parent.mkdir(parents=True, exist_ok=True)
            (root / name).write_bytes(text.encode("utf-8"))
        print(("would write " if dry else "wrote ") + name)

if __name__ == "__main__":
    main()
