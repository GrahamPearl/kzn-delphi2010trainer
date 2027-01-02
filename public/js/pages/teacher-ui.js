/**
 * @file teacher-ui.js
 * Teacher dashboard: class CRUD, roster, CSV bulk provisioning (secondary-app), hidden-test batch grading
 * and CSV exports. Hidden tests are fetched from `taskSecretTests/{taskId}` and run client-side with
 * test-runner.js against each learner's stored snapshot.
 *
 * Data model (design v2.1): `submissions` = progress metadata only; the learner's CODE arrives as a 7-day `taskReviews`
 * package when a task is completed; hidden-test results are recorded by the teacher in `marks` (no code, 6-month retention).
 */
import { h as el } from "../dom.js";
import { requireRole, logout, provisionStudents, normalizeUsername, isValidUsername, generateTempPassword } from "../auth-service.js";
import {
  listTeacherClasses, createClass, listClassStudents, listClassSubmissions, listClassQuizAttempts, listClassReviews, listClassMarks, saveMark,
  getSecretTests, loadAllPacks, parseCsv, toCsv, downloadText, renameClass, setClassArchived, updateLearner, setLearnerActive
} from "../db-service.js";
import { listResetRequests, approveRequest, dismissRequest, createTeacherRequest } from "../reset-service.js";
import { runHiddenTests, runPublicTests, snapshotFromSubmission } from "../ide/test-runner.js";

const $ = (id) => document.getElementById(id);

/** @type {import("../auth-service.js").UserProfile} */ let me;
/** @type {any[]} */ let classes = [], students = [], submissions = [], reviews = [], marks = [], packs = [], resetRequests = [];
/** @type {Map<string, import("../ide/test-runner.js").SuiteResult>} key `${taskId}|${studentUid}` */
const hiddenCache = new Map();
/** @type {{displayName:string, username:string, password?:string}[]} */ let pendingRows = [];

/** Shows a status line. @param {string} id @param {string} [text] @param {""|"error"|"success"} [kind] */
function say(id, text, kind = "") { const n = $(id); n.textContent = text ?? ""; n.className = `msg ${kind}`; n.hidden = !text; }

const currentClass = () => classes.find((c) => c.id === $("class-select").value);
const allTasks = () => packs.flatMap((p) => p.tasks.map((t) => ({ pack: p, task: t })));
const selectedTask = () => allTasks().find((x) => x.task.id === $("task-select").value);

async function main() {
  me = await requireRole(["teacher"]);
  $("who").textContent = `${me.displayName} (teacher)`;
  $("btn-logout").addEventListener("click", async () => { await logout(); location.href = "index.html"; });

  packs = await loadAllPacks();
  $("task-select").replaceChildren(...allTasks().map(({ pack, task }) => el("option", { value: task.id, textContent: `${pack.title} – ${task.title}` })));

  $("btn-create-class").addEventListener("click", onCreateClass);
  $("class-select").addEventListener("change", refreshClass);
  $("csv-file").addEventListener("change", async (e) => { const f = e.target.files?.[0]; if (f) $("csv-input").value = await f.text(); });
  $("btn-preview-csv").addEventListener("click", previewCsv);
  $("btn-provision").addEventListener("click", provision);
  $("btn-run-hidden").addEventListener("click", runHidden);
  $("btn-export-task").addEventListener("click", exportTaskCsv);
  $("btn-export-marksheet").addEventListener("click", exportMarksheet);
  $("btn-banner-export").addEventListener("click", exportMarksheet);
  $("task-select").addEventListener("change", renderGrades);
  $("btn-close-code").addEventListener("click", () => $("code-dialog").close());
  wireManagement();
  await loadClasses();
}

/* ───────────── classes ───────────── */
async function loadClasses(selectId) {
  classes = await listTeacherClasses(me.uid);
  fillClassSelect(selectId);
  if (!classes.length) say("class-msg", "Create your first class to begin.");
  await refreshClass();
}

/** Lists active classes (and archived ones when the box is ticked). */
function fillClassSelect(selectId) {
  const keep = selectId ?? $("class-select").value, showAll = $("chk-archived").checked;
  const list = classes.filter((c) => showAll || !c.archived);
  $("class-select").replaceChildren(...list.map((c) => el("option", { value: c.id, textContent: `${c.name} (Gr ${c.grade})${c.archived ? " – archived" : ""}` })));
  if (keep && list.some((c) => c.id === keep)) $("class-select").value = keep;
  const cur = currentClass();
  $("btn-archive-class").textContent = cur?.archived ? "Restore class" : "Archive class";
  $("btn-rename-class").disabled = $("btn-archive-class").disabled = !cur;
}

