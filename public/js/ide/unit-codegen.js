/**
 * @file unit-codegen.js
 * Generates and maintains Unit1.pas from the visual design, the way the Delphi IDE does:
 * component fields and event-handler prototypes in the form class, handler stubs in `implementation`,
 * identifier refactoring when a component is renamed. Pure functions (no DOM) — unit-testable in Node.
 */
import { EVENT_SUFFIX } from "./ide-palette-data.js";
import { DEFAULT_USES, unitOfClass } from "./vcl-catalog.js";

/** @typedef {{form:Record<string,any>, components:Record<string,any>[]}} Design */

/** @param {Design} d @returns {string} e.g. "TForm1" */
export const formClass = (d) => `T${d.form.name}`;

/**
 * Handler names currently assigned (form first, then components in creation order).
 * @param {Design} d @returns {string[]}
 */
export function handlerNames(d) {
  const out = [];
  for (const h of Object.values(d.form.events ?? {})) if (h) out.push(h);
  for (const c of d.components) for (const h of Object.values(c.events ?? {})) if (h) out.push(h);
  return out;
}

/** The `type … class(TForm) … end; var Form1: TForm1;` block. @param {Design} d @returns {string} */
export function classBlock(d) {
  const decls = d.components.map((c) => `    ${c.name}: ${c.type};`);
  const protos = handlerNames(d).map((h) => `    procedure ${h}(Sender: TObject);`);
  return `type\n  ${formClass(d)} = class(TForm)\n${[...decls, ...protos].join("\n")}${decls.length || protos.length ? "\n" : ""}  private\n    { Private declarations }\n  public\n    { Public declarations }\n  end;\n\nvar\n  ${d.form.name}: ${formClass(d)};`;
}

/**
 * Blanks out string literals and comments (same length) so keyword scanning cannot be fooled by them.
 * @param {string} code @returns {string}
 */
function maskCode(code) {
  return code.replace(/'(?:''|[^'\n])*'|\/\/[^\n]*|\{[\s\S]*?\}|\(\*[\s\S]*?\*\)/g, (m) => m.replace(/[^\n]/g, " "));
}

/**
 * Extracts `procedure|function TFormX.Name(...); … end;` blocks from the implementation section,
 * keyed by lower-case name. Nested begin/case/try … end pairs are balanced correctly.
 * @param {string} code @returns {Record<string,string>}
 */
export function extractProcedures(code) {
  const map = {};
  const masked = maskCode(code);
  const impl = masked.search(/\bimplementation\b/i);
  if (impl === -1) return map;
  const head = /\b(?:procedure|function)\s+T[A-Za-z0-9_]+\.([A-Za-z0-9_]+)/gi;
  head.lastIndex = impl;
  let m;
  while ((m = head.exec(masked)) !== null) {
    const kw = /\b(begin|case|try|record|end)\b/gi;
    kw.lastIndex = m.index + m[0].length;
    let depth = 0, started = false, k, stop = -1;
    while ((k = kw.exec(masked)) !== null) {
      const w = k[1].toLowerCase();
      if (w === "end") { depth--; if (started && depth === 0) { stop = kw.lastIndex; break; } }
      else { if (w === "begin") started = true; depth++; }
    }
    if (stop === -1) break;
    const semi = masked.indexOf(";", stop);
    const endAt = semi === -1 ? stop : semi + 1;
    map[m[1].toLowerCase()] = code.slice(m.index, endAt);
    head.lastIndex = endAt;
  }
  return map;
}

/** Units a design needs beyond Delphi's defaults, in order of first use (Delphi adds them as components are dropped). @param {Design} d @returns {string[]} */
export function requiredUnits(d) {
  const have = new Set(DEFAULT_USES.map((u) => u.toLowerCase())), out = [];
  for (const c of d.components) { const u = unitOfClass(c.type); if (u && u !== "System" && !have.has(u.toLowerCase())) { have.add(u.toLowerCase()); out.push(u); } }
  return out;
}

/** Formats a uses clause wrapped at ~76 columns like the Delphi IDE. @param {string[]} units @returns {string} */
export function formatUses(units) {
  const lines = []; let line = "  ";
  units.forEach((u, i) => { const piece = u + (i === units.length - 1 ? ";" : ", "); if ((line + piece).trimEnd().length > 76) { lines.push(line.trimEnd()); line = "  "; } line += piece; });
  lines.push(line.trimEnd());
  return `uses\n${lines.join("\n")}`;
}

/**
 * Adds any units the components need to the interface `uses` clause (never removes anything the learner wrote).
 * @param {string} code @param {Design} d @returns {string}
 */
export function ensureUses(code, d) {
  const m = /\buses\b([^;]*);/i.exec(code);
  if (!m) return code;
  const current = m[1].split(",").map((u) => u.trim()).filter(Boolean), lower = new Set(current.map((u) => u.toLowerCase().replace(/^.*\./, "")));
  const missing = requiredUnits(d).filter((u) => !lower.has(u.toLowerCase()));
  return missing.length ? code.slice(0, m.index) + formatUses([...current, ...missing]) + code.slice(m.index + m[0].length) : code;
}

