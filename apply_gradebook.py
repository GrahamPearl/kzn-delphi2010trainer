#!/usr/bin/env python3
"""Adds a sidebar and gradebook to the teacher dashboard.
Run from the repository root:  python apply_gradebook.py [--dry-run]
Safe to run again: new files are rewritten, existing edits are skipped."""
import pathlib, sys

NAV_JS = r'''/** @file dashboard.js — sidebar views and gradebook for teacher.html. Moves existing panels, so teacher-ui.js is unaffected. */
import { h as el } from "../dom.js";
import { db, F } from "../firebase-config.js";
import { requireRole } from "../auth-service.js";
import { loadAllPacks, listClassStudents, listClassSubmissions, listClassMarks, listClassReviews, getRetention, expiryDate, submissionId, toCsv, downloadText } from "../db-service.js";

const $ = (id) => document.getElementById(id);
const panel = (id) => document.querySelector(`[aria-labelledby="${id}"]`);
const main = $("teacher-root"), picker = $("class-select");
let me, packs = [], data = { students: [], subs: [], marks: [], reviews: [] }, cur = null, run = 0, byScore = false;

/* ── layout ── */
const search = el("input", { type: "text", placeholder: "Search learner", ariaLabel: "Search learner" });
const moduleSel = el("select", { ariaLabel: "Module" });
const table = el("table", { className: "gradebook" });
const status = el("p", { className: "msg", role: "status", hidden: true });
const book = el("section", { className: "panel" }, el("header", {}, "Gradebook"),
  el("div", { className: "body" }, el("div", { className: "row" }, moduleSel, search,
    el("button", { type: "button", textContent: "Sort by name / average", onclick: () => { byScore = !byScore; render(); } }),
    el("button", { type: "button", textContent: "Export CSV", onclick: exportCsv })), status, el("div", { className: "table-wrap" }, table)));

const VIEWS = { gradebook: ["Gradebook", [book]], classes: ["Classes & learners", [panel("h-classes"), panel("h-roster")]],
  tests: ["Hidden tests", [$("expiry-banner"), panel("h-grade")]], resets: ["Reset requests", [panel("h-reset")]] };
const nav = el("nav", { className: "side", ariaLabel: "Dashboard" }), content = el("div", { className: "content" });
const classBar = el("div", { className: "classbar" }, picker.closest(".field"));
content.append(classBar);
for (const [key, [label, parts]] of Object.entries(VIEWS)) {
  content.append(el("div", { className: "view", id: `view-${key}`, hidden: true }, ...parts.filter(Boolean)));
  nav.append(el("a", { href: `#${key}`, textContent: label }));
}
const modLink = document.querySelector('.app-bar a[href="moderation.html"]');
if (modLink) { modLink.className = ""; modLink.textContent = "Moderation"; nav.append(modLink); }
main.append(nav, content); main.classList.add("shell");

function show() {
  const key = VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : "gradebook";
  for (const k of Object.keys(VIEWS)) $(`view-${k}`).hidden = k !== key;
  for (const a of nav.querySelectorAll("a")) a.toggleAttribute("data-current", a.hash === `#${key}`);
  if (key === "gradebook") load();
}
const resetLink = nav.querySelector('a[href="#resets"]');
new MutationObserver(() => {
  const n = [...$("reset-body").querySelectorAll("button")].filter((b) => b.textContent === "Approve").length;
  resetLink.textContent = n ? `Reset requests (${n})` : "Reset requests";
}).observe($("reset-body"), { childList: true });

/* ── data ── */
function say(text, kind = "") { status.textContent = text; status.className = `msg ${kind}`; status.hidden = !text; }
async function load() {
  const classId = picker.value, mine = ++run;
  if (!me) return;
  if (!classId) { data = { students: [], subs: [], marks: [], reviews: [] }; return render(); }
  say("Loading…");
  try {
    const [students, subs, marks, reviews] = await Promise.all([listClassStudents(me, classId), listClassSubmissions(me.uid, classId), listClassMarks(me.uid, classId), listClassReviews(me.uid, classId)]);
    if (mine !== run) return;
    data = { students: students.filter((s) => !s.disabled), subs, marks, reviews }; say(""); render();
  } catch (e) { say(e.message, "error"); }
}
const tasks = () => packs.find((p) => p.moduleId === moduleSel.value)?.tasks ?? [];
const find = (list, uid, taskId) => data[list].find((x) => x.studentUid === uid && x.taskId === taskId);
/** Teacher's mark wins, then hidden tests, then the submitted score, then practice. */
function score(uid, taskId) {
  const m = find("marks", uid, taskId), s = find("subs", uid, taskId);
  return m?.teacherPct ?? m?.hiddenScorePct ?? s?.finalScorePct ?? s?.scorePct ?? null;
}
function average(uid) {
  const xs = tasks().map((t) => score(uid, t.id)).filter((x) => x != null);
  return xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null;
}
const shown = () => data.students.filter((s) => s.displayName.toLowerCase().includes(search.value.trim().toLowerCase()))
  .sort((a, b) => (byScore ? (average(a.uid) ?? -1) - (average(b.uid) ?? -1) : a.displayName.localeCompare(b.displayName)));

function render() {
  const list = shown(), cols = tasks();
  const head = el("tr", {}, el("th", { textContent: "Learner" }), ...cols.map((t) => el("th", { textContent: t.code ?? t.order, title: t.title })), el("th", { textContent: "Average" }));
  const rows = list.map((s) => el("tr", {}, el("td", { textContent: s.displayName }),
    ...cols.map((t) => {
      const v = score(s.uid, t.id);
      return el("td", {}, el("button", { type: "button", className: v == null ? "cell" : v >= 50 ? "cell pass" : "cell fail", textContent: v ?? "–",
        ariaLabel: `${s.displayName}, ${t.title}: ${v ?? "no score"}`, onclick: () => open(s, t) }));
    }), el("td", { className: "num", textContent: average(s.uid) ?? "–" })));
  table.replaceChildren(el("thead", {}, head), el("tbody", {}, ...(rows.length ? rows : [el("tr", {}, el("td", { colSpan: cols.length + 2, className: "muted", textContent: picker.value ? "No learners to show." : "Create a class first." }))])));
}
function exportCsv() {
  const cols = tasks();
  downloadText(`gradebook-${moduleSel.value}.csv`, toCsv(["username", "name", ...cols.map((t) => t.id), "average"],
    shown().map((s) => [s.username, s.displayName, ...cols.map((t) => score(s.uid, t.id) ?? ""), average(s.uid) ?? ""])));
}

/* ── side panel ── */
const title = el("header"), info = el("p", { className: "muted" }), code = el("pre", { className: "code" });
const pct = el("input", { type: "number", min: 0, max: 100, id: "gb-pct" }), note = el("textarea", { id: "gb-note", maxLength: 500 }), err = el("p", { className: "msg error", hidden: true });
const drawer = el("dialog", { className: "drawer" }, title, el("div", { className: "body" }, info,
  el("div", { className: "field" }, el("label", { htmlFor: "gb-pct", textContent: "Your mark (%) – leave blank to use the test score" }), pct),
  el("div", { className: "field" }, el("label", { htmlFor: "gb-note", textContent: "Note" }), note), err, code),
  el("footer", {}, el("button", { type: "button", textContent: "Close", onclick: () => drawer.close() }), el("button", { type: "button", className: "primary", textContent: "Save mark", onclick: save })));
document.body.append(drawer);

function open(student, task) {
  cur = { student, task };
  const s = find("subs", student.uid, task.id), m = find("marks", student.uid, task.id), r = find("reviews", student.uid, task.id);
  title.textContent = `${student.displayName} – ${task.title}`;
  info.textContent = `Practice: ${s?.scorePct ?? "–"} · Submitted: ${s?.finalScorePct ?? "–"} · Hidden tests: ${m?.hiddenScorePct ?? "–"} · Attempts: ${s?.attemptCount ?? 0}`;
  pct.value = m?.teacherPct ?? ""; note.value = m?.teacherNote ?? ""; err.hidden = true;
  code.textContent = r?.codeSnapshot ?? "No code kept for this task (code is deleted after 7 days).";
  drawer.showModal();
}
async function save() {
  const { student, task } = cur, value = pct.value === "" ? null : Number(pct.value);
  try {
    if (value != null && !(value >= 0 && value <= 100)) throw new Error("Enter a mark from 0 to 100.");
    const { marksDays } = await getRetention();
    await F.setDoc(F.doc(db, "marks", submissionId(picker.value, student.uid, task.id)), {
      studentUid: student.uid, classId: picker.value, teacherUid: me.uid, schoolId: me.schoolId, districtId: me.districtId,
      taskId: task.id, moduleId: moduleSel.value, teacherPct: value, teacherNote: note.value.trim(), expireAt: expiryDate(marksDays)
    }, { merge: true });
    drawer.close(); await load();
  } catch (e) { err.textContent = e.message; err.hidden = false; }
}

window.addEventListener("hashchange", show);
search.addEventListener("input", render);
moduleSel.addEventListener("change", render);
picker.addEventListener("change", () => { if (!$("view-gradebook").hidden) load(); });
new MutationObserver(() => { if (!$("view-gradebook").hidden) load(); }).observe(picker, { childList: true });
show();
requireRole(["teacher"]).then(async (p) => {
  me = p; packs = await loadAllPacks();
  moduleSel.replaceChildren(...packs.map((x) => el("option", { value: x.moduleId, textContent: x.title })));
  show();
}).catch((e) => say(e.message, "error"));
'''

