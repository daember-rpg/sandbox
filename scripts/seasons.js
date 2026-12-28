/**
 * Living seasons: the map itself changes with the time of year.
 *
 * 1. Once per map, the background image is read and every pixel is sorted into groups
 *    (water, plains/vegetation, trees, rock, ink of labels and outlines). That takes a second
 *    and is kept in memory.
 * 2. Once per in-game day, a shader repaints the map for the season and how far into it we are
 *    (Kronos tells both), plus snowfalls on the days Kronos says it snowed, and random squalls in
 *    winter seeded by the date — so every player sees the same snow. The result is a still image:
 *    between days it costs nothing.
 *
 * Noise and latitude are computed in world kilometres, so the world map and the regional maps
 * show the same snow in the same places.
 */
import { MODULE_ID } from "./constants.js";
import { transformFor, presets, profileOf, isMapScene } from "./calibration.js";
import { readWith, KIND } from "./mapreader.js";
import { sceneImageSrc } from "./terrain-classifier.js";
import { atlasOf, layerOn, renderDecor, corruptionTexture, corruptionPower, corruptionReach, worldOf, wardsOf, lordLayers, hasCorruption, lens, realDay } from "./atlas.js";

const KEY = { mode: "seasonMode", progress: "seasonProgress", snow: "seasonSnow", reach: "seasonReach", log: "seasonSnowLog" };
export function registerSeasonSettings() {
  const redraw = () => applySeasons();
  game.settings.register(MODULE_ID, KEY.mode, {
    name: "Living seasons", hint: "Repaint the map for the season. Auto follows Kronos; or fix one season (for a special scene); or switch it off.",
    scope: "world", config: true, type: String, default: "auto",
    choices: { auto: "Auto (Kronos)", spring: "Spring", summer: "Summer", autumn: "Autumn", winter: "Winter", off: "Off (original map)" },
    onChange: redraw
  });
  game.settings.register(MODULE_ID, KEY.progress, {
    name: "Season progress (fixed season)", hint: "With a fixed season: how far into it, from its first day (0) to its last (100).",
    scope: "world", config: true, type: Number, default: 50, range: { min: 0, max: 100, step: 5 }, onChange: redraw
  });
  // the days it snowed lately (Kronos only answers about today, so the Sandbox keeps its own notes)
  game.settings.register(MODULE_ID, "seasonZonesOff", { scope: "world", config: false, type: Object, default: {}, onChange: redraw });
  game.settings.register(MODULE_ID, "seasonEternal", {
    name: "Eternal winter on Bekkl", hint: "The frozen half of Bekkl stays under snow in every season.",
    scope: "world", config: true, type: Boolean, default: true,
    onChange: async (v) => { await game.settings.set(MODULE_ID, "seasonZonesOff", v ? {} : { bekkl: true }); }
  });
  game.settings.register(MODULE_ID, KEY.log, { scope: "world", config: false, type: Object, default: {}, onChange: redraw });
  game.settings.register(MODULE_ID, KEY.snow, {
    name: "Snow amount", hint: "How much snow winter brings (100 = normal).",
    scope: "world", config: true, type: Number, default: 100, range: { min: 0, max: 150, step: 10 }, onChange: redraw
  });
  game.settings.register(MODULE_ID, KEY.reach, {
    name: "How far south the snow reaches", hint: "100 = deep winter covers most of the land; lower keeps the south green.",
    scope: "world", config: true, type: Number, default: 100, range: { min: 30, max: 150, step: 10 }, onChange: redraw
  });
}
const setting = (k) => game.settings.get(MODULE_ID, KEY[k]);
const kronos = () => game.modules.get("foundry-kronos")?.active ? game.modules.get("foundry-kronos").api : null;

/**
 * Kronos has answered a season both as a word ("winter") and as an object ({ id, name, … }).
 * Turn either into spring / summer / autumn / winter.
 */
const SEASONS = ["spring", "summer", "autumn", "winter"];
let logged = false;
export function normSeason(raw) {
  if (raw === null || raw === undefined) return null;
  if (!logged && typeof raw === "object") { logged = true; console.log(`${MODULE_ID} | seasons: Kronos season object`, raw); }
  const words = typeof raw === "object"
    ? [raw.id, raw.key, raw.slug, raw.type, raw.season, raw.name, raw.label, raw.icon]
    : [raw];
  for (const w of words) {
    const t = String(w ?? "").toLowerCase();
    if (!t) continue;
    if (t.includes("spring") || t.includes("primavera")) return "spring";
    if (t.includes("summer") || t.includes("verão") || t.includes("verao")) return "summer";
    if (t.includes("autumn") || t.includes("fall") || t.includes("outono")) return "autumn";
    if (t.includes("winter") || t.includes("inverno")) return "winter";
  }
  const idx = typeof raw === "object" ? (raw.index ?? raw.order ?? raw.idx) : (typeof raw === "number" ? raw : null);
  return Number.isInteger(idx) ? SEASONS[((idx % 4) + 4) % 4] : null;
}
/** How far into its season an object says we are, if it says (0–1). */
function progressFrom(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (Number.isFinite(raw.fraction)) return Math.min(1, Math.max(0, raw.fraction));       // Kronos 0.9+
  if (Number.isFinite(raw.progress)) return raw.progress > 1 ? raw.progress / 100 : raw.progress;
  const day = raw.day ?? raw.dayOfSeason ?? raw.dayInSeason, len = raw.length ?? raw.days ?? raw.duration;
  if (Number.isFinite(day) && Number.isFinite(len) && len > 0) return Math.min(1, Math.max(0, (day - (day >= 1 ? 1 : 0)) / Math.max(1, len - 1)));
  return null;
}

/* ---------------------------------------------------------------- where are we in the year */

