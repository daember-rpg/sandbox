/**
 * Painted maps: a map made of pieces instead of one picture. The land, the pieces, the rivers and roads
 * are data; this file paints them into one texture that takes the place of the scene's image, so
 * everything else (seasons, corruption, circles, the Chronicle) works on it as on any map.
 *
 * Scene flag `painted`: { base, rev, cells: { "x_y": "n,x,y,w,f;…" }, land }
 * `base` names the map the scene started from (its file holds the first state); a cell or a land that
 * was changed is kept in the flag and replaces the one from the file. Positions are tenths of a map unit.
 *
 * Towns are not among those pieces (`painted.towns`): a town is a place, with a name, a kind and a picture
 * (`art`, `artSize`), and is painted here from there. So it can be hidden, linked and named like any other.
 */
import { landMask } from "./seasons.js";
import { MODULE_ID } from "./constants.js";
import { regionBase, risen } from "./region-base.js";
import { regionOf, seesSecrets, onPainted, atlasOf, layerOn, grownMask, corruptionReach, corruptionPower, wardsOf, lordLayers, hasCorruption, worldOf } from "./atlas.js";

export const FLAG = "painted", CELL = 100, SCALE = 4.5;       // map units per cell; texture pixels per map unit
const DIR = `modules/${MODULE_ID}/assets/painted/`;
export const paintedOf = (scene = canvas?.scene) => scene?.getFlag?.(MODULE_ID, FLAG) ?? null;

/* ---------------------------------------------------------------- loading */
let pack = null, ready = null; const bases = new Map();
/** The art, if it has been loaded already. */
export const packNow = () => ready;
export const image = async (src) => { const i = new Image(); i.crossOrigin = "anonymous"; i.src = src; await i.decode(); return i; };
export const texture = (img, wrap = false) => new PIXI.Texture(new PIXI.BaseTexture(img, { scaleMode: PIXI.SCALE_MODES.LINEAR, mipmap: wrap ? PIXI.MIPMAP_MODES.ON : PIXI.MIPMAP_MODES.ON, wrapMode: wrap ? PIXI.WRAP_MODES.REPEAT : PIXI.WRAP_MODES.CLAMP }));
export async function loadPack() {
  return pack ??= (async () => {
    const [meta, img, grass, sand, cliff] = await Promise.all([fetch(DIR + "pack.json").then(r => r.json()), image(DIR + "pack.webp"), image(DIR + "grass.jpg"), image(DIR + "sand.jpg"), image(DIR + "cliff.webp")]);
    const t = texture(img), out = { names: meta.names, pieces: {}, size: meta.size, thumbs: DIR + "thumbs.webp", grass: texture(grass, true), sand: texture(sand, true), cliff: texture(cliff, true), noise: noiseTexture() };
    for (const [n, p] of Object.entries(meta.pieces)) out.pieces[n] = { ...p, tex: new PIXI.Texture(t.baseTexture, new PIXI.Rectangle(...p.r)), shade: new PIXI.Texture(t.baseTexture, new PIXI.Rectangle(...p.s)) };
    // where a piece is solid, for the pointer: a quarter of the size is plenty
    const c = document.createElement("canvas"); c.width = Math.ceil(img.naturalWidth / 4); c.height = Math.ceil(img.naturalHeight / 4); const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(img, 0, 0, c.width, c.height); const d = x.getImageData(0, 0, c.width, c.height).data;
    out.solid = (n, u, v) => { const r = out.pieces[n].r; return d[(Math.floor((r[1] + v * r[3]) / 4) * c.width + Math.floor((r[0] + u * r[2]) / 4)) * 4 + 3] > 90; };
    return ready = out;
  })().catch(err => { pack = null; throw err; });
}
export async function loadBase(id) {
  if (id?.startsWith("region:")) return regionBase(id.slice(7));      // a closer look at another map: built from it
  if (!bases.has(id)) bases.set(id, (async () => {
    const d = await fetch(`${DIR}${id}.json`).then(r => r.json()), [land, ground] = await Promise.all([image(DIR + d.land), image(DIR + d.ground)]);
    const cells = {}; for (const p of d.pieces) (cells[cellOf(p)] ??= []).push(p);
    return { ...d, cells, landImg: land, groundTex: texture(ground) };
  })().catch(err => { bases.delete(id); throw err; }));
  return bases.get(id);
}
/** Smooth value noise that repeats: broad in red, fine in green, streaks in blue. */
function noiseTexture() {
  const N = 256, px = new Uint8Array(N * N * 4); let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const layer = (cx, cy) => { const g = Float32Array.from({ length: cx * cy }, rnd), f = (t) => t * t * (3 - 2 * t); return (x, y) => { const u = x / N * cx, v = y / N * cy, i = Math.floor(u), j = Math.floor(v), a = f(u - i), b = f(v - j), q = (p, r) => g[(r % cy) * cx + p % cx]; return (q(i, j) * (1 - a) + q(i + 1, j) * a) * (1 - b) + (q(i, j + 1) * (1 - a) + q(i + 1, j + 1) * a) * b; }; };
  const A = [layer(4, 4), layer(9, 9), layer(19, 19)], B = [layer(32, 32), layer(64, 64)], C = [layer(8, 64), layer(20, 128)];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const o = (y * N + x) * 4; px[o] = 255 * (A[0](x, y) * .5 + A[1](x, y) * .3 + A[2](x, y) * .2); px[o + 1] = 255 * (B[0](x, y) * .6 + B[1](x, y) * .4); px[o + 2] = 255 * (C[0](x, y) * .6 + C[1](x, y) * .4); px[o + 3] = 255; }
  return PIXI.Texture.fromBuffer(px, N, N, { scaleMode: PIXI.SCALE_MODES.LINEAR, wrapMode: PIXI.WRAP_MODES.REPEAT, mipmap: PIXI.MIPMAP_MODES.ON });
}

/* ---------------------------------------------------------------- pieces as data */
export const cellOf = (p) => `${Math.floor(p[1] / 10 / CELL)}_${Math.floor(p[2] / 10 / CELL)}`;
/**
 * Who stands in front. Things are ordered by where they touch the ground, and a broad thing touches it
 * around its middle, not at its front corner: a tree beside a town's near wall is in front of it, a tree
 * past its middle is behind. The sixth number of a piece, if it has one, is the GM's own push forward or back.
 */
