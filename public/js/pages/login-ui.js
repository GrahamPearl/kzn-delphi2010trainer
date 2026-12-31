/**
 * @file login-ui.js
 * Login portal controller (index.html): username/password sign-in and the forced
 * first-login password change (`mustChangePassword`).
 */
import { auth, A } from "../firebase-config.js";
import { login, changeOwnPassword, homeFor, loadProfile, getCachedProfile, sendPasswordReset } from "../auth-service.js";
import { isSetupComplete, isFirebaseConfigured } from "../setup-service.js";
import { isSharedPc, setSharedPc } from "../local-store.js";

const $ = (id) => document.getElementById(id);

/** Shows/clears an error line. @param {string} id @param {string} [msg] */
function showError(id, msg) { const n = $(id); n.textContent = msg ?? ""; n.hidden = !msg; }

function showChangeForm() { $("login-form").hidden = true; $("change-form").hidden = false; $("new-password").focus(); }

$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  showError("login-error");
  const btn = $("btn-login"); btn.disabled = true;
  try {
    const profile = await login($("username").value, $("password").value);
    if (profile.mustChangePassword) showChangeForm();
    else location.href = homeFor(profile.role);
  } catch (err) { showError("login-error", err.message); }
  finally { btn.disabled = false; }
});

$("change-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  showError("change-error");
  if ($("new-password").value !== $("new-password2").value) return showError("change-error", "The two passwords do not match.");
  try {
    await changeOwnPassword($("new-password").value);
    location.href = homeFor(getCachedProfile().role);
  } catch (err) { showError("change-error", err.message); }
});

// Arrived via a page guard because a password change is still required.
if (new URLSearchParams(location.search).has("changePassword")) {
  const unsub = A.onAuthStateChanged(auth, async (user) => { unsub(); if (user && await loadProfile(user.uid)) showChangeForm(); });
}

// Administrators sign in with their e-mail address, so a reset link is only offered when an e-mail is typed.
$("username").addEventListener("input", () => { $("reset-row").hidden = !$("username").value.includes("@"); });
$("btn-reset").addEventListener("click", async () => {
  showError("login-error");
  try {
    await sendPasswordReset($("username").value);
    const n = $("login-info"); n.textContent = "If that administrator account exists, a reset link has been e-mailed. Check the spam folder too."; n.hidden = false;
  } catch (err) { showError("login-error", err.message); }
});

// Before the first administrator exists, point to the setup wizard.
if (isFirebaseConfigured()) isSetupComplete().then((done) => { $("setup-link").hidden = done; }).catch(() => {});
else $("setup-link").hidden = false;

// Shared lab computers (default): the sign-in lasts only for this tab and unfinished local work is cleared on sign-out.
$("shared-pc").checked = isSharedPc();
$("shared-pc").addEventListener("change", () => setSharedPc($("shared-pc").checked));