const DAY = 86400;
let progressCache = { key: null, value: null };
/** { season, p } with p from 0 (first day of the season) to 1 (last day). */
/** The season of any day: counted from today through the year, or as the Chronicle wrote it down. */
export const seasonOn = (day) => {
  const now = seasonNow(); if (!now) return null;
  if (setting("mode") !== "auto") return { ...now, day: Math.floor(day) };
  const known = lens?.season; if (known) return { ...known, day: Math.floor(day) };
  const year = kronos()?.getDate?.()?.daysInYear || 365, at = SEASONS.indexOf(now.season) + now.p + (day - realDay()) * 4 / year, q = ((at % 4) + 4) % 4;
  return { season: SEASONS[Math.floor(q)], p: q % 1, day: Math.floor(day) };
};
export function seasonState() { return lens && lens.mode !== "practice" ? seasonOn(lens.day) : seasonNow(); }
function seasonNow() {
  const mode = setting("mode");
  if (mode === "off") return null;
  if (mode !== "auto") return { season: mode, p: setting("progress") / 100, day: Math.floor(game.time.worldTime / DAY) };
  const k = kronos();
  if (!k?.getSeason) return null;
  const now = game.time.worldTime;
  const dayKey = k.getDate?.()?.dayKey ?? Math.floor(now / DAY);
  if (progressCache.key === dayKey) return progressCache.value;
  const raw = k.getSeason(now);
  const season = normSeason(raw) ?? normSeason(k.getDate?.()?.season);
  if (!season) { console.warn(`${MODULE_ID} | seasons: could not read the season from Kronos`, raw); return null; }
  let p = progressFrom(raw);
  if (p === null) {
    // walk the calendar day by day to find where this season starts and ends
    const at = (t) => normSeason(k.getSeason(t)) ?? normSeason(k.getDate?.(t)?.season);
    let back = 0, fwd = 0;
    while (back < 250 && at(now - (back + 1) * DAY) === season) back++;
    while (fwd < 250 && at(now + (fwd + 1) * DAY) === season) fwd++;
    p = back >= 250 && fwd >= 250 ? 0.5 : back / Math.max(1, back + fwd);   // the calendar never changed: assume mid-season
  }
  const value = { season, p, day: Math.floor(now / DAY) };
  progressCache = { key: dayKey, value };
  return value;
}

/** Is there a living calendar behind this map (Kronos running, seasons on here)? */
export function seasonsLive() {
  const scene = canvas?.scene;
  return !!(scene && isMapScene(scene) && kronos() && setting("mode") !== "off" && (scene.getFlag(MODULE_ID, "seasons") ?? !!transformFor(scene)));
}

/** Shader weights for a season and progress. */
function weights({ season, p }) {
  const w = { spring: 0, summer: 0, autumn: 0, depth: 0, melt: 0 };
  if (season === "spring") { w.spring = Math.min(1, 0.25 + p * 1.2); }
  if (season === "summer") { w.spring = Math.max(0, 1 - p * 1.5); w.summer = Math.min(1, 0.3 + p); }
  if (season === "autumn") { w.summer = Math.max(0, 0.6 - p * 1.5); w.autumn = Math.min(1, 0.15 + p * 0.95); }
  if (season === "winter") { w.autumn = Math.max(0, 0.9 - p * 2.5); w.depth = Math.sin(Math.PI * Math.min(1, Math.max(0, p))); w.melt = p > 0.6 ? (p - 0.6) / 0.4 : 0; }
  return w;
}
const hash = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
/** GM: write down today's snow so the next days still show it melting away. */
export async function noteTodaysWeather() {
  if (!game.users.activeGM?.isSelf) return;
  const cond = kronos()?.getWeather?.()?.condition;
  const day = Math.floor(game.time.worldTime / DAY);
  const log = { ...(game.settings.get(MODULE_ID, KEY.log) ?? {}) };
  const had = !!log[day];
  if (cond === "snow") log[day] = 1; else delete log[day];
  for (const d of Object.keys(log)) if (Number(d) < day - 10 || Number(d) > day) delete log[d];   // keep it short; forget a rewound future
  if (had !== !!log[day] || Object.keys(log).length !== Object.keys(game.settings.get(MODULE_ID, KEY.log) ?? {}).length)
    await game.settings.set(MODULE_ID, KEY.log, log);
}
/** Snowfall over the last six days: full on days it snowed, random squalls in winter, fading with age. */
function stormWeights(state) {
  const out = new Float32Array(6);
  const log = game.settings.get(MODULE_ID, KEY.log) ?? {};
  const today = kronos()?.getWeather?.()?.condition;
  for (let i = 0; i < 6; i++) {
    const d = state.day - i;
    let w = 0;
    if ((i === 0 && today === "snow") || log[d]) w = 1;
    else if (state.season === "winter" && hash(d) < 0.45) w = 0.7;
    out[i] = w * (1 - i / 6);
  }
  return out;
}

/* ---------------------------------------------------------------- reading the map (once per image) */

const masks = new Map(); // src → { A, B, w, h }

/** Places where winter never ends (data/season-zones.json; the GM can switch each off). */
let ZONES = null;
async function zones() {
  if (!ZONES) {
    try { ZONES = (await (await fetch(`modules/${MODULE_ID}/data/season-zones.json`)).json()).zones ?? []; }
    catch { ZONES = []; }
  }
  const off = game.settings.get(MODULE_ID, "seasonZonesOff") ?? {};
  return ZONES.filter(z => !off[z.id]).slice(0, 8);
}
export const zoneList = () => ZONES ?? [];
const clamp01 = (x) => x < 0 ? 0 : x > 1 ? 1 : x;

/** Separable box blur ×3 ≈ gaussian. */
function blur(src, w, h, sigma) {
  const r = Math.max(1, Math.round(sigma * 1.2));
  let a = Float32Array.from(src), b = new Float32Array(src.length);
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y++) {           // horizontal
      let acc = 0; const row = y * w;
      for (let x = -r; x <= r; x++) acc += a[row + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        b[row + x] = acc / (2 * r + 1);
        acc += a[row + Math.min(w - 1, x + r + 1)] - a[row + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {           // vertical
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += b[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        a[y * w + x] = acc / (2 * r + 1);
        acc += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x];
      }
    }
  }
  return a;
}

/** The Map setup shows its unsaved choices on the map through this: { sceneId, profile, state } or null. */
let draft = null;
export function previewMap(d) { draft = d; return applySeasons(); }
const profileFor = (scene) => draft && draft.sceneId === scene?.id ? draft.profile : profileOf(scene);
const profileKey = (p) => p ? `|${p.stamp ?? ""}:${JSON.stringify(p.protos).length}:${p.hand?.length ?? 0}` : "";

