import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
const read = (f) => readFileSync(new URL(`./public/${f}`, import.meta.url), "utf8").replace(/<script[\s\S]*?<\/script>/g, "");
const boot = (file, url) => {
  const w = new JSDOM(read(file), { url, pretendToBeVisual: true }).window;
  for (const k of ["window", "document", "HTMLElement", "Element", "HTMLInputElement", "Event", "MouseEvent", "location", "localStorage"]) Object.defineProperty(globalThis, k, { value: k === "window" ? w : w[k], configurable: true, writable: true });
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; }; w.HTMLDialogElement.prototype.close = function () { this.open = false; };
  globalThis.confirm = w.confirm = () => (globalThis.__CONFIRM ?? true); return w;
};
// the page loads task packs with fetch("data/tasks/…"); serve them from disk
globalThis.fetch = async (path) => ({ ok: true, json: async () => JSON.parse(readFileSync(new URL(`./public/${path}`, import.meta.url), "utf8")) });
let fail = 0; const ok = (n, c, x = "") => { if (!c) { fail++; console.log("FAIL", n, x); } else console.log("ok  ", n); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (cond, ms = 2500) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (cond()) return true; await sleep(25); } return false; };

// ── seed
const S = (globalThis.__STORE = new Map());
const base = { schoolId: "s1", districtId: "d1" };
S.set("users/t1", { role: "teacher", displayName: "Mr Naidoo", username: "naidoo", ...base });
S.set("classes/c1", { name: "10A INFT", grade: 10, teacherUid: "t1", ...base }); S.set("classes/c2", { name: "10B INFT", grade: 10, teacherUid: "t1", ...base });
const learner = (uid, username, name, classId, extra = {}) => { S.set(`users/${uid}`, { role: "student", username, displayName: name, classId, teacherUid: "t1", mustChangePassword: false, disabled: false, ...base, ...extra }); S.set(`usernameIndex/${username}`, { role: "student", teacherUid: "t1", classId, ...base }); };
learner("u1", "tmk", "Thandi Mokoena", "c1"); learner("u2", "sdl", "Sipho Dlamini", "c1");
const { auth } = await import("./public/js/firebase-config.js"); auth.currentUser = { uid: "t1", email: "naidoo@inft.local" };

let w = boot("teacher.html", "http://localhost/teacher.html"); const $ = (id) => w.document.getElementById(id);
const click = (el) => el.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
const btn = (scope, text) => [...scope.querySelectorAll("button")].find((b) => b.textContent === text);
const rows = () => [...$("roster-body").querySelectorAll("tr")].map((r) => r.firstElementChild.textContent);
await import("./public/js/pages/teacher-ui.js");
await until(() => $("roster-body").children.length > 0);
ok("class list and roster load", $("class-select").options.length === 2 && rows().join() === "Sipho Dlamini,Thandi Mokoena");

// ── rename class
click($("btn-rename-class")); ok("rename form opens with the current name", !$("rename-form").hidden && $("rename-input").value === "10A INFT");
$("rename-input").value = "10A Information Technology"; $("rename-form").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
ok("class renamed", await until(() => S.get("classes/c1").name === "10A Information Technology" && $("class-select").options[0].textContent.startsWith("10A Information")));
$("rename-input").value = "   "; click($("btn-rename-class")); $("rename-input").value = "  "; $("rename-form").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true })); await sleep(40);
ok("blank class name refused", S.get("classes/c1").name === "10A Information Technology" && $("class-msg").textContent.includes("Enter a class name"));

// ── archive / restore class
$("class-select").value = "c2"; $("class-select").dispatchEvent(new w.Event("change")); await sleep(40);
click($("btn-archive-class")); await until(() => S.get("classes/c2").archived === true && [...$("class-select").options].every((o) => !o.textContent.includes("10B")));
ok("archived class disappears from the list but is kept", S.get("classes/c2").archived === true && [...$("class-select").options].every((o) => !o.textContent.includes("10B")));
$("chk-archived").checked = true; $("chk-archived").dispatchEvent(new w.Event("change")); await sleep(40);
ok("…and shows when 'Show archived' is ticked", [...$("class-select").options].some((o) => o.textContent.includes("10B") && o.textContent.includes("archived")));
$("class-select").value = "c2"; $("class-select").dispatchEvent(new w.Event("change")); await sleep(40);
ok("button turns into Restore", $("btn-archive-class").textContent === "Restore class"); click($("btn-archive-class")); await until(() => S.get("classes/c2").archived === false); await sleep(60);
ok("class restored", S.get("classes/c2").archived === false);
$("chk-archived").checked = false; $("chk-archived").dispatchEvent(new w.Event("change")); $("class-select").value = "c1"; $("class-select").dispatchEvent(new w.Event("change")); await sleep(40);

// ── edit learner (name + move to another class)
click(btn($("roster-body").children[1], "Edit")); // Thandi
ok("edit dialog opens with the learner's details", $("learner-dialog").open && $("learner-name").value === "Thandi Mokoena" && $("learner-username").textContent === "tmk" && $("learner-class").options.length === 2);
$("learner-name").value = "Thandi N. Mokoena"; $("learner-class").value = "c2"; $("learner-form").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
ok("learner renamed and moved", await until(() => S.get("users/u1").displayName === "Thandi N. Mokoena" && S.get("users/u1").classId === "c2"));
ok("username routing follows the learner to the new class", S.get("usernameIndex/tmk").classId === "c2");
ok("roster of the old class no longer lists her", await until(() => rows().join() === "Sipho Dlamini"));

