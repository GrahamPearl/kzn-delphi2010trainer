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
let w = boot(); const $ = (id) => w.document.getElementById(id);
const fill = (id, v) => { $(id).value = v; $(id).dispatchEvent(new w.Event("input", { bubbles: true })); };
const submit = (id) => $(id).dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
const visible = (id) => !$(id).hidden;

await import(`./public/js/pages/setup-ui.js?run=1`);
await until(() => visible("wizard"));
ok("fresh install shows step 1", visible("step-create") && !visible("step-verify") && $("stepper").querySelector('[aria-current="step"]').dataset.step === "create" && !visible("panel-complete") && !visible("panel-config"));

// ── validation
fill("c-name", "Thandi Mokoena"); fill("c-email", "thandi.mokoena@example.co.za"); fill("c-pw", "Short1!"); fill("c-pw2", "Short1!"); submit("form-create"); await sleep(30);
ok("weak password rejected with the reason", $("setup-error").textContent.includes("at least 12") && globalThis.__USERS.size === 0, $("setup-error").textContent);
ok("strength meter + live problems shown", $("pw-label").textContent === "Weak" || $("pw-label").textContent === "Very weak", $("pw-label").textContent);
fill("c-pw", "Thandi-Mokoena-2026!"); fill("c-pw2", "Thandi-Mokoena-2026!"); submit("form-create"); await sleep(30);
ok("password containing the person's name is rejected", $("setup-error").textContent.toLowerCase().includes("name or e-mail"), $("setup-error").textContent);
fill("c-pw", "Tr@vel!ng-Zebra-4-Kiln"); fill("c-pw2", "different-Zebra-4-Kiln"); submit("form-create"); await sleep(30);
ok("mismatching confirmation rejected", $("setup-error").textContent.includes("do not match") && globalThis.__USERS.size === 0);
fill("c-email", "not-an-email"); fill("c-pw2", "Tr@vel!ng-Zebra-4-Kiln"); submit("form-create"); await sleep(30);
ok("invalid e-mail rejected", $("setup-error").textContent.includes("valid e-mail"));
$("c-show").checked = true; $("c-show").dispatchEvent(new w.Event("change")); ok("show-password toggle", $("c-pw").type === "text" && $("c-pw2").type === "text");

// ── step 1 → 2
fill("c-email", "thandi.mokoena@example.co.za"); submit("form-create");
ok("account created and verification e-mail requested", await until(() => visible("step-verify")) && globalThis.__SENT.length === 1 && globalThis.__SENT[0].email === "thandi.mokoena@example.co.za");
ok("verification link continues back to setup.html?verified=1", globalThis.__SENT[0].settings.url.endsWith("/setup.html?verified=1"), globalThis.__SENT[0].settings.url);
ok("verify step names the address and starts the resend cooldown", $("sent-to").textContent === "thandi.mokoena@example.co.za" && $("btn-resend").disabled);

$("btn-check").click(); await sleep(60);
ok("pressing 'verified' before verifying keeps waiting", visible("step-verify") && $("verify-status").textContent.includes("Not verified yet"));
$("btn-resend").disabled = false; $("btn-resend").click(); await sleep(30);
ok("resend sends a second e-mail", globalThis.__SENT.length === 2 && $("setup-info").textContent.includes("sent again"));

// ── step 2 → 3
globalThis.__VERIFIED.add("thandi.mokoena@example.co.za"); $("btn-check").click();
ok("verified e-mail moves to the organisation step", await until(() => visible("step-org")) && $("verified-email").textContent === "thandi.mokoena@example.co.za");
ok("name carried over", $("o-name").value === "Thandi Mokoena");
fill("o-district-name", "iLembe District"); ok("district id suggested from the name", $("o-district-id").value === "ilembe-district", $("o-district-id").value);
ok("finish disabled until the acknowledgement is ticked", $("btn-finish").disabled); $("o-understand").checked = true; $("o-understand").dispatchEvent(new w.Event("change")); ok("…then enabled", !$("btn-finish").disabled);
fill("o-district-id", "Bad Id!"); submit("form-org"); await sleep(30); ok("invalid district id rejected", $("setup-error").textContent.includes("District id"));
fill("o-district-id", "ilembe");

// ── step 3 → 4 with a deployer-created setup code
globalThis.__STORE.set("setupGate/secret", { token: "ABCD-2345-EFGH-6789" });
submit("form-org"); await sleep(60);
ok("missing setup code is refused with advice", visible("step-org") && $("setup-error").textContent.includes("setup code") && !globalThis.__STORE.has("config/setup"), $("setup-error").textContent);
fill("o-code", "WRONG-CODE"); submit("form-org"); await sleep(60);
ok("wrong setup code is refused and nothing is written", visible("step-org") && !globalThis.__STORE.has("config/setup") && !globalThis.__STORE.has("users/uid1"));
fill("o-code", " ABCD-2345-EFGH-6789 "); submit("form-org");
ok("correct code completes setup", await until(() => visible("step-done")));
const S = globalThis.__STORE;
ok("admin profile created with role admin, verified e-mail as username", S.get("users/uid1")?.role === "admin" && S.get("users/uid1").username === "thandi.mokoena@example.co.za" && S.get("users/uid1").districtId === "ilembe" && S.get("users/uid1").mustChangePassword === false);
ok("setup marker written, defaults and organisation stored", S.has("config/setup") && S.get("config/retention")?.marksDays === 183 && S.get("config/retention")?.reviewDays === 7 && S.get("config/organisation")?.districtName === "iLembe District");
ok("setup completion is audited", globalThis.__AUDIT.some((a) => a.action === "setup-complete"));
ok("done step links to the admin dashboard", $("link-admin").getAttribute("href") === "admin.html" && $("stepper").querySelector("li.is-done"));

// ── the page switches itself off afterwards
w = boot(); await import(`./public/js/pages/setup-ui.js?run=2`);
ok("after setup the page shows 'already completed' and no wizard", await until(() => visible("panel-complete")) && !visible("wizard"));
console.log(fail ? `\n${fail} FAILED` : "\nall setup wizard checks passed"); process.exit(fail ? 1 : 0);
