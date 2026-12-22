/**
 * A lord who dies in battle: the GM is asked whether his land begins to heal — here and now, or
 * later, when the table is looking at the map again.
 */
import { MODULE_ID } from "./constants.js";
import { liveOf, realDay } from "./atlas.js";
import { defeatLord } from "./atlas-tools.js";

const asked = new Set();
const gm = () => game.user.isGM && (game.users.activeGM?.isSelf ?? game.users.activeGM?.id === game.user.id);
const esc = (t) => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/** The lands this actor rules. An unlinked token's actor carries the same id as the one in the sidebar. */
function landsOf(actor) {
  if (!actor) return [];
  const keys = new Set([actor.uuid, `Actor.${actor.id}`]), out = [];
  for (const scene of game.scenes) for (const l of scene.getFlag(MODULE_ID, "atlas") ? liveOf(scene).lords : []) if (l.actor && l.alive !== false && !l.slain && keys.has(l.actor)) out.push({ scene, l });
  return out;
}
const hpOf = (actor) => actor?.system?.attributes?.hp?.value;
async function look(actor, dead) {
  if (!gm() || !actor) return;
  const lands = landsOf(actor); if (!lands.length) return;
  for (const { scene, l } of lands) {
    if (!dead) { asked.delete(l.id); continue; }         // healed back on his feet: his next fall counts again
    if (asked.has(l.id)) continue;
    asked.add(l.id);
    const here = canvas.scene?.id === scene.id;
    const pick = await foundry.applications.api.DialogV2.wait({
      window: { title: `${l.name} falls` }, classes: ["tarlan-sandbox", "embermark", "ts-place-dialog"],
      content: `<p><b>${esc(l.name)}</b> fell in battle. Does the corruption in his land begin to lift?</p>${here ? "" : `<p>If you wait, his land starts healing from today, and you are asked again when you open <b>${esc(scene.name)}</b> — so everyone can watch it.</p>`}`,
      buttons: [
        here ? { action: "show", label: "Yes, everyone watches", icon: "fa-solid fa-wand-sparkles", default: true } : { action: "later", label: "Yes, when we are back on the map", icon: "fa-solid fa-map", default: true },
        { action: "quiet", label: "Yes, quietly", icon: "fa-solid fa-seedling" },
        { action: "no", label: "No, he is not finished", icon: "fa-solid fa-xmark" }
      ], rejectClose: false
    }).catch(() => null);
    const home = { item: liveOf(scene).lords.find(q => q.id === l.id), scene, area: null }; if (!home.item) continue;
    if (pick && pick !== "no") await (await import("./apps/chronicle-bar.js")).shut();
    if (pick === "show" || pick === "quiet") await defeatLord(l.id, { show: pick === "show", home });
    else if (pick === "later") await scene.update({ [`flags.${MODULE_ID}.atlas`]: { ...liveOf(scene), lords: liveOf(scene).lords.map(q => q.id === l.id ? { ...q, slain: realDay() } : q) } });
  }
}
/** Back on the map: the lords who fell elsewhere. */
async function settle() {
  if (!gm() || !canvas.scene) return;
  const scene = canvas.scene;
  for (const l of liveOf(scene).lords.filter(q => Number.isFinite(q.slain) && q.alive !== false)) await defeatLord(l.id);
}
export function registerBattle() {
  Hooks.on("updateActor", (actor, ch) => { if (foundry.utils.hasProperty(ch, "system.attributes.hp.value") && Number.isFinite(hpOf(actor))) look(actor, hpOf(actor) <= 0); });
  Hooks.on("updateToken", (doc, ch) => { if (ch.delta && !doc.actorLink && Number.isFinite(hpOf(doc.actor))) look(doc.actor, hpOf(doc.actor) <= 0); });
  Hooks.on("updateActorDelta", (delta) => { const a = delta?.parent?.actor; if (Number.isFinite(hpOf(a))) look(a, hpOf(a) <= 0); });
  Hooks.on("updateCombatant", (c, ch) => { if (ch.defeated === true) look(c.actor, true); });
  Hooks.on("canvasReady", () => setTimeout(settle, 2500));
}
