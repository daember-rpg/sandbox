/**
 * Cartographer data: what the GM adds to a map by hand, kept on the scene.
 *
 *   places     cities, towns, castles, ruins, region labels… drawn as markers above the map
 *   strokes    rivers and roads, painted INTO the map image (they freeze, get snowed on, rot)
 *   corruption a soft mask the GM paints; the map darkens and dies where it is
 *
 * Everything is stored in the background image's own 0–1 coordinates (u, v), so it stays put
 * if the scene is resized or padded.
 */
import { MODULE_ID } from "./constants.js";
import { transformFor } from "./calibration.js";

export const FLAG = "atlas";
export const LAYERS = ["places", "rivers", "roads", "corruption"];

const EMPTY = () => ({ places: [], strokes: [], corruption: null, power: 1, reach: 0, spread: null, areas: [], lords: [], wards: [], hidden: {} });

/**
 * The Chronicle's lens: while it is held up, the map on screen is another day — the past being looked
 * at, or a stage of the future being painted. { sceneId, day, atlas, mode: "view" | "stage", save }
 */
export let lens = null;
export const setLens = (l) => { lens = l; };
export const staging = () => lens?.mode === "stage";
/** A lesson of the Guide: the map on screen is a copy to try things on, thrown away at the end. */
export const practising = () => lens?.mode === "practice";
/** The map as it truly is now, whatever the lens shows. */
export function liveOf(scene) { const l = lens; lens = null; try { return atlasOf(scene); } finally { lens = l; } }
export function atlasOf(scene = canvas?.scene) {
  if (lens?.atlas && lens.sceneId === scene?.id) return { ...EMPTY(), ...lens.atlas, hidden: { ...(lens.atlas.hidden ?? {}) } };
  if (scene?.getFlag?.(MODULE_ID, "mapRole") === "none") return EMPTY();
  const a = scene?.getFlag?.(MODULE_ID, FLAG), own = { ...EMPTY(), ...(a ?? {}), hidden: { ...(a?.hidden ?? {}) } }, w = regionOf(scene) ? worldOf(scene) : null;
  return w ? { ...own, ...lowered(w) } : own;
}
/* A region (regions.js) is a closer look at its world map, not a copy: places, rivers, roads and cliffs are the world map's
   own, in the region's coordinates. What was made in a region is `fine`: drawn that much larger there than on the world map. */
export const regionOf = (scene) => scene?.getFlag?.(MODULE_ID, "region") ?? null;
const CLOSE = 1.35;           // everything stands a little larger in a region
const r6 = (n) => +n.toFixed(6), near = (q, m) => q.u > -m && q.v > -m && q.u < 1 + m && q.v < 1 + m;
const line = (pts, fn) => pts.map((_n, i) => i % 2 ? null : fn(pts[i], pts[i + 1])).filter(Boolean).flatMap(q => [r6(q.u), r6(q.v)]);
function lowered({ atlas, area }) {
  const places = atlas.places.map(p => ({ ...p, ...toArea(area, p.u, p.v), artSize: Math.round((p.artSize ?? 100) * (p.fine ?? 1) * CLOSE), nameSize: Math.round((p.nameSize ?? 100) * (p.fine ?? 1) * CLOSE), ...(p.fine ? { zoom: p.zoomIn ?? 0 } : {}) })).filter(p => near(p, 0)).map(p => ({ ...p, u: r6(p.u), v: r6(p.v) }));
  const strokes = atlas.strokes.map((s, i) => ({ ...s, ...(s.id ? {} : { _n: i }), pts: line(s.pts, (u, v) => toArea(area, u, v)) })).filter(s => s.pts.some((_n, i) => i % 2 === 0 && near({ u: s.pts[i], v: s.pts[i + 1] }, .05)));
  return { places, strokes };
}
/** Whatever changed on the region is written where it lives: on the world map. The rest of it is not touched. */
async function saveRegion(mutator, scene, w) {
  if (lens?.sceneId === w.scene.id && !lens.save) return ui.notifications.warn("You are looking at another day. Close the Chronicle to change the map.");
  const J = JSON.stringify, clone = foundry.utils.deepClone, was = atlasOf(scene), draft = clone(was), out = (await mutator(draft)) ?? draft, world = clone(w.atlas), A = w.area, F = regionOf(scene).fine ?? 2, key = (s) => s.id ?? (Number.isInteger(s._n) ? `#${s._n}` : null);
  const lift = (p) => { const fresh = !world.places.some(q => q.id === p.id), fine = p.fine ?? (fresh ? F : null), q = toWorldUV(A, p.u, p.v), o = { ...p, u: r6(q.u), v: r6(q.v) }; const size = (n) => +((n ?? 100) / (fine ?? 1) / CLOSE).toFixed(1); return fine ? { ...o, fine, artSize: size(p.artSize), nameSize: size(p.nameSize), zoomIn: p.zoom ?? 0, zoom: fresh ? 2 : world.places.find(q => q.id === p.id).zoom ?? 2 } : { ...o, artSize: size(p.artSize), nameSize: size(p.nameSize) }; };
  const had = new Map(was.places.map(p => [p.id, J(p)])), has = new Set(out.places.map(p => p.id)); world.places = world.places.filter(p => !had.has(p.id) || has.has(p.id));
  for (const p of out.places) { if (had.get(p.id) === J(p)) continue; const q = lift(p), i = world.places.findIndex(x => x.id === p.id); if (i < 0) world.places.push(q); else world.places[i] = q; }
  const old = new Map(was.strokes.map(s => [key(s), J(s)])), keep = new Set(out.strokes.map(key)), named = world.strokes.map((s, i) => ({ k: s.id ?? `#${i}`, s })).filter(q => !old.has(q.k) || keep.has(q.k));
  for (const s of out.strokes) { const k = key(s); if (k && old.get(k) === J(s)) continue; const { _n, ...rest } = s, q = { ...rest, pts: line(s.pts, (u, v) => toWorldUV(A, u, v)) }, i = k ? named.findIndex(x => x.k === k) : -1; if (i < 0) named.push({ k, s: q }); else named[i] = { k, s: q }; } world.strokes = named.map(q => q.s);
  const { places: _p, strokes: _s, ...own } = out, { places: _q, strokes: _t, ...before } = was; if (J(own) !== J(before)) await scene.update({ [`flags.${MODULE_ID}.${FLAG}`]: { ...own, places: [], strokes: [] } });
  if (J([world.places, world.strokes]) !== J([w.atlas.places, w.atlas.strokes])) { if (lens?.sceneId === w.scene.id) await lens.save(world); else await w.scene.update({ [`flags.${MODULE_ID}.${FLAG}`]: world }); }
}
export const layerOn = (a, layer) => !a.hidden?.[layer];

