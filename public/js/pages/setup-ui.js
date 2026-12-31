/**
 * @file setup-ui.js
 * Page controller for setup.html — the first-run wizard that registers the FIRST administrator:
 *   1 create account (e-mail + strong password)  →  2 verify the e-mail address  →  3 organisation + setup code  →  4 done.
 * The page resumes automatically after a reload (or after the verification link is opened in another tab) by
 * looking at the Firebase sign-in state, and switches itself off once `config/setup` exists.
 */
import { auth, A } from "../firebase-config.js";
import {
  isFirebaseConfigured, isSetupComplete, createAdminAccount, resendVerification, refreshVerification, resumeSetup,
  discardAccount, leaveSetup, completeSetup, isEmail, slugify, isDistrictId, describeSetupError
} from "../setup-service.js";
import { checkPassword, REQUIREMENTS } from "../password-policy.js";

/** @param {string} id @returns {any} */
const $ = (id) => document.getElementById(id);
const STEPS = ["create", "verify", "org", "done"];
const RESEND_SECONDS = 60;

let pollTimer = 0, cooldownTimer = 0, finished = false, orgTouched = false;

/** Shows one wizard step and updates the stepper. @param {"create"|"verify"|"org"|"done"} step */
function show(step) {
  for (const s of STEPS) $(`step-${s}`).hidden = s !== step;
  $("wizard").hidden = false;
  $("stepper").querySelectorAll("li").forEach((li) => {
    const i = STEPS.indexOf(li.dataset.step);
    li.toggleAttribute("aria-current", li.dataset.step === step);
    if (li.dataset.step === step) li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current");
    li.classList.toggle("is-done", i < STEPS.indexOf(step));
  });
  if (step !== "verify") stopPolling();
  say(); info();
  const focus = { create: "c-name", verify: "btn-check", org: "o-district-name", done: "link-admin" }[step];
  $(focus)?.focus();
}

/** Error line. @param {string} [msg] */
function say(msg) { const n = $("setup-error"); n.textContent = msg ?? ""; n.hidden = !msg; }
/** Information line. @param {string} [msg] */
function info(msg) { const n = $("setup-info"); n.textContent = msg ?? ""; n.hidden = !msg; }

/** Disables a button while an async action runs. */
async function busy(btn, fn) {
  btn.disabled = true;
  try { return await fn(); } finally { btn.disabled = false; }
}

/* ───────────── step 1: account ───────────── */
function wireCreate() {
  $("pw-help").replaceChildren(...REQUIREMENTS.map((r) => Object.assign(document.createElement("li"), { textContent: r })));
  const update = () => {
    const rep = checkPassword($("c-pw").value, { email: $("c-email").value, name: $("c-name").value });
    $("pw-meter").value = rep.score; $("pw-label").textContent = $("c-pw").value ? rep.label : "Enter a password";
    $("pw-problems").replaceChildren(...($("c-pw").value ? rep.problems : []).map((p) => Object.assign(document.createElement("li"), { textContent: p })));
    return rep;
  };
  for (const id of ["c-pw", "c-email", "c-name"]) $(id).addEventListener("input", update);
  $("c-show").addEventListener("change", () => { for (const id of ["c-pw", "c-pw2"]) $(id).type = $("c-show").checked ? "text" : "password"; });
  for (const id of ["c-pw", "c-pw2", "r-pw"]) $(id).addEventListener("keydown", (e) => { $("caps-hint").hidden = !e.getModifierState?.("CapsLock"); });

  $("form-create").addEventListener("submit", async (e) => {
    e.preventDefault(); say();
    const name = $("c-name").value.trim(), email = $("c-email").value.trim();
    if (!name) return say("Enter your full name.");
    if (!isEmail(email)) return say("Enter a valid e-mail address.");
    const rep = update();
    if (!rep.ok) return say(rep.problems[0]);
    if ($("c-pw").value !== $("c-pw2").value) return say("The two passwords do not match.");
    await busy($("btn-create"), async () => {
      try { await createAdminAccount({ email, password: $("c-pw").value, displayName: name }); $("o-name").value = name; }
      catch (err) { say(err.message); }
      // the auth-state listener moves the wizard to step 2 once the account exists
    });
  });

  $("btn-show-resume").addEventListener("click", () => { $("form-create").hidden = true; $("form-resume").hidden = false; $("r-email").focus(); });
  $("btn-hide-resume").addEventListener("click", () => { $("form-resume").hidden = true; $("form-create").hidden = false; });
  $("form-resume").addEventListener("submit", async (e) => {
    e.preventDefault(); say();
    await busy($("btn-resume"), async () => { try { await resumeSetup($("r-email").value, $("r-pw").value); } catch (err) { say(err.message); } });
  });
}

