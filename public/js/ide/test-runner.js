/**
 * @file test-runner.js
 * Deterministic, sandboxed runner for `publicTests` (learner) and `hiddenTests` (teacher).
 *
 * Every test case runs in a FRESH {@link Interpreter} built from a deep clone of the IDE snapshot,
 * so cases can never leak state into each other. Learner code is interpreted (never eval'd) and is
 * stopped by the engine's loop guard (default 100,000 iterations) plus step/time/recursion limits.
 *
 * Test shape: spec §4.1 / §4.2
 *   { id, name, weight?, inputs:{ comp | "comp.Prop": value }, trigger?, assertions:[{comp,prop,op,value}], feedback? }
 *  - `trigger` omitted → design-time check (no code runs); use prop "Type"/"Name"/"Caption"… on a component.
 *  - comp "@messages" reads ShowMessage output (prop "first" | "text" | "count").
 *  - comp "@session" reads what the learner DID in the IDE (supplied by the page as opts.session):
 *      paneClicks (comma list of data-pane ids), tabsVisited, paletteArmed, ran (true/false).
 *  - comp "@compiler" reads the static compile result: errorCount | warningCount | hintCount | ok | codes (DCC codes, comma list) | internalCodes.
 *      A test that asserts on anything else FAILS with the first compiler error instead of running (as Delphi would not run).
 *  - comp "@exceptions" reads exceptions raised by the trigger: count | class | message (the exception is captured, not a failure).
 *  - comp "@unit" reads the Unit1.pas text (prop "text") — e.g. check that a rename was refactored into the code.
 *  - `feedback` (optional) is a learner-friendly sentence shown when the test fails.
 */
import { Interpreter, PascalError, ERR, defaultInputProp, DEFAULT_LIMITS } from "./pascal-engine.js";
import { clone } from "./ide-state.js";
import { compile } from "./ide-compiler.js";
import { EXCEPTION_CLASS } from "./dcc-messages.js";

/** Assertion operators (spec §5.1.5). */
export const OPS = Object.freeze(["equals", "equalsIgnoreCase", "notEquals", "contains", "regex", "linesCount"]);

/**
 * @typedef {Object} AssertionResult
 * @property {string} comp @property {string} prop @property {string} op
 * @property {any} expected @property {any} actual @property {boolean} passed
 * @property {string} [message]
 */
/**
 * @typedef {Object} TestResult
 * @property {string} id @property {string} name @property {number} weight
 * @property {boolean} passed
 * @property {AssertionResult[]} assertions
 * @property {{code:string,dcc?:string,message:string,line:number}|null} error Compile/runtime error. `code` is the internal ERR_ code, `dcc` the Delphi number (E2003…).
 * @property {string} [feedback] Copied from the test definition for display.
 * @property {{errorCount:number,warningCount:number,hintCount:number,codes:string[],internalCodes:string[]}} [compile] Static compile result.
 */
/**
 * @typedef {Object} SuiteResult
 * @property {TestResult[]} results
 * @property {number} passed @property {number} total
 * @property {number} weightPassed @property {number} weightTotal
 * @property {number} scorePct 0–100, weighted, 1 decimal.
 * @property {string[]} diagnosticCodes Distinct internal error codes seen (feeds misconception telemetry).
 * @property {string[]} dccCodes Distinct Delphi message numbers seen (E2003, H2164 …).
 */

/** Loose numeric-aware equality: "75" equals 75, "75.0" equals "75". @returns {boolean} */
function looselyEqual(actual, expected) {
  if (actual === expected) return true;
  const a = String(actual ?? ""), e = String(expected ?? "");
  if (a === e) return true;
  if (a.trim() !== "" && e.trim() !== "" && !isNaN(Number(a)) && !isNaN(Number(e))) return Math.abs(Number(a) - Number(e)) < 1e-9;
  return false;
}

/**
 * Evaluates one assertion against a finished interpreter.
 * @param {Interpreter} it
 * @param {{comp:string,prop:string,op:string,value:any}} a
 * @returns {AssertionResult}
 */