/** A map with a profile: the same layers the shader needs, made from the kinds of land it was read into. */
async function analyseProfile(src, profile) {
  const key = src + profileKey(profile); if (masks.has(key)) return masks.get(key);
  const { F, px, w, h, cls } = await readWith(src, profile, 1536), n = w * h, k = Math.max(w, h) / 2576;
  const soft = (fn, sigma) => { const f = new Float32Array(n); for (let i = 0; i < n; i++) f[i] = fn(i); return blur(f, w, h, Math.max(0.5, sigma * k)); };
  const lettering = profile.style === "ink" ? (i) => F.sharp[i] < 34 ? 1 : 0
    : (i) => { const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2], mx = Math.max(r, g, b), sat = mx ? (mx - Math.min(r, g, b)) / mx : 0; return cls[i] !== KIND.snow && ((mx > 228 && sat < 0.15) || mx < 34) ? 1 : 0; };
  const water = soft(i => cls[i] === KIND.water ? 1 : 0, 1.3), protect = soft(i => cls[i] === KIND.ink || lettering(i) ? 1 : 0, 0.7);
  const veg = soft(i => cls[i] === KIND.plains ? 1 : cls[i] === KIND.forest ? 0.9 : 0, 2.2), forest = soft(i => cls[i] === KIND.forest ? 1 : 0, 2), rock = soft(i => cls[i] === KIND.mountain ? 0.9 : 0, 2);
  const land = new Float32Array(n), L = new Float32Array(n);
  for (let i = 0; i < n; i++) { L[i] = (0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]) / 255; land[i] = clamp01(1 - water[i] * 1.6) * (1 - protect[i]); }
  const landB = blur(land, w, h, Math.max(1, 5 * k)), blurL = blur(L, w, h, Math.max(1, 6 * k)), A = new Uint8Array(n * 4), B = new Uint8Array(n * 4), green = profile.style === "ink" ? 0.75 : 1;
  for (let i = 0; i < n; i++) {
    const o = i * 4, dry = 1 - protect[i];
    A[o] = water[i] * 255; A[o + 1] = veg[i] * land[i] * green * 255; A[o + 2] = clamp01(forest[i]) * dry * 255; A[o + 3] = rock[i] * land[i] * 255;
    B[o] = protect[i] * 255; B[o + 1] = clamp01((landB[i] - 0.08) * 3) * water[i] * 255; B[o + 2] = blurL[i] * 255; B[o + 3] = land[i] * 255;
  }
  const opts = { width: w, height: h, scaleMode: PIXI.SCALE_MODES.LINEAR, alphaMode: PIXI.ALPHA_MODES.NO_PREMULTIPLIED_ALPHA };
  const res = { A: PIXI.Texture.fromBuffer(A, w, h, opts), B: PIXI.Texture.fromBuffer(B, w, h, opts), w, h, land, px: A };
  if (draft) for (const [q, m] of masks) if (q.startsWith(src + "|") && m.draft) { m.A.destroy(true); m.B.destroy(true); masks.delete(q); }
  res.draft = !!draft; masks.set(key, res);
  return res;
}

/** A painted map changes under our hands: read it from what is on screen, and again once the painter rests. */
let ground = null, asking = null;
/** How much water, forest and rock lies within `r` (a fraction of the map's width) of a point. */
export function groundAt(u, v, r) {
  const scene = canvas?.scene; if (!scene) return null;
  if (ground?.id !== scene.id) {                       // nothing painted on this map yet: read it once, for the ear
    if (asking !== scene.id) { asking = scene.id; const src = sceneImageSrc(scene); if (src && !paintedOf(scene)) analyse(src, profileFor(scene)).then(m => { if (canvas?.scene?.id === scene.id) ground = { id: scene.id, m }; }).catch(() => null); }
    return null;
  }
  const { px, w, h } = ground.m; if (!px) return null;
  let n = 0, a = 0, f = 0, k = 0; const R = Math.max(1, r * w);
  for (let j = -4; j <= 4; j++) for (let i = -4; i <= 4; i++) {
    if (i * i + j * j > 18) continue; const x = Math.round(u * w + i / 4 * R), y = Math.round(v * h + j / 4 * R); n++;
    if (x < 0 || y < 0 || x >= w || y >= h) { a += u < 0 || v < 0 ? 0 : 1; continue; }
    const o = (y * w + x) * 4; a += px[o] / 255; f += px[o + 2] / 255; k += px[o + 3] / 255;
  }
  return { water: a / n, forest: f / n, rock: k / n };
}
let readPainted = null, readTimer = null;
async function analysePainted(scene) {
  const live = paintedNow(), stamp = live?.stamp;
  if (readPainted?.id === scene.id) {
    if (readPainted.stamp !== stamp) { clearTimeout(readTimer); const again = () => { if (paintedNow()?.id !== scene.id) return; if (painter.tool) { readTimer = setTimeout(again, 3000); return; } const old = readPainted; readPainted = null; applySeasons().then(() => { for (const t of [old?.A, old?.B]) t?.destroy(true); }); }; readTimer = setTimeout(again, 1200); }
    return readPainted;
  }
  const px = paintedPixels(paintedNow().units[0] > 1500 ? 1440 : 1000), img = Object.assign(px, { naturalWidth: px.width, naturalHeight: px.height });
  return readPainted = Object.assign(await analyse(`painted:${scene.id}`, null, img), { id: scene.id, stamp });
}
async function analyse(src, profile = null, given = null) {
  if (profile) return analyseProfile(src, profile);
  if (!given && masks.has(src)) return masks.get(src);
  const img = given ?? new Image();
  if (!given) { img.crossOrigin = "anonymous"; img.src = src; await img.decode(); }
  const scale = Math.min(1, 2048 / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale)), h = Math.max(1, Math.round(img.naturalHeight * scale));
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
  const cx = cv.getContext("2d", { willReadFrequently: true });
  cx.drawImage(img, 0, 0, w, h);
  const px = cx.getImageData(0, 0, w, h).data;
  const f = scale * (img.naturalWidth / 1100) * (1100 / img.naturalWidth); // sigma in output pixels ≈ prototype at full res
  const n = w * h;
  const H = new Float32Array(n), S = new Float32Array(n), V = new Float32Array(n), L = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = px[i * 4] / 255, g = px[i * 4 + 1] / 255, b = px[i * 4 + 2] / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let hh = 0;
    if (d > 1e-5) hh = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    H[i] = (hh * 60 + 360) % 360; S[i] = mx ? d / mx : 0; V[i] = mx; L[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }
  const s = (sigma) => Math.max(0.6, sigma * scale * (img.naturalWidth / 2576) * (2576 / img.naturalWidth) * 1);
  let water = new Float32Array(n), protect = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    // sea and rivers: teal to blue (this map's sea sits around hue 190)
    water[i] = clamp01((S[i] - 0.08) / 0.1) * clamp01((40 - Math.abs(H[i] - 197)) / 14);
    const ink = clamp01((V[i] - 0.86) / 0.08) * clamp01((0.25 - S[i]) / 0.15);
    protect[i] = clamp01(ink + clamp01((0.16 - V[i]) / 0.08));
  }
  water = blur(water, w, h, s(1.2));
  const land = new Float32Array(n), veg = new Float32Array(n), rock = new Float32Array(n), L2 = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    land[i] = clamp01(1 - water[i] * 1.6) * (1 - protect[i]);
    veg[i] = land[i] * clamp01((S[i] - 0.10) / 0.15) * clamp01(1 - Math.abs(H[i] - 80) / 50);
    rock[i] = land[i] * clamp01(1 - Math.abs(H[i] - 25) / 30) * clamp01((S[i] - 0.2) / 0.2);
    L2[i] = L[i] * L[i];
  }
  const mu = blur(L, w, h, s(2)), mu2 = blur(L2, w, h, s(2));
  const rawForest = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const tex = clamp01((Math.sqrt(Math.max(0, mu2[i] - mu[i] * mu[i])) - 0.045) / 0.04);
    // tree bodies: a deeper, bluer green than the plains (hue > 60) and darker paint
    rawForest[i] = land[i] * tex * clamp01((H[i] - 58) / 8) * clamp01((125 - H[i]) / 15) * clamp01((S[i] - 0.28) / 0.1) * clamp01((0.64 - V[i]) / 0.1);
  }
  const forestB = blur(rawForest, w, h, s(1.5)), protB = blur(protect, w, h, s(2)), rockB = blur(rock, w, h, s(2));
  const landB = blur(land, w, h, s(5)), blurL = blur(L, w, h, s(6));
  const A = new Uint8Array(n * 4), B = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    // keep clear of lettering, outlines, roads and mountain edges, which are just as "busy" as trees
    const forest = clamp01(forestB[i] * 2.0) * clamp01(1 - rockB[i] * 2.5) * clamp01(1 - protB[i] * 4);
    const coast = clamp01((landB[i] - 0.08) * 3) * water[i];
    A[i * 4] = water[i] * 255; A[i * 4 + 1] = veg[i] * 255; A[i * 4 + 2] = forest * 255; A[i * 4 + 3] = rock[i] * 255;
    B[i * 4] = protect[i] * 255; B[i * 4 + 1] = coast * 255; B[i * 4 + 2] = blurL[i] * 255; B[i * 4 + 3] = land[i] * 255;
  }
  const opts = { width: w, height: h, scaleMode: PIXI.SCALE_MODES.LINEAR, alphaMode: PIXI.ALPHA_MODES.NO_PREMULTIPLIED_ALPHA };
  const res = { A: PIXI.Texture.fromBuffer(A, w, h, opts), B: PIXI.Texture.fromBuffer(B, w, h, opts), w, h, land, px: A };
  if (!given) masks.set(src, res);
  return res;
}

