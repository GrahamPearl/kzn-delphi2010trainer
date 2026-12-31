/**
 * Core logic for scripts/process-reset-requests.mjs (kept free of firebase-admin imports so it can be unit-tested).
 * The caller injects the Admin SDK handles:  { auth, db, FieldValue }.
 */
import { randomInt } from "node:crypto";

export const EMAIL_DOMAIN = "inft.local";
/** Unambiguous characters only (no 0/O/1/l/I) so a temporary password can be read out or copied from a printout. */
const ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** @param {number} [length] @returns {string} cryptographically random temporary password */
export function makePassword(length = 10) { return Array.from({ length }, () => ALPHABET[randomInt(ALPHABET.length)]).join(""); }

/** RFC 4180 escaping + spreadsheet-formula neutralisation. @param {any} v @returns {string} */
export function csvField(v) {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Lists the open requests (pending and approved).
 * @param {{db:any}} deps @returns {Promise<{username:string, status:string, role:string, fullName:string, note:string, via:string}[]>}
 */
export async function listRequests({ db }) {
  const snap = await db.collection("passwordResetRequests").get();
  return snap.docs.map((d) => ({ username: d.id, ...d.data() })).sort((a, b) => (a.createdAt?.seconds ?? 0) - (b.createdAt?.seconds ?? 0));
}

/**
 * Issues a temporary password for every APPROVED request.
 *  - sets the password, signs the person out everywhere (revokes refresh tokens), forces a password change at next sign-in,
 *    removes the request and writes an audit-log entry; the password itself is returned only to the caller (never stored).
 *  - skips (and reports) requests whose account is missing, deactivated, or whose routing no longer matches the profile.
 * @param {{auth:any, db:any, FieldValue:any}} deps
 * @param {{dryRun?:boolean, only?:string[], now?:()=>Date}} [opts]
 * @returns {Promise<{username:string, status:"reset"|"would-reset"|"no-account"|"no-profile"|"deactivated"|"mismatch", displayName?:string, role?:string, className?:string, teacherName?:string, tempPassword?:string}[]>}
 */
export async function applyApproved({ auth, db, FieldValue }, { dryRun = false, only = [] } = {}) {
  const snap = await db.collection("passwordResetRequests").where("status", "==", "approved").get();
  const out = [];
  for (const d of snap.docs) {
    const req = d.data(), username = d.id;
    if (only.length && !only.includes(username)) continue;
    let user;
    try { user = await auth.getUserByEmail(`${username}@${EMAIL_DOMAIN}`); }
    catch (e) { if (e?.code === "auth/user-not-found") { out.push({ username, status: "no-account" }); continue; } throw e; }
    const profSnap = await db.doc(`users/${user.uid}`).get();
    if (!profSnap.exists) { out.push({ username, status: "no-profile" }); continue; }
    const p = profSnap.data();
    if (p.disabled) { out.push({ username, status: "deactivated", displayName: p.displayName }); continue; }
    if (p.role !== req.role || (p.role === "student" && p.teacherUid !== req.teacherUid)) { out.push({ username, status: "mismatch", displayName: p.displayName }); continue; }

    const cls = p.classId ? await db.doc(`classes/${p.classId}`).get() : null;
    const teacher = p.teacherUid ? await db.doc(`users/${p.teacherUid}`).get() : null;
    const row = { username, displayName: p.displayName, role: p.role, className: cls?.exists ? cls.data().name : "", teacherName: teacher?.exists ? teacher.data().displayName : "" };
    if (dryRun) { out.push({ ...row, status: "would-reset" }); continue; }

    const tempPassword = makePassword(p.role === "student" ? 10 : 12);
    await auth.updateUser(user.uid, { password: tempPassword });
    await auth.revokeRefreshTokens(user.uid);
    await db.doc(`users/${user.uid}`).update({ mustChangePassword: true, updatedAt: FieldValue.serverTimestamp() });
    await db.doc(`passwordResetRequests/${username}`).delete();
    await db.collection("auditLogs").add({ action: "password-reset-issued", actorUid: "admin-script", details: { username, uid: user.uid }, at: FieldValue.serverTimestamp() });
    out.push({ ...row, status: "reset", tempPassword });
  }
  return out;
}

/** CSV sheet for the teacher: only rows that were actually reset. @param {Awaited<ReturnType<typeof applyApproved>>} rows @returns {string} */
export function sheetCsv(rows) {
  const head = ["Class", "Learner", "Username", "Temporary password", "Teacher"];
  return [head, ...rows.filter((r) => r.status === "reset").map((r) => [r.className, r.displayName, r.username, r.tempPassword, r.teacherName])].map((r) => r.map(csvField).join(",")).join("\r\n") + "\r\n";
}
