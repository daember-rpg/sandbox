/**
 * Regions: some kingdoms together, cut out of the world map and shown on a larger map of their own. The region is a scene
 * that everyone can walk into by himself, from the bar at the foot of the screen or from a kingdom's card, and back again.
 * Scene flag `region`: { of: the world map, realms: ids, fine: how much larger what is made here is drawn }. The world map
 * lists it among its areas ({ sceneId, u0…v1, region: true }). It has no places of its own: see `lowered` in atlas.js.
 */
import { MODULE_ID } from "./constants.js";
import { worldOf, regionOf, saveAtlas, newId, mapRect, toArea, toWorldUV, toUV, fromUV } from "./atlas.js";
import { homeScene } from "./chronicle.js";
import { paintedOf, newPaintedScene } from "./painted.js";
import { landMask } from "./seasons.js";
import { areaCalibration, profileOf } from "./calibration.js";
import { realmsOf, cellsOf } from "./realms.js";
import { gridOf, unpack, terrain, borders } from "./realm-land.js";
import { bannerURL } from "./apps/map-icons.js";

const esc = (t) => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const D = () => foundry.applications.api.DialogV2, look = (r) => ({ color: r.color, color2: r.color2, pattern: r.pattern, icon: `fa-${r.emblem ?? "crown"}`, state: r.state });
const maySee = (s) => !!s && (game.user.isGM || (s.testUserPermission?.(game.user, "OBSERVER") ?? true));
/** The regions of a world map that whoever sits here may walk into. */
export const regionsOf = (home = homeScene()) => (home?.getFlag?.(MODULE_ID, "atlas")?.areas ?? []).filter(a => a.region).map(area => ({ area, scene: game.scenes.get(area.sceneId) })).filter(q => q.scene && maySee(q.scene)).map(q => ({ ...q, id: q.scene.id, name: q.scene.name, realms: regionOf(q.scene)?.realms ?? [], open: (q.scene.ownership?.default ?? 2) >= 2 }));

/* ---------------------------------------------------------------- making one */
const DIRECTION = (u, v) => { const x = u < .4 ? "west" : u > .6 ? "east" : "", y = v < .36 ? "north" : v > .64 ? "south" : ""; return x || y ? `The ${y}${x}` : "The heartlands"; };
/** The part of the world map that holds all of these kingdoms, with room around them and the sea before their coasts. */
export function frameOf(home, realms) {
  const g = gridOf(home); let x0 = g.w, y0 = g.h, x1 = -1, y1 = -1; for (const r of realms) { const c = cellsOf(home, r); for (let i = 0; i < c.length; i++) if (c[i]) { const x = i % g.w, y = (i - x) / g.w; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } } if (x1 < 0) return null;
  const size = Math.max(.16, Math.min(1, Math.max((x1 + 1 - x0) / g.w, (y1 + 1 - y0) / g.h) * 1.14)), put = (a, b) => Math.max(0, Math.min(1 - size, (a + b) / 2 - size / 2)), u0 = put(x0 / g.w, (x1 + 1) / g.w), v0 = put(y0 / g.h - .035, (y1 + 1) / g.h);      // peaks and towers reach up
   return { u0: +u0.toFixed(5), v0: +v0.toFixed(5), u1: +(u0 + size).toFixed(5), v1: +(v0 + size).toFixed(5) };
}
export async function newRegion(first = null) {
  const home = homeScene(), all = realmsOf(home).filter(r => r.cells); if (!paintedOf(home)) return ui.notifications.warn("Regions are made from the painted map. Under a map of your own, use Area maps."); if (!all.length) return ui.notifications.warn("Make a kingdom first: a region is one or more kingdoms.");
  const ask = await D().wait({ window: { title: "New region", icon: "fa-solid fa-map" }, classes: ["tarlan-sandbox", "embermark", "ts-place-dialog"],
    content: `<p>Which kingdoms belong to it?</p><div class="ts-region-pick">${all.map(r => `<label><input type="checkbox" name="realm" value="${esc(r.id)}" ${r.id === first ? "checked" : ""}><img src="${bannerURL(look(r))}" alt=""><span>${esc(r.name)}</span></label>`).join("")}</div><label class="ts-moment-sub">Its name <input type="text" name="name" maxlength="60" placeholder="by itself: the west, the heartlands…"></label><label class="ts-check"><input type="checkbox" name="open" checked> Your players may walk into it</label>`,
    buttons: [{ action: "go", label: "Make the region", icon: "fa-solid fa-map", default: true, callback: (_e, b) => ({ ids: [...b.form.querySelectorAll('[name="realm"]:checked')].map(x => x.value), name: b.form.elements.name.value.trim(), open: b.form.elements.open.checked }) }, { action: "no", label: "Cancel", callback: () => null }], rejectClose: false }).catch(() => null);
  if (!ask || typeof ask !== "object") return; const realms = all.filter(r => ask.ids.includes(r.id)); if (!realms.length) return ui.notifications.warn("Choose at least one kingdom."); return makeRegion(home, realms, ask);
}
export async function makeRegion(home, realms, { name = "", open = true } = {}) {
  const area = frameOf(home, realms), size = area ? area.u1 - area.u0 : 1; if (!area) return; if (size > .8) return ui.notifications.warn("That is almost the whole map. Choose fewer kingdoms, so that there is something to see from closer.");
  const taken = new Set(regionsOf(home).map(r => r.name)); name ||= DIRECTION((area.u0 + area.u1) / 2, (area.v0 + area.v1) / 2); if (taken.has(name)) name = `${name}: ${realms.map(r => r.name).join(", ")}`.slice(0, 80);
  const secret = !!home.getFlag(MODULE_ID, "secret"); if (secret) open = false;      // a hidden map has hidden regions
  const fine = +Math.max(1.2, (1 / size) ** .75).toFixed(2), scene = await newPaintedScene({ name, src: `modules/${MODULE_ID}/assets/painted/sea.webp`, W: home.width, H: home.height, distance: +((home.grid?.distance ?? 30) * size).toFixed(2), more: { navigation: !secret, ownership: { default: open ? 2 : 0 } },
    flags: { mapRole: "area", ...(secret ? { secret: true } : {}), region: { of: home.id, realms: realms.map(r => r.id), fine }, atlas: { places: [], strokes: [], corruption: null, power: 1, reach: 0, spread: null, areas: [], lords: [], wards: [], hidden: {} } } }); if (!scene) return;
  const cal = areaCalibration(home, area, scene), mine = profileOf(home), up = { [`flags.${MODULE_ID}.painted`]: { base: `region:${scene.id}`, rev: 1, cells: {}, made: {}, land: null, towns: true } }; if (cal) up[`flags.${MODULE_ID}.calibration`] = { ...cal, fromWorld: true };
  if (mine) up[`flags.${MODULE_ID}.mapProfile`] = { ...foundry.utils.deepClone(mine), hand: null, climate: { ...mine.climate, zones: (mine.climate?.zones ?? []).map(z => ({ ...z, ...toArea(area, z.u, z.v), r: z.r / size })) } };
  await scene.update(up); await saveAtlas(a => { a.areas.push({ id: newId(), sceneId: scene.id, region: true, ...area }); }, home); await enter(scene.id); return scene;
}
export async function dropRegion(id) {
  const home = homeScene(), s = game.scenes.get(id); if (!s) return; const ok = await D().confirm({ window: { title: "Remove the region" }, content: `<p>Remove <b>${esc(s.name)}</b>? Its towns, rivers and roads stay on the main map. Mountains and forests you added there are lost.</p>` }).catch(() => false); if (!ok) return;
  if (canvas.scene.id === id) await enter(home.id); await saveAtlas(a => { a.areas = a.areas.filter(x => x.sceneId !== id); }, home); await s.delete();
}
export const openRegion = (id, open) => game.scenes.get(id)?.update({ "ownership.default": open ? 2 : 0 });

