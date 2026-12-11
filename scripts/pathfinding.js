/**
 * Travel cost and route finding over world hexes (Dijkstra).
 * Cost unit = DAYS of travel. Entering a hex costs (hex width / km per day) × terrain multiplier.
 */
import { HEX_KM, KM_PER_MILE, TRAVEL_HOURS_PER_DAY } from "./constants.js";
import { key, parseKey, neighbors } from "./hexmath.js";

/** PF2e: Speed in feet / 10 = miles per hour. */
export function kmPerDay(speedFeet) {
  return (speedFeet / 10) * TRAVEL_HOURS_PER_DAY * KM_PER_MILE;
}

export function partySpeed(travel) {
  return travel.mounted ? Math.max(40, travel.speed) : travel.speed;
}

/** Day cost of entering hex `k`. `multFn(k)` returns the terrain multiplier (Infinity = impassable). */
export function stepCost(k, kmDay, multFn) {
  const m = multFn(k);
  if (!Number.isFinite(m)) return Infinity;
  return (HEX_KM / kmDay) * m;
}

class Heap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(item) {
    const a = this.a; a.push(item); let i = a.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
  }
  pop() {
    const a = this.a; const top = a[0]; const last = a.pop();
    if (a.length) {
      a[0] = last; let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m;
      }
    }
    return top;
  }
}

/**
 * Dijkstra from `startKey`.
 * @param {object} o
 * @param {number} o.kmDay
 * @param {(k:string)=>number} o.multFn
 * @param {number} [o.maxCost=Infinity] stop expanding beyond this many days
 * @param {string} [o.goalKey] stop when reached
 * @param {number} [o.maxNodes=40000]
 */
export function dijkstra(startKey, { kmDay, multFn, maxCost = Infinity, goalKey = null, maxNodes = 200000 }) {
  const dist = new Map([[startKey, 0]]);
  const prev = new Map();
  const heap = new Heap(); heap.push([0, startKey]);
  let visited = 0;
  while (heap.size) {
    const [d, k] = heap.pop();
    if (d > (dist.get(k) ?? Infinity)) continue;
    if (k === goalKey) break;
    if (++visited > maxNodes) break;
    const { col, row } = parseKey(k);
    for (const n of neighbors(col, row)) {
      const nk = key(n.col, n.row);
      const c = stepCost(nk, kmDay, multFn);
      if (!Number.isFinite(c)) continue;
      const nd = d + c;
      if (nd > maxCost + 1e-9) continue;
      if (nd < (dist.get(nk) ?? Infinity)) { dist.set(nk, nd); prev.set(nk, k); heap.push([nd, nk]); }
    }
  }
  return { dist, prev };
}

/** Cheapest route between two hexes. Returns {path:[keys], days, km} or null. */
export function findRoute(startKey, goalKey, { kmDay, multFn, maxCost = 400 }) {
  if (startKey === goalKey) return { path: [startKey], days: 0, km: 0 };
  const { dist, prev } = dijkstra(startKey, { kmDay, multFn, goalKey, maxCost });
  if (!dist.has(goalKey)) return null;
  const path = [goalKey];
  let k = goalKey;
  while (prev.has(k)) { k = prev.get(k); path.push(k); }
  path.reverse();
  return { path, days: dist.get(goalKey), km: (path.length - 1) * HEX_KM };
}

/** Set of hex keys reachable within `days`. */
export function reachable(startKey, days, { kmDay, multFn }) {
  const { dist } = dijkstra(startKey, { kmDay, multFn, maxCost: days });
  return dist;
}

/** Cumulative day cost at each step of a path. */
export function cumulativeDays(path, { kmDay, multFn }) {
  const out = [0];
  for (let i = 1; i < path.length; i++) out.push(out[i - 1] + stepCost(path[i], kmDay, multFn));
  return out;
}

export function formatDistance(km, units) {
  if (units === "mi") return `${Math.round(km / KM_PER_MILE).toLocaleString()} mi`;
  return `${Math.round(km).toLocaleString()} km`;
}

export function formatDays(days) {
  if (!Number.isFinite(days)) return "—";
  if (days < 1) {
    const h = Math.max(1, Math.round(days * TRAVEL_HOURS_PER_DAY));
    return `${h} h`;
  }
  const r = Math.round(days * 10) / 10;
  return `${r.toLocaleString()} ${r === 1 ? "day" : "days"}`;
}
