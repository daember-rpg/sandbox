/**
 * Whose land it is, as a grid over the world map. A cell belongs to one kingdom at most, so no kingdom can reach into
 * another. In each cell a kingdom may hold the land, the water, or both; the coast between them is cut from the map itself.
 * Kept in the realm as `cells`: runs of "-" nobody, "l" land, "w" water, "b" both, each with its length in base 36.
 */
import { MODULE_ID } from "./constants.js";
import { atlasOf } from "./atlas.js";
import { landMask, groundAt } from "./seasons.js";
import { paintedOf, piecesOf, loadPack, loadBase } from "./painted.js";

export const GW = 256; const LAND = 1, WATER = 2, KEY = "-lwb";
export const gridOf = (scene) => ({ w: GW, h: Math.max(8, Math.round(GW * scene.height / scene.width)) });
export function pack(cells) { let s = "", i = 0; while (i < cells.length) { let j = i; while (j < cells.length && cells[j] === cells[i]) j++; s += KEY[cells[i]] + (j - i).toString(36).toUpperCase(); i = j; } return s; }
const opened = new Map();
export function unpack(text, n) { const k = `${n}|${text}`; let c = opened.get(k); if (!c) { c = new Uint8Array(n); let i = 0; for (const [, t, l] of (text ?? "").matchAll(/([-lwb])([0-9A-Z]+)/g)) { const e = i + parseInt(l, 36); if (t !== "-") c.fill(KEY.indexOf(t), i, Math.min(n, e)); i = e; } if (opened.size > 60) opened.clear(); opened.set(k, c); } return c; }
export const cellAt = (g, u, v) => u < 0 || v < 0 || u >= 1 || v >= 1 ? -1 : Math.floor(v * g.h) * g.w + Math.floor(u * g.w);

/** The lie of the land: how much of each cell is land, and how hard it is to cross. */
let known = null;
export async function terrain(scene) {
  const g = gridOf(scene), a = atlasOf(scene), key = JSON.stringify([scene.id, paintedOf(scene)?.rev ?? 0, a.strokes?.length ?? 0, g.h]); if (known?.key === key) return known;
  const n = g.w * g.h, land = new Float32Array(n), hard = new Float32Array(n), m = await landMask(scene).catch(() => null);
  if (!m?.land) land.fill(1); else { const k = m.land.some?.(q => q > 1) ? 1 / 255 : 1, sx = m.w / g.w, sy = m.h / g.h; for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) { let s = 0, c = 0; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { s += m.land[Math.min(m.h - 1, Math.floor((y + (j + .5) / 4) * sy)) * m.w + Math.min(m.w - 1, Math.floor((x + (i + .5) / 4) * sx))]; c++; } land[y * g.w + x] = s / c * k; } }
  const heavy = (u, v, r, w) => { const R = Math.max(.7, r * g.w), cx = u * g.w, cy = v * g.h; for (let y = Math.max(0, Math.floor(cy - R)); y <= Math.min(g.h - 1, cy + R); y++) for (let x = Math.max(0, Math.floor(cx - R)); x <= Math.min(g.w - 1, cx + R); x++) if (Math.hypot(x + .5 - cx, y + .5 - cy) <= R) hard[y * g.w + x] = Math.max(hard[y * g.w + x], w); };
  const f = paintedOf(scene); if (f?.base) { const P = await loadPack(), { units: U } = await loadBase(f.base); for (const p of await piecesOf(scene)) if (P.pieces[P.names[p[0]]]?.f === "mountain") heavy(p[1] / 10 / U[0], (p[2] - p[3] * .22) / 10 / U[1], p[3] / 10 / U[0] * .4, 9); }
  else if (canvas.scene?.id === scene.id) for (let y = 0; y < g.h; y += 2) for (let x = 0; x < g.w; x += 2) { const q = groundAt((x + 1) / g.w, (y + 1) / g.h, 1.2 / g.w); if (!q) break; for (const i of [0, 1]) for (const j of [0, 1]) { const o = (y + j) * g.w + x + i; if (y + j < g.h && x + i < g.w) hard[o] = q.rock * 9; } }
  for (const { kind, pts: p } of a.strokes ?? []) if (kind === "river") for (let i = 2; i < (p?.length ?? 0); i += 2) { const k = Math.ceil(Math.hypot((p[i] - p[i - 2]) * g.w, (p[i + 1] - p[i - 1]) * g.h) * 2) + 1; for (let j = 0; j <= k; j++) heavy(p[i - 2] + (p[i] - p[i - 2]) * j / k, p[i - 1] + (p[i + 1] - p[i - 1]) * j / k, .7 / g.w, 5); }
  return known = { key, ...g, land, hard };
}
/** A kingdom drawn corner by corner, in an older version. */
export function fromPath(T, path, taken) {
  const c = document.createElement("canvas"); c.width = T.w; c.height = T.h; const x = c.getContext("2d"); x.beginPath(); path.forEach(([u, v], i) => x[i ? "lineTo" : "moveTo"](u * T.w, v * T.h)); x.fill(); const d = x.getImageData(0, 0, T.w, T.h).data, out = new Uint8Array(T.w * T.h);
  for (let i = 0; i < out.length; i++) if (d[i * 4 + 3] > 110 && T.land[i] > .05 && !taken?.[i]) out[i] = LAND; return out;
}
/** What the others hold: 1 land, 2 water, 3 both. */
export function takenBy(T, realms, but = null) { const t = new Uint8Array(T.w * T.h); for (const r of realms) if (r.id !== but && r.cells) { const c = unpack(r.cells, t.length); for (let i = 0; i < t.length; i++) t[i] |= c[i]; } return t; }