/** A map that only the GM knew: from now on the players may come here. */
export async function unveil(scene = homeScene()) { const ok = await D().confirm({ window: { title: "Open this map" }, content: `<p>Let your players see <b>${esc(scene.name)}</b> from now on? They can open it themselves then. Places you have not revealed stay hidden.</p>` }).catch(() => false); if (ok) await scene.update({ navigation: true, "ownership.default": 2, [`flags.${MODULE_ID}.secret`]: false }); }

/* ---------------------------------------------------------------- walking in and out: each for himself */
let bound = null;
export async function enter(id, at = null) {
  const s = game.scenes.get(id); if (!s || canvas.loading || canvas.scene?.id === id) return; if (!maySee(s)) return ui.notifications.info("You cannot go there yet.");
  const from = canvas.scene, A = worldOf(from)?.area, c = toUV(canvas.stage.pivot), here = at ?? (A && homeScene().id === id ? { u: (A.u0 + A.u1) / 2, v: (A.v0 + A.v1) / 2, k: 1 / (A.u1 - A.u0) } : A ? null : toWorldUV({ u0: 0, v0: 0, u1: 1, v1: 1 }, c.u, c.v)); bound = { id, here }; await s.view();
}
/** Arriving: over the spot one came for, or with the whole region in sight. */
function arrive() {
  const b = bound; bound = null; if (!b || canvas.scene?.id !== b.id) return; const A = worldOf()?.area, R = mapRect(), fit = Math.min(innerWidth / R.width, innerHeight / R.height); if (!b.here || A && !b.here.exact) return canvas.pan({ x: R.x + R.width / 2, y: R.y + R.height / 2, scale: fit }); const q = A ? toArea(A, b.here.u, b.here.v) : b.here, p = fromUV(q.u, q.v); canvas.pan({ x: p.x, y: p.y, scale: Math.min(fit * (A ? 2.2 : Math.max(1, (b.here.k ?? 1.6) * .8)), 1.2) });
}
let bar = null;
/** The bar at the foot of the screen: the whole map, and its regions. Only there when there are any. */
export function drawWay() {
  const home = canvas?.ready && canvas.scene ? homeScene() : null, all = home ? regionsOf(home) : []; if (!all.length) { bar?.remove(); bar = null; return; } if (!bar) { bar = document.createElement("nav"); bar.id = "tarlan-sandbox-way"; bar.className = "tarlan-sandbox embermark"; bar.setAttribute("aria-label", "Maps"); document.body.append(bar); bar.addEventListener("click", (e) => { const id = e.target.closest("button")?.dataset.go; if (id) enter(id); }); }
  const now = canvas.scene.id, b = (id, icon, name, shut) => `<button type="button" data-go="${esc(id)}" class="${id === now ? "on" : ""}" ${id === now ? 'aria-current="true"' : ""} ${shut ? 'title="Your players do not see it"' : ""}><i class="fa-solid ${icon}"></i>${esc(name)}${shut ? ` <i class="fa-solid fa-eye-slash"></i>` : ""}</button>`; bar.innerHTML = b(home.id, "fa-earth-europe", home.name.replace(/ \(painted\)( \d+)?$/, ""), false) + all.map(r => b(r.id, "fa-map", r.name, game.user.isGM && !r.open)).join("");
}

