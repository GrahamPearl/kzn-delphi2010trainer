/**
 * @file setup-service.js
 * First-run bootstrap: creates the FIRST administrator with a verified e-mail address.
 *
 * Flow (see setup.html):  create account (e-mail + password)  →  Firebase sends a verification e-mail  →
 * the person opens the link  →  organisation details (+ optional setup code)  →  one atomic batch writes
 * `users/{uid}` (role admin) and the marker `config/setup`.
 *
 * Why it is safe: firestore.rules only allow an admin profile to be created by its owner when (a) `config/setup`
 * does not exist yet, (b) the batch creates it in the same commit, (c) the account's e-mail is verified, and
 * (d) the deployer's setup code matches, if one was created with scripts/create-setup-code.mjs. After the marker
 * exists nobody can use this path again.
 */
import { auth, db, A, F, firebaseConfig } from "./firebase-config.js";
import { loadProfile, logAudit, friendlyAuthError, EMAIL_DOMAIN } from "./auth-service.js";
import { checkPassword } from "./password-policy.js";

/** @returns {boolean} False while firebase-config.js still contains the REPLACE_ME placeholders. */
export function isFirebaseConfigured() {
  return !Object.values(firebaseConfig).some((v) => String(v).includes("REPLACE_ME"));
}

/** Rough e-mail shape check (the real check is the verification e-mail). @param {string} e */
export const isEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(e).trim());

/** Lower-case slug for district ids. @param {string} s @returns {string} */
export function slugify(s) {
  return String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30);
}
/** Valid district id? @param {string} id */
export const isDistrictId = (id) => /^[a-z0-9][a-z0-9-]{1,29}$/.test(id);

/**
 * Has first-run setup already been completed? (`config/setup` is world-readable and holds no secrets.)
 * @returns {Promise<boolean>}
 * @throws {Error} When Firestore cannot be reached.
 */
export async function isSetupComplete() {
  const snap = await F.getDoc(F.doc(db, "config", "setup"));
  return snap.exists();
}

/** Where the verification e-mail should send the person afterwards. @returns {string} */
export function continueUrl() { return `${location.origin}${location.pathname}?verified=1`; }

/**
 * Step 1: create the Auth account with a REAL e-mail address and send the verification e-mail.
 * @param {{email:string, password:string, displayName:string}} input
 * @returns {Promise<void>}
 * @throws {Error} Learner-friendly message.
 */
export async function createAdminAccount({ email, password, displayName }) {
  const report = checkPassword(password, { email, name: displayName });
  if (!isEmail(email)) throw new Error("Enter a valid e-mail address.");
  if (!report.ok) throw new Error(report.problems[0]);
  try {
    const cred = await A.createUserWithEmailAndPassword(auth, email.trim(), password);
    await A.sendEmailVerification(cred.user, { url: continueUrl(), handleCodeInApp: false });
  } catch (err) { throw new Error(describeSetupError(err)); }
}

/** Sends the verification e-mail again. @returns {Promise<void>} */
export async function resendVerification() {
  if (!auth.currentUser) throw new Error("Sign in again to resend the e-mail.");
  try { await A.sendEmailVerification(auth.currentUser, { url: continueUrl(), handleCodeInApp: false }); }
  catch (err) { throw new Error(describeSetupError(err)); }
}

/**
 * Re-reads the account from Firebase and refreshes the ID token so rules see `email_verified == true`.
 * @returns {Promise<boolean>} true once the e-mail address is verified.
 */
export async function refreshVerification() {
  const u = auth.currentUser;
  if (!u) return false;
  await u.reload();
  if (u.emailVerified) await u.getIdToken(true);
  return u.emailVerified;
}

/** Resume an interrupted setup by signing in with the e-mail and password chosen earlier. @param {string} email @param {string} password */
export async function resumeSetup(email, password) {
  try { await A.signInWithEmailAndPassword(auth, email.trim(), password); }
  catch (err) { throw new Error(describeSetupError(err)); }
}

/**
 * Deletes the half-created account so a different e-mail can be used (Firebase allows this for a recent sign-in).
 * @returns {Promise<void>}
 */