/** The nearest first: a small heap of [cost, cell, owner]. */
function heap() { const a = []; return { get size() { return a.length; }, push(q) { let i = a.push(q) - 1; while (i) { const p = i - 1 >> 1; if (a[p][0] <= q[0]) break; a[i] = a[p]; i = p; } a[i] = q; }, pop() { const top = a[0], q = a.pop(); if (a.length) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= a.length) break; if (c + 1 < a.length && a[c + 1][0] < a[c][0]) c++; if (a[c][0] >= q[0]) break; a[i] = a[c]; i = c; } a[i] = q; } return top; } }; }
/**
 * Land spreads from its seeds as people would: easily over plains, hardly over mountains and rivers, never over the sea or
 * into a land that has a lord. seeds: [[cell, owner]…]; answers who holds each cell (0 nobody, or the owner's number).
 */
export function spread(T, seeds, taken, reach) {
  const n = T.w * T.h, own = new Uint8Array(n), cost = new Float32Array(n).fill(Infinity), H = heap(); for (const [i, o] of seeds) { cost[i] = 0; H.push([0, i, o]); }
  while (H.size) { const [c, i, o] = H.pop(); if (own[i]) continue; own[i] = o; const x = i % T.w, y = (i - x) / T.w; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy, j = Y * T.w + X; if (!dx && !dy || X < 0 || Y < 0 || X >= T.w || Y >= T.h || own[j] || T.land[j] < .3 || taken[j] & LAND) continue; const k = c + Math.hypot(dx, dy) * (1 + T.hard[j]); if (k < cost[j] && k <= reach) { cost[j] = k; H.push([k, j, o]); } } }
  // the thin edge of the coast, and the small islands before it, belong to whoever is nearest
  for (let r = 0; r < 2; r++) { const add = []; for (let i = 0; i < n; i++) if (!own[i] && T.land[i] > .05 && !(taken[i] & LAND) && T.land[i] < .3) { const x = i % T.w; for (const j of [i - 1, i + 1, i - T.w, i + T.w]) if (j >= 0 && j < n && own[j] && Math.abs(j % T.w - x) < 2) { add.push([i, own[j]]); break; } } for (const [i, o] of add) own[i] = o; }
  const seen = new Uint8Array(n); for (let s = 0; s < n; s++) { if (seen[s] || own[s] || T.land[s] <= .05 || taken[s] & LAND) continue; const isle = [s]; seen[s] = 1; let shore = true; for (let q = 0; q < isle.length; q++) { const i = isle[q], x = i % T.w; for (const j of [i - 1, i + 1, i - T.w, i + T.w, i - T.w - 1, i - T.w + 1, i + T.w - 1, i + T.w + 1]) if (j >= 0 && j < n && Math.abs(j % T.w - x) < 2) { if (own[j] || taken[j] & LAND) shore = false; else if (!seen[j] && T.land[j] > .05) { seen[j] = 1; isle.push(j); } } } if (!shore || isle.length > 260) continue;
    let best = 0, near = 6.5; for (const i of isle) { const x = i % T.w, y = (i - x) / T.w; for (let Y = Math.max(0, y - 6); Y <= Math.min(T.h - 1, y + 6); Y++) for (let X = Math.max(0, x - 6); X <= Math.min(T.w - 1, x + 6); X++) { const o = own[Y * T.w + X], d = Math.hypot(X - x, Y - y); if (o && d < near) { near = d; best = o; } } } if (best) for (const i of isle) own[i] = best; }
  return own;
}
/** The land a kingdom gets by itself around one spot. */
export function grown(T, u, v, reach, taken) { let i = cellAt(T, u, v), out = new Uint8Array(T.w * T.h); if (i < 0) return out; if (T.land[i] < .3 || taken[i] & LAND) { let b = null, m = 5; const x = i % T.w, y = (i - x) / T.w; for (let Y = Math.max(0, y - 4); Y <= Math.min(T.h - 1, y + 4); Y++) for (let X = Math.max(0, x - 4); X <= Math.min(T.w - 1, x + 4); X++) { const j = Y * T.w + X, d = Math.hypot(X - x, Y - y); if (T.land[j] >= .3 && !(taken[j] & LAND) && d < m) { m = d; b = j; } } if (b === null) return out; i = b; } const own = spread(T, [[i, 1]], taken, reach); for (let j = 0; j < own.length; j++) if (own[j]) out[j] = LAND; return out; }
/** A square dab, for pointed corners. what: 1 land or 2 water; take: also what others hold. Answers whether anything changed. */
export function dab(T, cells, taken, u, v, r, what, erase = false, take = false) {
  let hit = false; const cx = u * T.w, cy = v * T.h, R = Math.max(.6, r); for (let y = Math.max(0, Math.floor(cy - R)); y <= Math.min(T.h - 1, cy + R); y++) for (let x = Math.max(0, Math.floor(cx - R)); x <= Math.min(T.w - 1, cx + R); x++) { if (Math.abs(x + .5 - cx) > R || Math.abs(y + .5 - cy) > R) continue; const i = y * T.w + x; if (erase) { if (cells[i]) { cells[i] = 0; hit = true; } continue; } if (what === LAND ? T.land[i] <= .05 : T.land[i] >= .95) continue; if (!take && taken[i] & what || cells[i] & what) continue; cells[i] |= what; hit = true; } return hit;
}
export const area = (T, cells) => { let n = 0; for (let i = 0; i < cells.length; i++) if (cells[i]) n++; return n; };
/** The heart of it: the cell deepest inside, for a banner without a capital. */
export function heart(w, h, cells) { let sx = 0, sy = 0, n = 0; for (let i = 0; i < cells.length; i++) if (cells[i]) { sx += i % w; sy += Math.floor(i / w); n++; } if (!n) return null; sx /= n; sy /= n; let b = null, m = 1e9; for (let i = 0; i < cells.length; i++) if (cells[i]) { const x = i % w, y = Math.floor(i / w), d = Math.hypot(x - sx, y - sy); if (d < m) { m = d; b = [(x + .5) / w, (y + .5) / h]; } } return b; }

