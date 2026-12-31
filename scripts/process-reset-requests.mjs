#!/usr/bin/env node
/**
 * Issues temporary passwords for APPROVED password-reset requests (free plan: runs on an administrator's computer).
 *
 *   npm i firebase-admin
 *   export GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json     (Firebase console → Project settings → Service accounts)
 *   node scripts/process-reset-requests.mjs --list                  # see every open request
 *   node scripts/process-reset-requests.mjs --apply --dry-run       # show what WOULD be reset
 *   node scripts/process-reset-requests.mjs --apply                 # reset all approved requests
 *   node scripts/process-reset-requests.mjs --apply --only jdoe,asmith
 *
 * Output: a CSV sheet (class, learner, username, temporary password, teacher) saved next to where you run the script.
 * Give it to the teacher, then DELETE it — the passwords are not stored anywhere else. Each person must choose a new
 * password at their next sign-in, and any existing sessions are signed out.
 */
import { writeFileSync } from "node:fs";
import { listRequests, applyApproved, sheetCsv } from "./reset-lib.mjs";

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const value = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
if (!flag("--list") && !flag("--apply")) { console.log("Use --list, or --apply [--dry-run] [--only user1,user2]. See the comments at the top of this file."); process.exit(1); }

const admin = (await import("firebase-admin")).default;
admin.initializeApp({ credential: admin.credential.applicationDefault() });
const deps = { auth: admin.auth(), db: admin.firestore(), FieldValue: admin.firestore.FieldValue };

if (flag("--list")) {
  const rows = await listRequests(deps);
  if (!rows.length) console.log("No open requests.");
  for (const r of rows) console.log(`${r.status.padEnd(9)} ${r.username.padEnd(24)} ${r.role === "teacher" ? "STAFF  " : "learner"}  ${r.fullName}${r.note ? `  — "${r.note}"` : ""}`);
  process.exit(0);
}

const only = (value("--only") ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
const rows = await applyApproved(deps, { dryRun: flag("--dry-run"), only });
for (const r of rows) console.log(`${r.status.padEnd(12)} ${r.username}${r.displayName ? `  (${r.displayName})` : ""}`);
const done = rows.filter((r) => r.status === "reset");
if (done.length) {
  const file = `password-resets-${new Date().toISOString().replace(/[:T]/g, "-").slice(0, 16)}.csv`;
  writeFileSync(file, "\ufeff" + sheetCsv(rows), { mode: 0o600 });
  console.log(`\n${done.length} password(s) issued. Sheet saved to ${file}\nGive it to the teacher, then delete the file.`);
} else if (!flag("--dry-run")) console.log("\nNothing to reset (no approved requests, or all were skipped — see above).");
const skipped = rows.filter((r) => !["reset", "would-reset"].includes(r.status));
if (skipped.length) console.log(`${skipped.length} request(s) skipped: "no-account", "no-profile", "deactivated" or "mismatch" need a person to look at them.`);
