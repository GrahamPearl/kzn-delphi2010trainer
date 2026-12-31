/**
 * Firestore security-rules tests (Firebase emulator). NOT run by the other test scripts because they need the emulator
 * (Java + a one-time emulator download). Run from this folder:   npm install && npm test
 * Covers: first-admin bootstrap, metadata-only submissions, 7-day review packages, pin for moderation, marks, secret tests.
 */
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import firebase from "firebase/compat/app";
import "firebase/compat/firestore";
const NOW = () => firebase.firestore.FieldValue.serverTimestamp();

const env = await initializeTestEnvironment({ projectId: "inft-test", firestore: { rules: readFileSync(new URL("../../firestore.rules", import.meta.url), "utf8") } });
const day = 86400000, inDays = (n) => new Date(Date.now() + n * day);
let fail = 0;
const t = async (name, fn) => { try { await fn(); console.log("ok  ", name); } catch (e) { fail++; console.log("FAIL", name, String(e.message).slice(0, 200)); } };
const as = (uid, claims = {}) => env.authenticatedContext(uid, { email_verified: true, email: `${uid}@example.org`, ...claims }).firestore();
const seed = (fn) => env.withSecurityRulesDisabled(async (c) => fn(c.firestore()));

const base = { districtId: "d1", schoolId: "s1" };
const people = {
  admin1: { role: "admin", ...base, username: "admin1" },
  t1: { role: "teacher", ...base, username: "t1" }, t2: { role: "teacher", districtId: "d1", schoolId: "s2", username: "t2" }, tOther: { role: "teacher", districtId: "d2", schoolId: "s9", username: "tOther" },
  stu1: { role: "student", ...base, classId: "c1", teacherUid: "t1", username: "stu1" }, stu2: { role: "student", ...base, classId: "c1", teacherUid: "t1", username: "stu2" }
};
async function reset() {
  await env.clearFirestore();
  await seed(async (db) => { for (const [id, p] of Object.entries(people)) await db.doc(`users/${id}`).set(p); await db.doc("taskSecretTests/x").set({ hiddenTests: [] }); await db.doc("config/setup").set({ version: 1 }); });
}
const adminDoc = (email) => ({ username: email, email, displayName: "A", role: "admin", districtId: "d1", schoolId: null, mustChangePassword: false, disabled: false, createdAt: new Date(), updatedAt: new Date() });

// ───────────── first-admin bootstrap (fresh database: no users, no config/setup) ─────────────
const fresh = async () => { await env.clearFirestore(); };
const batchSetup = (db, uid, extra = async () => {}) => { const b = db.batch(); b.set(db.doc(`users/${uid}`), adminDoc(`${uid}@example.org`)); b.set(db.doc("config/setup"), { completedAt: new Date(), version: 1 }); return extra(b), b.commit(); };

await fresh();
await t("setup marker is world-readable (even signed out)", () => assertSucceeds(env.unauthenticatedContext().firestore().doc("config/setup").get()));
await t("verified person can bootstrap the first admin in ONE batch", () => assertSucceeds(batchSetup(as("first"), "first")));
await fresh();
await t("an UNVERIFIED e-mail cannot bootstrap", () => assertFails(batchSetup(env.authenticatedContext("u", { email_verified: false, email: "u@example.org" }).firestore(), "u")));
await t("signed-out visitor cannot bootstrap", () => assertFails((async () => { const db = env.unauthenticatedContext().firestore(); const b = db.batch(); b.set(db.doc("users/x"), adminDoc("x@example.org")); b.set(db.doc("config/setup"), { completedAt: new Date(), version: 1 }); return b.commit(); })()));
await t("admin profile WITHOUT the setup marker in the same batch is refused", () => assertFails(as("first").doc("users/first").set(adminDoc("first@example.org"))));
await t("cannot create a profile for someone else", () => assertFails(batchSetup(as("first"), "somebody-else")));
await t("cannot bootstrap with extra privileged fields", () => assertFails((async () => { const db = as("first"); const b = db.batch(); b.set(db.doc("users/first"), { ...adminDoc("first@example.org"), superuser: true }); b.set(db.doc("config/setup"), { completedAt: new Date(), version: 1 }); return b.commit(); })()));
await t("first bootstrap succeeds", () => assertSucceeds(batchSetup(as("first"), "first")));
await t("a SECOND bootstrap is refused (config/setup exists)", () => assertFails(batchSetup(as("second"), "second")));
await t("config/setup is immutable", () => assertFails(as("first").doc("config/setup").update({ version: 2 })));

