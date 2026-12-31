/**
 * @file reset-request-ui.js
 * Public "forgot your password?" page. Files a request for the learner's teacher to approve; the page shows the SAME
 * confirmation whether or not the username exists, so it cannot be used to find out who has an account.
 * Abuse limits: honeypot field, a 60-second cooldown per browser, one open request per username (enforced by the rules).
 */
import { submitLearnerRequest } from "../reset-service.js";
import { isFirebaseConfigured } from "../setup-service.js";

const $ = (id) => document.getElementById(id);
const COOLDOWN_MS = 60000, KEY = "inft-reset-last";

function showDone() { $("reset-form").hidden = true; $("reset-done").hidden = false; }
function err(msg) { const n = $("rq-error"); n.textContent = msg ?? ""; n.hidden = !msg; }

$("reset-form").addEventListener("submit", async (e) => {
  e.preventDefault(); err();
  if ($("rq-website").value) return showDone();                       // honeypot filled in: pretend success
  try { const last = Number(localStorage.getItem(KEY) ?? 0); if (Date.now() - last < COOLDOWN_MS) return err("Please wait a minute before asking again."); } catch { /* storage blocked */ }
  if (!isFirebaseConfigured()) return err("This site is not set up yet.");
  const btn = $("btn-request"); btn.disabled = true;
  try {
    await submitLearnerRequest({ username: $("rq-username").value, fullName: $("rq-name").value, note: $("rq-note").value });
    try { localStorage.setItem(KEY, String(Date.now())); } catch { /* ignore */ }
    showDone();                                                       // identical outcome for sent / unknown / duplicate
  } catch (ex) { err(ex.message || "Something went wrong. Try again later."); }
  finally { btn.disabled = false; }
});
