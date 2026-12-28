/**
 * The Atelier's hands: moving, placing and growing the pieces of a painted map, and pushing its coast.
 * While something is being done the map is painted from a draft; letting go saves it with the scene.
 */
import { MODULE_ID } from "./constants.js";
import { mapRect, fromUV, atlasOf, saveAtlas, newId, simplify } from "./atlas.js";
import { closeness, hitName, previewPlace, nudge, setSelected, isText } from "./atlas-places.js";
import { applySeasons } from "./seasons.js";
import { setCartoTool } from "./atlas-tools.js";
import { madeHere } from "./region-base.js";
import { regionOf } from "./atlas.js";
import { unpack1, townsOf, FLAG, SCALE, paintedOf, paintedNow, loadPack, loadBase, piecesOf, cellOf, pack1, spriteOf, maskURL, cliffsOf, depthOf, byDepth, soilCanvas } from "./painted.js";

export const painter = { tool: null, piece: "peak1", family: "mountain", trees: "mixed", soil: "meadow", size: 100, brush: 28, picked: null, line: null, names: [], layer: "auto",
  /** The chosen name: the first of them, when there are several. */
  get name() { return this.names[0] ?? null; }, set name(id) { this.names = id ? [id] : []; } };
const listeners = new Set(); export const onPainter = (fn) => listeners.add(fn); const emit = () => { if (painter.tool === "move" || painter.names.length) setSelected(painter.names); for (const f of listeners) f(); };
let draft = null, stamp = 0, maskStamp = 0, P = null, units = [800, 640], busy = null, ghost = null, ring = null, frame = null, undo = [], B = null, shape = null;
export const draftNow = (scene = canvas?.scene) => draft && draft.sceneId === scene?.id ? draft : null;
export const canUndoPaint = () => undo.length > 0;

const el = () => canvas?.app?.view ?? canvas?.app?.canvas;
const at = (e) => { const p = canvas.canvasCoordinatesFromClient({ x: e.clientX, y: e.clientY }), r = mapRect(); return { x: (p.x - r.x) / r.width * units[0], y: (p.y - r.y) / r.height * units[1] }; };
/** The brush as it lies on the map: the same size on the screen at every zoom. */
const brushNow = () => painter.brush / closeness();
const unitPx = () => mapRect().width / units[0];
const family = (p) => P.pieces[P.names[p[0]]]?.f;
const setDraft = (d, coastMoved = false) => { if (d?.mask && coastMoved) maskStamp = ++stamp; draft = d ? { ...d, sceneId: canvas.scene.id, stamp: ++stamp, maskStamp } : null; };
let painting = false, again = false;
/** Repaint from the draft, never more than one at a time. */
async function repaint() { if (painting) { again = true; return; } painting = true; try { do { again = false; await applySeasons(); } while (again); } finally { painting = false; } }

/* ---------------------------------------------------------------- saving */
const line = (list) => pack1([...list].sort((p, q) => p[2] - q[2] || p[1] - q[1] || p[0] - q[0]));
/** Keep only what differs from the map this scene started from. */
async function commit(list, mask = null, { remember = true } = {}) {
  const scene = canvas.scene, f = paintedOf(scene), b = await loadBase(f.base), own = f.cells ?? {}, now = {}, up = {};
  for (const p of list) (now[cellOf(p)] ??= []).push(p);
  for (const k of new Set([...Object.keys(now), ...Object.keys(b.cells), ...Object.keys(own)])) {
    const s = line(now[k] ?? []), same = s === line((b.cells[k] ?? []).filter(p => !f.towns || P.pieces[P.names[p[0]]]?.f !== "town")), next = same ? null : s;
    if ((own[k] ?? null) !== next) { up[`flags.${MODULE_ID}.${FLAG}.cells.${k}`] = next; if (regionOf(scene)) up[`flags.${MODULE_ID}.${FLAG}.made.${k}`] = next ? pack1(madeHere(now[k] ?? [], b.cells[k] ?? [])) || null : null; }
  }
  if (mask) up[`flags.${MODULE_ID}.${FLAG}.land`] = maskURL(mask, paintedNow().mw, paintedNow().mh);
  if (!Object.keys(up).length) { setDraft(null); return repaint(); }
  if (remember) { undo.push({ scene: scene.id, cells: { ...own }, land: f.land ?? null }); if (undo.length > 40) undo.shift(); }
  setDraft({ pieces: list.map(p => [...p]), mask: mask ?? draft?.mask ?? null }); repaint();
  up[`flags.${MODULE_ID}.${FLAG}.rev`] = (f.rev ?? 0) + 1;
  await scene.update(up); setDraft(null); await repaint(); emit();
}
export async function undoPaint() {
  const u = undo.pop(), scene = canvas.scene, f = paintedOf(scene);
  if (u?.places && u.scene === scene.id) { await saveAtlas(a => { a.places = u.places; }, scene); return emit(); }
  if (u?.strokes && u.scene === scene.id && f) { await saveAtlas(a => { a.strokes = u.strokes; }, scene); await scene.update({ [`flags.${MODULE_ID}.${FLAG}.gone`]: u.gone }); drawFrame(); return emit(); }
  if (u && "soil" in u && u.scene === scene.id && f) { await scene.update({ [`flags.${MODULE_ID}.${FLAG}.soil`]: u.soil, [`flags.${MODULE_ID}.${FLAG}.rev`]: (f.rev ?? 0) + 1 }); return emit(); }
  if (!u || u.scene !== scene.id || !f) return ui.notifications.info("Nothing to undo.");
  const up = { [`flags.${MODULE_ID}.${FLAG}.land`]: u.land, [`flags.${MODULE_ID}.${FLAG}.rev`]: (f.rev ?? 0) + 1 };
  const base = regionOf(scene) ? await loadBase(f.base) : null; for (const k of new Set([...Object.keys(f.cells ?? {}), ...Object.keys(u.cells)])) { up[`flags.${MODULE_ID}.${FLAG}.cells.${k}`] = u.cells[k] ?? null; if (base) up[`flags.${MODULE_ID}.${FLAG}.made.${k}`] = u.cells[k] ? pack1(madeHere(unpack1(u.cells[k]), base.cells[k] ?? [])) || null : null; }
  pick(null); await scene.update(up); emit();
}

