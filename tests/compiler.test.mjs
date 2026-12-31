// Run: node tests/compiler.test.mjs — one test per DCC message in the catalogue, plus must-compile-clean cases.
import { compile } from "../public/js/ide/ide-compiler.js";
import { MESSAGES } from "../public/js/ide/dcc-messages.js";
import { buildUnit } from "../public/js/ide/unit-codegen.js";
let fail = 0; const ok = (n, c, x = "") => { if (!c) { fail++; console.log("FAIL", n, x); } else console.log("ok  ", n); };

const form = { name: "Form1", caption: "Form1", width: 400, height: 300, events: {} };
const comps = [
  { type: "TLabel", name: "lblOut", caption: "x", events: {} }, { type: "TEdit", name: "edtAge", text: "", events: {} },
  { type: "TButton", name: "btnGo", caption: "Go", events: { OnClick: "btnGoClick" } }, { type: "TMemo", name: "memLog", lines: [], events: {} },
  { type: "TListBox", name: "lstItems", items: [], events: {} }, { type: "TPanel", name: "pnlBox", caption: "", events: {} }
];
/** Builds a full unit around a handler body and optional var section, and compiles it. */
const run = (body, vars = "", { extraUses = "", routines = "", mutate } = {}) => {
  const d = { form: { ...form }, components: comps.map((c) => ({ ...c, events: { ...c.events } })) };
  let code = buildUnit(d, "", `procedure TForm1.btnGoClick(Sender: TObject);\n${vars ? `var\n  ${vars}\n` : ""}begin\n  ${body}\nend;${routines ? `\n\n${routines}` : ""}`);
  if (extraUses) code = code.replace(/(\buses[^;]*?)(;)/, `$1, ${extraUses};`);
  if (mutate) code = mutate(code);
  return compile({ form: d.form, components: d.components, unitCode: code });
};
const has = (r, code, frag = "") => r.messages.some((m) => m.code === code && m.text.includes(frag));
const clean = (r) => r.errorCount === 0 && r.warningCount === 0;

// ── must compile cleanly
ok("typical handler compiles clean", clean(run("lblOut.Caption := 'Total: ' + IntToStr(StrToInt(edtAge.Text) * 2);\n  memLog.Lines.Add(lblOut.Caption);")));
ok("real maths, div/mod, Round, Format of floats", clean(run("rP := StrToFloat('2.5'); iNum := Round(rP * 3); lblOut.Caption := FloatToStrF(rP, ffFixed, 8, 2) + IntToStr(iNum div 2 + iNum mod 2);", "rP: Real; iNum: Integer;")));
ok("string indexing, Pos/Copy/UpCase, set membership", clean(run("s := edtAge.Text; if (Length(s) > 0) and (UpCase(s[1]) in ['A'..'Z']) then lblOut.Caption := Copy(s, 1, Pos('a', s) + 1);", "s: string;")));
ok("for/while/repeat/case", clean(run("for i := 1 to 3 do inc(iT, i); while iT > 0 do iT := iT - 1; repeat iT := iT + 1; until iT >= 2; case iT of 1..2: lblOut.Caption := 'a'; else lblOut.Caption := 'b'; end;", "i, iT: Integer;")));
ok("var parameters + user function", clean(run("iV := 1; Bump(iV); lblOut.Caption := IntToStr(Twice(iV));", "iV: Integer;", { routines: "procedure TForm1.Bump(var n: Integer);\nbegin\n  n := n + 1;\nend;\n\nfunction TForm1.Twice(n: Integer): Integer;\nbegin\n  Result := n * 2;\nend;", mutate: (c) => c.replace("    procedure btnGoClick(Sender: TObject);", "    procedure btnGoClick(Sender: TObject);\n    procedure Bump(var n: Integer);\n    function Twice(n: Integer): Integer;") })));
ok("typecast and 'as' on Sender", clean(run("TButton(Sender).Caption := 'x'; (Sender as TButton).Enabled := False;")));
ok("Math functions with Math in uses", clean(run("iR := RandomRange(1, 7); rX := Power(2, 3) + Floor(2.7);", "iR: Integer; rX: Real;", { extraUses: "Math" })));
ok("colours, font style, enumerations", clean(run("pnlBox.Color := clSkyBlue; lblOut.Font.Style := [fsBold]; lblOut.Font.Size := 14;")));
ok("string list default index + Count", clean(run("lstItems.Items.Add('a'); lblOut.Caption := lstItems.Items[lstItems.ItemIndex] + IntToStr(lstItems.Items.Count);")));