async function onCreateClass() {
  const name = $("new-class-name").value.trim();
  if (!name) return say("class-msg", "Enter a class name.", "error");
  try {
    const id = await createClass(me, { name, grade: Number($("new-class-grade").value) });
    $("new-class-name").value = ""; say("class-msg", `Class "${name}" created.`, "success");
    await loadClasses(id);
  } catch (e) { say("class-msg", e.message, "error"); }
}

async function refreshClass() {
  const c = currentClass();
  students = []; submissions = []; reviews = []; marks = []; hiddenCache.clear();
  try { resetRequests = await listResetRequests(me); } catch (e) { resetRequests = []; console.warn(e); }
  if (c) {
    try {
      [students, submissions, reviews, marks] = await Promise.all([listClassStudents(me, c.id), listClassSubmissions(me.uid, c.id), listClassReviews(me.uid, c.id), listClassMarks(me.uid, c.id)]);
    } catch (e) { say("class-msg", e.message, "error"); }
  }
  fillClassSelect(); renderRoster(); renderResetRequests(); renderGrades(); renderExpiryBanner();
}

function renderRoster() {
  const show = $("chk-inactive").checked;
  const reqUsers = new Set(resetRequests.map((r) => r.username));
  $("roster-body").replaceChildren(...students.filter((s) => show || !s.disabled).map((s) => el("tr", { dataset: { state: s.disabled ? "fail" : "" } },
    el("td", { textContent: s.displayName }), el("td", { textContent: s.username }),
    el("td", {}, el("span", { className: `badge ${s.disabled ? "bad" : "ok"}`, textContent: s.disabled ? "deactivated" : s.mustChangePassword ? "awaiting first login" : "active" })),
    el("td", {}, el("div", { className: "row" },
      el("button", { type: "button", textContent: "Edit", onclick: () => openLearnerDialog(s) }),
      el("button", { type: "button", textContent: s.disabled ? "Reactivate" : "Deactivate", className: s.disabled ? "" : "danger", onclick: () => toggleLearner(s) }),
      s.disabled ? "" : el("button", { type: "button", textContent: reqUsers.has(s.username) ? "Reset requested" : "Request password reset", disabled: reqUsers.has(s.username), onclick: () => requestReset(s) }))))));
}

/* ───────────── class & learner management (no server code needed) ───────────── */
function wireManagement() {
  $("chk-archived").addEventListener("change", async () => { fillClassSelect(); await refreshClass(); });
  $("chk-inactive").addEventListener("change", renderRoster);
  $("btn-rename-class").addEventListener("click", () => { $("rename-input").value = currentClass()?.name ?? ""; $("rename-form").hidden = false; $("rename-input").focus(); });
  $("btn-rename-cancel").addEventListener("click", () => { $("rename-form").hidden = true; });
  $("rename-form").addEventListener("submit", async (e) => {
    e.preventDefault(); const c = currentClass(); if (!c) return;
    try { await renameClass(c.id, $("rename-input").value); $("rename-form").hidden = true; say("class-msg", "Class renamed.", "success"); await loadClasses(c.id); }
    catch (err) { say("class-msg", err.message, "error"); }
  });
  $("btn-archive-class").addEventListener("click", async () => {
    const c = currentClass(); if (!c) return;
    if (!c.archived && !confirm(`Archive "${c.name}"? It disappears from your list (tick "Show archived classes" to see it again). Learner records are kept.`)) return;
    try { await setClassArchived(c.id, !c.archived); say("class-msg", c.archived ? "Class restored." : "Class archived.", "success"); await loadClasses(c.archived ? c.id : undefined); }
    catch (err) { say("class-msg", err.message, "error"); }
  });
  $("btn-learner-cancel").addEventListener("click", () => $("learner-dialog").close());
  $("learner-form").addEventListener("submit", async (e) => {
    e.preventDefault(); const l = editing; if (!l) return;
    $("learner-error").hidden = true;
    try { await updateLearner(l, { displayName: $("learner-name").value, classId: $("learner-class").value }); $("learner-dialog").close(); say("roster-msg", "Learner updated.", "success"); await loadClasses(currentClass()?.id); }
    catch (err) { $("learner-error").textContent = err.message; $("learner-error").hidden = false; }
  });
}
/** @type {any} learner currently open in the edit dialog */ let editing = null;
function openLearnerDialog(l) {
  editing = l;
  $("learner-name").value = l.displayName; $("learner-username").textContent = l.username;
  $("learner-class").replaceChildren(...classes.filter((c) => !c.archived || c.id === l.classId).map((c) => el("option", { value: c.id, textContent: c.name })));
  $("learner-class").value = l.classId; $("learner-error").hidden = true; $("learner-dialog").showModal();
}
async function toggleLearner(l) {
  if (!l.disabled && !confirm(`Deactivate ${l.displayName}? They are signed out of the platform and cannot sign in until you reactivate them. Nothing is deleted.`)) return;
  try { await setLearnerActive(l, !!l.disabled); say("roster-msg", l.disabled ? `${l.displayName} reactivated.` : `${l.displayName} deactivated.`, "success"); await refreshClass(); }
  catch (err) { say("roster-msg", err.message, "error"); }
}
async function requestReset(l) {
  try { await createTeacherRequest(me, l); say("roster-msg", `A password-reset request for ${l.displayName} was filed. Approve it below once you are sure.`, "success"); await refreshClass(); }
  catch (err) { say("roster-msg", String(err.code).includes("permission-denied") ? "A request for this learner is already open." : err.message, "error"); }
}