/* ---------------------------------------------------------------- the borders, fine */
/** On one side of the coast, each cell of the other side follows its nearest neighbour: so no gap is left along the shore. */
function owners(T, list, what) {
  const n = T.w * T.h, own = new Int16Array(n), here = (i) => what === LAND ? T.land[i] > .05 : T.land[i] < .95; own.fill(-1); for (let i = 0; i < n; i++) if (here(i)) own[i] = 0; list.forEach((c, k) => { for (let i = 0; i < n; i++) if (c[i] & what && here(i)) own[i] = k + 1; });
  // a few cells that nobody took, in the middle of one kingdom, are its own
  const seen = new Uint8Array(n); for (let s = 0; s < n; s++) { if (own[s] || seen[s]) continue; const pit = [s]; seen[s] = 1; let k = -1; for (let q = 0; q < pit.length; q++) { const i = pit[q], x = i % T.w; for (const j of [i - 1, i + 1, i - T.w, i + T.w]) if (j < 0 || j >= n || Math.abs(j % T.w - x) > 1) k = 0; else if (!own[j]) { if (!seen[j]) { seen[j] = 1; pit.push(j); } } else if (own[j] > 0) k = k < 0 || k === own[j] ? own[j] : 0; } if (k > 0 && pit.length <= 14) for (const i of pit) own[i] = k; }
  for (let r = 0; r < 4; r++) { const old = own.slice(); for (let i = 0; i < n; i++) if (old[i] < 0) { const x = i % T.w; for (const j of [i - 1, i + 1, i - T.w, i + T.w]) if (j >= 0 && j < n && old[j] >= 0 && Math.abs(j % T.w - x) < 2) { own[i] = old[j]; break; } } } return own;
}
/** Fewer points, straight lines between them: what strays less than `tol` cells from a line is on it. */
function straighten(way, tol, pin = null) {
  const P = pin ? way.map(p => pin.get(p.join()) ?? p) : way, keep = new Uint8Array(P.length), fixed = pin ? way.map((p, i) => pin.has(p.join()) ? i : -1).filter(i => i >= 0) : [], stops = [...new Set([0, ...fixed, P.length - 1])], todo = stops.slice(1).map((b, i) => [stops[i], b]), held = new Set(fixed), loose = tol; for (const i of stops) keep[i] = 1;
  while (todo.length) { const [a, b] = todo.pop(), tol = held.has(a) && held.has(b) ? 3 : loose, [ax, ay] = P[a], dx = P[b][0] - ax, dy = P[b][1] - ay, L = Math.hypot(dx, dy); let m = tol, k = -1; for (let i = a + 1; i < b; i++) { const x = P[i][0] - ax, y = P[i][1] - ay, d = L ? Math.abs(x * dy - y * dx) / L : Math.hypot(x, y); if (d > m) { m = d; k = i; } } if (k > 0) { keep[k] = 1; todo.push([a, k], [k, b]); } }
  return P.filter((_p, i) => keep[i]);
}
/**
 * The borders as straight lines with sharp corners. Every stretch between two owners is drawn once and used by both, so
 * neighbours still fit without a gap. Answers [{ a, b: the owners on its sides, pts }].
 */