/* ---------------------------------------------------------------- the shader */

const VERT = `
precision highp float;
attribute vec2 aVertexPosition; attribute vec2 aUv;
uniform mat3 projectionMatrix; uniform mat3 translationMatrix;
varying vec2 vUv;
void main() { vUv = aUv; gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0); }`;

const FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uMap, uA, uB, uDecor, uCorrupt, uCorruptW;
uniform float uCorruptPower, uCorruptPowerW, uShow;
uniform vec4 uCrop;                 // which part of the map uMap holds: corner and size
uniform vec4 uAreaRect;
uniform vec3 uLayerA;   // opacity of rivers, roads, corruption
uniform vec2 uOrigin, uSpan;
uniform float uWorldTop, uWorldH;
uniform float uSpring, uSummer, uAutumn, uDepth, uMelt, uDay, uSnow, uReach;
uniform float uStormW[6];
uniform vec4 uZones[8];
uniform float uZoneCount, uCold, uChill;
float hash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y); }
float fbm(vec2 p, float seed) { float t = 0.0, a = 0.5, n = 0.0; p += vec2(mod(seed * 17.13, 512.0), mod(seed * 7.31, 512.0));
  for (int o = 0; o < 5; o++) { t += vnoise(p) * a; n += a; p *= 2.03; a *= 0.5; } return t / n; }