/** Write the whole atlas back (arrays are replaced, not merged). */
let queue = Promise.resolve();
export function saveAtlas(mutator, scene = canvas?.scene) {
  queue = queue.then(async () => {
    if (!scene || !game.user.isGM) return;
    if (lens?.sceneId === scene.id) {
      if (!lens.save) return ui.notifications.warn("You are looking at another day. Close the Chronicle to change the map.");
      const draft = foundry.utils.deepClone(atlasOf(scene));
      return lens.save((await mutator(draft)) ?? draft);           // painting the future: the present stays as it is
    }
    const w = regionOf(scene) ? worldOf(scene) : null; if (w) return saveRegion(mutator, scene, w);
    const a = atlasOf(scene);
    const out = (await mutator(a)) ?? a;
    await scene.update({ [`flags.${MODULE_ID}.${FLAG}`]: out });
  }).catch(err => console.error(`${MODULE_ID} | atlas save`, err));
  return queue;
}
/** What was drawn on another map, as a painted map wears it: that one keeps its own lettering, rivers and roads. */
export function onPainted(atlas, own) {
  const key = (p) => p.name?.trim().toLowerCase(), text = (p) => ["label", "sea", "mountain", "name", "note"].includes(p.type), land = (own.places ?? []).filter(p => p.type === "name" || p.art), known = new Map(land.filter(key).map(p => [key(p), p])), out = [];
  for (const p of atlas.places ?? []) {
    const mine = p.art ? p : known.get(key(p)); if (p.art) continue;                                  // the towns are today's
    if (!mine) { out.push(p); continue; } if (text(p)) continue;
    if (!mine.art) { out.push({ ...p, nameSpot: "none" }); continue; }
    const at = land.indexOf(mine); land[at] = { ...mine, type: p.type, link: p.link ?? mine.link ?? null, ...(p.ward ? { ward: p.ward, wardKm: p.wardKm, wardBroken: p.wardBroken } : {}) };      // the same town: it takes over what was known of it
  }
  return { ...atlas, places: [...land, ...out], strokes: own.strokes ?? [] };
}
export const newId = () => foundry.utils.randomID(10);

/* ---------------------------------------------------------------- corruption over time */

const DAY = 86400;
let dayMemo = { key: null, day: 0 };
/** Today as a running number. The day turns when the calendar's does (its midnight need not fall on a round world time). */
export function realDay() {
  const wt = game.time?.worldTime ?? 0, api = game.modules?.get?.("foundry-kronos")?.api, key = `${wt}:${!!api}`;
  if (dayMemo.key === key) return dayMemo.day;
  let off = 0;
  try { const d = api?.getDate?.(); if (Number.isFinite(d?.secondsIntoDay)) off = ((((d.worldTime ?? wt) - d.secondsIntoDay) % DAY) + DAY) % DAY; } catch { /* no calendar yet */ }
  dayMemo = { key, day: Math.floor((wt - off) / DAY) };
  return dayMemo.day;
}
/** The day the map shows: today, or the one under the lens (which may lie between two dawns). */
export const today = () => lens?.day ?? realDay();
/** How dense the corruption is: what the GM painted, times the density slider. Spreading never changes it. */
export function corruptionPower(a) { return a.power ?? 1; }
/**
 * How far the corruption has crept beyond what was painted, as a fraction of the map width.
 * A running spread moves it from r0 on day0 to r1 on day1, a little every in-game day.
 */
