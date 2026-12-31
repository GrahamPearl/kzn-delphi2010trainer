/**
 * @file admin-ui.js
 * District rollup + admin management. Roles:
 *  - `district`: read-only analytics for its own districtId (rules enforce the scope).
 *  - `admin`: analytics for everything, plus school CRUD, teacher provisioning, enable/disable, audit log.
 * Submissions follow schema §4 / db-service `SubmissionDoc`; module/task names come from the task manifest.
 */
import { h as el } from "../dom.js";
import { requireRole, logout, provisionStaff, setAccountDisabled, normalizeUsername, isValidUsername } from "../auth-service.js";
import { listScoped, saveSchool, listAudit, loadAllPacks, toCsv, downloadText, getRetention, saveRetention } from "../db-service.js";
import { logAudit } from "../auth-service.js";
import { listResetRequests, approveRequest, dismissRequest } from "../reset-service.js";

const $ = (id) => document.getElementById(id);
const ALL = "__all__";

/** @type {import("../auth-service.js").UserProfile} */ let me;
let schools = [], users = [], classes = [], submissions = [], packs = [];

/** Mean of numbers, or null. @param {number[]} xs @returns {number|null} */
const mean = (xs) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);

/** Score cell with a mini bar. @param {number|null} v */
function scoreCell(v) {
  return el("td", {}, v == null ? "–" : el("div", { className: "row" }, el("span", { textContent: `${v}%` }),
    el("div", { className: "bar", role: "img", ariaLabel: `${v} percent` }, Object.assign(el("i"), {}))));
}
/** Sets the bar width after creation (no inline style attributes in HTML). */
function barCell(v) {
  const td = scoreCell(v); const i = td.querySelector("i"); if (i) i.style.width = `${Math.max(0, Math.min(100, v))}%`; return td;
}

async function main() {
  me = await requireRole(["admin", "district"]);
  const isAdmin = me.role === "admin";
  $("who").textContent = `${me.displayName} (${me.role})`;
  $("page-title").textContent = isAdmin ? "Admin overview" : `District overview – ${me.districtId}`;
  $("btn-logout").addEventListener("click", async () => { await logout(); location.href = "index.html"; });
  document.querySelectorAll('[data-role="admin"]').forEach((n) => { n.hidden = !isAdmin; });

  await loadData();
  for (const id of ["f-school", "f-teacher", "f-module"]) $(id).addEventListener("change", render);
  $("btn-export").addEventListener("click", exportCsv);
  if (isAdmin) wireAdminForms();
}

async function loadData() {
  try {
    [schools, users, classes, submissions, packs] = await Promise.all([
      listScoped(me, "schools"), listScoped(me, "users"), listScoped(me, "classes"), listScoped(me, "submissions"), loadAllPacks()
    ]);
  } catch (e) { const n = $("load-error"); n.textContent = `Could not load data: ${e.message}`; n.hidden = false; }
  fillSelect("f-school", [[ALL, "All schools"], ...schools.map((s) => [s.id, s.name])]);
  fillSelect("f-teacher", [[ALL, "All teachers"], ...users.filter((u) => u.role === "teacher").map((u) => [u.uid, `${u.displayName} (${u.username})`])]);
  fillSelect("f-module", [[ALL, "All modules"], ...packs.map((p) => [p.moduleId, p.title])]);
  if (me.role === "admin") fillSelect("t-school", schools.map((s) => [s.id, s.name]));
  render();
  if (me.role === "admin") { renderTeachers(); renderAudit(); }
}

/** @param {string} id @param {[string,string][]} opts */
function fillSelect(id, opts) { const keep = $(id).value; $(id).replaceChildren(...opts.map(([v, t]) => el("option", { value: v, textContent: t }))); if (keep) $(id).value = keep; }

/** Submissions after applying the three filters. */
function filteredSubs() {
  const sc = $("f-school").value, te = $("f-teacher").value, mo = $("f-module").value;
  return submissions.filter((s) => (sc === ALL || s.schoolId === sc) && (te === ALL || s.teacherUid === te) && (mo === ALL || s.moduleId === mo));
}
const submitted = (subs) => subs.filter((s) => s.status === "submitted" && typeof s.finalScorePct === "number");