void main() {
  vec3 c = texture2D(uMap, (vUv - uCrop.xy) / uCrop.zw).rgb;
  vec4 A = texture2D(uA, vUv), B = texture2D(uB, vUv);
  float water = A.r, veg = A.g, forest = A.b, rock = A.a, protect = B.r, coast = B.g, blurL = B.b, land = B.a;
  float L = dot(c, vec3(0.299, 0.587, 0.114));
  float detail = clamp(L / (blurL + 0.001), 0.6, 1.5);
  vec2 wp = uOrigin + vUv * uSpan;
  float lat = 1.0 - clamp((wp.y - uWorldTop) / uWorldH, 0.0, 1.0);
  lat = uCold < 0.5 ? lat : uCold < 1.5 ? 1.0 - lat : uCold < 2.5 ? abs(lat * 2.0 - 1.0) : 0.55;   // where the cold comes from
  lat = clamp(lat + uChill, -0.2, 1.3);
  #define PAINT(col) clamp((col) * detail * (0.55 + L * 0.9), 0.0, 1.0)
  vec3 o = c;
  if (uSpring > 0.0) {
    o = mix(o, PAINT(vec3(0.50, 0.78, 0.36)), veg * 0.55 * uSpring);
    float fl = step(0.72, fbm(wp / 3.6, 11.0)) * veg * (1.0 - forest) * 0.35 * uSpring;
    o = mix(o, PAINT(vec3(0.95, 0.85, 0.55)), fl);
  }
  if (uSummer > 0.0) {
    o = mix(o, PAINT(vec3(0.66, 0.72, 0.33)), veg * 0.45 * uSummer);
    o = mix(o, PAINT(vec3(0.86, 0.74, 0.42)), veg * (1.0 - forest) * clamp(0.65 - lat, 0.0, 1.0) * 0.8 * uSummer);
  }
  if (uAutumn > 0.0) {
    float n = fbm(wp / 42.0, 3.0);
    float w1 = clamp((n - 0.40) / 0.1, 0.0, 1.0), w2 = clamp((n - 0.58) / 0.08, 0.0, 1.0);
    vec3 leaf = mix(mix(vec3(0.74, 0.64, 0.30), vec3(0.80, 0.52, 0.22), w1), vec3(0.66, 0.30, 0.18), w2);
    o = mix(o, clamp(leaf * detail * (0.45 + L * 0.9), 0.0, 1.0), forest * 0.8 * uAutumn);
    o = mix(o, PAINT(vec3(0.80, 0.70, 0.40)), veg * (1.0 - forest) * 0.65 * uAutumn);
  }
  // eternal winter zones (Bekkl): full winter whatever the season, with a ragged edge
  float eternal = 0.0, balmy = 0.0;
  for (int z = 0; z < 8; z++) {
    if (float(z) >= uZoneCount) break;
    vec4 Z = uZones[z];
    float d = length(wp - Z.xy) / Z.z + (fbm(wp / 30.0, 41.0 + float(z)) - 0.5) * 0.35;
    float inz = clamp((1.0 - d) / 0.25, 0.0, 1.0);
    if (Z.w > 0.0) eternal = max(eternal, inz * Z.w); else balmy = max(balmy, inz);
  }
  // snow
  float depth = max(uDepth * uSnow, eternal);
  float line = max(clamp((lat + (fbm(wp / 54.0, 5.0) - 0.5) * 0.45 - (1.05 - depth * 0.95 * uReach)) / 0.18, 0.0, 1.0), eternal);
  float fresh = 0.0;
  for (int k = 0; k < 6; k++) {
    float wgt = uStormW[k];
    if (wgt > 0.0) fresh = max(fresh, clamp((fbm(wp / 96.0, uDay - float(k)) - 0.58) / 0.08, 0.0, 1.0) * wgt);
  }
  fresh *= (0.35 + depth * 0.65) * clamp(lat + 0.25, 0.0, 1.0) * min(1.0, uSnow);
  float cover = max(line * step(0.001, depth), fresh);
  if (uMelt > 0.0) {
    float melt = clamp((fbm(wp / 15.0, 77.0) - (1.1 - uMelt * 0.64)) / 0.15, 0.0, 1.0);
    cover *= 1.0 - melt * 0.8;
  }
  cover *= 1.0 - balmy; depth *= 1.0 - balmy;
  float winterish = clamp(depth * 3.0 + cover, 0.0, 1.0);
  vec3 snowCol = clamp(vec3(0.93, 0.95, 1.0) * (0.78 + (detail - 1.0) * 0.9 + L * 0.18), 0.0, 1.0);
  o = mix(o, snowCol, land * cover * (0.95 - forest * 0.5));
  vec3 cold = clamp(L * vec3(0.62, 0.84, 0.80) * 0.95, 0.0, 1.0);
  o = mix(o, cold, forest * clamp(0.35 + cover * 0.65, 0.0, 1.0) * (0.55 + depth * 0.4) * winterish);
  o = mix(o, snowCol, clamp((detail - 1.0) / 0.12, 0.0, 1.0) * forest * cover * 0.95);
  float peaks = max(clamp(depth * 4.0, 0.0, 1.0) * clamp(0.4 + depth, 0.0, 0.9),
                    clamp((uAutumn - 0.6) * 2.5, 0.0, 1.0) * clamp((lat - 0.55) * 1.6, 0.0, 1.0));
  o = mix(o, snowCol, rock * clamp((L - 0.42) / 0.15, 0.0, 1.0) * peaks);
  o = mix(o, PAINT(vec3(0.72, 0.74, 0.62)), veg * (1.0 - cover) * 0.35 * depth);
  float floes = clamp((fbm(wp / 8.0, 9.0) - 0.45) / 0.1, 0.0, 1.0);
  float ice = coast * clamp((lat - (0.9 - depth * 0.4)) / 0.2, 0.0, 1.0) * (0.4 + floes * 0.6) * step(0.001, depth);
  o = mix(o, clamp(vec3(0.82, 0.90, 0.97) * (0.85 + L * 0.3), 0.0, 1.0), ice);
  o = o * (1.0 - 0.06 * depth) + vec3(0.80, 0.86, 0.96) * 0.06 * depth;
  // ---- rivers and roads drawn with the Cartographer (R water, B banks, G road ink)
  vec4 D = texture2D(uDecor, vUv);
  float riv = clamp(D.r, 0.0, 1.0) * uLayerA.x, bank = clamp(D.b, 0.0, 1.0) * uLayerA.x, road = clamp(D.g, 0.0, 1.0) * uLayerA.y;
  float frozen = clamp(depth * 1.4 + eternal, 0.0, 1.0) * clamp(lat * 1.4, 0.0, 1.0) * step(0.001, depth);
  vec3 bankCol = vec3(0.19, 0.29, 0.30);
  vec3 riverCol = mix(vec3(0.29, 0.51, 0.57), vec3(0.40, 0.62, 0.66), vnoise(wp * 2.0) * 0.6);
  riverCol = mix(riverCol, vec3(0.84, 0.91, 0.96), frozen);
  o = mix(o, mix(o * 0.5 + bankCol * 0.5, bankCol, 0.35), bank * (1.0 - riv) * 0.85);
  o = mix(o, clamp(riverCol * (0.92 + (detail - 1.0) * 0.4), 0.0, 1.0), riv);
  o = mix(o, mix(vec3(0.40, 0.27, 0.17), snowCol * 0.82, cover * 0.45), road * 0.85);

  // ---- corruption, in the manner of the Blight on Final Fantasy XVI's map: an ink stain soaking
  // into the parchment. Near-black heart, ink pooling darker along its edge, smoky wisps reaching
  // outwards, and a withered, bleached halo of land that is dying next.
  float cm = texture2D(uCorrupt, vUv).r * uCorruptPower;
  // an area map also carries the corruption painted on its world map, over the patch it covers
  vec2 wuv = mix(uAreaRect.xy, uAreaRect.zw, vUv);
  if (uCorruptPowerW > 0.0 && wuv.x >= 0.0 && wuv.y >= 0.0 && wuv.x <= 1.0 && wuv.y <= 1.0)
    cm = max(cm, texture2D(uCorruptW, wuv).r * uCorruptPowerW);
  float corrA = uLayerA.z;
  if (cm > 0.002 && corrA > 0.001) {
    vec2 warp = vec2(fbm(wp / 22.0, 61.0), fbm(wp / 22.0 + 7.3, 62.0)) - 0.5;
    float field = cm + (fbm(wp / 9.0 + warp * 6.0, 63.0) - 0.5) * 0.55;
    float Lo = dot(o, vec3(0.299, 0.587, 0.114));
    // withered halo: colour drains, the green turns to dry straw
    float halo = smoothstep(0.08, 0.30, field);
    vec3 dry = mix(vec3(Lo), o, 0.35) * vec3(1.02, 0.96, 0.86);
    o = mix(o, dry * 0.92, halo * 0.75 * corrA);
    // smoke wisps curling out beyond the stain
    float smoke = pow(1.0 - abs(2.0 * fbm(wp / 4.0 + warp * 9.0, 64.0) - 1.0), 5.0);
    float wisp = smoothstep(0.18, 0.32, field) * (1.0 - smoothstep(0.32, 0.40, field)) * smoke;
    o = mix(o, o * 0.35, wisp * 0.8 * corrA);
    // the stain itself: the painting still shows faintly through the ink, like a wash
    float k = smoothstep(0.32, 0.40, field);
    vec3 ink = mix(vec3(Lo), o, 0.08) * 0.42 + 0.02;
    ink = mix(ink, vec3(0.035, 0.035, 0.04) + Lo * 0.05, smoothstep(0.55, 1.05, field));   // darker toward the heart
    // a painted map has something to see in there: ruins and burnt trunks stand out of the ash
    vec3 ash = vec3(0.036, 0.036, 0.038) + vec3(0.97, 0.95, 0.93) * pow(Lo, 1.25) * mix(0.54, 0.37, smoothstep(0.55, 1.05, field)) * mix(0.55, 1.0, max(land, riv));
    ink = mix(ink, ash, uShow);
    float pool = smoothstep(0.32, 0.37, field) * (1.0 - smoothstep(0.37, 0.50, field));   // ink pooling at the rim
    ink *= 1.0 - pool * 0.55;
    ink *= 0.9 + fbm(wp / 3.0, 65.0) * 0.2;                                                // uneven, soaked-in grain
    o = mix(o, ink, k * mix(0.5, 1.0, max(land, riv)) * corrA);   // over the open sea it is only a dark shadow
  }
  o = mix(o, c, protect * (1.0 - riv));   // names and outlines stay crisp
  gl_FragColor = vec4(o, 1.0);
}`;

/* ---------------------------------------------------------------- putting it on the map */

import { paintedOf, paintedTexture, paintedNow, paintedPixels, paintedLand, dropPainted, takeDirty, onlyWithin } from "./painted.js";
import { draftNow, painter } from "./painter.js";
/** Another picture on the same mesh, whatever its own size: what is seen keeps its place and extent. */
const wear = (mesh, tex) => { const w = mesh.width, h = mesh.height; mesh.texture = tex; if (Math.abs(mesh.width - w) > .5) mesh.width = w; if (Math.abs(mesh.height - h) > .5) mesh.height = h; };
let current = null; // { mesh, original, rt, src }
let BLANK = null;
const blank = () => (BLANK && !BLANK.baseTexture?.destroyed) ? BLANK : (BLANK = PIXI.Texture.fromBuffer(new Uint8Array(4), 1, 1));

/** The canvas object drawing the scene's background image. */
function findBackground(src) {
  const file = String(src ?? "").split("?")[0].split("/").pop();
  const roots = [canvas.primary, canvas.environment, canvas.stage].filter(Boolean);
  let found = null;
  const visit = (o) => {
    if (found || !o) return;
    const tex = o.texture;
    const url = tex?.baseTexture?.resource?.src ?? tex?.baseTexture?.resource?.url ?? tex?.baseTexture?.cacheId ?? "";
    if (tex && file && String(url).split("?")[0].endsWith(file) && o !== current?.mesh?.__seasonOverlay) { found = o; return; }
    for (const ch of o.children ?? []) visit(ch);
  };
  if (canvas.primary?.background?.texture) return canvas.primary.background;
  for (const r of roots) visit(r);
  return found;
}

function restore() {
  melting?.stop(true);
  if (current?.mesh && current.original && !current.mesh.destroyed) wear(current.mesh, current.real);
  current?.rt?.destroy(true);
  current = null;
}
/** Where the land is on this scene's map (for spreading the corruption over all of it). */
export async function landMask(scene = canvas?.scene) {
  const src = sceneImageSrc(scene);
  if (!src) return null;
  if (paintedOf(scene)) return paintedLand(scene);
  const m = await analyse(src, profileFor(scene));
  return { land: m.land, w: m.w, h: m.h };
}
/** The world map this scene takes its corruption from, if any (to re-bake when it changes). */
export let inheritFrom = null;
/** The map as it is drawn right now (seasons, rivers, corruption baked in), for exporting. */
export function mapTexture() {
  if (current?.rt && !current.rt.destroyed) return current.rt;
  return findBackground(sceneImageSrc(canvas?.scene))?.texture ?? null;
}
/** What the close-up (closeup.js) needs to dress a part of the map like the whole; null while it is changing. */
export const dressing = () => current?.uniforms && current.scene === canvas.scene?.id && !melting && hung(current.mesh) && !current.original?.baseTexture?.destroyed ? current : null;
/** A part of the painted map ([u0, v0, u1, v1]) with its season and corruption, into a texture of its own. */
export function dressPart(tex, [u0, v0, u1, v1], into) {
  const W = tex.width, H = tex.height, geom = new PIXI.Geometry().addAttribute("aVertexPosition", [0, 0, W, 0, W, H, 0, H], 2).addAttribute("aUv", [u0, v0, u1, v0, u1, v1, u0, v1], 2).addIndex([0, 1, 2, 0, 2, 3]);
  const quad = new PIXI.Mesh(geom, PIXI.Shader.from(VERT, FRAG, { ...current.uniforms, uMap: tex, uCrop: new Float32Array([u0, v0, u1 - u0, v1 - v0]) })), rt = into && !into.baseTexture?.destroyed && into.width === W && into.height === H ? into : PIXI.RenderTexture.create({ width: W, height: H });
  canvas.app.renderer.render(quad, { renderTexture: rt, clear: true }); quad.destroy(); geom.destroy(); return rt;
}
/** The map as it was painted, before seasons and corruption. */
export function firstTexture() { const t = current?.original ?? null; return t && !t.baseTexture?.destroyed ? t : null; }
/**
 * The canvas is going away. Often it comes straight back with the same map (new weather, a changed scene
 * setting), so the picture is kept, and put on again before anybody sees the bare one.
 */
export function teardownSeasons() { melting?.stop(true); clearTimeout(readTimer); }
function forget() { if (current?.rt && !current.rt.baseTexture?.destroyed) current.rt.destroy(true); current = null; readPainted = null; dropPainted(); }
/** Is it still part of what is on screen? A redrawn canvas has a new background object. */
const hung = (m) => { if (!m || m.destroyed) return false; let o = m; while (o.parent) o = o.parent; return m !== o && (o === canvas.stage || !!canvas.stage?.parent && o === canvas.app.stage); };
/** Whatever Foundry hung on the wall: ours goes back over it, before the frame is drawn. */
function holdPicture() {
  const c = current; if (!c?.rt || melting || !canvas?.scene || c.scene !== canvas.scene.id) return;
  if (c.rt.baseTexture?.destroyed) { current = null; return; }
  let m = c.mesh;
  if (!hung(m)) { m = findBackground(c.src); if (!m?.texture || m.destroyed) return; c.mesh = m; if (m.texture !== c.rt) c.real = m.texture; }
  if (m.texture !== c.rt) { c.real = m.texture; wear(m, c.rt); }
}
let holding = null;
export function resumeSeasons() {
  if (current && current.scene !== canvas.scene?.id || !current && paintedNow() && paintedNow().id !== canvas.scene?.id) forget();
  if (canvas.app?.ticker && holding !== canvas.app.ticker) { holding = canvas.app.ticker; holding.add(holdPicture, null, -24); }     // just before the renderer's own turn (-25)
  holdPicture();
}
Hooks.on("drawPrimaryCanvasGroup", () => { try { holdPicture(); } catch { /* not hung yet: the ticker sees to it */ } });

/** The next repaint melts out of the old picture instead of replacing it. */
let fade = 0, melting = null;
export const meltNext = (ms) => { fade = ms; };
/**
 * The new picture is laid over the old one a little more each frame, on the map's own texture:
 * nothing is added to the canvas, so tokens and drawings stay where they are.
 */
function dissolve(mesh, from, to, ms) {
  const over = new PIXI.Sprite(to); let t = 0, shown = 0;
  const step = (dt) => {
    if (mesh.destroyed || from.baseTexture?.destroyed || to.baseTexture?.destroyed) return stop(false);
    t += dt / 60 * 1000; const k = Math.min(1, t / ms), s = k * k * (3 - 2 * k);
    if (k >= 1) return stop(true);
    over.alpha = (s - shown) / (1 - shown); shown = s;
    canvas.app.renderer.render(over, { renderTexture: from, clear: false });
  };
  const stop = (show) => { melting = null; canvas?.app?.ticker?.remove(step); over.destroy(); if (show && !mesh.destroyed) wear(mesh, to); if (from.baseTexture && !from.baseTexture.destroyed) from.destroy(true); if (show) Hooks.callAll("tarlanSandbox.dressed"); };
  melting = { stop }; canvas.app.ticker.add(step);
}
let busy = false, again = false;
/** The land stands painted as it should be, and nothing is still being worked on. */
export const mapSettled = () => !busy && !again;
export async function applySeasons() {
  if (busy) { again = true; return; }
  busy = true;
  try { await paint(); } catch (err) { console.warn(`${MODULE_ID} | seasons`, err); }
  finally { busy = false; Hooks.callAll("tarlanSandbox.dressed"); if (again) { again = false; applySeasons(); } }
}

async function paint() {
  const scene = canvas?.scene;
  const T = scene ? transformFor(scene) : null;
  const src = sceneImageSrc(scene);
  const on = scene?.getFlag(MODULE_ID, "seasons") ?? !!T;     // calibrated Sandbox maps: on unless switched off
  const trying = draft?.sceneId === scene?.id ? draft : null;
  const state = src && trying?.state ? trying.state : on && src ? seasonState() : null;
  // what the GM drew with the Cartographer works on any map, with or without seasons
  const atlas = scene ? atlasOf(scene) : null;
  const painted = src && paintedOf(scene) ? await paintedTexture(scene, draftNow(scene)) : null;     // a map of pieces draws its own rivers and roads
  if (scene !== canvas?.scene) return;
  const strokes = atlas && !painted ? atlas.strokes.filter(s => s.kind !== "cliff" && layerOn(atlas, s.kind === "road" ? "roads" : "rivers")) : [];
  const corrupt = atlas && layerOn(atlas, "corruption") && hasCorruption(atlas) ? (atlas.corruption ?? "lords") : null;
  const wmap = scene ? worldOf(scene) : null;
  const wcorrupt = wmap && layerOn(wmap.atlas, "corruption") && layerOn(atlas, "corruption") && hasCorruption(wmap.atlas) ? (wmap.atlas.corruption ?? "lords") : null;
  inheritFrom = wmap?.scene.id ?? null;
  if (!src || (!state && !strokes.length && !corrupt && !wcorrupt && !painted)) return restore();
  holdPicture();
  const mesh = current?.src === src && hung(current.mesh) ? current.mesh : findBackground(src);
  if (!mesh?.texture) return restore();
  const real = current?.mesh === mesh ? current.real : mesh.texture, original = painted ?? real;
  const profile = profileFor(scene), climate = profile?.climate ?? {};
  const m = painted ? await analysePainted(scene) : await analyse(src, profile);
  ground = { id: scene.id, m };

  const base = original.baseTexture;
  const max = canvas.app.renderer.gl?.getParameter(canvas.app.renderer.gl.MAX_TEXTURE_SIZE) ?? 8192;
  const k = Math.min(1, max / Math.max(base.realWidth ?? base.width, base.realHeight ?? base.height));
  const W = Math.round((base.realWidth ?? base.width) * k), H = Math.round((base.realHeight ?? base.height) * k);

  // map image → world kilometres (for latitude and for noise that matches across maps)
  const world = presets()?.presets?.find(p => p.id === "tarlan-world");
  let p0, p1, worldTop, worldH;
  if (T) {
    const r = T.rect;
    p0 = T.toWorld(r.x, r.y); p1 = T.toWorld(r.x + r.width, r.y + r.height);
    worldTop = world?.ty ?? 0; worldH = world ? world.image[1] * world.a : 1160;
  }
  if (T && profile) {
    // its own north and south; noise is counted from this world's own corner
    const off = T.cal.base ?? 0, W = wmap ? transformFor(wmap.scene) : null, R = W?.rect;
    worldTop = W ? W.toWorld(R.x, R.y).y : p0.y; worldH = (W ? W.toWorld(R.x, R.y + R.height).y : p1.y) - worldTop;
    p0.x -= off; p1.x -= off;
  }
  if (!T || ![p0.x, p0.y, p1.x, p1.y].every(Number.isFinite)) {
    // a map that isn't placed on the world: treat its top as north, at world-map scale
    p0 = { x: 0, y: 0 }; p1 = { x: (base.realWidth ?? base.width) * 0.6, y: (base.realHeight ?? base.height) * 0.6 };
    worldTop = 0; worldH = p1.y;
  }
  const w = state ? weights(state) : { spring: 0, summer: 0, autumn: 0, depth: 0, melt: 0 };
  const strong = (profile?.strength ?? 100) / 100; for (const q of ["spring", "summer", "autumn"]) w[q] *= strong;
  const zs = !state ? [] : profile ? (climate.zones ?? []).slice(0, 8).map(z => ({ x: p0.x + z.u * (p1.x - p0.x), y: p0.y + z.v * (p1.y - p0.y), radius: z.r * (p1.x - p0.x), winter: z.kind === "summer" ? -1 : 1 })) : T || trying ? await zones() : [];
  const zoneArr = new Float32Array(32);
  zs.forEach((z, i) => zoneArr.set([z.x, z.y, z.radius, z.winter ?? 1], i * 4));

  const decor = renderDecor(strokes, W, H, canvas.app.renderer);
  const geom = new PIXI.Geometry()
    .addAttribute("aVertexPosition", [0, 0, W, 0, W, H, 0, H], 2)
    .addAttribute("aUv", [0, 0, 1, 0, 1, 1, 0, 1], 2)
    .addIndex([0, 1, 2, 0, 2, 3]);
  const uniforms = {
    uMap: original, uCrop: new Float32Array([0, 0, 1, 1]), uA: m.A, uB: m.B,
    uOrigin: [p0.x, p0.y], uSpan: [p1.x - p0.x, p1.y - p0.y], uWorldTop: worldTop, uWorldH: worldH,
    uSpring: w.spring, uSummer: w.summer, uAutumn: w.autumn, uDepth: w.depth, uMelt: w.melt,
    uDay: (state?.day ?? 0) % 10000, uSnow: setting("snow") / 100, uReach: setting("reach") / 100,
    uStormW: state ? stormWeights(state) : new Float32Array(6), uZones: zoneArr, uZoneCount: zs.length, uCold: { south: 1, both: 2, none: 3 }[climate.cold] ?? 0, uChill: ((climate.chill ?? 50) - 50) / 60,
    uShow: painted ? 1 : 0, uDecor: decor ?? blank(), uCorrupt: (corrupt && await corruptionTexture(atlas.corruption, corruptionReach(atlas), { land: m.land, w: m.w, h: m.h }, wardsOf(atlas, scene), lordLayers(atlas))) || blank(), uCorruptPower: corrupt ? corruptionPower(atlas) : 0,
    uCorruptW: (wcorrupt && await corruptionTexture(wmap.atlas.corruption, corruptionReach(wmap.atlas), await landMask(wmap.scene).catch(() => null), wardsOf(wmap.atlas, wmap.scene), lordLayers(wmap.atlas))) || blank(), uCorruptPowerW: wcorrupt ? corruptionPower(wmap.atlas) : 0,
    uLayerA: new Float32Array([atlas?.opacity?.rivers ?? 1, atlas?.opacity?.roads ?? 1, atlas?.opacity?.corruption ?? 1]),
    uAreaRect: wcorrupt ? new Float32Array([wmap.area.u0, wmap.area.v0, wmap.area.u1, wmap.area.v1]) : new Float32Array([0, 0, 1, 1])
  };
  // a painted map that only changed in one corner: the same picture is touched up there, nothing is made anew
  const sig = Object.entries(uniforms).map(([k, v]) => `${k}:${v?.baseTexture ? v.baseTexture.uid : ArrayBuffer.isView(v) ? [...v].join() : v}`).join("|"), dirty = painted ? takeDirty() : "all";
  const keep = painted && !(fade > 0) && !melting && current?.mesh === mesh && current.rt && !current.rt.baseTexture?.destroyed && current.rt.width === W && current.rt.height === H;
  const part = keep && sig === current.sig && dirty !== "all" ? dirty : "all";
  if (keep && part === null) { current.uniforms = uniforms; if (mesh.texture !== current.rt) wear(mesh, current.rt); geom.destroy(); decor?.destroy(true); return; }
  const quad = new PIXI.Mesh(geom, PIXI.Shader.from(VERT, FRAG, uniforms)), whole = new PIXI.Container(); whole.addChild(quad);
  if (part !== "all") { const [uw, uh] = paintedNow().units; onlyWithin(whole, Math.floor(part[0] / uw * W), Math.floor(part[1] / uh * H), Math.ceil((part[2] - part[0]) / uw * W) + 1, Math.ceil((part[3] - part[1]) / uh * H) + 1); }
  const rt = keep ? current.rt : PIXI.RenderTexture.create({ width: W, height: H });
  canvas.app.renderer.render(whole, { renderTexture: rt, clear: part === "all" });
  whole.destroy({ children: true }); geom.destroy(); decor?.destroy(true);

  if (scene !== canvas?.scene || mesh.destroyed) { if (!keep) rt.destroy(true); return; }
  melting?.stop(true);                              // a picture still melting settles first
  const old = current?.rt;
  const melt = fade > 0 && !!old && mesh.texture === old; if (melt) dissolve(mesh, old, rt, fade); else if (mesh.texture !== rt) wear(mesh, rt);
  fade = 0;
  current = { mesh, original, real, rt, src, sig, scene: scene.id, uniforms: painted ? uniforms : null };
  if (old && old !== rt && !melt) old.destroy(true);
}
