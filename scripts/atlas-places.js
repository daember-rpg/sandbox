/**
 * Places the GM sets on the map by hand: cities, towns, castles, ports, ruins, region names…
 * Drawn as ink-and-parchment markers above the map. Players only see the ones revealed to them,
 * and small places only appear once you zoom in.
 */
import { MODULE_ID } from "./constants.js";
import { landMask } from "./seasons.js";
import { townKit, readyTowns, townPiece, spriteOf, paintedOf, SCALE } from "./painted.js";
import { refreshSmoke, teardownSmoke } from "./atlas-smoke.js";
import { refreshNight, teardownNight } from "./night.js";
import { refreshClash, teardownClash } from "./clash.js";
import { SCRIPTS, scriptOf, colorOf, inscriptionOf, canRead, layRunes, drawGlyph, drawRing } from "./runes.js";
import { transformFor } from "./calibration.js";
import { regionOf, atlasOf, layerOn, fromUV, mapRect, maskSampler, corruptionPower, corruptionReach, worldOf, wardsOf, setBlightFn, lordLayers, kmToPx, eyes, visibleOn, wardRadius, blightAtCanvas } from "./atlas.js";

/** icon: Font Awesome solid glyph. */
export const PLACE_TYPES = {
  capital:  { label: "Capital",  icon: "", fa: "fa-crown",             scale: 1.35, zoom: 0 },
  city:     { label: "City",     icon: "", fa: "fa-city",              scale: 1.15, zoom: 0 },
  town:     { label: "Town",     icon: "", fa: "fa-house-chimney",     scale: 0.95, zoom: 1 },
  village:  { label: "Village",  icon: "", fa: "fa-house",             scale: 0.78, zoom: 2 },
  castle:   { label: "Castle",   icon: "", fa: "fa-chess-rook",        scale: 1.0,  zoom: 0 },
  port:     { label: "Port",     icon: "", fa: "fa-anchor",            scale: 0.95, zoom: 1 },
  temple:   { label: "Temple",   icon: "", fa: "fa-place-of-worship",  scale: 0.9,  zoom: 1 },
  tower:    { label: "Tower",    icon: "", fa: "fa-tower-observation", scale: 0.85, zoom: 1 },
  ruin:     { label: "Ruin",     icon: "", fa: "fa-monument",          scale: 0.85, zoom: 1 },
  dungeon:  { label: "Dungeon",  icon: "", fa: "fa-dungeon",           scale: 0.85, zoom: 1 },
  camp:     { label: "Camp",     icon: "", fa: "fa-campground",        scale: 0.78, zoom: 2 },
  danger:   { label: "Danger",   icon: "", fa: "fa-skull",             scale: 0.85, zoom: 1 },
  landmark: { label: "Landmark", icon: "", fa: "fa-star",              scale: 0.85, zoom: 1 },
  label:    { label: "Region name", icon: null, fa: "fa-font",               scale: 1.0,  zoom: 0, text: true },
  sea:      { label: "Sea name",    icon: null, fa: "fa-water",              scale: 1.0,  zoom: 0, text: true },
  mountain: { label: "Mountain name", icon: null, fa: "fa-mountain",         scale: 1.0,  zoom: 0, text: true },
  name:     { label: "Town name",   icon: null, fa: "fa-signature",         scale: 1.0,  zoom: 0, text: true },
  note:     { label: "Small label", icon: null, fa: "fa-pen-nib",            scale: 1.0,  zoom: 1, text: true }
};
export const isText = (type) => !!PLACE_TYPES[type]?.text;
/** How each kind of name is lettered on the map. */
const TEXT_STYLE = {
  label:    { upper: true,  size: 1.6,  weight: "700", italic: false, fill: 0x2e2018, spacing: 0.45, alpha: 0.82 },
  sea:      { upper: false, size: 1.35, weight: "400", italic: true,  fill: 0x1f4a5c, spacing: 0.30, alpha: 0.85 },
  mountain: { upper: true,  size: 0.95, weight: "700", italic: false, fill: 0x5a3a22, spacing: 0.55, alpha: 0.85 },
  name:     { upper: true,  size: 1.75, weight: "700", italic: false, fill: 0xfaf4e2, spacing: 0.05, alpha: 1, edge: 0x1c1d16, edgeWidth: 0.17 },
  note:     { upper: false, size: 0.75, weight: "400", italic: true,  fill: 0x2e2018, spacing: 0.05, alpha: 0.9 }
};
/** Where a place's name sits around its seal ("free": wherever the GM dragged it). */
export const NAME_SPOTS = { below: "Below", above: "Above", right: "Right", left: "Left", free: "Where I drag it", none: "No name" };
export const nameScale = (p) => Math.max(0.3, Math.min(4, (p.nameSize ?? 100) / 100));
export const ZOOMS = { 0: "Always", 1: "From medium zoom", 2: "Only up close", 3: "Only very close" };
/** New things are made for the zoom they are made at: small up close. One switch for the Cartographer and the Atelier. */
export const fit = { on: true };
export const closeness = () => { if (!fit.on || !canvas?.ready || !paintedOf(canvas.scene) || regionOf(canvas.scene)) return 1; const s = screens(); return s > 3.4 ? s / 3 : 1; };