/* ---------------------------------------------------------------- the ground */
export const SOILS = { meadow: ["Meadow", 140, 160, 78], dry: ["Dry grass", 170, 160, 96], desert: ["Desert", 228, 196, 134], snow: ["Snow", 205, 214, 224], swamp: ["Swamp", 92, 106, 70], rock: ["Bare rock", 142, 132, 118], burnt: ["Scorched", 86, 74, 64], original: ["As it was", 0, 0, 0] };
/** One touch of the brush: a cluster of soft, slightly different patches, so an edge is never a circle. */
function dab(s, q) {
  const k = s.c.width / units[0], R = brushNow() * k, x = s.c.getContext("2d"), [, r, g, b] = SOILS[painter.soil], old = s.alt || painter.soil === "original";
  for (let i = 0; i < 7; i++) {
    const a = Math.random() * 6.283, d = i ? R * (.25 + Math.random() * .42) : 0, cx = q.x * k + Math.cos(a) * d, cy = q.y * k + Math.sin(a) * d, rr = R * (i ? .30 + Math.random() * .28 : .72), n = (Math.random() - .5) * 13, f = x.createRadialGradient(cx, cy, 0, cx, cy, rr);
    if (old) { x.save(); x.globalAlpha = .5; x.beginPath(); x.arc(cx, cy, rr, 0, 7); x.clip(); x.drawImage(s.base, 0, 0); x.restore(); continue; }
    const col = `${r + n},${g + n},${b + n * .7}`; f.addColorStop(0, `rgba(${col},.55)`); f.addColorStop(.6, `rgba(${col},.32)`); f.addColorStop(1, `rgba(${col},0)`); x.fillStyle = f; x.beginPath(); x.arc(cx, cy, rr, 0, 7); x.fill();
  }
  const m = brushNow() + 6, bx = [q.x - m, q.y - m, q.x + m, q.y + m]; s.box = s.box ? [Math.min(s.box[0], bx[0]), Math.min(s.box[1], bx[1]), Math.max(s.box[2], bx[2]), Math.max(s.box[3], bx[3])] : bx; s.last = bx;
}
async function commitSoil(s) {
  const scene = canvas.scene, f = paintedOf(scene); let url = s.c.toDataURL("image/webp", .92); if (!url.startsWith("data:image/webp")) url = s.c.toDataURL("image/jpeg", .92);
  undo.push({ scene: scene.id, soil: f.soil ?? null }); if (undo.length > 40) undo.shift();
  await scene.update({ [`flags.${MODULE_ID}.${FLAG}.soil`]: url, [`flags.${MODULE_ID}.${FLAG}.rev`]: (f.rev ?? 0) + 1 }); setDraft(null); await repaint(); emit();
}

/* ---------------------------------------------------------------- cliffs */
const rememberLines = () => { undo.push({ scene: canvas.scene.id, strokes: structuredClone(atlasOf().strokes), gone: [...(paintedOf().gone ?? [])] }); if (undo.length > 40) undo.shift(); };
async function addCliff(path, flip) {
  const uv = simplify(path.flatMap(p => [p.x / units[0], p.y / units[1]]), .7 / units[0]).map(n => +n.toFixed(5)); if (uv.length < 6) return ui.notifications.info("Draw a longer line for the cliff to follow.");
  const id = newId(); rememberLines(); await saveAtlas(a => { a.strokes.push({ id, kind: "cliff", h: Math.max(3, Math.round(16 * painter.size / 100 / closeness())), flip, pts: uv }); }, canvas.scene); pickLine(id);       // it stays chosen: its shape can be put right at once
}
/** Cliffs the eraser passed over. Those the map came with are only marked as gone, so undo can bring them back. */
async function rubCliffs(path) {
  const scene = canvas.scene, b = await loadBase(paintedOf(scene).base), R = brushNow(), hits = cliffsOf(scene, b).filter(s => { for (let i = 0; i < s.pts.length; i += 2) { const x = s.pts[i] * units[0], y = s.pts[i + 1] * units[1]; if (path.some(q => Math.hypot(q.x - x, q.y - y - (s.h ?? 16) * .4) < R)) return true; } return false; });
  if (!hits.length) return 0; rememberLines(); await dropLines(hits.map(s => s.id)); return hits.length;
}
/** A line leaves the map. Cliffs the map came with are only marked as gone. */
async function dropLines(ids, instead = null) {
  const scene = canvas.scene, out = new Set(ids), gone = paintedOf(scene).gone ?? [], base = (B?.cliffs ?? []).filter(c => out.has(c.id) && !gone.includes(c.id)).map(c => c.id);
  await saveAtlas(a => { const i = a.strokes.findIndex(s => out.has(s.id)); a.strokes = a.strokes.filter(s => !out.has(s.id)); if (instead) a.strokes.splice(i < 0 ? a.strokes.length : i, 0, instead); }, scene);
  if (base.length) await scene.update({ [`flags.${MODULE_ID}.${FLAG}.gone`]: [...gone, ...base] });
}