/** Reset requests from this teacher's learners (all classes). */
function renderResetRequests() {
  const rows = resetRequests.map((r) => {
    const learner = students.find((s) => s.username === r.username), cls = classes.find((c) => c.id === r.classId);
    const mismatch = learner && learner.displayName.trim().toLowerCase() !== String(r.fullName).trim().toLowerCase();
    return el("tr", {},
      el("td", {}, r.fullName, mismatch ? el("div", { className: "muted", textContent: `(roster name: ${learner.displayName})` }) : ""),
      el("td", { textContent: r.username }), el("td", { textContent: cls?.name ?? "" }),
      el("td", { textContent: fmtDay(r.createdAt) }), el("td", { textContent: r.note || (r.via === "teacher" ? "filed by you" : "") }),
      el("td", {}, el("span", { className: `badge ${r.status === "approved" ? "ok" : ""}`, textContent: r.status === "approved" ? "approved – waiting for the administrator" : "needs your check" })),
      el("td", {}, el("div", { className: "row" },
        r.status === "pending" ? el("button", { type: "button", className: "primary", textContent: "Approve", onclick: () => decide(r, true) }) : "",
        el("button", { type: "button", textContent: r.status === "pending" ? "Decline" : "Cancel", onclick: () => decide(r, false) }))));
  });
  $("reset-body").replaceChildren(...(rows.length ? rows : [el("tr", {}, el("td", { colSpan: 7, className: "muted", textContent: "No open requests." }))]));
}
async function decide(r, approve) {
  try { if (approve) await approveRequest(r.username); else await dismissRequest(r.username); say("reset-msg", approve ? `Approved. Ask your administrator to run the reset script for ${r.username}.` : "Request removed.", "success"); await refreshClass(); }
  catch (err) { say("reset-msg", err.message, "error"); }
}

/* ───────────── provisioning ───────────── */
/** Lower-case ASCII slug. @param {string} s */
const slug = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Turns pasted CSV into learner rows, generating `<school>.<initial><surname>` when username is blank.
 * @param {string} text @returns {{displayName:string, username:string, password?:string, problem?:string}[]}
 */
function rowsFromCsv(text) {
  const rows = parseCsv(text);
  if (rows.length && /^(full\s*)?name$/i.test(rows[0][0])) rows.shift(); // header line
  const seen = new Set(students.map((s) => s.username));
  return rows.map(([displayName, username, password]) => {
    const parts = displayName.trim().split(/\s+/);
    let u = normalizeUsername(username || `${slug(me.schoolId ?? "school")}.${slug(parts[0] ?? "").slice(0, 1)}${slug(parts.slice(1).join("") || parts[0] || "")}`);
    const base = u; for (let n = 2; seen.has(u); n++) u = `${base}${n}`;
    seen.add(u);
    const problem = !displayName ? "name missing" : !isValidUsername(u) ? "invalid username" : password && password.length < 6 ? "password too short" : "";
    return { displayName, username: u, password: password || undefined, problem };
  });
}

