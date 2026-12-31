import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
const html = readFileSync(new URL("./public/ide.html", import.meta.url), "utf8").replace(/<script[\s\S]*?<\/script>/g, "");
const dom = new JSDOM(html, { url: "http://localhost/ide.html?sandbox=1", pretendToBeVisual: true });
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
const click = (el) => el.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
const add = (t) => [...w.document.querySelectorAll(".pal-item")].find((r) => r.textContent.includes(t)).dispatchEvent(new w.MouseEvent("dblclick", { bubbles: true }));
add("TLabel"); add("TButton");
w.document.querySelector('#form-surface [data-name="Button1"]').dispatchEvent(new w.MouseEvent("dblclick", { bubbles: true })); // generates Button1Click and opens the Code tab
const ta = $("code-input");
ok("uses clause gained StdCtrls automatically", /uses[\s\S]*StdCtrls[\s\S]*?;/.test(ta.value));
const setBody = (body) => { ta.value = ta.value.replace(/(procedure TForm1\.Button1Click\(Sender: TObject\);\s*begin)[\s\S]*?(\n\s*end;)/, `$1\n  ${body}$2`); ta.dispatchEvent(new w.Event("input")); };

setBody("Edit1.Text := 'x';  lblOut := 5;"); $("btn-run").click();
const log = () => $("messages-log").textContent;
ok("undeclared identifier reported in Delphi format", log().includes("[DCC Error] Unit1.pas(") && log().includes("E2003 Undeclared identifier: 'Edit1'"), log().slice(-300));
ok("Run is refused while there are errors", !$("live-stage").querySelector(".live-window"));
const explain = [...$("messages-log").querySelectorAll("button")].find((b) => b.textContent === "What does this mean?"); click(explain);
ok("'What does this mean?' reveals the plain-language explanation", !$("messages-log").querySelector(".explain").hidden && $("messages-log").querySelector(".explain").textContent.includes("uses clause"));
const row = $("messages-log").querySelector("p.is-link"); click(row);
ok("clicking a message row jumps to the Code tab", !$("pane-code").hidden);

setBody("Label1.Caption := IntToStr(StrToInt('4') * 2); ShowMessage(Label1.Caption);"); $("btn-run").click();
ok("clean unit runs; summary logged", !!$("live-stage").querySelector(".live-window") && log().includes("0 errors"), log().slice(-200));
click($("live-stage").querySelector('[data-name="Button1"] button'));
ok("handler executes and ShowMessage dialog opens", $("msg-dialog").open && $("msg-text").textContent === "8"); click($("msg-ok"));

setBody("iCount := iCount + 1;"); // no var section → undeclared; add var by editing
ta.value = ta.value.replace(/(procedure TForm1\.Button1Click\(Sender: TObject\);)\s*begin/, "$1\nvar\n  iCount: Integer;\nbegin"); ta.dispatchEvent(new w.Event("input")); $("btn-compile").click();
ok("warning W1036 shown but does not block", log().includes("W1036 Variable 'iCount' might not have been initialized"));
console.log(fail ? `\n${fail} FAILED` : "\nall compiler UI checks passed"); process.exit(fail ? 1 : 0);
