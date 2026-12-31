/**
 * @file db-service.js
 * Firestore access + static task/quiz loading + CSV helpers.
 *
 * IMPORTANT (Firestore rules): list queries must carry the same constraints the rule checks,
 * otherwise they are rejected. Teachers therefore always filter by `teacherUid` (and `schoolId`
 * for users), districts by `districtId`. Admin queries are unfiltered.
 */
import { db, F } from "./firebase-config.js";
import { unifiedDiff, diffLines, diffStats } from "./ide/diff.js";

/** Max graded submissions per task (client-side attempt cap, spec §5.1 anti-cheat). */
export const MAX_SUBMISSIONS = 3;

/* ───────────────────────── static JSON (task packs) ───────────────────────── */

const jsonCache = new Map();

/**
 * Fetches and caches a JSON file relative to the site root.
 * @param {string} path e.g. "data/tasks/manifest.json"
 * @returns {Promise<any>}
 */
export async function fetchJson(path) {
  if (!jsonCache.has(path)) {
    jsonCache.set(path, fetch(path, { cache: "no-cache" }).then((r) => {
      if (!r.ok) throw new Error(`Could not load ${path} (${r.status})`);
      return r.json();
    }));
  }
  return jsonCache.get(path);
}

/** @returns {Promise<{modules:{moduleId:string,title:string,grade:number,order:number,file:string}[]}>} */
export const loadTaskManifest = () => fetchJson("data/tasks/manifest.json");

/**
 * Loads one module's task pack (schema §4.1).
 * @param {string} file File name from the manifest. @returns {Promise<any>}
 */
export const loadTaskPack = (file) => fetchJson(`data/tasks/${file}`);

/**
 * Finds a task by id, optionally limited to one module.
 * @param {string} taskId @param {string} [moduleId]
 * @returns {Promise<{pack:any, task:any}|null>}
 */
export async function findTask(taskId, moduleId) {
  const manifest = await loadTaskManifest();
  const mods = [...manifest.modules].sort((a, b) => a.order - b.order).filter((m) => !moduleId || m.moduleId === moduleId);
  for (const m of mods) {
    const pack = await loadTaskPack(m.file);
    const task = pack.tasks.find((t) => t.id === taskId);
    if (task) return { pack, task };
  }
  return null;
}

/** Loads every task pack listed in the manifest. @returns {Promise<any[]>} */
export async function loadAllPacks() {
  const manifest = await loadTaskManifest();
  return Promise.all([...manifest.modules].sort((a, b) => a.order - b.order).map((m) => loadTaskPack(m.file)));
}

/* ───────────────────────── IDs & hashing ───────────────────────── */

/**
 * Deterministic submission document id (spec §5.2).
 * @param {string} classId @param {string} studentUid @param {string} taskId @returns {string}
 */
export const submissionId = (classId, studentUid, taskId) => `${classId}_${studentUid}_${taskId}`;

/**
 * SHA-256 hex of a string, for timestamped moderation hashes (spec §6.5).
 * @param {string} text @returns {Promise<string>}
 */
export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

/* ───────────────────────── submissions ───────────────────────── */

/* ───────────────────────── retention ───────────────────────── */

const DAY = 86400000;
/** Defaults used when `config/retention` has not been written (design D7, D10). */
export const DEFAULT_RETENTION = Object.freeze({ marksDays: 183, reviewDays: 7, pinMaxDays: 183 });
/** @type {Promise<{marksDays:number, reviewDays:number, pinMaxDays:number}>|null} */
let retentionPromise = null;

/**
 * Retention settings (admin-editable `config/retention`), cached for the page lifetime.
 * @returns {Promise<{marksDays:number, reviewDays:number, pinMaxDays:number}>}
 */
export function getRetention() {
  retentionPromise ??= F.getDoc(F.doc(db, "config", "retention"))
    .then((s) => ({ ...DEFAULT_RETENTION, ...(s.exists() ? s.data() : {}) }))
    .catch(() => ({ ...DEFAULT_RETENTION }));
  return retentionPromise;
}
/**
 * Admin: change how long marks, statistics and progress records are kept (30–365 days). Applies to NEW records.
 * @param {number} marksDays @returns {Promise<void>}
 */