export async function discardAccount() {
  const u = auth.currentUser;
  if (!u) return;
  try { await A.deleteUser(u); }
  catch (err) { await A.signOut(auth); if (!String(err?.code).includes("requires-recent-login")) throw new Error(describeSetupError(err)); }
}

/** Abandon setup on this device. @returns {Promise<void>} */
export async function leaveSetup() { await A.signOut(auth); }

/**
 * Final step: atomically create the admin profile and the setup marker.
 * @param {{displayName:string, districtId:string, districtName:string, setupCode?:string}} input
 * @returns {Promise<void>}
 */
export async function completeSetup({ displayName, districtId, districtName, setupCode }) {
  const user = auth.currentUser;
  if (!user) throw new Error("You are signed out. Choose “Resume setup” and sign in again.");
  if (!user.emailVerified) throw new Error("Verify your e-mail address first.");
  if (!displayName.trim()) throw new Error("Enter your full name.");
  if (!isDistrictId(districtId)) throw new Error("District id: 2–30 characters, lower-case letters, digits and dashes.");
  await user.getIdToken(true); // make sure rules see the verified e-mail

  const email = String(user.email).toLowerCase();
  const batch = F.writeBatch(db);
  batch.set(F.doc(db, "users", user.uid), {
    username: email, email, displayName: displayName.trim(), role: "admin", districtId, schoolId: null,
    mustChangePassword: false, disabled: false, createdAt: F.serverTimestamp(), updatedAt: F.serverTimestamp()
  });
  batch.set(F.doc(db, "config", "setup"), { completedAt: F.serverTimestamp(), version: 1 });
  if (setupCode?.trim()) batch.set(F.doc(db, "setupClaims", user.uid), { token: setupCode.trim(), createdAt: F.serverTimestamp() });
  try { await batch.commit(); }
  catch (err) { throw new Error(await explainCommitFailure(err, user)); }

  // Best effort now that this account is an administrator: defaults + audit entry. Failure here never undoes setup.
  try {
    await loadProfile(user.uid);
    await F.setDoc(F.doc(db, "config", "retention"), { marksDays: 183, reviewDays: 7, pinMaxDays: 183, updatedAt: F.serverTimestamp() });
    await F.setDoc(F.doc(db, "config", "organisation"), { districtId, districtName: districtName.trim() || districtId, updatedAt: F.serverTimestamp() });
    await logAudit("setup-complete", { districtId });
  } catch (err) { console.warn("post-setup defaults failed", err); }
}

/** Works out WHY the setup commit was refused, to give the person a useful instruction. */
async function explainCommitFailure(err, user) {
  if (!String(err?.code).includes("permission-denied")) return describeSetupError(err);
  try { if (await isSetupComplete()) return "Setup was already completed by someone else. Go to the sign-in page."; } catch { /* offline */ }
  if (!user.emailVerified) return "Your e-mail address is not verified yet.";
  return "Setup was refused. If the person who deployed this site created a setup code, enter it exactly; otherwise ask them to create one with scripts/create-setup-code.mjs.";
}

/** Friendly text for Auth/Firestore errors seen during setup. @param {any} err @returns {string} */
export function describeSetupError(err) {
  const code = String(err?.code ?? "");
  if (code.includes("email-already-in-use")) return "That e-mail already has an account. If you started setup earlier, choose “Resume setup” and sign in with your password.";
  if (code.includes("invalid-email")) return "That e-mail address is not valid.";
  if (code.includes("weak-password")) return "Firebase rejected the password as too weak. Use a longer one.";
  if (code.includes("operation-not-allowed")) return "E-mail/password sign-in is switched off. In the Firebase console open Authentication → Sign-in method and enable Email/Password.";
  if (code.includes("unauthorized-continue-uri") || code.includes("invalid-continue-uri")) return "This web address is not an authorised domain. In the Firebase console open Authentication → Settings → Authorized domains and add it.";
  if (code.includes("too-many-requests")) return "Too many attempts. Wait a few minutes before trying again.";
  if (code.includes("network-request-failed")) return "No network connection. Check the internet and try again.";
  if (code.includes("invalid-credential") || code.includes("wrong-password") || code.includes("user-not-found")) return "E-mail or password is incorrect.";
  return friendlyAuthError(err);
}

export { EMAIL_DOMAIN };