export function evaluateAssertion(it, a, ctx = {}) {
  const out = { comp: a.comp, prop: a.prop, op: a.op, expected: a.value, actual: undefined, passed: false };
  try {
    if (a.comp === "@compiler") {
      const c = ctx.compiler;
      const v = { errorcount: c.errorCount, warningcount: c.warningCount, hintcount: c.hintCount, ok: c.ok, codes: c.codes.join(","), internalcodes: c.internalCodes.join(",") }[String(a.prop).toLowerCase()];
      out.actual = v ?? ""; return finishCompare(out, a);
    }
    if (a.comp === "@exceptions") {
      const ex = ctx.exceptions ?? [];
      const v = { count: ex.length, class: ex[0]?.class ?? "", message: ex[0]?.message ?? "" }[String(a.prop).toLowerCase()];
      out.actual = v ?? ""; return finishCompare(out, a);
    }
    if (a.comp === "@session" || a.comp === "@unit") {
      const bag = a.comp === "@session" ? (ctx.session ?? {}) : { text: ctx.unitCode ?? "" };
      const v = bag[a.prop];
      out.actual = Array.isArray(v) ? v.join(",") : v ?? "";
      return finishCompare(out, a);
    }
    if (a.op === "linesCount") {
      const prop = /lines|items/i.test(a.prop) ? a.prop.toLowerCase().replace(/\.count$/, "") + ".count" : "lines.count";
      out.actual = it.readProp(a.comp, prop);
      out.passed = Number(out.actual) === Number(a.value);
      return out;
    }
    out.actual = it.readProp(a.comp, a.prop);
    if (out.actual && typeof out.actual === "object" && "text" in out.actual) out.actual = out.actual.text; // StringList → text
    return finishCompare(out, a);
  } catch (err) {
    out.message = err.message;
  }
  return out;
}

/** Applies the assertion operator to out.actual. @param {AssertionResult} out @param {any} a @returns {AssertionResult} */
function finishCompare(out, a) {
  const actualStr = String(out.actual ?? "");
  switch (a.op) {
    case "equals": out.passed = looselyEqual(out.actual, a.value); break;
    case "equalsIgnoreCase": out.passed = actualStr.trim().toLowerCase() === String(a.value ?? "").trim().toLowerCase(); break;
    case "notEquals": out.passed = !looselyEqual(out.actual, a.value); break;
    case "contains": out.passed = actualStr.includes(String(a.value)); break;
    case "regex": out.passed = new RegExp(String(a.value)).test(actualStr); break;
    default: out.message = `Unknown operator '${a.op}'`;
  }
  return out;
}

/**
 * Applies `inputs` to a fresh interpreter. Keys are `Comp` (uses the class's default input property,
 * e.g. TEdit→Text, TCheckBox→Checked) or `Comp.Property` for explicit control.
 * @param {Interpreter} it @param {Record<string, any>} inputs
 */
export function applyInputs(it, inputs = {}) {
  for (const [key, value] of Object.entries(inputs)) {
    const [compName, prop] = key.split(".");
    const ctl = it.getControl(compName);
    if (!ctl) throw new PascalError(ERR.UNDECLARED, `Test input refers to missing component '${compName}'`);
    it.writeProp(compName, prop ?? defaultInputProp(ctl.type), value);
  }
}

/**
 * Resolves a test `trigger` to a routine name. Accepts a procedure name (`btnCheckClick`)
 * or `Comp.OnEvent` (`btnCheck.OnClick`) which is mapped through the component's `events`.
 * @param {Interpreter} it @param {string} trigger @returns {string}
 */
function resolveTrigger(it, trigger) {
  const m = /^(\w+)\.(On\w+)$/i.exec(trigger);
  if (!m) return trigger;
  const handler = it.handlerFor(m[1], m[2]);
  if (!handler) throw new PascalError(ERR.NO_HANDLER, `${m[1]} has no ${m[2]} handler assigned`);
  return handler;
}

/**
 * Runs a single test case in isolation.
 * @param {import("./ide-state.js").IdeSnapshot} snapshot IDE state to test (cloned internally).
 * @param {Object} test Test case from a task pack or hidden-test document.
 * @param {{limits?: Partial<typeof DEFAULT_LIMITS>, seed?: number, session?: Record<string,any>}} [opts]
 * @returns {TestResult}
 */
