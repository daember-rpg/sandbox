/** Distances, the way people read them. Everything is kept in kilometres; each user sees their own unit. */
import { MODULE_ID, KM_PER_MILE } from "./constants.js";
import { transformFor } from "./calibration.js";

export const unitNow = () => { try { return game.settings.get(MODULE_ID, "units") === "mi" ? "mi" : "km"; } catch { return "km"; } };
export const setUnit = (u) => game.settings.set(MODULE_ID, "units", u).catch?.(() => {});
export const per = (u = unitNow()) => u === "mi" ? KM_PER_MILE : 1;
/** A round, human number: 23.7 → 24, 1183 → 1200. */
export function nice(n, digits = 2) { if (!(n > 0)) return 0; const p = 10 ** Math.max(-1, Math.floor(Math.log10(n)) - digits + 1); return +(Math.round(n / p) * p).toFixed(1); }
export const show = (km, u = unitNow()) => { const v = km / per(u); return `${(v < 10 ? +v.toFixed(1) : Math.round(v)).toLocaleString("en-US")} ${u}`; };
/** How wide this scene's map is, in km. */
export function mapWidthKm(scene = canvas?.scene) { const T = scene ? transformFor(scene) : null; return T ? T.kmPerPx * T.rect.width : 1500; }
/** A slider that is fine at the small end and quick at the big one (0–1000 ↔ lo–hi). */
export const toSlide = (v, lo, hi) => Math.round(1000 * Math.log(Math.max(lo, Math.min(hi, v)) / lo) / Math.log(hi / lo));
export const fromSlide = (s, lo, hi) => lo * (hi / lo) ** (s / 1000);
const LIKE = [[45, "the city of Berlin"], [280, "Sicily"], [640, "Germany"], [950, "France"], [4300, "Brazil"], [7400, "Africa"], [40000, "the whole Earth, all the way round"]];
/** Something familiar to compare a width with. */
export function likeWhat(km) {
  const [w, name] = LIKE.reduce((a, b) => Math.abs(Math.log(km / b[0])) < Math.abs(Math.log(km / a[0])) ? b : a), r = km / w;
  return r > 0.87 && r < 1.15 ? `About as wide as ${name}.` : r >= 1 ? `About ${r < 3 ? r.toFixed(1) : Math.round(r)} times as wide as ${name}.` : `About ${Math.max(1, Math.round(r * 100))}% of the width of ${name}.`;
}
/** What Foundry's own grid says about the scale, if it was set up for travel (km or miles, not feet). */
export function widthFromGrid(scene) {
  const g = scene?.grid, u = String(g?.units ?? "").trim().toLowerCase(), k = /^(km|kms|kilomet)/.test(u) ? 1 : /^(mi|mile|milha)/.test(u) ? KM_PER_MILE : /^(lea|lég|leg)/.test(u) ? KM_PER_MILE * 3 : 0;
  return k && g.distance > 0 && g.size > 0 ? scene.width / g.size * g.distance * k : null;
}
