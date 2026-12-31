/**
 * @file auth-service.js
 * Username/password authentication, role guards, profile cache and account provisioning.
 *
 * Sign-in uses Firebase Email/Password Auth with a synthetic address `<username>@inft.local`.
 * Account creation (students by teachers, teachers by admins) goes through a SECONDARY
 * Firebase app so the creator's session is never replaced (spec §1.2).
 */
import { auth, db, A, F, getProvisionerAuth } from "./firebase-config.js";

/** Synthetic e-mail domain; never receives mail. */
export const EMAIL_DOMAIN = "inft.local";

/** Allowed username shape, e.g. `hillcrest.jdoe`. */
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,39}$/;

/**
 * Where learners land after login. student.html (module/quiz dashboard) is not built yet,
 * so learners go to the IDE task picker; change this to "student.html" once it exists.
 */
export const STUDENT_HOME = "ide.html";

/** @typedef {"student"|"teacher"|"district"|"admin"} Role */

/**
 * @typedef {Object} UserProfile
 * @property {string} uid
 * @property {string} username
 * @property {string} displayName
 * @property {Role} role
 * @property {string} [schoolId]
 * @property {string} [districtId]
 * @property {string} [classId]        Students only.
 * @property {string} [teacherUid]     Students only.
 * @property {boolean} [mustChangePassword]
 * @property {boolean} [disabled]
 */

/** @type {UserProfile|null} In-memory profile cache for the current session. */
let cachedProfile = null;

/**
 * Normalises a typed username (trim + lower-case).
 * @param {string} raw
 * @returns {string}
 */
export function normalizeUsername(raw) {
  return String(raw ?? "").trim().toLowerCase();
}

/**
 * Validates a (normalised) username.
 * @param {string} username
 * @returns {boolean}
 */
export function isValidUsername(username) {
  return USERNAME_RE.test(username);
}

/**
 * Converts a username to the synthetic Firebase Auth e-mail.
 * @param {string} username
 * @returns {string}
 * @throws {Error} If the username is malformed.
 */
export function usernameToEmail(username) {
  const u = normalizeUsername(username);
  if (!isValidUsername(u)) {
    throw new Error("Usernames are 3–40 characters: letters, digits, dot, dash or underscore.");
  }
  return `${u}@${EMAIL_DOMAIN}`;
}

/**
 * Generates a random temporary password from an unambiguous alphabet (no 0/O/1/l/I).
 * The value is shown ONCE to the teacher and is never written to Firestore.
 * @param {number} [length=10]
 * @returns {string}
 */