function stretches(own, w, h, pins = null, tol = 1.7) {
  const W = w + 1, at = (x, y) => x < 0 || y < 0 || x >= w || y >= h ? -2 : own[y * w + x], ways = new Map(), add = (p, q, a, b) => { const e = { p, q, a, b, used: false }; for (const k of [p, q]) { if (!ways.has(k)) ways.set(k, []); ways.get(k).push(e); } };
  for (let y = 0; y <= h; y++) for (let x = 0; x <= w; x++) { if (y < h && at(x - 1, y) !== at(x, y)) add(y * W + x, (y + 1) * W + x, at(x - 1, y), at(x, y)); if (x < w && at(x, y - 1) !== at(x, y)) add(y * W + x, y * W + x + 1, at(x, y - 1), at(x, y)); }
  const out = [], xy = (k) => [k % W, Math.floor(k / W)], walk = (k, e) => { const P = [xy(k)], from = k; while (e) { e.used = true; k = e.p === k ? e.q : e.p; P.push(xy(k)); const n = ways.get(k); if (n.length !== 2 || k === from) break; e = n.find(q => !q.used); } return P; };
  // whose points were set by hand gets no new ones for every small bend
  const pin = pins?.length ? pinned(ways, pins, xy) : null, set = new Set((pins ?? []).map(q => q[0])), tolOf = (a, b) => set.has(a) || set.has(b) ? 3.5 : tol;
  for (const [k, n] of ways) if (n.length !== 2) for (const e of n) if (!e.used) { const { a, b } = e, P = walk(k, e); out.push({ a, b, pts: P.length > 3 && P[0].join() === P.at(-1).join() ? ring(P, tolOf(a, b), pin) : straighten(P, tolOf(a, b), pin) }); }
  for (const [k, n] of ways) for (const e of n) if (!e.used) { const { a, b } = e; out.push({ a, b, pts: ring(walk(k, e), tolOf(a, b), pin) }); }
  return out;
}
/**
 * Points the GM set by hand. The grid is coarse, so each takes the nearest corner of its owner's border on land and the
 * line then runs through the point itself. pins: [[owner, x, y]…]; answers corner → point.
 */