export function corruptionReach(_a) { return 0; }   // no automatic spreading: the GM paints the progression

/* ---------------------------------------------------------------- corruption lords */
/**
 * A lord rules a painted domain. While he lives, corruption radiates out from him across his
 * domain over `days`. Once defeated, cleansing radiates out from where he fell over `cleanseDays`,
 * washing away the corruption he held.
 */
export const LORD_DEFAULTS = { days: 60, pushDays: 30, cleanseDays: 14 };
const SEAT = 0.2;
const clamp01 = (x) => Math.max(0, Math.min(1, x));
/** How far the land has healed since the lord fell (0 = just fell, 1 = clean). It lifts over `cleanseDays` of world time. */
export function lordFade(l) {
  if (l?.alive !== false) return 0;
  const days = Number.isFinite(l.cleanseDays) ? l.cleanseDays : LORD_DEFAULTS.cleanseDays;
  if (!(days > 0) || !Number.isFinite(l.defeatedDay)) return 1;
  return clamp01((today() - l.defeatedDay) / days);
}
/** Days left until a fallen lord's land is clean. */
export const lordDaysLeft = (l) => { const d = Number.isFinite(l?.cleanseDays) ? l.cleanseDays : LORD_DEFAULTS.cleanseDays; return Math.max(0, Math.ceil(d * (1 - lordFade(l)))); };
/** Whose eyes the map is drawn for: the GM may look at it exactly as the players do. */
export const eyes = { asPlayer: false };
export const seesSecrets = () => !!game.user?.isGM && !eyes.asPlayer;
export function lordLayers(a) {
  const all = seesSecrets();
  return (a?.lords ?? []).filter(l => l.domain && (all || !l.secret)).map(l => {
    const f = lordFade(l);
    // the cleansing spreads out from where he fell; a head start, so the wound of light already shows on the first day
    return { id: l.id, domain: l.domain, u: l.u, v: l.v, creep: 1, cleanse: l.alive === false ? (f >= 1 ? 1 : 0.22 + f * 0.78) : 0, defeated: l.alive === false };
  });
}
/** Is there any corruption to show on this map (painted, spreading or from a lord)? */
export const hasCorruption = (a) => !!(a?.corruption || a?.lords?.some(l => l.domain && (seesSecrets() || !l.secret)));

/* ---------------------------------------------------------------- wards */
/**
 * Warded places hold the corruption back within a radius (km) while their ward stands.
 * Returned in map units: { u, v, r } with r a fraction of the map width.
 */
export const kmToPx = (km, scene = canvas?.scene) => { const T = scene ? transformFor(scene) : null; return T ? km / T.kmPerPx : km / 1500 * mapRect().width; };
export function wardsOf(a, scene = canvas?.scene) {
  const own = ownWards(a, scene), w = scene ? worldOf(scene) : null;
  if (!w) return own;
  // the world map's circles also shelter the area maps they fall on
  const sx = w.area.u1 - w.area.u0;
  return [...own, ...ownWards(w.atlas, w.scene).map(q => ({ ...toArea(w.area, q.u, q.v), r: q.r / sx }))];
}
function ownWards(a, scene) {
  const T = scene ? transformFor(scene) : null;
  const widthKm = T ? T.kmPerPx * T.rect.width : 1500;
  const fromPlaces = (a?.places ?? []).filter(p => p.ward && !p.wardBroken && (p.wardKm ?? 0) > 0)
    .map(p => ({ u: p.u, v: p.v, r: p.wardKm / widthKm }));
  // circles of protection the players won (rituals, artifacts, relics); one the GM has not raised yet holds nothing back
  const circles = (a?.wards ?? []).filter(w => !w.broken && w.revealed !== false && (w.km ?? 0) > 0).map(w => ({ u: w.u, v: w.v, r: w.km / widthKm }));
  return [...fromPlaces, ...circles];
}

/* ---------------------------------------------------------------- corruption under a point */
let blightFn = null;
/** Set by the places layer each time it reads the corruption (this map's own + its world map's). */
export function setBlightFn(fn) { blightFn = fn; }
/** How deep the corruption is at a canvas point right now (0–1, density × strength). */
export function blightAtCanvas(pt) {
  if (!blightFn || !pt) return 0;
  const { u, v } = toUV(pt);
  return blightFn(u, v);
}
export const BLIGHT_DEEP = 0.4;   // above this the land is lost: travel slows, the Blight's own encounters come

/* ---------------------------------------------------------------- area maps */

/**
 * An area map is a closer scene of part of the world map. The world map's atlas lists them
 * with the rectangle they cover; the area then shows the world's corruption over that patch.
 */
