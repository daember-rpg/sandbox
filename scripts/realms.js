/**
 * The kingdoms: whose land it is, and how they fare. The GM clicks around a land, the coast does the rest.
 * World map flag `realms.<id>`: { name, color, emblem, text, pub, at: [u, v] of the banner, path: [[u, v]…],
 *   log: [[day, "peace" | "war" | "fallen"]…] } — the log lets the Chronicle show how it stood on any day.
 */
import { MODULE_ID } from "./constants.js";
import { worldOf, toArea, fromUV, mapRect, newId, today, realDay, seesSecrets } from "./atlas.js";
import { homeScene } from "./chronicle.js";
import { landMask } from "./seasons.js";
import { askToShow, tellMoment, momentOver } from "./moments.js";
import { hint, drawMarks } from "./marks.js";
import { armPin, placeAt, toScreen, onCamera } from "./apps/chronicle-pins.js";

export const STATES = { peace: "At peace", war: "At war", fallen: "Fallen" };
export const EMBLEMS = ["crown", "dragon", "tree", "mountain", "sun", "moon", "star", "anchor", "horse", "crow", "fish", "hammer", "khanda", "fire", "snowflake", "eye"];
export const COLORS = ["#8f2f2a", "#b8722c", "#c9a13b", "#4f7a3f", "#2f7a78", "#33588f", "#6b7480", "#3b3532"];
export const realmsOf = (scene) => Object.entries(scene?.getFlag?.(MODULE_ID, "realms") ?? {}).filter(([, r]) => r).map(([id, r]) => ({ ...r, id, state: stateOf(r), born: r.log?.[0]?.[0] ?? 0 }));
const stateOf = (r, day = today()) => (r.log ?? []).filter(q => q[0] <= day).at(-1)?.[1] ?? "peace";
export const saveRealm = (scene, id, ch) => scene.update({ [`flags.${MODULE_ID}.realms.${id}`]: ch === null ? null : { ...(scene.getFlag(MODULE_ID, "realms")?.[id] ?? {}), ...ch } });
/** War, peace, or the end of it: written down on its day, and told if the GM wishes. */
export async function setState(scene, id, state) {
  const r = realmsOf(scene).find(q => q.id === id); if (!r || r.state === state) return;
  const line = { war: "goes to war", peace: r.state === "fallen" ? "rises from its ruins" : "is at peace again", fallen: "is no more" }[state], ask = await askToShow(r.name, `<p>${STATES[r.state]} until now, and ${STATES[state].toLowerCase()} from today.</p>`, r.pub, line); if (!ask) return;
  const day = realDay(); if (ask.show) await tellMoment({ kind: "note", u: r.at[0], v: r.at[1], name: r.name, sub: ask.sub || null, over: STATES[state] }, scene);
  await saveRealm(scene, id, { log: [...(r.log ?? []).filter(q => q[0] < day), [day, state]], ...(ask.show ? { pub: true } : {}) });
  await (await import("./chronicle.js")).addEvent(scene, { name: r.name, sub: ask.sub || line, u: r.at[0], v: r.at[1], pub: ask.show || r.pub }); if (ask.show) await momentOver();
}