const INK = 0x2e2018, PARCHMENT = 0xf2e4c4;
const FA = ["Font Awesome 6 Pro", "Font Awesome 6 Free", "FontAwesome"];
const SERIF = ["Cinzel", "Modesto Condensed", "serif"];

let root = null;                 // PIXI.Container in canvas.interface
const sprites = new Map();       // place id → { c, place }
export const editing = { on: false };   // the Places tool is active: GM sees every place, at every zoom
export const view = eyes; // the GM previews the map exactly as players see it
const gmView = () => game.user.isGM && !view.asPlayer;
let selected = new Set();
export function setSelected(ids) { selected = new Set(ids); for (const [id, { ring }] of sprites) if (ring) ring.visible = selected.has(id); }

/** Map units per marker unit: markers belong to the map, they grow and shrink with it. */
const unit = () => mapRect().width / 100;

export async function initPlaces() {
  teardownPlaces();
  if (!canvas?.ready) return;
  root = new PIXI.Container(); root.eventMode = "none"; root.sortableChildren = true;
  root.name = `${MODULE_ID}-places`;
  canvas.interface.addChild(root);
  try { await Promise.all([document.fonts.load("700 20px Cinzel"), document.fonts.load(`900 20px "${FA[0]}"`)]); } catch {}
  drawPlaces();
}
export function teardownPlaces() {
  teardownSmoke(); teardownNight(); teardownClash();
  if (pulse) canvas?.app?.ticker?.remove(pulse); pulse = null; lordSprites.clear();
  if (root && !root.destroyed) root.destroy({ children: true });
  root = null; sprites.clear();
}

/** How deep the corruption is under a place (this map's own plus its world map's). */
async function blightAt() {
  const a = atlasOf();
  if (!layerOn(a, "corruption")) return () => 0;
  const local = await maskSampler(a.corruption, corruptionReach(a), await landMask().catch(() => null), wardsOf(a), lordLayers(a)).catch(() => null), lp = corruptionPower(a);
  const w = worldOf();
  const world = w && layerOn(w.atlas, "corruption") ? await maskSampler(w.atlas.corruption, corruptionReach(w.atlas), await landMask(w.scene).catch(() => null), wardsOf(w.atlas, w.scene), lordLayers(w.atlas)).catch(() => null) : null;
  const wp = w ? corruptionPower(w.atlas) : 0;
  return (u, v) => Math.max(local ? local(u, v) * lp : 0,
    world ? world(w.area.u0 + u * (w.area.u1 - w.area.u0), w.area.v0 + v * (w.area.v1 - w.area.v0)) * wp : 0);
}

let drawSeq = 0;
export async function drawPlaces() {
  if (!root || root.destroyed) return;
  const seq = ++drawSeq;
  if (paintedOf()) await readyTowns().catch(() => null);
  const blight = await blightAt();
  setBlightFn(blight);
  refreshSmoke();
  if (seq !== drawSeq || !root || root.destroyed) return;
  for (const ch of root.removeChildren()) ch.destroy({ children: true });
  sprites.clear(); lordSprites.clear(); wardSprites.clear();
  const a = atlasOf();
  refreshNight(a, blight); refreshClash(); Hooks.callAll("tarlanSandbox.drawn");
  root.alpha = a.opacity?.places ?? 1;
  if (!layerOn(a, "places")) return;
  drawLords(a);
  drawWards(a);
  for (const p of a.places) {
    if (!gmView() && !p.revealed) continue;
    putMarker(p, blight(p.u, p.v));
  }
  refreshZoom();
}
function putMarker(p, depth) {
  const c = buildMarker(p, !isText(p.type) && depth > 0.42);
  root.addChild(c);
  // selection ring for the GM's multi-select
  const b = c.coreBounds ?? c.getLocalBounds(), ring = new PIXI.Graphics();
  ring.lineStyle({ width: unit() * 0.08, color: 0xc8743f, alpha: 1 }).drawRoundedRect(b.x - unit() * 0.15, b.y - unit() * 0.15, b.width + unit() * 0.3, b.height + unit() * 0.3, unit() * 0.25);
  ring.visible = selected.has(p.id); c.addChild(ring);
  sprites.set(p.id, { c, place: p, ring });
}
/** Show a place with changes that aren't saved yet (while its window is open, or its name is dragged). */
export function previewPlace(id, changes) {
  const s = sprites.get(id); if (!s || !root || root.destroyed) return;
  const p = { ...(atlasOf().places.find(q => q.id === id) ?? s.place), ...changes, _ghost: !!(changes.art ?? changes.artSize) };
  s.c.destroy({ children: true });
  putMarker(p, blightAtCanvas(fromUV(p.u, p.v)));
  refreshZoom();
}