await fresh(); await seed((db) => db.doc("setupGate/secret").set({ token: "ABCD-2345" }));
const withClaim = (token) => async (b) => { const db = as("g"); };
const gated = (token) => { const db = as("g"); const b = db.batch(); b.set(db.doc("users/g"), adminDoc("g@example.org")); b.set(db.doc("config/setup"), { completedAt: new Date(), version: 1 }); if (token) b.set(db.doc("setupClaims/g"), { token, createdAt: new Date() }); return b.commit(); };
await t("with a setup gate: missing code is refused", () => assertFails(gated(null)));
await t("with a setup gate: wrong code is refused", () => assertFails(gated("WRONG")));
await t("clients can never read the gate or the claims", async () => { await assertFails(as("g").doc("setupGate/secret").get()); await assertFails(as("g").doc("setupClaims/g").get()); });
await t("with a setup gate: correct code succeeds", () => assertSucceeds(gated("ABCD-2345")));

// ───────────── data model ─────────────
await reset();
const sub = (over = {}) => ({ studentUid: "stu1", classId: "c1", teacherUid: "t1", schoolId: "s1", districtId: "d1", taskId: "x", moduleId: "m", scorePct: 50, expireAt: inDays(183), ...over });
await t("learner can write progress METADATA", () => assertSucceeds(as("stu1").doc("submissions/c1_stu1_x").set(sub())));
await t("learner cannot store code in submissions", () => assertFails(as("stu1").doc("submissions/c1_stu1_x").set(sub({ codeSnapshot: "unit U;" }))));
await t("learner cannot give a record an unbounded lifetime", () => assertFails(as("stu1").doc("submissions/c1_stu1_x").set(sub({ expireAt: inDays(4000) }))));
await t("learner cannot write for another learner", () => assertFails(as("stu1").doc("submissions/c1_stu2_x").set(sub({ studentUid: "stu2" }))));

const rev = (over = {}) => ({ ...sub(), codeSnapshot: "unit U;", dfmSnapshot: "{}", diffPas: "", expireAt: inDays(7), completedAt: new Date(), pinned: false, ...over });
await t("learner can send a 7-day review package", () => assertSucceeds(as("stu1").doc("taskReviews/c1_stu1_x").set(rev())));
await t("…but not a 30-day one (retention cannot be extended)", () => assertFails(as("stu1").doc("taskReviews/c1_stu1_y").set(rev({ expireAt: inDays(30) }))));
await t("teacher reads the package of their own class", () => assertSucceeds(as("t1").doc("taskReviews/c1_stu1_x").get()));
await t("another learner cannot read it", () => assertFails(as("stu2").doc("taskReviews/c1_stu1_x").get()));
await t("a teacher of ANOTHER district cannot read it", () => assertFails(as("tOther").doc("taskReviews/c1_stu1_x").get()));
await t("an expired package is hidden even before TTL deletes it", async () => { await seed((db) => db.doc("taskReviews/old").set(rev({ expireAt: inDays(-1) }))); await assertFails(as("t1").doc("taskReviews/old").get()); });

await t("teacher can mark a review as reviewed", () => assertSucceeds(as("t1").doc("taskReviews/c1_stu1_x").update({ reviewed: true })));
await t("teacher cannot edit the learner's code", () => assertFails(as("t1").doc("taskReviews/c1_stu1_x").update({ codeSnapshot: "hacked" })));
await t("PIN: teacher keeps one review up to 6 months and names a moderator", () => assertSucceeds(as("t1").doc("taskReviews/c1_stu1_x").update({ pinned: true, pinnedBy: "t1", pinnedAt: new Date(), pinReason: "SBA moderation", moderatorUids: ["t2"], expireAt: inDays(180), pinHistory: [] })));
await t("PIN cannot exceed 6 months", () => assertFails(as("t1").doc("taskReviews/c1_stu1_x").update({ expireAt: inDays(300) })));
await t("pinned work cannot be overwritten by the learner", () => assertFails(as("stu1").doc("taskReviews/c1_stu1_x").set(rev())));
await t("assigned moderator (same district, other school) can read the pinned review", () => assertSucceeds(as("t2").doc("taskReviews/c1_stu1_x").get()));
await t("moderator cannot modify it", () => assertFails(as("t2").doc("taskReviews/c1_stu1_x").update({ reviewed: true })));
await t("moderator can find pinned reviews assigned to them", () => assertSucceeds(as("t2").collection("taskReviews").where("pinned", "==", true).where("moderatorUids", "array-contains", "t2").get()));
await t("a teacher who is NOT assigned cannot read the pinned review", () => assertFails(as("tOther").doc("taskReviews/c1_stu1_x").get()));
await t("PIN allows at most 3 moderators", () => assertFails(as("t1").doc("taskReviews/c1_stu1_x").update({ moderatorUids: ["a", "b", "c", "d"] })));