const FOOT = { town: 2, rot: 2, wood: 1.1, mountain: 1.3, hill: 1.5 };          // tenths of the width, in tenths of a unit
export const depthOf = (P, p) => P.names[p[0]] === "canyon" ? -1e6 + p[2] : p[2] - (FOOT[P.pieces[P.names[p[0]]]?.f] ?? 0) * p[3] / 10 + (p[5] ?? 0);
export const byDepth = (P) => (p, q) => depthOf(P, p) - depthOf(P, q) || p[1] - q[1];
export const pack1 = (list) => list.map(p => p.join(",")).join(";");
export const unpack1 = (s) => s ? s.split(";").map(q => q.split(",").map(Number)) : [];
/* ---------------------------------------------------------------- towns */
/** The pictures a place can wear, and the one each kind starts with. */
export const ART = ["village", "town", "spiretown", "gatetown", "sandtown", "walled", "city", "highcity", "desertcity", "khaledin", "harbor", "castle", "blackfort", "temple", "ruin", "tieredcity", "rivertown", "caravanserai", "stiltvillage", "cliffmonastery", "jungletemple", "pyramid", "steppecamp", "yurts", "whitetents", "redtents"];
export const ART_OF = { capital: "highcity", city: "city", town: "town", village: "village", castle: "castle", port: "harbor", temple: "temple", ruin: "ruin" };
const KIND_OF = { khaledin: "capital", city: "city", highcity: "city", walled: "city", desertcity: "city", town: "town", spiretown: "town", gatetown: "town", sandtown: "town", harbor: "port", village: "village", castle: "castle", blackfort: "castle", temple: "temple", ruin: "ruin", tieredcity: "city", rivertown: "town", caravanserai: "town", stiltvillage: "village", cliffmonastery: "temple", jungletemple: "temple", pyramid: "ruin", steppecamp: "camp", yurts: "camp", whitetents: "camp", redtents: "camp" };
const isTown = (P, p) => P.pieces[P.names[p[0]]]?.f === "town";
let kit = null;
/** What it takes to draw a town, once the art is there: { P, units }. */
export const townKit = (scene = canvas?.scene) => kit?.id === scene?.id ? kit : null;
export async function readyTowns(scene = canvas?.scene) { const f = paintedOf(scene); if (!f?.base) { kit = null; return null; } const [P, b] = await Promise.all([loadPack(), loadBase(f.base)]); return kit = { id: scene.id, P, units: b.units }; }
/** A place as the piece it is painted as. */
export function townPiece(p, k = kit) { const i = k?.P.names.indexOf(p.art) ?? -1; return i < 0 ? null : [i, Math.round(p.u * k.units[0] * 10), Math.round(p.v * k.units[1] * 10), Math.max(10, Math.round(k.P.pieces[p.art].w * (p.artSize ?? 100) / 10)), 0, ...(p.artPush ? [p.artPush] : [])]; }
/** The towns of this map, as whoever sits here may see them. */
export function townsOf(scene = canvas?.scene, a = atlasOf(scene)) { const k = townKit(scene), all = seesSecrets(); return k && layerOn(a, "places") ? (a.places ?? []).filter(p => p.art && (all || p.revealed)).map(p => townPiece(p, k)).filter(Boolean) : []; }
/**
 * Once for each map: the towns that were loose pieces, and the names that lay beside them, become places. A seal
 * with the same name that was put there by hand is the same town, and gives it its kind, its link and its ward.
 */
export async function adoptTowns(scene = canvas?.scene) {
  const f = paintedOf(scene); if (!f?.base || f.towns || !game.user.isGM || !(game.users.activeGM?.isSelf ?? game.users.activeGM?.id === game.user.id)) return;
  const [P, b] = await Promise.all([loadPack(), loadBase(f.base)]), [uw, uh] = b.units, raw = scene.getFlag(MODULE_ID, "atlas") ?? {}, old = raw.places ?? [], towns = (await piecesOf(scene)).filter(p => isTown(P, p)), same = (q) => q.name?.trim().toLowerCase() ?? "";
  const names = old.filter(q => q.type === "name"), near = []; towns.forEach((t, i) => names.forEach((n, j) => { const x = t[1] / 10, y = t[2] / 10, w = t[3] / 10, h = w * P.pieces[P.names[t[0]]].r[3] / P.pieces[P.names[t[0]]].r[2], half = uw / 100 * .8 * 1.75 * (n.nameSize ?? 100) / 100 * .38 * n.name.length, dx = Math.max(0, Math.abs(n.u * uw - x) - w / 2 - half), dy = n.v * uh > y ? n.v * uh - y : Math.max(0, y - h - n.v * uh), d = Math.hypot(dx, dy); if (d < 72) near.push({ i, j, d: d + Math.hypot(n.u * uw - x, n.v * uh - y) * .1 }); }));
  // the nearest first; a name that comes away empty may take a town whose own name has another one beside it
  const got = new Map(), used = new Set(); near.sort((x, y) => x.d - y.d); for (const q of near) if (!got.has(q.i) && !used.has(q.j)) { got.set(q.i, q.j); used.add(q.j); }
  const seat = (j, seen) => near.some(q => { if (q.j !== j || seen.has(q.i)) return false; seen.add(q.i); if (got.has(q.i) && !seat(got.get(q.i), seen)) return false; got.set(q.i, j); return true; });
  names.forEach((_n, j) => { if (!used.has(j)) seat(j, new Set()); });
  const gone = new Set(), out = towns.map((t, i) => {
    const art = P.names[t[0]], u = +(t[1] / 10 / uw).toFixed(5), v = +(t[2] / 10 / uh).toFixed(5), n = names[got.get(i)], seal = n && old.find(q => q.type !== "name" && !textual(q.type) && !q.art && same(q) === same(n) && !gone.has(q.id)); if (n) gone.add(n.id); if (seal) gone.add(seal.id);
    return { id: seal?.id ?? n?.id ?? `town${i}`, size: 1, link: null, ...(seal ?? {}), type: seal?.type ?? KIND_OF[art] ?? "town", name: n?.name ?? "", art, artSize: Math.round(t[3] / P.pieces[art].w * 10), ...(t[5] ? { artPush: t[5] } : {}), u, v, revealed: seal?.revealed ?? n?.revealed ?? true, zoom: n?.zoom ?? 0, nameSize: n?.nameSize ?? 60,
      ...(n ? { nameSpot: "free", nameX: +((n.u - u) * 100).toFixed(3), nameY: +((n.v - v) * 100 * uh / uw).toFixed(3), angle: n.angle ?? 0 } : { nameSpot: "below" }) };
  });
  await scene.update({ [`flags.${MODULE_ID}.atlas`]: { ...raw, places: [...old.filter(q => !gone.has(q.id)), ...out] }, [`flags.${MODULE_ID}.${FLAG}.towns`]: true, [`flags.${MODULE_ID}.${FLAG}.before`]: JSON.stringify(old), [`flags.${MODULE_ID}.${FLAG}.rev`]: (f.rev ?? 0) + 1 });
  console.log(`${MODULE_ID} | ${out.length} towns are places now`);
}
/** When a base map has been redrawn: towns still wearing the picture it gave them, and rivers still running where it drew them, follow. */
export async function dressTowns(scene = canvas?.scene) {
  const f = paintedOf(scene); if (!f?.base || f.dressed >= 2 || regionOf(scene) || !game.user.isGM || !(game.users.activeGM?.isSelf ?? game.users.activeGM?.id === game.user.id)) return;
  const { rewear, streams = {} } = await loadBase(f.base); if (!rewear) return; const raw = scene.getFlag(MODULE_ID, "atlas") ?? {};
  const flow = (s) => { const t = streams[s.id], q = t?.was; if (!q || s.pts?.length !== q[0] || s.pts[0] !== q[1] || s.pts[1] !== q[2]) return s; return t.pts ? { ...s, w: t.w, pts: t.pts } : null; };
  await scene.update({ [`flags.${MODULE_ID}.atlas`]: { ...raw, places: (raw.places ?? []).map(p => p.art && rewear[p.id]?.[0] === p.art ? { ...p, art: rewear[p.id][1] } : p), strokes: (raw.strokes ?? []).map(flow).filter(Boolean) }, [`flags.${MODULE_ID}.${FLAG}.dressed`]: 2, [`flags.${MODULE_ID}.${FLAG}.rev`]: (f.rev ?? 0) + 1 });
}
const textual = (t) => ["label", "sea", "mountain", "name", "note"].includes(t);

