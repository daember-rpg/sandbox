/**
 * Roads and rivers, put right where they are drawn: click one with its tool and its points appear. Pull a point to bend
 * the line, pull anywhere along it for a new point, right-click, double-click or Delete to take one away.
 *   stroke.knots: which of its pts are the points one can pull, stroke.of: how many pts there were (else they are stale)
 */
import { atlasOf, mapRect, toUV, fromUV, simplify } from "../atlas.js";
import { carto, setStroke, dropStroke } from "../atlas-tools.js";
import { toScreen, onCamera } from "./chronicle-pins.js";

const W = 1000; let id = null, el = null, line = null, held = null, changed = () => {};
export const onStroke = (fn) => { changed = fn; };
export const chosenStroke = () => id ? atlasOf().strokes.find(s => s.id === id && s.kind === carto.tool) ?? null : null;
const tall = () => { const r = mapRect(); return W * r.height / r.width; };
const screen = ([x, y]) => toScreen(fromUV(x / W, y / tall()));
const spot = (e) => { const { u, v } = toUV(canvas.canvasCoordinatesFromClient({ x: e.clientX, y: e.clientY })); return [Math.min(1, Math.max(0, u)) * W, Math.min(1, Math.max(0, v)) * tall()]; };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** The line with a point every few steps, so that a pull bends it; its knots go along. */
function supple({ pts, knots }) {
  const out = [pts[0]], at = [0], of = [0]; for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], n = Math.max(1, Math.ceil(dist(a, b) / 3)); for (let k = 1; k <= n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]); of.push(out.length - 1); }
  for (const k of knots) at.push(of[k]); return { pts: out, knots: [...new Set(at)].sort((a, b) => a - b) };
}
/** As it is kept: no more pts than its shape needs, every knot among them. */
function kept({ pts, knots }) {
  const H = tall(), out = [], ks = [0]; for (let i = 1; i < knots.length; i++) { const part = simplify(pts.slice(knots[i - 1], knots[i] + 1).flat(), .22); for (let j = i === 1 ? 0 : 2; j < part.length; j += 2) out.push(+(part[j] / W).toFixed(5), +(part[j + 1] / H).toFixed(5)); ks.push(out.length / 2 - 1); }
  return { pts: out, knots: ks, of: out.length };
}
function read(s) {
  const H = tall(), pts = []; for (let i = 0; i < s.pts.length; i += 2) pts.push([s.pts[i] * W, s.pts[i + 1] * H]); let knots = s.knots?.length > 1 && s.of === s.pts.length ? [...s.knots] : null;
  if (!knots) { // drawn by hand: a handful of points where it turns, none too close to the next
    const tol = 3.5, few = simplify(pts.flat(), tol), len = pts.reduce((n, p, i) => i ? n + dist(p, pts[i - 1]) : 0, 0), gap = Math.max(14, len / 14); knots = [0]; let j = 0;
    for (let i = 2; i < few.length - 2; i += 2) { while (j < pts.length && (pts[j][0] !== few[i] || pts[j][1] !== few[i + 1])) j++; if (j < pts.length && dist(pts[j], pts[knots.at(-1)]) > gap && dist(pts[j], pts.at(-1)) > gap) knots.push(j); } knots.push(pts.length - 1);
  }
  return supple({ pts, knots });
}
/** A soft curve through a few points (Catmull-Rom). */
function curve(K) { const out = [K[0]], ks = [0]; for (let i = 0; i < K.length - 1; i++) { const a = K[i - 1] ?? K[i], b = K[i], c = K[i + 1], d = K[i + 2] ?? c, n = Math.max(2, Math.ceil(dist(b, c) / 3)); for (let k = 1; k <= n; k++) { const t = k / n, q = (j) => .5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t ** 3); out.push(k === n ? c : [q(0), q(1)]); } ks.push(out.length - 1); } return { pts: out, knots: ks }; }
/** From clicks on the map ([u, v]…) to a line with exactly those points. */
export const throughPoints = (path) => { const H = tall(); return kept(curve(path.map(([u, v]) => [u * W, v * H]))); };

/** The knot k goes to p, and the line on both sides follows as far as the next knots. */
function pull({ pts, knots }, k, p) {
  const h = knots[k], run = [0]; for (let i = 1; i < pts.length; i++) run.push(run[i - 1] + dist(pts[i], pts[i - 1])); const lo = knots[k - 1] ?? h, hi = knots[k + 1] ?? h, dx = p[0] - pts[h][0], dy = p[1] - pts[h][1];
  return { knots, pts: pts.map((q, i) => { if (i < lo || i > hi) return q; const span = i < h ? run[h] - run[lo] : run[hi] - run[h], w = i === h ? 1 : .5 + .5 * Math.cos(Math.PI * Math.abs(run[i] - run[h]) / (span || 1)); return [q[0] + dx * w, q[1] + dy * w]; }) };
}
function without({ pts, knots }, k) {
  const last = knots.length - 1; if (k === 0) return { pts: pts.slice(knots[1]), knots: knots.slice(1).map(i => i - knots[1]) }; if (k === last) return { pts: pts.slice(0, knots[k - 1] + 1), knots: knots.slice(0, -1) };
  const a = knots[k - 1], b = knots[k + 1], K = [k > 1 ? pts[knots[k - 2]] : null, pts[a], pts[b], k < last - 1 ? pts[knots[k + 2]] : null], c = curve(K.filter(Boolean)), from = K[0] ? c.knots[1] : 0, to = c.knots[(K[0] ? 1 : 0) + 1], mid = c.pts.slice(from + 1, to), shift = mid.length + 1 - (b - a);
  return { pts: [...pts.slice(0, a + 1), ...mid, ...pts.slice(b)], knots: [...knots.slice(0, k), ...knots.slice(k + 1).map(i => i + shift)] };
}

