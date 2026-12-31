#!/usr/bin/env node
/**
 * Uploads hidden tests (spec §4.2) from scripts/hidden-tests/*.json into Firestore `taskSecretTests/{taskId}`.
 * Uses the Admin SDK, which bypasses security rules — run it from a trusted machine only.
 *
 *   npm i firebase-admin
 *   export GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json
 *   node scripts/seed-secret-tests.mjs [--dry-run]
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const dir = join(dirname(fileURLToPath(import.meta.url)), "hidden-tests");
const dryRun = process.argv.includes("--dry-run");
const files = readdirSync(dir).filter((f) => f.endsWith(".json"));

/** Basic shape check so a typo never reaches production. */
function validate(doc, file) {
  const errs = [];
  if (!doc.taskId || `${doc.taskId}.json` !== file) errs.push("taskId must match the file name");
  if (!Array.isArray(doc.hiddenTests) || !doc.hiddenTests.length) errs.push("hiddenTests must be a non-empty array");
  for (const t of doc.hiddenTests ?? []) {
    if (!t.id || !Array.isArray(t.assertions) || !t.assertions.length) errs.push(`test ${t.id ?? "?"}: needs id and at least one assertion (trigger/inputs are optional; no trigger = design-time check)`);
    for (const a of t.assertions ?? []) if (!["equals", "equalsIgnoreCase", "notEquals", "contains", "regex", "linesCount"].includes(a.op)) errs.push(`test ${t.id}: unknown op ${a.op}`);
  }
  return errs;
}

let admin, db;
if (!dryRun) {
  admin = (await import("firebase-admin")).default;
  admin.initializeApp({ credential: admin.credential.applicationDefault() });
  db = admin.firestore();
}

let bad = 0;
for (const file of files) {
  const doc = JSON.parse(readFileSync(join(dir, file), "utf8"));
  const errs = validate(doc, file);
  if (errs.length) { bad++; console.error(`✗ ${file}\n  - ${errs.join("\n  - ")}`); continue; }
  if (dryRun) { console.log(`✓ ${file} (${doc.hiddenTests.length} tests) – dry run`); continue; }
  await db.collection("taskSecretTests").doc(doc.taskId).set({ ...doc, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
  console.log(`↑ uploaded ${doc.taskId} (${doc.hiddenTests.length} tests)`);
}
process.exit(bad ? 1 : 0);
