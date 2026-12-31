/**
 * @file vcl-colors.js
 * Delphi VCL colour constants (cl*) mapped to CSS hex. Shared by the Pascal engine (identifiers),
 * the inspector (drop-downs) and the designer/runner (rendering).
 */

/** @type {Readonly<Record<string,string>>} */
export const DELPHI_COLORS = Object.freeze({
  clBtnFace: "#F0F0F0", clWindow: "#FFFFFF", clWhite: "#FFFFFF", clSilver: "#C0C0C0", clGray: "#808080", clBlack: "#000000",
  clSkyBlue: "#A6CAF0", clMoneyGreen: "#C0DCC0", clCream: "#FFFBF0", clYellow: "#FFFF00", clNavy: "#000080",
  clBlue: "#0000FF", clAqua: "#00FFFF", clTeal: "#008080", clGreen: "#008000", clLime: "#00FF00", clOlive: "#808000",
  clMaroon: "#800000", clRed: "#FF0000", clFuchsia: "#FF00FF", clPurple: "#800080", clWindowText: "#000000", clBtnText: "#000000"
});

/** Lower-case name → canonical cl* name, for case-insensitive identifier lookup in Pascal. */
export const COLOR_LOOKUP = Object.freeze(Object.fromEntries(Object.keys(DELPHI_COLORS).map((k) => [k.toLowerCase(), k])));

/**
 * Resolves a cl* name (or a #hex string) to CSS.
 * @param {string} name @param {string} [fallback]
 * @returns {string}
 */
export function cssColor(name, fallback = "#F0F0F0") {
  if (typeof name !== "string") return fallback;
  return DELPHI_COLORS[name] ?? (/^#[0-9a-f]{3,8}$/i.test(name) ? name : fallback);
}
