/**
 * The Kingdoms tool: a kingdom grows by itself from its capital, up to the coast, the mountains and its neighbours, and a
 * broad brush does the rest. A stroke that begins on land takes land, one that begins at sea takes water.
 */
import { MODULE_ID } from "../constants.js";
import { newId, realDay, atlasOf } from "../atlas.js";
import { homeScene } from "../chronicle.js";
import { mapWidthKm } from "../measure.js";
import { carto } from "../atlas-tools.js";
import { placeAt } from "./chronicle-pins.js";
import { hint, openMark } from "../marks.js";
import { realmsOf, cellsOf, ownerAt, worldRect, ARMS } from "../realms.js";
import { terrain, takenBy, grown, spread, dab, pack, unpack, cellAt, area, keepPins, drawn, network, fewer, redraw, pointsOf } from "../realm-land.js";

export const brush = { points: true, sea: false, id: null, erase: false, size: 46, take: false, waiting: false, past: [] };
const hears = []; const changed = () => { for (const fn of hears) fn(); }; export const onBrush = (fn) => { hears.push(fn); };
const view = () => canvas?.app?.view ?? canvas?.app?.canvas, F = (id, k) => `flags.${MODULE_ID}.realms.${id}${k ? `.${k}` : ""}`;
const perKm = (scene) => 256 / Math.max(1, mapWidthKm(scene));
export const chosen = () => realmsOf(homeScene()).find(r => r.id === brush.id) ?? null;
export function choose(id) { brush.id = id; brush.erase = false; brush.waiting = false; hint(null); changed(); }
/** Everything that is about to change is remembered as it was. */
export function remember(scene, ids) { const all = scene.getFlag(MODULE_ID, "realms") ?? {}; brush.past.push(Object.fromEntries(ids.map(id => [id, all[id] ? structuredClone(all[id]) : null]))); if (brush.past.length > 30) brush.past.shift(); }
export async function undoLand() { const p = brush.past.pop(), scene = homeScene(); if (!p) return; await scene.update(Object.fromEntries(Object.entries(p).map(([id, r]) => [F(id), r]))); if (brush.id && !scene.getFlag(MODULE_ID, "realms")?.[brush.id]) brush.id = null; changed(); }
export const forget = () => { brush.past = []; };