/* ---------------------------------------------------------------- cut out: the neighbours' land lies in the shade */
let veil = null, veilKey = null, seq = 0;
export function dropVeil() { if (veil && !veil.destroyed) veil.destroy({ children: true, texture: true, baseTexture: true }); veil = null; veilKey = null; }
export async function drawVeil() {
  const my = ++seq, scene = canvas?.ready ? canvas.scene : null, reg = regionOf(scene), w = reg ? worldOf(scene) : null; if (!w) return dropVeil(); const list = realmsOf(w.scene).filter(r => reg.realms.includes(r.id) && r.cells), key = JSON.stringify([scene.id, list.map(r => [r.cells, r.pins]), paintedOf(scene)?.rev, paintedOf(w.scene)?.rev]); if (veil && !veil.destroyed && veilKey === key) return; if (!list.length) return dropVeil();
  const T = await terrain(w.scene), n = T.w * T.h, W = 1000, H = Math.round(W * scene.height / scene.width), land = await shoreOf(scene, W, H), { masks } = borders(T, list.map(r => unpack(r.cells, n)), [], W, H, null, w.area, list.map(r => r.pins)); if (my !== seq || canvas.scene !== scene) return; dropVeil();
  const c = document.createElement("canvas"); c.width = W; c.height = H; const x = c.getContext("2d"), d = x.createImageData(W, H); for (let p = 0; p < W * H; p++) { let m = 0; for (const q of masks) if (q && q[p] > m) m = q[p]; const v = (land ? land[p] : 255) * (255 - m) / 255; d.data[p * 4] = 24; d.data[p * 4 + 1] = 26; d.data[p * 4 + 2] = 30; d.data[p * 4 + 3] = v * .5; } x.putImageData(d, 0, 0);
  const R = mapRect(); veil = new PIXI.Sprite(new PIXI.Texture(new PIXI.BaseTexture(c))); veil.name = `${MODULE_ID}-veil`; veil.eventMode = "none"; veil.position.set(R.x, R.y); veil.width = R.width; veil.height = R.height; veilKey = key; const i = canvas.interface.children.findIndex(q => q.name === `${MODULE_ID}-realms` || q.name === `${MODULE_ID}-places`); canvas.interface.addChildAt(veil, i < 0 ? canvas.interface.children.length : i);
}
/** How much of each point of a w × h picture of this scene is land, 0…255. */
export async function shoreOf(scene, w, h) { const m = await landMask(scene).catch(() => null); if (!m?.land) return null; const c = document.createElement("canvas"); c.width = m.w; c.height = m.h; const x = c.getContext("2d"), d = x.createImageData(m.w, m.h), k = m.land.some?.(q => q > 1) ? 1 : 255; for (let i = 0; i < m.land.length; i++) d.data[i * 4 + 3] = m.land[i] * k > 110 ? 255 : 0; x.putImageData(d, 0, 0); const e = document.createElement("canvas"); e.width = w; e.height = h; const y = e.getContext("2d", { willReadFrequently: true }); y.drawImage(c, 0, 0, w, h); const q = y.getImageData(0, 0, w, h).data, a = new Uint8Array(w * h); for (let i = 0; i < a.length; i++) a[i] = q[i * 4 + 3]; return a; }

Hooks.on("canvasReady", () => { arrive(); drawWay(); });
Hooks.on("canvasTearDown", () => { seq++; dropVeil(); });
Hooks.on("tarlanSandbox.drawn", () => { drawVeil().catch(err => console.warn(`${MODULE_ID} | region`, err)); });
for (const h of ["createScene", "deleteScene", "updateScene"]) Hooks.on(h, () => setTimeout(drawWay, 0));
// a region scene thrown away from the sidebar leaves the world map's list as well
Hooks.on("deleteScene", (s) => { const r = regionOf(s), home = r && game.scenes.get(r.of); if (home && game.user.isGM && (game.users.activeGM?.isSelf ?? true) && home.getFlag(MODULE_ID, "atlas")?.areas?.some(a => a.sceneId === s.id)) saveAtlas(a => { a.areas = a.areas.filter(x => x.sceneId !== s.id); }, home); });
