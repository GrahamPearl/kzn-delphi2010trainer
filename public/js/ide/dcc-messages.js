/**
 * @file dcc-messages.js
 * Catalogue of compiler messages in the style of Delphi 2010's DCC32. One entry per message number:
 * severity, template (`%s` placeholders), the internal `ERR_*` code used by analytics, and a learner-friendly
 * explanation. Entries marked `verify: true` are best-knowledge wording that teachers must confirm against the
 * real Delphi 2010 on a lab PC (scripts/verify-dcc-messages.md); fixing a variance is a data-only change here.
 */

/** @typedef {"error"|"warning"|"hint"} Severity */
/** @typedef {{severity:Severity, template:string, internal:string, explain:string, verify?:boolean, tag?:string}} MessageDef */

/** @type {Readonly<Record<string, MessageDef>>} */
export const MESSAGES = Object.freeze({
  E2003: { severity: "error", template: "Undeclared identifier: '%s'", internal: "ERR_UNDECLARED",
    explain: "Delphi does not know this name. Check the spelling, that you declared the variable in a var section, that a component still has this Name in the Object Inspector, and that the unit which provides it (e.g. Math for Power or RandomRange) is listed in the uses clause." },
  E2004: { severity: "error", template: "Identifier redeclared: '%s'", internal: "ERR_REDECLARED",
    explain: "Two things in the same place have the same name. Rename one of them." },
  E2001: { severity: "error", template: "Ordinal type required", internal: "ERR_TYPE",
    explain: "A FOR loop counter, CASE selector or array index must be a whole number (Integer), a Char or a Boolean — not a Real or a String." },
  E2010: { severity: "error", template: "Incompatible types: '%s' and '%s'", internal: "ERR_TYPE",
    explain: "The two sides are different data types. Convert one side: IntToStr / FloatToStr turn numbers into text, StrToInt / StrToFloat turn text into numbers, Round or Trunc turn a Real into an Integer." },
  E2015: { severity: "error", template: "Operator not applicable to this operand type", internal: "ERR_TYPE",
    explain: "This operator cannot be used with these data types (for example - on text, or div on a Real)." },
  E2018: { severity: "error", template: "Record, object or class type required", internal: "ERR_TYPE",
    explain: "You used a dot after something that has no properties or methods, such as an Integer or a String variable." },
  E2029: { severity: "error", template: "%s", internal: "ERR_SYNTAX",
    explain: "Delphi expected something different at this point — usually a missing semicolon ; or a missing begin / end / then / do. Look at this line and the one before it." },
  E2033: { severity: "error", template: "Types of actual and formal var parameters must be identical", internal: "ERR_TYPE", verify: true,
    explain: "A var parameter needs a variable of exactly the same type." },
  E2034: { severity: "error", template: "Too many actual parameters", internal: "ERR_ARGS",
    explain: "You passed more values to this routine than it accepts." },
  E2035: { severity: "error", template: "Not enough actual parameters", internal: "ERR_ARGS",
    explain: "You passed fewer values to this routine than it needs." },
  E2036: { severity: "error", template: "Variable required", internal: "ERR_NOT_ASSIGNABLE",
    explain: "This parameter changes the value it is given, so you must pass a variable (not a number or an expression)." },
  E2052: { severity: "error", template: "Unterminated string", internal: "ERR_SYNTAX", verify: true,
    explain: "A string must end with a closing single quote ' on the same line." },
  E2064: { severity: "error", template: "Left side cannot be assigned to", internal: "ERR_NOT_ASSIGNABLE",
    explain: "You cannot store a value here (it is a constant, a read-only property or a function call)." },
  E2065: { severity: "error", template: "Unsatisfied forward or external declaration: '%s'", internal: "ERR_NO_HANDLER", verify: true,
    explain: "The class declares this procedure but no matching procedure body exists in the implementation section." },
  E2081: { severity: "error", template: "Assignment to FOR-Loop variable '%s'", internal: "ERR_FOR_ASSIGN", verify: true,
    explain: "A FOR loop controls its own counter; do not assign to it inside the loop." },
  E2250: { severity: "error", template: "There is no overloaded version of '%s' that can be called with these arguments", internal: "ERR_TYPE", verify: true,
    explain: "None of the versions of this routine accept these argument types." },
  E2282: { severity: "error", template: "Illegal character in input file: '%s'", internal: "ERR_SYNTAX", verify: true,
    explain: "This character is not allowed in Pascal source code here." },
  H2164: { severity: "hint", template: "Variable '%s' is declared but never used in '%s'", internal: "HINT_UNUSED",
    explain: "You declared a variable but never used it. Delete it, or use it." },
  H2077: { severity: "hint", template: "Value assigned to '%s' never used", internal: "HINT_DEAD_ASSIGN", verify: true,
    explain: "You store a value in this variable but nothing ever reads it." },
  W1035: { severity: "warning", template: "Return value of function '%s' might be undefined", internal: "WARN_NO_RESULT",
    explain: "A function must give a value back: assign it to Result (or to the function name)." },
  W1036: { severity: "warning", template: "Variable '%s' might not have been initialized", internal: "WARN_UNINIT",
    explain: "You read this variable before giving it a value. Assign a starting value first (for example iCount := 0;)." },
  LINK: { severity: "warning", template: "Error reading %s.%s: Method '%s' not found in %s", internal: "ERR_DFM_LINK", tag: "IDE Link",
    explain: "The form (DFM) says this event should run a procedure that does not exist in Unit1.pas — usually because the procedure was renamed or deleted. In real Delphi this appears as an EReadError when the form loads or the program runs. Fix the name in the Events tab or in the code." }
});

/**
 * Fills the `%s` placeholders.
 * @param {string} code @param {...string} args @returns {string}
 */
export function formatMessage(code, ...args) {
  let i = 0;
  return MESSAGES[code].template.replace(/%s/g, () => String(args[i++] ?? ""));
}

/**
 * Renders a message the way Delphi's Messages window does: `[DCC Error] Unit1.pas(23): E2003 Undeclared identifier: 'x'`.
 * @param {{severity:Severity, code:string, text:string, line:number}} m @param {string} [file]
 * @returns {string}
 */
export function renderMessage(m, file = "Unit1.pas") {
  const tag = MESSAGES[m.code]?.tag ?? `DCC ${m.severity[0].toUpperCase()}${m.severity.slice(1)}`;
  return `[${tag}] ${file}(${m.line}): ${m.code === "LINK" ? "" : `${m.code} `}${m.text}`;
}

/** Delphi exception class names for runtime errors (internal code → class). */
export const EXCEPTION_CLASS = Object.freeze({
  ERR_CONVERT: "EConvertError", ERR_DIV_ZERO: "EDivByZero", ERR_RANGE: "ERangeError", ERR_ZERO_INDEX_STR: "ERangeError",
  ERR_INFINITE_LOOP: "EInfiniteLoop (loop guard)", ERR_RECURSION: "EStackOverflow", ERR_TYPE: "EIncompatibleTypes", ERR_UNDECLARED: "EUndeclaredIdentifier", ERR_NO_HANDLER: "EReadError"
});
