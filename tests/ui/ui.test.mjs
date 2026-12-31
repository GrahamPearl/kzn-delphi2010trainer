import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
const html = readFileSync(new URL("./public/ide.html", import.meta.url), "utf8").replace(/<script[\s\S]*?<\/script>/g, "");
const dom = new JSDOM(html, { url: "http://localhost/ide.html?task=e1-rename-caption&module=g10-easy", pretendToBeVisual: true });
const w = dom.window;
for (const k of ["window","document","Element","HTMLElement","HTMLInputElement","HTMLTextAreaElement","HTMLSelectElement","Event","MouseEvent","KeyboardEvent","history","location","localStorage","Node"]) Object.defineProperty(globalThis, k, { value: k === "window" ? w : w[k], configurable: true, writable: true });
Object.defineProperty(globalThis, "navigator", { value: w.navigator, configurable: true });
w.HTMLDialogElement.prototype.showModal = function () { this.open = true; }; w.HTMLDialogElement.prototype.close = function () { this.open = false; };
globalThis.confirm = () => true; globalThis.prompt = (_m, d) => d; w.confirm = globalThis.confirm; w.prompt = globalThis.prompt;
let fail = 0; const ok = (n, c, x = "") => { if (!c) { fail++; console.log("FAIL", n, x); } else console.log("ok  ", n); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (id) => w.document.getElementById(id);
const ptr = (el, type, x = 0, y = 0) => el.dispatchEvent(new w.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }));

await import("./public/js/pages/ide-ui.js"); await sleep(150);
const db = await import("./public/js/db-service.js");

ok("boots into E1 with 5 pills", $("task-pills").children.length === 5 && $("task-code").textContent === "E1", $("task-title").textContent);
ok("mode select lists modules + sandbox", $("mode-select").options.length === 8);
ok("design tab active for design task", !$("pane-design").hidden && $("pane-code").hidden);
ok("palette renders 3 groups", w.document.querySelectorAll(".pal-group").length === 3);

// place a TLabel: arm in palette, click surface
const labelRow = [...w.document.querySelectorAll(".pal-item")].find((r) => r.textContent.includes("TLabel"));
labelRow.click(); ok("placement armed + indicator", !$("place-indicator").hidden);
$("form-surface").click();
ok("label placed + declared in Unit1.pas", $("form-surface").querySelectorAll(".vcl").length === 1 && $("code-input").value.includes("Label1: TLabel;"), $("code-input").value.slice(0, 200));

// rename + caption via inspector
const setRow = (label, value) => { const row = [...w.document.querySelectorAll(".oi-row")].find((r) => r.querySelector(".oi-key").textContent === label); const i = row.querySelector("input,select"); i.value = value; i.dispatchEvent(new w.Event("change", { bubbles: true })); };
setRow("Name", "lblTitle"); setRow("Caption", "Grade 10 IT");
ok("rename refactors code", $("code-input").value.includes("lblTitle: TLabel;") && !$("code-input").value.includes("Label1"));
ok("structure tree updated", $("structure-tree").textContent.includes("lblTitle"));
ok("mirror line shows Caption assignment", $("mirror-text").textContent.includes("Caption"), $("mirror-text").textContent);

// invalid name rejected
setRow("Name", "9bad"); ok("invalid identifier rejected + logged", $("messages-log").textContent.includes("not a valid Pascal identifier"));

// double-click palette adds a button; rename
[...w.document.querySelectorAll(".pal-item")].find((r) => r.textContent.includes("TButton")).dispatchEvent(new w.MouseEvent("dblclick", { bubbles: true }));
setRow("Name", "btnGreet"); setRow("Caption", "Greet");
ok("button added", $("form-surface").querySelectorAll(".vcl").length === 2);

// drag-move button via pointer events
const btn = $("form-surface").querySelector('[data-name="btnGreet"]'); const l0 = parseInt(btn.style.left);
ptr(btn, "pointerdown", 10, 10); ptr(btn, "pointermove", 58, 42); ptr(btn, "pointerup", 58, 42);
const moved = w.document.querySelector('[data-name="btnGreet"]');
ok("drag-move snaps to 8px grid", parseInt(moved.style.left) % 8 === 0 && parseInt(moved.style.left) !== l0, moved.style.left);