function pinned(ways, pins, xy) {
  const near = new Map(), out = new Map(), done = new Set(); for (const [k, n] of ways) { const [x, y] = xy(k), c = `${x >> 2},${y >> 2}`; if (!near.has(c)) near.set(c, []); near.get(c).push([x, y, n]); }
  for (const [k, x, y] of pins) {
    const id = `${x.toFixed(2)},${y.toFixed(2)}`; if (done.has(id)) continue; let b = null, m = 3.6; const cx = Math.floor(x) >> 2, cy = Math.floor(y) >> 2;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) for (const [X, Y, n] of near.get(`${cx + i},${cy + j}`) ?? []) { if (!n.some(e => (e.a === k || e.b === k) && e.a >= 0 && e.b >= 0)) continue; const d = Math.hypot(X - x, Y - y) - (n.length !== 2 ? .8 : 0), t = `${X},${Y}`; if (d < m && !out.has(t)) { m = d; b = t; } }
    if (b) { out.set(b, [x, y]); done.add(id); }
  }
  return out;
}
/** What a kingdom's own points are, ready for the borders. */
const pinsOf = (T, list, pins, what) => (pins ?? []).flatMap((q, i) => i < list.length ? (q?.[what === LAND ? "l" : "w"] ?? []).map(([u, v]) => [i + 1, u * T.w, v * T.h]) : []);
/** All borders of land or of water, to be pulled about. */
export function network(T, list, what, pins) { const own = owners(T, list, what); return { own, what, arcs: stretches(own, T.w, T.h, pinsOf(T, list, pins, what)) }; }
/** The cells inside one owner's lines. */
export function inside(T, arcs, k) {
  const out = new Uint8Array(T.w * T.h), E = []; for (const P of outline(arcs, k)) for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; if (a[1] !== b[1]) E.push(a[1] < b[1] ? [a, b] : [b, a]); }
  for (let y = 0; y < T.h; y++) { const Y = y + .5, X = []; for (const [a, b] of E) if (a[1] <= Y && b[1] > Y) X.push(a[0] + (b[0] - a[0]) * (Y - a[1]) / (b[1] - a[1])); X.sort((p, q) => p - q); for (let i = 0; i + 1 < X.length; i += 2) for (let x = Math.max(0, Math.ceil(X[i] - .5)); x + .5 < X[i + 1] && x < T.w; x++) out[y * T.w + x] = 1; }
  return out;
}
/**
 * The borders `base` become `next`. Answers owner → its new cells for everyone on `sides`, first come first served, and the
 * number of a kingdom that would not give way. `cells(o)`: what an owner holds now.
 */
