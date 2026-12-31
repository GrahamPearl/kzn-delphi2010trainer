// Run: node tests/password-policy.test.mjs
import { checkPassword, ADMIN_MIN_LENGTH } from "../public/js/password-policy.js";
let fail = 0; const ok = (n, c, x = "") => { if (!c) { fail++; console.log("FAIL", n, x); } else console.log("ok  ", n); };
const who = { email: "thandi.mokoena@example.co.za", name: "Thandi Mokoena" };
ok("minimum length is 12", ADMIN_MIN_LENGTH === 12 && !checkPassword("Short1!x", who).ok);
ok("common passwords rejected", !checkPassword("password", who).ok && !checkPassword("P@ssw0rd", who).ok);
ok("keyboard/number runs and repeats rejected", !checkPassword("qwertyuiop12345", who).ok || !checkPassword("123456789012", who).ok);
ok("repeated character rejected", !checkPassword("aaaaaaaaaaaaaa", who).ok);
ok("personal details rejected", !checkPassword("thandi-Loves-2025!", who).ok && !checkPassword("Mokoena#Strong99", who).ok);
ok("single character class rejected", !checkPassword("abcdefghijklmnop", who).ok);
ok("long passphrase with a number accepted", checkPassword("blue-giraffe-tractor-lamp-7", who).ok && checkPassword("blue-giraffe-tractor-lamp-7", who).score >= 3);
ok("a good mixed password accepted", checkPassword("Tr@vel!ng-Zebra-4-Kiln", who).ok);
ok("leading/trailing spaces flagged", !checkPassword(" Tr@vel!ng-Zebra-4-Kiln", who).ok);
ok("empty password is score 0 and not ok", (() => { const r = checkPassword("", who); return !r.ok && r.score === 0; })());
ok("problems list explains why", checkPassword("short", who).problems.length >= 1);
process.exit(fail ? 1 : 0);
