/**
 * @file ide-preview.js
 * "Run (F9)": compiles Unit1.pas with the Pascal engine and shows the form as a live, interactive window.
 * Click handlers execute real interpreted code; results are pushed back into the DOM controls.
 * The name is kept from the first build; this module is the live-form runner.
 */
import { Interpreter, PascalError, ERR } from "./pascal-engine.js";
import { buildControl, readIntoControl, writeFromControl } from "./vcl-skins.js";
import { cssColor } from "./vcl-colors.js";
import { compile as compileUnit } from "./ide-compiler.js";
import { MESSAGES, renderMessage, EXCEPTION_CLASS } from "./dcc-messages.js";

/**
 * @typedef {Object} RunnerHooks
 * @property {(m:{kind:"info"|"ok"|"error"|"warn", text:string, line?:number, code?:string, explain?:string})=>void} log
 * @property {(title:string, messages:string[])=>void} dialogs Called with new ShowMessage texts after a handler ran.
 * @property {(running:boolean, caption:string)=>void} status
 * @property {(res:import("./ide-compiler.js").CompileResult)=>void} [compiled] Called after every compile (analytics counters).
 */

/**
 * @param {{stage:HTMLElement}} els
 * @param {import("./ide-state.js").IdeState} state
 * @param {RunnerHooks} hooks
 * @returns {{run:()=>boolean, stop:()=>void, compile:()=>boolean, isRunning:()=>boolean}}
 */
export function mountRunner(els, state, hooks) {
  /** @type {Interpreter|null} */ let it = null;
  /** @type {Map<string, HTMLElement>} */ let nodes = new Map();
  let shown = 0;

  /** Reports a Pascal error with a Delphi-flavoured message. @param {any} e */
  function report(e, phase) {
    if (e instanceof PascalError) {
      const cls = EXCEPTION_CLASS[e.code];
      const text = phase === "compile" ? `[Error] Unit1.pas(${e.line}): ${e.message}  (${e.code})`
        : `Project1.exe raised exception class ${cls ?? "Exception"} with message '${e.message}'.  (${e.code}, line ${e.line})`;
      hooks.log({ kind: "error", text, line: e.line, code: e.code });
    } else hooks.log({ kind: "error", text: String(e?.message ?? e) });
  }

  /** Logs compiler output in Delphi's Messages-window format; every row with a line number is clickable. */
  function reportCompile(res) {
    for (const m of res.messages) {
      hooks.log({ kind: m.severity === "error" ? "error" : m.severity === "warning" ? "warn" : "info", text: renderMessage(m), line: m.line, code: m.code, explain: MESSAGES[m.code]?.explain });
    }
    hooks.log({ kind: res.ok ? "ok" : "error", text: res.ok ? `[Compile] Unit1.pas — ${res.summary}.` : `[Compile] Failed — ${res.summary}.` });
    hooks.compiled?.(res);
    return res;
  }

  /** Compiles the unit (static checks) and, if it is error-free, loads an interpreter; otherwise returns null and Run is refused. */
  function build() {
    const snap = state.snapshot();
    const res = reportCompile(compileUnit(snap));
    if (!res.ok) return null;
    const engine = new Interpreter({ components: snap.components, form: snap.form });
    engine.inputBox = (t, p, d) => { const v = window.prompt(`${t}\n${p}`, d); return v === null ? d : v; };
    try { engine.load(snap.unitCode); return engine; } catch (e) { report(e, "compile"); return null; }
  }

  function compile() { return !!build(); }

  /** Executes a handler, then syncs DOM and shows dialogs. @param {string} handler @param {HTMLElement|null} sender */
  function fire(handler, sender) {
    if (!it) return;
    try {
      for (const [name, el] of nodes) readIntoControl(el, it.getControl(name));
      it.sender = sender ? it.getControl(sender.dataset.name) : undefined;
      it.run(handler, [it.sender ?? it.form]);
    } catch (e) { report(e, "run"); }
    for (const [name, el] of nodes) writeFromControl(el, it.getControl(name));
    syncFormChrome();
    const fresh = it.log.slice(shown); shown = it.log.length;
    if (fresh.length) hooks.dialogs(String(it.form.props.get("caption") || "Project1"), fresh);
  }

  function syncFormChrome() {
    const win = els.stage.querySelector(".live-window");
    if (!win || !it) return;
    win.querySelector(".live-caption").textContent = it.form.props.get("caption");
    win.querySelector(".live-client").style.backgroundColor = cssColor(it.form.props.get("color"));
  }

  function run() {
    stop(true);
    it = build();
    if (!it) return false;
    shown = 0;
    const f = state.form;
    const win = Object.assign(document.createElement("div"), { className: "live-window" });
    win.style.width = `${f.width}px`;
    const cap = Object.assign(document.createElement("div"), { className: "live-caption", textContent: f.caption });
    const client = Object.assign(document.createElement("div"), { className: "live-client" });
    client.style.height = `${f.height - 28}px`;
    nodes = new Map();
    const built = new Map();
    for (const c of state.components) {
      const w = buildControl(c, { live: true, radioGroup: "live", onEvent: (ev, el) => { const h = c.events?.[ev]; if (h) fire(h, el); } });
      built.set(c.name.toLowerCase(), w); nodes.set(c.name.toLowerCase(), w);
    }
    // Nest children inside their container (Parent), in design order.
    for (const c of state.components) (c.parent && built.get(c.parent.toLowerCase()) ? built.get(c.parent.toLowerCase()) : client).append(built.get(c.name.toLowerCase()));
    client.addEventListener("click", (e) => { if (e.target === client && f.events?.OnClick) fire(f.events.OnClick, null); });
    win.append(cap, client);
    els.stage.replaceChildren(win);
    syncFormChrome();
    hooks.status(true, f.caption);
    hooks.log({ kind: "ok", text: `[Run] ${f.caption} is running.` });
    if (f.events?.OnCreate) fire(f.events.OnCreate, null);
    return true;
  }

  function stop(quiet = false) {
    it = null; nodes = new Map();
    if (!quiet) els.stage.replaceChildren(Object.assign(document.createElement("p"), { className: "live-hint", textContent: "Click Run (F9) to launch your form and test your Pascal code." }));
    hooks.status(false, "");
  }

  stop();
  return { run, stop: () => stop(), compile, isRunning: () => !!it };
}