const mark = (over = {}) => ({ studentUid: "stu1", classId: "c1", teacherUid: "t1", schoolId: "s1", districtId: "d1", taskId: "x", hiddenScorePct: 80, expireAt: inDays(183), ...over });
await t("teacher records a mark (no code)", () => assertSucceeds(as("t1").doc("marks/c1_stu1_x").set(mark())));
await t("a mark cannot carry code", () => assertFails(as("t1").doc("marks/c1_stu1_y").set(mark({ codeSnapshot: "x" }))));
await t("a learner cannot write marks", () => assertFails(as("stu1").doc("marks/c1_stu1_z").set(mark())));
await t("a learner can read their own mark", () => assertSucceeds(as("stu1").doc("marks/c1_stu1_x").get()));
await t("hidden tests are never readable by learners", () => assertFails(as("stu1").doc("taskSecretTests/x").get()));
await t("teachers can read hidden tests", () => assertSucceeds(as("t1").doc("taskSecretTests/x").get()));
await t("admin writes retention settings; others cannot", async () => { await assertSucceeds(as("admin1").doc("config/retention").set({ marksDays: 183 })); await assertFails(as("t1").doc("config/retention").set({ marksDays: 999 })); });


// ───────────── class & learner management, deactivation ─────────────
await reset();
await seed(async (db) => { await db.doc("classes/c1").set({ name: "10A", teacherUid: "t1", ...base }); await db.doc("classes/cT2").set({ name: "other teacher's", teacherUid: "t2", ...base });
  await db.doc("users/stuOfT2").set({ role: "student", ...base, classId: "cT2", teacherUid: "t2", username: "stuOfT2" }); });
await t("teacher renames their own class", () => assertSucceeds(as("t1").doc("classes/c1").update({ name: "10A Renamed", updatedAt: new Date() })));
await t("teacher archives their own class", () => assertSucceeds(as("t1").doc("classes/c1").update({ archived: true, archivedAt: new Date() })));
await t("teacher cannot reassign a class to someone else", () => assertFails(as("t1").doc("classes/c1").update({ teacherUid: "t2" })));
await t("teacher cannot rename another teacher's class", () => assertFails(as("t2").doc("classes/c1").update({ name: "mine now" })));
await t("teacher cannot hard-delete a class (administrators only)", async () => { await assertFails(as("t1").doc("classes/c1").delete()); await assertSucceeds(as("admin1").doc("classes/cT2").delete()); });
await seed((db) => db.doc("classes/cT2").set({ name: "other teacher's", teacherUid: "t2", ...base }));
await t("teacher renames their own learner", () => assertSucceeds(as("t1").doc("users/stu1").update({ displayName: "Thandi N. Mokoena", updatedAt: new Date() })));
await t("teacher moves their learner to another of THEIR classes", async () => { await seed((db) => db.doc("classes/c1b").set({ name: "10B", teacherUid: "t1", ...base })); await assertSucceeds(as("t1").doc("users/stu1").update({ classId: "c1b" })); });
await t("teacher cannot move a learner into someone else's class", () => assertFails(as("t1").doc("users/stu2").update({ classId: "cT2" })));
await t("teacher cannot edit another teacher's learner", () => assertFails(as("t1").doc("users/stuOfT2").update({ displayName: "x" })));
await t("teacher cannot change role, teacher, school or password flag of a learner", async () => { for (const patch of [{ role: "admin" }, { teacherUid: "t2" }, { schoolId: "s9" }, { mustChangePassword: false }]) await assertFails(as("t1").doc("users/stu2").update(patch)); });
await t("teacher deactivates a learner", () => assertSucceeds(as("t1").doc("users/stu2").update({ disabled: true, updatedAt: new Date() })));
await t("a deactivated learner is locked out of data…", () => assertFails(as("stu2").doc("submissions/c1_stu2_x").set({ studentUid: "stu2", classId: "c1", teacherUid: "t1", schoolId: "s1", districtId: "d1", expireAt: inDays(10) })));
await t("…but can still read their own profile (to see the message)", () => assertSucceeds(as("stu2").doc("users/stu2").get()));
await t("a deactivated teacher/admin has no privileges either", async () => { await seed((db) => db.doc("users/tOff").set({ role: "teacher", ...base, disabled: true, username: "tOff" })); await assertFails(as("tOff").doc("classes/c1").get()); });

