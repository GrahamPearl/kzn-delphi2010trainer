/**
 * @file dom.js
 * Tiny element builder shared by the pages. Unlike `Object.assign(element, props)` it is safe for the properties that
 * browsers refuse or only partly support:  `dataset` (read-only accessor), `role` and `aria*` (not reflected as
 * attributes in older Firefox).  Learner-supplied text must only ever be passed as `textContent` or as a child string.
 */

/**
 * @param {string} tag
 * @param {Record<string, any>} [props]  className, textContent, onclick, dataset:{…}, role, ariaPressed, …
 * @param {...(Node|string)} kids
 * @returns {HTMLElement}
 */
export function h(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null) continue;
    if (k === "dataset") Object.assign(n.dataset, v);
    else if (k === "role") n.setAttribute("role", String(v));
    else if (/^aria[A-Z]/.test(k)) n.setAttribute(k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`), String(v));
    else n[k] = v;
  }
  n.append(...kids);
  return n;
}
