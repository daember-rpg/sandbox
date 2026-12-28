/**
 * Up close a painted map is painted again, only what is on the screen and as finely as the screen can show, and laid
 * exactly over the map: under the tokens, with the same season and corruption. So one map can be looked at from the
 * whole continent down to a single valley.
 */
import { MODULE_ID } from "./constants.js";
import { mapRect } from "./atlas.js";
import { paintedOf, paintedNow, paintedPart } from "./painted.js";
import { dressing, dressPart } from "./seasons.js";

export const CLOSEST = 8;            // how far one can zoom in on a painted map (Foundry's own limit is 3)
let sprite = null, raw = null, rt = null, last = null, timer = null, at = 0, usual;
export const closeupNow = () => sprite && last;
function away() { if (sprite && !sprite.destroyed) sprite.destroy(); sprite = null; last = null; for (const t of [raw, rt]) if (t && !t.baseTexture?.destroyed) t.destroy(true); raw = rt = null; }
const fine = () => { try { return { full: 1, balanced: .9, light: .6 }[game.settings.get(MODULE_ID, "paintedDetail")] ?? .9; } catch { return .9; } };
/** What is on the screen now, in map units, and how many pixels a unit should have there. */
function sight() {
  const L = paintedNow(), r = mapRect(), k = r.width / L.units[0], s = canvas.stage.scale.x, a = canvas.canvasCoordinatesFromClient({ x: 0, y: 0 }), b = canvas.canvasCoordinatesFromClient({ x: innerWidth, y: innerHeight });
  return { box: [(a.x - r.x) / k, (a.y - r.y) / k, (b.x - r.x) / k, (b.y - r.y) / k], need: s * k * Math.min(2, canvas.app.renderer.resolution || 1) * fine(), k, r };
}
export function drawCloseup(force = false) {
  clearTimeout(timer); timer = null; const c = canvas?.ready && paintedOf(canvas.scene) ? dressing() : null, L = c && paintedNow(); if (!L?.rt || L.id !== canvas.scene.id) return away();
  const { box, need, k, r } = sight(), [uw, uh] = L.units, has = L.rt.width / uw; if (need < has * 1.2) return away();
  const mx = (box[2] - box[0]) * .14, my = (box[3] - box[1]) * .14, see = [Math.max(0, box[0]), Math.max(0, box[1]), Math.min(uw, box[2]), Math.min(uh, box[3])]; if (see[2] - see[0] < .5 || see[3] - see[1] < .5) return away();
  if (!force && last && last.stamp === L.stamp && last.mesh === c.mesh && sprite?.parent && see.every((n, i) => i < 2 ? n >= last.box[i] - .01 : n <= last.box[i] + .01) && need < last.need * 1.25 && need > last.need * .7) return;
  const b = [Math.max(0, box[0] - mx), Math.max(0, box[1] - my), Math.min(uw, box[2] + mx), Math.min(uh, box[3] + my)], most = Math.min(4096, canvas.app.renderer.gl?.getParameter(canvas.app.renderer.gl.MAX_TEXTURE_SIZE) ?? 4096), dens = Math.min(need, 24, most / (b[2] - b[0]), most / (b[3] - b[1]));
  const part = paintedPart(b, dens, raw); if (!part) return away(); if (raw && raw !== part) raw.destroy(true); raw = part; const uv = [b[0] / uw, b[1] / uh, b[2] / uw, b[3] / uh], done = dressPart(raw, uv, rt), old = rt !== done ? rt : null; rt = done;
  if (!sprite || sprite.destroyed || sprite.parent !== c.mesh.parent) { if (sprite && !sprite.destroyed) sprite.destroy(); sprite = new PIXI.Sprite(rt); sprite.eventMode = "none"; sprite.name = `${MODULE_ID}-closeup`; hang(sprite, c.mesh); } else sprite.texture = rt;
  old?.destroy(true); sprite.position.set(r.x + b[0] * k, r.y + b[1] * k); sprite.width = (b[2] - b[0]) * k; sprite.height = (b[3] - b[1]) * k; last = { box: b, need, stamp: L.stamp, mesh: c.mesh, dens };
}
/** Right over the map's own picture and under everything else that stands on it. */
function hang(s, mesh) { s.elevation = mesh.elevation; s.sortLayer = mesh.sortLayer; s.sort = (mesh.sort ?? 0) + .1; s.zIndex = (mesh.zIndex ?? 0) + .1; const p = mesh.parent; p.addChildAt(s, p.getChildIndex(mesh) + 1); if ("sortDirty" in p && p.sortableChildren) p.sortDirty = true; }
/** While the view moves, now and then; once it rests, always. */
function moved() { const t = performance.now(); if (t - at > 260) { at = t; drawCloseup(); } clearTimeout(timer); timer = setTimeout(() => { at = performance.now(); drawCloseup(); }, 90); }
Hooks.on("canvasPan", () => { if (canvas?.ready && (sprite || paintedOf(canvas.scene))) moved(); });
Hooks.on("tarlanSandbox.dressed", () => { try { drawCloseup(true); } catch (err) { console.warn(`${MODULE_ID} | closeup`, err); } });
Hooks.on("canvasTearDown", () => { clearTimeout(timer); timer = null; away(); });
/** Only painted maps can be looked at from this near. */
for (const h of ["canvasInit", "canvasReady"]) Hooks.on(h, () => { const C = globalThis.CONFIG?.Canvas; if (!C) return; if (usual === undefined) usual = { v: C.maxZoom }; C.maxZoom = paintedOf(canvas.scene)?.base ? Math.max(CLOSEST, usual.v ?? 0) : usual.v; });