/* ---------------------------------------------------------------- the land in its colour */
const pictures = new Map();
let lands = new Map();
/** The land as a white picture, to cut the borders at the coast. */
async function coast(scene, w, h) {
  const key = `${scene.id}:${scene.getFlag(MODULE_ID, "painted")?.rev ?? 0}`; if (lands.has(key)) return lands.get(key);
  const m = await landMask(scene).catch(() => null); if (!m?.land) return null;
  const c = document.createElement("canvas"); c.width = m.w; c.height = m.h; const x = c.getContext("2d"), d = x.createImageData(m.w, m.h), k = m.land.some?.(q => q > 1) ? 1 : 255;
  for (let i = 0; i < m.land.length; i++) { d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = 255; d.data[i * 4 + 3] = m.land[i] * k > 110 ? 255 : 0; } x.putImageData(d, 0, 0);
  const o = document.createElement("canvas"); o.width = w; o.height = h; o.getContext("2d").drawImage(c, 0, 0, w, h); lands = new Map([[key, o]]); return o;
}
function outline(x, path, w, h) { const P = path.map(q => [q[0] * w, q[1] * h]), n = P.length, mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; x.beginPath(); x.moveTo(...mid(P[n - 1], P[0])); for (let i = 0; i < n; i++) x.quadraticCurveTo(...P[i], ...mid(P[i], P[(i + 1) % n])); x.closePath(); }
async function picture(scene, r, state) {
  const color = state === "fallen" ? "#6f6a63" : r.color, key = JSON.stringify([scene.id, scene.getFlag(MODULE_ID, "painted")?.rev ?? 0, r.path, color]), old = pictures.get(r.id); if (old?.key === key && !old.tex.baseTexture?.destroyed) return old.tex;
  const w = 1400, h = Math.round(w * scene.height / scene.width) || 1050, land = await coast(scene, w, h), mk = () => { const c = document.createElement("canvas"); c.width = w; c.height = h; return [c, c.getContext("2d")]; };
  const [shape, s] = mk(); s.fillStyle = color; outline(s, r.path, w, h); s.fill(); if (land) { s.globalCompositeOperation = "destination-in"; s.drawImage(land, 0, 0); }
  const [out, o] = mk(); o.drawImage(shape, 0, 0); o.globalCompositeOperation = "destination-out"; o.filter = "blur(13px)"; o.globalAlpha = .88; o.drawImage(shape, 0, 0); o.filter = "none"; o.globalAlpha = 1;
  // and one firm line right on the border
  const [line, l] = mk(); l.drawImage(shape, 0, 0); l.globalCompositeOperation = "destination-out"; l.filter = "blur(2.5px)"; l.drawImage(shape, 0, 0); l.drawImage(shape, 0, 0); l.filter = "none"; o.globalCompositeOperation = "source-over"; o.drawImage(line, 0, 0);
  old?.tex.destroy(true); const tex = PIXI.Texture.from(out); pictures.set(r.id, { key, tex }); return tex;
}
let box = null, tick = null, seq = 0;
const on = () => { try { return game.settings.get(MODULE_ID, "borders"); } catch { return true; } };
export function teardownRealms() { if (tick) canvas?.app?.ticker?.remove(tick); tick = null; if (box && !box.destroyed) box.destroy({ children: true }); box = null; }
export async function drawRealms() {
  const my = ++seq, scene = canvas?.ready && canvas.scene ? homeScene() : null, all = scene && on() ? visibleRealms(scene) : []; if (!all.length) return teardownRealms();
  const pics = []; for (const r of all) if (r.path?.length > 2) pics.push({ r, tex: await picture(scene, r, r.state) }); if (my !== seq || !canvas?.ready) return;
  teardownRealms(); box = new PIXI.Container(); box.name = `${MODULE_ID}-realms`; box.eventMode = "none"; const R = mapRect(), A = canvas.scene.id === scene.id ? { u0: 0, v0: 0, u1: 1, v1: 1 } : worldOf()?.area; if (!A) return;
  for (const { r, tex } of pics) {
    const g = new PIXI.Geometry().addAttribute("aVertexPosition", [R.x, R.y, R.x + R.width, R.y, R.x + R.width, R.y + R.height, R.x, R.y + R.height], 2).addAttribute("aTextureCoord", [A.u0, A.v0, A.u1, A.v0, A.u1, A.v1, A.u0, A.v1], 2).addIndex([0, 1, 2, 0, 2, 3]);
    const m = new PIXI.Mesh(g, new PIXI.MeshMaterial(tex)); m.base = r.pub ? 1 : .5; m.war = r.state === "war"; m.alpha = m.base; box.addChild(m);
  }
  const top = Math.max(-1, ...canvas.interface.children.map((c, i) => [`${MODULE_ID}-smoke`, `${MODULE_ID}-tide`].includes(c.name) ? i : -1)); canvas.interface.addChildAt(box, top + 1);
  if (all.some(r => r.state === "war")) { let t = 0; tick = (dt) => { t += dt / 60; if (box && !box.destroyed) for (const m of box.children) if (m.war) m.alpha = m.base * (.62 + .38 * Math.sin(t * 2.1)); }; canvas.app.ticker.add(tick); }
}
export const visibleRealms = (scene) => realmsOf(scene).filter(r => (r.pub || seesSecrets()) && r.born <= today());

