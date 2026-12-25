/**
 * The trail: where the party has been, session by session, drawn as a dotted line of ink on the world map.
 * It follows a token the GM chooses (on the world map or on any of its area maps), or is drawn by clicking.
 * Scene flag on the world map `trail`: { pts: [[u, v, day, session]], hidden }. The token wears `trail: true`.
 */
import { MODULE_ID, FLAGS } from "./constants.js";
import { today, realDay, worldOf, toArea, toWorldUV, fromUV, mapRect } from "./atlas.js";
import { homeScene, dateOf } from "./chronicle.js";
import { takeStage, fitName } from "./moments.js";
import { sessionNow } from "./recap.js";

export const trailOf = (scene = homeScene()) => ({ pts: [], hidden: false, ...(scene?.getFlag?.(MODULE_ID, "trail") ?? {}) });
const put = (scene, ch) => scene.update({ [`flags.${MODULE_ID}.trail`]: { ...trailOf(scene), ...ch } });
const master = () => game.user.isGM && (game.users.activeGM?.isSelf ?? game.users.activeGM?.id === game.user.id);
const NEAR = 0.003;

/* ---------------------------------------------------------------- walking it */
let queue = Promise.resolve();
export function addPoint(scene, at) {
  return queue = queue.then(async () => {
    const t = trailOf(scene), last = t.pts.at(-1), n = sessionNow()?.n ?? 1; if (last && last[3] === n && Math.hypot(last[0] - at.u, last[1] - at.v) < NEAR) return;
    await put(scene, { pts: [...t.pts, [+at.u.toFixed(4), +at.v.toFixed(4), realDay(), n]].slice(-6000) });
  }).catch(err => console.warn(`${MODULE_ID} | trail`, err));
}
export const undoPoint = (scene) => { const t = trailOf(scene); return t.pts.length ? put(scene, { pts: t.pts.slice(0, -1) }) : null; };
export const clearSession = (scene, n) => put(scene, { pts: trailOf(scene).pts.filter(p => p[3] !== n) });
export const showTrail = (scene, on) => put(scene, { hidden: !on });
const follows = (doc) => !!(doc?.getFlag?.(MODULE_ID, "trail") || doc?.getFlag?.(MODULE_ID, FLAGS.party));
export const followed = () => [...(canvas.scene?.tokens ?? [])].find(follows) ?? null;
/** Where a token stands, on the world map; null if its scene is no map of this land. */
function spotOf(doc) {
  const s = doc.parent, w = worldOf(s), d = s.dimensions, g = s.grid?.size ?? 100; if (!d || (!w && s.getFlag(MODULE_ID, "mapRole") === "none")) return null;
  const u = (doc.x + (doc.width ?? 1) * g / 2 - d.sceneX) / d.sceneWidth, v = (doc.y + (doc.height ?? 1) * g / 2 - d.sceneY) / d.sceneHeight; if (!(u >= 0 && v >= 0 && u <= 1 && v <= 1)) return null;
  return { scene: w?.scene ?? s, ...(w ? toWorldUV(w.area, u, v) : { u, v }) };
}
export async function followToken(doc) {
  const old = followed(); if (old) await old.update({ [`flags.${MODULE_ID}.trail`]: false }); if (!doc || old?.id === doc.id) return;
  await doc.update({ [`flags.${MODULE_ID}.trail`]: true }); const q = spotOf(doc); if (q) await addPoint(q.scene, q);
}

