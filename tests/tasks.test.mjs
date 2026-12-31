// Run: node tests/tasks.test.mjs — every shipped task: starter fails, reference solution passes public + hidden tests.
import { readFileSync, readdirSync } from "node:fs";
import { existsSync } from "node:fs";
import { runPublicTests, runHiddenTests } from "../public/js/ide/test-runner.js";
import { compile } from "../public/js/ide/ide-compiler.js";

const EMPTY = "begin\n  \nend;";
const body = (s) => [EMPTY, `begin\n  ${s}\nend;`];
/** Reference solutions: [textToFind, replacement] on the starter unit, or a function(snapshot) for design tasks. */
const SOL = {
  "e1-rename-caption": (sn) => ({ ...sn, components: [
    { type: "TLabel", name: "lblTitle", left: 24, top: 24, width: 112, height: 18, caption: "Grade 10 IT" },
    { type: "TButton", name: "btnGreet", left: 24, top: 56, width: 96, height: 28, caption: "Greet" }] }),
  "e2-first-showmessage": body("ShowMessage('Welcome to Grade 10 IT!');"),
  "e3-label-caption": body("lblOutput.Caption := 'Delphi 2010 Ready';"),
  "e4-fix-syntax": ["lblStatus.Caption = Fixed;\n  ShowMessage(Syntax repaired)", "lblStatus.Caption := 'Fixed';\n  ShowMessage('Syntax repaired');"],
  "e5-variable-swap": ["iB := 25;\n  \nend;", "iB := 25;\n  iTemp := iA; iA := iB; iB := iTemp;\n  lblSwap.Caption := 'A=' + IntToStr(iA) + ', B=' + IntToStr(iB);\nend;"],
  "m1-greeting": body("sName := edtName.Text;\n  lblGreeting.Caption := 'Sawubona, ' + sName + '!';"),
  "m2-tuckshop-total": body("rPrice := StrToFloat(edtPrice.Text);\n  iQty := StrToInt(edtQty.Text);\n  rTotal := rPrice * iQty;\n  lblTotal.Caption := FloatToStrF(rTotal, ffCurrency, 8, 2);"),
  "m3-div-mod": body("iTotal := StrToInt(edtTotal.Text);\n  iGroups := StrToInt(edtGroups.Text);\n  iEach := iTotal div iGroups;\n  iRem := iTotal mod iGroups;\n  lblResult.Caption := IntToStr(iEach) + ' each, ' + IntToStr(iRem) + ' left over';"),
  "m4-pass-distinction": body("iMark := StrToInt(edtMark.Text);\n  if iMark >= 80 then lblStatus.Caption := 'Distinction'\n  else if iMark >= 50 then lblStatus.Caption := 'Pass'\n  else lblStatus.Caption := 'Fail';"),
  "m5-clear-reset": body("edtInput.Text := '';\n  lblResult.Caption := '';\n  pnlBox.Color := clBtnFace;"),
  "cond-05-and-logic": ["// TODO: IF ... AND ... THEN", "if (rAvg > 75) and (iAttend >= 90) then lblEligibility.Caption := 'Eligible' else lblEligibility.Caption := 'Not Eligible';"],
  "str-02-count-vowels": ["// TODO: loop from 1 to Length(sWord) and count vowels", "for i := 1 to Length(sWord) do if UpCase(sWord[i]) in ['A','E','I','O','U'] then Inc(iCount);"],
  "arr2d-01-row-total": ["// TODO: fill arrGrid with r * c, then total row iRow", "for r := 1 to 3 do for c := 1 to 4 do arrGrid[r, c] := r * c;\n  for c := 1 to 4 do iTotal := iTotal + arrGrid[iRow, c];"]
};
let fail = 0, n = 0;
for (const f of readdirSync("public/data/tasks").filter((x) => x.endsWith(".json") && x !== "manifest.json")) {
  const pack = JSON.parse(readFileSync(`public/data/tasks/${f}`, "utf8"));
  for (const t of pack.tasks) {
    n++;
    const refPath = `scripts/reference-solutions/${t.id}.json`;
    const refSol = existsSync(refPath) ? JSON.parse(readFileSync(refPath, "utf8")) : null; // interaction/design tasks: state + what the learner did
    const sol = SOL[t.id];
    const solved = refSol ? refSol.snapshot : typeof sol === "function" ? sol(t.starterPreset)
      : (() => { if (!t.starterPreset.unitCode.includes(sol[0])) throw new Error(`${t.id}: starter does not contain solution anchor`); return { ...t.starterPreset, unitCode: t.starterPreset.unitCode.replace(sol[0], sol[1]) }; })();
    const hidPath = `scripts/hidden-tests/${t.id}.json`;
    const hid = existsSync(hidPath) ? JSON.parse(readFileSync(hidPath, "utf8")) : null; // pure-navigation tasks have no hidden tests
    const sess = refSol?.session ?? {};
    const a = runPublicTests(t, t.starterPreset, { session: {} }), b = runPublicTests(t, solved, { session: sess });
    const c = hid ? runHiddenTests(hid, solved) : { scorePct: 100 }, d = hid ? runHiddenTests(hid, t.starterPreset) : { scorePct: 0 };
    const full = /^unit\s/i.test(t.starterPreset.unitCode);
    // The reference solution must compile without errors or warnings; only deliberately broken starters may fail to compile.
    const cs = compile(solved), cst = compile(t.starterPreset);
    const compileOk = cs.errorCount === 0 && cs.warningCount === 0 && (cst.errorCount === 0 || t.id === "e4-fix-syntax");
    if (!compileOk) console.log("  compile:", t.id, cs.lines.join(" | "), "| starter:", cst.lines.filter((l) => l.includes("Error")).join(" | "));
    const good = compileOk && a.scorePct < 100 && b.scorePct === 100 && c.scorePct === 100 && d.scorePct < 100 && full;
    if (!good) { fail++; console.log("FAIL", t.id, { starter: a.scorePct, solvedPublic: b.scorePct, solvedHidden: c.scorePct, starterHidden: d.scorePct, fullUnit: full, err: [...b.results, ...c.results].map((r) => r.error).filter(Boolean) }); }
    else console.log("ok  ", t.id);
  }
}
console.log(`${n} tasks`);
process.exit(fail ? 1 : 0);