/** Every loose piece of a scene: [name, x of its middle, y of its foot, width, mirrored]. Its towns are places, see above. */
export async function piecesOf(scene = canvas.scene) {
  const f = paintedOf(scene), b = await loadBase(f.base), out = [], own = f.cells ?? {};
  for (const [k, list] of Object.entries(b.cells)) if (own[k] === undefined || own[k] === null) out.push(...list.map(p => [...p]));
  // a base map whose art has changed since: what the GM left alone in a corner they worked on changes with it
  for (const s of Object.values(own)) if (typeof s === "string") out.push(...unpack1(s).map(p => { const t = b.swap?.[p.join()]; return t ? [t[0], p[1], p[2], t[1], ...p.slice(4)] : t === 0 ? null : p; }).filter(Boolean));
  if (!f.towns) return out; const P = await loadPack(); return out.filter(p => !isTown(P, p));
}

/* ---------------------------------------------------------------- what the corruption does to them */
const readings = new WeakMap(); let readingId = 0;
async function reading(scene, a) {
  if (!layerOn(a, "corruption") || !hasCorruption(a)) return null;
  const land = await landMask(scene).catch(() => null), c = await grownMask(a.corruption, corruptionReach(a), land, wardsOf(a, scene), lordLayers(a)).catch(() => null); if (!c) return null;
  if (!readings.has(c)) { const d = c.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data, px = new Uint8Array(c.width * c.height); for (let i = 0; i < px.length; i++) px[i] = d[i * 4]; readings.set(c, { id: ++readingId, px, w: c.width, h: c.height }); }
  const { id, px, w, h } = readings.get(c), k = Math.min(1.4, corruptionPower(a)) / 255;
  return { id: `${id}:${k.toFixed(4)}`, at: (u, v) => u < 0 || v < 0 || u >= 1 || v >= 1 ? 0 : px[Math.floor(v * h) * w + Math.floor(u * w)] * k };
}
/** The corruption over a scene, its world map's included, as something that can be asked: at(u, v) → 0–1. */
async function blightOn(scene, a) {
  const w = layerOn(a, "corruption") ? worldOf(scene) : null, own = await reading(scene, a), far = w ? await reading(w.scene, w.atlas) : null, A = w?.area;
  if (!far) return own;
  return { id: `${own?.id ?? ""}/${far.id}/${A.u0},${A.v0},${A.u1},${A.v1}`, at: (u, v) => Math.max(own?.at(u, v) ?? 0, far.at(A.u0 + u * (A.u1 - A.u0), A.v0 + v * (A.v1 - A.v0))) };
}
const chance = (p, n = 0) => { let h = Math.imul(p[1] * 73856093 ^ p[2] * 19349663 ^ n * 83492791, 2654435761); return ((h ^ h >>> 15) >>> 0) / 4294967296; };
/**
 * What is really seen: a tree inside the corruption is a burnt trunk, a town is its own ruin. Each gives in at
 * its own moment, so a rim is half alive; and as the land heals they stand again one by one. Nothing is stored.
 */
function fated(P, list, units, blight) {
  if (!blight) return list;
  return list.map(p => {
    const m = P.pieces[P.names[p[0]]]; if (!m?.rot) return p;
    const lift = m.f === "town" ? p[3] / 10 * .22 : 2; if (blight.at(p[1] / 10 / units[0], (p[2] / 10 - lift) / units[1]) < (m.f === "town" ? .46 : .30 + chance(p) * .30)) return p;
    const q = [P.names.indexOf(m.rot[Math.floor(chance(p, 1) * m.rot.length)]), ...p.slice(1, 5), 0]; q[5] = Math.round(depthOf(P, p) - depthOf(P, q)); return q;
  });
}

/* ---------------------------------------------------------------- the coast */
/** Distances to the shore, both ways, from a mask of the land (one pixel per map unit). */
export function shoreField(mask, w, h, unit = 1) {     // unit: map units per mask pixel
  const edt = (inside) => {
    const INF = 1e9, d = new Float32Array(w * h), n = Math.max(w, h), f = new Float32Array(n), v = new Int32Array(n), z = new Float32Array(n + 1);
    for (let i = 0; i < d.length; i++) d[i] = (mask[i] > 0.5) === inside ? INF : 0;
    const line = (len, get, set) => {
      let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF; for (let q = 0; q < len; q++) f[q] = get(q);
      for (let q = 1; q < len; q++) { let s; do { const r = v[k]; s = (f[q] + q * q - f[r] - r * r) / (2 * q - 2 * r); } while (s <= z[k] && --k > -1); k++; v[k] = q; z[k] = s; z[k + 1] = INF; }
      k = 0; for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; const r = v[k]; set(q, (q - r) * (q - r) + f[r]); }
    };
    for (let x = 0; x < w; x++) line(h, q => d[q * w + x], (q, t) => { d[q * w + x] = t; });
    for (let y = 0; y < h; y++) line(w, q => d[y * w + q], (q, t) => { d[y * w + q] = t; });
    return d;
  };
  const a = edt(true), b = edt(false), s = new Float32Array(w * h), t = new Float32Array(w * h);
  for (let i = 0; i < s.length; i++) s[i] = Math.min(140, Math.sqrt(a[i])) - Math.min(140, Math.sqrt(b[i]));
  // one soft pass each way takes the stairs out of the line
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; t[i] = (s[y * w + Math.max(0, x - 1)] + 2 * s[i] + s[y * w + Math.min(w - 1, x + 1)]) / 4; }
  const px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, d = (t[Math.max(0, y - 1) * w + x] + 2 * t[i] + t[Math.min(h - 1, y + 1) * w + x]) / 4 * unit;
    px[i * 4] = Math.max(0, Math.min(255, 128 + d * 5)); px[i * 4 + 1] = Math.max(0, Math.min(255, 128 + d * 0.95)); px[i * 4 + 3] = 255;
  }
  return px;
}
export function maskFrom(img, w, h) {
  const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d", { willReadFrequently: true });
  x.drawImage(img, 0, 0, w, h); const d = x.getImageData(0, 0, w, h).data, m = new Float32Array(w * h); for (let i = 0; i < m.length; i++) m[i] = d[i * 4] / 255; return m;
}
export function maskURL(mask, w, h) {
  const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d"), d = x.createImageData(w, h);
  for (let i = 0; i < mask.length; i++) { d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = mask[i] > 0.5 ? 255 : 0; d.data[i * 4 + 3] = 255; } x.putImageData(d, 0, 0); return c.toDataURL("image/png");
}

