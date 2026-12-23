/**
 * Painted maps: a map made of pieces instead of one picture. The land, the pieces, the rivers and roads
 * are data; this file paints them into one texture that takes the place of the scene's image, so
 * everything else (seasons, corruption, circles, the Chronicle) works on it as on any map.
 *
 * Scene flag `painted`: { base, rev, cells: { "x_y": "n,x,y,w,f;…" }, land }
 * `base` names the map the scene started from (its file holds the first state); a cell or a land that
 * was changed is kept in the flag and replaces the one from the file. Positions are tenths of a map unit.
 */
import { MODULE_ID } from "./constants.js";
import { atlasOf, layerOn } from "./atlas.js";

export const FLAG = "painted", CELL = 100, SCALE = 4.5;       // map units per cell; texture pixels per map unit
const DIR = `modules/${MODULE_ID}/assets/painted/`;
export const paintedOf = (scene = canvas?.scene) => scene?.getFlag?.(MODULE_ID, FLAG) ?? null;

/* ---------------------------------------------------------------- loading */
let pack = null; const bases = new Map();
const image = async (src) => { const i = new Image(); i.crossOrigin = "anonymous"; i.src = src; await i.decode(); return i; };
const texture = (img, wrap = false) => new PIXI.Texture(new PIXI.BaseTexture(img, { scaleMode: PIXI.SCALE_MODES.LINEAR, mipmap: wrap ? PIXI.MIPMAP_MODES.ON : PIXI.MIPMAP_MODES.ON, wrapMode: wrap ? PIXI.WRAP_MODES.REPEAT : PIXI.WRAP_MODES.CLAMP }));
export async function loadPack() {
  return pack ??= (async () => {
    const [meta, img, grass, sand] = await Promise.all([fetch(DIR + "pack.json").then(r => r.json()), image(DIR + "pack.webp"), image(DIR + "grass.jpg"), image(DIR + "sand.jpg")]);
    const t = texture(img), out = { names: meta.names, pieces: {}, size: meta.size, thumbs: DIR + "thumbs.webp", grass: texture(grass, true), sand: texture(sand, true), noise: noiseTexture() };
    for (const [n, p] of Object.entries(meta.pieces)) out.pieces[n] = { ...p, tex: new PIXI.Texture(t.baseTexture, new PIXI.Rectangle(...p.r)), shade: new PIXI.Texture(t.baseTexture, new PIXI.Rectangle(...p.s)) };
    return out;
  })().catch(err => { pack = null; throw err; });
}
export async function loadBase(id) {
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
export const pack1 = (list) => list.map(p => p.join(",")).join(";");
const unpack1 = (s) => s ? s.split(";").map(q => q.split(",").map(Number)) : [];
/** Every piece of a scene: [name, x of its middle, y of its foot, width, mirrored]. */
export async function piecesOf(scene = canvas.scene) {
  const f = paintedOf(scene), b = await loadBase(f.base), out = [], own = f.cells ?? {};
  for (const [k, list] of Object.entries(b.cells)) if (own[k] === undefined || own[k] === null) out.push(...list.map(p => [...p]));
  for (const s of Object.values(own)) if (typeof s === "string") out.push(...unpack1(s));
  return out;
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
uniform sampler2D uShore, uGround, uGrass, uSand, uNoise; uniform vec2 uUnits;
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
export function dropPainted() { if (!live) return; const l = live; live = null; for (const t of [l.rt, l.shadeRT, l.shore]) if (t && !t.baseTexture?.destroyed) t.destroy(true); }

function strokePath(pts, W, H) {                      // corners rounded twice, like every line on these maps
  let P = []; for (let i = 0; i < pts.length; i += 2) P.push([pts[i] * W, pts[i + 1] * H]);
  for (let k = 0; k < 3; k++) { const Q = [P[0]]; for (let i = 0; i < P.length - 1; i++) { const [a, b] = [P[i], P[i + 1]]; Q.push([a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25], [a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75]); } Q.push(P.at(-1)); P = Q; }
  return P;
}
function linesOf(strokes, W, H, dry) {
  const g = new PIXI.Graphics(), S = SCALE, style = (width, color, alpha) => g.lineStyle({ width, color, alpha, cap: PIXI.LINE_CAP.ROUND, join: PIXI.LINE_JOIN.ROUND });
  const run = (P, dx = 0, dy = 0) => { g.moveTo(P[0][0] + dx, P[0][1] + dy); for (const q of P) g.lineTo(q[0] + dx, q[1] + dy); };
  for (const s of strokes.filter(s => s.kind === "river")) {
    const P = strokePath(s.pts, W, H), w = [2.6, 4, 6][Math.max(0, Math.min(2, (s.w ?? 2) - 1))] * S;
    style(w * 1.9, 0x2a3a20, .10); run(P, 1, S * .5); style(w * 1.5, 0x2a3a20, .16); run(P, 1, S * .4); style(w * 1.35, 0x968c60, .5); run(P); style(w, 0x4a7a88, 1); run(P); style(w * .34, 0x86b4be, .45); run(P, -S * .3, -S * .3);
  }
  for (const s of strokes.filter(s => s.kind === "road")) {
    const P = strokePath(s.pts, W, H), w = [1.1, 1.6, 2.3][Math.max(0, Math.min(2, (s.w ?? 2) - 1))] * S; style(w * 2.3, 0xb0966c, .26); g.moveTo(...P[0]); for (const q of P) dry(...q) ? g.lineTo(...q) : g.moveTo(...q);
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
/**
 * The scene's painted texture, brought up to date. `draft` (from the tools) stands in for what is saved:
 * { pieces, mask } while something is being moved or painted.
 */
export async function paintedTexture(scene, draft = null) {
  const f = paintedOf(scene); if (!f?.base) return null;
  const [P, b] = await Promise.all([loadPack(), loadBase(f.base)]), r = canvas.app.renderer, [uw, uh] = b.units;
  const max = r.gl?.getParameter(r.gl.MAX_TEXTURE_SIZE) ?? 8192, W = Math.min(max, Math.round(uw * (b.tex ?? SCALE))), H = Math.round(W * uh / uw), z = W / (uw * SCALE);
  if (live?.id !== scene.id || live.rt.baseTexture?.destroyed) { dropPainted(); live = { id: scene.id, rt: PIXI.RenderTexture.create({ width: W, height: H }), shadeRT: PIXI.RenderTexture.create({ width: Math.ceil(W / 2), height: Math.ceil(H / 2) }), units: b.units, mask: null, mw: Math.round(uw * (b.mask ?? 1)), mh: Math.round(uh * (b.mask ?? 1)), mk: b.mask ?? 1, landKey: null, key: null, stamp: 0 }; }
  const L = live, a = atlasOf(scene), strokes = a.strokes.filter(s => layerOn(a, s.kind === "road" ? "roads" : "rivers"));
  const landKey = draft?.mask ? `d${draft.stamp}` : f.land ?? b.land, key = `${landKey.length}${landKey.slice(-40)}|${draft ? `d${draft.stamp}` : f.rev ?? 0}|${JSON.stringify(strokes)}`;
  if (key === L.key) return L.rt;
  if (landKey !== L.landKey) {
    const mask = draft?.mask ?? maskFrom(f.land ? await image(f.land) : b.landImg, L.mw, L.mh);
    if (live !== L) return null;
    L.mask = mask; L.shore?.destroy(true); L.shore = PIXI.Texture.fromBuffer(shoreField(mask, L.mw, L.mh, 1 / L.mk), L.mw, L.mh, { scaleMode: PIXI.SCALE_MODES.LINEAR }); L.landKey = landKey;
  }
  const list = draft?.pieces ?? await piecesOf(scene); if (live !== L) return null;
  const flat = P.names.indexOf("canyon"), low = (p) => p[0] === flat ? 1 : 0; list.sort((p, q) => low(q) - low(p) || p[2] - q[2] || p[1] - q[1]);
  const shades = new PIXI.Container(); shades.scale.set(z / 2); for (const p of list) { const s = spriteOf(P, p, true); if (s) shades.addChild(s); }
  r.render(shades, { renderTexture: L.shadeRT, clear: true }); shades.destroy({ children: true });
  const all = new PIXI.Container(), geom = new PIXI.Geometry().addAttribute("aVertexPosition", [0, 0, W, 0, W, H, 0, H], 2).addAttribute("aUv", [0, 0, 1, 0, 1, 1, 0, 1], 2).addIndex([0, 1, 2, 0, 2, 3]),
    ground = new PIXI.Mesh(geom, PIXI.Shader.from(VERT, FRAG, { uShore: L.shore, uGround: b.groundTex, uGrass: P.grass, uSand: P.sand, uNoise: P.noise, uUnits: [uw, uh] })), lines = linesOf(strokes, uw * SCALE, uh * SCALE, (x, y) => (L.mask?.[Math.max(0, Math.min(L.mh - 1, Math.floor(y / SCALE * L.mk))) * L.mw + Math.max(0, Math.min(L.mw - 1, Math.floor(x / SCALE * L.mk)))] ?? 1) > 0.5), sh = new PIXI.Sprite(L.shadeRT), body = new PIXI.Container();
  sh.scale.set(2); sh.tint = 0xffffff; sh.alpha = 0.42; lines.scale.set(z); body.scale.set(z); for (const p of list) { const s = spriteOf(P, p); if (s) body.addChild(s); }
  all.addChild(ground, lines, sh, body); r.render(all, { renderTexture: L.rt, clear: true }); all.destroy({ children: true }); geom.destroy();
  L.key = key; L.stamp++; L.list = list;
  return L.rt;
}
/** The painted map as a small canvas, for whatever needs to read its colours (what is sea, forest, rock). */
export function paintedPixels(width = 1200) {
  if (!live) return null;
  const r = canvas.app.renderer, w = width, h = Math.round(width * live.rt.height / live.rt.width), small = PIXI.RenderTexture.create({ width: w, height: h }), s = new PIXI.Sprite(live.rt); s.width = w; s.height = h;
  r.render(s, { renderTexture: small, clear: true }); const px = r.extract.pixels(small); s.destroy(); small.destroy(true);
  const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d"), d = x.createImageData(w, h); d.data.set(px.subarray ? px.subarray(0, w * h * 4) : px); x.putImageData(d, 0, 0); return c;
}

/* ---------------------------------------------------------------- a new scene from a painted map */
export async function createPaintedScene(baseId = null) {
  if (!game.user.isGM) return;
  baseId ??= await foundry.applications.api.DialogV2.wait({
    window: { title: "Painted map" }, classes: ["tarlan-sandbox", "embermark", "ts-place-dialog"],
    content: "<p>This makes a <b>new scene</b> built from separate pieces: every mountain, forest and town can be moved. Your current map is not touched.</p><p>The continent has all of Tarlan. The region is smaller and sharper up close.</p>",
    buttons: [{ action: "tarlan", label: "The whole continent", icon: "fa-solid fa-earth-europe", default: true }, { action: "icandores", label: "Icandores and Khaledin", icon: "fa-solid fa-mountain" }], rejectClose: false
  }).catch(() => null);
  if (!["tarlan", "icandores"].includes(baseId)) return;
  const b = await loadBase(baseId), src = `${DIR}${baseId}.webp`, px = b.px ?? 3, W = b.units[0] * px, H = b.units[1] * px, km = 0.6;   // Tarlan's own scale: 0.6 km per unit
  const n = game.scenes.filter?.(s => s.name?.startsWith(`${b.label} (painted)`)).length ?? 0;
  const scene = await Scene.create({
    name: `${b.label} (painted)${n ? ` ${n + 1}` : ""}`, background: { src }, width: W, height: H, padding: 0, tokenVision: false, fog: { exploration: false }, grid: { type: 0, size: 100, distance: +(km / px * 100).toFixed(2), units: "km" },
    flags: { [MODULE_ID]: { painted: { base: baseId, rev: 1, cells: {}, land: null }, mapRole: "world", enabled: true,
      calibration: { a: km, b: 0, tx: b.origin[0] * km, ty: b.origin[1] * km, refWidth: b.units[0], presetId: null, ignore: [] },
      atlas: { places: b.places, strokes: b.strokes, corruption: null, power: 1, reach: 0, spread: null, areas: [], lords: [], wards: [], hidden: {} } } }
  });
  // Scene Levels keep the picture on the level: make sure it arrived there
  try {
    const lv = scene.levels?.contents ?? [];
    if (scene.levels && !lv.length) await scene.createEmbeddedDocuments("Level", [{ name: b.label, background: { src } }]);
    else if (lv.length && !lv[0].background?.src) await lv[0].update({ background: { src } });
  } catch (err) { console.warn(`${MODULE_ID} | painted scene`, err); }
  await scene.view(); return scene;
}

/** Where the land is, for whatever must stop at the shore. */
export async function paintedLand(scene) {
  const f = paintedOf(scene), b = await loadBase(f.base), [w, h] = b.units.map(n => Math.round(n * (b.mask ?? 1)));
  const land = live?.id === scene.id && live.mask ? live.mask : maskFrom(f.land ? await image(f.land) : b.landImg, w, h);
  return { land, w, h };
}
