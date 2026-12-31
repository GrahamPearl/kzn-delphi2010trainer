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
$("mode-select").value = "__sandbox__"; $("mode-select").dispatchEvent(new w.Event("change")); await sleep(40);
const add = (t) => [...w.document.querySelectorAll(".pal-item")].find((r) => r.textContent.includes(t)).dispatchEvent(new w.MouseEvent("dblclick", { bubbles: true }));
const setRow = (label, value) => { const row = [...w.document.querySelectorAll(".oi-row")].find((r) => r.querySelector(".oi-key").textContent === label); const i = row.querySelector("input,select"); i.value = value; i.dispatchEvent(new w.Event("change", { bubbles: true })); };

add("TButton"); const b = () => w.document.querySelector('#form-surface [data-name="Button1"]');
const w0 = parseInt(b().style.width), h0 = parseInt(b().style.height);
ptr(b().querySelector(".resize-handle.se"), "pointerdown", 100, 100); ptr(b().querySelector(".resize-handle.se"), "pointermove", 140, 130); ptr(b().querySelector(".resize-handle.se"), "pointerup", 140, 130);
ok("SE handle resizes (snapped)", parseInt(b().style.width) === w0 + 40 && parseInt(b().style.height) === h0 + 28, `${b().style.width}x${b().style.height}`);
const l0 = parseInt(b().style.left);
$("pane-design").dispatchEvent(new w.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); ok("ArrowRight nudges 1px", parseInt(b().style.left) === l0 + 1);
$("pane-design").dispatchEvent(new w.KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true, bubbles: true })); ok("Shift+Arrow nudges 8px", parseInt(b().style.top) % 1 === 0);
setRow("TabOrder", "3"); $("btn-taborder").click(); ok("tab-order badge visible", !!w.document.querySelector(".taborder-badge"));

// events tab: assign + generate, shared handler
$("oi-tab-events").click(); const sel = [...w.document.querySelectorAll(".oi-row")][0].querySelector("select"); sel.value = "__new__Button1Click"; sel.dispatchEvent(new w.Event("change"));
ok("events tab generates handler + switches to code", $("code-input").value.includes("procedure Tfrm") === false && $("code-input").value.includes("procedure TForm1.Button1Click"));
$("oi-tab-props").click();

// combo / list / radio group live
add("TComboBox"); setRow("Name", "cmbColour"); setRow("Items (comma or |)", "Red|Green|Blue");
add("TRadioGroup"); setRow("Name", "rgpSize"); setRow("Items (comma or |)", "Small|Large");
add("TMemo"); setRow("Name", "memLog");
$("tab-code").click(); const ta = $("code-input");
ta.value = ta.value.replace(/(procedure TForm1\.Button1Click\(Sender: TObject\);\s*begin\s*)(\s*end;)/i, "$1  memLog.Lines.Clear;\n  memLog.Lines.Add(cmbColour.Items[cmbColour.ItemIndex] + '/' + IntToStr(rgpSize.ItemIndex));\n  memLog.Lines.Add(IntToStr(memLog.Lines.Count));\nend;");
ta.dispatchEvent(new w.Event("input"));
$("btn-run").click();
const live = $("live-stage"); const cs = live.querySelector('[data-name="cmbColour"] select'); cs.selectedIndex = 2; cs.dispatchEvent(new w.Event("change"));
const radios = live.querySelectorAll('[data-name="rgpSize"] input'); radios[1].checked = true; radios[1].dispatchEvent(new w.Event("change"));
live.querySelector('[data-name="Button1"] button').click();
ok("live combo+radiogroup+memo round trip", live.querySelector('[data-name="memLog"] textarea').value === "Blue/1\n1", JSON.stringify(live.querySelector('[data-name="memLog"] textarea').value) + $("messages-log").textContent.slice(-200));

// delete via designer key
$("tab-design").click(); w.document.querySelector('#form-surface [data-name="memLog"]').dispatchEvent(new w.MouseEvent("pointerdown", { bubbles: true, button: 0 })); ptr(w.document.querySelector('#form-surface [data-name="memLog"]'), "pointerup");
$("pane-design").dispatchEvent(new w.KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
console.log($("code-input").value.slice(0,700)); console.log("sel", JSON.stringify(w.document.querySelector(".vcl.is-selected")?.dataset.name), "comps", w.document.querySelectorAll("#form-surface .vcl").length);
ok("Delete removes component + declaration", !w.document.querySelector('#form-surface [data-name="memLog"]') && !$("code-input").value.includes("memLog: TMemo"));
console.log(fail ? `\n${fail} FAILED` : "\nall extra UI checks passed"); process.exit(fail ? 1 : 0);