export function redraw(T, { own, what: bit }, base, next, sides, cells, take = false) {
  const n = T.w * T.h, was = sides.map(o => inside(T, base, o)), will = sides.map(o => inside(T, next, o)), land = new Map(), of = (o) => { if (!land.has(o)) land.set(o, cells(o).slice()); return land.get(o); }, here = (i) => bit === LAND ? T.land[i] > .05 : T.land[i] < .95; let wall = 0;
  // the cells the line went over, and those right beside them: none is left behind on the wrong side
  const swept = new Uint8Array(n); for (let i = 0; i < n; i++) if (sides.some((_o, q) => was[q][i] !== will[q][i])) for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) { const X = i % T.w + x, j = i + y * T.w + x; if (X >= 0 && X < T.w && j >= 0 && j < n) swept[j] = 1; }
  for (let i = 0; i < n; i++) {
    if (!here(i) || !swept[i]) continue; const lord = Math.max(0, own[i]), q = will.findIndex(m => m[i]), o = q < 0 ? 0 : sides[q]; if (o === lord) { if (lord) of(lord)[i] |= bit; continue; }
    if (lord && !sides.includes(lord) && !take) { if (o) wall = lord; continue; } if (lord) of(lord)[i] &= ~bit; if (o) of(o)[i] |= bit;
  }
  return { land, wall };
}
/** The same borders of one kingdom with fewer corners; `free`: only where no other kingdom begins. */
export const fewer = (arcs, k, tol, free = false) => arcs.map(s => { if (s.a !== k && s.b !== k || s.a < 0 || s.b < 0 || free && s.a > 0 && s.b > 0) return s; const round = Math.hypot(s.pts[0][0] - s.pts.at(-1)[0], s.pts[0][1] - s.pts.at(-1)[1]) < .05, pts = round ? ring(s.pts, tol) : straighten(s.pts, tol); return pts.length < s.pts.length ? { ...s, pts } : s; });
/** The points of a kingdom's borders on dry land (or on open water), as they are kept: [[u, v]…]. */
export function pointsOf(T, arcs, k) { const m = new Map(); for (const s of arcs) if ((s.a === k || s.b === k) && s.a >= 0 && s.b >= 0) for (const p of s.pts) m.set(p.map(x => x.toFixed(2)).join(), [+(p[0] / T.w).toFixed(6), +(p[1] / T.h).toFixed(6)]); return [...m.values()]; }
/** What lies inside a line drawn by hand, as far as nobody else holds it: its land, and its water too if wanted. */
export function drawn(T, path, taken, { sea = false, take = false } = {}) {
  const P = path.map(([u, v]) => [u * T.w, v * T.h]), m = inside(T, [{ a: 1, b: 0, pts: [...P, P[0]] }], 1), out = new Uint8Array(T.w * T.h); let dry = false;
  for (let i = 0; i < m.length; i++) if (m[i] && T.land[i] > .05 && (take || !(taken[i] & LAND))) { out[i] |= LAND; dry = true; }
  if (sea || !dry) for (let i = 0; i < m.length; i++) if (m[i] && T.land[i] < .95 && (take || !(taken[i] & WATER))) out[i] |= WATER; return out;
}
/** Points near land that has changed hands in another way are let go. */
export function keepPins(T, pins, was, now) {
  if (!pins) return null; const out = {}; for (const s of ["l", "w"]) out[s] = (pins[s] ?? []).filter(([u, v]) => { const X = Math.floor(u * T.w), Y = Math.floor(v * T.h); for (let y = Math.max(0, Y - 2); y <= Math.min(T.h - 1, Y + 2); y++) for (let x = Math.max(0, X - 2); x <= Math.min(T.w - 1, X + 2); x++) if (was[y * T.w + x] !== now[y * T.w + x]) return false; return true; }); return out;
}
/** A closed line is cut at two far corners first; at least a triangle is left of it. */
function ring(P, tol, pin = null) {
  if (pin) { const Q = P.slice(0, -1), i = Q.findIndex(p => pin.has(p.join())); if (i >= 0 && Q.filter(p => pin.has(p.join())).length > 2) return straighten([...Q.slice(i), ...Q.slice(0, i + 1)], tol, pin); }
  const Q = P.slice(0, -1), far = (o) => { let b = 0, m = -1; Q.forEach((p, i) => { const d = Math.hypot(p[0] - o[0], p[1] - o[1]); if (d > m) { m = d; b = i; } }); return b; }, a = far(Q[0]), R = [...Q.slice(a), ...Q.slice(0, a)]; let c = 0, m = -1; R.forEach((p, i) => { const d = Math.hypot(p[0] - R[0][0], p[1] - R[0][1]); if (d > m) { m = d; c = i; } });
  const S = [...straighten(R.slice(0, c + 1), tol, pin), ...straighten([...R.slice(c), R[0]], tol, pin).slice(1)]; return S.length > 3 ? S : [R[0], R[c >> 1], R[c], R[c + R.length >> 1], R[0]];
}
/** The stretches around one owner, joined to closed lines. */
function outline(arcs, k) {
  const left = arcs.filter(s => s.a === k || s.b === k), ends = new Map(), id = (p) => p.join(), rings = []; for (const s of left) { s.done = false; for (const e of new Set([id(s.pts[0]), id(s.pts.at(-1))])) { if (!ends.has(e)) ends.set(e, []); ends.get(e).push(s); } }
  for (const s of left) { if (s.done) continue; s.done = true; const P = [...s.pts], start = id(P[0]); while (id(P.at(-1)) !== start) { const here = id(P.at(-1)), n = ends.get(here).find(q => !q.done); if (!n) break; n.done = true; P.push(...(id(n.pts[0]) === here ? n.pts : [...n.pts].reverse()).slice(1)); } rings.push(P); } return rings;
}
/**
 * list: the cells of every kingdom; foes: pairs of their numbers. Answers a mask for each (w × h, 0…255), and the front
 * line where enemies meet. `shore`: how much of each fine point is land, 0…255.
 */