function buildMarker(p, blighted = false) {
  const T = PLACE_TYPES[p.type] ?? PLACE_TYPES.landmark;
  const size = [0.8, 1, 1.3][Math.max(0, Math.min(2, (p.size ?? 2) - 1))];
  const u = unit() * size * T.scale;
  const c = new PIXI.Container();
  const pos = fromUV(p.u, p.v);
  c.position.set(pos.x, pos.y);
  c.zIndex = isText(p.type) ? 0 : 10 + T.scale;

  const K = p.art ? townKit() : null, piece = K ? townPiece(p, K) : null;
  if (piece) {
    // a town drawn on the land: here only its name, and where to take hold of it
    const m = K.P.pieces[p.art], per = mapRect().width / K.units[0], w = piece[3] / 10 * per, h = w * m.r[3] / m.r[2], base = unit() * 0.8, k = nameScale(p), st = TEXT_STYLE.name, fs = base * st.size * k;
    c.sealBounds = new PIXI.Rectangle(-w / 2, -h, w, h); c.town = { p, K, per }; if (p._ghost) ghostOf(c);
    const spot = p.nameSpot ?? "below";
    if (p.name && spot !== "none") {
      const t = curvedText(String(p.name).toUpperCase(), { fontFamily: SERIF, fontWeight: st.weight, fontSize: fs, fill: st.fill, letterSpacing: base * st.spacing * k, lineJoin: "round", stroke: st.edge, strokeThickness: base * st.edgeWidth * k }, 0); t.alpha = st.alpha; t.angle = p.angle ?? 0;
      const nw = t.width / 2, nh = t.height / 2, at = { below: [0, nh * 1.1], above: [0, -h - nh], right: [w * .5 + nw + base * .3, -h * .3], left: [-w * .5 - nw - base * .3, -h * .3], free: [(p.nameX ?? 0) * unit(), (p.nameY ?? 1) * unit()] }[spot] ?? [0, nh * 1.1]; t.position.set(...at); c.addChild(t); const spotAt = (s) => ({ below: [0, nh * 1.1 * s], above: [0, -h - nh * s], right: [w * .5 + (nw + base * .3) * s, -h * .3], left: [-w * .5 - (nw + base * .3) * s, -h * .3] }[spot] ?? at); c.letters = { t, nw, nh, fs, most: 30, spotAt };
      c.nameBounds = new PIXI.Rectangle(at[0] - nw, at[1] - nh, nw * 2, nh * 2); c.nameUnit = unit();
    }
    c.coreBounds = c.nameBounds ? c.sealBounds.clone().enlarge(c.nameBounds) : c.sealBounds.clone();
  } else if (isText(p.type)) {
    const st = TEXT_STYLE[p.type];
    const style = {
      fontFamily: SERIF, fontWeight: st.weight, fontStyle: st.italic ? "italic" : "normal", fontSize: u * st.size * nameScale(p),
      fill: st.fill, letterSpacing: u * st.spacing * nameScale(p), lineJoin: "round", stroke: st.edge ?? PARCHMENT, strokeThickness: u * (st.edgeWidth ?? 0.1) * (st.edge === undefined ? 1 : nameScale(p))
    };
    const text = st.upper ? String(p.name ?? "").toUpperCase() : String(p.name ?? "");
    const t = curvedText(text, style, (p.curve ?? 0) / 100);
    t.alpha = st.alpha; t.angle = p.angle ?? 0;
    c.addChild(t); c.letters = { t, fs: u * st.size * nameScale(p), most: p.type === "note" ? 26 : 64 };
  } else {
    const r = u * 0.62;
    // swallowed by the corruption: the marker turns to ash and charcoal
    const paper = blighted ? 0x77716a : PARCHMENT, ink = blighted ? 0x121011 : INK;
    const g = new PIXI.Graphics();
    g.beginFill(0x000000, 0.28).drawCircle(r * 0.08, r * 0.14, r * 1.08).endFill();                 // soft shadow
    g.lineStyle({ width: Math.max(1, r * 0.16), color: ink, alpha: 1 }).beginFill(paper).drawCircle(0, 0, r).endFill();
    g.lineStyle({ width: Math.max(0.5, r * 0.05), color: ink, alpha: 0.5 }).drawCircle(0, 0, r * 0.78);
    if (blighted) {   // a crack across the seal
      g.lineStyle({ width: Math.max(1, r * 0.09), color: ink, alpha: 0.9 });
      g.moveTo(-r * 0.75, -r * 0.45).lineTo(-r * 0.2, -r * 0.05).lineTo(-r * 0.32, r * 0.22).lineTo(r * 0.3, r * 0.5).lineTo(r * 0.7, r * 0.42);
    }
    if (p.type === "capital") g.lineStyle({ width: Math.max(1, r * 0.1), color: 0x9c5a3c }).drawCircle(0, 0, r * 1.22);
    c.addChild(g);
    const icon = new PIXI.Text(T.icon, { fontFamily: FA, fontWeight: "900", fontSize: r * 1.0, fill: ink });
    if (blighted) icon.alpha = 0.75;
    icon.resolution = 3; icon.anchor.set(0.5); c.addChild(icon);
    c.sealBounds = c.getLocalBounds().clone();
    const spot = p.nameSpot ?? "below", k = nameScale(p);
    if (p.name && spot !== "none") {
      const t = new PIXI.Text(p.name, {
        fontFamily: SERIF, fontWeight: "700", fontSize: u * 0.78 * k, fill: blighted ? 0x1c1a19 : INK,
        lineJoin: "round", stroke: blighted ? 0x8f8981 : PARCHMENT, strokeThickness: u * 0.2 * Math.sqrt(k), align: "center"
      });
      t.resolution = 3; t.anchor.set(0.5);
      const w = t.width / 2, h = t.height / 2;
      const at = { below: [0, r * 1.25 + h], above: [0, -r * 1.2 - h], right: [r * 1.35 + w, 0], left: [-r * 1.35 - w, 0], free: [(p.nameX ?? 0) * u, (p.nameY ?? 1.3) * u] }[spot] ?? [0, r * 1.25 + h];
      t.position.set(...at);
      c.addChild(t);
      c.nameBounds = new PIXI.Rectangle(at[0] - w, at[1] - h, w * 2, h * 2); c.nameUnit = u;
    }
  }
  if (!c.letters) c.most = 30 / (u * 0.62);                         // a seal: never more than this many times itself, in screen pixels
  c.coreBounds ??= c.getLocalBounds().clone();   // clicks and the selection ring use the marker, not its ward
  if (p.ward && p.wardKm > 0) {
    // a ward: a ring of light the corruption cannot cross (broken wards show cracked and dim)
    const T = canvas.scene ? transformFor(canvas.scene) : null;
    const rpx = T ? p.wardKm / T.kmPerPx : p.wardKm / 1500 * mapRect().width;
    const g = new PIXI.Graphics(), n = 48;
    const col = p.wardBroken ? 0x6b625a : 0xe8c46a;
    for (let i = 0; i < n; i += 2) {
      const a0 = i / n * Math.PI * 2, a1 = (i + 1) / n * Math.PI * 2;
      g.lineStyle({ width: unit() * (p.wardBroken ? 0.06 : 0.1), color: col, alpha: p.wardBroken ? 0.5 : 0.85 });
      g.moveTo(Math.cos(a0) * rpx, Math.sin(a0) * rpx); g.arc(0, 0, rpx, a0, a1);
    }
    if (!p.wardBroken) g.lineStyle({ width: unit() * 0.5, color: 0xffe6a8, alpha: 0.08 }).drawCircle(0, 0, rpx);
    c.addChildAt(g, 0);
  }
  if (gmView() && !p.revealed) {
    // hidden from players: the GM sees it faded, with a closed eye
    c.alpha = 0.55;
    const eye = new PIXI.Text("", { fontFamily: FA, fontWeight: "900", fontSize: u * 0.42, fill: 0xb3402a, lineJoin: "round", stroke: PARCHMENT, strokeThickness: u * 0.08 });
    eye.resolution = 3; eye.anchor.set(0.5); eye.position.set(...(c.town ? [c.sealBounds.width * .42, -c.sealBounds.height * .9] : [u * 0.55, -u * 0.5]));
    c.addChild(eye);
  }
  return c;
}

