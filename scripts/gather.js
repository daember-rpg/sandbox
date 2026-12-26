/**
 * Bringing everyone to the map before something happens on it.
 *
 * The GM's screen calls (`gather` on the GM user); every other screen travels to the map if it is elsewhere, and
 * answers (`here` on its own user) once that map is truly finished on it: loaded, painted, still. Only when all
 * have answered does the scene begin. The GM sees who is missing and can begin without them.
 * Afterwards everybody goes back to where they were.
 *   GM user      flags.gather { id, scene, exact, u, v, stay, phase: "call" | "go", at }
 *   every player flags.here   { id }
 */
import { MODULE_ID } from "./constants.js";
import { worldOf, toArea, practising } from "./atlas.js";
import { mapSettled } from "./seasons.js";

const esc = (t) => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const flag = (u, k) => u?.flags?.[MODULE_ID]?.[k] ?? null, wait = (ms) => new Promise(r => setTimeout(r, ms));
const setting = (k, d) => { try { return game.settings.get(MODULE_ID, k) ?? d; } catch { return d; } };
const write = (k, v) => Promise.resolve(game.user.update?.({ [`flags.${MODULE_ID}.${k}`]: v })).catch(err => console.warn(`${MODULE_ID} | gather`, err));
const others = () => [...(game.users ?? [])].filter(u => u.active && u.id !== game.user.id);

/** Is this screen looking at that map (or at an area map in which the spot lies)? */
function there(c) {
  if (canvas?.scene?.id === c.scene) return true; if (c.exact) return false;
  const w = worldOf(); if (w?.scene.id !== c.scene) return false;
  if (!Number.isFinite(c.u) || !Number.isFinite(c.v)) return true;
  const q = toArea(w.area, c.u, c.v); return q.u >= 0 && q.v >= 0 && q.u <= 1 && q.v <= 1;
}
const blind = () => { try { return !!game.settings.get("core", "noCanvas"); } catch { return false; } };
/** Loaded to the last piece: the canvas is up, the land has been painted, and it stayed so for a moment. */
async function settled(c, still) {
  let calm = 0;
  while (still()) { calm = there(c) && canvas.ready && !canvas.loading && mapSettled() ? calm + 1 : 0; if (calm >= 3) return true; await wait(120); }
  return false;
}
/** Go to the map if need be, and come to rest there. Remembers where this screen came from. */
let from = null, homeward = 0;
async function travel(c, still) {
  if (blind()) return true;
  homeward++;
  if (!there(c)) { if (!c.stay) from ??= canvas?.scene?.id ?? null; if (c.stay) from = null; await game.scenes.get(c.scene)?.view(); }
  return settled(c, still);
}
/** When everything has been shown, and nothing more follows, back to the tavern. */
async function goBack(c) {
  const to = from, mine = ++homeward; if (!to) return;
  const { momentOver, momentPlaying } = await import("./moments.js"), busy = () => momentPlaying() || document.body.classList.contains("ts-chronicle-show") || !!document.querySelector(".ts-ritual");
  await wait(2500);
  for (let calm = 0; calm < 8; calm = busy() ? 0 : calm + 1) { if (busy()) await momentOver(); await wait(400); if (mine !== homeward) return; }
  from = null; if (canvas?.scene?.id === c.scene) await game.scenes.get(to)?.view();         // unless the GM has led them somewhere else by now
}