/* ───────────── step 2: verify ───────────── */
function startPolling() {
  stopPolling();
  pollTimer = window.setInterval(checkVerified, 4000);
}
function stopPolling() { window.clearInterval(pollTimer); pollTimer = 0; }

async function checkVerified(manual = false) {
  try {
    const ok = await refreshVerification();
    if (ok) { stopPolling(); route(auth.currentUser); }
    else if (manual) $("verify-status").textContent = "Not verified yet. Open the link in the e-mail we sent (look in the spam folder too), then press the button again.";
  } catch (err) { if (manual) say(describeSetupError(err)); }
}

function wireVerify() {
  $("btn-check").addEventListener("click", () => busy($("btn-check"), () => checkVerified(true)));
  $("btn-resend").addEventListener("click", async () => {
    say();
    try { await resendVerification(); info("Verification e-mail sent again."); startCooldown(); } catch (err) { say(err.message); }
  });
  $("btn-different").addEventListener("click", async () => {
    if (!confirm("Delete this unfinished account and start again with a different e-mail address?")) return;
    try { await discardAccount(); } catch (err) { say(err.message); }
    $("c-email").value = ""; show("create");
  });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && !$("step-verify").hidden) checkVerified(false); });
}

function startCooldown() {
  const btn = $("btn-resend"); let left = RESEND_SECONDS;
  window.clearInterval(cooldownTimer); btn.disabled = true;
  const tick = () => { btn.textContent = left > 0 ? `Resend e-mail (${left}s)` : "Resend e-mail"; if (left-- <= 0) { window.clearInterval(cooldownTimer); btn.disabled = false; } };
  tick(); cooldownTimer = window.setInterval(tick, 1000);
}

/* ───────────── step 3: organisation ───────────── */
function wireOrg() {
  $("o-district-name").addEventListener("input", () => { if (!orgTouched) $("o-district-id").value = slugify($("o-district-name").value); });
  $("o-district-id").addEventListener("input", () => { orgTouched = true; });
  $("o-understand").addEventListener("change", () => { $("btn-finish").disabled = !$("o-understand").checked; });
  $("form-org").addEventListener("submit", async (e) => {
    e.preventDefault(); say();
    const districtId = $("o-district-id").value.trim().toLowerCase();
    if (!$("o-name").value.trim()) return say("Enter your full name.");
    if (!$("o-district-name").value.trim()) return say("Enter the district or organisation name.");
    if (!isDistrictId(districtId)) return say("District id: 2–30 characters, lower-case letters, digits and dashes.");
    await busy($("btn-finish"), async () => {
      try {
        await completeSetup({ displayName: $("o-name").value, districtId, districtName: $("o-district-name").value, setupCode: $("o-code").value });
        finished = true; show("done");
      } catch (err) { say(err.message); }
    });
  });
}

/* ───────────── routing from the Firebase sign-in state ───────────── */
/** @param {import("firebase/auth").User|null} user */
async function route(user) {
  if (finished) return;
  if (!user) {
    show("create");
    if (new URLSearchParams(location.search).has("verified")) info("If you verified your e-mail on another device, choose “Resume setup” and sign in with the e-mail and password you created.");
    return;
  }
  let verified = user.emailVerified;
  if (!verified) { try { verified = await refreshVerification(); } catch { /* offline: stay on the verify step */ } }
  if (!verified) {
    $("sent-to").textContent = user.email; show("verify"); startPolling(); startCooldown();
    return;
  }
  $("verified-email").textContent = user.email;
  show("org");
}

async function main() {
  if (!isFirebaseConfigured()) { $("panel-config").hidden = false; return; }
  let done;
  try { done = await isSetupComplete(); }
  catch (err) { say(`Could not reach Firebase: ${describeSetupError(err)} Check the configuration and your internet connection, then reload this page.`); return; }
  if (done) { $("panel-complete").hidden = false; return; }
  wireCreate(); wireVerify(); wireOrg();
  A.onAuthStateChanged(auth, (u) => route(u));
}

main().catch((e) => { console.error(e); say(e?.message ?? "Something went wrong."); });