export function worldOf(scene = canvas?.scene) {
  if (!scene) return null;
  for (const s of game.scenes) {
    if (s.id === scene.id || s.getFlag(MODULE_ID, "mapRole") === "none") continue;      // a map that was put to rest rules nothing
    const a = s.getFlag(MODULE_ID, FLAG);
    const area = a?.areas?.find(x => x.sceneId === scene.id);
    if (area) return { scene: s, atlas: atlasOf(s), area };
  }
  return null;
}

/** World map coordinates ↔ the coordinates of an area map covering `A`. */
export const toArea = (A, u, v) => ({ u: (u - A.u0) / (A.u1 - A.u0), v: (v - A.v0) / (A.v1 - A.v0) });
export const toWorldUV = (A, u, v) => ({ u: A.u0 + u * (A.u1 - A.u0), v: A.v0 + v * (A.v1 - A.v0) });

/**
 * An area map and its world map are one land. Corrupted areas and circles live on the world map;
 * an area map shows (and edits) the ones that fall on it. `visibleOn("lords" | "wards")` lists them
 * all in the coordinates of the map on screen; `homeOf` says on which scene one is really kept.
 */
export function visibleOn(kind) {
  const own = atlasOf()[kind].map(x => ({ ...x, _area: null })), w = worldOf();
  if (!w) return own;
  const ids = new Set(own.map(x => x.id));
  const from = w.atlas[kind].filter(x => !ids.has(x.id)).map(x => {
    const placed = Number.isFinite(x.u) && Number.isFinite(x.v);
    return { ...x, ...(placed ? toArea(w.area, x.u, x.v) : {}), _area: w.area, _scene: w.scene.id };
  });
  return [...own, ...from];
}
export function homeOf(kind, id) {
  const own = atlasOf()[kind].find(x => x.id === id);
  if (own) return { item: own, scene: canvas.scene, area: null };
  const w = worldOf(), item = w?.atlas[kind].find(x => x.id === id);
  return item ? { item, scene: w.scene, area: w.area } : null;
}
/** A circle's radius on the map on screen, in canvas units. */
export function wardRadius(w) {
  if (!w._area) return kmToPx(w.km ?? 25);
  const ws = game.scenes.get(w._scene), T = ws ? transformFor(ws) : null;
  const widthKm = T ? T.kmPerPx * T.rect.width : 1500;
  return (w.km ?? 25) / widthKm / (w._area.u1 - w._area.u0) * mapRect().width;
}

/* ---------------------------------------------------------------- map coordinates */

/** The rectangle the background image fills, in canvas coordinates. */
export function mapRect() {
  const d = canvas.dimensions;
  return d.sceneRect ?? { x: d.sceneX, y: d.sceneY, width: d.sceneWidth, height: d.sceneHeight };
}
export function toUV(p) { const r = mapRect(); return { u: (p.x - r.x) / r.width, v: (p.y - r.y) / r.height }; }
export function fromUV(u, v) { const r = mapRect(); return { x: r.x + u * r.width, y: r.y + v * r.height }; }

/* ---------------------------------------------------------------- strokes */

export const STROKE = {
  river: { label: "River", widths: [0.0012, 0.0022, 0.0038] },   // fraction of the map width
  road:  { label: "Road",  widths: [0.0008, 0.0012, 0.0018] }
};

/** Ramer–Douglas–Peucker on a flat [x,y,x,y…] list. */
export function simplify(pts, tol) {
  if (pts.length <= 4) return pts.slice();
  const n = pts.length / 2, keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const ax = pts[a * 2], ay = pts[a * 2 + 1], bx = pts[b * 2], by = pts[b * 2 + 1];
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1e-9;
    let worst = -1, wd = 0;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(dy * pts[i * 2] - dx * pts[i * 2 + 1] + bx * ay - by * ax) / len;
      if (d > wd) { wd = d; worst = i; }
    }
    if (wd > tol) { keep[worst] = 1; stack.push([a, worst], [worst, b]); }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[i * 2], pts[i * 2 + 1]);
  return out;
}
/** Chaikin corner cutting: a hand-drawn line becomes a smooth, natural curve. */
export function smooth(pts, rounds = 3) {
  let p = pts;
  for (let r = 0; r < rounds && p.length >= 6; r++) {
    const q = [p[0], p[1]];
    for (let i = 0; i < p.length - 2; i += 2) {
      const x0 = p[i], y0 = p[i + 1], x1 = p[i + 2], y1 = p[i + 3];
      q.push(x0 * 0.75 + x1 * 0.25, y0 * 0.75 + y1 * 0.25, x0 * 0.25 + x1 * 0.75, y0 * 0.25 + y1 * 0.75);
    }
    q.push(p[p.length - 2], p[p.length - 1]);
    p = q;
  }
  return p;
}
/** Distance in canvas units from a point to a stroke. */
export function strokeDistance(stroke, p) {
  const r = mapRect(); let best = Infinity;
  const P = stroke.pts;
  for (let i = 0; i < P.length - 2; i += 2) {
    const ax = r.x + P[i] * r.width, ay = r.y + P[i + 1] * r.height, bx = r.x + P[i + 2] * r.width, by = r.y + P[i + 3] * r.height;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1e-9;
    const t = Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / l2));
    best = Math.min(best, Math.hypot(p.x - (ax + t * dx), p.y - (ay + t * dy)));
  }
  return best;
}