/* ---------------------------------------------------------------- the GM calls */
let call = null;
/** GM: everyone to that map, and wait until it stands finished on every screen. `m` says where it will happen. */
export async function assemble(scene, m = null, { stay = false, force = false } = {}) {
  if (!game.user.isGM || !scene || scene.getFlag?.(MODULE_ID, "secret") || practising() || (!force && !setting("gather", true))) return;
  while (call) await call.over;
  if (!force && game.combat?.started && !there({ scene: scene.id })) { ui.notifications.info("A fight is on, so nobody is taken away from it. Whoever is at the map sees the scene."); return; }
  const c = { id: foundry.utils.randomID(8), scene: scene.id, exact: ["chronicle", "recap", "journey"].includes(m?.kind) || stay, u: m?.u ?? null, v: m?.v ?? null, stay, phase: "call", at: Date.now() };
  let done; const me = call = { c, now: false, mine: false, over: new Promise(r => { done = r; }) };
  try {
    const them = others(); if (them.length) await write("gather", c);
    travel(c, () => call === me && !me.now).then(ok => { me.mine = ok; });
    const shown = setTimeout(() => plaque(c), 700);
    while (!me.now && !(me.mine && others().filter(u => them.includes(u)).every(u => flag(u, "here")?.id === c.id))) { await wait(120); tellPlaque(me); }
    clearTimeout(shown);
    // begun early: this screen at least has to be there
    if (me.now && !me.mine) for (let i = 0; i < 80 && !(there(c) && canvas.ready); i++) await wait(120);
    if (them.length) await write("gather", { ...c, phase: "go" });
  } catch (err) { console.error(`${MODULE_ID} | gather`, err); }
  finally { call = null; plaque(null); done(); }
  if (!stay && setting("gatherBack", true)) goBack(c); else from = null;
}
/** Who is there and who is not, for the plaque. */
const people = (c) => [{ name: game.user.isGM ? "You" : [...game.users].find(u => flag(u, "gather")?.id === c.id)?.name ?? "GM", ok: game.user.isGM ? !!call?.mine : true }, ...[...game.users].filter(u => u.active && !(flag(u, "gather")?.id === c.id) && !(game.user.isGM && u.id === game.user.id)).map(u => ({ name: u.character?.name ?? u.name, img: u.character?.img, ok: flag(u, "here")?.id === c.id }))];

/* ---------------------------------------------------------------- what is seen meanwhile */
let el = null, last = "";
function plaque(c) {
  if (!c) { el?.classList.add("gone"); const old = el; el = null; last = ""; setTimeout(() => old?.remove(), 500); return; }
  if (!el) { el = document.createElement("div"); el.id = "tarlan-sandbox-gather"; el.className = "tarlan-sandbox embermark"; el.setAttribute("role", "status"); document.body.append(el);
    el.addEventListener("click", (e) => { if (e.target.closest("[data-g=now]") && call) call.now = true; }); }
  const all = people(c), print = JSON.stringify(all); if (print === last) return; last = print;
  const missing = all.filter(p => !p.ok).length;
  el.innerHTML = `<h3>${esc(game.scenes.get(c.scene)?.name ?? "The map")}</h3><p>${missing ? "The map is loading for everyone" : "Everyone is here"}</p>
    <ul>${all.map(p => `<li class="${p.ok ? "ok" : ""}">${p.img ? `<img src="${esc(p.img)}" alt="">` : `<b>${esc(p.name.slice(0, 1))}</b>`}<span>${esc(p.name)}</span><i class="fa-solid ${p.ok ? "fa-check" : "fa-hourglass-half"}"></i></li>`).join("")}</ul>${call ? `<button type="button" class="ts-btn" data-g="now"><i class="fa-solid fa-play"></i> Begin now</button>` : ""}`;
}
const tellPlaque = (me) => { if (el) plaque(me.c); };

/* ---------------------------------------------------------------- everyone else answers */
let hearing = null;
async function answer(gm) {
  const c = flag(gm, "gather"); if (!c?.id || gm.id === game.user.id) return;
  if (c.phase === "go") { if (hearing === c.id) { hearing = null; plaque(null); if (!c.stay && setting("gatherBack", true)) goBack(c); else from = null; } return; }
  if (hearing === c.id || Date.now() - c.at > 120000) return;
  hearing = c.id; const shown = setTimeout(() => { if (hearing === c.id) plaque(c); }, 700);
  const ok = await travel(c, () => hearing === c.id); if (ok && hearing === c.id) await write("here", { id: c.id });
  if (hearing !== c.id) clearTimeout(shown); else if (el) plaque(c);
}
export function registerGather() {
  game.settings.register(MODULE_ID, "gather", { name: "Bring everyone to the map", hint: "When something is shown on the map, players in another scene are taken there first, and it begins once the map is fully loaded for everyone.", scope: "world", config: true, type: Boolean, default: true });
  game.settings.register(MODULE_ID, "gatherBack", { name: "And back again", hint: "Afterwards everyone returns to the scene they were in.", scope: "world", config: true, type: Boolean, default: true });
  Hooks.on("updateUser", (user, ch) => { const f = ch.flags?.[MODULE_ID]; if (!f) return; if ("gather" in f) answer(user); else if ("here" in f && el && hearing) plaque(flag([...game.users].find(u => flag(u, "gather")?.id === hearing), "gather")); });
  // a player who logs in while the others are waiting joins them; a call left over from a lost connection is taken back
  Hooks.once("ready", () => { if (game.user.isGM && flag(game.user, "gather")) write("gather", null); for (const u of game.users ?? []) if (u.isGM && u.active) answer(u); });
}