export async function saveRetention(marksDays) {
  const n = Math.round(Number(marksDays));
  if (!(n >= 30 && n <= 365)) throw new Error("Retention must be between 30 and 365 days.");
  await F.setDoc(F.doc(db, "config", "retention"), { marksDays: n, reviewDays: 7, pinMaxDays: 183, updatedAt: F.serverTimestamp() }, { merge: true });
  retentionPromise = null;
}

/** Test/admin helper: forget the cached settings. */
export function resetRetentionCache() { retentionPromise = null; }

/** @param {number} days @param {Date} [from] @returns {Date} */
export const expiryDate = (days, from = new Date()) => new Date(from.getTime() + days * DAY);

/* ───────────────────────── submissions (METADATA ONLY — no code) ───────────────────────── */

/**
 * @typedef {Object} SubmissionDoc  Metadata only; learner code is never stored here (see taskReviews).
 * @property {string} studentUid @property {string} classId @property {string} teacherUid
 * @property {string} schoolId @property {string} districtId @property {string} taskId @property {string} moduleId
 * @property {number} attemptCount Graded submissions so far.
 * @property {number} publicPassed @property {number} publicTotal
 * @property {number} scorePct Latest public-test score (0–100).
 * @property {number|null} finalScorePct Score recorded at "Submit for Grading".
 * @property {boolean} completed True once every public test has passed (a review package exists for 7 days).
 * @property {string[]} errorCodes Internal diagnostic codes from the last check. @property {string[]} dccCodes Delphi message numbers.
 * @property {string} codeHash SHA-256 of the unit text (moderation evidence; the text itself is not kept).
 * @property {"draft"|"submitted"} status
 * @property {Date|any} expireAt Deleted automatically after the marks-retention period (default 183 days).
 */

/**
 * Reads the learner's progress record for a task (no code).
 * @param {import("./auth-service.js").UserProfile} profile @param {string} taskId
 * @returns {Promise<(SubmissionDoc & {id:string})|null>}
 */
export async function getMySubmission(profile, taskId) {
  const id = submissionId(profile.classId, profile.uid, taskId);
  const snap = await F.getDoc(F.doc(db, "submissions", id));
  return snap.exists() ? { id, ...snap.data() } : null;
}

/**
 * Saves progress METADATA for a learner. Practice runs update scores only; `submit:true` increments `attemptCount`
 * and records `finalScorePct`. The unit text is hashed but never stored (code goes into taskReviews on completion).
 * @param {import("./auth-service.js").UserProfile} profile
 * @param {{taskId:string, moduleId:string}} meta
 * @param {import("./ide/ide-state.js").IdeSnapshot} snapshot Used only to compute `codeHash`.
 * @param {import("./ide/test-runner.js").SuiteResult|null} suite Latest public-test result.
 * @param {{submit?:boolean}} [opts]
 * @returns {Promise<{attemptCount:number, finalScorePct:number|null}>}
 * @throws {Error} When the attempt cap is reached.
 */
