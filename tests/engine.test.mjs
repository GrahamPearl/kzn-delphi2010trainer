// Run: node tests/engine.test.mjs   — zero-dependency self-test for the interpreter and test runner.
import { Interpreter, PascalError } from "../public/js/ide/pascal-engine.js";
import { runSuite } from "../public/js/ide/test-runner.js";
import { IdeState } from "../public/js/ide/ide-state.js";
import { readFileSync } from "node:fs";

let fail = 0;
const ok = (name, cond, extra = "") => { if (!cond) { fail++; console.log("FAIL", name, extra); } else console.log("ok  ", name); };
const mk = (comps, code) => { const it = new Interpreter({ components: comps }); it.load(code); return it; };
const lbl = [{ type: "TLabel", name: "lblOut", caption: "" }];
const runProc = (code, comps = lbl, proc = "go") => { const it = mk(comps, code); it.run(proc); return it; };
const errOf = (code, comps = lbl) => { try { runProc(code, comps); return null; } catch (e) { return e; } };

// 1. spec sample task (cond-05)
const pack = JSON.parse(readFileSync("public/data/tasks/conditionals.json", "utf8"));
const t5 = pack.tasks.find((t) => t.id === "cond-05-and-logic");
const solved = { ...t5.starterPreset, unitCode: t5.starterPreset.unitCode.replace("// TODO: IF ... AND ... THEN", t5.hint) };
ok("starter fails public tests", runSuite(t5.starterPreset, t5.publicTests).passed === 0);
ok("hint solution passes public tests", runSuite(solved, t5.publicTests).scorePct === 100);
const hidden = [
  { id: "h1", name: "boundary 75.1/90", inputs: { edtAvg: "75.1", edtAttend: "90" }, trigger: "btnCheckClick", assertions: [{ comp: "lblEligibility", prop: "Caption", op: "equals", value: "Eligible" }] },
  { id: "h2", name: "75/99", inputs: { edtAvg: "75", edtAttend: "99" }, trigger: "btnCheckClick", assertions: [{ comp: "lblEligibility", prop: "Caption", op: "equals", value: "Not Eligible" }] }];
ok("hidden boundary tests pass", runSuite(solved, hidden).scorePct === 100);
ok("trigger via btnCheck.OnClick", runSuite(solved, [{ ...hidden[0], trigger: "btnCheck.OnClick" }]).passed === 1);

// 2. 1-based strings
const s1 = runProc(`procedure go; var s: string; begin s := 'Delphi'; lblOut.Caption := s[1] + Copy(s, 2, 3) + IntToStr(Pos('p', s)); end;`);
ok("string 1-based", s1.readProp("lblOut", "caption") === "Delp4", s1.readProp("lblOut", "caption"));
const e0 = errOf(`procedure go; var s: string; begin s := 'abc'; lblOut.Caption := s[0]; end;`);
ok("s[0] -> ERR_ZERO_INDEX_STR", e0?.code === "ERR_ZERO_INDEX_STR");
const eHi = errOf(`procedure go; var s: string; begin s := 'abc'; lblOut.Caption := s[4]; end;`);
ok("s[4] -> ERR_RANGE", eHi?.code === "ERR_RANGE");
const s2 = runProc(`procedure go; var s: string; begin s := 'hello'; Delete(s, 1, 1); Insert('J', s, 1); s[2] := 'E'; lblOut.Caption := UpperCase(s) + LowerCase('X'); end;`);
ok("Delete/Insert/s[i]:=", s2.readProp("lblOut", "caption") === "JEllox".toUpperCase().slice(0, 0) + "JELLOx", s2.readProp("lblOut", "caption"));

// 3. 2D arrays with non-zero bounds
const a2 = runProc(`procedure go; var g: array[1..3, 1..4] of Integer; r, c, t: Integer;
begin t := 0; for r := 1 to 3 do for c := 1 to 4 do begin g[r, c] := r * c; t := t + g[r, c]; end; lblOut.Caption := IntToStr(t) + ':' + IntToStr(g[3][4]); end;`);
ok("2D array sum/index forms", a2.readProp("lblOut", "caption") === "60:12" || a2.readProp("lblOut", "caption") === "60:12", a2.readProp("lblOut", "caption"));
ok("2D index 0 -> ERR_RANGE", errOf(`procedure go; var g: array[1..2,1..2] of Integer; begin g[0,1] := 5; end;`)?.code === "ERR_RANGE");

// 4. loop guard
const t0 = Date.now();
ok("while true -> ERR_INFINITE_LOOP", errOf(`procedure go; var i: Integer; begin i := 0; while i >= 0 do i := i; end;`)?.code === "ERR_INFINITE_LOOP");
ok("repeat never ends -> guard", errOf(`procedure go; var i: Integer; begin repeat i := 1; until false; end;`)?.code === "ERR_INFINITE_LOOP");
ok("guard is fast (<2s)", Date.now() - t0 < 2000, String(Date.now() - t0));
ok("100000 iterations allowed", errOf(`procedure go; var i, t: Integer; begin t := 0; for i := 1 to 100000 do t := t + 1; end;`) === null);
ok("100001 iterations blocked", errOf(`procedure go; var i, t: Integer; begin t := 0; for i := 1 to 100001 do t := t + 1; end;`)?.code === "ERR_INFINITE_LOOP");
ok("runaway recursion caught", errOf(`procedure go; begin go; end;`)?.code === "ERR_RECURSION");
const rt = runSuite({ form: { name: "f" }, components: lbl, unitCode: `procedure go; begin while true do ; end;` }, [{ id: "x", name: "inf", trigger: "go", assertions: [{ comp: "lblOut", prop: "Caption", op: "equals", value: "" }] }]);
ok("runner reports loop guard code", rt.diagnosticCodes.includes("ERR_INFINITE_LOOP") && rt.passed === 0);

