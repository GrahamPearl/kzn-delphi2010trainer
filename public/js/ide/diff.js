/**
 * @file diff.js
 * Line-based diff used by the completion review package (starter → final) and, later, the History tab.
 * Pure functions: trims the common prefix/suffix, runs an LCS on the middle, and renders unified-diff text.
 */

/** @typedef {{t:"="|"+"|"-", text:string, a?:number, b?:number}} DiffOp  a/b are 1-based line numbers in the old/new text. */

/** Normalises line endings and splits. @param {string} s @returns {string[]} */
const lines = (s) => String(s ?? "").replace(/\r\n?/g, "\n").split("\n");

const MAX_CELLS = 4_000_000;

/**
 * Computes the edit script between two texts.
 * @param {string} oldText @param {string} newText @returns {DiffOp[]}
 */
export function diffLines(oldText, newText) {
  const A = lines(oldText), B = lines(newText);
  let pre = 0;
  while (pre < A.length && pre < B.length && A[pre] === B[pre]) pre++;
  let suf = 0;
  while (suf < A.length - pre && suf < B.length - pre && A[A.length - 1 - suf] === B[B.length - 1 - suf]) suf++;
  const a = A.slice(pre, A.length - suf), b = B.slice(pre, B.length - suf);
  /** @type {DiffOp[]} */ const ops = [];
  for (let i = 0; i < pre; i++) ops.push({ t: "=", text: A[i], a: i + 1, b: i + 1 });

  const n = a.length, m = b.length;
  if (n * m > MAX_CELLS) { // pathological input: report as a full replacement
    a.forEach((text, i) => ops.push({ t: "-", text, a: pre + i + 1 })); b.forEach((text, j) => ops.push({ t: "+", text, b: pre + j + 1 }));
  } else {
    const w = m + 1, L = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i * w + j] = a[i] === b[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) { ops.push({ t: "=", text: a[i], a: pre + i + 1, b: pre + j + 1 }); i++; j++; }
      else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) { ops.push({ t: "-", text: a[i], a: pre + i + 1 }); i++; }
      else { ops.push({ t: "+", text: b[j], b: pre + j + 1 }); j++; }
    }
    for (; i < n; i++) ops.push({ t: "-", text: a[i], a: pre + i + 1 });
    for (; j < m; j++) ops.push({ t: "+", text: b[j], b: pre + j + 1 });
  }
  for (let k = 0; k < suf; k++) ops.push({ t: "=", text: A[A.length - suf + k], a: A.length - suf + k + 1, b: B.length - suf + k + 1 });
  return ops;
}

/** @param {DiffOp[]} ops @returns {{added:number, removed:number, changed:boolean}} */
export function diffStats(ops) {
  const added = ops.filter((o) => o.t === "+").length, removed = ops.filter((o) => o.t === "-").length;
  return { added, removed, changed: added + removed > 0 };
}

/**
 * Unified-diff text (what `diff -u` prints). Empty string when the texts are identical.
 * @param {string} oldText @param {string} newText @param {{context?:number, nameA?:string, nameB?:string}} [o]
 * @returns {string}
 */
export function unifiedDiff(oldText, newText, { context = 3, nameA = "starter", nameB = "final" } = {}) {
  const ops = diffLines(oldText, newText);
  if (!diffStats(ops).changed) return "";
  const keep = new Array(ops.length).fill(false);
  ops.forEach((o, i) => { if (o.t !== "=") for (let k = Math.max(0, i - context); k <= Math.min(ops.length - 1, i + context); k++) keep[k] = true; });
  const out = [`--- ${nameA}`, `+++ ${nameB}`];
  for (let i = 0; i < ops.length;) {
    if (!keep[i]) { i++; continue; }
    let j = i; while (j < ops.length && keep[j]) j++;
    const hunk = ops.slice(i, j);
    const aStart = hunk.find((o) => o.a)?.a ?? 0, bStart = hunk.find((o) => o.b)?.b ?? 0;
    const aCount = hunk.filter((o) => o.t !== "+").length, bCount = hunk.filter((o) => o.t !== "-").length;
    out.push(`@@ -${aStart},${aCount} +${bStart},${bCount} @@`);
    for (const o of hunk) out.push(`${o.t === "=" ? " " : o.t}${o.text}`);
    i = j;
  }
  return out.join("\n");
}
