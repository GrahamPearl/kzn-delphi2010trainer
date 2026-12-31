import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
const html = readFileSync(new URL("./public/setup.html", import.meta.url), "utf8").replace(/<script[\s\S]*?<\/script>/g, "");
const boot = (url = "http://localhost/setup.html") => {
  const dom = new JSDOM(html, { url, pretendToBeVisual: true }), w = dom.window;
  for (const k of ["window", "document", "HTMLElement", "Element", "Event", "KeyboardEvent", "MouseEvent", "location"]) Object.defineProperty(globalThis, k, { value: k === "window" ? w : w[k], configurable: true, writable: true });
  globalThis.confirm = w.confirm = () => true; return w;
};
let fail = 0; const ok = (n, c, x = "") => { if (!c) { fail++; console.log("FAIL", n, x); } else console.log("ok  ", n); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (cond, ms = 2500) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (cond()) return true; await sleep(25); } return false; };
let w = boot("http://localhost/setup.html?verified=1"); const $ = (id) => w.document.getElementById(id);
const fill = (id, v) => { $(id).value = v; $(id).dispatchEvent(new w.Event("input", { bubbles: true })); };
const submit = (id) => $(id).dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
const visible = (id) => !$(id).hidden;
await import("./public/js/pages/setup-ui.js?run=1");
await until(() => visible("wizard"));
ok("link opened on another device explains how to resume", visible("step-create") && $("setup-info").textContent.includes("Resume setup"));

// create an account, then pretend the browser was closed (signed out) and resume with the password
fill("c-name", "Sipho Dlamini"); fill("c-email", "sipho@example.org"); fill("c-pw", "Tr@vel!ng-Zebra-4-Kiln"); fill("c-pw2", "Tr@vel!ng-Zebra-4-Kiln"); submit("form-create");
await until(() => visible("step-verify"));
const { auth, A } = await import("./public/js/firebase-config.js"); await A.signOut(auth);
ok("signed-out visitor returns to step 1", await until(() => visible("step-create")));
$("btn-show-resume").click(); ok("resume form is shown", visible("form-resume") && !visible("form-create"));
fill("r-email", "sipho@example.org"); fill("r-pw", "wrong-password-123"); submit("form-resume"); await sleep(40);
ok("wrong password on resume is explained", $("setup-error").textContent.includes("incorrect"));
fill("r-pw", "Tr@vel!ng-Zebra-4-Kiln"); submit("form-resume");
ok("resume signs in and continues at the verify step", await until(() => visible("step-verify")) && $("sent-to").textContent === "sipho@example.org");

// verify on another device, come back
globalThis.__VERIFIED.add("sipho@example.org"); $("btn-check").click();
ok("then continues to the organisation step", await until(() => visible("step-org")));

// race: somebody else finishes first
fill("o-district-name", "Test District"); fill("o-district-id", "test"); $("o-understand").checked = true; $("o-understand").dispatchEvent(new w.Event("change"));
globalThis.__STORE.set("config/setup", { completedAt: "x", version: 1 });
submit("form-org"); await sleep(80);
ok("losing the race gives a clear message and writes nothing", visible("step-org") && $("setup-error").textContent.includes("already completed by someone else") && !globalThis.__STORE.has("users/uid1"), $("setup-error").textContent);

// discard flow (fresh state)
globalThis.__STORE.delete("config/setup"); globalThis.__USERS.clear(); await A.signOut(auth);
w = boot(); await import("./public/js/pages/setup-ui.js?run=2"); await until(() => visible("step-create"));
fill("c-name", "Ayanda Zulu"); fill("c-email", "wrong@example.org"); fill("c-pw", "Tr@vel!ng-Zebra-4-Kiln"); fill("c-pw2", "Tr@vel!ng-Zebra-4-Kiln"); submit("form-create"); await until(() => visible("step-verify"));
$("btn-different").click();
ok("'use a different e-mail' deletes the unfinished account and returns to step 1", await until(() => visible("step-create")) && !globalThis.__USERS.has("wrong@example.org"));
console.log(fail ? `\n${fail} FAILED` : "\nall setup resume/race checks passed"); process.exit(fail ? 1 : 0);