CSS = r'''/* teacher dashboard: sidebar + gradebook */
.page.shell { max-width: none; grid-template-columns: 200px minmax(0, 1fr); align-items: start; }
.side { display: grid; gap: var(--sp-1); position: sticky; top: var(--sp-3); }
.side a { padding: var(--sp-2) var(--sp-3); color: var(--ink); text-decoration: none; border: 1px solid transparent; }
.side a[data-current] { background: var(--select); color: var(--select-ink); }
.content, .view { display: grid; gap: var(--sp-4); align-content: start; }
.view[hidden] { display: none; }
.gradebook td:first-child, .gradebook th:first-child { position: sticky; left: 0; background: var(--window); }
.cell { width: 100%; min-width: 48px; }
.cell.pass { background: var(--ok-bg); color: var(--ok); }
.cell.fail { background: var(--bad-bg); color: var(--bad); }
dialog.drawer { margin: 0 0 0 auto; height: 100%; max-height: 100%; max-width: min(520px, 100vw); }
@media (max-width: 760px) { .page.shell { grid-template-columns: 1fr; } .side { position: static; grid-auto-flow: column; overflow-x: auto; } }
@media print { .side, .classbar { display: none; } }
'''

NEW = {"public/js/pages/dashboard.js": NAV_JS, "public/css/dashboard.css": CSS}
# file: (text to find, replacement)
EDITS = {
  "public/teacher.html": [
    ('<link rel="stylesheet" href="css/portal.css">', '<link rel="stylesheet" href="css/portal.css">\n  <link rel="stylesheet" href="css/dashboard.css">'),
    ('<script type="module" src="js/pages/teacher-ui.js"></script>', '<script type="module" src="js/pages/teacher-ui.js"></script>\n  <script type="module" src="js/pages/dashboard.js"></script>'),
  ],
  # a mark without a hidden-test result must not show "undefined/undefined"
  "public/js/pages/teacher-ui.js": [(': mk ? [el("p"', ': mk?.hiddenScorePct != null ? [el("p"')],
}

def main():
    root, dry = pathlib.Path.cwd(), "--dry-run" in sys.argv
    if not (root / "public/teacher.html").exists():
        sys.exit("Run this from the repository root.")
    out, problems = {}, []
    for name, edits in EDITS.items():
        raw = (root / name).read_bytes().decode("utf-8")
        eol = "\r\n" if "\r\n" in raw else "\n"
        text = raw.replace("\r\n", "\n")
        for old, new in edits:
            if new in text:
                continue
            if text.count(old) != 1:
                problems.append(f"{name}: expected 1 match, found {text.count(old)}: {old}")
            text = text.replace(old, new, 1)
        out[name] = text.replace("\n", eol)
    if problems:
        sys.exit("Nothing was changed.\n" + "\n".join(problems))
    out.update(NEW)
    for name, text in out.items():
        if not dry:
            (root / name).parent.mkdir(parents=True, exist_ok=True)
            (root / name).write_bytes(text.encode("utf-8"))
        print(("would write " if dry else "wrote ") + name)

if __name__ == "__main__":
    main()
