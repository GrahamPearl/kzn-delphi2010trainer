// Run: node tests/state.test.mjs — nesting, defaults, Kind/Min/Max rules and nested DFM round-trip.
import { IdeState } from "../public/js/ide/ide-state.js";
let fail = 0; const ok = (n, c, x = "") => { if (!c) { fail++; console.log("FAIL", n, x); } else console.log("ok  ", n); };

const s = IdeState.blank();
const p = s.addComponent("TPanel", 40, 40, { width: 200, height: 100 });
const c = s.addComponent("TCheckBox", 8, 16, { parent: p.name });
ok("Delphi default names + captions", p.name === "Panel1" && p.caption === "Panel1" && c.name === "CheckBox1" && c.caption === "CheckBox1");
ok("Edit default text is its name; TabOrder counts siblings", s.addComponent("TEdit", 0, 0).text === "Edit1" && c.tabOrder === 0);
ok("absPos sums parent offsets", s.absPos(c).x === 48 && s.absPos(c).y === 56);

const dfm = s.exportDFM();
ok("DFM nests children inside the panel", /object Panel1: TPanel[\s\S]*object CheckBox1: TCheckBox[\s\S]*end\n  end/.test(dfm), dfm);
const t = new IdeState(); t.importDFM(dfm);
ok("DFM round-trip keeps parent + relative coordinates", t.find("CheckBox1").parent === "Panel1" && t.find("CheckBox1").left === 8 && t.components.length === 3);

s.select(s.find("Panel1").id); s.setProp("name", "pnlExtras");
ok("renaming a container re-points its children + code", s.find("CheckBox1").parent === "pnlExtras" && s.unitCode.includes("pnlExtras: TPanel;"));
s.setParent(s.find("CheckBox1").id, null);
ok("re-parenting to the form keeps the on-screen position", s.find("CheckBox1").left === 48 && !s.find("CheckBox1").parent);
s.setParent(s.find("CheckBox1").id, "pnlExtras");
ok("…and back into the panel", s.find("CheckBox1").parent === "pnlExtras" && s.find("CheckBox1").left === 8);
s.setParent(s.find("pnlExtras").id, "CheckBox1"); // cycle attempt must be ignored
ok("cannot parent a panel to its own child", !s.find("pnlExtras").parent);

const b = s.addComponent("TBitBtn", 0, 0); s.setProp("kind", "bkClose");
ok("TBitBtn.Kind sets the matching caption", s.find(b.name).caption === "Close");
const sp = s.addComponent("TSpinEdit", 0, 0); s.setProp("maxValue", 20); s.setProp("minValue", 1); s.setProp("value", 99);
ok("TSpinEdit.Value is clamped to MinValue..MaxValue", s.find(sp.name).value === 20);

s.select(s.find("pnlExtras").id); s.deleteSelected();
ok("deleting a container deletes its children and declarations", !s.find("CheckBox1") && !s.unitCode.includes("CheckBox1"));
const u = IdeState.blank(); u.namingMode = "prefix";
ok("prefix naming mode (btn1) is available per task", u.addComponent("TButton", 0, 0).name === "btn1");
process.exit(fail ? 1 : 0);
