/**
 * @file local-store.js
 * Browser-local storage for in-progress work (IDE drafts). Code is NOT kept on the server while a task is being
 * worked on (design v2.1 §3): drafts live here for at most 7 days, namespaced by learner uid so people sharing a lab PC
 * never see each other's work. Falls back to memory when IndexedDB is unavailable (private mode, policy).
 */

export const LOCAL_DB = "inft-local-v1";
/** Maximum age of local data (design decision D7). */
export const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * @typedef {Object} DraftRecord
 * @property {string} uid @property {string} taskKey  @property {any} snapshot IDE snapshot {form, components, unitCode}.
 * @property {number} savedAt epoch ms. @property {boolean} [solved]
 */

/** In-memory implementation (also the test double). */
class MemoryStore {
  constructor() { this.persistent = false; /** @type {Map<string, DraftRecord>} */ this.m = new Map(); }
  key(uid, taskKey) { return `${uid}\u0000${taskKey}`; }
  async putDraft(uid, taskKey, snapshot, extra = {}) { this.m.set(this.key(uid, taskKey), { uid, taskKey, snapshot, savedAt: Date.now(), ...extra }); }
  async getDraft(uid, taskKey) { return this.m.get(this.key(uid, taskKey)) ?? null; }
  async listDrafts(uid) { return [...this.m.values()].filter((r) => r.uid === uid); }
  async deleteDraft(uid, taskKey) { this.m.delete(this.key(uid, taskKey)); }
  async clearUser(uid) { for (const [k, r] of [...this.m]) if (r.uid === uid) this.m.delete(k); }
  async purgeOlderThan(ms = MAX_AGE_MS, now = Date.now()) { let n = 0; for (const [k, r] of [...this.m]) if (now - r.savedAt > ms) { this.m.delete(k); n++; } return n; }
}

/** IndexedDB implementation. */
class IdbStore {
  /** @param {IDBDatabase} db */
  constructor(db) { this.persistent = true; this.db = db; }
  /** Runs one request in a transaction. @template T @param {"readonly"|"readwrite"} mode @param {(s:IDBObjectStore)=>IDBRequest<T>|void} fn @returns {Promise<T>} */
  tx(mode, fn) {
    return new Promise((resolve, reject) => {
      const t = this.db.transaction("drafts", mode), req = fn(t.objectStore("drafts"));
      t.oncomplete = () => resolve(/** @type {any} */ (req)?.result); t.onerror = () => reject(t.error); t.onabort = () => reject(t.error);
    });
  }
  async putDraft(uid, taskKey, snapshot, extra = {}) { await this.tx("readwrite", (s) => s.put({ uid, taskKey, snapshot, savedAt: Date.now(), ...extra })); }
  async getDraft(uid, taskKey) { return (await this.tx("readonly", (s) => s.get([uid, taskKey]))) ?? null; }
  async listDrafts(uid) { return this.tx("readonly", (s) => s.index("byUid").getAll(uid)); }
  async deleteDraft(uid, taskKey) { await this.tx("readwrite", (s) => s.delete([uid, taskKey])); }
  async clearUser(uid) { const all = await this.listDrafts(uid); await Promise.all(all.map((r) => this.deleteDraft(r.uid, r.taskKey))); }
  async purgeOlderThan(ms = MAX_AGE_MS, now = Date.now()) {
    const all = await this.tx("readonly", (s) => s.getAll()); const old = all.filter((r) => now - r.savedAt > ms);
    await Promise.all(old.map((r) => this.deleteDraft(r.uid, r.taskKey))); return old.length;
  }
}

/** @type {Promise<MemoryStore|IdbStore>|null} */
let opened = null;

/**
 * Opens the local store (once) and purges anything older than 7 days.
 * @returns {Promise<MemoryStore|IdbStore>}
 */
export function openLocalStore() {
  opened ??= (async () => {
    let store;
    try {
      if (typeof indexedDB === "undefined") throw new Error("no IndexedDB");
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open(LOCAL_DB, 1);
        req.onupgradeneeded = () => { const s = req.result.createObjectStore("drafts", { keyPath: ["uid", "taskKey"] }); s.createIndex("byUid", "uid"); };
        req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); req.onblocked = () => reject(new Error("blocked"));
      });
      store = new IdbStore(/** @type {IDBDatabase} */ (db));
    } catch { store = new MemoryStore(); }
    try { await store.purgeOlderThan(); } catch { /* purge is best effort */ }
    return store;
  })();
  return opened;
}

/** Test helper: forget the opened store. */
export function _resetLocalStore() { opened = null; }

/** Is "shared computer" mode on? Default ON (lab PCs). */
export function isSharedPc() { try { return localStorage.getItem("inft-shared-pc") !== "0"; } catch { return true; } }
/** @param {boolean} on */
export function setSharedPc(on) { try { localStorage.setItem("inft-shared-pc", on ? "1" : "0"); } catch { /* storage blocked */ } }