/* ---------------------------------------------------------------- cliffs that are already there (roads and rivers: apps/stroke-points.js) */
const linesNow = () => [...cliffsOf(canvas.scene, B ?? {}).map(s => ({ ...s, kind: "cliff" }))];
export const pickedLine = () => painter.line && B ? linesNow().find(s => s.id === painter.line) ?? null : null;
export function pickLine(id) { painter.picked = null; painter.names = []; painter.line = id; shape = null; drawFrame(); emit(); }
const spots = (s) => { const out = []; for (let i = 0; i < s.pts.length; i += 2) out.push([s.pts[i] * units[0], s.pts[i + 1] * units[1]]); return out; };
/** The same line with a point every few units, so that a pull bends it instead of breaking it. */
const supple = (s) => { const raw = spots(s), out = [raw[0]]; for (let i = 1; i < raw.length; i++) { const [ax, ay] = raw[i - 1], [bx, by] = raw[i], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 4)); for (let k = 1; k <= n; k++) out.push([ax + (bx - ax) * k / n, ay + (by - ay) * k / n]); } return out; };
/** Which line runs under a point. A cliff is taken by its wall as well, which hangs below its edge. */
function lineAt(q, only = null) {
  let best = null, near = 1e9; const px = 7 / canvas.stage.scale.x / unitPx();
  for (const s of linesNow()) {
    if (only && s.kind !== only) continue; const pts = spots(s), H = s.kind === "cliff" ? (s.h ?? 16) * .85 : 0, reach = Math.max(px, s.kind === "cliff" ? 3 : (s.w ?? 2) * 1.2);
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i], dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((q.x - ax) * dx + (q.y - ay) * dy) / (dx * dx + dy * dy || 1)));
      let d = Math.hypot(q.x - ax - dx * t, q.y - ay - dy * t); if (H && q.x > Math.min(ax, bx) - 1 && q.x < Math.max(ax, bx) + 1) { const k = Math.abs(dx) < .01 ? 0 : Math.max(0, Math.min(1, (q.x - ax) / dx)), under = q.y - ay - dy * k; if (under > 0 && under < H) d = Math.min(d, reach * .6); }
      if (d < reach && d < near) { near = d; best = s; }
    }
  }
  return best;
}
/** A handful of handles, evenly along the line; each pulls the stretch between its neighbours. */
function handlesOf(pts) {
  const run = [0]; for (let i = 1; i < pts.length; i++) run.push(run[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const len = run.at(-1), n = Math.max(2, Math.min(14, Math.round(len / 26))), out = new Set(); for (let k = 0; k <= n; k++) { const want = len * k / n; let b = 0; for (let i = 1; i < run.length; i++) if (Math.abs(run[i] - want) < Math.abs(run[b] - want)) b = i; out.add(b); }
  return { run, at: [...out].sort((a, b) => a - b) };
}
function handleAt(q) { const s = pickedLine(); if (!s) return -1; const pts = supple(s), px = 11 / canvas.stage.scale.x / unitPx(); let best = -1, near = px; for (const i of handlesOf(pts).at) { const d = Math.hypot(pts[i][0] - q.x, pts[i][1] - q.y); if (d < near) { near = d; best = i; } } return best; }
/** For the bench: where the handles of the chosen line are, 0–1. */
export const lineHandles = () => { const s = pickedLine(); if (!s) return []; const p = supple(s); return handlesOf(p).at.map(i => [p[i][0] / units[0], p[i][1] / units[1]]); };
function pull(pts, h, dx, dy) {
  if (h < 0) return pts.map(([x, y]) => [x + dx, y + dy]);
  const { run, at } = handlesOf(pts), k = at.indexOf(h), a = run[at[k - 1] ?? h], b = run[at[k + 1] ?? h], c = run[h];
  return pts.map(([x, y], i) => { const span = run[i] < c ? c - a : b - c, d = Math.abs(run[i] - c), w = i === h ? 1 : d < span ? .5 + .5 * Math.cos(Math.PI * d / span) : 0; return [x + dx * w, y + dy * w]; });
}
/** `ch`: what changes on the chosen line; null removes it. */
export async function changeLine(ch) {
  const s = pickedLine(); if (!s) return; rememberLines(); if (!ch) painter.line = null;
  await dropLines([s.id], ch ? { ...s, ...ch } : null); shape = null; drawFrame(); emit();
}

/* ---------------------------------------------------------------- tools */
export async function setPainter(tool) {
  if (tool && (!game.user.isGM || !paintedOf())) return;
  if (tool) { P = await loadPack(); B = await loadBase(paintedOf().base); units = B.units; setCartoTool(null); }
  painter.tool = tool; if (tool !== "move") { pick(null); setSelected([]); } clearGhost(); if (el()) el().style.cursor = "";
  if (!tool && ring) { ring.destroy(); ring = null; }
  emit();
}
export function stopPainter() { painter.tool = null; painter.picked = null; painter.line = null; shape = null; draft = null; busy = null; undo = []; frame = ring = ghost = null; }
/** The pieces under a point, the front one first. What is really painted there comes before what is only near it. */
function hits(list, q) {
  const sure = [], near = [];
  for (let i = list.length - 1; i >= 0; i--) {
    const p = list[i], n = P.names[p[0]], m = P.pieces[n]; if (!m) continue;
    const w = p[3] / 10, h = w * m.r[3] / m.r[2], dx = (q.x - p[1] / 10) / w, ny = (p[2] / 10 - q.y) / h, nx = Math.abs(dx);
    if (ny < 0 || ny > .99 || nx > .495) continue;
    if (P.solid(n, dx + .5, 1 - ny)) sure.push(p); else if (ny < .97 && (m.f === "mountain" || m.f === "hill" ? nx < 0.47 * (1 - ny * 0.72) : nx < 0.44)) near.push(p);
  }
  const all = [...sure, ...near]; all.sure = sure.length; return all;
}
const hit = (list, q) => hits(list, q)[0] ?? null;
export function pick(p) { painter.picked = p ? [...p] : null; painter.name = null; painter.line = null; shape = null; drawFrame(); emit(); }
function drawFrame() {
  if (frame && !frame.destroyed) frame.destroy(); frame = null;
  const s = canvas?.ready ? pickedLine() : null;
  if (s) {
    const r = mapRect(), k = unitPx(), z = 1 / canvas.stage.scale.x, pts = shape ?? supple(s), P2 = (p) => [r.x + p[0] * k, r.y + p[1] * k]; frame = new PIXI.Graphics(); frame.eventMode = "none"; frame.zIndex = 1001;
    for (const [w, c, a] of [[5, 0x1c1512, .55], [2.2, 0xf3c27a, 1]]) { frame.lineStyle({ width: w * z, color: c, alpha: a, join: "round", cap: "round" }); pts.forEach((p, i) => frame[i ? "lineTo" : "moveTo"](...P2(p))); }
    for (const i of handlesOf(pts).at) frame.lineStyle({ width: 2 * z, color: 0x1c1512 }).beginFill(0xf6e2b4).drawCircle(...P2(pts[i]), 6 * z).endFill();
    canvas.interface.addChild(frame); return;
  }
  const p = painter.picked; if (!p || !P || !canvas?.ready) return;
  const m = P.pieces[P.names[p[0]]], r = mapRect(), k = unitPx(), w = p[3] / 10 * k, h = w * m.r[3] / m.r[2], x = r.x + p[1] / 10 * k, y = r.y + p[2] / 10 * k, z = 1 / canvas.stage.scale.x;
  frame = new PIXI.Graphics(); frame.eventMode = "none"; frame.zIndex = 1001;
  frame.lineStyle({ width: 4 * z, color: 0x1c1512, alpha: .55 }).drawRoundedRect(x - w / 2, y - h, w, h, 6 * z); frame.lineStyle({ width: 2 * z, color: 0xf3c27a }).drawRoundedRect(x - w / 2, y - h, w, h, 6 * z);
  canvas.interface.addChild(frame);
}
function boxOf(p) { const m = P.pieces[P.names[p[0]]], w = p[3] / 10, h = m ? w * m.r[3] / m.r[2] : w; return [p[1] / 10 - w / 2, p[2] / 10 - h, p[1] / 10 + w / 2, p[2] / 10]; }
const meet = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
/**
 * Where a piece belongs when it does not simply go by its foot. "behind": behind every town it touches (or, with
 * no town there, behind all it touches); "front": the other way round. `far`: past everything, town or not.
 */
function tuck(list, p, how, far = false) {
  const flat = p.slice(0, 5); if (how === "auto") return flat;
  const b = boxOf(flat), near = [...list, ...townsOf()].filter(q => q !== p && P.names[q[0]] !== "canyon" && meet(b, boxOf(q))), towns = near.filter(q => family(q) === "town"), past = towns.length && !far ? towns : near; if (!past.length) return flat;
  const d = depthOf(P, flat), all = past.map(q => depthOf(P, q)), to = how === "front" ? Math.max(d, Math.max(...all) + 1) : Math.min(d, Math.min(...all) - 1), push = how === "front" ? Math.ceil(to - d) : Math.floor(to - d);
  return push ? [...flat, push] : flat;
}
const stance = (p) => (p[5] ?? 0) < 0 ? "behind" : (p[5] ?? 0) > 0 ? "front" : "auto";
/** The chosen piece goes behind the town it touches, in one step; asked again, behind everything there. */
export async function shiftPicked(front) {
  const old = painter.picked; if (!old) return; const list = (await piecesOf()).sort(byDepth(P)), i = list.findIndex(p => p.join() === old.join()); if (i < 0) return pick(null);
  const me = list[i], b = boxOf(me), how = front ? "front" : "behind", d = depthOf(P, me), past = (q) => front ? depthOf(P, q) > d : depthOf(P, q) < d;
  const left = [...list, ...townsOf()].filter(q => q !== me && P.names[q[0]] !== "canyon" && meet(b, boxOf(q)) && past(q)); if (!left.length) return ui.notifications.info(front ? "Nothing stands in front of it." : "Nothing stands behind it.");
  const next = tuck(list, me, how, !left.some(q => family(q) === "town")); list[i] = next; pick(next); await commit(list);
}
function clearGhost() { if (ghost && !ghost.destroyed) ghost.destroy({ children: true }); ghost = null; }
function showGhost(p, alpha = 1) {
  clearGhost(); if (!P) return; ghost = new PIXI.Container(); ghost.eventMode = "none"; ghost.zIndex = 1000; const r = mapRect(); ghost.position.set(r.x, r.y); ghost.scale.set(unitPx() / SCALE); ghost.alpha = alpha;
  const sh = spriteOf(P, p, true), s = spriteOf(P, p); if (!s) return; sh.alpha = .42; ghost.addChild(sh, s);
  // whatever stands in front of it is drawn over it again, so it slips behind as it will when let go
  const b = boxOf(p), d = depthOf(P, p); for (const q of (busy?.list ?? paintedNow()?.list ?? [])) if (q !== busy?.piece && depthOf(P, q) > d && meet(b, boxOf(q))) { const t = spriteOf(P, q); if (t) ghost.addChild(t); }
 canvas.interface.addChild(ghost);
}
function drawRing(q, color = 0xf3c27a) {
  if (!ring || ring.destroyed) { ring = new PIXI.Graphics(); ring.eventMode = "none"; ring.zIndex = 1002; canvas.interface.addChild(ring); }
  const r = mapRect(), k = unitPx(), z = 1 / canvas.stage.scale.x; ring.clear(); if (!q) return;
  ring.lineStyle({ width: 3.5 * z, color: 0x1c1512, alpha: .5 }).drawCircle(r.x + q.x * k, r.y + q.y * k, brushNow() * k); ring.lineStyle({ width: 1.8 * z, color }).drawCircle(r.x + q.x * k, r.y + q.y * k, brushNow() * k);
}
const newPiece = (n, x, y, w) => [P.names.indexOf(n), Math.round(x * 10), Math.round(y * 10), Math.round(w * 10), 0];
const width = (n) => P.pieces[n].w * painter.size / 100 / closeness();
const onLand = (x, y) => { const l = paintedNow(), m = draft?.mask ?? l?.mask, i = l ? Math.floor(y * l.mk) * l.mw + Math.floor(x * l.mk) : 0; return x >= 0 && y >= 0 && x < units[0] && y < units[1] && (!m || m[i] > 0.5); };
const any = (a) => a[Math.floor(Math.random() * a.length)];

const TREES = { pine: ["pine1", "pine2", "pine2", "pine3"], broad: ["oak1", "oak2", "oak3"], mixed: ["pine1", "pine2", "oak1", "oak2", "oak3", "pine2"] }, WOODS = { pine: ["pinewood1", "pinewood2"], broad: ["oakwood1", "oakwood2"], mixed: ["mixedwood", "pinewood2", "oakwood1"] };
const JUNGLE = ["jungle1", "jungle2", "jungle3", "jungle5", "jungle7", "jungle8", "jungle9", "jungle10", "jungle12"], SAVANNA = ["acacia1", "acacia2", "acacia3", "acacia1", "acacia3", "baobab1", "baobab2", "baobab3", "thorntree", "thornbush1", "thornbush2"];
/** Trees come up under the brush, as close as a forest allows, never in the sea or on a town. */
function grow(list, q) {
  const R = brushNow(), c = 1 / closeness(), near = [...list, ...townsOf()].filter(p => Math.abs(p[1] / 10 - q.x) < R + 60 && Math.abs(p[2] / 10 - q.y) < R + 60), towns = near.filter(p => family(p) === "town"), trees = near.filter(p => ["tree", "wood"].includes(family(p)));
  const free = (x, y, dx, dy, _a = dx *= c, _b = dy *= c) => onLand(x, y) && !towns.some(t => Math.abs(t[1] / 10 - x) < t[3] / 20 + 3 * c && t[2] / 10 - y < t[3] / 14 && t[2] / 10 - y > -5 * c)
    && !trees.some(t => { const big = family(t) === "wood", w = t[3] / 10; const ex = big ? w * .46 + dx * .5 : dx, ey = big ? w * .24 + dy * .5 : dy, cy = t[2] / 10 - (big ? w * .2 : 0); return ((t[1] / 10 - x) / ex) ** 2 + ((cy - y) / ey) ** 2 < 1; });
  let n = 0; const spot = () => { const a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * R; return [q.x + Math.cos(a) * r, q.y + Math.sin(a) * r]; };
  // a jungle is nothing but thickets, a savanna lone trees with room between them
  if (painter.trees === "jungle" || painter.trees === "savanna") {
    const wide = painter.trees === "savanna"; for (let i = 0; i < 8 + R / c * .3; i++) { const [x, y] = spot(); if (!free(x, y, wide ? 27 : 20, wide ? 19 : 11)) continue; const k = any(wide ? SAVANNA : JUNGLE), p = newPiece(k, x, y, P.pieces[k].w * c * (.84 + Math.random() * .28)); list.push(p); trees.push(p); n++; if (!wide && R < 24 * c) break; }
    return n;
  }
  if (R >= 24 * c) for (let i = 0; i < 6; i++) { const [x, y] = spot(); if (Math.hypot(x - q.x, y - q.y) > R - 14 * c || !free(x, y, 24, 12)) continue; const p = newPiece(any(WOODS[painter.trees]), x, y + 9 * c, (40 + Math.random() * 9) * c); list.push(p); trees.push(p); n++; }
  for (let i = 0; i < 6 + R / c * .5; i++) { const [x, y] = spot(); if (!free(x, y, 7.6, 5.2)) continue; const k = any(TREES[painter.trees]), p = newPiece(k, x, y, P.pieces[k].w * c * (.88 + Math.random() * .24)); list.push(p); trees.push(p); n++; }
  return n;
}
function rub(list, q) { const R = brushNow(), keep = list.filter(p => { const w = p[3] / 10, m = P.pieces[P.names[p[0]]], h = m ? w * m.r[3] / m.r[2] : w; return Math.hypot(p[1] / 10 - q.x, p[2] / 10 - h * .3 - q.y) > R; }); const n = list.length - keep.length; if (n) { list.length = 0; list.push(...keep); } return n; }
/** A stroke becomes a chain of mountains: peaks along the line, ridges filling in behind them. */
function range(path) {
  const out = [], S = painter.size / 100 / closeness(), gap = 30 * S; let left = 0, last = null, i = 0;
  for (let k = 1; k < path.length; k++) {
    let [a, b] = [path[k - 1], path[k]], d = Math.hypot(b.x - a.x, b.y - a.y), t = 0;
    while (d - t >= left) { t += left; left = gap; const x = a.x + (b.x - a.x) * t / d, y = a.y + (b.y - a.y) * t / d; let n; do n = any(["peak1", "peak2", "peak3", "peak4", "peak5", "peak6"]); while (n === last); last = n;
      const j = () => (Math.random() - .5) * 9 * S; if (i % 2) out.push(newPiece(any(["ridge1", "ridge2", "ridge3"]), x + j() * 1.6, y - 7 * S + j(), P.pieces.ridge1.w * S * (.8 + Math.random() * .25)));
      out.push(newPiece(n, x + j(), y + 14 * S + j(), P.pieces[n].w * S * (.72 + Math.random() * .35))); i++; }
    left -= d - t;
  }
  return out;
}
function coast(mask, q, add) {
  const { mk, mw: W, mh: H } = paintedNow(), R = brushNow() * mk; q = { x: q.x * mk, y: q.y * mk }; const x0 = Math.max(0, Math.floor(q.x - R)), x1 = Math.min(W - 1, Math.ceil(q.x + R)), y0 = Math.max(0, Math.floor(q.y - R)), y1 = Math.min(H - 1, Math.ceil(q.y + R));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const a = Math.atan2(y - q.y, x - q.x), r = R * (.93 + .05 * Math.sin(a * 5 + q.x * .11 / mk) + .035 * Math.sin(a * 9 + q.y * .13 / mk)); if (Math.hypot(x - q.x, y - q.y) < r) mask[y * W + x] = add ? 1 : 0; }
}

/* ---------------------------------------------------------------- names */
const placesNow = () => atlasOf().places;
const rememberNames = () => { undo.push({ scene: canvas.scene.id, places: structuredClone(placesNow()) }); if (undo.length > 40) undo.shift(); };
export const pickedName = () => painter.name ? placesNow().find(p => p.id === painter.name) ?? null : null;
export const pickedNames = () => { const all = placesNow(); return painter.names.map(id => all.find(p => p.id === id)).filter(Boolean); };
export function pickNames(which) { painter.picked = null; painter.line = null; drawFrame(); painter.names = which === "all" ? placesNow().filter(p => isText(p.type)).map(p => p.id) : []; emit(); }
/** `ch`: what changes, or a function of each name; null removes them. */
export async function changeName(ch) {
  const ids = new Set(painter.names); if (!ids.size) return; rememberNames(); if (!ch) painter.names = [];
  await saveAtlas(a => { if (!ch) a.places = a.places.filter(p => !ids.has(p.id)); else for (const p of a.places) if (ids.has(p.id)) Object.assign(p, typeof ch === "function" ? ch(p) : ch); }, canvas.scene); emit();
}
export const tryName = (ch) => { for (const p of pickedNames()) previewPlace(p.id, typeof ch === "function" ? ch(p) : ch); };

/* ---------------------------------------------------------------- what the panel does with the chosen piece */
export async function changePicked(fn) {
  const old = painter.picked; if (!old) return; const list = await piecesOf(), i = list.findIndex(p => p.join() === old.join()); if (i < 0) return pick(null);
  const next = fn([...list[i]]); if (next) list[i] = next; else list.splice(i, 1);
  pick(next); await commit(list);
}

/* ---------------------------------------------------------------- pointer */
export function registerPainter() {
  const swallow = (e) => { e.stopPropagation(); e.stopImmediatePropagation(); e.preventDefault(); }, on = (e) => painter.tool && canvas?.ready && e.target === el();
  window.addEventListener("pointerdown", async (e) => {
    if (!on(e) || e.button !== 0 || !paintedOf()) return; swallow(e); if (busy) return;
    if (painter.line && ["move", "cliff"].includes(painter.tool)) {          // a handle of the chosen line comes before anything else
      const q = at(e), h = handleAt(q); if (h >= 0) { const s = pickedLine(); busy = { tool: "line", s, from: supple(s), h, q, moved: false }; return; }
    }
    const q = at(e), me = busy = { q, tool: painter.tool, alt: e.altKey, path: [q], moved: false, up: false };
    const list = await piecesOf(); if (busy !== me) return; list.sort(byDepth(P)); me.list = list;
    if (me.tool === "move" && !hits(list, q).sure) {
      const s = lineAt(q); if (s) { if (painter.line !== s.id) pickLine(s.id); busy = { tool: "line", s, from: spots(s), h: -1, q, moved: false, copy: e.altKey }; if (me.up) finish(busy); return; }
    }
    if (me.tool === "move") { const st = hits(list, q), was = painter.picked?.join(), had = st.find(p => p.join() === was), p = had ?? st[0] ?? null; me.piece = p; if (!p && hits(townsOf(), q).sure) ui.notifications.info("Towns and names are the Cartographer's: use its Places tool."); if (had && st.length > 1) me.beneath = st[(st.indexOf(had) + 1) % st.length]; pick(p); if (!p) busy = null; }
    else if (me.tool === "place") { list.push(tuck(list, newPiece(painter.piece, q.x, q.y, width(painter.piece)), e.shiftKey ? "behind" : painter.layer)); busy = null; clearGhost(); await commit(list); return; }
    else if (me.tool === "forest") { me.n = me.alt ? rubTrees(list, q) : grow(list, q); setDraft({ pieces: list }); repaint(); }
    else if (me.tool === "erase") { me.n = rub(list, q); if (me.n) { setDraft({ pieces: list }); repaint(); } }
    else if (me.tool === "land" || me.tool === "sea") { const m = paintedNow()?.mask; if (!m) { busy = null; return; } me.mask = Float32Array.from(m); coast(me.mask, q, (me.tool === "land") !== me.alt); setDraft({ pieces: list, mask: me.mask }, true); repaint(); }
    else if (me.tool === "soil") {
      const f = paintedOf(), b = await loadBase(f.base), img = b.groundTex.baseTexture.resource.source, now = f.soil ? await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = f.soil; }) : img; if (busy !== me) return;
      me.soil = { c: soilCanvas(now, units), base: soilCanvas(img, units), alt: me.alt, box: null }; me.path = [q]; dab(me.soil, q); setDraft({ pieces: list, soil: { canvas: me.soil.c, box: me.soil.box, stamp: ++stamp } }); repaint();
    }
    if (me.up) finish(me);
  }, { capture: true });
  const rubTrees = (list, q) => { const R = brushNow(), keep = list.filter(p => !["tree", "wood"].includes(family(p)) || Math.hypot(p[1] / 10 - q.x, p[2] / 10 - 5 - q.y) > R), n = list.length - keep.length; list.length = 0; list.push(...keep); return n; };
  window.addEventListener("pointermove", (e) => {
    if (!painter.tool || !canvas?.ready || !P) return; const q = at(e), over = e.target === el(), b = busy;
    if (["forest", "erase", "land", "sea", "soil"].includes(painter.tool)) drawRing(over || b ? q : null, painter.tool === "erase" ? 0xe0634c : painter.tool === "sea" ? 0x7fc0d6 : 0xf3c27a); else if (ring && !ring.destroyed) ring.clear();
    if (painter.tool === "place" && !b) { if (over) showGhost(tuck(paintedNow()?.list ?? [], newPiece(painter.piece, q.x, q.y, width(painter.piece)), e.shiftKey ? "behind" : painter.layer), .85); else clearGhost(); }
    if (painter.tool === "move" && !b && over) el().style.cursor = handleAt(q) >= 0 ? "move" : hit((paintedNow()?.list ?? []).filter(p => family(p) !== "town" && family(p) !== "rot"), q) || lineAt(q) ? "grab" : "";
    if (painter.tool === "cliff" && !b && over) el().style.cursor = handleAt(q) >= 0 ? "move" : "crosshair";
    if (b?.tool === "line") {
      swallow(e); if (!b.moved && Math.hypot(q.x - b.q.x, q.y - b.q.y) * unitPx() * canvas.stage.scale.x < 3) return; b.moved = true; shape = pull(b.from, b.h, q.x - b.q.x, q.y - b.q.y); drawFrame(); return;
    }
    if (b?.tool === "name") {
      swallow(e); const pt = canvas.canvasCoordinatesFromClient({ x: e.clientX, y: e.clientY }), r = mapRect(), du = (pt.x - b.from.x) / r.width, dv = (pt.y - b.from.y) / r.height;
      if (!b.moved && Math.hypot(pt.x - b.from.x, pt.y - b.from.y) * canvas.stage.scale.x < 3) return; b.moved = true; b.to = { u: +(b.name.u + du).toFixed(5), v: +(b.name.v + dv).toFixed(5) }; if (b.all.length > 1) { b.shift = [du, dv]; for (const p of b.all) nudge(p.id, fromUV(p.u + du, p.v + dv)); } else previewPlace(b.name.id, b.to); return;
    }
    if (!b?.list) return; swallow(e);
    if (b.tool === "move" && b.piece) {
      if (!b.moved && Math.hypot(q.x - b.q.x, q.y - b.q.y) < 1.2) return;
      if (!b.moved) { b.moved = true; b.from = [...b.piece]; if (!b.alt) { setDraft({ pieces: b.list.filter(p => p !== b.piece) }); repaint(); } }
      b.next = [b.from[0], Math.round(b.from[1] + (q.x - b.q.x) * 10), Math.round(b.from[2] + (q.y - b.q.y) * 10), ...b.from.slice(3, 5)]; b.next = tuck(b.list.filter(p => p !== b.piece), b.next, e.shiftKey ? "behind" : stance(b.from)); showGhost(b.next); painter.picked = b.next; drawFrame(); return;
    }
    const last = b.path.at(-1), step = b.tool === "range" || b.tool === "cliff" ? 3 / closeness() : brushNow() * .3; if (Math.hypot(q.x - last.x, q.y - last.y) < step) return; b.path.push(q);
    if (b.tool === "forest") { b.n += b.alt ? rubTrees(b.list, q) : grow(b.list, q); setDraft({ pieces: b.list }); repaint(); }
    if (b.tool === "soil" && b.soil) { const d = Math.hypot(q.x - last.x, q.y - last.y), n = Math.ceil(d / (brushNow() * .35)); for (let i = 1; i <= n; i++) dab(b.soil, { x: last.x + (q.x - last.x) * i / n, y: last.y + (q.y - last.y) * i / n }); setDraft({ pieces: b.list, soil: { canvas: b.soil.c, box: b.soil.box, stamp: ++stamp } }); repaint(); }
    if (b.tool === "erase") { const n = rub(b.list, q); b.n += n; if (n) { setDraft({ pieces: b.list }); repaint(); } }
    if (b.tool === "land" || b.tool === "sea") { const d = Math.hypot(q.x - last.x, q.y - last.y), n = Math.ceil(d / (brushNow() * .3)); for (let i = 1; i <= n; i++) coast(b.mask, { x: last.x + (q.x - last.x) * i / n, y: last.y + (q.y - last.y) * i / n }, (b.tool === "land") !== b.alt); setDraft({ pieces: b.list, mask: b.mask }, true); repaint(); }
    if (b.tool === "range" || b.tool === "cliff") { const r = mapRect(), k = unitPx(); if (!ring || ring.destroyed) drawRing(null); ring.clear(); ring.lineStyle({ width: 5 / canvas.stage.scale.x, color: 0xf3c27a, alpha: .9 }); b.path.forEach((p, i) => ring[i ? "lineTo" : "moveTo"](r.x + p.x * k, r.y + p.y * k)); }
  }, { capture: true });
  async function finish(b) {
    busy = null; ring?.destroyed || ring?.clear();
    if (b.tool === "line") {
      if (!b.moved || !shape) return; let pts = shape.flatMap(([x, y]) => [x / units[0], y / units[1]]); if (b.h >= 0) pts = simplify(pts, .35 / units[0]); pts = pts.map(n => +n.toFixed(5));
      if (!b.copy) return changeLine({ pts });
      const id = newId(); rememberLines(); await saveAtlas(a => { a.strokes.push({ ...b.s, id, pts }); }, canvas.scene); return pickLine(id);
    }
    if (b.tool === "name") {
      if (!b.moved) { if (b.only) { painter.name = b.name.id; emit(); } return; }
      if (b.all.length > 1) return changeName(p => ({ u: +(p.u + b.shift[0]).toFixed(5), v: +(p.v + b.shift[1]).toFixed(5) }));
      if (!b.copy) return changeName(b.to);
      rememberNames(); const id = newId(); painter.name = id; await saveAtlas(a => { a.places.push({ ...b.name, ...b.to, id, link: null }); }, canvas.scene); return emit();
    }
    if (b.tool === "move") { if (!b.moved) return void (b.beneath && pick(b.beneath)); const list = b.alt ? [...b.list, b.next] : b.list.map(p => p === b.piece ? b.next : p); await commit(list); clearGhost(); pick(b.next); return; }
    if (b.tool === "cliff") { const old = b.path.length < 3 ? lineAt(b.q, "cliff") : null; return old ? pickLine(old.id) : b.path.length < 3 && painter.line ? pickLine(null) : addCliff(b.path, b.alt); }
    if (b.tool === "erase") await rubCliffs(b.path);
    if (b.tool === "range") { const add = range(b.path); if (!add.length) return ui.notifications.info("Draw a longer line for the mountains to follow."); await commit([...b.list, ...add]); return; }
    if (b.tool === "soil") return b.soil ? commitSoil(b.soil) : setDraft(null);
    if (b.tool === "land" || b.tool === "sea") return commit(b.list, b.mask);
    if (b.n) return commit(b.list); setDraft(null);
  }
  window.addEventListener("pointerup", (e) => { const b = busy; if (!b || e.button !== 0) return; swallow(e); if (b.tool === "name" || b.tool === "line") return finish(b); if (!b.list) { b.up = true; return; } finish(b); }, { capture: true });
  window.addEventListener("keydown", (e) => {
    if (!painter.tool || e.target?.matches?.("input, textarea, select, [contenteditable]")) return;
    if ((e.key === "Delete" || e.key === "Backspace") && painter.name) { swallow(e); changeName(null); }
    else if ((e.key === "Delete" || e.key === "Backspace") && painter.line) { swallow(e); changeLine(null); }
    else if ((e.key === "Delete" || e.key === "Backspace") && painter.picked) { swallow(e); changePicked(() => null); }
    else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") { swallow(e); undoPaint(); }
    else if (e.key === "Escape") { swallow(e); if (painter.picked || painter.name || painter.line) pick(null); else setPainter(null); }
  }, { capture: true });
  Hooks.on("canvasPan", () => { if (painter.picked || painter.line) drawFrame(); });
}