/* ---------------------------------------------------------------- a new kingdom */
export function newRealm() { brush.waiting = true; brush.id = null; hint("Click its capital, or anywhere in its land."); changed(); }
async function found(u, v) {
  const scene = homeScene(), T = await terrain(scene), all = realmsOf(scene), taken = takenBy(T, all), RANK = ["capital", "city", "town", "port", "castle", "village"];
  const town = (atlasOf(scene).places ?? []).filter(p => RANK.includes(p.type)).map(p => ({ p, d: Math.hypot((p.u - u) * T.w, (p.v - (p.art ? .012 : 0) - v) * T.h) })).filter(q => q.d < 5).sort((a, b) => a.d - b.d)[0]?.p; if (town) { u = town.u; v = town.v; }
  const i = cellAt(T, u, v), lord = ownerAt(scene, u, v, all); if (lord) { ui.notifications.warn(`This land already belongs to ${lord.name}.`); return newRealm(); }
  const km = Math.round(mapWidthKm(scene) * .11 / 10) * 10; let cells, seed = { u: +u.toFixed(5), v: +v.toFixed(5), km }; if (T.land[i] < .3 && !town) { cells = new Uint8Array(T.w * T.h); dab(T, cells, taken, u, v, km * perKm(scene) * .5, 2); seed = null; } else cells = grown(T, u, v, km * perKm(scene), taken); if (!area(T, cells)) { ui.notifications.warn("There is no free land here."); return newRealm(); }
  const id = newId(), few = seed ? plain(T, all, cells) : { cells, pins: null }; remember(scene, [id]); brush.id = id; brush.waiting = false; hint(null);
  await scene.update({ [F(id)]: fresh(all, town, { cells: pack(few.cells), pins: few.pins, seed }) }); changed(); openMark(id);
}
/** With a pen: corner by corner, just as the GM wants it. For a new kingdom, or for one that is drawn again. */
export async function penRealm(id = null) {
  const scene = homeScene(), old = id ? realmsOf(scene).find(r => r.id === id) : null; brush.waiting = false; hint(null); const { editLine, stopLine } = await import("./line-editor.js"); penning = stopLine;
  editLine({ scene, path: [], closed: true, min: 3, title: old ? `${old.name}: draw its borders` : "Draw a kingdom", stopped: () => { penning = null; changed(); }, done: (path) => penned(scene, path, old) }); changed();
}
async function penned(scene, path, old) {
  const T = await terrain(scene), all = realmsOf(scene), taken = takenBy(T, all, old?.id), cells = drawn(T, path, taken, { sea: brush.sea, take: brush.take }); if (!area(T, cells)) return ui.notifications.warn("Everything inside that line belongs to other kingdoms.");
  const id = old?.id ?? newId(), up = {}, ids = [id], pins = { l: path, w: cells.some(c => c & 2) ? path : [] };
  if (brush.take) for (const q of all) if (q.id !== id && q.cells) { const was = cellsOf(scene, q), c = was.slice(); let lost = false; for (let i = 0; i < c.length; i++) if (c[i] & cells[i]) { c[i] &= ~cells[i]; lost = true; } if (lost) { up[F(q.id, "cells")] = pack(c); if (q.pins) up[F(q.id, "pins")] = keepPins(T, q.pins, was, c); ids.push(q.id); } }
  remember(scene, ids); brush.id = id; brush.points = true; brush.erase = false;
  if (old) { up[F(id, "cells")] = pack(cells); up[F(id, "pins")] = pins; up[F(id, "seed")] = null; }
  else { const RANK = ["capital", "city", "port", "town", "castle", "village"], town = (atlasOf(scene).places ?? []).filter(p => p.name && RANK.includes(p.type) && cells[cellAt(T, p.u, p.v)]).sort((a, b) => RANK.indexOf(a.type) - RANK.indexOf(b.type) || (b.artSize ?? 100) - (a.artSize ?? 100))[0]; up[F(id)] = fresh(all, town, { cells: pack(cells), pins, seed: null }); }
  await scene.update(up); changed(); if (!old) openMark(id);
}
const fresh = (all, town, more) => { const n = all.length, [color, color2, pattern, emblem] = ARMS.find(a => !all.some(r => r.color === a[0] && r.pattern === a[2])) ?? ARMS[n % ARMS.length]; return { name: town?.name || `Kingdom ${n + 1}`, text: "", pub: false, color, color2, pattern, emblem, capital: town?.id ?? null, at: null, gods: [], ruler: "", log: [[realDay(), "peace"]], ...more }; };
/** Land that grew by itself has the outline of every hill: a few straight lines are enough. */
function plain(T, all, cells) { const list = [...all.filter(r => r.cells).map(r => unpack(r.cells, T.w * T.h)), cells], k = list.length, N = network(T, list, 1, all.filter(r => r.cells).map(r => r.pins)), next = fewer(N.arcs, k, 5, true), { land } = redraw(T, N, N.arcs, next, [k], () => cells); return { cells: land.get(k) ?? cells, pins: { l: pointsOf(T, next, k), w: [] } }; }