// ── deactivate / reactivate
click(btn($("roster-body").children[0], "Deactivate")); await until(() => S.get("users/u2").disabled === true);
ok("deactivated learner is locked out (flag) and removed from the reset routing", S.get("users/u2").disabled === true && !S.has("usernameIndex/sdl") && S.has("users/u2"));
ok("…and hidden from the roster by default", await until(() => rows().length === 0));
$("chk-inactive").checked = true; $("chk-inactive").dispatchEvent(new w.Event("change"));
ok("…but visible with 'Show deactivated'", rows().join() === "Sipho Dlamini" && $("roster-body").textContent.includes("deactivated"));
click(btn($("roster-body").children[0], "Reactivate")); await until(() => S.get("users/u2").disabled === false && btn($("roster-body").children[0] ?? $("roster-body"), "Deactivate"));
ok("reactivated: flag cleared and routing restored", S.get("users/u2").disabled === false && S.get("usernameIndex/sdl").classId === "c1");

// ── password reset requests
click(btn($("roster-body").children[0], "Request password reset"));
ok("teacher can file a request for a learner", await until(() => S.has("passwordResetRequests/sdl")) && S.get("passwordResetRequests/sdl").via === "teacher" && S.get("passwordResetRequests/sdl").teacherUid === "t1");
ok("it shows as needing the teacher's check; the button now says 'Reset requested'", await until(() => $("reset-body").textContent.includes("needs your check")) && btn($("roster-body").children[0], "Reset requested").disabled);

// learner files their own request on the public page (same store, NOT signed in)
const teacherUser = auth.currentUser; auth.currentUser = null;
const dpw = w; w = boot("reset-request.html", "http://localhost/reset-request.html"); const $2 = $;
const q = (id) => w.document.getElementById(id);
await import("./public/js/pages/reset-request-ui.js");
const send = async (user, name, extra = {}) => { q("rq-username").value = user; q("rq-name").value = name; q("rq-website").value = extra.hp ?? ""; if (extra.fresh) w.localStorage.removeItem("inft-reset-last"); q("reset-form").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true })); await sleep(80); };
await send("tmk", "Thandi Mokoena", { fresh: true });
ok("learner request is stored with routing copied from the index", S.get("passwordResetRequests/tmk")?.status === "pending" && S.get("passwordResetRequests/tmk").teacherUid === "t1" && S.get("passwordResetRequests/tmk").classId === "c2" && S.get("passwordResetRequests/tmk").via === "learner");
ok("the learner sees the neutral confirmation", !q("reset-done").hidden && q("reset-form").hidden);
const confirmText = q("reset-done").textContent;
w = boot("reset-request.html", "http://localhost/reset-request.html"); await import("./public/js/pages/reset-request-ui.js?b");
await send("nobody.here", "Someone", { fresh: true });
ok("an unknown username gets the SAME message and creates nothing", q("reset-done").textContent === confirmText && !S.has("passwordResetRequests/nobody.here"));
w = boot("reset-request.html", "http://localhost/reset-request.html"); await import("./public/js/pages/reset-request-ui.js?c");
await send("sdl", "Bot", { hp: "http://spam", fresh: true });
ok("a filled honeypot is silently ignored", S.get("passwordResetRequests/sdl").fullName !== "Bot");
w = boot("reset-request.html", "http://localhost/reset-request.html"); await import("./public/js/pages/reset-request-ui.js?d");
await send("tmk", "Thandi again", { fresh: true });
ok("a second request while one is open does not replace it (rules reject; page still neutral)", S.get("passwordResetRequests/tmk").fullName === "Thandi Mokoena");
w = boot("reset-request.html", "http://localhost/reset-request.html"); await import("./public/js/pages/reset-request-ui.js?e");
w.localStorage.setItem("inft-reset-last", String(Date.now())); await send("tmk", "x");
ok("cooldown stops rapid repeated submissions", q("rq-error").textContent.includes("wait a minute") && q("reset-done").hidden);

// back on the teacher dashboard: approve the learner's request
auth.currentUser = teacherUser;
w = dpw; Object.defineProperty(globalThis, "document", { value: w.document, configurable: true, writable: true }); Object.defineProperty(globalThis, "window", { value: w, configurable: true, writable: true });
$("class-select").value = "c2"; $("class-select").dispatchEvent(new w.Event("change")); await sleep(80);
ok("the request appears for the teacher with a name check", $("reset-body").textContent.includes("Thandi Mokoena") && $("reset-body").textContent.includes("roster name: Thandi N. Mokoena"));
const tmRow = [...$("reset-body").children].find((r) => r.textContent.includes("tmk"));
click(btn(tmRow, "Approve")); await until(() => S.get("passwordResetRequests/tmk").status === "approved");
ok("Approve marks it ready for the administrator's script", S.get("passwordResetRequests/tmk").status === "approved" && await until(() => $("reset-body").textContent.includes("waiting for the administrator")));
click(btn([...$("reset-body").children].find((r) => r.textContent.includes("tmk")), "Cancel")); await until(() => !S.has("passwordResetRequests/tmk"));
ok("Cancel/Decline removes the request (the learner may ask again)", !S.has("passwordResetRequests/tmk"));
console.log(fail ? `\n${fail} FAILED` : "\nall teacher management + reset request checks passed"); process.exit(fail ? 1 : 0);
