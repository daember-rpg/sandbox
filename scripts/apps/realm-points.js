/**
 * A kingdom's borders by their points: pull one to move it, pull a small one between two to add a corner, double-click to
 * take one away. A border between two kingdoms is one line, so what one of them wins there the other gives up. Along the
 * coast there is nothing to pull: the sea draws that line.
 */
import { MODULE_ID } from "../constants.js";
import { worldOf, toArea, fromUV } from "../atlas.js";
import { homeScene } from "../chronicle.js";
import { carto } from "../atlas-tools.js";
import { toScreen, placeAt, onCamera } from "./chronicle-pins.js";
import { realmsOf, cellsOf, realmsShown, showRealms } from "../realms.js";
import { terrain, unpack, pack, network, inside } from "../realm-land.js";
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
  if (!el) { el = document.createElement("div"); el.id = "tarlan-sandbox-borders"; el.className = "ts-line-dots-box"; el.innerHTML = `<svg width="100%" height="100%"></svg><div class="ts-line-dots"></div>`; el.addEventListener("pointerdown", grab); el.addEventListener("dblclick", away); document.body.append(el); }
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
  const up = (ev) => { removeEventListener("pointermove", move, true); for (const k of ["pointerup", "pointercancel"]) removeEventListener(k, up, true); held = null; if (now !== mine) return; if (!to) return; if (ev.type === "pointercancel") { N.arcs = base; return show(); } settle(N, base, from, arc); };
  addEventListener("pointermove", move, true); for (const k of ["pointerup", "pointercancel"]) addEventListener(k, up, true);
}
function away(e) {
  const t = e.target.closest(".ts-line-dots b[data-i]"); if (!t || !now) return; e.preventDefault(); e.stopPropagation(); const N = now.nets[t.dataset.n], base = N.arcs, arc = base[t.dataset.a], p = arc.pts[t.dataset.i], round = same(arc.pts[0], arc.pts.at(-1));
  if (base.filter(s => s.pts.some(q => same(q, p))).length > 1) return ui.notifications.info("Borders meet here. Pull this point instead."); if (!round && (same(p, arc.pts[0]) || same(p, arc.pts.at(-1)))) return ui.notifications.info("The border ends here. Pull this point instead."); if (round && arc.pts.length < 5) return ui.notifications.info("Three corners is the least a land can have.");
  N.arcs = bent(base, p, null); settle(N, base, p, arc);
}
/** What the new line gives to whom, written down. */
async function settle(N, base, from, arc) {
  const { scene, T, all, k } = now, bit = N.what, touched = from ? base.filter(s => s.pts.some(p => same(p, from))) : [arc], sides = [k, ...new Set(touched.flatMap(s => [s.a, s.b]).filter(o => o > 0 && o !== k))], was = sides.map(o => inside(T, base, o)), will = sides.map(o => inside(T, N.arcs, o)), n = T.w * T.h;
  const land = new Map(), of = (o) => { if (!land.has(o)) land.set(o, cellsOf(scene, all[o - 1]).slice()); return land.get(o); }, here = (i) => bit === 1 ? T.land[i] > .05 : T.land[i] < .95; let wall = null;
  // the cells the line went over, and those right beside them: none is left behind on the wrong side
  const swept = new Uint8Array(n); for (let i = 0; i < n; i++) if (sides.some((_o, q) => was[q][i] !== will[q][i])) for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) { const X = i % T.w + x, j = i + y * T.w + x; if (X >= 0 && X < T.w && j >= 0 && j < n) swept[j] = 1; }
  for (let i = 0; i < n; i++) {
    if (!here(i) || !swept[i]) continue; const lord = Math.max(0, N.own[i]), q = will.findIndex(m => m[i]), next = q < 0 ? 0 : sides[q]; if (next === lord) { if (lord) of(lord)[i] |= bit; continue; }
    if (lord && !sides.includes(lord) && !brush.take) { if (next) wall = all[lord - 1].name; continue; } if (lord) of(lord)[i] &= ~bit; if (next) of(next)[i] |= bit;
  }
  if (!of(k).some(c => c)) { N.arcs = base; ui.notifications.warn("Nothing would be left of it. To take a kingdom off the map, remove it on its card."); return show(); }
  // its own points stay exactly where they are now; the moved one is no longer a point of anyone else
  const key = bit === 1 ? "l" : "w", up = {}, ids = new Set(), F = (r, f) => { ids.add(r.id); return `flags.${MODULE_ID}.realms.${r.id}.${f}`; }, mine = new Map(); for (const s of ours(N)) for (const p of s.pts) mine.set(p.map(x => x.toFixed(2)).join(), [+(p[0] / T.w).toFixed(6), +(p[1] / T.h).toFixed(6)]);
  for (const [o, c] of land) { const t = pack(c); if (t !== all[o - 1].cells) up[F(all[o - 1], "cells")] = t; }
  if (from) all.forEach((r, i) => { if (i === k - 1 || !r.pins?.[key]) return; const left = r.pins[key].filter(([u, v]) => !same([u * T.w, v * T.h], from)); if (left.length !== r.pins[key].length) up[F(r, "pins")] = { ...r.pins, [key]: left }; });
  up[F(all[k - 1], "pins")] = { l: [], w: [], ...(all[k - 1].pins ?? {}), [key]: [...mine.values()] }; remember(scene, [...ids]); if (wall) ui.notifications.info(`${wall} holds the land beyond. Tick “May take land” to go further.`); await scene.update(up);
}
onCamera(() => { if (el) show(); }); onBrush(() => drawPoints());
Hooks.on("updateScene", (s, ch) => { const f = ch.flags?.[MODULE_ID]; if (f && ("realms" in f || "painted" in f || "atlas" in f) && s.id === homeScene()?.id && (el || wanted())) drawPoints(); });
Hooks.on("canvasTearDown", () => { seq++; drop(); }); Hooks.on("tarlanSandbox.drawn", () => { if (wanted() && !el) drawPoints(); });
