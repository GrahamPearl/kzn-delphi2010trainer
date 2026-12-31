// TEST STUB: in-memory Firebase Auth + Firestore. The batch-commit check below mirrors firestore.rules
// (verified e-mail, config/setup must not exist, admin profile + marker in ONE batch, optional setup code).
export const firebaseConfig = globalThis.__FB_CONFIG ?? { apiKey: "k", authDomain: "d", projectId: "p", storageBucket: "b", messagingSenderId: "m", appId: "a" };
export const PINNED_SDK_VERSION = "test";
const store = (globalThis.__STORE ??= new Map());
const users = (globalThis.__USERS ??= new Map());
const listeners = new Set();
const perm = () => Object.assign(new Error("permission-denied"), { code: "permission-denied" });
globalThis.__SENT ??= []; globalThis.__VERIFIED ??= new Set(); globalThis.__AUDIT ??= [];

export const auth = { currentUser: null };
const wrap = (rec) => ({ uid: rec.uid, email: rec.email, _rec: rec, get emailVerified() { return rec.emailVerified; },
  async reload() { if (globalThis.__VERIFIED.has(rec.email)) rec.emailVerified = true; }, async getIdToken() { return "token"; } });
const notify = () => { for (const cb of [...listeners]) cb(auth.currentUser); };

export const A = {
  async createUserWithEmailAndPassword(_a, email, pw) {
    if (users.has(email)) throw { code: "auth/email-already-in-use" };
    const rec = { uid: `uid${users.size + 1}`, email, password: pw, emailVerified: false }; users.set(email, rec);
    auth.currentUser = wrap(rec); queueMicrotask(notify); return { user: auth.currentUser };
  },
  async sendEmailVerification(user, settings) { globalThis.__SENT.push({ email: user.email, settings }); },
  onAuthStateChanged(_a, cb) { listeners.add(cb); queueMicrotask(() => cb(auth.currentUser)); return () => listeners.delete(cb); },
  async signInWithEmailAndPassword(_a, email, pw) { const r = users.get(email); if (!r || r.password !== pw) throw { code: "auth/invalid-credential" }; auth.currentUser = wrap(r); notify(); return { user: auth.currentUser }; },
  async signOut() { auth.currentUser = null; notify(); },
  async deleteUser(u) { users.delete(u.email); auth.currentUser = null; notify(); },
  async sendPasswordResetEmail() {}, async updatePassword() {}
};
export const db = {};
export const F = {
  doc: (_d, ...p) => ({ path: p.join("/") }), collection: (_d, ...p) => ({ path: p.join("/") }), serverTimestamp: () => "<ts>",
  async getDoc(ref) { const v = store.get(ref.path); return { exists: () => v !== undefined, data: () => v }; },
  async setDoc(ref, data) { const u = auth.currentUser; if (store.get(`users/${u?.uid}`)?.role !== "admin") throw perm(); store.set(ref.path, data); },
  async addDoc(ref, data) { globalThis.__AUDIT.push({ path: ref.path, ...data }); },
  async updateDoc() {},
  writeBatch() {
    const ops = new Map();
    return { set(ref, data) { ops.set(ref.path, data); },
      async commit() {
        const u = auth.currentUser;
        if (!u || store.has("config/setup") || !u._rec.emailVerified) throw perm();
        const me = ops.get(`users/${u.uid}`);
        if (!ops.has("config/setup") || !me || me.role !== "admin") throw perm();
        const gate = store.get("setupGate/secret");
        if (gate && ops.get(`setupClaims/${u.uid}`)?.token !== gate.token) throw perm();
        for (const [p, d] of ops) store.set(p, d);
      } };
  }
};
export const getProvisionerAuth = () => auth;