/** How many screen-widths the whole map spans right now. */
function screens() { return (canvas.stage.scale.x * mapRect().width) / window.innerWidth; }
function shownAt(p, s) {
  const z = p.near && !regionOf(canvas.scene) ? 3 : p.zoom ?? PLACE_TYPES[p.type]?.zoom ?? 0;
  return z === 0 || (z === 3 && s >= 5.5) || (z === 1 && s >= 1.6) || (z === 2 && s >= 3);
}
export function refreshZoom() {
  if (!root) return;
  const s = screens(), now = canvas.stage.scale.x;
  for (const { c, place } of sprites.values()) {
    // lettering and seals grow with the map only so far: up close the land is what gets bigger
    const l = c.letters; if (l) { const k = Math.min(1, l.most / (l.fs * now)); if (Math.abs(l.t.scale.x - k) > .004) { l.t.scale.set(k); if (l.spotAt) { const at = l.spotAt(k); l.t.position.set(...at); c.nameBounds = new PIXI.Rectangle(at[0] - l.nw * k, at[1] - l.nh * k, l.nw * 2 * k, l.nh * 2 * k); } } } else if (c.most) { const k = Math.min(1, c.most / now); if (Math.abs(c.scale.x - k) > .004) c.scale.set(k); }
    const show = shownAt(place, s);
    c.visible = show || (editing.on && gmView());
    if (!show && c.visible) c.alpha = 0.3; else if (c.visible) c.alpha = (gmView() && !place.revealed) ? 0.55 : 1;
  }
}