/* ---------------------------------------------------------------- on the screen */
const drop = () => { el?.remove(); el = null; line = null; held = null; };
export function pickStroke(next) { if (id === next && el) return; id = next; drop(); drawStroke(); changed(); }
/** Reads the chosen line anew, or puts its points away. */
export function drawStroke() {
  const s = canvas?.ready && carto.tool ? chosenStroke() : null; if (!s) { if (id) { id = null; drop(); changed(); } return; } if (held) return; line = read(s);
  if (!el) { el = document.createElement("div"); el.id = "tarlan-sandbox-stroke"; el.className = "ts-pull"; el.innerHTML = `<svg width="100%" height="100%"></svg><div class="ts-line-dots"></div>`; el.addEventListener("pointerdown", grab); el.addEventListener("dblclick", away); el.addEventListener("contextmenu", away); document.body.append(el); }
  show();
}
function show() {
  if (!el || !line) return; const f = (x) => x.toFixed(1), P = line.pts.map(screen), d = P.filter((p, i) => !i || i === P.length - 1 || i % 2 === 0).map(p => `${f(p.x)},${f(p.y)}`).join(" ");
  el.querySelector("svg").innerHTML = `<polyline class="under open" points="${d}"/><polyline class="over open" points="${d}"/><polyline class="grip open" points="${d}"/>`;
  el.querySelector(".ts-line-dots").innerHTML = line.knots.map((i, k) => `<b data-k="${k}" class="${held === k ? "held" : ""}" style="left:${f(P[i].x)}px;top:${f(P[i].y)}px"></b>`).join("");
}
function grab(e) {
  if (!line || e.button !== 0) return; const t = e.target.closest(".ts-line-dots b"), grip = !t && e.target.closest(".grip"); if (!t && !grip) return; e.preventDefault(); e.stopPropagation(); const me = id, x0 = e.clientX, y0 = e.clientY; let from = line, k = t ? Number(t.dataset.k) : -1, moved = false;
  const move = (ev) => {
    if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3 || id !== me || !el) return; ev.stopImmediatePropagation();
    if (!moved) { moved = true; if (k < 0) { const p = spot(e); let b = 1; from.pts.forEach((q, i) => { if (i && i < from.pts.length - 1 && !from.knots.includes(i) && dist(q, p) < dist(from.pts[b], p)) b = i; }); const knots = [...new Set([...from.knots, b])].sort((a, c) => a - c); from = { pts: from.pts, knots }; k = knots.indexOf(b); } held = k; }
    line = pull(from, k, spot(ev)); show();
  };
  const up = (ev) => { removeEventListener("pointermove", move, true); for (const n of ["pointerup", "pointercancel"]) removeEventListener(n, up, true); held = null; if (id !== me || !el || !moved) return; if (ev.type === "pointercancel") { line = from; return show(); } show(); setStroke(me, kept(line)); };
  addEventListener("pointermove", move, true); for (const n of ["pointerup", "pointercancel"]) addEventListener(n, up, true);
}
function away(e) { const t = e.target.closest?.(".ts-line-dots b"); if (!line) return; e.preventDefault(); e.stopPropagation(); if (t) cut(Number(t.dataset.k)); }
function cut(k) { if (line.knots.length < 3) return ui.notifications.info("Two points are the least it can have. Remove takes the whole line away."); line = without(line, k); show(); setStroke(id, kept(line)); }
/** About a third of its points go, those that matter least. */
export function fewerKnots() {
  if (!line || line.knots.length < 3) return ui.notifications.info("It cannot do with fewer points."); const goal = Math.max(2, Math.floor(line.knots.length * .7)); let l = line;
  while (l.knots.length > goal) { let b = 1, m = 1e9; for (let k = 1; k < l.knots.length - 1; k++) { const [a, p, c] = [l.pts[l.knots[k - 1]], l.pts[l.knots[k]], l.pts[l.knots[k + 1]]], area = Math.abs((c[0] - a[0]) * (p[1] - a[1]) - (c[1] - a[1]) * (p[0] - a[0])); if (area < m) { m = area; b = k; } } l = without(l, b); }
  line = l; show(); setStroke(id, kept(line));
}
window.addEventListener("keydown", (e) => {
  if (!el || !["Delete", "Backspace", "Enter", "Escape"].includes(e.key) || e.target?.matches?.("input, textarea, select")) return; e.preventDefault(); e.stopImmediatePropagation();
  if (e.key === "Enter" || e.key === "Escape") return pickStroke(null); const t = el.querySelector(".ts-line-dots b:hover"); if (t) cut(Number(t.dataset.k)); else dropStroke(id);
}, true);
onCamera(() => { if (el) show(); }); Hooks.on("canvasTearDown", () => { id = null; drop(); });
Hooks.on("updateScene", (s, ch) => { if (id && s.id && ch.flags) setTimeout(drawStroke, 0); });
