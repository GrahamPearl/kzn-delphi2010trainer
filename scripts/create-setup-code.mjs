#!/usr/bin/env node
/**
 * Creates (or replaces) the one-time SETUP CODE that protects first-run administrator registration.
 * Run it ONCE, right after the first deploy and BEFORE sharing the web address with anyone.
 * The person completing public/setup.html must type this code; without it, whoever opens the page first could
 * register as administrator. The code is stored in `setupGate/secret`, which no browser can read.
 *
 *   npm i firebase-admin
 *   export GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json
 *   node scripts/create-setup-code.mjs            # prints a random code
 *   node scripts/create-setup-code.mjs --code "my-own-code-2026"
 *   node scripts/create-setup-code.mjs --remove   # delete the gate (anyone can then register — only for local testing)
 *
 * After setup is complete the gate has no further effect (config/setup is immutable) and may be deleted.
 */
import { randomInt } from "node:crypto";

const args = process.argv.slice(2);
const arg = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const admin = (await import("firebase-admin")).default;
admin.initializeApp({ credential: admin.credential.applicationDefault() });
const ref = admin.firestore().collection("setupGate").doc("secret");

if (args.includes("--remove")) { await ref.delete(); console.log("Setup gate removed. Anyone who opens setup.html first can become administrator."); process.exit(0); }

// Unambiguous alphabet (no 0/O/1/I/l), 4 groups of 4.
const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const random = () => Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join("")).join("-");
const code = arg("--code") ?? random();
if (code.length < 8) { console.error("Use a code of at least 8 characters."); process.exit(1); }
await ref.set({ token: code, createdAt: admin.firestore.FieldValue.serverTimestamp() });
console.log(`\nSetup code created:\n\n    ${code}\n\nGive it only to the person who will register the first administrator.\n`);