/** Tiny stable random from a string id, so a river wiggles the same way on every client. */
function seeded(id) { let h = 2166136261; for (const c of String(id)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296; }

/**
 * Rivers and roads drawn into a texture the size of the baked map. Channels carry meaning,
 * the season shader gives them their colour:  R = river water, G = road ink, B = river banks.
 */
export function renderDecor(strokes, W, H, renderer) {
  if (!strokes?.length) return null;
  const g = new PIXI.Graphics();
  const line = (width, color, alpha = 1) => g.lineStyle({ width, color, alpha, cap: PIXI.LINE_CAP.ROUND, join: PIXI.LINE_JOIN.ROUND });
  for (const s of strokes) {
    const pts = smooth(s.pts.map((v, i) => v * (i % 2 ? H : W)), 3);
    if (pts.length < 4) continue;
    const base = (STROKE[s.kind]?.widths ?? STROKE.river.widths)[Math.max(0, Math.min(2, (s.w ?? 2) - 1))] * W;
    if (s.kind === "road") {
      // dashes, the way the map paints its roads
      const dash = base * 4.5, gap = base * 3.2;
      line(Math.max(1, base), 0x00ff00);
      let left = dash, on = true;
      g.moveTo(pts[0], pts[1]);
      for (let i = 0; i < pts.length - 2; i += 2) {
        let x = pts[i], y = pts[i + 1];
        const x1 = pts[i + 2], y1 = pts[i + 3];
        let seg = Math.hypot(x1 - x, y1 - y);
        while (seg > 0) {
          const step = Math.min(seg, left), t = step / seg;
          x += (x1 - x) * t; y += (y1 - y) * t; seg -= step; left -= step;
          on ? g.lineTo(x, y) : g.moveTo(x, y);
          if (left <= 1e-6) { on = !on; left = on ? dash : gap; }
        }
      }
      continue;
    }
    // rivers widen from source to mouth (the first point drawn is the source), with a slight wobble
    const rnd = seeded(s.id), n = pts.length / 2;
    let len = 0; const acc = [0];
    for (let i = 1; i < n; i++) { len += Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]); acc.push(len); }
    const widthAt = (i) => base * (0.45 + 0.75 * (acc[i] / (len || 1))) * (0.92 + rnd() * 0.16);
    for (const [ch, extra] of [[0x0000ff, 2.1], [0xff0000, 1]]) {      // banks first, then the water
      for (let i = 0; i < n - 1; i++) {
        line(Math.max(1, widthAt(i) * extra), ch);
        g.moveTo(pts[i * 2], pts[i * 2 + 1]); g.lineTo(pts[i * 2 + 2], pts[i * 2 + 3]);
      }
    }
  }
  g.blendMode = PIXI.BLEND_MODES.ADD;
  const rt = PIXI.RenderTexture.create({ width: W, height: H });
  renderer.render(g, { renderTexture: rt, clear: true });
  g.destroy();
  return rt;
}

/* ---------------------------------------------------------------- corruption mask */

export const MASK_LONG = 1536;

/** Tiny stable random, so every client grows the stain the same way. */
function rng(seed) { let h = seed >>> 0 || 1; return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909) ^ (h += 0x6d2b79f5)) >>> 0) / 4294967296; }

/**
 * The corruption as the map shows it: the painted mask (grey = density) grown outward by `reach`.
 * Growing is a creeping dilation — each step the stain takes over its neighbours at the same
 * density, in a few random directions, so the front advances in uneven tongues, not a circle.
 */
const grown = new Map();   // key → canvas
/**
 * Where the stain may creep: the land, widened a little so it still crosses rivers and narrow
 * straits to the islands — but not out over open sea, scroll banners or compass roses.
 */
const landCache = new WeakMap();
function landCanvas(info, W, H) {
  if (!info?.land) return null;
  let byKey = landCache.get(info.land);
  if (!byKey) { byKey = new Map(); landCache.set(info.land, byKey); }
  const key = `${W}x${H}`;
  if (byKey.has(key)) return byKey.get(key);
  const { land, w, h } = info;
  const src = document.createElement("canvas"); src.width = w; src.height = h;
  const sx = src.getContext("2d"), id = sx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) { id.data[i * 4 + 3] = land[i] > 0.4 ? 255 : 0; }
  sx.putImageData(id, 0, 0);
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d", { willReadFrequently: true });
  x.filter = `blur(${Math.max(2, Math.round(W / 110))}px)`; x.drawImage(src, 0, 0, W, H); x.filter = "none";
  const d = x.getImageData(0, 0, W, H);
  for (let i = 3; i < d.data.length; i += 4) d.data[i] = d.data[i] > 18 ? 255 : 0;   // a hard edge a bit beyond the coast
  x.putImageData(d, 0, 0);
  byKey.set(key, c);
  return c;
}

