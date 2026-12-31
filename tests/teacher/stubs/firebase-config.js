// TEST STUB: in-memory Firestore with real where()/limit() filtering (no security rules — those are in tests/rules).
export const firebaseConfig = { apiKey: "k", authDomain: "d", projectId: "p", storageBucket: "b", messagingSenderId: "m", appId: "a" };
export const PINNED_SDK_VERSION = "test";
const store = (globalThis.__STORE ??= new Map());
const ts = () => { const d = new Date(); return { seconds: Math.floor(d / 1000), toDate: () => d }; };
export const auth = { currentUser: null }; const listeners = new Set();
export const A = {
  onAuthStateChanged(_a, cb) { listeners.add(cb); queueMicrotask(() => cb(auth.currentUser)); return () => listeners.delete(cb); },
  async signOut() { auth.currentUser = null; }, setPersistence() {}, browserSessionPersistence: "s", browserLocalPersistence: "l"
};
export const db = {};
const ref = (...p) => ({ path: p.join("/") });
export const F = {
  doc: (_d, ...p) => ref(...p), collection: (_d, ...p) => ref(...p), serverTimestamp: ts, where: (f, op, v) => ({ f, op, v }), limit: (n) => ({ limit: n }), orderBy: () => ({}),
  query: (col, ...cons) => ({ col, cons }),
  async getDoc(r) { const v = store.get(r.path); return { exists: () => v !== undefined, data: () => v, id: r.path.split("/").pop() }; },
  async getDocs(q) {
    const col = q.col.path; let rows = [...store].filter(([p]) => p.startsWith(col + "/") && !p.slice(col.length + 1).includes("/"));
    for (const c of q.cons) {
      if (c.f) rows = rows.filter(([, v]) => (c.op === "==" ? v[c.f] === c.v : c.op === "in" ? c.v.includes(v[c.f]) : c.op === "array-contains" ? (v[c.f] ?? []).includes(c.v) : true));
      else if (c.limit) rows = rows.slice(0, c.limit);
    }
    return { docs: rows.map(([p, v]) => ({ id: p.split("/").pop(), data: () => v })) };
  },
  async setDoc(r, d, opt) {
    // mirrors firestore.rules: a reset request can only be CREATED; overwriting an open one is refused
    if (r.path.startsWith("passwordResetRequests/") && store.has(r.path)) throw Object.assign(new Error("permission-denied"), { code: "permission-denied" }); store.set(r.path, opt?.merge ? { ...store.get(r.path), ...d } : d); },
  async updateDoc(r, d) { if (!store.has(r.path)) throw new Error("no such document"); store.set(r.path, { ...store.get(r.path), ...d }); },
  async deleteDoc(r) { store.delete(r.path); },
  async addDoc(r, d) { store.set(`${r.path}/auto${store.size}`, d); return { id: "x" }; },
  writeBatch() { const ops = []; return { set: (r, d) => ops.push(["set", r, d]), update: (r, d) => ops.push(["update", r, d]), delete: (r) => ops.push(["delete", r]),
    async commit() { for (const [k, r, d] of ops) { if (k === "set") store.set(r.path, d); else if (k === "update") store.set(r.path, { ...store.get(r.path), ...d }); else store.delete(r.path); } } }; }
};
export const getProvisionerAuth = () => auth;