// ── one test per catalogue entry
ok("E2003 undeclared identifier", has(run("Edit1.Text := 'x';"), "E2003", "'Edit1'"));
ok("E2003 missing uses Math (RandomRange)", has(run("iR := RandomRange(1, 7);", "iR: Integer;"), "E2003", "'RandomRange'"));
ok("E2003 unknown property", has(run("lblOut.Foo := 'x';"), "E2003", "'Foo'"));
ok("E2003 unknown type in var section", has(run("x := 1;", "x: Strin;"), "E2003", "'Strin'"));
ok("E2003 field type unit missing (StdCtrls removed)", has(run("lblOut.Caption := 'a';", "", { mutate: (c) => c.replace(/(\buses[^;]*?),\s*StdCtrls/, "$1") }), "E2003", "'TLabel'"));
ok("E2003 stand-alone procedure cannot see components", has(run("Helper;", "", { routines: "procedure Helper;\nbegin\n  lblOut.Caption := 'x';\nend;" }), "E2003", "'lblOut'"));
ok("E2010 Caption := Integer", has(run("lblOut.Caption := 5;"), "E2010", "'string' and 'Integer'"));
ok("E2010 Integer := Real", has(run("iNum := rP;", "iNum: Integer; rP: Real;"), "E2010", "'Integer' and 'Real'"));
ok("E2010 Integer + string", has(run("iNum := iNum + edtAge.Text;", "iNum: Integer;"), "E2010"));
ok("E2010 if with Integer condition", has(run("if iNum then iNum := 1;", "iNum: Integer;"), "E2010", "'Boolean' and 'Integer'"));
ok("E2010 wrong argument type", has(run("lblOut.Caption := IntToStr('a');"), "E2010"));
ok("E2010 UpCase(string)", has(run("lblOut.Caption := UpCase(edtAge.Text);"), "E2010", "'Char' and 'string'"));
ok("E2250 overloaded routine (Max)", has(run("iNum := Max('a', 1);", "iNum: Integer;", { extraUses: "Math" }), "E2250", "'Max'"));
ok("E2015 operator not applicable", has(run("s := s - s;", "s: string;"), "E2015"));
ok("E2018 member of a non-class", has(run("s := s.Length;", "s: string;"), "E2018"));
ok("E2001 ordinal required (real FOR variable)", has(run("for r := 1 to 3 do ;", "r: Real;"), "E2001"));
ok("E2004 identifier redeclared", has(run("x := 1;", "x: Integer; x: Integer;"), "E2004", "'x'"));
ok("E2034 too many parameters", has(run("lblOut.Caption := IntToStr(1, 2);"), "E2034"));
ok("E2035 not enough parameters", has(run("lblOut.Caption := Copy('abc', 1);"), "E2035"));
ok("E2036 variable required (Inc(5))", has(run("Inc(5);"), "E2036"));
ok("E2064 left side cannot be assigned to", has(run("Length(s) := 3;", "s: string;"), "E2064") && has(run("lstItems.Items.Count := 3;"), "E2064"));
ok("E2065 prototype without body", has(run("x := 1;", "x: Integer;", { mutate: (c) => c.replace("    procedure btnGoClick(Sender: TObject);", "    procedure btnGoClick(Sender: TObject);\n    procedure Ghost(Sender: TObject);") }), "E2065", "TForm1.Ghost"));
ok("E2081 assignment to FOR-loop variable", has(run("for i := 1 to 3 do i := 5;", "i: Integer;"), "E2081", "'i'"));
ok("E2029 missing semicolon (identifier found)", has(run("lblOut.Caption := 'a'\n  edtAge.Text := 'b';"), "E2029", "';' expected but identifier 'edtAge' found"));
ok("E2029 ':=' expected but '=' found (internal ERR_ASSIGN_EQ)", (() => { const r = run("iNum = 5;", "iNum: Integer;"); return r.messages[0].internal === "ERR_ASSIGN_EQ" && r.messages[0].text === "':=' expected but '=' found"; })());
ok("E2029 missing BEGIN (internal ERR_MISSING_BEGIN_END)", (() => { const c = compile({ form, components: [], unitCode: "procedure TForm1.X;\nvar a: Integer;\n  a := 1;" }); return c.messages[0].internal === "ERR_MISSING_BEGIN_END"; })());
ok("E2052 unterminated string", has(run("lblOut.Caption := 'abc;"), "E2052"));
ok("H2164 unused variable (hint, not error)", (() => { const r = run("lblOut.Caption := 'a';", "unusedVar: Integer;"); return has(r, "H2164", "'unusedVar'") && r.ok; })());
ok("H2077 value assigned but never used", has(run("iNum := 5;", "iNum: Integer;"), "H2077", "'iNum'"));
ok("W1036 variable might not be initialised", (() => { const r = run("lblOut.Caption := IntToStr(iNum);", "iNum: Integer;"); return has(r, "W1036", "'iNum'") && r.ok; })());
ok("W1035 function result might be undefined", has(run("x := 1;", "x: Integer;", { routines: "function TForm1.NoResult: Integer;\nbegin\nend;", mutate: (c) => c.replace("    procedure btnGoClick(Sender: TObject);", "    procedure btnGoClick(Sender: TObject);\n    function NoResult: Integer;") }), "W1035", "'NoResult'"));
ok("LINK: DFM event points at a missing method", (() => { const d = { form, components: comps.map((c) => ({ ...c, events: { ...c.events } })) }; d.components[2].events.OnClick = "btnSaveClick"; const code = buildUnit({ form, components: comps.map((c) => ({ ...c })) }, "", "procedure TForm1.btnGoClick(Sender: TObject);\nbegin\nend;"); const r = compile({ form, components: d.components, unitCode: code }); return has(r, "LINK", "btnSaveClick") && r.ok && r.messages.find((m) => m.code === "LINK").internal === "ERR_DFM_LINK"; })());

// ── every catalogue entry is exercised above; internals/analytics fields exist
ok("catalogue entries all have internal codes + explanations", Object.values(MESSAGES).every((m) => m.internal && m.explain));
ok("messages render like Delphi", run("Edit1.Text := 'x';").lines[0] === "[DCC Error] Unit1.pas(" + run("Edit1.Text := 'x';").messages[0].line + "): E2003 Undeclared identifier: 'Edit1'");
ok("loose mode (no class in unit) skips class/uses rules", compile({ form, components: comps, unitCode: "procedure TForm1.btnGoClick(Sender: TObject);\nbegin\n  lblOut.Caption := 'x';\nend;" }).ok);
process.exit(fail ? 1 : 0);