/** One growth step on a density canvas: neighbours are taken at the same density, in random directions. */
function wardStamp(x, wards, W, H) {
  if (!wards?.length) return;
  x.globalCompositeOperation = "destination-out";
  for (const w of wards) {
    const cx = w.u * W, cy = w.v * H, r = Math.max(2, w.r * W);
    const g = x.createRadialGradient(cx, cy, r * 0.55, cx, cy, r);
    g.addColorStop(0, "rgba(0,0,0,1)"); g.addColorStop(1, "rgba(0,0,0,0)");
    x.fillStyle = g; x.fillRect(cx - r, cy - r, r * 2, r * 2);
  }
}
function wardBlack(x, wards, W, H) {
  if (!wards?.length) return;
  x.globalCompositeOperation = "source-over";
  for (const w of wards) {
    const cx = w.u * W, cy = w.v * H, r = Math.max(2, w.r * W) * 1.035;
    const g = x.createRadialGradient(cx, cy, r * 0.92, cx, cy, r);      // the stain ends at the line itself
    g.addColorStop(0, "rgba(0,0,0,1)"); g.addColorStop(1, "rgba(0,0,0,0)");
    x.fillStyle = g; x.fillRect(cx - r, cy - r, r * 2, r * 2);
  }
}
function grower(c, dataURL, land = null, wards = null) {
  let seed = 0; for (let i = 0; i < dataURL.length; i += 97) seed = (seed * 31 + dataURL.charCodeAt(i)) | 0;
  const rnd = rng(seed), x = c.getContext("2d", { willReadFrequently: true });
  const dirs = [[2, 0], [-2, 0], [0, 2], [0, -2], [1.5, 1.5], [-1.5, 1.5], [1.5, -1.5], [-1.5, -1.5]];
  return () => {
    x.globalCompositeOperation = "lighten";
    for (const [dx, dy] of dirs) if (rnd() < 0.55) x.drawImage(c, dx * (1 + rnd()), dy * (1 + rnd()));
    if (land) { x.globalCompositeOperation = "destination-in"; x.drawImage(land, 0, 0); }
    wardStamp(x, wards, c.width, c.height);         // the stain flows around warded places
    x.globalCompositeOperation = "source-over";
  };
}
/**
 * Growth that keeps what was painted (even over the sea) and creeps only over land.
 * The front grows on its own canvas, masked to land each step; the painting is laid back on top.
 */
function growFrom(c, dataURL, land, wards = null) {
  const front = document.createElement("canvas"); front.width = c.width; front.height = c.height;
  const fx = front.getContext("2d", { willReadFrequently: true });
  fx.drawImage(c, 0, 0);
  const painted = document.createElement("canvas"); painted.width = c.width; painted.height = c.height;
  painted.getContext("2d").drawImage(c, 0, 0);
  const step = grower(front, dataURL, land, wards);
  const cx = c.getContext("2d", { willReadFrequently: true });
  const sync = () => { cx.globalCompositeOperation = "source-over"; cx.drawImage(front, 0, 0); cx.globalCompositeOperation = "lighten"; cx.drawImage(painted, 0, 0); cx.globalCompositeOperation = "source-over"; };
  const fn = () => { step(); fn.dirty = true; };
  fn.finish = () => { if (fn.dirty) { sync(); fn.dirty = false; } };
  // reachToCover reads `c` between steps: keep it in sync there
  fn.readable = () => fn.finish();
  return fn;
}

/**
 * How far the corruption must spread to cover all the land (fraction of the map width).
 * Runs the very same growth until (nearly) every land pixel is reached.
 */