function render() {
  const subs = filteredSubs(), scope = (s) => $("f-school").value === ALL || s.id === $("f-school").value;
  const students = users.filter((u) => u.role === "student" && ($("f-school").value === ALL || u.schoolId === $("f-school").value));
  const teachers = users.filter((u) => u.role === "teacher" && ($("f-school").value === ALL || u.schoolId === $("f-school").value));

  const kpi = (label, value) => el("div", { className: "kpi" }, el("b", { textContent: value }), label);
  $("kpis").replaceChildren(kpi("Schools", schools.filter(scope).length), kpi("Teachers", teachers.length), kpi("Learners", students.length),
    kpi("Submissions", subs.length), kpi("Avg submitted score", mean(submitted(subs).map((s) => s.finalScorePct)) == null ? "–" : `${mean(submitted(subs).map((s) => s.finalScorePct))}%`));

  $("school-body").replaceChildren(...schools.filter(scope).map((sc) => {
    const ss = subs.filter((s) => s.schoolId === sc.id);
    return el("tr", {}, el("td", { textContent: sc.name }),
      el("td", { className: "num", textContent: users.filter((u) => u.role === "teacher" && u.schoolId === sc.id).length }),
      el("td", { className: "num", textContent: classes.filter((c) => c.schoolId === sc.id).length }),
      el("td", { className: "num", textContent: users.filter((u) => u.role === "student" && u.schoolId === sc.id).length }),
      el("td", { className: "num", textContent: new Set(ss.map((s) => s.studentUid)).size }),
      el("td", { className: "num", textContent: ss.length }),
      barCell(mean(submitted(ss).map((s) => s.finalScorePct))));
  }));

  const tasks = packs.flatMap((p) => p.tasks.map((t) => ({ p, t })));
  $("task-body").replaceChildren(...tasks.filter(({ p }) => $("f-module").value === ALL || p.moduleId === $("f-module").value).map(({ p, t }) => {
    const ts = subs.filter((s) => s.taskId === t.id);
    return el("tr", {}, el("td", { textContent: `${p.title} – ${t.title}` }), el("td", { className: "num", textContent: ts.length }), barCell(mean(submitted(ts).map((s) => s.finalScorePct))));
  }));

  const counts = new Map();
  for (const s of subs) for (const c of new Set(s.errorCodes ?? [])) counts.set(c, (counts.get(c) ?? 0) + 1);
  const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 10);
  $("error-body").replaceChildren(...(top.length ? top.map(([c, n]) => el("tr", {}, el("td", { textContent: c }), el("td", { className: "num", textContent: n })))
    : [el("tr", {}, el("td", { colSpan: 2, className: "muted", textContent: "No error codes recorded yet." }))]));
}