/** Empty handler body. @param {Design} d @param {string} h @returns {string} */
export const handlerStub = (d, h) => `procedure ${formClass(d)}.${h}(Sender: TObject);\nbegin\n  \nend;`;

/**
 * Builds a complete unit. Existing handler bodies in `existingCode` are preserved.
 * @param {Design} d @param {string} [existingCode] @param {string|null} [implBody] Overrides the implementation text.
 * @returns {string}
 */
export function buildUnit(d, existingCode = "", implBody = null) {
  let impl = implBody;
  if (impl === null) {
    const procs = extractProcedures(existingCode), seen = new Set(), blocks = [];
    for (const h of handlerNames(d)) {
      const k = h.toLowerCase(); if (seen.has(k)) continue; seen.add(k);
      blocks.push(procs[k] ?? handlerStub(d, h));
    }
    for (const [k, p] of Object.entries(procs)) if (!seen.has(k)) blocks.push(p); // keep learner-written helpers
    impl = blocks.join("\n\n");
  }
  return `unit Unit1;\n\ninterface\n\n${formatUses([...DEFAULT_USES, ...requiredUnits(d)])}\n\n${classBlock(d)}\n\nimplementation\n\n{$R *.dfm}\n\n${impl}${impl ? "\n\n" : ""}end.`;
}

const CLASS_RE = /type\s+T[A-Za-z0-9_]+\s*=\s*class\(TForm\)[\s\S]*?var\s+[A-Za-z0-9_]+\s*:\s*T[A-Za-z0-9_]+;/i;

/**
 * Rewrites the form-class block after components/events changed. Code without a class block
 * (procedure-only units) is returned untouched so learners never lose work.
 * @param {string} code @param {Design} d @returns {string}
 */
export function syncDeclarations(code, d) {
  return CLASS_RE.test(code) ? ensureUses(code.replace(CLASS_RE, () => classBlock(d)), d) : code;
}

/**
 * Ensures `target.events[eventName]` has a handler (prototype + stub) and says where to put the caret.
 * @param {string} code @param {Design} d
 * @param {Record<string,any>} target Form or component descriptor (mutated: events).
 * @param {string} eventName "OnClick" | "OnChange" | "OnCreate"
 * @returns {{code:string, handler:string, caret:number}}
 */
export function ensureHandler(code, d, target, eventName) {
  target.events ??= {};
  const isForm = target === d.form;
  const handler = target.events[eventName] || (isForm && eventName === "OnCreate" ? "FormCreate" : `${target.name}${EVENT_SUFFIX[eventName] ?? "Click"}`);
  target.events[eventName] = handler;
  let out = syncDeclarations(code, d);
  const header = `procedure ${formClass(d)}.${handler}(Sender: TObject);`;
  const implAt = Math.max(0, out.search(/\bimplementation\b/i));
  if (!new RegExp(`\\b${handler}\\b`, "i").test(out.slice(implAt))) {
    const stub = `\n${header}\nbegin\n  \nend;\n`;
    out = /\nend\.\s*$/i.test(out) ? out.replace(/\nend\.\s*$/i, `${stub}\nend.`) : `${out}\n${stub}`;
  }
  const at = out.toLowerCase().indexOf(header.toLowerCase());
  const begin = out.toLowerCase().indexOf("begin", at);
  return { code: out, handler, caret: begin === -1 ? out.length : begin + "begin\n  ".length };
}

/**
 * Renames an identifier everywhere in code except inside string literals and comments.
 * @param {string} code @param {string} oldName @param {string} newName @returns {string}
 */
export function renameIdentifier(code, oldName, newName) {
  const re = new RegExp(`\\b${oldName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g");
  return code.split(/('(?:''|[^'])*'|\/\/[^\n]*|\{[\s\S]*?\})/).map((seg, i) => (i % 2 ? seg : seg.replace(re, newName))).join("");
}

/**
 * Applies a rename of the form or a component to code + event handler names.
 * @param {string} code @param {Design} d
 * @param {Record<string,any>} target Mutated: name, events.
 * @param {string} newName Already-validated identifier.
 * @returns {string} Updated code.
 */
export function applyRename(code, d, target, newName) {
  const oldName = target.name, isForm = target === d.form;
  let out = code;
  for (const [ev, h] of Object.entries(target.events ?? {})) {
    if (h && h.startsWith(oldName)) { const next = newName + h.slice(oldName.length); out = renameIdentifier(out, h, next); target.events[ev] = next; }
  }
  if (isForm) out = renameIdentifier(out, `T${oldName}`, `T${newName}`);
  out = renameIdentifier(out, oldName, newName);
  target.name = newName;
  return syncDeclarations(out, d);
}

/** Valid Pascal identifier? @param {string} s */
export const isIdentifier = (s) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(s);