export async function reachToCover(dataURL, landInfo, wards = null) {
  if (!dataURL || !landInfo) return null;
  const img = new Image(); img.src = dataURL; await img.decode();
  const W = Math.max(1, Math.round(img.width / 2)), H = Math.max(1, Math.round(img.height / 2));
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d", { willReadFrequently: true });
  x.fillStyle = "#000"; x.fillRect(0, 0, W, H); x.drawImage(img, 0, 0, W, H);
  // land pixels on a coarse grid of the density canvas
  const { land, w: lw, h: lh } = landInfo, pts = [];
  for (let y = 1; y < H; y += 3) for (let xx = 1; xx < W; xx += 3) {
    if (land[Math.floor(y / H * lh) * lw + Math.floor(xx / W * lw)] > 0.5) pts.push(y * W + xx);
  }
  if (!pts.length) return null;
  const grow = growFrom(c, dataURL, landCanvas(landInfo, W, H), wards), limit = W * 2;
  // grow until it stops gaining ground: decorations drawn like land (a banner, a compass) can't
  // be reached and are ignored. The answer is the step where all reachable land was covered.
  const history = [];
  for (let step = 0; step <= limit; step += 6) {
    grow.readable();
    const d = x.getImageData(0, 0, W, H).data;
    let hit = 0; for (const i of pts) if (d[i * 4] >= 13) hit++;
    history.push([step, hit]);
    const n = history.length;
    if (n > 4 && history[n - 1][1] === history[n - 5][1]) {
      const final = hit;
      const at = history.find(([, h]) => h >= final * 0.998)[0];
      return Math.max(at, 6) * 2 / W;
    }
    for (let k = 0; k < 6; k++) grow();
  }
  return limit * 2 / W;
}
export async function grownMask(dataURL, reach = 0, landInfo = null, wards = null, lords = null) {
  lords = (lords ?? []).filter(l => l.domain);
  if (!dataURL && !lords.length) return null;
  const wkey = (wards ?? []).map(w => `${w.u.toFixed(3)},${w.v.toFixed(3)},${w.r.toFixed(4)}`).join(";");
  const lkey = lords.map(l => `${l.domain.length}${l.domain.slice(-24)}@${(l.u ?? -1).toFixed?.(3)},${(l.v ?? -1).toFixed?.(3)}:${l.creep}/${l.cleanse}`).join(";");
  const key = `${dataURL?.length ?? 0}:${dataURL?.slice(-48) ?? ""}:${(reach || 0).toFixed(4)}:${landInfo ? "L" : "-"}:${wkey}:${lkey}`;
  if (grown.has(key)) return grown.get(key);
  const img = new Image(); img.src = dataURL ?? lords[0].domain; await img.decode();
  const W = Math.max(1, Math.round(img.width / 2)), H = Math.max(1, Math.round(img.height / 2));
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d", { willReadFrequently: true });
  x.fillStyle = "#000"; x.fillRect(0, 0, W, H);
  if (dataURL) x.drawImage(img, 0, 0, W, H);           // white strokes with alpha → grey density on black
  const steps = dataURL ? Math.round((reach || 0) * W / 2) : 0;
  if (steps > 0) {
    const grow = growFrom(c, dataURL, landCanvas(landInfo, W, H), wards);
    for (let i = 0; i < steps; i++) grow();
    grow.finish();
  }
  await applyLords(x, lords, W, H, landCanvas(landInfo, W, H));
  wardBlack(x, wards, W, H);                         // inside a standing ward the land is clean
  while (grown.size >= 4) grown.delete(grown.keys().next().value);
  grown.set(key, c);
  return c;
}

/** A lord's domain, decoded once: its image, its centre and its farthest reach from that centre. */
const domains = new Map();
async function domainInfo(dataURL) {
  if (domains.has(dataURL)) return domains.get(dataURL);
  const img = new Image(); img.src = dataURL; await img.decode();
  const w = 192, h = Math.max(1, Math.round(192 * img.height / img.width));
  const t = document.createElement("canvas"); t.width = w; t.height = h;
  const tx = t.getContext("2d", { willReadFrequently: true }); tx.drawImage(img, 0, 0, w, h);
  const d = tx.getImageData(0, 0, w, h).data;
  let sx = 0, sy = 0, n = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 40) { sx += x; sy += y; n++; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  // a solid copy: wherever the GM painted at all, the domain is whole
  const solid = document.createElement("canvas"); solid.width = img.width; solid.height = img.height;
  const sx2 = solid.getContext("2d", { willReadFrequently: true }); sx2.drawImage(img, 0, 0);
  const sd = sx2.getImageData(0, 0, solid.width, solid.height);
  for (let i = 3; i < sd.data.length; i += 4) { const a = sd.data[i]; sd.data[i] = a > 20 ? 255 : a * 12; sd.data[i - 1] = sd.data[i - 2] = sd.data[i - 3] = 255; }
  sx2.putImageData(sd, 0, 0);
  // the heart: the centroid, or the nearest point that is really inside (a ring-shaped domain has a hollow centre)
  let hx = n ? sx / n : w / 2, hy = n ? sy / n : h / 2;
  const inside = (x, y) => d[(Math.round(y) * w + Math.round(x)) * 4 + 3] > 40;
  if (n && !inside(hx, hy)) {
    let best = Infinity, bx = hx, by = hy;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 40) { const dd = (x - hx) ** 2 + (y - hy) ** 2; if (dd < best) { best = dd; bx = x; by = y; } }
    // step a little further in, so he doesn't sit on the very edge
    hx = bx + (bx - hx) * 0.15 * Math.sign(1); hy = by + (by - hy) * 0.15;
    if (!inside(hx, hy)) { hx = bx; hy = by; }
  }
  const info = { img, solid, cu: hx / w, cv: hy / h, box: n ? [x0 / w, y0 / h, (x1 + 1) / w, (y1 + 1) / h] : [0, 0, 1, 1],
    has: (u, v) => { const px = Math.floor(u * w), py = Math.floor(v * h); return px >= 0 && py >= 0 && px < w && py < h && d[(py * w + px) * 4 + 3] > 40; } };
  if (domains.size > 24) domains.delete(domains.keys().next().value);
  domains.set(dataURL, info);
  return info;
}
/** Already-decoded domain (for instant hit tests and drawing); null until preloaded. */
export const domainInfoSync = (dataURL) => (dataURL && domains.get(dataURL)) || null;
export async function preloadDomains(list) { for (const d of list) if (d) await domainInfo(d).catch(() => null); }
export const domainContains = async (dataURL, u, v) => dataURL ? (await domainInfo(dataURL)).has(u, v) : false;
/** The heart of a domain (where a lord sits until you move him). */
export const domainCenter = async (dataURL) => { if (!dataURL) return null; const i = await domainInfo(dataURL); return { u: i.cu, v: i.cv }; };