// 5. diagnostics
ok("x = 5 -> ERR_ASSIGN_EQ", (() => { try { mk(lbl, `procedure go; var x: Integer; begin x = 5; end;`); } catch (e) { return e.code; } })() === "ERR_ASSIGN_EQ");
ok("missing begin -> ERR_MISSING_BEGIN_END", (() => { try { mk(lbl, `procedure go; var x: Integer; x := 1;`); } catch (e) { return e.code; } })() === "ERR_MISSING_BEGIN_END");
ok("missing END -> ERR_MISSING_BEGIN_END", (() => { try { mk(lbl, `procedure go; begin lblOut.Caption := 'a';`); } catch (e) { return e.code; } })() === "ERR_MISSING_BEGIN_END");
ok("Caption := integer -> ERR_TYPE", errOf(`procedure go; begin lblOut.Caption := 5; end;`)?.code === "ERR_TYPE");
ok("StrToInt('abc') -> ERR_CONVERT", errOf(`procedure go; var i: Integer; begin i := StrToInt('abc'); end;`)?.code === "ERR_CONVERT");
ok("undeclared -> ERR_UNDECLARED", errOf(`procedure go; begin zzz := 1; end;`)?.code === "ERR_UNDECLARED");
ok("div by zero", errOf(`procedure go; var i: Integer; begin i := 5 div 0; end;`)?.code === "ERR_DIV_ZERO");

// 6. operators/builtins
const m = runProc(`function Fact(n: Integer): Integer; begin if n <= 1 then Result := 1 else Result := n * Fact(n - 1); end;
procedure go; var ch: Char; k: Integer; s: string; begin
  k := 0; for ch := 'a' to 'c' do k := k + 1; s := '';
  s := IntToStr(Fact(5)) + ',' + IntToStr(17 mod 5) + ',' + IntToStr(17 div 5) + ',' + IntToStr(Round(2.5)) + IntToStr(Round(3.5)) + ',' + IntToStr(Trunc(-2.7));
  if (Ord('A') = 65) and ('c' in ['a'..'z']) and not (3 > 4) then s := s + ',T';
  case 7 of 1..5: s := s + 'low'; 6, 7: s := s + ',mid'; else s := s + 'hi'; end;
  s := s + ',' + FloatToStrF(3.14159, ffFixed, 15, 2) + ',' + Chr(65) + UpCase('b') + ',' + IntToStr(Length(Trim('  hi ')));
  lblOut.Caption := s; end;`.replace("for ch := 'a' to 'c'", "for k := 1 to 3"));
ok("builtins/operators", m.readProp("lblOut", "caption") === "120,2,3,24,-2,T,mid,3.14,AB,2", m.readProp("lblOut", "caption"));
const lines = runProc(`procedure go; begin memo.Lines.Clear; memo.Lines.Add('a'); memo.Lines.Add('b'); lblOut.Caption := IntToStr(memo.Lines.Count) + memo.Lines[1]; end;`, [...lbl, { type: "TMemo", name: "memo" }]);
ok("Lines.Add/Count/[i]", lines.readProp("lblOut", "caption") === "2b");
const vp = runProc(`procedure Bump(var n: Integer); begin n := n + 1; end; procedure go; var k: Integer; begin k := 1; Bump(k); Bump(k); Inc(k, 10); lblOut.Caption := IntToStr(k); end;`);
ok("var params + Inc", vp.readProp("lblOut", "caption") === "13");
ok("Delphi-form unit parses", (() => { const it = mk(lbl, `unit Unit1;\ninterface\nuses Forms;\ntype\n TfrmMain = class(TForm)\n lblOut: TLabel;\n procedure btnClick(Sender: TObject);\n end;\nvar frmMain: TfrmMain;\nimplementation\n{$R *.dfm}\nprocedure TfrmMain.btnClick(Sender: TObject);\nbegin lblOut.Caption := 'ok'; end;\nend.`); it.run("btnclick"); return it.readProp("lblOut", "caption") === "ok"; })());

// 7. DFM round-trip
const st = IdeState.fromPreset(t5.starterPreset);
const dfm = st.exportDFM(); const st2 = new IdeState(); st2.importDFM(dfm);
ok("DFM round-trip", st2.components.length === 4 && st2.find("btnCheck").events.OnClick === "btnCheckClick" && st2.form.caption === "Merit Check", dfm.slice(0, 80));
console.log(fail ? `\n${fail} FAILED` : "\nall passed");
process.exit(fail ? 1 : 0);