export function generateTempPassword(length = 10) {
  const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

/**
 * Loads `users/{uid}` and caches it.
 * @param {string} uid
 * @returns {Promise<UserProfile|null>}
 */
export async function loadProfile(uid) {
  const snap = await F.getDoc(F.doc(db, "users", uid));
  cachedProfile = snap.exists() ? /** @type {UserProfile} */ ({ uid, ...snap.data() }) : null;
  return cachedProfile;
}

/**
 * Returns the cached profile (null before sign-in).
 * @returns {UserProfile|null}
 */
export function getCachedProfile() {
  return cachedProfile;
}

/**
 * Page each role lands on after login.
 * @param {Role} role
 * @returns {string}
 */
export function homeFor(role) {
  switch (role) {
    case "teacher": return "teacher.html";
    case "district":
    case "admin": return "admin.html";
    default: return STUDENT_HOME;
  }
}

/**
 * Signs in with username + password and loads the profile.
 * Disabled accounts are signed straight back out.
 * @param {string} username
 * @param {string} password
 * @returns {Promise<UserProfile>}
 * @throws {Error} With a learner-friendly message.
 */
export async function login(username, password) {
  // Learners/teachers type a username (→ username@inft.local); the administrator signs in with their real e-mail address.
  const typed = String(username ?? "").trim();
  const email = typed.includes("@") ? typed.toLowerCase() : usernameToEmail(typed);
  let cred;
  try {
    // Shared lab PC (default): keep the session only for this browser tab, so the next learner never inherits it.
    const { isSharedPc } = await import("./local-store.js");
    await A.setPersistence(auth, isSharedPc() ? A.browserSessionPersistence : A.browserLocalPersistence);
    cred = await A.signInWithEmailAndPassword(auth, email, password);
  } catch (err) {
    throw new Error(friendlyAuthError(err));
  }
  const profile = await loadProfile(cred.user.uid);
  if (!profile) {
    await A.signOut(auth);
    throw new Error("Your account has no profile yet. Ask your teacher or administrator.");
  }
  if (profile.disabled) {
    await A.signOut(auth);
    throw new Error("This account has been disabled.");
  }
  return profile;
}

/**
 * Sends a password-reset e-mail. Only works for accounts with a REAL e-mail address (administrators);
 * learner/teacher accounts use synthetic @inft.local addresses and are reset by their teacher/administrator.
 * The answer is deliberately the same whether or not the account exists.
 * @param {string} email @returns {Promise<void>}
 */
export async function sendPasswordReset(email) {
  const e = String(email ?? "").trim().toLowerCase();
  if (!e.includes("@") || e.endsWith(`@${EMAIL_DOMAIN}`)) throw new Error("Enter the e-mail address of the administrator account.");
  try { await A.sendPasswordResetEmail(auth, e); }
  catch (err) { if (!/user-not-found|invalid-credential/.test(String(err?.code))) throw new Error(friendlyAuthError(err)); }
}

/** Signs out and clears the cache. @returns {Promise<void>} */
export async function logout() {
  cachedProfile = null;
  await A.signOut(auth);
}

/**
 * Sets a new password for the current user and clears `mustChangePassword`.
 * Firestore rules allow only displayName / mustChangePassword / updatedAt on self-updates.
 * @param {string} newPassword At least 8 characters.
 * @returns {Promise<void>}
 */
export async function changeOwnPassword(newPassword) {
  if (!auth.currentUser) throw new Error("Not signed in.");
  if (String(newPassword).length < 8) throw new Error("Use at least 8 characters.");
  try {
    await A.updatePassword(auth.currentUser, newPassword);
  } catch (err) {
    throw new Error(friendlyAuthError(err));
  }
  await F.updateDoc(F.doc(db, "users", auth.currentUser.uid), {
    mustChangePassword: false,
    updatedAt: F.serverTimestamp()
  });
  if (cachedProfile) cachedProfile.mustChangePassword = false;
}

/**
 * Resolves with the signed-in profile once Firebase restores the session.
 * Redirects to `index.html` when signed out, disabled, or in a role that is not allowed.
 * @param {Role[]} allowedRoles
 * @param {{redirect?: boolean}} [opts] Set `redirect:false` to reject instead of navigating.
 * @returns {Promise<UserProfile>}
 */
export function requireRole(allowedRoles, opts = {}) {
  const { redirect = true } = opts;
  return new Promise((resolve, reject) => {
    const unsub = A.onAuthStateChanged(auth, async (user) => {
      unsub();
      const fail = (msg, to) => {
        if (redirect) window.location.replace(to ?? "index.html");
        reject(new Error(msg));
      };
      if (!user) return fail("Please sign in.");
      const profile = cachedProfile?.uid === user.uid ? cachedProfile : await loadProfile(user.uid);
      if (!profile || profile.disabled) return fail("Account unavailable.");
      if (profile.mustChangePassword) return fail("Password change required.", "index.html?changePassword=1");
      if (!allowedRoles.includes(profile.role)) return fail("Not allowed.", homeFor(profile.role));
      resolve(profile);
    });
  });
}

/**
 * @typedef {Object} ProvisionInput
 * @property {string} username
 * @property {string} displayName
 * @property {string} [password]   Generated when omitted.
 */

/**
 * @typedef {Object} ProvisionResult
 * @property {string} username
 * @property {string} displayName
 * @property {string} [password]   Temporary password (show once, then discard).
 * @property {string} [uid]
 * @property {boolean} ok
 * @property {string} [error]
 */

/**
 * Creates ONE Firebase Auth account through the secondary app, signs the secondary app
 * out immediately, then returns the new uid. The primary session is untouched.
 * @param {string} username
 * @param {string} password
 * @returns {Promise<string>} New user's uid.
 */
async function createAuthUserViaSecondary(username, password) {
  const secondaryAuth = getProvisionerAuth();
  try {
    const cred = await A.createUserWithEmailAndPassword(secondaryAuth, usernameToEmail(username), password);
    return cred.user.uid;
  } finally {
    // Always drop the secondary session, even if creation threw half-way.
    await A.signOut(secondaryAuth).catch(() => {});
  }
}

/**
 * Routing record for the public "forgot password" page (`usernameIndex/{username}`): no names, only where a request goes.
 * @param {{role:"student"|"teacher", teacherUid:string|null, classId:string|null, schoolId:string|null, districtId:string}} r
 */
export function usernameIndexEntry(r) { return { ...r, updatedAt: F.serverTimestamp() }; }

/**
 * Teacher action: provisions one student account + `users/{uid}` profile.
 * The profile is written with the TEACHER's primary session so Firestore rules apply.
 * @param {ProvisionInput} input
 * @param {{classId:string}} ctx
 * @returns {Promise<ProvisionResult>}
 */
export async function provisionStudent(input, ctx) {
  const teacher = cachedProfile;
  if (!teacher || teacher.role !== "teacher") throw new Error("Only teachers can provision students.");
  const username = normalizeUsername(input.username);
  const password = input.password || generateTempPassword();
  const result = { username, displayName: input.displayName, password, ok: false };
  try {
    const uid = await createAuthUserViaSecondary(username, password);
    result.uid = uid;
    // One atomic batch: the profile AND the username routing entry used by the public "forgot password" page.
    const batch = F.writeBatch(db);
    batch.set(F.doc(db, "users", uid), {
      username,
      displayName: input.displayName,
      role: "student",
      schoolId: teacher.schoolId,
      districtId: teacher.districtId,
      teacherUid: teacher.uid,
      classId: ctx.classId,
      mustChangePassword: true,
      disabled: false,
      createdAt: F.serverTimestamp(),
      updatedAt: F.serverTimestamp()
    });
    batch.set(F.doc(db, "usernameIndex", username), usernameIndexEntry({ role: "student", teacherUid: teacher.uid, classId: ctx.classId, schoolId: teacher.schoolId, districtId: teacher.districtId }));
    await batch.commit();
    result.ok = true;
  } catch (err) {
    result.error = friendlyAuthError(err);
  }
  return result;
}

/**
 * Teacher action: provisions many students sequentially (avoids Auth rate-limit bursts).
 * @param {ProvisionInput[]} rows
 * @param {{classId:string}} ctx
 * @param {(done:number,total:number,last:ProvisionResult)=>void} [onProgress]
 * @returns {Promise<ProvisionResult[]>}
 */
export async function provisionStudents(rows, ctx, onProgress) {
  const out = [];
  for (const row of rows) {
    const res = await provisionStudent(row, ctx);
    out.push(res);
    onProgress?.(out.length, rows.length, res);
  }
  return out;
}

/**
 * Admin action: provisions a teacher (or district officer) account.
 * @param {ProvisionInput & {role?:"teacher"|"district", schoolId?:string, districtId:string}} input
 * @returns {Promise<ProvisionResult>}
 */
export async function provisionStaff(input) {
  const admin = cachedProfile;
  if (!admin || admin.role !== "admin") throw new Error("Only administrators can provision staff.");
  const role = input.role ?? "teacher";
  const username = normalizeUsername(input.username);
  const password = input.password || generateTempPassword(12);
  const result = { username, displayName: input.displayName, password, ok: false };
  try {
    const uid = await createAuthUserViaSecondary(username, password);
    result.uid = uid;
    const batch = F.writeBatch(db);
    batch.set(F.doc(db, "users", uid), {
      username,
      displayName: input.displayName,
      role,
      schoolId: input.schoolId ?? null,
      districtId: input.districtId,
      mustChangePassword: true,
      disabled: false,
      createdAt: F.serverTimestamp(),
      updatedAt: F.serverTimestamp()
    });
    // Staff reset requests have no teacher: they go to the administrator.
    batch.set(F.doc(db, "usernameIndex", username), usernameIndexEntry({ role: "teacher", teacherUid: null, classId: null, schoolId: input.schoolId ?? null, districtId: input.districtId }));
    await batch.commit();
    await logAudit("provision-" + role, { targetUid: uid, username });
    result.ok = true;
  } catch (err) {
    result.error = friendlyAuthError(err);
  }
  return result;
}

/**
 * Admin action: enables/disables an account at application level.
 * (The Auth account itself can only be disabled with the Admin SDK; every page guard
 * and `login()` honour `disabled`.)
 * @param {string} uid
 * @param {boolean} disabled
 * @returns {Promise<void>}
 */
export async function setAccountDisabled(uid, disabled) {
  await F.updateDoc(F.doc(db, "users", uid), { disabled, updatedAt: F.serverTimestamp() });
  await logAudit(disabled ? "disable-account" : "enable-account", { targetUid: uid });
}

/**
 * Appends an entry to `auditLogs` (admin only, append-only per firestore.rules).
 * Failures are swallowed so logging can never block the action itself — but are console-visible.
 * @param {string} action
 * @param {Object} [details]
 * @returns {Promise<void>}
 */
export async function logAudit(action, details = {}) {
  if (!auth.currentUser || cachedProfile?.role !== "admin") return;
  try {
    await F.addDoc(F.collection(db, "auditLogs"), {
      action, details, actorUid: auth.currentUser.uid, at: F.serverTimestamp()
    });
  } catch (err) {
    console.warn("audit log failed", err);
  }
}

/**
 * Maps Firebase error codes to messages a Grade 10 learner can act on.
 * @param {any} err
 * @returns {string}
 */
export function friendlyAuthError(err) {
  const code = err?.code ?? "";
  if (code.includes("invalid-credential") || code.includes("wrong-password") || code.includes("user-not-found"))
    return "Username or password is incorrect.";
  if (code.includes("email-already-in-use")) return "That username is already taken.";
  if (code.includes("weak-password")) return "Password is too weak (minimum 6 characters).";
  if (code.includes("too-many-requests")) return "Too many attempts. Wait a minute and try again.";
  if (code.includes("network")) return "Network problem. Check the school Wi-Fi and retry.";
  if (code.includes("requires-recent-login")) return "Please sign in again, then retry.";
  if (code.includes("permission-denied")) return "You do not have permission to do that.";
  return err?.message ?? "Something went wrong.";
}
