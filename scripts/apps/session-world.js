/** The session bar's page for the wide world: kingdoms and what sails the sea. */
import { extra, refresh } from "./session-bar.js";
import { realmsOf, saveRealm, setState, drawBorder, STATES } from "../realms.js";
import { shipsOf, saveShip, sendOut, CRAFT } from "../ships.js";
import { openMark } from "../marks.js";
import { fromUV } from "../atlas.js";

const esc = (t) => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const act = (what, id, label, cls = "") => `<button type="button" class="ts-btn ${cls}" data-s="world-${what}" data-id="${esc(id)}">${label}</button>`;
const eye = (what, id, on) => `<button type="button" class="ts-btn" data-s="world-${what}" data-id="${esc(id)}" aria-label="${on ? "Hide from the players" : "Show to the players"}" title="${on ? "Your players see it" : "Only you see it"}"><i class="fa-solid ${on ? "fa-eye" : "fa-eye-slash"}"></i></button>`;
const bin = (what, id) => `<button type="button" class="ts-btn danger" data-s="world-${what}" data-id="${esc(id)}" aria-label="Remove" title="Remove"><i class="fa-solid fa-trash"></i></button>`;

function page(scene) {
  if (!scene) return `<p class="ts-muted">There is no world map yet.</p>`; const R = realmsOf(scene), S = shipsOf(scene);
  return `<div class="ts-ses-scroll"><h3>Kingdoms</h3>${R.length ? `<ul>${R.map(r => `<li><i class="fa-solid fa-${esc(r.emblem)}" style="color:${esc(r.color)}"></i><div><b>${esc(r.name)}</b><small>${STATES[r.state]}</small></div>${eye("reye", r.id, r.pub)}${act("open", r.id, "Open")}</li>`).join("")}</ul>` : ""}<div class="ts-ses-col">${act("realm", "", `<i class="fa-solid fa-draw-polygon"></i> Draw a kingdom's borders`)}</div>
    <h3>At sea</h3>${S.length ? `<ul>${S.map(s => `<li><i class="fa-solid ${CRAFT[s.kind]?.icon}"></i><div><b>${esc(s.name)}</b><small>${CRAFT[s.kind]?.ship ? "sails its route" : "comes up now and then"}</small></div>${CRAFT[s.kind]?.ship ? "" : act("call", s.id, "Now")}${eye("seye", s.id, s.pub)}${bin("sdel", s.id)}</li>`).join("")}</ul>` : ""}<div class="ts-ses-grid">${Object.entries(CRAFT).map(([k, c]) => act("send", k, `<i class="fa-solid ${c.icon}"></i> ${c.label}`)).join("")}</div></div>`;
}
async function run(what, id, scene) {
  if (what === "reye") return saveRealm(scene, id, { pub: !realmsOf(scene).find(r => r.id === id).pub });
  if (what === "seye") return saveShip(scene, id, { pub: !shipsOf(scene).find(s => s.id === id).pub }); if (what === "call") return saveShip(scene, id, { call: Date.now() }); if (what === "sdel") return saveShip(scene, id, null);
  if (canvas.scene?.id !== scene.id) { await scene.view(); for (let i = 0; i < 80 && !(canvas.ready && canvas.scene?.id === scene.id); i++) await new Promise(r => setTimeout(r, 100)); }
  if (what === "realm") return drawBorder(scene); if (what === "send") return sendOut(scene, id);
  if (what === "open") { const r = realmsOf(scene).find(q => q.id === id), p = fromUV(...r.at); canvas.animatePan({ x: p.x, y: p.y, duration: 500 }); setTimeout(() => openMark(id), 560); }
}
export function registerWorldPart() {
  extra.push(["world", "fa-earth-europe", "World", page, run]);
}
