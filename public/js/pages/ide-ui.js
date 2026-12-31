/**
 * @file ide-ui.js
 * Page controller for ide.html — assembles the Delphi 2010 IDE from its modules:
 *   ide-state (model) · ide-palette (Tool Palette + Structure) · ide-designer (form surface) ·
 *   ide-inspector (Object Inspector) · ide-editor (Unit1.pas + DFM) · ide-preview (live form, F9).
 * Task packs follow schema §4.1. In-progress code is kept ONLY in this browser (local-store.js, 7 days); Firestore `submissions`
 * holds progress metadata, and on completion a 7-day `taskReviews` package (code + diff) is sent for the teacher.
 *
 * URL: ide.html[?task=<taskId>][&module=<moduleId>]   or   ide.html?sandbox=1
 */
import { h as el } from "../dom.js";
import { requireRole, logout } from "../auth-service.js";
import { loadTaskManifest, loadTaskPack, findTask, getMySubmission, getMyReview, listMySubmissions, saveSubmission, saveReview, MAX_SUBMISSIONS } from "../db-service.js";
import { openLocalStore, isSharedPc } from "../local-store.js";
import { IdeState } from "../ide/ide-state.js";
import { mountPalette, mountStructure } from "../ide/ide-palette.js";
import { mountDesigner } from "../ide/ide-designer.js";
import { mountInspector } from "../ide/ide-inspector.js";
import { mountEditor } from "../ide/ide-editor.js";
import { mountRunner } from "../ide/ide-preview.js";
import { runPublicTests, snapshotFromSubmission } from "../ide/test-runner.js";
import { MESSAGES } from "../ide/dcc-messages.js";

/** @param {string} id @returns {any} */
const $ = (id) => document.getElementById(id);
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const isTyping = (t) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;