/* ---------------------------------------------------------------- painting */
const VERT = `attribute vec2 aVertexPosition; attribute vec2 aUv; uniform mat3 translationMatrix, projectionMatrix; varying vec2 vUv;
void main() { vUv = aUv; gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0); }`;
const FRAG = `precision highp float; varying vec2 vUv;
uniform sampler2D uShore, uGround, uGrass, uSand, uNoise; uniform vec2 uUnits; uniform float uSands;
float N(vec2 p, float cells) { return texture2D(uNoise, p / cells).r; }
float F(vec2 p, float cells) { return texture2D(uNoise, p / cells).g; }
void main() {
  vec2 p = vUv * uUnits;                                                   // in map units
  vec4 s = texture2D(uShore, vUv);
  float d = (s.r * 255.0 - 128.0) / 5.0, far = (s.g * 255.0 - 128.0) / 0.95;
  if (abs(d) > 24.0) d = far;
  d += (F(p, 96.0) - 0.5) * 2.6 + (F(p.yx + 31.0, 40.0) - 0.5) * 1.0;       // a hand-drawn line
  float land = smoothstep(-0.22, 0.22, d);
  // ground: the land's own colour under brushwork that never repeats at the same size
  vec3 g = texture2D(uGround, vUv).rgb;
  vec3 b = texture2D(uGrass, p / 193.0).rgb - 0.5, b2 = texture2D(uGrass, p.yx / 317.0 + 0.37).rgb - 0.5;
  g += b * 0.62 + b2 * 0.34 + (N(p, 420.0) - 0.5) * 0.16;
  // deep sand, wherever the land has its colour: smooth, without the brushwork of the meadows
  if (uSands > 0.0) {
    vec3 s0 = texture2D(uGround, vUv).rgb; float pale = s0.b / max(s0.r, 0.01), deep = smoothstep(0.78, 0.87, s0.r) * smoothstep(0.50, 0.57, pale) * (1.0 - smoothstep(0.72, 0.80, pale));
    g = mix(g, vec3(0.90, 0.775, 0.56) + (N(p, 420.0) - 0.5) * 0.07 + (texture2D(uSand, p / 190.0).rgb - vec3(dot(texture2D(uSand, p / 190.0, 6.0).rgb, vec3(0.333)))) * 0.10, deep * 0.80);
  }
  float beach = clamp(1.0 - (d + (F(p, 150.0) - 0.5) * 5.0) / 5.0, 0.0, 1.0) * 0.85;
  beach *= 1.0 - smoothstep(0.62, 0.78, min(g.r, min(g.g, g.b)));              // no sand on snow
  g = mix(g, texture2D(uSand, p / 190.0).rgb, beach);
  // water: shallow to deep, long strokes, three lines following the shore
  float o = max(0.0, -d), t = pow(clamp(o / 50.0, 0.0, 1.0), 0.6);
  t = clamp(t + ((N(p, 210.0) - 0.5) * 0.45 + (N(p.yx, 90.0) - 0.5) * 0.2) * step(0.1, t), 0.0, 1.0);
  vec3 w = mix(vec3(0.36, 0.573, 0.627), vec3(0.172, 0.306, 0.408), t);
  // currents: strokes that bend, strong in some waters and gone in others; broad patches of deeper blue
  vec2 bend = vec2(0.0, (N(p, 760.0) - 0.5) * 70.0 + (N(p.yx, 310.0) - 0.5) * 22.0);
  w *= 1.0 + ((N(p.yx + 90.0, 1500.0) - 0.5) * 0.42 + (N(p, 640.0) - 0.5) * 0.20) * smoothstep(0.35, 1.0, t);
  float calm = smoothstep(0.38, 0.66, N(p + 210.0, 980.0));
  w += ((texture2D(uNoise, (p + bend) / vec2(330.0, 270.0)).b - 0.5) * 0.085 + (texture2D(uNoise, (p.xy + bend * 1.4) / vec2(170.0, 118.0) + 0.4).b - 0.5) * 0.04) * (0.25 + 0.75 * calm);
  float q = o + (F(p, 210.0) - 0.5) * 3.4; vec3 foam = vec3(0.81, 0.886, 0.886);
  w = mix(w, foam, exp(-pow((q - 1.7) / 0.75, 2.0)) * 0.75 * clamp(N(p, 150.0) * 1.7 - 0.1, 0.25, 1.0));
  w = mix(w, foam, exp(-pow((q - 6.3) / 0.5, 2.0)) * 0.42 * clamp(N(p + 40.0, 150.0) * 1.9 - 0.35, 0.1, 1.0));
  w = mix(w, foam, exp(-pow((q - 12.3) / 0.45, 2.0)) * 0.24 * clamp(N(p + 90.0, 150.0) * 1.9 - 0.35, 0.1, 1.0));
  // the land throws a little shade on the water at its lower right
  float dd = (texture2D(uShore, vUv - vec2(1.6, 1.8) / uUnits).r * 255.0 - 128.0) / 5.0; w *= 1.0 - 0.26 * smoothstep(-1.5, 1.5, dd);
  gl_FragColor = vec4(mix(w, g, land) * (1.03 - 0.05 * (vUv.x + vUv.y - 1.0) * 2.0), 1.0);
}`;
let live = null;     // { id, key, rt, shadeRT, ground, units, … } for the scene on screen
export const paintedNow = () => live;
export function dropPainted() { if (!live) return; const l = live; live = null; l.vec?.destroy({ children: true }); l.fine?.destroy({ children: true }); for (const t of [l.rt, l.shadeRT, l.shore, l.soilOwn]) if (t && !t.baseTexture?.destroyed) t.destroy(true); }