/** The place under a canvas point (the visible ones): its seal or its name, whichever is closest. */
export function placeAt(pt) { return hitPlace(pt)?.place ?? null; }
/** The same, telling whether the name itself was hit: { place, name, at: [x, y] of the name in marker units }. */
export function hitPlace(pt) {
  let best = null, bd = Infinity;
  for (const { c, place } of sprites.values()) {
    if (!c.visible) continue;
    const lx = (pt.x - c.x) / c.scale.x, ly = (pt.y - c.y) / c.scale.y;
    for (const [b, name] of c.sealBounds ? [[c.sealBounds, false], [c.nameBounds, true]] : [[c.coreBounds ?? c.getLocalBounds(), false]]) {
      if (!b || lx < b.x || lx > b.x + b.width || ly < b.y || ly > b.y + b.height) continue;
      const cx = b.x + b.width / 2, cy = b.y + b.height / 2, d = Math.hypot(lx - cx, ly - cy) * (name ? 1 : 0.5);   // where they overlap, the seal wins
      if (d < bd) { bd = d; best = { place, name, unit: c.nameUnit, at: name ? [cx / c.nameUnit, cy / c.nameUnit] : null }; }
    }
  }
  return best;
}
/** Move a marker while it is dragged (saved on release). */
/** The name written on the map under a point, following its angle (towns' seals don't count). */
export function hitName(pt) {
  for (const { c, place } of [...sprites.values()].reverse()) {
    const t = c.children[0]; if (!c.visible || !isText(place.type) || !t) continue;
    const a = -(place.angle ?? 0) * Math.PI / 180, dx = pt.x - c.x, dy = pt.y - c.y, x = dx * Math.cos(a) - dy * Math.sin(a), y = dx * Math.sin(a) + dy * Math.cos(a), b = t.getLocalBounds();
    if (x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height) return place;
  }
  return null;
}
export function nudge(id, pt) { const s = sprites.get(id); if (!s) return; if (s.c.town) ghostOf(s.c); s.c.position.set(pt.x, pt.y); }
/** The picture itself, while it is carried or tried on: the painted land still shows it where it was. */
function ghostOf(c) { if (c.ghost) return; const { p, K, per } = c.town, q = townPiece({ ...p, u: 0, v: 0 }, K), g = new PIXI.Container(), sh = spriteOf(K.P, q, true), s = spriteOf(K.P, q); if (!s) return; sh.alpha = .42; g.addChild(sh, s); g.scale.set(per / SCALE); c.addChildAt(g, 0); c.ghost = g; }

/** Open whatever the place is linked to (a journal, a page, an actor — e.g. from Persona). */
export async function openPlace(place) {
  if (!place?.link) return false;
  const doc = await fromUuid(place.link).catch(() => null);
  if (!doc) { if (game.user.isGM) ui.notifications.warn(`${place.name}: the linked document no longer exists.`); return true; }
  if (!game.user.isGM && doc.testUserPermission && !doc.testUserPermission(game.user, "LIMITED")) {
    ui.notifications.info(`You don't know more about ${place.name} yet.`); return true;
  }
  if (doc.documentName === "JournalEntryPage") doc.parent.sheet.render(true, { pageId: doc.id });
  else doc.sheet?.render(true);
  return true;
}

/**
 * A name bent along an arc, letter by letter — for a range of mountains or a curving coast.
 * bend: -1 … 1 (0 = straight; positive bows upward like a hill).
 */