/* ---------------------------------------------------------------- how far it reaches */
let live = null;
/** The slider: what grew by itself grows anew; what was painted or rubbed out by hand stays so. */
export async function reach(km, done = false) {
  const scene = homeScene(), r = chosen(); if (!r?.seed) return; const T = await terrain(scene), others = realmsOf(scene).filter(q => q.id !== r.id), grow = (t, to) => plain(T, others, grown(T, r.seed.u, r.seed.v, to * perKm(scene), t)); live = live?.id === r.id ? live : (() => { const taken = takenBy(T, others); return { id: r.id, taken, now: cellsOf(scene, r), old: grow(taken, r.seed.km).cells }; })();
  const grew = grow(live.taken, km), next = grew.cells.slice(); let byHand = false; for (let i = 0; i < next.length; i++) { const was = live.old[i], is = live.now[i]; if (was !== is) byHand = true; if (was && !is) next[i] = 0; else if (is & ~was) next[i] |= is & ~was; } sketch(scene, r, next, T); if (!done) return;
  live = null; remember(scene, [r.id]); await scene.update({ [F(r.id, "cells")]: pack(next), [F(r.id, "pins")]: byHand ? r.pins ? keepPins(T, r.pins, cellsOf(scene, r), next) : null : grew.pins, [F(r.id, "seed")]: { ...r.seed, km } }); clearSketch();
}
/** All land that belongs to nobody goes to the nearest kingdom. */
export async function shareOut() {
  const scene = homeScene(), T = await terrain(scene), all = realmsOf(scene).filter(r => r.state !== "fallen" && r.cells).slice(0, 250), n = T.w * T.h; if (!all.length) return ui.notifications.warn("Make a kingdom first."); const taken = takenBy(T, realmsOf(scene).filter(r => r.state === "fallen")), seeds = []; all.forEach((r, k) => { const c = cellsOf(scene, r); for (let i = 0; i < n; i++) if (c[i] & 1) seeds.push([i, k + 1]); });
  const own = spread(T, seeds, taken, Infinity), up = {}; all.forEach((r, k) => { const c = cellsOf(scene, r).slice(); for (let i = 0; i < n; i++) if (own[i] === k + 1) c[i] |= 1; const t = pack(c); if (t !== r.cells) up[F(r.id, "cells")] = t; }); if (!Object.keys(up).length) return ui.notifications.info("No land is free."); remember(scene, all.map(r => r.id)); await scene.update(up); changed();
}

