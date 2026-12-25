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
/** A round dab. what: 1 land or 2 water; take: also what others hold. Answers whether anything changed. */
export function dab(T, cells, taken, u, v, r, what, erase = false, take = false) {
  let hit = false; const cx = u * T.w, cy = v * T.h, R = Math.max(.6, r); for (let y = Math.max(0, Math.floor(cy - R)); y <= Math.min(T.h - 1, cy + R); y++) for (let x = Math.max(0, Math.floor(cx - R)); x <= Math.min(T.w - 1, cx + R); x++) { if (Math.hypot(x + .5 - cx, y + .5 - cy) > R) continue; const i = y * T.w + x; if (erase) { if (cells[i]) { cells[i] = 0; hit = true; } continue; } if (what === LAND ? T.land[i] <= .05 : T.land[i] >= .95) continue; if (!take && taken[i] & what || cells[i] & what) continue; cells[i] |= what; hit = true; } return hit;
}
export const area = (T, cells) => { let n = 0; for (let i = 0; i < cells.length; i++) if (cells[i]) n++; return n; };
/** The heart of it: the cell deepest inside, for a banner without a capital. */
export function heart(w, h, cells) { let sx = 0, sy = 0, n = 0; for (let i = 0; i < cells.length; i++) if (cells[i]) { sx += i % w; sy += Math.floor(i / w); n++; } if (!n) return null; sx /= n; sy /= n; let b = null, m = 1e9; for (let i = 0; i < cells.length; i++) if (cells[i]) { const x = i % w, y = Math.floor(i / w), d = Math.hypot(x - sx, y - sy); if (d < m) { m = d; b = [(x + .5) / w, (y + .5) / h]; } } return b; }

/* ---------------------------------------------------------------- the borders, fine */
const soft = (f, w, h, r = 2) => { let a = f, b = new Float32Array(f.length); for (let p = 0; p < 2; p++) for (const [dx, dy] of [[1, 0], [0, 1]]) { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let k = -r; k <= r; k++) s += a[Math.max(0, Math.min(h - 1, y + dy * k)) * w + Math.max(0, Math.min(w - 1, x + dx * k))]; b[y * w + x] = s / (2 * r + 1); } [a, b] = [b, a === f ? new Float32Array(f.length) : a]; } return a; };
/** On one side of the coast, each cell of the other side follows its nearest neighbour: so no gap is left along the shore. */
function owners(T, list, what) {
  const n = T.w * T.h, own = new Int16Array(n), here = (i) => what === LAND ? T.land[i] > .05 : T.land[i] < .95; own.fill(-1); for (let i = 0; i < n; i++) if (here(i)) own[i] = 0; list.forEach((c, k) => { for (let i = 0; i < n; i++) if (c[i] & what && here(i)) own[i] = k + 1; });
  for (let r = 0; r < 4; r++) { const old = own.slice(); for (let i = 0; i < n; i++) if (old[i] < 0) { const x = i % T.w; for (const j of [i - 1, i + 1, i - T.w, i + T.w]) if (j >= 0 && j < n && old[j] >= 0 && Math.abs(j % T.w - x) < 2) { own[i] = old[j]; break; } } } return own;
}
/**
 * list: the cells of every kingdom; foes: pairs of their numbers. Answers a mask for each (w × h, 0…255), and the front
 * line where enemies meet. `shore`: how much of each fine point is land, 0…255.
 */
export function borders(T, list, foes, w, h, shore) {
  const masks = list.map(() => null), front = foes.length ? new Uint8ClampedArray(w * h) : null, enemy = new Set(foes.flatMap(([a, b]) => [`${a}|${b}`, `${b}|${a}`]));
  for (const what of [LAND, WATER]) {
    if (!list.some(c => c.some(q => q & what))) continue; const own = owners(T, list, what), all = [...new Set(own)].filter(k => k >= 0), F = all.map(k => { const f = new Float32Array(own.length); for (let i = 0; i < f.length; i++) f[i] = own[i] === k ? 1 : 0; return soft(f, T.w, T.h); }), sharp = 3.2 * w / T.w;
    for (let y = 0; y < h; y++) { const gy = Math.max(0, Math.min(T.h - 1.001, (y + .5) / h * T.h - .5)), y0 = Math.floor(gy), fy = gy - y0; for (let x = 0; x < w; x++) {
      const p = y * w + x, s = shore ? what === LAND ? shore[p] : 255 - shore[p] : 255; if (!s) continue; const gx = Math.max(0, Math.min(T.w - 1.001, (x + .5) / w * T.w - .5)), x0 = Math.floor(gx), fx = gx - x0, i = y0 * T.w + x0; let a = -1, b = -1, A = 0, B = 0;
      for (let k = 0; k < all.length; k++) { const f = F[k], q = (f[i] * (1 - fx) + f[i + 1] * fx) * (1 - fy) + (f[i + T.w] * (1 - fx) + f[i + T.w + 1] * fx) * fy; if (q > A) { B = A; b = a; A = q; a = k; } else if (q > B) { B = q; b = k; } }
      const put = (k, v) => { if (k < 0 || !all[k] || v <= 0) return; const m = masks[all[k] - 1] ??= new Uint8ClampedArray(w * h); m[p] = Math.min(255, m[p] + v * s); }, e = Math.min(1, .5 + (A - B) * sharp); put(a, e); put(b, 1 - e);
      if (front && a >= 0 && b >= 0 && enemy.has(`${all[a] - 1}|${all[b] - 1}`)) front[p] = Math.max(front[p], (1 - Math.min(1, (A - B) * 2.4)) ** 1.6 * s);
    } }
  }
  return { masks, front };
}
