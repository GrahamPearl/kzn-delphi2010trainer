/**
 * @file password-policy.js
 * Password rules for the FIRST ADMIN (the most privileged account). Pure functions, no DOM/Firebase.
 * Policy: at least 12 characters, not a well-known password or keyboard pattern, not built from the
 * person's own e-mail/name, and at least two kinds of character. Length matters more than symbols.
 */

/** Minimum length for the administrator password. */
export const ADMIN_MIN_LENGTH = 12;

const COMMON = ["password", "passw0rd", "p@ssw0rd", "letmein", "welcome", "qwerty", "qwertyuiop", "asdfghjkl", "zxcvbnm", "iloveyou", "admin", "administrator",
  "changeme", "abc123", "monkey", "dragon", "master", "football", "sunshine", "princess", "login", "starwars", "delphi", "pascal", "school", "teacher", "student", "inft", "123456", "12345678", "111111"];
const KEYBOARD_ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm", "1234567890"];

/** @param {string} s @returns {boolean} true when `s` is a run of one character or a straight keyboard/number run. */
function isPattern(s) {
  const l = s.toLowerCase();
  if (/^(.)\1+$/.test(l)) return true;
  return KEYBOARD_ROWS.some((row) => { const rev = [...row].reverse().join(""); return row.includes(l) || rev.includes(l); });
}

/**
 * @typedef {Object} PasswordReport
 * @property {boolean} ok            Meets the policy.
 * @property {0|1|2|3|4} score       Rough strength for the meter (0 = very weak … 4 = strong).
 * @property {string} label          Human label for the score.
 * @property {string[]} problems     Reasons the password is rejected (empty when ok).
 * @property {string[]} tips         Optional advice.
 */

/**
 * Evaluates a candidate password.
 * @param {string} password
 * @param {{email?:string, name?:string}} [who] Personal details the password must not contain.
 * @returns {PasswordReport}
 */
export function checkPassword(password, who = {}) {
  const pw = String(password ?? "");
  const problems = [], tips = [];
  const lower = pw.toLowerCase();

  if (pw.length < ADMIN_MIN_LENGTH) problems.push(`Use at least ${ADMIN_MIN_LENGTH} characters (you have ${pw.length}).`);
  if (pw && COMMON.some((c) => lower === c || (c.length >= 6 && lower.replace(/[^a-z0-9]/g, "") === c))) problems.push("That is a very common password.");
  if (pw && isPattern(pw)) problems.push("Avoid repeated characters and keyboard or number runs.");
  if (/^\s|\s$/.test(pw)) problems.push("Remove spaces at the start or end.");

  const personal = [String(who.email ?? "").split("@")[0], ...String(who.name ?? "").split(/\s+/)].map((x) => x.toLowerCase()).filter((x) => x.length >= 4);
  if (pw && personal.some((p) => lower.includes(p))) problems.push("Do not include your name or e-mail address in the password.");

  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  if (pw.length >= ADMIN_MIN_LENGTH && classes < 2) problems.push("Mix at least two kinds of characters (letters, numbers, symbols).");
  if (pw.length >= ADMIN_MIN_LENGTH && !problems.length && pw.length < 16) tips.push("A longer passphrase of 4 or more random words is stronger than symbols.");

  // Rough entropy estimate (bits) for the meter only.
  const pool = (/[a-z]/.test(pw) ? 26 : 0) + (/[A-Z]/.test(pw) ? 26 : 0) + (/\d/.test(pw) ? 10 : 0) + (/[^A-Za-z0-9]/.test(pw) ? 32 : 0);
  const bits = pw ? pw.length * Math.log2(Math.max(pool, 2)) : 0;
  let score = bits < 28 ? 0 : bits < 40 ? 1 : bits < 56 ? 2 : bits < 72 ? 3 : 4;
  if (problems.length) score = Math.min(score, 1);
  const label = ["Very weak", "Weak", "Fair", "Good", "Strong"][score];
  return { ok: problems.length === 0, score: /** @type {0|1|2|3|4} */ (score), label, problems, tips };
}

/** Plain-English requirements for the page. @type {readonly string[]} */
export const REQUIREMENTS = Object.freeze([
  `At least ${ADMIN_MIN_LENGTH} characters`,
  "Not a common password or keyboard pattern",
  "Does not contain your name or e-mail",
  "Letters plus numbers or symbols"
]);