/* ---------------------------------------------------------------- drawing it */
let box = null, growing = null;
const INK = 0x5b3a22, EMBER = 0xb3402a;
/** A soft curve through the points, cut into dashes of even length: [x0, y0, x1, y1]. */
function dashes(pts, on, off) {
  const line = [], P = (i) => pts[Math.max(0, Math.min(pts.length - 1, i))];
  for (let i = 0; i < pts.length - 1; i++) {
    const [a, b, c, d] = [P(i - 1), P(i), P(i + 1), P(i + 2)], n = Math.max(2, Math.min(24, Math.ceil(Math.hypot(c.x - b.x, c.y - b.y) / on * 1.5)));
    for (let k = 0; k < n; k++) { const t = k / n, t2 = t * t, t3 = t2 * t, f = (q) => .5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t2 + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t3); line.push({ x: f("x"), y: f("y") }); }
  }
  if (pts.length) line.push(P(pts.length - 1));
  const out = []; let left = on, pen = true, cur = [];
  for (let i = 0; i < line.length - 1; i++) {
    let a = line[i]; const b = line[i + 1]; let len = Math.hypot(b.x - a.x, b.y - a.y); if (pen && !cur.length) cur = [a];
    while (len > left) { const k = left / len, m = { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }; if (pen) { cur.push(m); out.push(cur); cur = []; } len -= left; a = m; pen = !pen; left = pen ? on : off; if (pen) cur = [a]; }
    left -= len; if (pen) cur.push(b);
  }
  if (pen && cur.length > 1) out.push(cur); return out;
}
/** The sessions on this screen, each with its dashes, oldest first. */
function legs(scene) {
  const t = trailOf(scene), A = canvas.scene.id === scene.id ? null : worldOf()?.area, u = mapRect().width / 100, by = new Map(), now = today(); let prev = null;
  for (const p of t.pts) { if (p[2] > now) break; if (!by.has(p[3])) by.set(p[3], { n: p[3], from: p[2], pts: prev ? [prev] : [] }); const q = A ? toArea(A, p[0], p[1]) : { u: p[0], v: p[1] }, at = fromUV(q.u, q.v), L = by.get(p[3]); L.pts.push(at); L.to = p[2]; prev = at; }
  return [...by.values()].map(L => ({ ...L, bits: dashes(L.pts, u * .72, u * .5) }));
}
const strokeBits = (g, bits, color, w) => { for (const [ww, c, a] of [[w * 1.75, 0xf3e6c8, .7], [w, color, 1]]) { g.lineStyle({ width: ww, color: c, alpha: a, cap: "round", join: "round" }); for (const b of bits) { g.moveTo(b[0].x, b[0].y); for (const p of b.slice(1)) g.lineTo(p.x, p.y); } } };
function seal(n, at, color, u) {
  const c = new PIXI.Container(), g = new PIXI.Graphics(); g.lineStyle({ width: u * .1, color }).beginFill(0xf3e6c8).drawCircle(0, 0, u * .62).endFill();
  const t = new PIXI.Text(String(n), { fontFamily: "Cinzel", fontWeight: "700", fontSize: 40, fill: color }); t.anchor.set(.5); t.scale.set(u * .78 / 40); c.addChild(g, t); c.position.set(at.x, at.y); return c;
}
export function teardownTrail() { if (growing) canvas?.app?.ticker?.remove(growing); growing = null; if (box && !box.destroyed) box.destroy({ children: true }); box = null; }
export function drawTrail() {
  if (growing) return; teardownTrail(); if (!canvas?.ready || !canvas.scene) return;
  const scene = homeScene(); if (!scene || trailOf(scene).hidden && !game.user.isGM) return;
  const all = legs(scene); if (!all.some(l => l.pts.length > 1)) return; make(trailOf(scene).hidden ? .45 : 1);
  const u = mapRect().width / 100, last = all.at(-1).n; for (const l of all) { const g = new PIXI.Graphics(); strokeBits(g, l.bits, l.n === last ? EMBER : INK, u * .24); g.alpha = l.n === last ? 1 : .7; box.addChild(g); }
  for (const l of all) if (l.n !== last && l.pts.length > 1) box.addChild(seal(l.n, l.pts.at(-1), INK, u));
}
function make(alpha = 1) {
  box = new PIXI.Container(); box.name = `${MODULE_ID}-trail`; box.eventMode = "none"; box.alpha = alpha;
  const i = canvas.interface.children.findIndex(c => c.name === `${MODULE_ID}-places`); canvas.interface.addChildAt(box, i < 0 ? canvas.interface.children.length : i);
}
/** Lets lines grow: a list of [bits, color, seconds, done?], one after the other. */
function grow(list, done) {
  teardownTrail(); make(); const u = mapRect().width / 100; let i = 0, t = 0, n = 0, g = null;
  const step = (dt) => {
    if (!box || box.destroyed) return; const L = list[i]; if (!L) { canvas.app.ticker.remove(growing); growing = null; return done?.(); }
    if (!g) { g = new PIXI.Graphics(); box.addChild(g); L.begin?.(); } t += dt / 60; if (t < (L.wait ?? 0)) return;
    const want = Math.min(L.bits.length, Math.ceil((t - (L.wait ?? 0)) / L.secs * L.bits.length)); if (want > n) { strokeBits(g, L.bits.slice(n, want), L.color, u * .24); n = want; }
    if (t > (L.wait ?? 0) + L.secs + (L.rest ?? 0)) { L.end?.(); i++; t = n = 0; g = null; }
  };
  growing = step; canvas.app.ticker.add(step);
}
/** The recap ends with the way the party walked last. */
function replayLast(scene) {
  if (canvas.scene?.id !== scene.id || trailOf(scene).hidden) return; const all = legs(scene), L = [...all].reverse().find(l => l.bits.length); if (!L) return;
  grow([{ bits: L.bits, color: EMBER, secs: 3.2, rest: .3 }], drawTrail);
  for (const l of all) if (l !== L) { const g = new PIXI.Graphics(); strokeBits(g, l.bits, INK, mapRect().width / 100 * .24); g.alpha = .7; box.addChildAt(g, 0); }
}
/** The whole journey from its first step, for everyone: every session draws its own way under its number. */
export function playJourney(scene) {
  if (canvas.scene?.id !== scene.id || !canvas.ready) return; const all = legs(scene).filter(l => l.bits.length); if (!all.length) return;
  const back = { x: canvas.stage.pivot.x, y: canvas.stage.pivot.y, scale: canvas.stage.scale.x }, r = mapRect(), u = r.width / 100;
  document.getElementById("tarlan-sandbox-moment")?.remove(); const el = document.createElement("div"); el.id = "tarlan-sandbox-moment"; el.className = "gold recap"; document.body.append(el); void el.offsetWidth; el.classList.add("on"); document.body.classList.add("ts-moment-on");
  const leave = takeStage(end); let over = false;
  const say = (a, b) => { el.querySelector(".tsm-title")?.remove(); el.classList.remove("named"); const t = document.createElement("div"); t.className = "tsm-title"; for (const [c, s] of [["tsm-over", a], ["tsm-name", b]]) if (s) t.append(fitName(Object.assign(document.createElement("div"), { className: c, textContent: s }), s)); el.append(t); void t.offsetWidth; el.classList.add("named"); };
  const look = (pts, ms) => { const xs = pts.map(p => p.x), ys = pts.map(p => p.y), w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys), whole = Math.min(innerWidth / r.width, innerHeight / r.height); canvas.animatePan({ x: (Math.max(...xs) + Math.min(...xs)) / 2, y: (Math.max(...ys) + Math.min(...ys)) / 2 + h * .12, scale: Math.max(whole, Math.min(whole * 3, innerWidth / (w * 1.7 + 1), innerHeight / (h * 2.1 + 1))), duration: ms }); };
  const pace = Math.min(1, 26 / all.length / 3.4);
  grow([...all.map((L, i) => ({ bits: L.bits, color: i === all.length - 1 ? EMBER : INK, wait: 1.2, secs: Math.max(.7, Math.min(5, L.bits.length / 14) * pace), rest: .7, begin: () => { look(L.pts, 1200); say(dateOf(L.from), `Session ${L.n}`); }, end: () => box.addChild(seal(L.n, L.pts.at(-1), INK, u)) })), { bits: [], secs: 4, begin: () => { look(all.flatMap(l => l.pts), 2200); say(null, scene.name); } }], () => end());
  function end() { if (over) return; over = true; leave(); if (growing) canvas?.app?.ticker?.remove(growing); growing = null; document.body.classList.remove("ts-moment-on"); el.classList.add("out"); setTimeout(() => el.remove(), 900); if (canvas?.ready && canvas.scene?.id === scene.id) { canvas.animatePan({ ...back, duration: 1400 }); drawTrail(); } }
}
export function registerTrail() {
  Hooks.on("updateToken", (doc, ch) => { if (!master() || !("x" in ch || "y" in ch) || !follows(doc)) return; const q = spotOf(doc); if (q) addPoint(q.scene, q); });
  Hooks.on("tarlanSandbox.recapTrail", replayLast);
}
