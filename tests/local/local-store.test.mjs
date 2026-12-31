// Run via tests/local/run.sh (installs fake-indexeddb). Exercises BOTH the IndexedDB and the in-memory store.
import "fake-indexeddb/auto";
import { openLocalStore, _resetLocalStore, MAX_AGE_MS } from "./public/js/local-store.js";
let fail = 0; const ok = (n, c, x = "") => { if (!c) { fail++; console.log("FAIL", n, x); } else console.log("ok  ", n); };
const snap = { form: { name: "F" }, components: [], unitCode: "unit U;" };

let s = await openLocalStore();
ok("IndexedDB store is used when available", s.persistent === true);
await s.putDraft("u1", "t1", snap); await s.putDraft("u1", "t2", { ...snap, unitCode: "two" }); await s.putDraft("u2", "t1", { ...snap, unitCode: "other learner" }, { solved: true });
ok("get returns the stored snapshot", (await s.getDraft("u1", "t2")).snapshot.unitCode === "two");
ok("drafts are namespaced by learner", (await s.getDraft("u2", "t1")).snapshot.unitCode === "other learner" && (await s.listDrafts("u1")).length === 2);
ok("missing draft is null", (await s.getDraft("u1", "nope")) === null);
await s.deleteDraft("u1", "t1"); ok("delete removes one draft", (await s.listDrafts("u1")).length === 1);
const week = MAX_AGE_MS; const removed = await s.purgeOlderThan(week, Date.now() + week + 1000);
ok("purge removes everything older than 7 days", removed === 2 && (await s.listDrafts("u2")).length === 0);
await s.putDraft("u1", "t9", snap); await s.putDraft("u2", "t9", snap); await s.clearUser("u1");
ok("clearUser wipes only that learner (shared-PC logout)", (await s.listDrafts("u1")).length === 0 && (await s.listDrafts("u2")).length === 1);

// memory fallback
delete globalThis.indexedDB; delete globalThis.IDBKeyRange; _resetLocalStore();
s = await openLocalStore(); ok("falls back to memory without IndexedDB", s.persistent === false);
await s.putDraft("u1", "t1", snap); ok("memory store round-trips", (await s.getDraft("u1", "t1")).snapshot.unitCode === "unit U;");
await s.clearUser("u1"); ok("memory clearUser", (await s.listDrafts("u1")).length === 0);
process.exit(fail ? 1 : 0);