function exportCsv() {
  const uname = new Map(users.map((u) => [u.uid, u])), cname = new Map(classes.map((c) => [c.id, c.name])), sname = new Map(schools.map((s) => [s.id, s.name]));
  const rows = filteredSubs().map((s) => [sname.get(s.schoolId) ?? s.schoolId, uname.get(s.teacherUid)?.username ?? s.teacherUid, cname.get(s.classId) ?? s.classId,
    uname.get(s.studentUid)?.username ?? s.studentUid, s.moduleId, s.taskId, s.status, s.attemptCount ?? 0, s.scorePct ?? "", s.finalScorePct ?? "", s.codeHash ?? "", s.submittedAt?.toDate?.().toISOString() ?? ""]);
  downloadText(`inft-results-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(["school", "teacher", "class", "learner", "module", "task", "status", "attempts", "public_pct", "submitted_pct", "sha256", "submitted_at"], rows));
}

/* ───────────── admin-only ───────────── */
async function wireRetention() {
  const input = $("ret-marks"), msg = $("retention-msg");
  input.value = (await getRetention()).marksDays;
  $("retention-form").addEventListener("submit", async (e) => {
    e.preventDefault(); msg.hidden = false; msg.className = "msg";
    try { await saveRetention(input.value); await logAudit("retention-changed", { marksDays: Number(input.value) }); msg.textContent = "Saved. New records will be kept for that many days."; msg.className = "msg success"; }
    catch (err) { msg.textContent = err.message; msg.className = "msg error"; }
  });
}

/** Reset requests: staff requests need the admin's approval; learner requests are approved by their teacher. */
async function renderResets() {
  const body = $("resets-body"), msg = $("resets-msg");
  let rows = [];
  try { rows = await listResetRequests(me); } catch (e) { console.warn(e); }
  const fmt = (t) => (t?.toDate ? t.toDate() : t ? new Date(t) : null)?.toLocaleDateString("en-ZA") ?? "";
  const decide = async (r, ok) => { try { if (ok) await approveRequest(r.username); else await dismissRequest(r.username); await logAudit(ok ? "reset-approved" : "reset-dismissed", { username: r.username }); renderResets(); } catch (e) { msg.hidden = false; msg.className = "msg error"; msg.textContent = e.message; } };
  body.replaceChildren(...(rows.length ? rows.map((r) => el("tr", {},
    el("td", { textContent: r.fullName }), el("td", { textContent: r.username }), el("td", { textContent: r.role === "teacher" ? "staff" : "learner" }),
    el("td", { textContent: fmt(r.createdAt) }), el("td", { textContent: r.note ?? "" }),
    el("td", {}, el("span", { className: `badge ${r.status === "approved" ? "ok" : ""}`, textContent: r.status === "approved" ? "approved – ready for the script" : r.role === "teacher" ? "needs your approval" : "waiting for the teacher" })),
    el("td", {}, el("div", { className: "row" },
      r.status === "pending" ? el("button", { type: "button", className: "primary", textContent: "Approve", onclick: () => decide(r, true) }) : "",
      el("button", { type: "button", textContent: "Remove", onclick: () => decide(r, false) }))))) : [el("tr", {}, el("td", { colSpan: 7, className: "muted", textContent: "No open requests." }))]));
}

function wireAdminForms() {
  renderResets();
  wireRetention();
  $("school-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await saveSchool({ id: $("s-id").value.trim(), name: $("s-name").value.trim(), districtId: $("s-district").value.trim() });
      note("School saved.", "success"); e.target.reset(); await loadData();
    } catch (err) { note(err.message, "error"); }
  });
  $("teacher-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const username = normalizeUsername($("t-user").value), school = schools.find((s) => s.id === $("t-school").value);
    if (!isValidUsername(username)) return note("Invalid username.", "error");
    if (!school) return note("Create a school first.", "error");
    const r = await provisionStaff({ displayName: $("t-name").value.trim(), username, schoolId: school.id, districtId: school.districtId, role: "teacher" });
    if (r.ok) {
      $("manage-out").replaceChildren(el("p", { className: "msg success" }, `Teacher created. Username `, el("b", { textContent: r.username }), ` · temporary password `, el("b", { textContent: r.password }),
        " – shown once, never stored. They must change it at first sign-in."));
      e.target.reset(); await loadData();
    } else note(r.error, "error");
  });
}
const note = (text, kind) => $("manage-out").replaceChildren(el("p", { className: `msg ${kind}`, textContent: text }));

function renderTeachers() {
  const sname = new Map(schools.map((s) => [s.id, s.name]));
  $("teacher-body").replaceChildren(...users.filter((u) => u.role === "teacher").map((u) => el("tr", {},
    el("td", { textContent: u.displayName }), el("td", { textContent: u.username }), el("td", { textContent: sname.get(u.schoolId) ?? u.schoolId ?? "" }),
    el("td", {}, el("span", { className: `badge ${u.disabled ? "bad" : "ok"}`, textContent: u.disabled ? "disabled" : "active" })),
    el("td", {}, el("button", { type: "button", textContent: u.disabled ? "Enable" : "Disable", onclick: async () => {
      try { await setAccountDisabled(u.uid, !u.disabled); await loadData(); } catch (err) { note(err.message, "error"); }
    } })))));
}

async function renderAudit() {
  try {
    const rows = await listAudit(25), who = new Map(users.map((u) => [u.uid, u.username]));
    $("audit-body").replaceChildren(...rows.map((r) => el("tr", {}, el("td", { textContent: r.at?.toDate?.().toLocaleString("en-ZA") ?? "" }), el("td", { textContent: r.action }),
      el("td", { textContent: who.get(r.actorUid) ?? r.actorUid }), el("td", { textContent: JSON.stringify(r.details ?? {}) }))));
  } catch (e) { console.warn(e); }
}

main().catch((e) => { console.error(e); if (e?.message && !/sign in|not allowed|unavailable|required/i.test(e.message)) { const n = $("load-error"); n.textContent = e.message; n.hidden = false; } });
