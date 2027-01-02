/** @file skin.js — theme picker for the IDE. To add a theme: one CSS block in ide-themes.css and one entry here. */
const SKINS = { delphi: "Delphi 2010", silver: "Classic Silver", sand: "Warm Sand", midnight: "Midnight" };
const select = Object.assign(document.createElement("select"), { className: "d2-select" });
for (const [value, text] of Object.entries(SKINS)) select.append(new Option(text, value));
const apply = (v) => { select.value = SKINS[v] ? v : "delphi"; document.documentElement.dataset.skin = select.value; };
try { apply(localStorage.getItem("inft-skin")); } catch { apply(); }
select.addEventListener("change", () => { apply(select.value); try { localStorage.setItem("inft-skin", select.value); } catch { /* storage blocked */ } });
const label = Object.assign(document.createElement("label"), { className: "d2-skin" });
label.append("Theme:", select);
document.querySelector(".d2-menubar .d2-group:last-child")?.prepend(label);