function curvedText(text, style, bend) {
  const box = new PIXI.Container();
  if (Math.abs(bend) < 0.02 || text.length < 2) {
    const t = new PIXI.Text(text, style); t.resolution = 3; t.anchor.set(0.5); box.addChild(t); return box;
  }
  const ps = new PIXI.TextStyle(style);
  const widths = [...text].map(ch => PIXI.TextMetrics.measureText(ch, ps).width + (style.letterSpacing ?? 0));
  const total = widths.reduce((a, b) => a + b, 0);
  const sweep = bend * Math.PI * 0.9;                // radians covered by the whole word
  const R = total / Math.abs(sweep);
  let along = -total / 2;
  [...text].forEach((ch, i) => {
    const mid = along + widths[i] / 2; along += widths[i];
    const a = mid / R * Math.sign(sweep);
    const t = new PIXI.Text(ch, style); t.resolution = 3; t.anchor.set(0.5);
    t.position.set(Math.sin(a) * R * Math.sign(sweep), (R - Math.cos(a) * R) * Math.sign(sweep));
    t.rotation = a;
    box.addChild(t);
  });
  box.pivot.set(0, (R - Math.cos(sweep / 2) * R) * Math.sign(sweep) / 2);
  return box;
}

/* ---------------------------------------------------------------- corruption lords */
const lordSprites = new Map();   // id → { c, lord, ring }
let pulse = null;
const loadTex = async (src) => {
  try { const fn = foundry.canvas?.loadTexture ?? globalThis.loadTexture; if (fn) return await fn(src); } catch {}
  try { const t = PIXI.Texture.from(src); if (!t.baseTexture.valid) await new Promise(r => { t.baseTexture.once("loaded", r); t.baseTexture.once("error", r); }); return t; } catch { return null; }
};
function drawLords(a) {
  for (const l of visibleOn("lords")) {
    if (!l.actor || !Number.isFinite(l.u) || !Number.isFinite(l.v)) continue;     // an area shows a seal once it has a lord
    if (l.u < 0 || l.v < 0 || l.u > 1 || l.v > 1) continue;                       // he rules another part of the world
    if (!gmView() && (!l.revealed || l.secret)) continue;
    // a seal the size of a capital's: dark rim, crimson inner ring, the lord's portrait filling it
    const u = unit(), r = u * 0.48, pos = fromUV(l.u, l.v);
    const c = new PIXI.Container(); c.position.set(pos.x, pos.y); c.zIndex = 50;
    const dead = l.alive === false;
    const glow = new PIXI.Graphics();
    if (!dead) glow.beginFill(0x8a1414, 0.18).drawCircle(0, 0, r * 1.75).endFill().beginFill(0x8a1414, 0.22).drawCircle(0, 0, r * 1.35).endFill();
    c.addChild(glow);
    const back = new PIXI.Graphics();
    back.beginFill(0x000000, 0.35).drawCircle(r * 0.06, r * 0.12, r * 1.08).endFill();
    back.beginFill(0x140c0c).drawCircle(0, 0, r).endFill();
    c.addChild(back);
    const holder = new PIXI.Container(); c.addChild(holder);
    if (l.img) loadTex(l.img).then(tex => {
      if (!tex || holder.destroyed) return;
      const sp = new PIXI.Sprite(tex); sp.anchor.set(0.5);
      const w = tex.orig?.width || tex.width, h = tex.orig?.height || tex.height;
      sp.scale.set((r * 2.0) / Math.max(1, Math.min(w, h)));          // cover the whole seal
      const m = new PIXI.Graphics().beginFill(0xffffff).drawCircle(0, 0, r * 0.93).endFill();
      holder.addChild(sp, m); sp.mask = m;
      if (dead) { sp.tint = 0x77716c; sp.alpha = 0.8; }
    });
    else {
      const sk = new PIXI.Text("\uf54c", { fontFamily: FA, fontWeight: "900", fontSize: r * 0.95, fill: dead ? 0x6f6a66 : 0xd8483c });
      sk.resolution = 3; sk.anchor.set(0.5); holder.addChild(sk);
    }
    const rim = new PIXI.Graphics();
    rim.lineStyle({ width: r * 0.2, color: 0x1a0d0d }).drawCircle(0, 0, r);
    rim.lineStyle({ width: r * 0.09, color: dead ? 0x5f5954 : 0xa31f1f }).drawCircle(0, 0, r * 0.97);
    c.addChild(rim);
    if (dead) {
      const crack = new PIXI.Graphics().lineStyle({ width: r * 0.09, color: 0x0d0a0a, alpha: 0.95 });
      crack.moveTo(-r * 0.8, -r * 0.5).lineTo(-r * 0.15, -r * 0.1).lineTo(-r * 0.3, r * 0.2).lineTo(r * 0.35, r * 0.55).lineTo(r * 0.8, r * 0.45);
      c.addChild(crack);
    }
    // the name only shows while the pointer rests on him
    const t = new PIXI.Text(l.name ?? "", { fontFamily: SERIF, fontWeight: "700", fontSize: u * 0.5, fill: dead ? 0x3a3532 : 0x6b1010,
      lineJoin: "round", stroke: PARCHMENT, strokeThickness: u * 0.11, align: "center" });
    t.resolution = 2; t.anchor.set(0.5, 0); t.position.set(0, r * 1.3); t.visible = false; c.addChild(t);
    c.nameLabel = t;
    c.coreBounds = new PIXI.Rectangle(-r * 1.1, -r * 1.1, r * 2.2, r * 2.2);
    if (gmView() && !l.revealed) {
      c.alpha = 0.6;
      const eye = new PIXI.Text("\uf070", { fontFamily: FA, fontWeight: "900", fontSize: u * 0.42, fill: 0xb3402a, lineJoin: "round", stroke: PARCHMENT, strokeThickness: u * 0.08 });
      eye.resolution = 3; eye.anchor.set(0.5); eye.position.set(r * 0.85, -r * 0.85); c.addChild(eye);
    }
    root.addChild(c);
    lordSprites.set(l.id, { c, lord: l, glow, dead });
  }
  // a living lord's aura breathes slowly
  if (!pulse && canvas?.app?.ticker) {
    let t = 0;
    pulse = (dt) => { t += dt / 60; for (const { glow, dead } of lordSprites.values()) if (!dead && !glow.destroyed) { glow.alpha = 0.65 + 0.35 * Math.sin(t * 1.6); glow.scale.set(1 + 0.06 * Math.sin(t * 1.6)); }
      for (const { runes, c } of wardSprites.values()) if (runes && !c.destroyed) { const n = runes.length, head = (t * 0.045 % 1) * n; for (let i = 0; i < n; i++) { const d = (head - i + n) % n / n; runes[i].alpha = 0.72 + 0.28 * Math.exp(-d * 9); } } };
    canvas.app.ticker.add(pulse);
  }
}
export function lordAt(pt) {
  for (const { c, lord } of lordSprites.values()) {
    const b = c.coreBounds, lx = pt.x - c.x, ly = pt.y - c.y;
    if (lx >= b.x && lx <= b.x + b.width && ly >= b.y && ly <= b.y + b.height) return lord;
  }
  return null;
}
export function nudgeLord(id, pt) { const s = lordSprites.get(id); if (s) s.c.position.set(pt.x, pt.y); }
export async function openLord(lord) {
  const actor = lord?.actor ? await fromUuid(lord.actor).catch(() => null) : null;
  if (!actor) return;
  if (!game.user.isGM && !actor.testUserPermission(game.user, "LIMITED")) return ui.notifications.info(`${lord.name}: little is known of this one.`);
  actor.sheet?.render(true);
}