export async function saveSubmission(profile, meta, snapshot, suite, opts = {}) {
  const id = submissionId(profile.classId, profile.uid, meta.taskId);
  const ref = F.doc(db, "submissions", id);
  const prev = (await F.getDoc(ref)).data() ?? {};
  let attemptCount = prev.attemptCount ?? 0;
  if (opts.submit) {
    if (attemptCount >= MAX_SUBMISSIONS) throw new Error(`You have used all ${MAX_SUBMISSIONS} graded submissions for this task.`);
    attemptCount += 1;
  }
  const finalScorePct = opts.submit ? (suite?.scorePct ?? 0) : (prev.finalScorePct ?? null);
  const { marksDays } = await getRetention();
  const passedAll = !!suite && suite.total > 0 && suite.passed === suite.total;
  /** @type {Record<string, any>} */
  const doc = {
    studentUid: profile.uid, classId: profile.classId, teacherUid: profile.teacherUid,
    schoolId: profile.schoolId, districtId: profile.districtId,
    taskId: meta.taskId, moduleId: meta.moduleId,
    codeHash: await sha256Hex(snapshot.unitCode),
    attemptCount, finalScorePct,
    publicPassed: suite?.passed ?? prev.publicPassed ?? 0, publicTotal: suite?.total ?? prev.publicTotal ?? 0,
    scorePct: suite?.scorePct ?? prev.scorePct ?? 0,
    completed: passedAll || prev.completed === true,
    errorCodes: suite?.diagnosticCodes ?? prev.errorCodes ?? [], dccCodes: suite?.dccCodes ?? prev.dccCodes ?? [],
    status: opts.submit ? "submitted" : (prev.status ?? "draft"),
    updatedAt: F.serverTimestamp(),
    expireAt: expiryDate(marksDays)
  };
  if (opts.submit) doc.submittedAt = F.serverTimestamp();
  await F.setDoc(ref, doc, { merge: true });
  return { attemptCount, finalScorePct };
}

/* ───────────────────────── completion review packages (CODE, 7 days) ───────────────────────── */

/**
 * @typedef {Object} ReviewDoc  `taskReviews/{classId}_{uid}_{taskId}` — deleted by TTL after `expireAt`.
 * @property {string} codeSnapshot Unit1.pas text. @property {string} dfmSnapshot JSON string `{form, components}`.
 * @property {string} diffPas Unified diff starter → final (Unit1.pas). @property {string} diffDfm Unified diff of the DFM text.
 * @property {string} starterHash @property {string} finalHash
 * @property {{timeOnTaskSec:number, checks:number, runs:number, compiles:number, errorCodes:Record<string,number>}} metrics
 * @property {number} publicScorePct @property {Date|any} completedAt @property {Date|any} expireAt
 * @property {boolean} pinned @property {boolean} [reviewed]
 */

/**
 * Writes (or refreshes) the learner's completion package for the teacher: code, DFM, diff and metrics.
 * @param {import("./auth-service.js").UserProfile} profile
 * @param {{taskId:string, moduleId:string}} meta
 * @param {{final: import("./ide/ide-state.js").IdeSnapshot, starter: import("./ide/ide-state.js").IdeSnapshot,
 *          starterDfm: string, finalDfm: string, suite: import("./ide/test-runner.js").SuiteResult, metrics: ReviewDoc["metrics"]}} pkg
 * @returns {Promise<{expireAt: Date, diffStats: {added:number, removed:number}}>}
 */
export async function saveReview(profile, meta, pkg) {
  const id = submissionId(profile.classId, profile.uid, meta.taskId);
  const ref = F.doc(db, "taskReviews", id);
  const prev = (await F.getDoc(ref)).data();
  if (prev?.pinned) return { expireAt: prev.expireAt?.toDate?.() ?? prev.expireAt, diffStats: { added: 0, removed: 0 } }; // pinned evidence is frozen
  const { reviewDays } = await getRetention();
  const expireAt = expiryDate(reviewDays);
  const diffPas = unifiedDiff(pkg.starter.unitCode, pkg.final.unitCode, { nameA: "starter/Unit1.pas", nameB: "final/Unit1.pas" });
  const diffDfm = unifiedDiff(pkg.starterDfm, pkg.finalDfm, { nameA: "starter/Unit1.dfm", nameB: "final/Unit1.dfm" });
  await F.setDoc(ref, {
    studentUid: profile.uid, classId: profile.classId, teacherUid: profile.teacherUid, schoolId: profile.schoolId, districtId: profile.districtId,
    taskId: meta.taskId, moduleId: meta.moduleId,
    codeSnapshot: pkg.final.unitCode, dfmSnapshot: JSON.stringify({ form: pkg.final.form, components: pkg.final.components }),
    diffPas, diffDfm, starterHash: await sha256Hex(pkg.starter.unitCode), finalHash: await sha256Hex(pkg.final.unitCode),
    metrics: pkg.metrics, publicScorePct: pkg.suite.scorePct,
    completedAt: F.serverTimestamp(), expireAt, pinned: false, reviewed: false
  });
  return { expireAt, diffStats: diffStats(diffLines(pkg.starter.unitCode, pkg.final.unitCode)) };
}