function strokePath(pts, W, H) {                      // corners rounded twice, like every line on these maps
  let P = []; for (let i = 0; i < pts.length; i += 2) P.push([pts[i] * W, pts[i + 1] * H]);
  for (let k = 0; k < 3; k++) { const Q = [P[0]]; for (let i = 0; i < P.length - 1; i++) { const [a, b] = [P[i], P[i + 1]]; Q.push([a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25], [a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75]); } Q.push(P.at(-1)); P = Q; }
  return P;
}
/** The cliffs of a scene: those the map came with, unless taken away, and those drawn on it. */
export function cliffsOf(scene, b, f = paintedOf(scene)) {
  const gone = new Set(f?.gone ?? []);
  return [...(b.cliffs ?? []).filter(c => !gone.has(c.id)), ...atlasOf(scene).strokes.filter(s => s.kind === "cliff")];
}
const CLIFF_VERT = `attribute vec2 aVertexPosition; attribute vec2 aUv; attribute vec2 aLight; uniform mat3 translationMatrix, projectionMatrix; varying vec2 vUv, vLight;
void main() { vUv = aUv; vLight = aLight; gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0); }`;
const CLIFF_FRAG = `precision mediump float; varying vec2 vUv, vLight; uniform sampler2D uWall; uniform float uShade;
void main() {
  if (uShade > 0.5) { float a = (1.0 - vUv.y) * (1.0 - vUv.y) * 0.5 * vLight.y; gl_FragColor = vec4(vec3(0.17, 0.20, 0.13) * a, a); return; }
  vec4 c = texture2D(uWall, vec2(vUv.x, clamp(vUv.y, 0.01, 0.99)));            // premultiplied, like every texture here
  float cool = clamp(1.0 - vLight.x, 0.0, 1.0); gl_FragColor = vec4(c.rgb * vLight.x * mix(vec3(1.0), vec3(0.93, 0.98, 1.08), cool), c.a);
}`;
const seedOf = (id) => { let s = 7; for (const ch of String(id)) s = (s * 31 + ch.charCodeAt(0)) % 2147483647; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
/**
 * A cliff follows its line. The ground drops on one side, the one that faces us most: there the wall shows
 * its full height; along the flanks it narrows, and where it runs out only a crack is left, as on the old map.
 */
function cliffMesh(P, s, uw, uh) {
  const rnd = seedOf(s.id), H = (s.h ?? 16), raw = strokePath(s.pts, uw, uh), pts = [raw[0]]; let len = 0;
  for (const p of raw) { const q = pts.at(-1), d = Math.hypot(p[0] - q[0], p[1] - q[1]), n = Math.floor(d / 2.2); for (let i = 1; i <= n; i++) pts.push([q[0] + (p[0] - q[0]) * i / n, q[1] + (p[1] - q[1]) * i / n]); }
  if (pts.length < 4) return null;
  // an edge broken by nature: slow bays, small notches
  const a = rnd() * 6, b = rnd() * 6, wob = (t) => Math.sin(t * .21 + a) * 1.1 + Math.sin(t * .53 + b) * .7, N = pts.length, at = [0]; for (let i = 1; i < N; i++) at.push(len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const nrm = pts.map((_, i) => { const p = pts[Math.max(0, i - 3)], q = pts[Math.min(N - 1, i + 3)], d = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [-(q[1] - p[1]) / d, (q[0] - p[0]) / d]; });
  const side = (nrm.reduce((t, n) => t + n[1], 0) >= 0 ? 1 : -1) * (s.flip ? -1 : 1), top = [], low = [], light = [], tall = [];
  for (let i = 0; i < N; i++) {
    const nx = nrm[i][0] * side, ny = nrm[i][1] * side, end = Math.min(1, Math.min(at[i], len - at[i]) / Math.min(26, len * .3)), t = end * end * (3 - 2 * end), face = Math.max(0, ny), w = wob(at[i]);
    const h = H * t * (.34 + .66 * Math.pow(face, .7)) * (ny < -.3 ? .35 : 1) * (.92 + .16 * Math.sin(at[i] * .13 + b));
    top.push([pts[i][0] + nx * w, pts[i][1] + ny * w]); low.push([top[i][0] + nx * h * .42, top[i][1] + h * (.30 + .70 * face)]); tall.push(h); light.push(1.04 - .20 * Math.max(0, nx) * (1 - face * .5) + .05 * Math.max(0, -nx));
  }
  const S = SCALE, build = (A, B, shade) => {
    const v = [], uv = [], li = [], ix = []; for (let i = 0; i < N; i++) { v.push(A[i][0] * S, A[i][1] * S, B[i][0] * S, B[i][1] * S); const u = at[i] / (H * 8); uv.push(u, 0, u, 1); const k = Math.min(1, tall[i] / (H * .5)); li.push(light[i], k, light[i], k); if (i) { const j = i * 2; ix.push(j - 2, j - 1, j, j - 1, j + 1, j); } }
    const g = new PIXI.Geometry().addAttribute("aVertexPosition", v, 2).addAttribute("aUv", uv, 2).addAttribute("aLight", li, 2).addIndex(ix); return new PIXI.Mesh(g, PIXI.Shader.from(CLIFF_VERT, CLIFF_FRAG, { uWall: P.cliff, uShade: shade ? 1 : 0 }));
  };
  const c = new PIXI.Container(), foot = low.map((p, i) => [p[0] - (p[0] - top[i][0]) * .15, p[1] - tall[i] * .14]), cast = foot.map((p, i) => [p[0] + tall[i] * .34, p[1] + tall[i] * .5 + .4]);
  c.addChild(build(foot, cast, true));
  // the crack along the whole edge, with short side cracks running into the high ground
  const g = new PIXI.Graphics(), run = (width, color, alpha, dx, dy) => { g.lineStyle({ width: width * S, color, alpha, cap: PIXI.LINE_CAP.ROUND, join: PIXI.LINE_JOIN.ROUND }); g.moveTo((top[0][0] + dx) * S, (top[0][1] + dy) * S); for (const p of top) g.lineTo((p[0] + dx) * S, (p[1] + dy) * S); };
  run(2.1, 0x2b241d, .16, 0, .2); run(1.4, 0x2b241d, .42, 0, .2); run(.7, 0x1d1815, .75, 0, .1);
  g.lineStyle({ width: .55 * S, color: 0x2b241d, alpha: .7, cap: PIXI.LINE_CAP.ROUND });
  for (let d = 6; d < len; d += 9 + rnd() * 17) { const i = at.findIndex(q => q >= d); if (i < 1) continue; let [x, y] = top[i], ang = Math.atan2(-nrm[i][1] * side, -nrm[i][0] * side) + (rnd() - .5) * 1.7; g.moveTo(x * S, y * S); for (let k = 0; k < 3; k++) { ang += (rnd() - .5) * 1.1; x += Math.cos(ang) * (1.2 + rnd() * 1.6); y += Math.sin(ang) * (1 + rnd() * 1.3); g.lineTo(x * S, y * S); } }
  c.addChild(g, build(top, low, false));
  // sunlit grass along the brink
  const e = new PIXI.Graphics(); e.lineStyle({ width: .8 * S, color: 0xe6dcae, alpha: .38, cap: PIXI.LINE_CAP.ROUND, join: PIXI.LINE_JOIN.ROUND }); let on = false; for (let i = 0; i < N; i++) { const p = top[i], q = [p[0] * S, (p[1] - .35) * S]; if (tall[i] > H * .3) { on ? e.lineTo(...q) : e.moveTo(...q); on = true; } else on = false; } c.addChild(e);
  return c;
}
function linesOf(strokes, W, H, dry) {
  const g = new PIXI.Graphics(), S = SCALE, style = (width, color, alpha) => g.lineStyle({ width, color, alpha, cap: PIXI.LINE_CAP.ROUND, join: PIXI.LINE_JOIN.ROUND });
  const run = (P, dx = 0, dy = 0) => { g.moveTo(P[0][0] + dx, P[0][1] + dy); for (const q of P) g.lineTo(q[0] + dx, q[1] + dy); };
  for (const s of strokes.filter(s => s.kind === "river")) {
    const P = strokePath(s.pts, W, H), w = [2.6, 4, 6][Math.max(0, Math.min(2, (s.w ?? 2) - 1))] * S * (s.k ?? 1);
    style(w * 1.9, 0x2a3a20, .10); run(P, 1, S * .5); style(w * 1.5, 0x2a3a20, .16); run(P, 1, S * .4); style(w * 1.35, 0x968c60, .5); run(P); style(w, 0x4a7a88, 1); run(P); style(w * .34, 0x86b4be, .45); run(P, -S * .3, -S * .3);
  }
  for (const s of strokes.filter(s => s.kind === "road")) {
    const P = strokePath(s.pts, W, H), w = [1.1, 1.6, 2.3][Math.max(0, Math.min(2, (s.w ?? 2) - 1))] * S * (s.k ?? 1); style(w * 2.3, 0xb0966c, .26); g.moveTo(...P[0]); for (const q of P) dry(...q) ? g.lineTo(...q) : g.moveTo(...q);
    style(w, 0xeee2c6, .85); let on = true, left = w * 3.2; g.moveTo(...P[0]);
    for (let i = 0; i < P.length - 1; i++) { let [x, y] = P[i]; const [x1, y1] = P[i + 1]; let seg = Math.hypot(x1 - x, y1 - y); while (seg > 1e-6) { const st = Math.min(seg, left), t = st / seg; x += (x1 - x) * t; y += (y1 - y) * t; seg -= st; left -= st; on && dry(x, y) ? g.lineTo(x, y) : g.moveTo(x, y); if (left <= 1e-6) { on = !on; left = w * (on ? 3.2 : 3.4); } } }
  }
  return g;
}
export function spriteOf(P, p, shade = false) {
  const m = P.pieces[P.names[p[0]]]; if (!m) return null;
  const k = p[3] / 10 * SCALE / m.r[2], s = new PIXI.Sprite(shade ? m.shade : m.tex), x = (p[1] / 10) * SCALE, y = (p[2] / 10) * SCALE;
  if (shade) { s.scale.set(k * 2); s.anchor.set((m.o[0] + m.r[2] / 2) / (m.s[2] * 2), m.o[1] / (m.s[3] * 2)); }     // light keeps coming from the left: shadows are never mirrored
  else { s.scale.set(p[4] ? -k : k, k); s.anchor.set(0.5, 1); }
  s.position.set(x, y); return s;
}
/** The shore again, but only around what changed: everything farther than the field reaches stays as it was. */
function patchShore(L, mask, box) {
  const reach = Math.ceil(142 * L.mk) + 2, x0 = Math.max(0, box[0] - reach), y0 = Math.max(0, box[1] - reach), x1 = Math.min(L.mw, box[2] + reach + 1), y1 = Math.min(L.mh, box[3] + reach + 1);
  const X0 = Math.max(0, x0 - reach), Y0 = Math.max(0, y0 - reach), X1 = Math.min(L.mw, x1 + reach), Y1 = Math.min(L.mh, y1 + reach), w = X1 - X0, h = Y1 - Y0;
  if (w * h > L.mw * L.mh * .6) { L.field = shoreField(mask, L.mw, L.mh, 1 / L.mk); return [0, 0, L.mw, L.mh]; }
  const part = new Float32Array(w * h); for (let y = 0; y < h; y++) part.set(mask.subarray((Y0 + y) * L.mw + X0, (Y0 + y) * L.mw + X1), y * w);
  const px = shoreField(part, w, h, 1 / L.mk); for (let y = y0; y < y1; y++) L.field.set(px.subarray(((y - Y0) * w + x0 - X0) * 4, ((y - Y0) * w + x1 - X0) * 4), (y * L.mw + x0) * 4);
  return [x0, y0, x1, y1];
}
/** The ground's colour as a canvas, half a pixel per map unit, whatever it was kept as. */
export function soilCanvas(img, units) { const c = document.createElement("canvas"); c.width = Math.round(units[0] / 2); c.height = Math.round(units[1] / 2); const x = c.getContext("2d", { willReadFrequently: true }); x.imageSmoothingQuality = "high"; x.drawImage(img, 0, 0, c.width, c.height); return c; }
const pixelsOf = (c) => c.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
function changedBox(a, b, w, h, k) {
  let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1; if (a.length !== b.length) return [0, 0, w * k, h * k];
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 26) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y; }
  return x1 < 0 ? null : [(x0 - 2) * k, (y0 - 2) * k, (x1 + 3) * k, (y1 + 3) * k];
}
const QUALITY = { full: 1, balanced: 0.75, light: 0.5 };
export function registerPaintedSetting(redraw) {
  game.settings.register(MODULE_ID, "paintedDetail", {
    name: "Painted maps: detail", hint: "How finely painted maps are drawn on this screen. Lower it if your computer struggles; others are not affected.",
    scope: "client", config: true, type: String, default: "balanced", choices: { full: "Full", balanced: "Balanced", light: "Light" }, onChange: redraw
  });
}
const quality = () => { try { return QUALITY[game.settings.get(MODULE_ID, "paintedDetail")] ?? 0.75; } catch { return 0.75; } };
const grow = (a, b) => a && b ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : a ?? b;
/** The ground a piece can touch, its shadow included, in map units. */
function reachOf(P, p) { const m = P.pieces[P.names[p[0]]], w = p[3] / 10, h = m ? w * m.r[3] / m.r[2] : w, x = p[1] / 10, y = p[2] / 10; return [x - w * .62, y - h * 1.04, x + w * .62 + h * .8, y + h * .45 + 2]; }
const touches = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
/** What the season's layer still has to repaint: "all", nothing (null) or a rectangle in map units. Asking clears it. */
export function takeDirty() { const d = live?.dirty ?? null; if (live) live.dirty = null; return d; }
/** Too small to be more than a speck from afar: it is drawn only on the close-up (closeup.js). */
const speck = (P, p) => { const f = P.pieces[P.names[p[0]]]?.f; return p[3] < (f === "tree" ? 62 : f === "wood" ? 170 : f === "town" || f === "rot" ? 190 : f === "mountain" ? 150 : 60); };
/** A container that draws only inside a rectangle of its target: the graphics card never touches the rest. */
export function onlyWithin(box, x, y, w, h) { const g = new PIXI.Graphics(); g.beginFill(0xffffff).drawRect(x, y, w, h).endFill(); box.addChild(g); box.mask = g; return box; }
/**
 * The scene's painted texture, brought up to date. `draft` (from the tools) stands in for what is saved:
 * { pieces, mask } while something is being moved or painted. Only the part that changed is drawn again.
 */