function previewCsv() {
  if (!currentClass()) return say("class-msg", "Select or create a class first.", "error");
  const rows = rowsFromCsv($("csv-input").value);
  pendingRows = rows.filter((r) => !r.problem);
  const table = el("table", {}, el("thead", {}, el("tr", {}, ...["Name", "Username", "Check"].map((h) => el("th", { textContent: h })))),
    el("tbody", {}, ...rows.map((r) => el("tr", {}, el("td", { textContent: r.displayName }), el("td", { textContent: r.username }),
      el("td", {}, el("span", { className: `badge ${r.problem ? "bad" : "ok"}`, textContent: r.problem || "ok" }))))));
  $("provision-out").replaceChildren(el("div", { className: "table-wrap" }, table));
  $("btn-provision").disabled = pendingRows.length === 0;
  $("btn-provision").textContent = `Create ${pendingRows.length} account(s)`;
}

async function provision() {
  const c = currentClass(); if (!c || !pendingRows.length) return;
  $("btn-provision").disabled = true;
  const rows = pendingRows.map((r) => ({ ...r, password: r.password ?? generateTempPassword() }));
  const progress = el("p", { className: "msg", textContent: "Creating accounts…" });
  $("provision-out").replaceChildren(progress);
  const results = await provisionStudents(rows, { classId: c.id }, (done, total) => { progress.textContent = `Creating accounts… ${done}/${total}`; });
  const okCount = results.filter((r) => r.ok).length;
  const table = el("table", {}, el("thead", {}, el("tr", {}, ...["Name", "Username", "Temporary password", "Result"].map((h) => el("th", { textContent: h })))),
    el("tbody", {}, ...results.map((r) => el("tr", { dataset: { state: r.ok ? "pass" : "fail" } },
      el("td", { textContent: r.displayName }), el("td", { textContent: r.username }),
      el("td", { textContent: r.ok ? r.password : "–" }), el("td", { textContent: r.ok ? "created" : r.error })))));
  const dl = el("button", { type: "button", textContent: "Download credentials CSV", onclick: () => downloadText(`${slug(c.name)}-credentials.csv`,
    toCsv(["Name", "Username", "Temporary password"], results.filter((r) => r.ok).map((r) => [r.displayName, r.username, r.password]))) });
  const print = el("button", { type: "button", textContent: "Print", onclick: () => window.print() });
  $("provision-out").replaceChildren(
    el("p", { className: okCount === results.length ? "msg success" : "msg error", textContent: `${okCount} of ${results.length} accounts created. Temporary passwords are shown ONCE and are never stored – hand them out now. Learners must choose a new password at first sign-in.` }),
    el("div", { className: "table-wrap" }, table), el("div", { className: "row no-print" }, dl, print));
  pendingRows = []; $("btn-provision").textContent = "Create accounts";
  await refreshClass();
}

/* ───────────── grading ───────────── */
const subFor = (uid, taskId) => submissions.find((s) => s.studentUid === uid && s.taskId === taskId);
const reviewFor = (uid, taskId) => reviews.find((r) => r.studentUid === uid && r.taskId === taskId);
const markFor = (uid, taskId) => marks.find((m) => m.studentUid === uid && m.taskId === taskId);
const fmtPct = (v) => (v == null ? "–" : `${v}%`);
const toDate = (t) => (t?.toDate ? t.toDate() : t ? new Date(t) : null);
const fmtDay = (t) => toDate(t)?.toLocaleDateString("en-ZA", { day: "numeric", month: "short", year: "numeric" }) ?? "–";

function renderGrades() {
  const sel = selectedTask(); if (!sel) return;
  const rows = students.map((st) => {
    const sub = subFor(st.uid, sel.task.id), rv = reviewFor(st.uid, sel.task.id), mk = markFor(st.uid, sel.task.id);
    const h = hiddenCache.get(`${sel.task.id}|${st.uid}`), hiddenPct = h?.scorePct ?? mk?.hiddenScorePct;
    return el("tr", { dataset: { state: hiddenPct == null ? "" : hiddenPct === 100 ? "pass" : "fail" } },
      el("td", { textContent: st.displayName }),
      el("td", { textContent: sub ? (sub.completed ? "completed" : sub.status) : "not started" }),
      el("td", { className: "num", textContent: sub?.attemptCount ?? 0 }),
      el("td", { className: "num", textContent: fmtPct(sub?.scorePct) }),
      el("td", { className: "num", textContent: fmtPct(sub?.finalScorePct) }),
      el("td", { className: "num", textContent: fmtPct(hiddenPct) }),
      el("td", { textContent: [...new Set([...(sub?.errorCodes ?? []), ...(h?.diagnosticCodes ?? [])])].join(", ") }),
      el("td", { textContent: rv ? `until ${fmtDay(rv.expireAt)}` : sub?.completed ? "expired" : "–" }),
      el("td", {}, rv ? el("button", { type: "button", textContent: "View code", onclick: () => showCode(st, rv, sel) }) : ""));
  });
  $("grade-body").replaceChildren(...rows);
}