/**
 * The learner's own package (lets them restore finished work on another PC within 7 days).
 * @param {import("./auth-service.js").UserProfile} profile @param {string} taskId
 * @returns {Promise<(ReviewDoc & {id:string})|null>}
 */
export async function getMyReview(profile, taskId) {
  const id = submissionId(profile.classId, profile.uid, taskId);
  const snap = await F.getDoc(F.doc(db, "taskReviews", id));
  if (!snap.exists()) return null;
  const d = snap.data(), exp = d.expireAt?.toDate?.() ?? d.expireAt;
  return exp && new Date(exp) <= new Date() ? null : { id, ...d };
}

/**
 * Teacher: review packages for one class (optionally one task); expired-but-not-yet-deleted ones are filtered out.
 * @param {string} teacherUid @param {string} classId @param {string} [taskId]
 * @returns {Promise<(ReviewDoc & {id:string, studentUid:string, taskId:string})[]>}
 */
export async function listClassReviews(teacherUid, classId, taskId) {
  const cons = [F.where("teacherUid", "==", teacherUid), F.where("classId", "==", classId)];
  if (taskId) cons.push(F.where("taskId", "==", taskId));
  const snap = await F.getDocs(F.query(F.collection(db, "taskReviews"), ...cons));
  const now = new Date();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((r) => !r.expireAt || new Date(r.expireAt?.toDate?.() ?? r.expireAt) > now)
    .sort((a, b) => (b.completedAt?.seconds ?? 0) - (a.completedAt?.seconds ?? 0));
}

/* ───────────────────────── marks (teacher-recorded; NO code) ───────────────────────── */

/**
 * Records the teacher's hidden-test result / mark for one learner and task.
 * @param {import("./auth-service.js").UserProfile} teacher
 * @param {{studentUid:string, classId:string, taskId:string, moduleId:string, hiddenScorePct:number, hiddenPassed:number, hiddenTotal:number, note?:string, dccCodes?:string[]}} m
 * @returns {Promise<void>}
 */
export async function saveMark(teacher, m) {
  const { marksDays } = await getRetention();
  await F.setDoc(F.doc(db, "marks", submissionId(m.classId, m.studentUid, m.taskId)), {
    studentUid: m.studentUid, classId: m.classId, teacherUid: teacher.uid, schoolId: teacher.schoolId, districtId: teacher.districtId,
    taskId: m.taskId, moduleId: m.moduleId, hiddenScorePct: m.hiddenScorePct, hiddenPassed: m.hiddenPassed, hiddenTotal: m.hiddenTotal,
    note: m.note ?? "", dccCodes: m.dccCodes ?? [], recordedAt: F.serverTimestamp(), expireAt: expiryDate(marksDays)
  }, { merge: true });
}