/** Show a lord's name while the pointer is over his seal (everyone). */
let hovered = null;
export function registerLordHover() {
  let last = 0;
  window.addEventListener("pointermove", (e) => {
    const now = performance.now(); if (now - last < 50) return; last = now;
    if (!canvas?.ready || (!lordSprites.size && !wardSprites.size)) return;
    const v = canvas.app?.view ?? canvas.app?.canvas;
    const pt = e.target === v ? canvas.canvasCoordinatesFromClient({ x: e.clientX, y: e.clientY }) : null;
    const hit = pt ? (lordAt(pt) ?? wardAt(pt)) : null;
    if (hit?.id === hovered) return;
    const spriteOf = (id) => lordSprites.get(id) ?? wardSprites.get(id);
    if (hovered) { const s0 = spriteOf(hovered); if (s0?.c?.nameLabel && !s0.c.destroyed) s0.c.nameLabel.visible = false; }
    hovered = hit?.id ?? null;
    if (hovered) { const s1 = spriteOf(hovered); if (s1?.c?.nameLabel) { s1.c.nameLabel.visible = true; s1.c.zIndex = 60; } }
  }, { passive: true });
}

/* ---------------------------------------------------------------- circles of protection */
export const WARD_KINDS = {
  ritual:   { label: "Ritual",   icon: "\uf890", fa: "fa-hand-sparkles" },
  artifact: { label: "Artifact", icon: "\uf3a5", fa: "fa-gem" },
  relic:    { label: "Relic",    icon: "\uf3ed", fa: "fa-shield-halved" }
};
const wardSprites = new Map();   // id → { c, ward }
function drawWards(a) {
  for (const w of visibleOn("wards")) if (gmView() || w.revealed) putWard(w);
}
function putWard(w) {

    const pos = fromUV(w.u, w.v), R = wardRadius(w), u = unit(), r = u * 0.42;
    if (w._area && (pos.x + R < mapRect().x || pos.y + R < mapRect().y || pos.x - R > mapRect().x + mapRect().width || pos.y - R > mapRect().y + mapRect().height)) return;
    const script = scriptOf(w), broken = !!w.broken, gold = broken ? 0x8a8178 : colorOf(w);
    const c = new PIXI.Container(); c.position.set(pos.x, pos.y); c.zIndex = 40;
    const g = new PIXI.Graphics(), lay = layRunes(inscriptionOf(w), R, u);
    if (!broken) g.beginFill(gold, 0.07).drawCircle(0, 0, R).endFill();
    drawRing(g, script, R, u, lay.h, gold, broken ? 0.4 : 1);
    c.addChild(g); if (!w.revealed) c.alpha = 0.5;       // laid out, not raised yet
    // the runes, one by one: a light wanders along the words
    const runes = [];
    lay.runes.forEach((q, i) => {
      if (broken && i % 3 === 0) return;               // some have crumbled away
      const m = new PIXI.Graphics(); drawGlyph(m, script, q.i, lay.h, gold);
      const off = broken ? ((i * 37) % 7 - 3) * lay.h * 0.05 : 0;
      m.position.set(Math.cos(q.a) * (lay.r + off), Math.sin(q.a) * (lay.r + off)); m.rotation = q.a + Math.PI / 2 + (broken ? ((i * 53) % 9 - 4) * 0.09 : 0);
      m.alpha = broken ? 0.4 : 0.85; c.addChild(m); runes.push(m);
    });
    const seal = new PIXI.Graphics();
    seal.beginFill(0x000000, 0.3).drawCircle(r * 0.06, r * 0.12, r * 1.08).endFill();
    seal.lineStyle({ width: r * 0.16, color: 0x2e2018 }).beginFill(broken ? 0x8a837b : 0xf2e4c4).drawCircle(0, 0, r).endFill();
    seal.lineStyle({ width: r * 0.08, color: gold }).drawCircle(0, 0, r * 0.8);
    c.addChild(seal);
    const icon = new PIXI.Text((WARD_KINDS[w.kind] ?? WARD_KINDS.ritual).icon, { fontFamily: FA, fontWeight: "900", fontSize: r * 0.95, fill: broken ? 0x3a3532 : 0x4a3416 });
    icon.resolution = 3; icon.anchor.set(0.5); c.addChild(icon);
    const t = new PIXI.Text(w.name ?? "", { fontFamily: SERIF, fontWeight: "700", fontSize: u * 0.45, fill: broken ? 0x3a3532 : 0x5c3d0c, lineJoin: "round", stroke: PARCHMENT, strokeThickness: u * 0.1 });
    t.resolution = 2; t.anchor.set(0.5, 0); t.position.set(0, r * 1.3); t.visible = false; c.addChild(t);
    c.nameLabel = t;
    if (String(w.inscription ?? "").trim()) {
      // who knows the tongue reads the words; the others only learn which tongue it is
      const reads = gmView() || canRead(script);
      const m = new PIXI.Text(reads ? `\u201c${w.inscription.trim()}\u201d` : `Runes in ${SCRIPTS[script].tongue}. You cannot read them.`, { fontFamily: ["Spectral", "serif"], fontStyle: "italic", fontSize: u * 0.38,
        fill: 0x2e2018, lineJoin: "round", stroke: PARCHMENT, strokeThickness: u * 0.09, align: "center", wordWrap: true, wordWrapWidth: u * 11 });
      m.resolution = 2; m.anchor.set(0.5, 0); m.position.set(0, u * 0.62); t.addChild(m);
    }
    c.coreBounds = new PIXI.Rectangle(-r * 1.2, -r * 1.2, r * 2.4, r * 2.4);
    if (gmView() && !w.revealed) c.alpha = 0.6;
    root.addChild(c);
    wardSprites.set(w.id, { c, ward: w, runes: broken ? null : runes });
  }
/** Show a circle at a size that isn't saved yet. */
export function previewWard(id, km) {
  const old = wardSprites.get(id); if (!old || !root || root.destroyed) return;
  const w = visibleOn("wards").find(q => q.id === id); if (!w) return;
  old.c.destroy({ children: true }); wardSprites.delete(id); putWard({ ...w, km });
}
/** The circle whose line is under a point (within `near` canvas units). */
export function wardEdgeAt(pt, near) {
  let best = null, bd = near;
  for (const { c, ward } of wardSprites.values()) { const d = Math.abs(Math.hypot(pt.x - c.x, pt.y - c.y) - wardRadius(ward)); if (d < bd) { bd = d; best = { ward, x: c.x, y: c.y, R: wardRadius(ward) }; } }
  return best;
}
export function wardAt(pt) {
  for (const { c, ward } of wardSprites.values()) {
    const b = c.coreBounds, lx = pt.x - c.x, ly = pt.y - c.y;
    if (lx >= b.x && lx <= b.x + b.width && ly >= b.y && ly <= b.y + b.height) return ward;
  }
  return null;
}
export function nudgeWard(id, pt) { const s = wardSprites.get(id); if (s) s.c.position.set(pt.x, pt.y); }