/** Runs hidden tests on every available review package and RECORDS the results in `marks` (no code). */
async function runHidden() {
  const sel = selectedTask(); if (!sel) return;
  say("grade-msg", "Fetching hidden tests…");
  let secret;
  try { secret = await getSecretTests(sel.task.id); } catch (e) { return say("grade-msg", e.message, "error"); }
  if (!secret?.hiddenTests?.length) return say("grade-msg", "No hidden tests have been uploaded for this task yet (run scripts/seed-secret-tests.mjs).", "error");
  let n = 0, failed = 0;
  for (const rv of reviews.filter((r) => r.taskId === sel.task.id)) {
    const suite = runHiddenTests(secret, snapshotFromSubmission(rv, sel.task.starterPreset));
    hiddenCache.set(`${sel.task.id}|${rv.studentUid}`, suite); n++;
    try {
      await saveMark(me, { studentUid: rv.studentUid, classId: rv.classId, taskId: sel.task.id, moduleId: sel.pack.moduleId,
        hiddenScorePct: suite.scorePct, hiddenPassed: suite.passed, hiddenTotal: suite.total, dccCodes: suite.dccCodes });
    } catch (e) { failed++; console.warn(e); }
  }
  marks = await listClassMarks(me.uid, currentClass().id);
  const missing = submissions.filter((s) => s.taskId === sel.task.id && s.completed && !reviewFor(s.studentUid, sel.task.id) && !markFor(s.studentUid, sel.task.id)).length;
  say("grade-msg", `Ran ${secret.hiddenTests.length} hidden test(s) on ${n} learner(s) and recorded ${n - failed} mark(s).${failed ? ` ${failed} could not be saved.` : ""}${missing ? ` ${missing} completed learner(s) have no code left (review packages are kept 7 days) and were not graded.` : ""}`, failed ? "error" : "success");
  renderGrades();
}

/** Opens the read-only code viewer with the learner's diff (starter → final) and metrics. */
function showCode(student, rv, sel) {
  $("code-title").textContent = `${student.displayName} – ${sel.task.title}`;
  const m = rv.metrics ?? {};
  $("code-meta").replaceChildren(el("p", { className: "muted", textContent: `Completed ${fmtDay(rv.completedAt)} · kept until ${fmtDay(rv.expireAt)} · ${Math.round((m.timeOnTaskSec ?? 0) / 60)} min · ${m.checks ?? 0} checks, ${m.runs ?? 0} runs, ${m.compiles ?? 0} compiles · hash ${String(rv.finalHash).slice(0, 12)}…` }),
    ...(m.errorCodes && Object.keys(m.errorCodes).length ? [el("p", { className: "muted", textContent: `Errors met: ${Object.entries(m.errorCodes).map(([k, v]) => `${k}×${v}`).join(", ")}` })] : []));
  $("code-view").textContent = rv.codeSnapshot ?? "";
  const diff = el("pre", { className: "code diff" });
  for (const line of String(rv.diffPas || "(no changes to Unit1.pas)").split("\n")) diff.append(el("span", { className: line.startsWith("+") && !line.startsWith("+++") ? "diff-add" : line.startsWith("-") && !line.startsWith("---") ? "diff-del" : line.startsWith("@@") ? "diff-hunk" : "", textContent: `${line}\n` }));
  const pub = runPublicTests(sel.task, snapshotFromSubmission(rv, sel.task.starterPreset));
  const hid = hiddenCache.get(`${sel.task.id}|${student.uid}`), mk = markFor(student.uid, sel.task.id);
  const list = (title, suite) => el("div", {}, el("h3", { textContent: `${title}: ${suite.passed}/${suite.total}` }),
    el("ul", { className: "test-list" }, ...suite.results.map((r) => el("li", { dataset: { state: r.passed ? "pass" : "fail" }, textContent: `${r.passed ? "PASS" : "FAIL"} – ${r.name}${r.error ? ` ${r.error.dcc ?? `[${r.error.code}]`} ${r.error.message}` : ""}` }))));
  $("code-tests").replaceChildren(el("h3", { textContent: "Changes made (starter → final)" }), diff, list("Public tests (re-run now)", pub),
    ...(hid ? [list("Hidden tests", hid)] : mk?.hiddenScorePct != null ? [el("p", { textContent: `Hidden tests (recorded ${fmtDay(mk.recordedAt)}): ${mk.hiddenPassed}/${mk.hiddenTotal} = ${mk.hiddenScorePct}%` })] : []));
  $("code-dialog").showModal();
}