/** @param {string} teacherUid @param {string} classId @returns {Promise<any[]>} */
export async function listClassMarks(teacherUid, classId) {
  const snap = await F.getDocs(F.query(F.collection(db, "marks"), F.where("teacherUid", "==", teacherUid), F.where("classId", "==", classId)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/**
 * All of the signed-in learner's submissions (used for the "solved" ticks on the task pills).
 * @param {import("./auth-service.js").UserProfile} profile
 * @returns {Promise<(SubmissionDoc & {id:string})[]>}
 */
export async function listMySubmissions(profile) {
  const snap = await F.getDocs(F.query(F.collection(db, "submissions"), F.where("studentUid", "==", profile.uid)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/**
 * Teacher: all submissions for one class (optionally one task). Sorted newest-first client-side
 * so no composite index is needed.
 * @param {string} teacherUid @param {string} classId @param {string} [taskId]
 * @returns {Promise<(SubmissionDoc & {id:string})[]>}
 */
export async function listClassSubmissions(teacherUid, classId, taskId) {
  const cons = [F.where("teacherUid", "==", teacherUid), F.where("classId", "==", classId)];
  if (taskId) cons.push(F.where("taskId", "==", taskId));
  const snap = await F.getDocs(F.query(F.collection(db, "submissions"), ...cons));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.updatedAt?.seconds ?? 0) - (a.updatedAt?.seconds ?? 0));
}

/**
 * Teacher: quiz attempts for one class.
 * @param {string} teacherUid @param {string} classId @returns {Promise<any[]>}
 */
export async function listClassQuizAttempts(teacherUid, classId) {
  const snap = await F.getDocs(F.query(F.collection(db, "quizAttempts"), F.where("teacherUid", "==", teacherUid), F.where("classId", "==", classId)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/**
 * Fetches hidden tests for a task (staff only; students are denied by rules).
 * @param {string} taskId @returns {Promise<{taskId:string, hiddenTests:any[]}|null>}
 */
export async function getSecretTests(taskId) {
  const snap = await F.getDoc(F.doc(db, "taskSecretTests", taskId));
  return snap.exists() ? /** @type {any} */ (snap.data()) : null;
}

/* ───────────────────────── classes, users, schools ───────────────────────── */

/** @param {string} teacherUid @returns {Promise<any[]>} */
export async function listTeacherClasses(teacherUid) {
  const snap = await F.getDocs(F.query(F.collection(db, "classes"), F.where("teacherUid", "==", teacherUid)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

/**
 * Creates a class owned by the signed-in teacher.
 * @param {import("./auth-service.js").UserProfile} teacher @param {{name:string, grade:number}} input
 * @returns {Promise<string>} New class id.
 */
export async function createClass(teacher, input) {
  const ref = await F.addDoc(F.collection(db, "classes"), {
    name: input.name, grade: input.grade, teacherUid: teacher.uid,
    schoolId: teacher.schoolId, districtId: teacher.districtId, createdAt: F.serverTimestamp()
  });
  return ref.id;
}

/** Renames one of the teacher's classes. @param {string} classId @param {string} name @returns {Promise<void>} */
export async function renameClass(classId, name) {
  const n = String(name).trim();
  if (!n) throw new Error("Enter a class name.");
  await F.updateDoc(F.doc(db, "classes", classId), { name: n, updatedAt: F.serverTimestamp() });
}

/**
 * Archives (hides) or restores a class. Classes are never hard-deleted by teachers; an administrator can delete them.
 * @param {string} classId @param {boolean} archived @returns {Promise<void>}
 */
export async function setClassArchived(classId, archived) {
  await F.updateDoc(F.doc(db, "classes", classId), { archived, archivedAt: archived ? F.serverTimestamp() : null, updatedAt: F.serverTimestamp() });
}

/** Username-routing entry for a learner (see auth-service.usernameIndexEntry). @param {any} l @param {string} classId */
const indexFor = (l, classId) => ({ role: "student", teacherUid: l.teacherUid, classId, schoolId: l.schoolId, districtId: l.districtId, updatedAt: F.serverTimestamp() });

/**
 * Edits a learner: display name and/or move to another of the teacher's own classes. Keeps the username routing entry in step.
 * (Progress records are per class, so a moved learner starts fresh in the new class.)
 * @param {any} learner `users` document (+uid) @param {{displayName?:string, classId?:string}} changes
 * @returns {Promise<void>}
 */
export async function updateLearner(learner, changes) {
  const patch = { updatedAt: F.serverTimestamp() };
  if (changes.displayName !== undefined) { if (!String(changes.displayName).trim()) throw new Error("Enter the learner's name."); patch.displayName = String(changes.displayName).trim(); }
  if (changes.classId && changes.classId !== learner.classId) patch.classId = changes.classId;
  const batch = F.writeBatch(db);
  batch.update(F.doc(db, "users", learner.uid), patch);
  if (patch.classId && !learner.disabled) batch.set(F.doc(db, "usernameIndex", learner.username), indexFor(learner, patch.classId));
  await batch.commit();
}

/**
 * Deactivates ("removes from the class") or reactivates a learner. A deactivated account is locked out by the rules and
 * can no longer file reset requests; nothing is deleted (records expire on their own schedule).
 * @param {any} learner @param {boolean} active @returns {Promise<void>}
 */
export async function setLearnerActive(learner, active) {
  const batch = F.writeBatch(db);
  batch.update(F.doc(db, "users", learner.uid), { disabled: !active, updatedAt: F.serverTimestamp() });
  if (active) batch.set(F.doc(db, "usernameIndex", learner.username), indexFor(learner, learner.classId));
  else batch.delete(F.doc(db, "usernameIndex", learner.username));
  await batch.commit();
}

/**
 * Teacher: learners in a class (rule-compliant: schoolId + role filters).
 * @param {import("./auth-service.js").UserProfile} teacher @param {string} classId @returns {Promise<any[]>}
 */
export async function listClassStudents(teacher, classId) {
  const snap = await F.getDocs(F.query(F.collection(db, "users"),
    F.where("schoolId", "==", teacher.schoolId), F.where("role", "==", "student"), F.where("classId", "==", classId)));
  return snap.docs.map((d) => ({ uid: d.id, ...d.data() })).sort((a, b) => String(a.displayName).localeCompare(String(b.displayName)));
}

/**
 * Scope helper: admin sees everything, district sees its district only.
 * @param {import("./auth-service.js").UserProfile} p @param {string} coll
 * @param {...any} extra Extra `where` constraints.
 * @returns {Promise<any[]>}
 */
export async function listScoped(p, coll, ...extra) {
  const cons = [...extra];
  if (p.role === "district") cons.unshift(F.where("districtId", "==", p.districtId));
  const snap = await F.getDocs(F.query(F.collection(db, coll), ...cons, F.limit(5000)));
  return snap.docs.map((d) => ({ id: d.id, uid: d.id, ...d.data() }));
}

/** Admin: create or update a school. @param {{id:string,name:string,districtId:string}} s @returns {Promise<void>} */
export async function saveSchool(s) {
  await F.setDoc(F.doc(db, "schools", s.id), { name: s.name, districtId: s.districtId, updatedAt: F.serverTimestamp() }, { merge: true });
}

/** Admin: latest audit log entries. @param {number} [n] @returns {Promise<any[]>} */
export async function listAudit(n = 25) {
  const snap = await F.getDocs(F.query(F.collection(db, "auditLogs"), F.orderBy("at", "desc"), F.limit(n)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/* ───────────────────────── CSV ───────────────────────── */

/**
 * Escapes one CSV field (RFC 4180) and neutralises spreadsheet formula injection.
 * @param {any} v @returns {string}
 */
export function csvField(v) {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s) && isNaN(Number(s))) s = "'" + s; // stop =HYPERLINK(...) style payloads in Excel
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Builds CSV text. @param {string[]} headers @param {any[][]} rows @returns {string}
 */
export function toCsv(headers, rows) {
  return [headers, ...rows].map((r) => r.map(csvField).join(",")).join("\r\n");
}

/**
 * Parses simple CSV (quoted fields supported). @param {string} text @returns {string[][]}
 */
export function parseCsv(text) {
  const rows = []; let row = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cur); if (row.some((x) => x.trim())) rows.push(row); row = []; cur = ""; }
    else cur += c;
  }
  row.push(cur); if (row.some((x) => x.trim())) rows.push(row);
  return rows.map((r) => r.map((x) => x.trim()));
}

/**
 * Triggers a browser download (UTF-8 BOM so Excel reads accents correctly).
 * @param {string} filename @param {string} text @param {string} [mime]
 */
export function downloadText(filename, text, mime = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob(["\ufeff", text], { type: mime }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.append(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}