export async function paintedTexture(scene, draft = null) {
  const f = paintedOf(scene); if (!f?.base) return null;
  const [P, b] = await Promise.all([loadPack(), loadBase(f.base)]), r = canvas.app.renderer, [uw, uh] = b.units;
  const max = r.gl?.getParameter(r.gl.MAX_TEXTURE_SIZE) ?? 8192, W = Math.min(max, Math.round(uw * (b.tex ?? SCALE) * quality() / 4) * 4), H = Math.round(W * uh / uw), z = W / (uw * SCALE);
  if (live?.id !== scene.id || live.rt.baseTexture?.destroyed || live.rt.width !== W) { dropPainted(); live = { id: scene.id, rt: PIXI.RenderTexture.create({ width: W, height: H }), shadeRT: PIXI.RenderTexture.create({ width: Math.ceil(W / 2), height: Math.ceil(H / 2) }), units: b.units, mask: null, mw: Math.round(uw * (b.mask ?? 1)), mh: Math.round(uh * (b.mask ?? 1)), mk: b.mask ?? 1, landKey: null, soilKey: null, key: null, stamp: 0, dirty: "all" }; }
  kit = { id: scene.id, P, units: b.units }; live.sands = !!b.sands; const L = live, a = atlasOf(scene), towns = f.towns ? townsOf(scene, a) : [], strokes = a.strokes.filter(s => s.kind === "cliff" || layerOn(a, s.kind === "road" ? "roads" : "rivers"));
  const landKey = draft?.mask ? `d${draft.maskStamp ?? draft.stamp}` : `${(f.land ?? b.land).length}${(f.land ?? b.land).slice(-40)}`, vecKey = `${JSON.stringify(strokes)}|${(f.gone ?? []).join()}|${b.vid ?? ""}`, soilKey = draft?.soil ? `d${draft.soil.stamp}` : f.soil ? `${f.soil.length}${f.soil.slice(-40)}` : `base${b.vid ?? ""}`, up = await risen(scene), blight = await blightOn(scene, a), key = `${landKey}|${soilKey}|${draft ? `d${draft.stamp}` : f.rev ?? 0}|${blight?.id ?? ""}|${vecKey}|${towns.map(p => p.join()).join(";")}|${up.map(p => p.join()).join(";")}`;
  if (live !== L) return null;
  if (key === L.key) return L.rt;
  let box = null, all = !L.key;                       // in map units: what has to be drawn again
  if (landKey !== L.landKey) {
    const mask = draft?.mask ?? maskFrom(f.land ? await image(f.land) : b.landImg, L.mw, L.mh);
    if (live !== L) return null;
    let ch = null; if (L.shown) { let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1; for (let y = 0, i = 0; y < L.mh; y++) for (let x = 0; x < L.mw; x++, i++) if ((mask[i] > .5) !== (L.shown[i] > .5)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y; } if (x1 >= 0) ch = [x0, y0, x1, y1]; }
    if (!L.shown) { L.field = shoreField(mask, L.mw, L.mh, 1 / L.mk); L.shore = PIXI.Texture.fromBuffer(L.field, L.mw, L.mh, { scaleMode: PIXI.SCALE_MODES.LINEAR }); }
    else if (ch) { const q = patchShore(L, mask, ch); if (L.shore.baseTexture.resource.data !== L.field) L.shore.baseTexture.resource.data = L.field; L.shore.baseTexture.update(); box = grow(box, q.map((n, i) => n / L.mk + (i < 2 ? -3 : 3))); L.vecKey = null; }
    L.mask = mask; L.shown = Float32Array.from(mask); L.landKey = landKey;
  }
  if (soilKey !== L.soilKey) {                         // the colour of the ground
    if (draft?.soil) { if (L.soilFrom !== draft.soil.canvas) { L.soilOwn?.destroy(true); L.soilOwn = L.soil = PIXI.Texture.from(draft.soil.canvas, { scaleMode: PIXI.SCALE_MODES.LINEAR }); L.soilFrom = draft.soil.canvas; } else L.soil.baseTexture.update(); L.soilPx = null; box = grow(box, draft.soil.box); }
    else {
      const img = f.soil ? await image(f.soil) : b.groundTex.baseTexture.resource.source, c = soilCanvas(img, b.units), before = L.soilPx ?? (L.soilFrom ? pixelsOf(L.soilFrom) : null), px = pixelsOf(c); if (live !== L) return null;
      if (before && !all) box = grow(box, changedBox(before, px, c.width, c.height, uw / c.width));
      L.soilOwn?.destroy(true); L.soilOwn = L.soil = PIXI.Texture.from(c, { scaleMode: PIXI.SCALE_MODES.LINEAR }); L.soilFrom = c; L.soilPx = px;
    }
    L.soilKey = soilKey;
  }
  const list = [...(draft?.pieces ?? await piecesOf(scene)), ...towns, ...up]; if (live !== L) return null;
  list.sort(byDepth(P)); const seen = fated(P, list, b.units, blight).sort(byDepth(P));
  if (L.list && !all) { // compare what stands there now with what stood there before
    const was = new Map(); for (const s of L.sig) was.set(s, (was.get(s) ?? 0) + 1); const now = [];
    for (const p of seen) { const s = p.join(); now.push(s); const n = was.get(s) ?? 0; if (n) was.set(s, n - 1); else box = grow(box, reachOf(P, p)); }
    for (const [s, n] of was) if (n > 0) box = grow(box, reachOf(P, s.split(",").map(Number))); L.sig = now;
  } else L.sig = seen.map(p => p.join());
  if (vecKey !== L.vecKey) {
    if (L.vecKey !== null && L.vecText !== vecKey) all = true; L.vec?.destroy({ children: true });
    const v = L.vec = new PIXI.Container(), dry = (x, y) => (L.mask?.[Math.max(0, Math.min(L.mh - 1, Math.floor(y / SCALE * L.mk))) * L.mw + Math.max(0, Math.min(L.mw - 1, Math.floor(x / SCALE * L.mk)))] ?? 1) > 0.5;
    const fine = strokes.filter(s => (s.k ?? 1) < .6), n = new PIXI.Container(); v.addChild(linesOf(strokes.filter(s => !fine.includes(s)), uw * SCALE, uh * SCALE, dry)); if (fine.length) n.addChild(linesOf(fine, uw * SCALE, uh * SCALE, dry)); L.fine?.destroy({ children: true }); L.fine = n; for (const s of cliffsOf(scene, b, f)) { const m = cliffMesh(P, s, uw, uh); if (m) v.addChild(m); }
    v.scale.set(z); if (L.vecText !== undefined && L.vecText !== vecKey) all = true; L.vecKey = L.vecText = vecKey;
  }
  if (all) box = [0, 0, uw, uh];
  if (!box) { L.key = key; L.list = list; L.seen = seen; return L.rt; }
  box = [Math.max(0, Math.floor(box[0]) - 1), Math.max(0, Math.floor(box[1]) - 1), Math.min(uw, Math.ceil(box[2]) + 1), Math.min(uh, Math.ceil(box[3]) + 1)];
  if (box[2] > box[0] && box[3] > box[1]) {
    const k = W / uw, near = (all ? seen : seen.filter(p => touches(reachOf(P, p), box))).filter(p => !speck(P, p)), px = (q) => [Math.floor(box[0] * k * q), Math.floor(box[1] * k * q), Math.ceil((box[2] - box[0]) * k * q) + 1, Math.ceil((box[3] - box[1]) * k * q) + 1];
    const wipe = new PIXI.Container(), shades = new PIXI.Container(), clear = new PIXI.Graphics(), hb = px(.5); shades.scale.set(z / 2); for (const p of near) { const s = spriteOf(P, p, true); if (s) shades.addChild(s); }
    clear.blendMode = PIXI.BLEND_MODES.ERASE; clear.beginFill(0xffffff).drawRect(...hb).endFill(); wipe.addChild(clear, shades); if (!all) onlyWithin(wipe, ...hb);
    r.render(wipe, { renderTexture: L.shadeRT, clear: all }); wipe.destroy({ children: true });
    const top = new PIXI.Container(), geom = new PIXI.Geometry().addAttribute("aVertexPosition", [0, 0, W, 0, W, H, 0, H], 2).addAttribute("aUv", [0, 0, 1, 0, 1, 1, 0, 1], 2).addIndex([0, 1, 2, 0, 2, 3]),
      ground = new PIXI.Mesh(geom, PIXI.Shader.from(VERT, FRAG, { uShore: L.shore, uGround: L.soil, uGrass: P.grass, uSand: P.sand, uNoise: P.noise, uSands: b.sands ? 1 : 0, uUnits: [uw, uh] })), sh = new PIXI.Sprite(L.shadeRT), body = new PIXI.Container();
    sh.scale.set(2); sh.alpha = 0.42; body.scale.set(z); for (const p of near) { const s = spriteOf(P, p); if (s) body.addChild(s); }
    top.addChild(ground, L.vec, sh, body); if (!all) onlyWithin(top, ...px(1)); r.render(top, { renderTexture: L.rt, clear: all }); top.removeChild(L.vec); top.destroy({ children: true }); geom.destroy();
    L.dirty = all || L.dirty === "all" ? "all" : grow(L.dirty, box); L.stamp++;
  }
  L.key = key; L.list = list; L.seen = seen;
  const lit = seen.filter(p => /^(town|rot)$/.test(P.pieces[P.names[p[0]]]?.f)).map(p => p.join()).join(";"); if (lit !== L.towns || L.shoreTold !== L.shore) { L.towns = lit; L.shoreTold = L.shore; setTimeout(() => Hooks.callAll("tarlanSandbox.painted", scene), 0); }
  return L.rt;
}
/**
 * One part of the map, as finely as it is asked for: [x0, y0, x1, y1] in map units, `k` pixels to a unit. What is on
 * screen up close is painted anew from its pieces, which hold far more than the picture of the whole map can show.
 */
