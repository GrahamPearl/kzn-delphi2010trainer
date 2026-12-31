// Run: node tests/reset-script.test.mjs — logic of scripts/process-reset-requests.mjs with fake Admin SDK objects.
import { applyApproved, listRequests, makePassword, sheetCsv, csvField } from "../scripts/reset-lib.mjs";
let fail = 0; const ok = (n, c, x = "") => { if (!c) { fail++; console.log("FAIL", n, x); } else console.log("ok  ", n); };

/** Minimal fake of the Admin SDK handles. */
function world() {
  const store = new Map(), authUsers = new Map(), log = { updated: [], revoked: [], deleted: [], audit: [] };
  const docRef = (path) => ({ path, async get() { const v = store.get(path); return { exists: v !== undefined, data: () => v }; }, async update(p) { store.set(path, { ...store.get(path), ...p }); log.updated.push(path); }, async delete() { store.delete(path); log.deleted.push(path); } });
  const db = { doc: docRef,
    collection: (name) => ({ async add(d) { log.audit.push(d); },
      async get() { return { docs: [...store].filter(([p]) => p.startsWith(name + "/")).map(([p, v]) => ({ id: p.slice(name.length + 1), data: () => v })) }; },
      where: (f, _op, val) => ({ async get() { return { docs: [...store].filter(([p, v]) => p.startsWith(name + "/") && v[f] === val).map(([p, v]) => ({ id: p.slice(name.length + 1), data: () => v })) }; } }) }) };
  const auth = { async getUserByEmail(e) { const u = authUsers.get(e); if (!u) throw Object.assign(new Error("nf"), { code: "auth/user-not-found" }); return u; },
    async updateUser(uid, p) { const u = [...authUsers.values()].find((x) => x.uid === uid); u.password = p.password; }, async revokeRefreshTokens(uid) { log.revoked.push(uid); } };
  const addUser = (username, uid, profile) => { authUsers.set(`${username}@inft.local`, { uid, password: "old" }); store.set(`users/${uid}`, profile); };
  return { store, authUsers, db, auth, log, addUser, FieldValue: { serverTimestamp: () => "<ts>" } };
}
const T = (over = {}) => ({ status: "approved", role: "student", teacherUid: "t1", classId: "c1", fullName: "Thandi M", ...over });

const w = world();
w.store.set("users/t1", { displayName: "Mr Naidoo", role: "teacher" }); w.store.set("classes/c1", { name: "10A INFT" });
w.addUser("tm", "u1", { displayName: "Thandi Mokoena", role: "student", teacherUid: "t1", classId: "c1" });
w.addUser("sd", "u2", { displayName: "Sipho Dlamini", role: "student", teacherUid: "t1", classId: "c1", disabled: true });
w.addUser("ot", "u3", { displayName: "Other", role: "student", teacherUid: "SOMEONE-ELSE", classId: "c1" });
w.addUser("stf", "u4", { displayName: "Ms Staff", role: "teacher" });
w.store.set("passwordResetRequests/tm", T()); w.store.set("passwordResetRequests/sd", T({ fullName: "Sipho" })); w.store.set("passwordResetRequests/ot", T());
w.store.set("passwordResetRequests/ghost", T()); w.store.set("passwordResetRequests/pend", T({ status: "pending" })); w.store.set("passwordResetRequests/stf", T({ role: "teacher", teacherUid: null }));

const dry = await applyApproved(w, { dryRun: true });
ok("dry run changes nothing and shows who would be reset", dry.filter((r) => r.status === "would-reset").length === 2 && w.log.updated.length === 0 && w.authUsers.get("tm@inft.local").password === "old");
const rows = await applyApproved(w);
const by = Object.fromEntries(rows.map((r) => [r.username, r]));
ok("approved learner is reset with a random temporary password", by.tm.status === "reset" && by.tm.tempPassword.length === 10 && w.authUsers.get("tm@inft.local").password === by.tm.tempPassword);
ok("staff request gets a longer password", by.stf.status === "reset" && by.stf.tempPassword.length === 12);
ok("existing sessions are revoked and a password change is forced", w.log.revoked.includes("u1") && w.store.get("users/u1").mustChangePassword === true);
ok("the processed request is removed and audited", !w.store.has("passwordResetRequests/tm") && w.log.audit.some((a) => a.action === "password-reset-issued" && a.details.username === "tm"));
ok("PENDING requests are never processed", !by.pend && w.store.has("passwordResetRequests/pend"));
ok("deactivated learner is skipped and left for a person", by.sd.status === "deactivated" && w.store.has("passwordResetRequests/sd") && w.authUsers.get("sd@inft.local").password === "old");
ok("routing mismatch (learner moved to another teacher) is skipped", by.ot.status === "mismatch" && w.authUsers.get("ot@inft.local").password === "old");
ok("request with no account is reported", by.ghost.status === "no-account");
ok("sheet carries class, learner, username, password and teacher", sheetCsv(rows).includes("10A INFT,Thandi Mokoena,tm," + by.tm.tempPassword + ",Mr Naidoo") && !sheetCsv(rows).includes("Sipho"));
ok("--only limits the run", (await applyApproved(world(), { only: ["nobody"] })).length === 0);
ok("list shows open requests", (await listRequests(w)).some((r) => r.username === "pend"));
ok("passwords avoid look-alike characters", Array.from({ length: 200 }, () => makePassword()).every((p) => !/[0O1lI]/.test(p)));
ok("CSV neutralises formula injection", csvField("=HYPERLINK(1)") === "'=HYPERLINK(1)" && csvField('a,"b"') === '"a,""b"""');
process.exit(fail ? 1 : 0);