/** Lords' creep (corruption radiating from them) and, once fallen, the cleansing that follows. */
async function applyLords(x, lords, W, H, land = null) {
  // the fallen first: land that heals never washes away what a living lord (or a new stain) holds
  for (const l of [...lords].sort((p, q) => (q.defeated ? 1 : 0) - (p.defeated ? 1 : 0))) {
    if (!(l.creep > 0) && !(l.cleanse > 0)) continue;
    const info = await domainInfo(l.domain);
    const cu = Number.isFinite(l.u) ? l.u : info.cu, cv = Number.isFinite(l.v) ? l.v : info.cv;
    const [bx0, by0, bx1, by1] = info.box;
    const far = Math.max(...[[bx0, by0], [bx1, by0], [bx0, by1], [bx1, by1]].map(([u, v]) => Math.hypot((u - cu) * W, (v - cv) * H)));
    const layer = (prog) => {
      const t = document.createElement("canvas"); t.width = W; t.height = H;
      const tx = t.getContext("2d");
      tx.filter = `blur(${Math.max(1, Math.round(W / 220))}px)`;
      tx.drawImage(info.solid, 0, 0, W, H);              // the domain, solid inside, edges softened
      tx.filter = "none";
      if (prog < 1) {
        // the front advances in uneven bays and tongues, the same ones on every screen
        const R = Math.max(2, prog * far * 1.12), rnd = seeded(l.id), k = [2, 3, 5, 7].map(n => [n, rnd() * 6.283, (0.05 + rnd() * 0.09) * 3 / (n + 1)]);
        const f = document.createElement("canvas"); f.width = W; f.height = H;
        const fx = f.getContext("2d"); fx.filter = `blur(${Math.max(1, Math.round(R * 0.10))}px)`; fx.beginPath();
        for (let i = 0; i <= 96; i++) {
          const a = i / 96 * Math.PI * 2, r = R * (0.93 + k.reduce((q, [n, ph, am]) => q + Math.sin(a * n + ph) * am, 0));
          fx.lineTo(cu * W + Math.cos(a) * r, cv * H + Math.sin(a) * r);
        }
        fx.fill();
        tx.globalCompositeOperation = "destination-in"; tx.drawImage(f, 0, 0);
      }
      return { t, tx };
    };
    if (l.creep > 0) {
      const { t, tx } = layer(l.creep);
      if (land) { tx.globalCompositeOperation = "destination-in"; tx.drawImage(land, 0, 0); }   // a lord's reach ends at the shore
      x.globalCompositeOperation = "lighten"; x.globalAlpha = 0.9; x.drawImage(t, 0, 0);
      x.globalAlpha = 1; x.globalCompositeOperation = "source-over";
    }
    if (l.cleanse > 0) {
      const { t, tx } = layer(l.cleanse);
      tx.globalCompositeOperation = "source-in"; tx.fillStyle = "#000"; tx.fillRect(0, 0, W, H);
      x.globalCompositeOperation = "source-over"; x.drawImage(t, 0, 0);
    }
  }
}

const maskTextures = new Map();   // key → PIXI.Texture (this map's mask and its world map's)
export async function corruptionTexture(dataURL, reach = 0, landInfo = null, wards = null, lords = null) {
  const c = await grownMask(dataURL, reach, landInfo, wards, lords);
  if (!c) return null;
  if (maskTextures.has(c)) return maskTextures.get(c);
  const tex = PIXI.Texture.from(c, { scaleMode: PIXI.SCALE_MODES.LINEAR });
  while (maskTextures.size >= 3) { const [k, t] = maskTextures.entries().next().value; t.destroy(true); maskTextures.delete(k); }
  maskTextures.set(c, tex);
  return tex;
}

/** Read the corruption's density at a point (0–1), for places swallowed by it. */
export async function maskSampler(dataURL, reach = 0, landInfo = null, wards = null, lords = null) {
  const c = await grownMask(dataURL, reach, landInfo, wards, lords);
  if (!c) return null;
  const w = c.width, h = c.height, d = c.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  return (u, v) => (u < 0 || v < 0 || u > 1 || v > 1) ? 0 : d[(Math.min(h - 1, Math.floor(v * h)) * w + Math.min(w - 1, Math.floor(u * w))) * 4] / 255;
}