// undo restores position
$("btn-undo").click();
ok("undo reverts the drag", parseInt(w.document.querySelector('[data-name="btnGreet"]').style.left) === l0);

// Check Task E1
$("btn-check").click();
ok("E1 solved via Check Task", $("task-status").textContent.includes("Solved") && $("progress-badge").textContent === "Solved: 1/5", $("messages-log").textContent.slice(-300));
ok("learner work autosave path called on check", db.store.saved.length >= 1 && db.store.saved.at(-1).suite.scorePct === 100);

// --- E2: handler generation, run, ShowMessage dialog
$("task-pills").children[1].click(); await sleep(60);
ok("switched to E2 (code tab)", $("task-code").textContent === "E2" && !$("pane-code").hidden);
$("btn-check").click(); ok("E2 starter fails", !$("task-status").textContent.includes("Solved"));
const ta = $("code-input");
ta.value = ta.value.replace("begin\n  \nend;", "begin\n  ShowMessage('Welcome to Grade 10 IT!');\nend;"); ta.dispatchEvent(new w.Event("input"));
$("btn-check").click(); ok("E2 solved after typing code", $("task-status").textContent.includes("Solved"), $("messages-log").textContent.slice(-250));
$("btn-run").click();
ok("live form running", !!$("live-stage").querySelector(".live-window") && $("live-title").textContent.startsWith("Running"));
$("live-stage").querySelector('[data-name="btnAlert"] button').click();
ok("ShowMessage dialog opened with text", $("msg-dialog").open && $("msg-text").textContent === "Welcome to Grade 10 IT!");
$("msg-ok").click(); ok("dialog closes", !$("msg-dialog").open);

// double-click on a control generates/open handler
const c0 = $("form-surface");
$("tab-design").click();
$("form-surface").querySelector('[data-name="btnAlert"]').dispatchEvent(new w.MouseEvent("dblclick", { bubbles: true }));
ok("dblclick jumps to Code tab", !$("pane-code").hidden);

// --- E4 compile error shows line + code
$("task-pills").children[3].click(); await sleep(60);
$("btn-run").click();
ok("E4 compile error reported as E2029 + goto-line button", $("messages-log").textContent.includes("E2029") && !!$("messages-log").querySelector("button"), $("messages-log").textContent.slice(-200));

// --- M4 via mode select, live typing in edit box
$("mode-select").value = "g10-medium"; $("mode-select").dispatchEvent(new w.Event("change")); await sleep(80);
ok("mode select loads medium module", $("task-code").textContent === "M1" && $("task-pills").children.length === 5);
$("task-pills").children[3].click(); await sleep(60);
const t4 = $("code-input"); t4.value = t4.value.replace("begin\n  \nend;", "begin\n  iMark := StrToInt(edtMark.Text);\n  if iMark >= 80 then lblStatus.Caption := 'Distinction'\n  else if iMark >= 50 then lblStatus.Caption := 'Pass'\n  else lblStatus.Caption := 'Fail';\nend;"); t4.dispatchEvent(new w.Event("input"));
$("btn-check").click(); ok("M4 solved", $("task-status").textContent.includes("Solved"), $("messages-log").textContent.slice(-300));
$("btn-run").click();
const live = $("live-stage"); const edt = live.querySelector('[data-name="edtMark"] input'); edt.value = "42"; live.querySelector('[data-name="btnCheck"] button').click();
ok("live run: typed 42 -> Fail on label", live.querySelector('[data-name="lblStatus"]').textContent === "Fail", live.querySelector('[data-name="lblStatus"]').textContent);

// --- hint cycling & sandbox
$("btn-hint").click(); ok("hint visible", !$("task-hint").hidden);
$("mode-select").value = "__sandbox__"; $("mode-select").dispatchEvent(new w.Event("change")); await sleep(30);
ok("sandbox: blank form, check disabled", $("task-title").textContent === "Free Sandbox" && $("btn-check").disabled && $("form-surface").children.length === 0);
// DFM view
$("tab-dfm").click(); ok("DFM view shows form object", $("dfm-view").textContent.startsWith("object Form1: TForm1"));
console.log(fail ? `\n${fail} FAILED` : "\nall UI checks passed"); process.exit(fail ? 1 : 0);
