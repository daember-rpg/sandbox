/**
 * Names nobody at the table can read: pointing at one shows how it is said, and its window says it aloud with the
 * voices the computer already has. A map may name its language (`tongue` in its base file).
 */
import { MODULE_ID } from "./constants.js";
import { hitPlace } from "./atlas-places.js";
import { atlasOf } from "./atlas.js";
import { paintedOf, loadBase } from "./painted.js";

const LANGS = { pl: ["pl-PL", "Polish"] };
export async function sayAloud(name) {
  const S = globalThis.speechSynthesis; if (!name || !S) return; const f = paintedOf(canvas.scene), b = f?.base ? await loadBase(f.base).catch(() => null) : null, [lang, label] = LANGS[b?.tongue] ?? [null, null];
  let voices = S.getVoices(); if (!voices.length) { await new Promise(r => { S.addEventListener?.("voiceschanged", r, { once: true }); setTimeout(r, 900); }); voices = S.getVoices(); }
  const u = new SpeechSynthesisUtterance(name); u.rate = .8; if (lang) { const v = voices.find(q => q.lang?.replace("_", "-").toLowerCase().startsWith(lang.slice(0, 2))); if (!v) return ui.notifications.warn(`This computer has no ${label} voice. Open Foundry in Chrome or Edge, or add ${label} speech in your system's language settings.`); u.voice = v; u.lang = v.lang; }
  S.cancel(); S.speak(u);
}
let tag = null, timer = null;
const hide = () => { tag?.remove(); tag = null; };
function look(e) {
  timer = null; const view = canvas?.app?.view ?? canvas?.app?.canvas; if (!canvas?.ready || e.target !== view || !atlasOf(canvas.scene).places.some(p => p.say)) return hide();
  const p = hitPlace(canvas.canvasCoordinatesFromClient({ x: e.clientX, y: e.clientY }))?.place; if (!p?.say) return hide();
  if (!tag) { tag = document.createElement("div"); tag.id = `${MODULE_ID}-say`; const a = document.createElement("b"), b = document.createElement("i"); tag.append(a, b); document.body.append(tag); }
  tag.children[0].textContent = p.name; tag.children[1].textContent = p.say; tag.style.left = `${Math.min(e.clientX + 16, innerWidth - 240)}px`; tag.style.top = `${e.clientY + 18}px`;
}
Hooks.once("ready", () => { let last = null; addEventListener("pointermove", (e) => { last = e; if (e.buttons) return hide(); timer ??= setTimeout(() => look(last), 60); }, { passive: true }); });
Hooks.on("canvasTearDown", hide);
