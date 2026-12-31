// Run: node tests/diff.test.mjs
import { diffLines, diffStats, unifiedDiff } from "../public/js/ide/diff.js";
let fail = 0; const ok = (n, c, x = "") => { if (!c) { fail++; console.log("FAIL", n, x); } else console.log("ok  ", n); };
const a = "a\nb\nc\nd\ne", b = "a\nb\nX\nc\nd\nE\nf";
const ops = diffLines(a, b), st = diffStats(ops);
ok("added/removed counts", st.added === 3 && st.removed === 1, JSON.stringify(st));
ok("replaying the script reproduces the new text", ops.filter((o) => o.t !== "-").map((o) => o.text).join("\n") === b);
ok("replaying the script reproduces the old text", ops.filter((o) => o.t !== "+").map((o) => o.text).join("\n") === a);
ok("identical texts: no changes, empty unified diff", !diffStats(diffLines(a, a)).changed && unifiedDiff(a, a) === "");
const u = unifiedDiff(a, b, { context: 1 });
ok("unified diff has headers, hunks and +/- lines", u.startsWith("--- starter\n+++ final\n@@") && u.includes("+X") && u.includes("-e") && u.includes("+E"), u);
ok("CRLF and LF compare equal", !diffStats(diffLines("a\r\nb", "a\nb")).changed);
ok("empty old text", diffStats(diffLines("", "x\ny")).added >= 2);
const big = Array.from({ length: 3000 }, (_, i) => `line ${i}`).join("\n");
const t0 = Date.now(); const st2 = diffStats(diffLines(big, big.replace("line 1500", "changed")));
ok("large near-identical texts are fast (prefix/suffix trimming)", st2.added === 1 && st2.removed === 1 && Date.now() - t0 < 500, String(Date.now() - t0));
process.exit(fail ? 1 : 0);