async function main() {
  const profile = await requireRole(["student", "teacher", "admin"]);
  const isLearner = profile.role === "student" && !!profile.classId;
  const manifest = await loadTaskManifest();
  const modules = [...manifest.modules].sort((a, b) => a.order - b.order);
  const params = new URLSearchParams(location.search);

  const state = IdeState.blank();
  /** @type {{pack:any, task:any}|null} */ let current = null;
  /** @type {Set<string>} */ const solved = new Set();
  let attempts = 0, hintIndex = 0, lastSuite = null, loading = false;
  /** What the learner DID since the task opened — feeds the "@session" assertions (pane clicks, tabs, palette, run). */
  const freshSession = () => ({ paneClicks: [], tabsVisited: [], paletteArmed: [], ran: false });
  let session = freshSession(), wrongClicks = 0, quizOpen = false;
  /** Final design of tasks finished this visit, so cumulative modules (Activity 2) carry work forward. @type {Map<string, any>} */
  const doneSnapshots = new Map();
  const local = await openLocalStore();
  /** Effort metrics for the teacher's review package (reset per task). */
  let metrics = { startedAt: Date.now(), checks: 0, runs: 0, compiles: 0, errorCodes: /** @type {Record<string,number>} */ ({}) };
  const noteCodes = (codes = []) => { for (const c of codes) metrics.errorCodes[c] = (metrics.errorCodes[c] ?? 0) + 1; };

  $("who").textContent = `${profile.displayName} (${profile.role})`;

  /* ───────── messages log ───────── */
  const logEl = $("messages-log");
  function log({ kind = "info", text, line, explain }) {
    const p = el("p", { className: kind, textContent: text });
    if (line) {
      const go = () => { setTab("code"); editor.goto(line); };
      p.classList.add("is-link"); p.title = "Click to jump to this line"; p.addEventListener("click", (e) => { if (!(e.target instanceof HTMLButtonElement)) go(); });
      p.append(el("button", { type: "button", textContent: `Go to line ${line}`, onclick: go }));
    }
    if (explain) { // learner-friendly "what does this mean?" panel
      const note = el("span", { className: "explain", textContent: explain, hidden: true });
      p.append(el("button", { type: "button", textContent: "What does this mean?", onclick: () => { note.hidden = !note.hidden; } }), note);
    }
    logEl.append(p); logEl.scrollTop = logEl.scrollHeight;
    return p;
  }
  $("btn-clear-log").addEventListener("click", () => logEl.replaceChildren());
  const mirror = (t) => { $("mirror-text").textContent = t; };
  let toastTimer;
  function toast(msg) { const t = $("toast"); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3500); }
  /** Pulses a pane (data-pane id) so the learner can see where to look. */
  function spotlight(pane) {
    clearSpotlight();
    for (const n of document.querySelectorAll(`[data-pane="${pane}"]`)) n.classList.add("pane-spotlight");
    setTimeout(clearSpotlight, 5200);
  }
  function clearSpotlight() { for (const n of document.querySelectorAll(".pane-spotlight")) n.classList.remove("pane-spotlight"); }

  /** Two-option diagnostic ("2-click scaffolding"): pick A/B, get an explanation, then continue. */
  function openQuiz(q, onSolved) {
    if (quizOpen) return; quizOpen = true;
    const dlgQ = $("quiz-dialog"), box = $("quiz-opts"), explain = $("quiz-explain"), cont = $("quiz-continue");
    $("quiz-question").textContent = q.question; explain.hidden = true; cont.hidden = true;
    box.replaceChildren(...[["A", q.optionA], ["B", q.optionB]].map(([k, text]) => el("button", { type: "button", className: "d2-quiz-opt", textContent: `${k}.  ${text}`,
      onclick: (ev) => {
        if (k === q.correct) { ev.currentTarget.classList.add("is-right"); explain.textContent = q.explain; explain.hidden = false; cont.hidden = false; cont.focus(); for (const b of box.children) b.disabled = true; }
        else { ev.currentTarget.classList.add("is-wrong"); explain.textContent = "Not quite — read the other option carefully and try again."; explain.hidden = false; }
      } })));
    const done = () => { dlgQ.close(); quizOpen = false; };
    cont.onclick = () => { done(); onSolved?.(); };
    $("quiz-close").onclick = done;
    dlgQ.addEventListener("cancel", (e) => { e.preventDefault(); done(); }, { once: true });
    dlgQ.showModal();
  }

  /* ───────── ShowMessage dialogs (queued) ───────── */
  const dlg = $("msg-dialog"), dialogQueue = [];
  function nextDialog() { const m = dialogQueue.shift(); if (m === undefined) return; $("msg-title").textContent = m.title; $("msg-text").textContent = m.text; if (!dlg.open) dlg.showModal(); }
  $("msg-ok").addEventListener("click", () => { dlg.close(); nextDialog(); });
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); $("msg-ok").click(); });
  const showDialogs = (title, messages) => { dialogQueue.push(...messages.map((text) => ({ title, text }))); if (!dlg.open) nextDialog(); };

  /* ───────── modules ───────── */
  const editor = mountEditor({ textarea: $("code-input"), overlay: $("code-overlay"), gutter: $("code-gutter"), dfm: $("dfm-view"), colorize: $("chk-colorize"), cursor: $("cursor-status") }, state,
    { onCommit: () => {}, onShortcut: (k) => { if (k === "F9") { runNow(); return true; } if (k === "F12") { toggleView(); return true; } return false; } });
  const runner = mountRunner({ stage: $("live-stage") }, state, {
    log, dialogs: showDialogs, compiled: (res) => { metrics.compiles++; noteCodes(res.messages.filter((m) => m.severity !== "hint").map((m) => m.code)); },
    status: (running, caption) => { $("live-title").textContent = running ? `Running: ${caption}` : "Live Form (Press Run F9)"; }
  });
  const palette = mountPalette({ container: $("palette"), filter: $("palette-filter") }, state, {
    onArm: (type) => { const ind = $("place-indicator"); ind.hidden = !type; if (type) { if (!session.paletteArmed.includes(type)) session.paletteArmed.push(type); queueAutoCheck(); setTab("design"); ind.textContent = `Click on ${state.form.name} to place ${type} (Esc to cancel)`; } },
    onQuickAdd: (type) => { if (!session.paletteArmed.includes(type)) session.paletteArmed.push(type); setTab("design"); const off = (state.components.length % 7) * 16; const c = state.addComponent(type, 24 + off, 24 + off); mirror(`${c.name}: ${c.type};   // declared in Unit1.pas`); }
  });
  const structure = mountStructure({ tree: $("structure-tree"), count: $("structure-count"), dropdown: $("oi-dropdown") }, state);
  const openHandler = (id, ev) => {
    const { handler, caret } = state.openHandler(ev, id);
    setTab("code"); editor.caretTo(caret);
    mirror(`procedure T${state.form.name}.${handler}(Sender: TObject);   // generated in Unit1.pas`);
    log({ kind: "info", text: `[IDE] Event handler ${handler} is ready in Unit1.pas.` });
  };
  const designer = mountDesigner({ pane: $("pane-design"), box: $("form-box"), bar: $("form-bar"), title: $("form-title"), surface: $("form-surface"), formHandle: $("form-resize") }, state,
    { openHandler, mirror, onCancelArm: () => { $("place-indicator").hidden = true; palette.render(); }, showTabOrder: () => $("btn-taborder").getAttribute("aria-pressed") === "true" });
  const inspector = mountInspector({ rows: $("oi-rows"), targetName: $("oi-target"), tabProps: $("oi-tab-props"), tabEvents: $("oi-tab-events") }, state,
    { mirror, error: (text) => log({ kind: "error", text }), openHandler });

  /* ───────── view tabs ───────── */
  const tabs = ["design", "code", "dfm"];
  function setTab(tab) {
    if (state.activeTab === "code" && tab !== "code") editor.flush();
    state.activeTab = tab;
    if (!session.tabsVisited.includes(tab)) session.tabsVisited.push(tab);
    queueAutoCheck();
    for (const t of tabs) { $(`pane-${t}`).hidden = t !== tab; $(`tab-${t}`).setAttribute("aria-selected", String(t === tab)); }
    $("colorize-wrap").hidden = tab !== "code";
    $("window-title").textContent = `Project1.dpr - Embarcadero Delphi 2010 - Unit1 [${tab[0].toUpperCase()}${tab.slice(1)}]`;
    if (tab === "code") { editor.render(); editor.focus(); } if (tab === "dfm") editor.renderDfm();
    cursorStatus();
  }
  const toggleView = () => setTab(state.activeTab === "design" ? "code" : "design");
  tabs.forEach((t) => $(`tab-${t}`).addEventListener("click", () => setTab(t)));
  function cursorStatus() {
    if (state.activeTab === "code") return;
    const t = state.target; $("cursor-status").textContent = `${state.activeTab.toUpperCase()} • ${t.name} (${t.left}, ${t.top}) ${t.width}x${t.height}`;
  }

  /* ───────── render routing ───────── */
  state.subscribe((s, reason) => {
    designer.render();
    if (reason !== "geometry" && reason !== "code") structure.render();
    if (reason !== "code") inspector.render();
    if (["all", "code", "structure"].includes(reason)) editor.render();
    if (reason === "view" || reason === "all") palette.render();
    if (state.activeTab === "dfm") editor.renderDfm();
    cursorStatus();
    if (["all", "code", "structure", "props", "geometry"].includes(reason)) { autosave(); saveDraft(); queueAutoCheck(); }
  });

  /* ───────── running & checking ───────── */
  const runNow = () => { editor.flush(); session.ran = true; metrics.runs++; runner.run(); queueAutoCheck(); };
  $("btn-run").addEventListener("click", runNow); $("mnu-run").addEventListener("click", runNow);
  $("btn-compile").addEventListener("click", () => { editor.flush(); runner.compile(); });
  for (const id of ["btn-stop", "btn-live-stop"]) $(id).addEventListener("click", () => { runner.stop(); log({ kind: "info", text: "[Run] Form stopped." }); });
  $("mnu-toggle").addEventListener("click", toggleView);

  /** Runs the task's public tests (with the learner's session facts). */
  const evaluate = (task) => runPublicTests(task, state.snapshot(), { session });

  function checkTask() {
    if (!current) return null;
    editor.flush();
    const { task } = current;
    const suite = lastSuite = evaluate(task);
    metrics.checks++; noteCodes([...suite.dccCodes.filter((c) => !c.startsWith("H"))]);
    log({ kind: suite.passed === suite.total ? "ok" : "warn", text: `[Check] ${task.title}: ${suite.passed}/${suite.total} tests passed (${suite.scorePct}%).` });
    for (const r of suite.results) {
      if (r.passed) { log({ kind: "ok", text: `  ✓ ${r.name}` }); continue; }
      if (r.error) { log({ kind: "error", text: `  ✗ ${r.name} — ${r.error.dcc ? `${r.error.dcc} ` : `[${r.error.code}] `}${r.error.line ? `(line ${r.error.line}) ` : ""}${r.error.message}`, line: r.error.line, explain: r.error.dcc ? MESSAGES[r.error.dcc]?.explain : undefined }); continue; }
      log({ kind: "error", text: `  ✗ ${r.name} — ${r.feedback ?? r.assertions.filter((a) => !a.passed).map((a) => `${a.comp}.${a.prop} expected ${JSON.stringify(a.expected)} but was ${JSON.stringify(a.actual ?? null)}`).join("; ")}` });
    }
    if (suite.scorePct === 100) finishTask(task, suite); else { solved.delete(task.id); renderBanner(); renderPills(); }
    return suite;
  }

  /** Marks a task solved (once), celebrates, saves, and auto-advances in guided modules. */
  function finishTask(task, suite) {
    if (task.completionQuiz && task.hintQuiz && !quizDone.has(task.id)) { openQuiz(task.hintQuiz, () => { quizDone.add(task.id); finishTask(task, suite); }); return; }
    const first = !solved.has(task.id);
    solved.add(task.id); lastSuite = suite; clearSpotlight();
    doneSnapshots.set(task.id, state.snapshot());
    renderBanner(); renderPills();
    if (first) {
      const msg = task.successMsg ?? `${task.title} complete!`;
      log({ kind: "ok", text: msg }); toast(msg);
      if (isLearner) { save(false); sendReview(task, suite); }
      if (current.pack.guided && current.pack.autoAdvance !== false) { const id = task.id; setTimeout(() => { if (current?.task.id === id) advance(); }, 1800); } // only if the learner is still on this task
    }
  }
  /** Completion package for the teacher: final code + DFM + diff against the starter, kept 7 days. */
  async function sendReview(task, suite) {
    try {
      const starter = IdeState.fromPreset(task.starterPreset), final = state.snapshot();
      const r = await saveReview(profile, { taskId: task.id, moduleId: current.pack.moduleId }, {
        final, starter: starter.snapshot(), starterDfm: starter.exportDFM(), finalDfm: state.exportDFM(), suite,
        metrics: { timeOnTaskSec: Math.round((Date.now() - metrics.startedAt) / 1000), checks: metrics.checks, runs: metrics.runs, compiles: metrics.compiles, errorCodes: metrics.errorCodes }
      });
      log({ kind: "info", text: `[Review] Your work was sent to your teacher (${r.diffStats.added} lines added, ${r.diffStats.removed} removed). It is kept for 7 days.` });
    } catch (e) { log({ kind: "warn", text: `[Review] Could not send your work to the teacher yet: ${e.message}` }); }
  }
  const quizDone = new Set();
  function advance() {
    if (!current) return;
    const ordered = [...current.pack.tasks].sort((a, b) => a.order - b.order), i = ordered.findIndex((t) => t.id === current.task.id);
    const next = ordered.slice(i + 1).find((t) => !solved.has(t.id));
    if (next) openTask(current.pack, next);
    else if (ordered.every((t) => solved.has(t.id))) toast(`${current.pack.title} complete — well done! Try the Free Sandbox from the Mode menu.`);
  }

  /** Auto-evaluates "guided" tasks after every learner action (click, edit, tab change, run). */
  const queueAutoCheck = debounce(() => {
    const task = current?.task;
    if (!task?.autoCheck || solved.has(task.id) || quizOpen || loading) return;
    const suite = evaluate(task);
    if (suite.scorePct === 100) finishTask(task, suite);
  }, 150);

  /** Wrong-pane detection for scavenger-hunt style tasks (capture phase: runs before panels re-render). */
  document.addEventListener("click", (e) => {
    const pane = /** @type {HTMLElement|null} */ (e.target instanceof Element ? e.target.closest("[data-pane]") : null)?.dataset.pane;
    if (!pane || pane === "pane-messages") return;
    if (!session.paneClicks.includes(pane)) session.paneClicks.push(pane);
    const task = current?.task;
    if (task?.guide && !solved.has(task.id) && !task.guide.allowedPanes.includes(pane)) {
      wrongClicks++;
      if (wrongClicks >= (task.guide.wrongClickLimit ?? 2)) { wrongClicks = 0; spotlight(task.targetPane); openQuiz(task.hintQuiz, () => spotlight(task.targetPane)); }
      else toast(`Not quite! You clicked ${pane.replace("pane-", "the ")} pane. Try once more, or check the layout clues.`);
    }
    queueAutoCheck();
  }, true);
  $("btn-check").addEventListener("click", checkTask);

  /* ───────── saving ───────── */
  const saveState = $("save-state");
  async function save(submit = false) {
    if (!isLearner || !current) { saveState.textContent = "Preview mode – work is not saved"; return null; }
    saveState.textContent = submit ? "Submitting…" : "Saving…";
    try {
      editor.flush();
      const r = await saveSubmission(profile, { taskId: current.task.id, moduleId: current.pack.moduleId }, state.snapshot(), lastSuite, { submit });
      attempts = r.attemptCount;
      saveState.textContent = submit ? `Submitted – score ${r.finalScorePct}%` : `Saved ${new Date().toLocaleTimeString("en-ZA")}`;
      return r;
    } catch (e) { saveState.textContent = ""; log({ kind: "error", text: e.message }); return null; }
  }
  const autosave = debounce(() => { if (isLearner && current && !loading) save(false); }, 3000);
  /** In-progress code lives only in this browser (7 days, per learner). */
  const saveDraft = debounce(() => { if (current && !loading) local.putDraft(profile.uid, current.task.id, state.snapshot(), { solved: solved.has(current.task.id) }); }, 700);
  $("btn-save").addEventListener("click", () => save(false));
  $("btn-submit").addEventListener("click", async () => {
    if (!current) { saveState.textContent = "Open a task to submit it"; return; }
    if (!isLearner) { saveState.textContent = "Preview mode – nothing to submit"; return; }
    if (attempts >= MAX_SUBMISSIONS) { log({ kind: "error", text: `All ${MAX_SUBMISSIONS} graded submissions are used for this task.` }); return; }
    if (!confirm(`Submit for grading? This uses graded attempt ${attempts + 1} of ${MAX_SUBMISSIONS}.`)) return;
    checkTask(); await save(true);
  });

  /* ───────── task bar ───────── */
  function renderPills() {
    const box = $("task-pills");
    if (!current) { box.replaceChildren(); $("progress-badge").textContent = "Sandbox"; $("score-chip").textContent = "Score: –"; return; }
    const tasks = [...current.pack.tasks].sort((a, b) => a.order - b.order);
    box.replaceChildren(...tasks.map((t) => el("button", { type: "button", role: "tab", className: `d2-pill${solved.has(t.id) ? " is-solved" : ""}`, textContent: t.code ?? String(t.order), title: t.title,
      onclick: () => openTask(current.pack, t) })));
    tasks.forEach((t, i) => box.children[i].setAttribute("aria-current", String(t.id === current.task.id)));
    $("progress-badge").textContent = `Solved: ${tasks.filter((t) => solved.has(t.id)).length}/${tasks.length}`;
    $("score-chip").textContent = `Score: ${tasks.filter((t) => solved.has(t.id)).reduce((n, t) => n + (t.points ?? 0), 0)}`;
  }
  function renderBanner() {
    const hasTask = !!current;
    for (const id of ["btn-check", "btn-hint"]) $(id).disabled = !hasTask;
    $("btn-submit").disabled = !hasTask; $("btn-starter").textContent = hasTask ? "Load Starter Form & Code" : "New blank project";
    if (!hasTask) { $("task-code").textContent = "SB"; $("task-title").textContent = "Free Sandbox"; $("task-part").textContent = ""; $("task-goal").textContent = "Build anything: drag components from the Tool Palette, set properties, double-click to write code, then press Run (F9)."; $("task-status").textContent = ""; $("task-hint").hidden = true; return; }
    const { task } = current, done = solved.has(task.id);
    $("task-code").textContent = task.code ?? String(task.order);
    $("task-part").textContent = task.part ?? "";
    $("task-title").textContent = task.title;
    $("task-goal").textContent = task.desc;
    const st = $("task-status"); st.textContent = done ? "✓ Solved" : isLearner ? `Graded submissions used: ${attempts}/${MAX_SUBMISSIONS}` : "Preview mode — not saved"; st.className = `status${done ? " ok" : ""}`;
  }
  $("btn-hint").addEventListener("click", () => {
    if (!current) return;
    if (current.task.hintQuiz) { openQuiz(current.task.hintQuiz, () => { if (current.task.targetPane) spotlight(current.task.targetPane); }); return; }
    const hints = current.task.hints ?? (current.task.hint ? [current.task.hint] : []);
    if (!hints.length) return;
    const box = $("task-hint"); box.hidden = false; box.textContent = `Hint ${hintIndex % hints.length + 1}/${hints.length}: ${hints[hintIndex % hints.length]}`; hintIndex++;
  });
  $("btn-starter").addEventListener("click", () => {
    if (!confirm(current ? "Replace your work with the starter form and code?" : "Start a new blank project? Your current work will be lost.")) return;
    restoreFrom(current ? current.task.starterPreset : IdeState.blank().snapshot());
    log({ kind: "info", text: current ? "[IDE] Starter form and code loaded." : "[IDE] New blank application created." });
  });
  $("mnu-new").addEventListener("click", () => { if (!confirm("Start a new blank application?")) return; current = null; history.replaceState(null, "", "?sandbox=1"); restoreFrom(IdeState.blank().snapshot()); renderBanner(); renderPills(); setTab("design"); });
  $("btn-tasks-toggle").addEventListener("click", (e) => { const sec = $("activities-section"); sec.hidden = !sec.hidden; e.currentTarget.textContent = sec.hidden ? "Show Tasks ▼" : "Hide Tasks ▲"; e.currentTarget.setAttribute("aria-expanded", String(!sec.hidden)); });

  /** Replaces the whole design without an undo trail. */
  function restoreFrom(snapshot) {
    loading = true; runner.stop(); lastSuite = null; hintIndex = 0; $("task-hint").hidden = true;
    state.historyStack = []; state.redoStack = []; state.selectedId = "form"; state.pendingType = null; $("place-indicator").hidden = true;
    state.restore(snapshot); editor.render(); loading = false;
  }

  /** Opens a task: saved work for learners, otherwise the starter preset. */
  async function openTask(pack, task) {
    if (current && current.task.id !== task.id) { editor.flush(); if (isLearner && !loading) await save(false); }
    if (current) { editor.flush(); await local.putDraft(profile.uid, current.task.id, state.snapshot(), { solved: solved.has(current.task.id) }); } // never lose work when switching tasks
    if (current && solved.has(current.task.id)) doneSnapshots.set(current.task.id, state.snapshot());
    current = { pack, task }; attempts = 0; logEl.replaceChildren();
    session = freshSession(); wrongClicks = 0; clearSpotlight();
    state.namingMode = task.namingMode ?? pack.namingMode ?? "delphi";
    metrics = { startedAt: Date.now(), checks: 0, runs: 0, compiles: 0, errorCodes: {} };
    let saved = null, restored = null;
    if (isLearner) { try { saved = await getMySubmission(profile, task.id); } catch (e) { console.warn(e); } }
    attempts = saved?.attemptCount ?? 0;
    // Work in progress: this browser's draft first; else the learner's own 7-day completion package; else a fresh start.
    const draft = await local.getDraft(profile.uid, task.id);
    if (draft) restored = draft.snapshot;
    else if (isLearner) { try { const rv = await getMyReview(profile, task.id); if (rv) restored = snapshotFromSubmission(rv, task.starterPreset); } catch (e) { console.warn(e); } }
    // Cumulative modules (Activity 2): continue from the learner's own finished previous task if they did it this visit.
    const prev = pack.cumulative ? [...pack.tasks].sort((a, b) => a.order - b.order).filter((t) => t.order < task.order).pop() : null;
    restoreFrom(restored ?? (prev && doneSnapshots.get(prev.id)) ?? task.starterPreset);
    setTab(task.targetPane === "pane-code" ? "code" : "design");
    session = freshSession(); session.tabsVisited = []; // opening the starting tab is not part of the task
    $("mode-select").value = pack.moduleId;
    history.replaceState(null, "", `?task=${encodeURIComponent(task.id)}&module=${encodeURIComponent(pack.moduleId)}`);
    renderBanner(); renderPills();
    log({ kind: "info", text: `[Task ${task.code ?? task.order}] ${task.title} — ${task.mapPrompt ?? ""}` });
    if (!restored && saved && (saved.attemptCount > 0 || saved.completed)) log({ kind: "warn", text: "[Note] Your earlier code for this task is not on this computer (code is kept only in the browser you used, and for 7 days after you finish). Starting from the starter project." });
  }

  /* ───────── mode select (module / sandbox) ───────── */
  $("mode-select").replaceChildren(...modules.map((m) => el("option", { value: m.moduleId, textContent: m.label ?? m.title })), el("option", { value: "__sandbox__", textContent: "Free Sandbox" }));
  $("mode-select").addEventListener("change", async (e) => {
    const v = e.target.value;
    if (v === "__sandbox__") { current = null; history.replaceState(null, "", "?sandbox=1"); restoreFrom(IdeState.blank().snapshot()); renderBanner(); renderPills(); setTab("design"); return; }
    const m = modules.find((x) => x.moduleId === v), pack = await loadTaskPack(m.file);
    openTask(pack, [...pack.tasks].sort((a, b) => a.order - b.order).find((t) => !solved.has(t.id)) ?? pack.tasks[0]);
  });

  /* ───────── toolbar actions ───────── */
  $("btn-snap").addEventListener("click", (e) => { state.snapGrid = !state.snapGrid; e.currentTarget.setAttribute("aria-pressed", String(state.snapGrid)); e.currentTarget.textContent = `Snap Grid: ${state.snapGrid ? "ON" : "OFF"}`; state.emit("view"); });
  $("btn-center").addEventListener("click", () => { const c = state.byId(state.selectedId); if (c) state.commit((s) => { const t = s.byId(s.selectedId); t.left = Math.max(0, s.snap((s.form.width - t.width) / 2)); }, "geometry"); });
  $("btn-front").addEventListener("click", () => state.reorderSelected("front"));
  $("btn-back").addEventListener("click", () => state.reorderSelected("back"));
  for (const id of ["btn-delete", "mnu-delete"]) $(id).addEventListener("click", () => state.deleteSelected());
  $("btn-undo").addEventListener("click", () => state.undo()); $("btn-redo").addEventListener("click", () => state.redo());
  $("btn-taborder").addEventListener("click", (e) => { const on = e.currentTarget.getAttribute("aria-pressed") !== "true"; e.currentTarget.setAttribute("aria-pressed", String(on)); state.emit("view"); });
  $("mnu-cheat").addEventListener("click", () => $("cheat-dialog").showModal()); $("cheat-close").addEventListener("click", () => $("cheat-dialog").close());
  $("btn-logout").addEventListener("click", async () => {
    if (current) { editor.flush(); await local.putDraft(profile.uid, current.task.id, state.snapshot(), { solved: solved.has(current.task.id) }); }
    if (isSharedPc()) {
      const unfinished = (await local.listDrafts(profile.uid)).filter((d) => !d.solved);
      if (unfinished.length && !confirm(`This is a shared computer. Signing out will DELETE your unfinished work on it (${unfinished.length} task${unfinished.length === 1 ? "" : "s"}). Sign out anyway?`)) return;
      await local.clearUser(profile.uid);
    }
    await logout(); location.href = "index.html";
  });
  const hc = $("btn-contrast"), applyHc = (on) => { document.documentElement.dataset.theme = on ? "hc" : ""; hc.setAttribute("aria-pressed", String(on)); };
  try { applyHc(localStorage.getItem("inft-hc") === "1"); } catch { applyHc(false); }
  hc.addEventListener("click", () => { const on = hc.getAttribute("aria-pressed") !== "true"; applyHc(on); try { localStorage.setItem("inft-hc", on ? "1" : "0"); } catch { /* storage blocked */ } });
  document.addEventListener("keydown", (e) => {
    if (e.key === "F9") { e.preventDefault(); runNow(); }
    else if (e.key === "F12") { e.preventDefault(); toggleView(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); save(false); }
    else if ((e.ctrlKey || e.metaKey) && !isTyping(e.target) && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? state.redo() : state.undo(); }
    else if ((e.ctrlKey || e.metaKey) && !isTyping(e.target) && e.key.toLowerCase() === "y") { e.preventDefault(); state.redo(); }
  });

  /* ───────── boot ───────── */
  if (isLearner) { try { for (const s of await listMySubmissions(profile)) if (s.publicTotal > 0 && s.publicPassed === s.publicTotal) solved.add(s.taskId); } catch (e) { console.warn(e); } }
  designer.render(); structure.render(); inspector.render(); editor.render(); setTab("design");
  const taskId = params.get("task");
  if (params.has("sandbox")) { $("mode-select").value = "__sandbox__"; renderBanner(); renderPills(); log({ kind: "info", text: "[IDE] Free Sandbox ready." }); return; }
  const found = taskId ? await findTask(taskId, params.get("module") ?? undefined) : null;
  if (found) return openTask(found.pack, found.task);
  const first = modules[0], pack = await loadTaskPack(first.file);
  await openTask(pack, [...pack.tasks].sort((a, b) => a.order - b.order).find((t) => !solved.has(t.id)) ?? pack.tasks[0]);
}

main().catch((e) => {
  console.error(e);
  if (e?.message && !/sign in|not allowed|unavailable|required/i.test(e.message)) document.getElementById("messages-log")?.append(el("p", { className: "error", textContent: e.message }));
});
