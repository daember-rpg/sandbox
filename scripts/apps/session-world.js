/** The session bar's page for the wide world: what changes there while you play. Making it is the Cartographer's work. */
import { extra } from "./session-bar.js";
import { realmsOf, setState, saysOf } from "../realms.js";
import { bannerURL } from "./map-icons.js";
import { lookOf } from "./realm-card.js";
import { shipsOf, saveShip, CRAFT } from "../ships.js";

const esc = (t) => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const act = (what, id, label) => `<button type="button" class="ts-btn" data-s="world-${what}" data-id="${esc(id)}">${label}</button>`;
const NEXT = { peace: [["war", "War"], ["fallen", "Falls"]], war: [["war", "Enemies"], ["peace", "Peace"], ["fallen", "Falls"]], fallen: [["peace", "Rises again"]] };

function page(scene) {
  if (!scene) return `<p class="ts-muted">There is no world map yet.</p>`; const R = realmsOf(scene), S = shipsOf(scene).filter(s => !CRAFT[s.kind]?.ship);
  return `<div class="ts-ses-scroll">${R.length ? `<h3>Kingdoms</h3><ul>${R.map(r => `<li><img class="ts-ses-arms" src="${bannerURL(lookOf(r))}" alt=""><div><b>${esc(r.name)}</b><small>${esc(saysOf(scene, r))}</small></div>${NEXT[r.state].map(([k, l]) => act("state", `${r.id}:${k}`, l)).join("")}</li>`).join("")}</ul>` : ""}
    ${S.length ? `<h3>Creatures of the sea</h3><ul>${S.map(s => `<li><i class="fa-solid ${CRAFT[s.kind]?.icon}"></i><div><b>${esc(s.name)}</b><small>${s.pub ? "comes up now and then" : "only you see it"}</small></div>${act("call", s.id, "Comes up now")}</li>`).join("")}</ul>` : ""}
    <p class="ts-muted">${R.length || S.length ? "To add, change or remove them, use" : "No kingdoms or creatures yet. Add them with"} the Cartographer.</p><div class="ts-ses-grid">${act("tool", "realm", `<i class="fa-solid fa-flag"></i> Kingdoms`)}${act("tool", "sea", `<i class="fa-solid fa-sailboat"></i> Sea`)}</div></div>`;
}
async function run(what, id, scene) {
  if (what === "call") return saveShip(scene, id, { call: Date.now() }); if (what === "state") return setState(scene, ...id.split(":"));
  if (canvas.scene?.id !== scene.id) { await scene.view(); for (let i = 0; i < 80 && !(canvas.ready && canvas.scene?.id === scene.id); i++) await new Promise(r => setTimeout(r, 100)); }
  const { Cartographer } = await import("./cartographer.js"), { setCartoTool } = await import("../atlas-tools.js"); Cartographer.show(); setTimeout(() => setCartoTool(id), 60);
}
export function registerWorldPart() { extra.push(["world", "fa-earth-europe", "World", page, run]); }