export function runTestCase(snapshot, test, opts = {}) {
  const snap = clone(snapshot);
  const result = { id: test.id, name: test.name, weight: test.weight ?? 1, passed: false, assertions: [], error: null, feedback: test.feedback };
  const assertions = test.assertions ?? [];
  const onlyCompiler = assertions.length > 0 && assertions.every((a) => a.comp === "@compiler");
  try {
    // 1. Static compile (like Delphi: a unit with errors does not run).
    const cr = compile(snap);
    result.compile = { errorCount: cr.errorCount, warningCount: cr.warningCount, hintCount: cr.hintCount, codes: cr.codes, internalCodes: cr.internalCodes };
    const ctx = { session: opts.session, unitCode: snap.unitCode, compiler: cr, exceptions: [] };
    if (cr.errorCount > 0 && !onlyCompiler) {
      const first = cr.messages.find((m) => m.severity === "error");
      result.error = { code: first.internal, dcc: first.code, message: first.text, line: first.line };
      return result;
    }
    if (onlyCompiler) { result.assertions = assertions.map((a) => evaluateAssertion(null, a, ctx)); result.passed = result.assertions.every((a) => a.passed); return result; }

    // 2. Run the trigger in a fresh interpreter.
    const it = new Interpreter({ components: snap.components, form: snap.form, limits: opts.limits, seed: opts.seed });
    it.load(snap.unitCode);
    applyInputs(it, test.inputs);
    // A test without a trigger is a design-time structure check (components, names, captions).
    if (test.trigger) {
      const routine = resolveTrigger(it, test.trigger);
      const compName = /^(\w+)\.On/i.exec(test.trigger)?.[1];
      it.sender = compName ? it.getControl(compName) : undefined;
      try { it.run(routine, [it.sender ?? it.form]); }
      catch (err) {
        // "@exceptions" assertions treat a Delphi exception as data, not as a failed run.
        if (!(err instanceof PascalError) || !assertions.some((a) => a.comp === "@exceptions")) throw err;
        ctx.exceptions.push({ class: EXCEPTION_CLASS[err.code] ?? "Exception", message: err.message, internal: err.code });
      }
    }
    result.assertions = assertions.map((a) => evaluateAssertion(it, a, ctx));
    result.passed = result.assertions.length > 0 && result.assertions.every((a) => a.passed);
  } catch (err) {
    result.error = err instanceof PascalError
      ? { code: err.code, message: err.message, line: err.line }
      : { code: "ERR_INTERNAL", message: String(err?.message ?? err), line: 0 };
  }
  return result;
}

/**
 * Runs a list of tests and aggregates a weighted score.
 * @param {import("./ide-state.js").IdeSnapshot} snapshot
 * @param {Object[]} tests
 * @param {{limits?: Partial<typeof DEFAULT_LIMITS>, seed?: number}} [opts]
 * @returns {SuiteResult}
 */
export function runSuite(snapshot, tests, opts = {}) {
  const results = tests.map((t) => runTestCase(snapshot, t, opts));
  const weightTotal = results.reduce((s, r) => s + r.weight, 0);
  const weightPassed = results.filter((r) => r.passed).reduce((s, r) => s + r.weight, 0);
  const codes = [...new Set(results.flatMap((r) => [r.error?.code, ...(r.compile?.internalCodes ?? [])]).filter(Boolean))];
  const dccCodes = [...new Set(results.flatMap((r) => [r.error?.dcc, ...(r.compile?.codes ?? [])]).filter(Boolean))];
  return {
    results,
    passed: results.filter((r) => r.passed).length,
    total: results.length,
    weightPassed, weightTotal,
    scorePct: weightTotal ? Math.round((weightPassed / weightTotal) * 1000) / 10 : 0,
    diagnosticCodes: codes, dccCodes
  };
}

/**
 * Learner-facing: run a task's `publicTests`.
 * @param {{publicTests?:Object[]}} task @param {import("./ide-state.js").IdeSnapshot} snapshot
 * @param {{session?:Record<string,any>, limits?:any, seed?:number}} [opts] `session` feeds the "@session" pseudo-component.
 * @returns {SuiteResult}
 */
export function runPublicTests(task, snapshot, opts = {}) {
  return runSuite(snapshot, task.publicTests ?? [], opts);
}

/**
 * Teacher-facing: run a `taskSecretTests/{taskId}` document.
 * @param {{hiddenTests?:Object[]}} secretDoc @param {import("./ide-state.js").IdeSnapshot} snapshot
 * @returns {SuiteResult}
 */
export function runHiddenTests(secretDoc, snapshot) {
  return runSuite(snapshot, secretDoc.hiddenTests ?? []);
}

/**
 * Rebuilds an {@link IdeSnapshot} from a stored submission (`codeSnapshot` + `dfmSnapshot`).
 * `dfmSnapshot` may be the JSON snapshot object saved by ide-ui, or DFM text.
 * @param {{codeSnapshot:string, dfmSnapshot:any}} sub @param {{form?:any,components?:any[]}} [fallbackPreset] Task starter, used if the DFM is unreadable.
 * @returns {import("./ide-state.js").IdeSnapshot}
 */
export function snapshotFromSubmission(sub, fallbackPreset = {}) {
  let form = fallbackPreset.form ?? { name: "frmMain" }, components = fallbackPreset.components ?? [];
  try {
    const d = typeof sub.dfmSnapshot === "string" ? JSON.parse(sub.dfmSnapshot) : sub.dfmSnapshot;
    if (d?.components) { form = d.form ?? form; components = d.components; }
  } catch { /* keep fallback */ }
  return { form, components, unitCode: sub.codeSnapshot ?? "" };
}