// ───────────── username routing + password-reset requests ─────────────
await reset();
await seed(async (db) => { await db.doc("classes/c1").set({ name: "10A", teacherUid: "t1", ...base });
  await db.doc("usernameIndex/tmk").set({ role: "student", teacherUid: "t1", classId: "c1", ...base });
  await db.doc("usernameIndex/staffjane").set({ role: "teacher", teacherUid: null, classId: null, ...base }); });
const anon = () => env.unauthenticatedContext().firestore();
const rq = (over = {}) => ({ username: "tmk", fullName: "Thandi M", note: "forgot it", role: "student", teacherUid: "t1", classId: "c1", ...base, status: "pending", via: "learner", createdAt: NOW(), expireAt: inDays(30), ...over });
await t("the public can look up ONE username's routing (no names)…", () => assertSucceeds(anon().doc("usernameIndex/tmk").get()));
await t("…but cannot list usernames", () => assertFails(anon().collection("usernameIndex").get()));
await t("a teacher registers routing only for their own learners", async () => { await assertSucceeds(as("t1").doc("usernameIndex/newkid").set({ role: "student", teacherUid: "t1", classId: "c1", schoolId: "s1", districtId: "d1" })); await assertFails(as("t1").doc("usernameIndex/spoof").set({ role: "student", teacherUid: "t2", classId: "c1", schoolId: "s1", districtId: "d1" })); });
await t("a signed-out learner can file a request for an existing username", () => assertSucceeds(anon().doc("passwordResetRequests/tmk").set(rq())));
await t("a second request cannot replace the open one", () => assertFails(anon().doc("passwordResetRequests/tmk").set(rq({ fullName: "overwrite" }))));
await t("unknown usernames are refused", () => assertFails(anon().doc("passwordResetRequests/ghostx").set(rq({ username: "ghostx" }))));
await t("routing fields must match the index (cannot target another teacher)", () => assertFails(anon().doc("passwordResetRequests/staffjane").set(rq({ username: "staffjane", role: "teacher", teacherUid: "t2" }))));
await t("cannot file a request that is already 'approved'", async () => { await seed((db) => db.doc("usernameIndex/kid2xx").set({ role: "student", teacherUid: "t1", classId: "c1", ...base })); await assertFails(anon().doc("passwordResetRequests/kid2xx").set(rq({ username: "kid2xx", status: "approved" }))); });
await t("extra fields and over-long text are refused", async () => { await assertFails(anon().doc("passwordResetRequests/kid2xx").set(rq({ username: "kid2xx", sneaky: true }))); await assertFails(anon().doc("passwordResetRequests/kid2xx").set(rq({ username: "kid2xx", note: "x".repeat(500) }))); });
await t("the public cannot read requests", () => assertFails(anon().doc("passwordResetRequests/tmk").get()));
await t("another teacher cannot read or approve it", async () => { await assertFails(as("t2").doc("passwordResetRequests/tmk").get()); await assertFails(as("t2").doc("passwordResetRequests/tmk").update({ status: "approved" })); });
await t("the learner's teacher reads and approves it", async () => { await assertSucceeds(as("t1").doc("passwordResetRequests/tmk").get()); await assertSucceeds(as("t1").doc("passwordResetRequests/tmk").update({ status: "approved" })); });
await t("approval can change only the status", () => assertFails(as("t1").doc("passwordResetRequests/tmk").update({ fullName: "edited" })));
await t("a teacher cannot approve a STAFF request; the administrator can", async () => { await assertSucceeds(anon().doc("passwordResetRequests/staffjane").set(rq({ username: "staffjane", role: "teacher", teacherUid: null, classId: null }))); await assertFails(as("t1").doc("passwordResetRequests/staffjane").update({ status: "approved" })); await assertSucceeds(as("admin1").doc("passwordResetRequests/staffjane").update({ status: "approved" })); });
await t("a teacher can file a request for their own learner (and removes it)", async () => { await assertSucceeds(as("t1").doc("passwordResetRequests/newkid").set(rq({ username: "newkid", via: "teacher", classId: "c1" }))); await assertSucceeds(as("t1").doc("passwordResetRequests/newkid").delete()); });

await env.cleanup();
console.log(fail ? `\n${fail} FAILED` : "\nall rules tests passed"); process.exit(fail ? 1 : 0);
