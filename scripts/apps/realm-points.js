/**
 * A kingdom's borders by their points: pull one to move it, pull a small one between two to add a corner, double-click to
 * take one away (or right-click it, or press Delete over it). A border between two kingdoms is one line, so what one of them wins there the other gives up. Along the
 * coast there is nothing to pull: the sea draws that line.
 */
import { MODULE_ID } from "../constants.js";
import { worldOf, toArea, fromUV } from "../atlas.js";
import { homeScene } from "../chronicle.js";
import { carto } from "../atlas-tools.js";
import { toScreen, placeAt, onCamera } from "./chronicle-pins.js";
import { realmsOf, cellsOf, realmsShown, showRealms } from "../realms.js";
import { terrain, unpack, pack, network, redraw, fewer, pointsOf } from "../realm-land.js";
import { brush, remember, onBrush } from "./realm-brush.js";

let el = null, now = null, seq = 0, held = null;
const same = (p, q) => Math.abs(p[0] - q[0]) < .05 && Math.abs(p[1] - q[1]) < .05;
const wanted = () => carto.tool === "realm" && brush.points && !brush.waiting && !!brush.id && !!canvas?.ready && !document.getElementById("tarlan-sandbox-line");
const drop = () => { el?.remove(); el = null; now = null; held = null; };
const uvOf = (p) => [p[0] / now.T.w, p[1] / now.T.h];
const screen = (p) => { const [u, v] = uvOf(p), A = canvas.scene.id === now.scene.id ? null : worldOf()?.area, q = A ? toArea(A, u, v) : { u, v }; return toScreen(fromUV(q.u, q.v)); };