export function borders(T, list, foes, w, h, shore, A = { u0: 0, v0: 0, u1: 1, v1: 1 }, pins = null) {
  const masks = list.map(() => null), enemy = new Set(foes.flatMap(([a, b]) => [`${a}|${b}`, `${b}|${a}`])), c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d", { willReadFrequently: true }), kx = w / T.w / (A.u1 - A.u0), ky = h / T.h / (A.v1 - A.v0), ox = A.u0 * T.w, oy = A.v0 * T.h; let front = null;
  const trace = (P) => P.forEach(([a, b], i) => x[i ? "lineTo" : "moveTo"]((a - ox) * kx, (b - oy) * ky)), part = (what, p) => shore ? what === LAND ? shore[p] : 255 - shore[p] : 255, take = (into, what) => { const d = x.getImageData(0, 0, w, h).data; for (let p = 0; p < into.length; p++) { const v = d[p * 4 + 3]; if (v) into[p] = Math.min(255, into[p] + v * part(what, p) / 255); } x.clearRect(0, 0, w, h); };
  for (const what of [LAND, WATER]) {
    if (!list.some(q => q.some(v => v & what))) continue; const own = owners(T, list, what), arcs = stretches(own, T.w, T.h, pinsOf(T, list, pins, what));
    for (const k of new Set(own)) if (k > 0) { x.beginPath(); for (const P of outline(arcs, k)) { trace(P); x.closePath(); } x.fill("evenodd"); take(masks[k - 1] ??= new Uint8ClampedArray(w * h), what); }
    const hot = arcs.filter(s => s.a > 0 && s.b > 0 && enemy.has(`${s.a - 1}|${s.b - 1}`)); if (hot.length) { x.lineJoin = "miter"; for (const [px, a] of [[15, .1], [10, .2], [6, .45], [2.6, .9]]) { x.lineWidth = px; x.strokeStyle = `rgba(0,0,0,${a})`; x.beginPath(); for (const s of hot) trace(s.pts); x.stroke(); } take(front ??= new Uint8ClampedArray(w * h), what); }
  }
  return { masks, front };
}