/* ---------------------------------------------------------------- the brush */
let pen = null, ring = null, draft = null;
function clearSketch() { if (draft && !draft.destroyed) draft.destroy({ texture: true, baseTexture: true }); draft = null; }
/** Quick and rough while the hand moves; the fine borders come when it rests. */
function sketch(scene, r, cells, T) {
  clearSketch(); const c = document.createElement("canvas"); c.width = T.w; c.height = T.h; const x = c.getContext("2d"), d = x.createImageData(T.w, T.h), n = parseInt(r.color.slice(1), 16); for (let i = 0; i < cells.length; i++) if (cells[i]) { d.data[i * 4] = n >> 16; d.data[i * 4 + 1] = n >> 8 & 255; d.data[i * 4 + 2] = n & 255; d.data[i * 4 + 3] = 150; } x.putImageData(d, 0, 0);
  const R = worldRect(scene); if (!R) return; draft = new PIXI.Sprite(new PIXI.Texture(new PIXI.BaseTexture(c))); draft.name = `${MODULE_ID}-realm-draft`; draft.eventMode = "none"; draft.position.set(R.x, R.y); draft.width = R.width; draft.height = R.height; canvas.interface.addChild(draft);
}
function halo(e) { if (!canvas?.ready) return; if (!ring || ring.destroyed || !ring.parent) { ring = new PIXI.Graphics(); ring.eventMode = "none"; ring.name = `${MODULE_ID}-realm-ring`; canvas.interface.addChild(ring); } const p = canvas.canvasCoordinatesFromClient({ x: e.clientX, y: e.clientY }), k = canvas.stage.scale.x; ring.clear(); if (brush.waiting || !brush.id || brush.points) return; ring.lineStyle(2 / k, brush.erase || e.altKey ? 0xd8483c : 0xf3e6c8, .95).drawRect(p.x - brush.size / k, p.y - brush.size / k, 2 * brush.size / k, 2 * brush.size / k); }
const unhalo = () => { if (ring && !ring.destroyed) ring.destroy(); ring = null; };
let penning = null;
export function putAway() { penning?.(); brush.waiting = false; pen = null; live = null; clearSketch(); unhalo(); }
let tap = null;                                          // by its points: a click only chooses whose
async function down(e) {
  if (carto.tool !== "realm" || e.button !== 0 || e.target !== view() || document.getElementById("tarlan-sandbox-line")) return; const scene = homeScene(), at = placeAt(e.clientX, e.clientY, scene); if (!at) return; if (!brush.waiting && brush.points) { tap = { x: e.clientX, y: e.clientY, at }; return; } e.preventDefault(); e.stopImmediatePropagation(); if (brush.waiting) return found(at.u, at.v);
  const mine = pen = { x: e.clientX, y: e.clientY, at, moved: false, up: false, alt: e.altKey, path: [at] }; const T = await terrain(scene); if (pen !== mine) return; mine.T = T; mine.scene = scene; mine.all = realmsOf(scene); if (mine.moved) begin(mine); if (mine.up) end(mine);
}
function begin(p) {
  if (p.cells) return true; let r = p.all.find(q => q.id === brush.id); if (!r) { r = ownerAt(p.scene, p.at.u, p.at.v, p.all); if (r) { brush.id = r.id; changed(); } } if (!r) { if (!p.told) { p.told = true; ui.notifications.warn("Choose a kingdom in the panel first, or make a new one."); } return false; }
  p.r = r; p.cells = cellsOf(p.scene, r).slice(); p.taken = takenBy(p.T, p.all, r.id); p.erase = brush.erase || p.alt; p.what = p.T.land[cellAt(p.T, p.at.u, p.at.v)] > .3 ? 1 : 2; for (const q of p.path) lay(p, q); p.path = null; sketch(p.scene, r, p.cells, p.T); return true;
}
function lay(p, q) { const R = worldRect(p.scene), r = brush.size / canvas.stage.scale.x / R.width * p.T.w, a = p.last ?? q, n = Math.max(1, Math.ceil(Math.hypot((q.u - a.u) * p.T.w, (q.v - a.v) * p.T.h) / .8)); for (let i = 1; i <= n; i++) if (dab(p.T, p.cells, p.taken, a.u + (q.u - a.u) * i / n, a.v + (q.v - a.v) * i / n, r, p.what, p.erase, brush.take)) p.hit = true; p.last = q; }
function move(e) {
  if (carto.tool !== "realm") { if (ring) unhalo(); return; } if (e.target === view() || pen) halo(e); const p = pen; if (!p || !p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 4) return; p.moved = true; e.stopImmediatePropagation(); const at = placeAt(e.clientX, e.clientY, p.scene); if (!at) return; if (p.path) { p.path.push(at); if (p.T) begin(p); return; } if (!p.cells) return; lay(p, at); if (!p.soon) p.soon = requestAnimationFrame(() => { p.soon = null; if (pen === p) sketch(p.scene, p.r, p.cells, p.T); });
}
function up(e) { const p = pen, t = tap; tap = null; if (t && carto.tool === "realm" && Math.hypot(e.clientX - t.x, e.clientY - t.y) < 5) { const r = ownerAt(homeScene(), t.at.u, t.at.v, realmsOf(homeScene())); if (r && r.id !== brush.id) choose(r.id); } if (!p) return; e.stopImmediatePropagation(); p.up = true; if (p.T) end(p); }
async function end(p) {
  pen = null; if (!p.moved) { const r = ownerAt(p.scene, p.at.u, p.at.v, p.all); if (r && r.id !== brush.id && !p.alt) return choose(r.id); if (!brush.id) return; begin(p); }
  if (!p.hit) return clearSketch(); const up = { [F(p.r.id, "cells")]: pack(p.cells) }, ids = [p.r.id]; if (brush.take && !p.erase) for (const q of p.all) if (q.id !== p.r.id && q.cells) { const c = cellsOf(p.scene, q).slice(); let lost = false; for (let i = 0; i < c.length; i++) if (c[i] & p.cells[i]) { c[i] &= ~p.cells[i]; lost = true; } if (lost) { up[F(q.id, "cells")] = pack(c); if (q.pins) up[F(q.id, "pins")] = keepPins(p.T, q.pins, cellsOf(p.scene, q), c); ids.push(q.id); } }
  if (p.r.pins) up[F(p.r.id, "pins")] = keepPins(p.T, p.r.pins, cellsOf(p.scene, p.r), p.cells); remember(p.scene, ids); await p.scene.update(up); clearSketch(); changed();
}
window.addEventListener("pointerdown", down, true); window.addEventListener("pointermove", move, true); for (const t of ["pointerup", "pointercancel"]) window.addEventListener(t, up, true);
window.addEventListener("keydown", (e) => { if (carto.tool !== "realm" || e.target?.matches?.("input, textarea, select")) return; const z = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z"; if (z && brush.past.length || e.key === "Escape" && brush.waiting) { e.preventDefault(); e.stopImmediatePropagation(); if (z) undoLand(); else { brush.waiting = false; hint(null); changed(); } } }, true);
Hooks.on("canvasTearDown", () => { putAway(); forget(); });