/** Reads the borders of the chosen kingdom anew. */
export async function drawPoints() {
  const my = ++seq; if (!wanted()) return drop(); const scene = homeScene(), all = realmsOf(scene).filter(r => r.cells), k = all.findIndex(r => r.id === brush.id) + 1; if (!k) return drop(); if (!realmsShown()) showRealms(true);
  const T = await terrain(scene), list = all.map(r => unpack(r.cells, T.w * T.h)), pins = all.map(r => r.pins); if (my !== seq || !wanted()) return;
  now = { scene, T, all, k, nets: [1, 2].filter(w => w === 1 || list[k - 1].some(c => c & 2)).map(w => network(T, list, w, pins)) };
  if (!el) { el = document.createElement("div"); el.id = "tarlan-sandbox-borders"; el.className = "ts-line-dots-box"; el.innerHTML = `<svg width="100%" height="100%"></svg><div class="ts-line-dots"></div>`; el.addEventListener("pointerdown", grab); el.addEventListener("dblclick", away); el.addEventListener("contextmenu", away); document.body.append(el); }
  show();
}
/** The stretches that can be pulled: ours, with land (or water) on both sides. */
const ours = (n) => n.arcs.filter(s => (s.a === now.k || s.b === now.k) && s.a >= 0 && s.b >= 0);
function show() {
  if (!el || !now) return; const f = (x) => x.toFixed(1), lines = [], dots = [], mids = [], put = [], W = innerWidth + 40, H = innerHeight + 40, out = (p) => p.x < -40 || p.y < -40 || p.x > W || p.y > H, near = (p, d) => put.some(q => Math.abs(q.x - p.x) < d && Math.abs(q.y - p.y) < d);
  now.nets.forEach((n, w) => { for (const s of ours(n)) {
    const i = n.arcs.indexOf(s), P = s.pts.map(screen); lines.push(P.map(p => `${f(p.x)},${f(p.y)}`).join(" "));
    P.forEach((p, j) => { if (out(p) || near(p, held ? 1 : 12)) return; put.push(p); dots.push(`<b data-n="${w}" data-a="${i}" data-i="${j}" style="left:${f(p.x)}px;top:${f(p.y)}px"></b>`); });
    P.slice(1).forEach((b, j) => { const a = P[j], m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; if (Math.hypot(a.x - b.x, a.y - b.y) > 46 && !out(m)) mids.push(`<b class="mid" data-n="${w}" data-a="${i}" data-m="${j}" style="left:${f(m.x)}px;top:${f(m.y)}px"></b>`); });
  } });
  el.querySelector("svg").innerHTML = ["under", "over"].map(c => lines.map(l => `<polyline class="${c} open" points="${l}"/>`).join("")).join(""); el.querySelector(".ts-line-dots").innerHTML = held ? "" : mids.join("") + dots.join(""); if (held) el.querySelector(".ts-line-dots").innerHTML = `<b class="held" style="left:${f(held.x)}px;top:${f(held.y)}px"></b>`;
}
/** The same borders with one point somewhere else (`to`), or gone (null). */
const bent = (arcs, from, to) => arcs.map(s => { if (!s.pts.some(p => same(p, from))) return s; if (to) return { ...s, pts: s.pts.map(p => same(p, from) ? to : p) }; let P = s.pts.filter(p => !same(p, from)); if (same(s.pts[0], s.pts.at(-1)) && !same(P[0], P.at(-1))) P = [...P, P[0]]; return { ...s, pts: P }; });
const split = (arcs, i, j, p) => arcs.map((s, q) => q === i ? { ...s, pts: [...s.pts.slice(0, j + 1), p, ...s.pts.slice(j + 1)] } : s);
function grab(e) {
  const t = e.target.closest(".ts-line-dots b"); if (!t || !now || e.button !== 0) return; e.preventDefault(); e.stopPropagation(); const N = now.nets[t.dataset.n], a = Number(t.dataset.a), arc = N.arcs[a], add = t.dataset.m !== undefined, x0 = e.clientX, y0 = e.clientY, mine = now, base = N.arcs; let from = add ? null : arc.pts[t.dataset.i], to = null;
  const move = (ev) => {
    if (!to && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3 || now !== mine) return; ev.stopImmediatePropagation(); const at = placeAt(ev.clientX, ev.clientY, mine.scene); if (!at) return; to = [Math.min(.9999, Math.max(.0001, at.u)) * mine.T.w, Math.min(.9999, Math.max(.0001, at.v)) * mine.T.h]; held = { x: ev.clientX, y: ev.clientY };
    N.arcs = add ? split(base, a, Number(t.dataset.m), to) : bent(base, from, to); show();
  };
  const up = (ev) => { removeEventListener("pointermove", move, true); for (const k of ["pointerup", "pointercancel"]) removeEventListener(k, up, true); held = null; if (now !== mine) return; if (!to) return; if (ev.type === "pointercancel") { N.arcs = base; return show(); } settle(N, base, from ? [from] : [], from ? base.filter(s => s.pts.some(p => same(p, from))) : [arc]); };
  addEventListener("pointermove", move, true); for (const k of ["pointerup", "pointercancel"]) addEventListener(k, up, true);
}
/** Double-click, right-click, or Delete while the pointer is over it: the point goes. */
function away(e) { const t = e.target.closest?.(".ts-line-dots b[data-i]"); if (!t || !now) return; e.preventDefault(); e.stopPropagation(); remove(t); }
function remove(t) {
  const N = now.nets[t.dataset.n], base = N.arcs, round = (s) => same(s.pts[0], s.pts.at(-1)); let arc = base[t.dataset.a]; const p = arc.pts[t.dataset.i], ends = (s, q) => !round(s) && (same(q, s.pts[0]) || same(q, s.pts.at(-1)));
  let gone = [p];
  // where a border meets the coast or another border something has to stay: then the next point one can see goes, and this one is its end
  if (ends(arc, p) || base.filter(s => s.pts.some(q => same(q, p))).length > 1) {
    const seen = (s, q) => !!el.querySelector(`b[data-n="${t.dataset.n}"][data-a="${base.indexOf(s)}"][data-i="${s.pts.indexOf(q)}"]`), next = (s) => { const P = same(p, s.pts[0]) ? s.pts.slice(1, -1) : s.pts.slice(1, -1).reverse(), i = P.findIndex(q => seen(s, q)); return i < 0 ? [] : P.slice(0, i + 1); };
    const way = ours(N).filter(s => ends(s, p)).map(s => [s, next(s)]).filter(q => q[1].length).sort((a, b) => (a[0].a > 0 && a[0].b > 0) - (b[0].a > 0 && b[0].b > 0) || b[0].pts.length - a[0].pts.length)[0]; if (!way) return ui.notifications.info("Borders meet here. Pull this point instead."); [arc, gone] = way;
  }
  if (round(arc) && arc.pts.length < 5) return ui.notifications.info("Three corners is the least a land can have."); N.arcs = gone.reduce((a, q) => bent(a, q, null), base); settle(N, base, gone, [arc]);
}
/** What the new lines give to whom, written down. gone: the points that are no longer there; touched: the stretches that changed. */
async function settle(N, base, gone, touched) {
  const { scene, T, all, k } = now, sides = [k, ...new Set(touched.flatMap(s => [s.a, s.b]).filter(o => o > 0 && o !== k))], { land, wall } = redraw(T, N, base, N.arcs, sides, (o) => cellsOf(scene, all[o - 1]), brush.take);
  if (land.has(k) && !land.get(k).some(c => c)) { N.arcs = base; ui.notifications.warn("Nothing would be left of it. To take a kingdom off the map, remove it on its card."); return show(); }
  // its own points stay exactly where they are now; the moved one is no longer a point of anyone else
  const key = N.what === 1 ? "l" : "w", up = {}, ids = new Set(), F = (r, f) => { ids.add(r.id); return `flags.${MODULE_ID}.realms.${r.id}.${f}`; };
  for (const [o, c] of land) { const t = pack(c); if (t !== all[o - 1].cells) up[F(all[o - 1], "cells")] = t; }
  if (gone.length) all.forEach((r, i) => { if (i === k - 1 || !r.pins?.[key]) return; const left = r.pins[key].filter(([u, v]) => !gone.some(p => same([u * T.w, v * T.h], p))); if (left.length !== r.pins[key].length) up[F(r, "pins")] = { ...r.pins, [key]: left }; });
  up[F(all[k - 1], "pins")] = { l: [], w: [], ...(all[k - 1].pins ?? {}), [key]: pointsOf(T, N.arcs, k) }; remember(scene, [...ids]); if (wall) ui.notifications.info(`${all[wall - 1].name} holds the land beyond. Tick “May take land” to go further.`); await scene.update(up);
}
/** About a third of the points go, those that matter least to the shape. */
export async function fewerPoints() {
  if (!now) return; const N = now.nets[0], base = N.arcs, count = (a) => pointsOf(now.T, a, now.k).length, n0 = count(base); let next = null; for (const tol of [2, 3, 4.5, 6.5, 9, 13, 19, 28]) { const a = fewer(base, now.k, tol); if (count(a) <= n0 * .7 || count(a) < n0 && tol > 12) { next = a; break; } }
  if (!next) return ui.notifications.info("It cannot do with fewer points."); const left = new Set(next.flatMap(s => s.pts.map(p => p.join()))), gone = base.flatMap(s => s.pts).filter(p => !left.has(p.join())); N.arcs = next; await settle(N, base, gone, base.filter((s, i) => s !== next[i]));
}
window.addEventListener("keydown", (e) => { if (!el || !["Delete", "Backspace"].includes(e.key) || e.target?.matches?.("input, textarea, select")) return; const t = el.querySelector(".ts-line-dots b[data-i]:hover"); if (!t) return; e.preventDefault(); e.stopImmediatePropagation(); remove(t); }, true);
onCamera(() => { if (el) show(); }); onBrush(() => drawPoints());
Hooks.on("updateScene", (s, ch) => { const f = ch.flags?.[MODULE_ID]; if (f && ("realms" in f || "painted" in f || "atlas" in f) && s.id === homeScene()?.id && (el || wanted())) drawPoints(); });
Hooks.on("canvasTearDown", () => { seq++; drop(); }); Hooks.on("tarlanSandbox.drawn", () => { if (wanted() && !el) drawPoints(); });