/** Banner when this class's marks/statistics are within 30 days of automatic deletion (design §6.7). */
function renderExpiryBanner() {
  const b = $("expiry-banner"); if (!b) return;
  const soonest = [...marks, ...submissions].map((d) => toDate(d.expireAt)).filter(Boolean).sort((x, y) => x - y)[0];
  const days = soonest ? Math.ceil((soonest - Date.now()) / 86400000) : null;
  const c = currentClass();
  b.hidden = !(c && days != null && days <= 30);
  if (!b.hidden) b.firstElementChild.textContent = days <= 0 ? `Marks for ${c.name} are being deleted now.` : `Marks for ${c.name} start expiring in ${days} day${days === 1 ? "" : "s"} (${fmtDay(soonest)}). Export the marksheet to keep a copy.`;
}

function exportTaskCsv() {
  const sel = selectedTask(), c = currentClass(); if (!sel || !c) return;
  const rows = students.map((st) => {
    const sub = subFor(st.uid, sel.task.id), mk = markFor(st.uid, sel.task.id), h = hiddenCache.get(`${sel.task.id}|${st.uid}`);
    return [st.username, st.displayName, sub ? (sub.completed ? "completed" : sub.status) : "not started", sub?.attemptCount ?? 0, sub?.scorePct ?? "", sub?.finalScorePct ?? "", h?.scorePct ?? mk?.hiddenScorePct ?? "", sub?.codeHash ?? "", toDate(sub?.submittedAt)?.toISOString() ?? "", toDate(mk?.expireAt ?? sub?.expireAt)?.toISOString().slice(0, 10) ?? ""];
  });
  downloadText(`${slug(c.name)}-${sel.task.id}.csv`, toCsv(["username", "name", "status", "attempts", "public_pct", "submitted_pct", "hidden_pct", "sha256", "submitted_at", "record_expires"], rows));
}

/** Per-class marksheet (spec §6.5): completion %, quiz average, per-task scores, moderation hashes, expiry dates. */
async function exportMarksheet() {
  const c = currentClass(); if (!c) return;
  let quizzes = []; try { quizzes = await listClassQuizAttempts(me.uid, c.id); } catch (e) { console.warn(e); }
  const tasks = allTasks().map((x) => x.task);
  const header = ["username", "name", "completion_pct", "avg_submitted_pct", "quiz_avg_pct",
    ...tasks.flatMap((t) => [`${t.id} submitted_pct`, `${t.id} hidden_pct`]), "submission_hashes", "records_expire"];
  const rows = students.map((st) => {
    const subs = submissions.filter((s) => s.studentUid === st.uid && (s.status === "submitted" || s.completed));
    const done = new Set(subs.map((s) => s.taskId)).size;
    const finals = subs.filter((s) => s.finalScorePct != null).map((s) => s.finalScorePct);
    const qs = quizzes.filter((q) => q.studentUid === st.uid && typeof q.scorePct === "number");
    const expiries = [...submissions.filter((s) => s.studentUid === st.uid), ...marks.filter((m) => m.studentUid === st.uid)].map((d) => toDate(d.expireAt)).filter(Boolean).sort((x, y) => x - y);
    return [st.username, st.displayName, tasks.length ? Math.round((done / tasks.length) * 100) : 0,
      finals.length ? Math.round(finals.reduce((a, b) => a + b, 0) / finals.length) : "",
      qs.length ? Math.round(qs.reduce((a, q) => a + q.scorePct, 0) / qs.length) : "",
      ...tasks.flatMap((t) => [subFor(st.uid, t.id)?.finalScorePct ?? "", markFor(st.uid, t.id)?.hiddenScorePct ?? hiddenCache.get(`${t.id}|${st.uid}`)?.scorePct ?? ""]),
      subs.map((s) => `${s.taskId}:${String(s.codeHash).slice(0, 12)}@${toDate(s.submittedAt)?.toISOString() ?? ""}`).join(";"), expiries[0]?.toISOString().slice(0, 10) ?? ""];
  });
  downloadText(`${slug(c.name)}-marksheet.csv`, toCsv(header, rows));
}

main().catch((e) => { console.error(e); if (e?.message && !/sign in|not allowed|unavailable|required/i.test(e.message)) say("class-msg", e.message, "error"); });
