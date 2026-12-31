/**
 * @file ide-editor.js
 * Unit1.pas editor (textarea + syntax-colour overlay + line numbers, scroll-synced) and the read-only DFM view.
 * Typing is committed to IdeState after a short debounce so undo steps are sensible.
 */

const KEYWORDS = "unit|interface|uses|type|class|private|public|protected|published|var|const|implementation|procedure|function|begin|end|if|then|else|for|to|downto|do|while|repeat|until|case|of|try|except|finally|and|or|not|xor|div|mod|shl|shr|in|nil|true|false|array|record|string|integer|real|boolean|char|byte|longint|double|extended|exit|break|continue|inherited|override|virtual|overload";
const TOKEN_RE = new RegExp(`(\\{\\$[^}]*\\}|\\/\\/[^\\n]*|\\{[\\s\\S]*?\\}|\\(\\*[\\s\\S]*?\\*\\)|'(?:''|[^'\\n])*'|\\b\\d+(?:\\.\\d+)?\\b|\\b(?:${KEYWORDS})\\b)`, "gi");

/** @param {string} s @returns {string} HTML-escaped text. */
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Delphi 2010 classic colouring. Output is built only from escaped text + fixed <span> tags.
 * @param {string} src @returns {string}
 */
export function highlightPascal(src) {
  let out = "", last = 0, m;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(src)) !== null) {
    out += esc(src.slice(last, m.index));
    const t = m[0];
    const cls = t.startsWith("{$") ? "syn-dir" : t.startsWith("//") || t.startsWith("{") || t.startsWith("(*") ? "syn-com" : t.startsWith("'") ? "syn-str" : /^\d/.test(t) ? "syn-num" : "syn-kw";
    out += `<span class="${cls}">${esc(t)}</span>`;
    last = m.index + t.length;
  }
  return out + esc(src.slice(last)) + (src.endsWith("\n") ? " " : "");
}

/**
 * @param {{textarea:HTMLTextAreaElement, overlay:HTMLElement, gutter:HTMLElement, dfm:HTMLElement, colorize:HTMLInputElement, cursor:HTMLElement}} els
 * @param {import("./ide-state.js").IdeState} state
 * @param {{onCommit:()=>void, onShortcut:(key:string)=>boolean}} hooks
 * @returns {{render:()=>void, renderDfm:()=>void, goto:(line:number)=>void, caretTo:(index:number)=>void, focus:()=>void}}
 */
export function mountEditor(els, state, hooks) {
  const { textarea: ta } = els;
  let timer;

  function paint() {
    const lines = ta.value.split("\n").length;
    els.gutter.textContent = Array.from({ length: lines }, (_, i) => i + 1).join("\n");
    const on = els.colorize.checked;
    els.overlay.hidden = !on;
    ta.classList.toggle("is-overlaid", on);
    if (on) els.overlay.innerHTML = highlightPascal(ta.value); // escaped + fixed span tags only
    syncScroll();
  }
  function syncScroll() { els.overlay.scrollTop = ta.scrollTop; els.overlay.scrollLeft = ta.scrollLeft; els.gutter.scrollTop = ta.scrollTop; }
  function status() {
    const before = ta.value.slice(0, ta.selectionStart ?? 0).split("\n");
    els.cursor.textContent = `Code • Ln ${before.length}, Col ${before.at(-1).length + 1}`;
  }

  ta.addEventListener("input", () => { paint(); clearTimeout(timer); timer = setTimeout(() => { state.setUnitCode(ta.value); hooks.onCommit(); }, 500); });
  ta.addEventListener("scroll", syncScroll);
  for (const ev of ["keyup", "click", "focus"]) ta.addEventListener(ev, status);
  els.colorize.addEventListener("change", paint);
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Tab") { e.preventDefault(); ta.setRangeText("  ", ta.selectionStart, ta.selectionEnd, "end"); ta.dispatchEvent(new Event("input")); return; }
    if (hooks.onShortcut(e.key) ) e.preventDefault();
  });

  /** Flushes a pending debounce so Run/Save always see the latest text. */
  function flush() { clearTimeout(timer); if (ta.value !== state.unitCode) state.setUnitCode(ta.value); }

  return {
    render() { if (ta.value !== state.unitCode) ta.value = state.unitCode; paint(); },
    renderDfm() { els.dfm.textContent = state.exportDFM(); },
    flush,
    /** Select a 1-based line. */
    goto(line) {
      const lines = ta.value.split("\n");
      const start = lines.slice(0, Math.max(0, line - 1)).reduce((n, l) => n + l.length + 1, 0);
      ta.focus(); ta.setSelectionRange(start, start + (lines[line - 1]?.length ?? 0));
      ta.scrollTop = Math.max(0, (line - 4) * 20); syncScroll(); status();
    },
    caretTo(index) { ta.focus(); ta.setSelectionRange(index, index); const line = ta.value.slice(0, index).split("\n").length; ta.scrollTop = Math.max(0, (line - 6) * 20); syncScroll(); status(); },
    focus() { ta.focus(); status(); }
  };
}