export function paintedPart([x0, y0, x1, y1], k, into = null) {
  const L = live; if (!L?.seen || !L.vec || !L.soil || !L.shore) return null; const r = canvas.app.renderer, P = kit?.P, [uw, uh] = L.units, W = Math.round((x1 - x0) * k), H = Math.round((y1 - y0) * k); if (!P || W < 2 || H < 2) return null;
  const rt = into && !into.baseTexture?.destroyed && into.width === W && into.height === H ? into : PIXI.RenderTexture.create({ width: W, height: H }), dim = PIXI.RenderTexture.create({ width: Math.ceil(W / 2), height: Math.ceil(H / 2) }), z = k / SCALE, near = L.seen.filter(p => touches(reachOf(P, p), [x0, y0, x1, y1]));
  const shades = new PIXI.Container(); shades.scale.set(z / 2); shades.position.set(-x0 * k / 2, -y0 * k / 2); for (const p of near) { const s = spriteOf(P, p, true); if (s) shades.addChild(s); } const under = new PIXI.Container(); under.addChild(shades); r.render(under, { renderTexture: dim, clear: true }); under.destroy({ children: true });
  const top = new PIXI.Container(), geom = new PIXI.Geometry().addAttribute("aVertexPosition", [0, 0, W, 0, W, H, 0, H], 2).addAttribute("aUv", [x0 / uw, y0 / uh, x1 / uw, y0 / uh, x1 / uw, y1 / uh, x0 / uw, y1 / uh], 2).addIndex([0, 1, 2, 0, 2, 3]),
    ground = new PIXI.Mesh(geom, PIXI.Shader.from(VERT, FRAG, { uShore: L.shore, uGround: L.soil, uGrass: P.grass, uSand: P.sand, uNoise: P.noise, uSands: L.sands ? 1 : 0, uUnits: [uw, uh] })), lines = new PIXI.Container(), sh = new PIXI.Sprite(dim), body = new PIXI.Container();
  lines.position.set(-x0 * k, -y0 * k); const old = L.vec.scale.x; L.vec.scale.set(z); L.fine.scale.set(z); lines.addChild(L.vec, L.fine); sh.scale.set(2); sh.alpha = 0.42; body.scale.set(z); body.position.set(-x0 * k, -y0 * k); for (const p of near) { const s = spriteOf(P, p); if (s) body.addChild(s); }
  top.addChild(ground, lines, sh, body); r.render(top, { renderTexture: rt, clear: true }); lines.removeChildren(); L.vec.scale.set(old); top.destroy({ children: true }); geom.destroy(); dim.destroy(true); return rt;
}
/** The painted map as a small canvas, for whatever needs to read its colours (what is sea, forest, rock). */
export function paintedPixels(width = 1200) {
  if (!live) return null;
  const r = canvas.app.renderer, w = width, h = Math.round(width * live.rt.height / live.rt.width), small = PIXI.RenderTexture.create({ width: w, height: h }), s = new PIXI.Sprite(live.rt); s.width = w; s.height = h;
  r.render(s, { renderTexture: small, clear: true }); const px = r.extract.pixels(small); s.destroy(); small.destroy(true);
  const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d"), d = x.createImageData(w, h); d.data.set(px.subarray ? px.subarray(0, w * h * 4) : px); x.putImageData(d, 0, 0); return c;
}

