/**
 * Hex math in WORLD coordinates (kilometres, origin = world map top-left).
 * Pointy-top hexes, "odd-r" offset layout: odd rows are shifted right by half a hex.
 * Hex key = "col,row".
 */
import { HEX_KM } from "./constants.js";

export const HEX_W = HEX_KM;                 // flat-to-flat width (km)
export const HEX_S = HEX_KM / Math.sqrt(3);  // corner radius (km)
export const ROW_H = HEX_S * 1.5;            // vertical distance between rows (km)

export const key = (col, row) => `${col},${row}`;
export function parseKey(k) {
  const [c, r] = k.split(",").map(Number);
  return { col: c, row: r };
}

/** Centre of a hex in world km. */
export function hexCenter(col, row) {
  return { x: col * HEX_W + ((row & 1) ? HEX_W / 2 : 0), y: row * ROW_H };
}

/** The 6 corners of a hex in world km. */
export function hexCorners(col, row) {
  const c = hexCenter(col, row);
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i - 30);
    pts.push({ x: c.x + HEX_S * Math.cos(a), y: c.y + HEX_S * Math.sin(a) });
  }
  return pts;
}

/** World km point -> hex {col,row}. */
export function hexAt(x, y) {
  const q = (Math.sqrt(3) / 3 * x - y / 3) / HEX_S;
  const r = (2 / 3 * y) / HEX_S;
  let cx = q, cz = r, cy = -cx - cz;
  let rx = Math.round(cx), ry = Math.round(cy), rz = Math.round(cz);
  const dx = Math.abs(rx - cx), dy = Math.abs(ry - cy), dz = Math.abs(rz - cz);
  if (dx > dy && dx > dz) rx = -ry - rz;
  else if (dy > dz) ry = -rx - rz;
  else rz = -rx - ry;
  const col = rx + (rz - (rz & 1)) / 2;
  return { col, row: rz };
}

const ODD_R = [
  [[+1, 0], [0, -1], [-1, -1], [-1, 0], [-1, +1], [0, +1]], // even rows
  [[+1, 0], [+1, -1], [0, -1], [-1, 0], [0, +1], [+1, +1]]  // odd rows
];

/** Neighbours in the same order as the corner edges are useful for borders. */
export function neighbors(col, row) {
  return ODD_R[row & 1].map(([dc, dr]) => ({ col: col + dc, row: row + dr }));
}

function toCube(col, row) {
  const x = col - (row - (row & 1)) / 2;
  const z = row;
  return { x, y: -x - z, z };
}

export function hexDistance(a, b) {
  const ca = toCube(a.col, a.row), cb = toCube(b.col, b.row);
  return Math.max(Math.abs(ca.x - cb.x), Math.abs(ca.y - cb.y), Math.abs(ca.z - cb.z));
}

/** All hexes within `radius` steps (including the centre). */
export function hexesInRadius(col, row, radius) {
  const out = [];
  for (let dr = -radius; dr <= radius; dr++) {
    for (let dc = -radius - 1; dc <= radius + 1; dc++) {
      const h = { col: col + dc, row: row + dr };
      if (hexDistance({ col, row }, h) <= radius) out.push(h);
    }
  }
  return out;
}

/** Hexes whose centres fall inside an axis-aligned world-km rectangle (with a margin of one hex). */
export function hexesInRect(x0, y0, x1, y1) {
  const out = [];
  const r0 = Math.floor(y0 / ROW_H) - 1, r1 = Math.ceil(y1 / ROW_H) + 1;
  const c0 = Math.floor(x0 / HEX_W) - 1, c1 = Math.ceil(x1 / HEX_W) + 1;
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push({ col: c, row: r });
  return out;
}

/**
 * Corner index pairs for the edge shared with neighbour i (same order as neighbors()).
 * Corner i is at angle 60*i-30 degrees: 0=upper-right... For pointy-top with y down:
 * corner0 (30deg below horizontal right? ) — computed geometrically instead to stay safe.
 */
export function sharedEdge(col, row, ncol, nrow) {
  const a = hexCorners(col, row), b = hexCorners(ncol, nrow);
  const shared = [];
  for (const p of a) for (const q of b) {
    if (Math.abs(p.x - q.x) < 1e-6 * HEX_W + 1e-6 && Math.abs(p.y - q.y) < 1e-6 * HEX_W + 1e-6) shared.push(p);
  }
  return shared.length === 2 ? shared : null;
}

/** Hexes on the straight line from a to b (inclusive), one step at a time. */
export function hexLine(a, b) {
  const n = hexDistance(a, b);
  if (n === 0) return [{ col: a.col, row: a.row }];
  const ca = hexCenter(a.col, a.row), cb = hexCenter(b.col, b.row);
  const out = [];
  let lastKey = null;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    // tiny nudge avoids landing exactly on hex edges
    const h = hexAt(ca.x + (cb.x - ca.x) * t + 1e-6, ca.y + (cb.y - ca.y) * t + 1e-6);
    const k = key(h.col, h.row);
    if (k !== lastKey) { out.push(h); lastKey = k; }
  }
  return out;
}