/* ---------------------------------------------------------------- drawing the borders */
let edit = null;
export const editingRealm = () => edit?.id ?? null;
const screenOf = (u, v) => { const home = homeScene(), A = canvas.scene.id === home.id ? null : worldOf()?.area, q = A ? toArea(A, u, v) : { u, v }, at = fromUV(q.u, q.v); return toScreen(at); };
/** Click corner after corner, close it, then pull the corners until it fits. */
export function drawBorder(scene, id = null) {
  stopBorder(); const old = id ? realmsOf(scene).find(r => r.id === id) : null; edit = { scene, id: id ?? newId(), fresh: !old, path: old ? old.path.map(p => [...p]) : [], closed: !!old, el: null, drag: null };
  edit.el = document.createElement("div"); edit.el.id = "tarlan-sandbox-border"; edit.el.className = "tarlan-sandbox"; document.body.append(edit.el);
  edit.el.addEventListener("pointerdown", grab); edit.el.addEventListener("dblclick", (e) => { const i = e.target.closest("[data-i]")?.dataset.i; if (i === undefined || edit.path.length < 4) return; edit.path.splice(Number(i), 1); show(); });
  if (!edit.closed) next(); say(); show();
}
const say = () => { hint(edit.closed ? "Pull the corners. Double-click one to remove it, Enter to keep." : "Click around the land, corner by corner. Enter closes it."); };
function next() { armPin("border", (at) => { if (!edit) return; const p = edit.path[0], a = p && screenOf(...p), b = screenOf(at.u, at.v); if (edit.path.length > 2 && Math.hypot(a.x - b.x, a.y - b.y) < 16) return close(); edit.path.push([at.u, at.v]); next(); show(); }, edit.scene); }
function close() { if (edit.path.length < 3) return ui.notifications.warn("A land needs at least three corners."); armPin(null); edit.closed = true; say(); show(); }
function show() {
  if (!edit) return; const P = edit.path.map(p => screenOf(...p)), n = P.length, ends = edit.closed ? P.map((p, i) => [p, P[(i + 1) % n], i]) : [];
  edit.el.innerHTML = `<svg width="100%" height="100%"><${edit.closed ? "polygon" : "polyline"} points="${P.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")}"/></svg>${ends.map(([a, b, i]) => `<b class="mid" data-m="${i}" style="left:${(a.x + b.x) / 2}px;top:${(a.y + b.y) / 2}px"></b>`).join("")}${P.map((p, i) => `<b data-i="${i}" style="left:${p.x}px;top:${p.y}px"></b>`).join("")}`;
}
function grab(e) {
  const t = e.target.closest("b"); if (!t || !edit) return; e.preventDefault(); e.stopPropagation(); if (!edit.closed) { if (t.dataset.i === "0") close(); return; }
  let i = Number(t.dataset.i); const add = t.dataset.m !== undefined; if (add) i = Number(t.dataset.m) + 1; let put = false;
  const move = (ev) => { const at = placeAt(ev.clientX, ev.clientY, edit.scene); if (!at) return; if (add && !put) edit.path.splice(i, 0, [at.u, at.v]); put = true; edit.path[i] = [at.u, at.v]; show(); }, up = () => { removeEventListener("pointermove", move, true); removeEventListener("pointerup", up, true); };
  addEventListener("pointermove", move, true); addEventListener("pointerup", up, true);
}
async function keep() {
  if (!edit.closed) return close(); const { scene, id, path, fresh } = edit; stopBorder(); const n = realmsOf(scene).length, mid = [path.reduce((a, p) => a + p[0], 0) / path.length, path.reduce((a, p) => a + p[1], 0) / path.length].map(q => +q.toFixed(4));
  await saveRealm(scene, id, { path: path.map(p => p.map(q => +q.toFixed(4))), ...(fresh ? { name: `Kingdom ${n + 1}`, color: COLORS[n % COLORS.length], emblem: EMBLEMS[n % EMBLEMS.length], text: "", pub: false, at: mid, log: [[realDay(), "peace"]] } : {}) });
  drawMarks(); if (fresh) (await import("./marks.js")).openMark(id);
}
export function stopBorder() { if (!edit) return; armPin(null); edit.el.remove(); edit = null; hint(null); }
export function registerRealms() {
  game.settings.register(MODULE_ID, "borders", { name: "Borders of the kingdoms", hint: "Show the kingdoms' colours and banners on the map.", scope: "client", config: true, type: Boolean, default: true, onChange: () => { drawRealms(); drawMarks(); } });
  onCamera(() => show());
  window.addEventListener("keydown", (e) => { if (!edit || !["Escape", "Enter"].includes(e.key)) return; e.preventDefault(); e.stopImmediatePropagation(); e.key === "Enter" ? keep() : stopBorder(); }, true);
}