/* ---------------------------------------------------------------- a new scene from a painted map */
export async function newPaintedScene({ name, src, W, H, distance, flags, more = {} }) {
  const scene = await Scene.create({ name, background: { src }, width: W, height: H, padding: 0, tokenVision: false, environment: { darknessLevel: 0, darknessLock: true }, fog: { exploration: false }, grid: { type: 0, size: 100, distance, units: "km" }, ...more, flags: { "foundry-kronos": { darknessControl: false }, [MODULE_ID]: { ownNight: true, enabled: true, ...flags } } });
  // Scene Levels keep the picture on the level: make sure it arrived there
  try { const lv = scene.levels?.contents ?? []; if (scene.levels && !lv.length) await scene.createEmbeddedDocuments("Level", [{ name, background: { src } }]); else if (lv.length && !lv[0].background?.src) await lv[0].update({ background: { src } }); } catch (err) { console.warn(`${MODULE_ID} | painted scene`, err); }
  return scene;
}
export async function createPaintedScene(baseId = null) {
  if (!game.user.isGM) return;
  baseId ??= await foundry.applications.api.DialogV2.wait({
    window: { title: "Painted map" }, classes: ["tarlan-sandbox", "embermark", "ts-place-dialog"],
    content: "<p>This makes a <b>new scene</b> built from separate pieces: every mountain, forest and town can be moved. Your current map is not touched.</p><p>The continent has all of Tarlan. The region is smaller and sharper up close. A map that only you see stays hidden from your players until you open it.</p>",
    buttons: [{ action: "tarlan", label: "The whole continent", icon: "fa-solid fa-earth-europe", default: true }, { action: "icandores", label: "Icandores and Khaledin", icon: "fa-solid fa-mountain" }, { action: "south", label: "Aldrenne (only you)", icon: "fa-solid fa-eye-slash" }, { action: "giants", label: "Stolemia, the giants' island (only you)", icon: "fa-solid fa-monument" }], rejectClose: false
  }).catch(() => null);
  if (!["tarlan", "icandores", "south", "stolemia", "giants"].includes(baseId)) return;
  const b = await loadBase(baseId), src = `${DIR}${baseId}.webp`, px = b.px ?? 3, W = b.units[0] * px, H = b.units[1] * px, km = b.km ?? 0.6;   // Tarlan's own scale: 0.6 km per unit
  const n = game.scenes.filter?.(s => s.name?.startsWith(`${b.label} (painted)`)).length ?? 0;
  const scene = await newPaintedScene({ name: `${b.label} (painted)${n ? ` ${n + 1}` : ""}`, src, W, H, distance: +(km / px * 100).toFixed(2), flags: { painted: { base: baseId, rev: 1, cells: {}, land: null }, mapRole: "world", ...(b.secret ? { secret: true } : {}), ...(b.climate ? { mapProfile: { v: 1, protos: [], style: "painted", strength: 100, hand: null, stamp: b.id, climate: b.climate } } : {}),
    calibration: { a: km, b: 0, tx: b.origin[0] * km, ty: b.origin[1] * km, refWidth: b.units[0], presetId: null, ignore: [] },
    atlas: { places: b.places.map(p => ({ ...p, nameSize: Math.round((p.nameSize ?? 100) * .8) })), strokes: b.strokes, corruption: null, power: 1, reach: 0, spread: null, areas: [], lords: [], wards: [], hidden: {} } }, more: b.secret ? { navigation: false, ownership: { default: 0 } } : {} });
  await scene.view(); await adoptTowns(scene); return scene;
}

/** Where the land is, for whatever must stop at the shore. */
export async function paintedLand(scene) {
  const f = paintedOf(scene), b = await loadBase(f.base), [w, h] = b.units.map(n => Math.round(n * (b.mask ?? 1)));
  const land = live?.id === scene.id && live.mask ? live.mask : maskFrom(f.land ? await image(f.land) : b.landImg, w, h);
  return { land, w, h };
}
