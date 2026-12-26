/**
 * What a region is built from: the same land as on its world map, seen closer. Where the world map has one mountain, the
 * region has a small range; one wood becomes a forest; the coast gets its bays. It is worked out from the world map each
 * time, always the same way, so whatever changes there changes here. What the GM adds here is kept on the region, and
 * shows on the world map too, small (`painted.made`).
 */
import { MODULE_ID } from "./constants.js";
import { worldOf, toArea, regionOf } from "./atlas.js";
import { paintedOf, loadBase, loadPack, piecesOf, maskFrom, image, texture, cellOf, unpack1 } from "./painted.js";

const GROW = 1.3;                                  // how much larger things are drawn here; the rest of the space is filled with more of them
const kept = new Map(), clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const roll = (p) => { let s = (Math.imul(p[1] * 73856093 ^ p[2] * 19349663 ^ p[0] * 83492791, 2654435761) >>> 0) % 2147483646 + 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
const hash = (x, y) => { const h = Math.imul(x * 374761393 ^ y * 668265263, 1274126177); return ((h ^ h >>> 15) >>> 0) / 4294967296; };
const wave = (x, y) => { const i = Math.floor(x), j = Math.floor(y), f = (t) => t * t * (3 - 2 * t), a = f(x - i), b = f(y - j); return (hash(i, j) * (1 - a) + hash(i + 1, j) * a) * (1 - b) + (hash(i, j + 1) * (1 - a) + hash(i + 1, j + 1) * a) * b; };
const tail = (t) => t ? `${t.length}${t.slice(-30)}` : "";

export async function regionBase(sceneId) {
  const scene = game.scenes.get(sceneId), w = worldOf(scene), f = w ? paintedOf(w.scene) : null; if (!f?.base) throw new Error("The world map of this region is gone.");
  const A = w.area, towns = w.atlas.places.filter(p => p.art).map(p => [p.art, p.u, p.v, p.artSize, p.fine]), rivers = w.atlas.strokes.filter(s => s.kind === "river"), vid = JSON.stringify([w.scene.id, f.rev ?? 0, tail(f.land), tail(f.soil), f.gone ?? [], [A.u0, A.v0, A.u1, A.v1], towns, rivers.map(s => tail(s.pts.join()))]), old = kept.get(sceneId);
  if (old?.vid === vid) return old.base; const base = build(w, f, A, rivers, vid).catch(err => { kept.delete(sceneId); throw err; }); kept.set(sceneId, { vid, base }); return base;
}
async function build({ scene: world, atlas }, f, A, rivers, vid) {
  const [P, b] = await Promise.all([loadPack(), loadBase(f.base)]), [uw, uh] = b.units, k = 1 / (A.u1 - A.u0), mk = b.mask ?? 1, mw = Math.round(uw * mk), mh = Math.round(uh * mk);
  // the coast: the same line, its corners broken into bays and headlands
  const wm = maskFrom(f.land ? await image(f.land) : b.landImg, mw, mh), land = new Uint8Array(mw * mh), [cl, xl] = sheet(mw, mh), d = xl.createImageData(mw, mh), at = (x, y) => wm[clamp(y, 0, mh - 1) * mw + clamp(x, 0, mw - 1)];
  for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) {
    const ux = x / mk, uy = y / mk, n = (o) => (wave(ux / 46 + o, uy / 46) - .5) * 17 + (wave(ux / 17 + o, uy / 17 + 9) - .5) * 7 + (wave(ux / 7 + o, uy / 7 + 4) - .5) * 2.6, gx = (A.u0 * uw + (ux + n(3)) / k) * mk - .5, gy = (A.v0 * uh + (uy + n(71)) / k) * mk - .5, i = Math.floor(gx), j = Math.floor(gy), a = gx - i, c = gy - j;
    const v = (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - c) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * c, on = v > .5 ? 255 : 0, o = y * mw + x; land[o] = on ? 1 : 0; d.data[o * 4] = d.data[o * 4 + 1] = d.data[o * 4 + 2] = on; d.data[o * 4 + 3] = 255;
  }
  xl.putImageData(d, 0, 0); const dry = (x, y) => x >= 0 && y >= 0 && x < uw && y < uh && !!land[Math.floor(y * mk) * mw + Math.floor(x * mk)];
  const [cg, xg] = sheet(Math.round(uw / 2), Math.round(uh / 2)), soil = f.soil ? await image(f.soil) : b.groundTex.baseTexture.resource.source, sw = soil.naturalWidth || soil.width, sh = soil.naturalHeight || soil.height; xg.imageSmoothingQuality = "high"; xg.drawImage(soil, A.u0 * sw, A.v0 * sh, sw / k, sh / k, 0, 0, cg.width, cg.height);
  // towns keep a clear space around them, rivers their banks
  const here = (u, v) => { const q = toArea(A, u, v); return [q.u * uw, q.v * uh]; }, towns = atlas.places.filter(p => P.pieces[p.art]).map(p => [...here(p.u, p.v), P.pieces[p.art].w * (p.artSize ?? 100) / 100 * (p.fine ?? 1) * 1.35]), banks = []; for (const s of rivers) for (let i = 2; i < s.pts.length; i += 2) { const [x0, y0] = here(s.pts[i - 2], s.pts[i - 1]), [x1, y1] = here(s.pts[i], s.pts[i + 1]), n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 9); for (let j = 0; j <= n; j++) { const x = x0 + (x1 - x0) * j / n, y = y0 + (y1 - y0) * j / n; if (x > -20 && y > -20 && x < uw + 20 && y < uh + 20) banks.push([x, y]); } }
  const wet = new Set(banks.map(([x, y]) => `${Math.floor(x / 11)}|${Math.floor(y / 11)}`)), free = (x, y) => dry(x, y) && !wet.has(`${Math.floor(x / 11)}|${Math.floor(y / 11)}`) && !towns.some(([tx, ty, tw]) => Math.abs(x - tx) < tw * .62 && y > ty - tw * .62 && y < ty + tw * .5);
  const kin = {}; for (const n of P.names) { const s = n.replace(/\d+$/, ""); if (s !== n) (kin[s] ??= []).push(P.names.indexOf(n)); }
  const cells = {}, put = (n, x, y, w, flip) => { const p = [n, Math.round(x * 10), Math.round(y * 10), Math.max(60, Math.round(w * 10)), flip]; if (p[1] < 0 || p[2] < 0 || p[1] >= uw * 10 || p[2] >= uh * 10) return; (cells[cellOf(p)] ??= []).push(p); }, more = (k / GROW) ** 2;
  for (const p of await piecesOf(world)) {
    const n = P.names[p[0]], m = P.pieces[n]; if (!m) continue; const [X, Y] = here(p[1] / 10 / uw, p[2] / 10 / uh), W = p[3] / 10, wide = W * k; if (X < -wide || Y < -40 || X > uw + wide || Y > uh + wide) continue; const rnd = roll(p), all = kin[n.replace(/\d+$/, "")];
    if (!all || m.f === "hill" && k < 2.2) { put(p[0], X, Y, W * Math.min(k, all ? GROW : 2), p[4]); continue; }        // one of its kind stays one
    const shape = { mountain: [.44, .30, clamp(Math.round(more * .8), 1, 9)], wood: [.46, .40, clamp(Math.round(more * .95), 1, 12)], tree: [.9, .6, clamp(Math.round(more * .55), 1, 4)], hill: [.40, .22, clamp(Math.round(more * .3), 1, 3)] }[m.f] ?? [.4, .3, 1], [rx, ry, count] = shape, turn = rnd() * 6.3;
    for (let i = 0; i < count; i++) { const r = Math.sqrt(i / count), a = turn + i * 2.39996, x = X + Math.cos(a) * r * wide * rx, y = Y - (count > 1 ? wide * ry * .5 : 0) + Math.sin(a) * r * wide * ry * .6, big = i ? .74 + rnd() * .36 : 1.12, name = i ? all[Math.floor(rnd() * all.length)] : p[0], flip = rnd() < .5 ? 1 : 0; if (free(x, y)) put(name, x, y, W * GROW * big, i ? flip : p[4]); }
  }
  const gone = new Set(f.gone ?? []), cliffs = (b.cliffs ?? []).filter(c => !gone.has(c.id)).map(c => ({ ...c, h: Math.round((c.h ?? 16) * 1.5), pts: c.pts.map((n, i) => i % 2 ? (n - A.v0) * k : (n - A.u0) * k) }));
  return { id: `region:${vid.length}`, vid, units: b.units, origin: [0, 0], tex: b.tex, px: b.px, dunes: b.dunes, mask: mk, land: `region${vid}`, cells, cliffs, pieces: [], places: [], strokes: [], landImg: cl, groundTex: texture(cg) };
}
const sheet = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return [c, c.getContext("2d", { willReadFrequently: true })]; };

/** Which of these were put there by hand: not among those the region was built with. */
export function madeHere(list, given) { const had = new Map(); for (const p of given) { const s = p.join(); had.set(s, (had.get(s) ?? 0) + 1); } return list.filter(p => { const s = p.join(), n = had.get(s) ?? 0; if (n) had.set(s, n - 1); return !n; }); }
/** What was built in the regions of a world map, as it looks from up there. */
export async function risen(world) {
  if (regionOf(world)) return []; const f = paintedOf(world), regions = (world.getFlag(MODULE_ID, "atlas")?.areas ?? []).filter(a => a.region); if (!regions.length || !f?.base) return []; const { units: [uw, uh] } = await loadBase(f.base), out = [];
  for (const A of regions) { const made = paintedOf(game.scenes.get(A.sceneId))?.made ?? {}, k = 1 / (A.u1 - A.u0); for (const s of Object.values(made)) if (typeof s === "string") for (const p of unpack1(s)) out.push([p[0], Math.round(A.u0 * uw * 10 + p[1] / k), Math.round(A.v0 * uh * 10 + p[2] / k), Math.max(60, Math.round(p[3] / k * 1.25)), p[4] ?? 0]); } return out;
}
