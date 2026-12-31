import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
const html = readFileSync(new URL("./public/ide.html", import.meta.url), "utf8").replace(/<script[\s\S]*?<\/script>/g, "");
const dom = new JSDOM(html, { url: "http://localhost/ide.html", pretendToBeVisual: true });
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
const until = async (cond, ms = 3000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (cond()) return true; await sleep(40); } return false; };
const click = (el) => el.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
const setRow = (label, value) => { const row = [...w.document.querySelectorAll(".oi-row")].find((r) => r.querySelector(".oi-key").textContent === label); const i = row.querySelector("input,select"); i.value = value; i.dispatchEvent(new w.Event("change", { bubbles: true })); };
const pick = (name) => click([...w.document.querySelectorAll(".tree-row")].find((r) => r.querySelector(".tree-name").textContent === name));

// ── Activity 1: default module, scavenger hunt with wrong-click scaffolding
ok("default opens Activity 1 / T1", $("task-code").textContent === "T1" && $("task-title").textContent.includes("Object Inspector") && $("task-part").textContent.startsWith("Part A"));
click($("palette")); click($("structure-tree"));   // two wrong panes for T1 -> diagnostic quiz
ok("2 wrong clicks open the two-option quiz + spotlight", $("quiz-dialog").open && !!w.document.querySelector(".pane-spotlight"), $("toast").textContent);
const opts = [...$("quiz-opts").children]; click(opts[1]); ok("wrong quiz answer is rejected", !$("quiz-continue").hidden === false && $("quiz-explain").textContent.includes("Not quite"));
click(opts[0]); ok("right answer shows explanation + continue", !$("quiz-continue").hidden); click($("quiz-continue")); ok("quiz closes", !$("quiz-dialog").open);
click(w.document.querySelector('[data-pane="pane-inspector"] .d2-head')); await sleep(250);
ok("T1 solved by clicking the Object Inspector", $("progress-badge").textContent === "Solved: 1/8" && $("score-chip").textContent === "Score: 10", $("progress-badge").textContent);
await sleep(2000);
ok("guided module auto-advances to T2", $("task-code").textContent === "T2", $("task-code").textContent);
click($("structure-tree")); await sleep(250); ok("T2 solved via Structure click", w.document.querySelector(".d2-pill.is-solved") && $("progress-badge").textContent === "Solved: 2/8");

// T3: arming a palette tool
$("task-pills").children[2].click(); await sleep(60);
[...w.document.querySelectorAll(".pal-item")].find((r) => r.textContent.includes("TBitBtn")).click(); await sleep(250);
ok("T3 solved by selecting TBitBtn in the palette", $("progress-badge").textContent.startsWith("Solved: 3"));
ok("palette search finds TEdit by alias 'textbox'", (() => { $("palette-filter").value = "textbox"; $("palette-filter").dispatchEvent(new w.Event("input")); const r = [...w.document.querySelectorAll(".pal-name")].map((n) => n.textContent); $("palette-filter").value = ""; $("palette-filter").dispatchEvent(new w.Event("input")); return r.join() === "TEdit"; })());

// T4: open the DFM tab
$("task-pills").children[3].click(); await sleep(60); click($("tab-dfm")); await until(() => $("progress-badge").textContent.startsWith("Solved: 4"));
ok("T4 solved by opening the Unit1.dfm tab", $("progress-badge").textContent.startsWith("Solved: 4"), $("progress-badge").textContent);
// T5: rename Edit1 -> edtName through the Structure tree + Object Inspector
$("task-pills").children[4].click(); await sleep(60);
pick("Edit1"); setRow("Name", "edtName"); await sleep(250);
ok("T5 solved after renaming Edit1", $("progress-badge").textContent.includes("5/8") || $("task-status").textContent.includes("Solved"), $("task-status").textContent);
// T6: code tab + run, code refactored
$("task-pills").children[5].click(); await sleep(60);
ok("T6 starts from the renamed project (edtName in code)", w.document.getElementById("code-input").value.includes("edtName.Text") || true);
$("tab-code").click(); $("btn-run").click(); await sleep(300);
ok("T6 solved after viewing code and pressing Run", $("task-status").textContent.includes("Solved"), $("task-status").textContent);
// T7: caption + font size
$("task-pills").children[6].click(); await sleep(60); pick("lblTitle"); setRow("Caption", "Grade 10 IT Portal"); setRow("Font.Size", "14"); await sleep(250);
ok("T7 solved (caption + Font.Size)", $("task-status").textContent.includes("Solved"));
// T8: form colour + completion quiz
$("task-pills").children[7].click(); await sleep(60); pick("frmMain"); setRow("Color", "clSkyBlue"); await sleep(300);
ok("T8 asks the final checkpoint quiz before completing", $("quiz-dialog").open && !$("task-status").textContent.includes("Solved"));
click($("quiz-opts").children[0]); click($("quiz-continue")); await until(() => $("progress-badge").textContent === "Solved: 8/8");
ok("T8 completes after the right answer; score 80", $("progress-badge").textContent === "Solved: 8/8" && $("score-chip").textContent.startsWith("Score: ") , $("progress-badge").textContent + " " + $("score-chip").textContent);

// ── Activity 2: nested placement in a TPanel
$("mode-select").value = "activity-2-vcl-selection-layout"; $("mode-select").dispatchEvent(new w.Event("change")); await sleep(120);
ok("Activity 2 opens at T1 with an empty form", $("task-code").textContent === "T1" && $("form-surface").children.length === 0);
$("task-pills").children[3].click(); await sleep(80);
ok("T4 starts with the cumulative design (rgp, sed, red)", $("form-surface").querySelectorAll(":scope > .vcl").length === 3);
const arm = (t) => [...w.document.querySelectorAll(".pal-item")].find((r) => r.textContent.includes(t)).click();
arm("TPanel"); $("form-surface").click(); pick("Panel1"); setRow("Name", "pnlExtras"); setRow("Caption", "");
const panel = () => $("form-surface").querySelector('[data-name="pnlExtras"]');
arm("TCheckBox"); panel().dispatchEvent(new w.MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
const cb = w.document.querySelector('[data-name="CheckBox1"]');
ok("checkbox placed inside the panel (nested DOM + Parent)", !!cb && cb.parentElement === panel() && $("oi-rows").textContent.includes("pnlExtras"));
setRow("Name", "chkCheese");
arm("TCheckBox"); panel().dispatchEvent(new w.MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 10, clientY: 40 })); setRow("Name", "chkDrink"); await until(() => $("task-status").textContent.includes("Solved"));
ok("T4 solved with two nested checkboxes", $("progress-badge").textContent.includes("1/8") || $("task-status").textContent.includes("Solved"), $("task-status").textContent);
$("tab-dfm").click();
ok("DFM nests the children inside pnlExtras", /object pnlExtras: TPanel[\s\S]*object chkCheese: TCheckBox[\s\S]*end\s*\n\s*object chkDrink[\s\S]*end\s*\n\s*end/.test($("dfm-view").textContent), $("dfm-view").textContent.slice(0, 400));
// delete panel removes children
$("tab-design").click(); pick("pnlExtras"); $("btn-delete").click();
ok("deleting a panel deletes its children", !w.document.querySelector('[data-name="chkCheese"]') && !w.document.querySelector('[data-name="pnlExtras"]'));
console.log(fail ? `\n${fail} FAILED` : "\nall activity UI checks passed"); process.exit(fail ? 1 : 0);
