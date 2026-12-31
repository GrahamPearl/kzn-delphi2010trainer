/**
 * @file vcl-assets.js
 * Built-in pictures for TImage (no network needed). The school crest is deliberately 140×140 so a
 * 64×64 TImage with Stretch = False visibly clips it — the Stretch teaching point (Activity 2, task 8).
 */
const CREST_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="140" height="140" viewBox="0 0 140 140">
<rect width="140" height="140" rx="16" fill="#1E3A8A"/>
<path d="M70 14 L118 32 L118 76 C118 104 94 122 70 130 C46 122 22 104 22 76 L22 32 Z" fill="#FACC15" stroke="#FFFFFF" stroke-width="4"/>
<path d="M70 24 L108 39 L108 74 C108 97 89 112 70 119 C51 112 32 97 32 74 L32 39 Z" fill="#1D4ED8"/>
<text x="70" y="66" font-family="Arial,sans-serif" font-weight="bold" font-size="22" fill="#FFFFFF" text-anchor="middle">IT 10</text>
<text x="70" y="88" font-family="Arial,sans-serif" font-weight="bold" font-size="13" fill="#FDE047" text-anchor="middle">CAPS LAB</text>
<circle cx="70" cy="104" r="6" fill="#22C55E"/></svg>`;

/** @type {Readonly<Record<string,{uri:string,w:number,h:number}>>} */
export const PICTURES = Object.freeze({
  SchoolCrest_140x140: { uri: `data:image/svg+xml;utf8,${encodeURIComponent(CREST_SVG)}`, w: 140, h: 140 }
});
