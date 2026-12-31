import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
const html = readFileSync(new URL("./public/ide.html", import.meta.url), "utf8").replace(/<script[\s\S]*?<\/script>/g, "");
const dom = new JSDOM(html, { url: "http://localhost/ide.html?task=e2-first-showmessage&module=g10-easy", pretendToBeVisual: true });
const w = dom.window;
for (const k of ["window","document","Element","HTMLElement","HTMLInputElement","HTMLTextAreaElement","HTMLSelectElement","Event","MouseEvent","KeyboardEvent","history","location","localStorage","Node"]) Object.defineProperty(globalThis, k, { value: k === "window" ? w : w[k], configurable: true, writable: true });
Object.defineProperty(globalThis, "navigator", { value: w.navigator, configurable: true });
w.HTMLDialogElement.prototype.showModal = function () { this.open = true; }; w.HTMLDialogElement.prototype.close = function () { this.open = false; };
globalThis.confirm = () => (globalThis.__CONFIRM ?? true); globalThis.prompt = (_m, d) => d; w.confirm = globalThis.confirm; w.prompt = globalThis.prompt;
let fail = 0; const ok = (n, c, x = "") => { if (!c) { fail++; console.log("FAIL", n, x); } else console.log("ok  ", n); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (id) => w.document.getElementById(id);
const ptr = (el, type, x = 0, y = 0) => el.dispatchEvent(new w.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }));

await import("./public/js/pages/ide-ui.js"); await sleep(150);
const db = await import("./public/js/db-service.js");
const click = (el) => el.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
const until = async (cond, ms = 3000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (cond()) return true; await sleep(40); } return false; };
const ta = $("code-input");

// 1. completion sends a review package: final code + diff against the starter + effort metrics
ok("opened E2 in the Code tab", $("task-code").textContent === "E2" && !$("pane-code").hidden);
ta.value = ta.value.replace("begin\n  \nend;", "begin\n  ShowMessage('Welcome to Grade 10 IT!');\nend;"); ta.dispatchEvent(new w.Event("input"));
click($("btn-check"));
ok("task completes", await until(() => $("task-status").textContent.includes("Solved")));
ok("a review package is sent once", await until(() => db.store.reviews.length === 1));
const rv = db.store.reviews[0];
ok("package carries final code, starter, and the DFM texts", rv.pkg.final.unitCode.includes("ShowMessage('Welcome") && rv.pkg.starter.unitCode.includes("btnAlertClick") && rv.pkg.finalDfm.startsWith("object") && rv.meta.taskId === "e2-first-showmessage");
ok("metrics count the check", rv.pkg.metrics.checks >= 1 && rv.pkg.metrics.timeOnTaskSec >= 0);
ok("the learner is told the work was sent for 7 days", $("messages-log").textContent.includes("sent to your teacher") && $("messages-log").textContent.includes("7 days"));
ok("progress metadata saved WITHOUT code", db.store.saved.length > 0 && db.store.saved.every((r) => !("codeSnapshot" in r.meta)));

// 2. in-progress work is kept in this browser and restored
$("task-pills").children[2].click(); await sleep(100);                     // E3
ok("on E3", $("task-code").textContent === "E3");
ta.value = ta.value.replace("begin\n  \nend;", "begin\n  lblOutput.Caption := 'half-done';\nend;"); ta.dispatchEvent(new w.Event("input")); await sleep(700);
$("task-pills").children[0].click(); await sleep(150);                      // away to E1
$("task-pills").children[2].click(); await sleep(150);                      // and back
ok("unfinished work is restored from the local draft", $("code-input").value.includes("half-done"), $("code-input").value.slice(-120));

// 3. sign-out on a shared computer warns and wipes
const logouts0 = globalThis.__LOGOUTS ?? 0; globalThis.__CONFIRM = false;
click($("btn-logout")); await sleep(150);
ok("declining the warning keeps the learner signed in and keeps the draft", (globalThis.__LOGOUTS ?? 0) === logouts0);
globalThis.__CONFIRM = true; click($("btn-logout")); await sleep(200);
ok("confirming signs out", (globalThis.__LOGOUTS ?? 0) === logouts0 + 1);
const { openLocalStore } = await import("./public/js/local-store.js"); const store = await openLocalStore();
ok("shared-computer sign-out cleared this learner's local drafts", (await store.listDrafts("u1")).length === 0);
console.log(fail ? `\n${fail} FAILED` : "\nall storage-model UI checks passed"); process.exit(fail ? 1 : 0);
