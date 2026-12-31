// Run: node tests/codegen.test.mjs — unit generator, rename refactor and handler stubs.
import { buildUnit, ensureHandler, applyRename, extractProcedures, syncDeclarations } from "../public/js/ide/unit-codegen.js";
import { Interpreter } from "../public/js/ide/pascal-engine.js";
let fail = 0; const ok = (n, c, x = "") => { if (!c) { fail++; console.log("FAIL", n, x); } else console.log("ok  ", n); };

const d = { form: { name: "Form1", events: {} }, components: [
  { type: "TLabel", name: "lblOut", caption: "x", events: {} },
  { type: "TButton", name: "btnGo", caption: "Go", events: {} }] };
let code = buildUnit(d, "", "");
ok("unit has class + var", /TForm1 = class\(TForm\)/.test(code) && /lblOut: TLabel;/.test(code) && /Form1: TForm1;/.test(code));

const r = ensureHandler(code, d, d.components[1], "OnClick");
code = r.code;
ok("handler stub + prototype", r.handler === "btnGoClick" && /procedure btnGoClick\(Sender: TObject\);/.test(code) && /procedure TForm1\.btnGoClick/.test(code));
ok("caret inside begin..end", code.slice(r.caret - 8, r.caret + 3).includes("begin") || code.slice(0, r.caret).endsWith("begin\n  "));

code = code.replace("begin\n  \nend;", "begin\n  if True then begin\n    lblOut.Caption := 'a''b // not a comment';\n  end;\n  lblOut.Caption := lblOut.Caption + 'z';\nend;");
const procs = extractProcedures(code);
ok("extract balances nested begin/end", procs.btngoclick?.trim().endsWith("end;") && procs.btngoclick.includes("+ 'z'"), procs.btngoclick);

const it = new Interpreter({ components: d.components, form: d.form }); it.load(code); it.run("btnGoClick");
ok("generated unit runs in engine", it.readProp("lblOut", "caption") === "a'b // not a comment" + "z", it.readProp("lblOut", "caption"));

const code2 = applyRename(code, d, d.components[1], "btnRun");
ok("rename updates handler + class + strings untouched", /btnRunClick/.test(code2) && !/btnGo\b/.test(code2) && code2.includes("'a''b // not a comment'") && d.components[1].events.OnClick === "btnRunClick");
const code3 = applyRename(code2, d, d.form, "frmMain");
ok("form rename updates TForm1 -> TfrmMain", /TfrmMain = class\(TForm\)/.test(code3) && /procedure TfrmMain\.btnRunClick/.test(code3) && !/Form1/.test(code3), code3.slice(0, 400));
ok("procedure-only unit left untouched by sync", syncDeclarations("procedure TfrmMain.x(Sender: TObject);\nbegin\nend;", d).startsWith("procedure TfrmMain.x"));
const rebuilt = buildUnit(d, code3);
ok("rebuild keeps learner bodies", rebuilt.includes("+ 'z'"));
process.exit(fail ? 1 : 0);
