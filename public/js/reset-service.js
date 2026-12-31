/**
 * @file reset-service.js
 * Password-reset REQUESTS (free plan: no server code). A learner who cannot sign in files a request on the public
 * page; their teacher confirms it is really them (Approve); an administrator then issues a temporary password with
 * `scripts/process-reset-requests.mjs` and hands the sheet to the teacher. Learners sign in with it and must choose a new password.
 *
 * Data: `passwordResetRequests/{username}` (one open request per person), routing from `usernameIndex/{username}`.
 */
import { db, F } from "./firebase-config.js";
import { normalizeUsername, isValidUsername } from "./auth-service.js";

const DAY = 86400000;
/** Requests that nobody handles disappear after 30 days (TTL on `expireAt`). */
export const REQUEST_DAYS = 30;

/**
 * Looks up where a request for `username` would be routed. Returns null when the username is unknown.
 * @param {string} username
 * @returns {Promise<{role:"student"|"teacher", teacherUid:string|null, classId:string|null, schoolId:string|null, districtId:string}|null>}
 */
export async function lookupRouting(username) {
  const u = normalizeUsername(username);
  if (!isValidUsername(u)) return null;
  try { const s = await F.getDoc(F.doc(db, "usernameIndex", u)); return s.exists() ? s.data() : null; } catch { return null; }
}

/**
 * Public page: files a request. The caller shows the SAME message whatever the result, so the page cannot be used to
 * discover which usernames exist.
 * @param {{username:string, fullName:string, note?:string}} input
 * @returns {Promise<"sent"|"unknown"|"duplicate">}
 */
export async function submitLearnerRequest({ username, fullName, note = "" }) {
  const u = normalizeUsername(username);
  const name = String(fullName).trim().slice(0, 80), msg = String(note).trim().slice(0, 200);
  if (!isValidUsername(u) || !name) throw new Error("Enter your username and full name.");
  const route = await lookupRouting(u);
  if (!route) return "unknown";
  try {
    await F.setDoc(F.doc(db, "passwordResetRequests", u), {
      username: u, fullName: name, note: msg, role: route.role, teacherUid: route.teacherUid ?? null, classId: route.classId ?? null,
      schoolId: route.schoolId ?? null, districtId: route.districtId, status: "pending", via: "learner",
      createdAt: F.serverTimestamp(), expireAt: new Date(Date.now() + REQUEST_DAYS * DAY)
    });
    return "sent";
  } catch (err) {
    if (String(err?.code).includes("permission-denied")) return "duplicate"; // an open request already exists
    throw err;
  }
}

/**
 * Teacher files a request on behalf of one of their learners (e.g. the learner asked in class).
 * @param {import("./auth-service.js").UserProfile} teacher @param {any} learner @returns {Promise<void>}
 */
export async function createTeacherRequest(teacher, learner) {
  await F.setDoc(F.doc(db, "passwordResetRequests", learner.username), {
    username: learner.username, fullName: learner.displayName, note: "Requested by the teacher", role: "student", teacherUid: teacher.uid,
    classId: learner.classId, schoolId: learner.schoolId, districtId: learner.districtId, status: "pending", via: "teacher",
    createdAt: F.serverTimestamp(), expireAt: new Date(Date.now() + REQUEST_DAYS * DAY)
  });
}

/**
 * Requests visible to this person: a teacher sees their learners' requests, an administrator sees all.
 * @param {import("./auth-service.js").UserProfile} profile
 * @returns {Promise<{id:string, username:string, fullName:string, note:string, status:"pending"|"approved", role:string, classId:string|null, via:string, createdAt:any}[]>}
 */
export async function listResetRequests(profile) {
  const cons = profile.role === "teacher" ? [F.where("teacherUid", "==", profile.uid)] : [];
  const snap = await F.getDocs(F.query(F.collection(db, "passwordResetRequests"), ...cons, F.limit(300)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.createdAt?.seconds ?? 0) - (b.createdAt?.seconds ?? 0));
}

/** Teacher/administrator confirms the person really asked: the request is then picked up by the reset script. @param {string} username */
export async function approveRequest(username) { await F.updateDoc(F.doc(db, "passwordResetRequests", username), { status: "approved" }); }

/** Declines/removes a request (also lets the learner ask again later). @param {string} username */
export async function dismissRequest(username) { await F.deleteDoc(F.doc(db, "passwordResetRequests", username)); }
