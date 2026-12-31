# Verifying the simulator against real Delphi 2010 (lab checklist)

Because the labs have real Delphi 2010 installed, teachers can confirm the simulator's wording. For each row: create a new VCL Forms Application, type the sample, press **Ctrl+F9** (compile) — or **F9** for the runtime rows — and compare. Record the exact text/number Delphi shows in the **Real Delphi 2010** column. If it differs, fix the row in `public/js/ide/dcc-messages.js` (data only) and re-run `node tests/compiler.test.mjs`.

Rows marked **VERIFY** are best-knowledge wording and are the most likely to need a change.

## 1. Compiler messages

| Code | Sample to type | Simulator says | Real Delphi 2010 says | Match? |
| :-- | :-- | :-- | :-- | :-- |
| E2003 | `Edit1.Text := 'x';   // no component called Edit1` | error: Undeclared identifier: '%s' |  |  |
| E2004 | `var x: Integer; x: Integer;` | error: Identifier redeclared: '%s' |  |  |
| E2001 | `var r: Real; … for r := 1 to 3 do ;` | error: Ordinal type required |  |  |
| E2010 | `Label1.Caption := 5;     (also: iNum := rReal;  if iNum then …)` | error: Incompatible types: '%s' and '%s' |  |  |
| E2015 | `var s: string; … s := s - s;` | error: Operator not applicable to this operand type |  |  |
| E2018 | `var s: string; … s := s.Length;` | error: Record, object or class type required |  |  |
| E2029 | `Label1.Caption := 'a'  (missing ;)   — and — iNum = 5;  as a statement` | error: %s |  |  |
| E2033 **VERIFY** | `procedure P(var n: Integer); … P(rReal);` | error: Types of actual and formal var parameters must be identical |  |  |
| E2034 | `IntToStr(1, 2)` | error: Too many actual parameters |  |  |
| E2035 | `Copy('abc', 1)` | error: Not enough actual parameters |  |  |
| E2036 | `Inc(5);` | error: Variable required |  |  |
| E2052 **VERIFY** | `Label1.Caption := 'abc;` | error: Unterminated string |  |  |
| E2064 | `Length(s) := 3;   — and — ListBox1.Items.Count := 3;` | error: Left side cannot be assigned to |  |  |
| E2065 **VERIFY** | `Declare procedure Ghost(Sender: TObject); in the class, but write no body` | error: Unsatisfied forward or external declaration: '%s' |  |  |
| E2081 **VERIFY** | `for i := 1 to 3 do i := 5;` | error: Assignment to FOR-Loop variable '%s' |  |  |
| E2250 **VERIFY** | `Max('a', 1)   (with Math in uses)` | error: There is no overloaded version of '%s' that can be called with these arguments |  |  |
| E2282 **VERIFY** | `iNum := 5 $ 3;` | error: Illegal character in input file: '%s' |  |  |
| H2164 | `var unusedVar: Integer;   never used` | hint: Variable '%s' is declared but never used in '%s' |  |  |
| H2077 **VERIFY** | `iNum := 5;   never read afterwards` | hint: Value assigned to '%s' never used |  |  |
| W1035 | `function F: Integer; begin end;` | warning: Return value of function '%s' might be undefined |  |  |
| W1036 | `var iNum: Integer; … IntToStr(iNum)   before any assignment` | warning: Variable '%s' might not have been initialized |  |  |
| LINK | `In the Object Inspector set Button1.OnClick to a method name that does not exist, then run (real Delphi: EReadError 'Error reading Button1.OnClick: Method … not found')` | warning: Error reading %s.%s: Method '%s' not found in %s |  |  |

Also compare: **(a)** how a keyword is quoted in "expected but … found" (the simulator writes `'END'` for keywords and `identifier 'x'` for names); **(b)** how `Real` variables are named in E2010 ("'Integer' and 'Real'" vs "'Double'"); **(c)** whether hints/warnings appear when the unit also has errors.

## 2. Runtime exceptions (press F9 with the debugger attached)

| Sample | Simulator says | Real Delphi 2010 says |
| :-- | :-- | :-- |
| `StrToInt('abc')` | EConvertError: 'abc' is not a valid integer value |  |
| `StrToInt('')` | EConvertError: '' is not a valid integer value |  |
| `StrToFloat('x')` | EConvertError: 'x' is not a valid floating point value |  |
| `5 div 0` (runtime values) | EDivByZero: Division by zero |  |
| `1 / 0` (runtime values) | EZeroDivide: Floating point division by zero |  |
| `ListBox1.Items[5]` on an empty list | EStringListError: List index out of bounds (5) |  |

## 3. Layout, tabs and shortcuts
Compare against the real IDE: menu bar order (File, Edit, Search, View, Refactor, Project, Run, Component, Tools, Window, Help); bottom editor tabs (Code, Design, History); History sub-tabs (Contents, Information, Diff) and version-type labels; shortcuts F9, Shift+Ctrl+F9, Ctrl+F9, F12, Alt+F12, F11, F7, F8, Shift+F8, F4, F5, Ctrl+F5, Ctrl+F7, Ctrl+F2, Shift+Ctrl+E, Alt+G, Ctrl+F, Ctrl+R, F3, Ctrl+E, Ctrl+Space, Ctrl+Shift+Space, Ctrl+Shift+C.

## 4. Export parity (after the export feature is built)
Open the exported `Project1.dpr` in Delphi 2010, confirm it compiles, and that the form looks and behaves like the simulator.
