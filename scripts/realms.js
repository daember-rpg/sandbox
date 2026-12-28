/**
 * The kingdoms: whose land it is, who rules there, and how they fare.
 * World map flag `realms.<id>`: { name, text, pub, color, color2, pattern, emblem, cells: its land (realm-land.js),
 *   pins: { l, w: [[u, v]…] } points of its borders set by hand, on land and water,
 *   seed: { u, v, km } it grew from, capital: a place's id or null, at: [u, v] of a banner put there by hand,
 *   ruler, rulerId, gods: [{ name, uuid, img }], link: a journal,
 *   log: [[day, "peace" | "war" | "fallen", foes?, allies?]…] } — ids of other kingdoms, or "@" and a name.
 * The log lets the Chronicle show how it stood on any day.
 */
import { MODULE_ID } from "./constants.js";
import { regionOf, atlasOf, worldOf, mapRect, today, realDay, seesSecrets } from "./atlas.js";
import { homeScene } from "./chronicle.js";
import { landMask } from "./seasons.js";
import { askToShow, tellMoment, momentOver, fateOf } from "./moments.js";
import { drawMarks } from "./marks.js";
import { isText } from "./atlas-places.js";
import { bannerURL } from "./apps/map-icons.js";
import { gridOf, unpack, pack, cellAt, heart, terrain, fromPath, takenBy, borders as findBorders } from "./realm-land.js";

const esc = (t) => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export const STATES = { peace: "At peace", war: "At war", fallen: "Fallen" };
export const EMBLEMS = ["crown", "dragon", "tree", "mountain", "sun", "moon", "star", "anchor", "horse", "crow", "fish", "hammer", "khanda", "fire", "snowflake", "eye"];
export const COLORS = ["#8f2f2a", "#33588f", "#c9a13b", "#4f7a3f", "#6b4a7a", "#b8722c", "#2f7a78", "#6b7480", "#3b3532"];
/** Ready-made coats of arms: the next kingdom takes the next one. */
export const ARMS = [["#8f2f2a", "#e0c27a", "pale", "crown"], ["#33588f", "#e8d9b5", "chevron", "horse"], ["#4f7a3f", "#e0c27a", "band", "tree"], ["#c9a13b", "#5a2a22", "bend", "sun"], ["#6b7480", "#28333f", "fess", "mountain"], ["#2f7a78", "#e8d9b5", "stripes", "fish"], ["#b8722c", "#3b2a22", "cross", "hammer"], ["#3b3532", "#8f2f2a", "chevron", "dragon"], ["#6b4a7a", "#e8d9b5", "bend", "moon"], ["#33588f", "#c9a13b", "cross", "star"], ["#4f7a3f", "#28333f", "pale", "crow"], ["#8f2f2a", "#e8d9b5", "stripes", "khanda"]];

const entryOf = (r, day = today()) => (r.log ?? []).filter(q => q[0] <= day).at(-1);
export const realmsOf = (scene) => Object.entries(scene?.getFlag?.(MODULE_ID, "realms") ?? {}).filter(([, r]) => r).map(([id, r]) => { const e = entryOf(r); return { ...r, id, state: e?.[1] ?? "peace", foes: e?.[1] === "war" ? e[2] ?? [] : [], allies: e?.[1] === "war" ? e[3] ?? [] : [], born: r.log?.[0]?.[0] ?? 0, at: r.at ?? standsAt(scene, r) }; });
export const visibleRealms = (scene) => realmsOf(scene).filter(r => (r.pub || seesSecrets()) && r.born <= today());
export const saveRealm = (scene, id, ch) => scene.update({ [`flags.${MODULE_ID}.realms.${id}`]: ch === null ? null : { ...(scene.getFlag(MODULE_ID, "realms")?.[id] ?? {}), ...ch } });
export const cellsOf = (scene, r) => { const g = gridOf(scene); return unpack(r.cells, g.w * g.h); };

/* ---------------------------------------------------------------- what is known of it */
const RANK = { capital: 0, city: 1, port: 2, town: 3, castle: 4, temple: 5, village: 6 };
const placesIn = (scene, r) => { const g = gridOf(scene), c = cellsOf(scene, r); return (atlasOf(scene).places ?? []).filter(p => p.name && p.type in RANK && !isText(p.type) && c[cellAt(g, p.u, p.v)]); };
/** Its capital, cities and holy places, read from the map: only what whoever sits here may see. */
export function factsOf(scene, r) {
  const all = placesIn(scene, r), seen = all.filter(p => p.revealed || seesSecrets()), size = (p) => RANK[p.type] - (p.artSize ?? 100) / 1000, order = [...all].sort((a, b) => size(a) - size(b)), own = r.capital ? (atlasOf(scene).places ?? []).find(p => p.id === r.capital) : null;
  const first = own ?? order.find(p => RANK[p.type] < 4) ?? order[0] ?? null, capital = first && (first.revealed || seesSecrets()) ? first : null;
  return { capital, all: order, cities: seen.filter(p => p.id !== first?.id && RANK[p.type] < 5).sort((a, b) => size(a) - size(b)), temples: seen.filter(p => p.type === "temple") };
}
const hearts = new Map();
/** Where its banner stands when nobody has moved it: over the capital, or in the heart of the land. */
function standsAt(scene, r) {
  if (!r.cells) return r.path?.length ? [0, 1].map(k => r.path.reduce((a, p) => a + p[k], 0) / r.path.length) : null; const key = `${r.cells}|${r.capital ?? ""}|${(atlasOf(scene).places ?? []).length}`; let h = hearts.get(key); if (h) return h;
  const g = gridOf(scene), c = r.capital ? (atlasOf(scene).places ?? []).find(p => p.id === r.capital) : null; h = c ? [c.u, Math.max(.02, c.v - .042)] : heart(g.w, g.h, unpack(r.cells, g.w * g.h)); if (hearts.size > 80) hearts.clear(); if (h) hearts.set(key, h); return h;
}
/** The same on a region, `k` times closer: just over its capital there too. */
export function bannerAt(scene, r, k) { const own = scene.getFlag(MODULE_ID, "realms")?.[r.id]?.at, c = !own && r.capital ? (atlasOf(scene).places ?? []).find(p => p.id === r.capital) : null; return c ? [c.u, c.v - .06 / k] : r.at; }
/** Whose land is it here? */
export function ownerAt(scene, u, v, list = visibleRealms(scene)) { const g = gridOf(scene), i = cellAt(g, u, v); return i < 0 ? null : list.find(r => r.cells && cellsOf(scene, r)[i]) ?? null; }

/* ---------------------------------------------------------------- war and peace */
const SAYS = { war: "goes to war", peace: "is at peace again", fallen: "is no more", risen: "rises from its ruins" };
export const LINES = Object.values(SAYS);
const list = (n) => n.length > 1 ? `${n.slice(0, -1).join(", ")} and ${n.at(-1)}` : n[0] ?? "";
export const foeName = (scene, f) => f.startsWith("@") ? f.slice(1) : scene.getFlag(MODULE_ID, "realms")?.[f]?.name ?? null;
/** "At war with Drakmar", as far as it may be known. */
export function saysOf(scene, r) { const n = knownOf(scene, r.foes).map(f => foeName(scene, f)).filter(Boolean); return r.state === "war" && n.length ? `At war with ${list(n)}` : STATES[r.state]; }
/** Who of these may be named here: friends and foes the reader is allowed to know of. */
export const knownOf = (scene, ids) => { const seen = new Set(visibleRealms(scene).map(q => q.id)); return ids.filter(f => f.startsWith("@") || seen.has(f)); };
/** How everyone stands, to be changed: id → { state, foes, allies }. */
const tableOf = (all) => new Map(all.map(r => [r.id, { state: r.state, foes: new Set(r.foes), allies: new Set(r.allies) }]));
const part = (W, a, b) => { for (const [x, y] of [[a, b], [b, a]]) { W.get(x)?.foes.delete(y); W.get(x)?.allies.delete(y); } };
const join = (W, a, b, how) => { part(W, a, b); for (const [x, y] of [[a, b], [b, a]]) { const q = W.get(x); if (q) { q[how].add(y); if (how === "foes") q.state = "war"; } } };
/** Who has nobody left to fight is at peace; and an ally is only someone who fights the same enemy. */
function settleWars(W, before) {
  for (const [id, q] of W) if (q.state === "war" && !q.foes.size && before.get(id)?.foes.size) q.state = "peace";
  for (const [id, q] of W) for (const a of q.allies) { const o = W.get(a); if (o && (q.state !== "war" || o.state !== "war" || ![...q.foes].some(f => o.foes.has(f)))) part(W, id, a); }
  return W;
}
/** A war has two sides: everyone on one of them fights everyone on the other, and stands by those on his own. */
export function drawSides(all, id, by, against) {
  const W = tableOf(all), old = tableOf(all), me = W.get(id), was = [id, ...me.foes, ...me.allies], one = [id, ...by], now = new Set([...one, ...against]);
  for (const a of was) if (!now.has(a)) for (const b of was) if (a !== b) part(W, a, b);                      // whoever leaves this war leaves all of it
  for (const a of one) for (const b of one) if (a !== b) join(W, a, b, "allies"); for (const a of one) for (const b of against) join(W, a, b, "foes");
  for (const a of against) for (const b of against) if (a !== b && !W.get(a)?.foes.has(b)) join(W, a, b, "allies");      // two enemies of mine may be enemies of each other
  me.state = "war"; return settleWars(W, old);
}
/** Peace with some of them, for this kingdom alone or for all who stood by it. */
export function makePeace(all, id, done, together) { const W = tableOf(all), old = tableOf(all), me = W.get(id); for (const a of [id, ...(together ? me.allies : [])]) for (const b of done) part(W, a, b); if (!me.foes.size) me.state = "peace"; return settleWars(W, old); }
const falls = (all, id) => { const W = tableOf(all), old = tableOf(all); for (const q of W.keys()) if (q !== id) part(W, id, q); W.set(id, { state: "fallen", foes: new Set(), allies: new Set() }); return settleWars(W, old); };

/** War, peace, or the end of it: written down on its day for everyone it concerns, and told if the GM wishes. */
export async function setState(scene, id, state) {
  const all = realmsOf(scene), r = all.find(q => q.id === id); if (!r || r.state === state && state !== "war") return; const others = all.filter(q => q.id !== id && q.state !== "fallen"), box = (n, v, l, on) => `<label class="ts-check"><input type="checkbox" name="${n}" value="${esc(v)}" ${on ? "checked" : ""}> ${esc(l)}</label>`;
  const free = (ids) => esc(ids.filter(f => f.startsWith("@")).map(f => f.slice(1)).join(", ")), split = (t) => (t ?? "").split(",").map(x => x.trim()).filter(Boolean).map(x => `@${x}`), picked = (f, n) => [...f.querySelectorAll(`[name="${n}"]:checked`)].map(x => x.value);
  let html = "", title = r.name; const read = (f) => ({ foes: picked(f, "foe"), by: [...others.filter(q => f.querySelector(`[name="side-${q.id}"]:checked`)?.value === "by").map(q => q.id), ...split(f.elements.friends?.value)], against: [...others.filter(q => f.querySelector(`[name="side-${q.id}"]:checked`)?.value === "against").map(q => q.id), ...split(f.elements.enemies?.value)], together: !!f.elements.together?.checked, heir: f.elements.heir?.value ?? "" });
  if (state === "war") {
    title = `${r.name} at war`; const side = (q) => r.foes.includes(q.id) ? "against" : r.allies.includes(q.id) ? "by" : "out", radio = (q, v, l) => `<label class="${v}"><input type="radio" name="side-${q.id}" value="${v}" ${side(q) === v ? "checked" : ""}><span>${l}</span></label>`;
    html = `<p>Who stands where?</p><div class="ts-sides">${others.map(q => `<div role="radiogroup" aria-label="${esc(q.name)}"><img src="${bannerURL({ color: q.color, color2: q.color2, pattern: q.pattern, icon: `fa-${q.emblem ?? "crown"}`, state: q.state })}" alt=""><b>${esc(q.name)}</b>${radio(q, "out", "Stays out")}${radio(q, "by", "Ally")}${radio(q, "against", "Enemy")}</div>`).join("")}</div>
      <label class="ts-moment-sub">Other enemies <input type="text" name="enemies" maxlength="80" value="${free(r.foes)}" placeholder="pirates, a giant, rebels…"></label><label class="ts-moment-sub">Other allies <input type="text" name="friends" maxlength="80" value="${free(r.allies)}" placeholder="mercenaries, a dragon…"></label>`;
  } else if (state === "peace" && r.foes.length) html = `${r.foes.length > 1 ? `<p>With whom does it make peace?</p><div class="ts-foes">${r.foes.map(f => box("foe", f, foeName(scene, f) ?? "?", true)).join("")}</div>` : ""}${r.allies.length ? box("together", "1", `Its allies make peace too: ${list(r.allies.map(f => foeName(scene, f)).filter(Boolean))}`, true) : ""}`;
  else if (state === "fallen") html = `<label class="ts-moment-sub">Its land <select name="heir"><option value="">lies in ruins</option>${others.map(q => `<option value="${q.id}">goes to ${esc(q.name)}</option>`).join("")}</select></label>`;
  const ask = await askToShow(title, html, r.pub, "", { hint: "written by itself", read }); if (!ask) return;
  // what the players are told names no kingdom that they do not know yet
  const open = ask.show || r.pub, names = (ids) => list(ids.filter(f => !open || f.startsWith("@") || all.find(q => q.id === f)?.pub).map(f => foeName(scene, f)).filter(Boolean)), day = realDay(), extra = {}; let line = SAYS[state], over = STATES[state], W;
  if (state === "war") { const against = names(ask.against), by = names(ask.by); W = drawSides(all, id, ask.by, ask.against); line = `goes to war${against ? ` against ${against}` : ""}${by ? `, with ${by} at its side` : ""}`; }
  else if (state === "peace") { const done = r.foes.length > 1 ? ask.foes : r.foes; if (!done.length && r.foes.length) return; W = makePeace(all, id, done, ask.together); const whom = names(done); line = r.state === "fallen" ? SAYS.risen : whom ? `makes peace with ${whom}` : SAYS.peace; over = r.state === "fallen" ? "Reborn" : "Peace"; }
  else {
    W = falls(all, id); const heir = others.find(q => q.id === ask.heir);
    if (heir) { const a = cellsOf(scene, r), b = cellsOf(scene, heir).slice(); for (let i = 0; i < b.length; i++) b[i] |= a[i]; extra[heir.id] = { cells: pack(b) }; extra[id] = { cells: "", pins: null, at: r.at }; line = `is no more${names([heir.id]) ? `: its land goes to ${heir.name}` : ""}`; }
  }
  const up = {}, key = (q) => JSON.stringify([q.state, [...q.foes].sort(), [...q.allies].sort()]);
  for (const q of all) { const n = W.get(q.id); if (key(n) === key(q)) continue; up[`flags.${MODULE_ID}.realms.${q.id}.log`] = [...(q.log ?? []).filter(x => x[0] < day), n.state === "war" ? [day, "war", [...n.foes], [...n.allies]] : [day, n.state]]; }
  const fate = state === "peace" && r.state === "fallen" ? "risen" : state, crest = (ids, st) => ids.map(f => all.find(q => q.id === f)).filter(q => q && (q.id === id || !open || q.pub)).slice(0, 4).map(q => ({ color: q.color, color2: q.color2, pattern: q.pattern, icon: `fa-${q.emblem ?? "crown"}`, state: st }));
  const arms = state === "war" ? { by: crest([id, ...ask.by], "peace"), against: crest(ask.against, "peace") } : state === "peace" ? { by: crest([id], "peace"), against: fate === "risen" ? [] : crest(r.foes.length > 1 ? ask.foes : r.foes, "peace") } : { by: crest([id], "fallen"), against: [] };
  if (ask.show) await tellMoment({ kind: fateOf({ realm: id, state: fate }), arms, u: r.at?.[0] ?? null, v: r.at?.[1] ?? null, name: r.name, sub: ask.sub || line, over }, scene);
  for (const [k, ch] of Object.entries(extra)) for (const [f, v] of Object.entries(ch)) up[`flags.${MODULE_ID}.realms.${k}.${f}`] = v; if (ask.show) up[`flags.${MODULE_ID}.realms.${id}.pub`] = true; await scene.update(up);
  await (await import("./chronicle.js")).addEvent(scene, { realm: id, state: fate, name: r.name, sub: ask.sub || line, u: r.at?.[0] ?? null, v: r.at?.[1] ?? null, pub: open }); if (ask.show) await momentOver();
}

/* ---------------------------------------------------------------- the land in its colour */
let coastKept = null, kept = null;
const sheet = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return [c, c.getContext("2d", { willReadFrequently: true })]; };
/** How much of each point of the picture is land. */
async function coast(scene, w, h) {
  const key = `${scene.id}:${scene.getFlag(MODULE_ID, "painted")?.rev ?? 0}`; if (coastKept?.key === key) return coastKept.a; const m = await landMask(scene).catch(() => null); if (!m?.land) return null;
  const [c, x] = sheet(m.w, m.h), d = x.createImageData(m.w, m.h), k = m.land.some?.(q => q > 1) ? 1 : 255; for (let i = 0; i < m.land.length; i++) d.data[i * 4 + 3] = m.land[i] * k > 110 ? 255 : 0; x.putImageData(d, 0, 0);
  const [, y] = sheet(w, h); y.drawImage(c, 0, 0, w, h); const q = y.getImageData(0, 0, w, h).data, a = new Uint8Array(w * h); for (let i = 0; i < a.length; i++) a[i] = q[i * 4 + 3]; coastKept = { key, a }; return a;
}
/** One picture of all kingdoms, and one of the lines where enemies meet. */
async function picture(scene, all, near = null) {      // near: a region, whose own finer coast cuts the borders
  const foes = []; all.forEach((r, i) => all.forEach((q, j) => { if (i < j && (r.foes.includes(q.id) || q.foes.includes(r.id))) foes.push([i, j]); }));
  const key = JSON.stringify([scene.id, near ? [near.scene.id, near.scene.getFlag(MODULE_ID, "painted")?.rev] : 0, scene.getFlag(MODULE_ID, "painted")?.rev ?? 0, all.map(r => [r.cells, r.pins, r.color, r.state, !!r.pub]), foes]); if (kept?.key === key && !kept.tex.baseTexture?.destroyed) return kept;
  const w = 1400, h = Math.round(w * scene.height / scene.width) || 1050, T = await terrain(scene), shore = near ? await (await import("./regions.js")).shoreOf(near.scene, w, h) : await coast(scene, w, h), n = T.w * T.h, { masks, front } = findBorders(T, all.map(r => unpack(r.cells, n)), foes, w, h, shore, near?.area, all.map(r => r.pins)), [out, o] = sheet(w, h);
  for (let i = 0; i < all.length; i++) {
    if (!masks[i]) continue; const r = all[i], c = parseInt((r.state === "fallen" ? "#6f6a63" : r.color).slice(1), 16), [shape, s] = sheet(w, h), d = s.createImageData(w, h); for (let p = 0, m = masks[i]; p < m.length; p++) if (m[p]) { const k = p * 4; d.data[k] = c >> 16; d.data[k + 1] = c >> 8 & 255; d.data[k + 2] = c & 255; d.data[k + 3] = m[p]; } s.putImageData(d, 0, 0);
    // full at the border, thin inside, and one firm line right on the edge
    const [glow, g] = sheet(w, h); g.drawImage(shape, 0, 0); g.globalCompositeOperation = "destination-out"; g.filter = "blur(13px)"; g.globalAlpha = .88; g.drawImage(shape, 0, 0); g.filter = "none"; g.globalAlpha = 1;
    const [line, l] = sheet(w, h); l.drawImage(shape, 0, 0); l.globalCompositeOperation = "destination-out"; l.filter = "blur(2.5px)"; l.drawImage(shape, 0, 0); l.drawImage(shape, 0, 0); l.filter = "none"; g.globalCompositeOperation = "source-over"; g.drawImage(line, 0, 0); o.globalAlpha = r.pub ? 1 : .55; o.drawImage(glow, 0, 0);
  }
  let hot = null; if (front?.some(q => q)) { const [c, x] = sheet(w, h), d = x.createImageData(w, h); for (let p = 0; p < front.length; p++) if (front[p]) { const k = p * 4, q = front[p] / 255; d.data[k] = 150 + 88 * q ** 3; d.data[k + 1] = 12 + 66 * q ** 6; d.data[k + 2] = 10 + 38 * q ** 6; d.data[k + 3] = front[p]; } x.putImageData(d, 0, 0); hot = PIXI.Texture.from(c); }
  if (kept) for (const t of [kept.tex, kept.hot]) if (t && !t.destroyed) t.destroy(true); return kept = { key, tex: PIXI.Texture.from(out), hot };
}
let box = null, tick = null, seq = 0;
const setting = (k, d) => { try { return game.settings.get(MODULE_ID, k); } catch { return d; } };
export const strength = () => Math.max(0, Math.min(100, setting("realmColor", 100))) / 100;
const on = () => setting("borders", true);
/** All kingdoms, banners and colour, off this screen or back on it. */
export const showRealms = (v = !on()) => game.settings.set(MODULE_ID, "borders", v);
export const realmsShown = on;
/** How strong the colours are on this screen; at nothing only the banners are left. */
export function tintRealms(v = strength()) { if (box && !box.destroyed) { box.alpha = v; box.visible = v > 0; } }
export function teardownRealms() { if (tick) canvas?.app?.ticker?.remove(tick); tick = null; if (box && !box.destroyed) box.destroy({ children: true }); box = null; }
/** Where the world map lies on the canvas: on an area map, far beyond its edges. */
export function worldRect(scene) { const R = mapRect(), A = canvas.scene.id === scene.id ? { u0: 0, v0: 0, u1: 1, v1: 1 } : worldOf()?.area; if (!A) return null; const w = R.width / (A.u1 - A.u0), h = R.height / (A.v1 - A.v0); return { x: R.x - A.u0 * w, y: R.y - A.v0 * h, width: w, height: h, A, R }; }
export async function drawRealms() {
  const my = ++seq, scene = canvas?.ready && canvas.scene ? homeScene() : null; if (!scene || !on()) return teardownRealms(); await modernise(scene); const all = visibleRealms(scene).filter(r => r.cells); if (!all.length) return my === seq ? teardownRealms() : null;
  const near = regionOf(canvas.scene) ? { scene: canvas.scene, area: worldOf()?.area } : null, pic = await picture(scene, all, near).catch(err => { console.warn(`${MODULE_ID} | kingdoms`, err); return null; }); if (my !== seq || !canvas?.ready || !pic) return; teardownRealms(); const q = worldRect(scene); if (!q) return; const { R } = q, A = near ? { u0: 0, v0: 0, u1: 1, v1: 1 } : q.A;
  box = new PIXI.Container(); box.name = `${MODULE_ID}-realms`; box.eventMode = "none"; const land = (tex) => { const g = new PIXI.Geometry().addAttribute("aVertexPosition", [R.x, R.y, R.x + R.width, R.y, R.x + R.width, R.y + R.height, R.x, R.y + R.height], 2).addAttribute("aTextureCoord", [A.u0, A.v0, A.u1, A.v0, A.u1, A.v1, A.u0, A.v1], 2).addIndex([0, 1, 2, 0, 2, 3]); return box.addChild(new PIXI.Mesh(g, new PIXI.MeshMaterial(tex))); };
  land(pic.tex); const hot = pic.hot ? land(pic.hot) : null; tintRealms();
  const top = Math.max(-1, ...canvas.interface.children.map((c, i) => [`${MODULE_ID}-smoke`, `${MODULE_ID}-tide`].includes(c.name) ? i : -1)); canvas.interface.addChildAt(box, top + 1);
  if (hot) { let t = 0; tick = (dt) => { t += dt / 60; if (!hot.destroyed) hot.alpha = .72 + .28 * Math.sin(t * 2.1); }; canvas.app.ticker.add(tick); }
}
/** Kingdoms drawn corner by corner become land on the grid, once. */
let busy = false;
async function modernise(scene) {
  if (busy || !game.user.isGM || !(game.users.activeGM?.isSelf ?? game.users.activeGM?.id === game.user.id)) return; const raw = realmsOf(scene), old = raw.filter(r => r.path?.length > 2 && !r.cells); if (!old.length) return; busy = true;
  try { const T = await terrain(scene), taken = takenBy(T, raw), up = {}; for (const r of old) { const c = fromPath(T, r.path, taken); for (let i = 0; i < c.length; i++) taken[i] |= c[i]; const k = `flags.${MODULE_ID}.realms.${r.id}`; up[`${k}.cells`] = pack(c); up[`${k}.path`] = null; } await scene.update(up); } finally { busy = false; }
}
export function registerRealms() {
  game.settings.register(MODULE_ID, "borders", { name: "Kingdoms on the map", hint: "Show the kingdoms' banners and land.", scope: "client", config: true, type: Boolean, default: true, onChange: () => { drawRealms(); drawMarks(); import("./apps/realm-eye.js").then(E => E.realmsButton()); } });
  game.keybindings.register(MODULE_ID, "borders", { name: "Show or hide the kingdoms (Tarlan Sandbox)", editable: [{ key: "KeyK", modifiers: ["Shift"] }], onDown: () => { if (!canvas?.ready || !homeScene() || !visibleRealms(homeScene()).length) return false; showRealms(); return true; } });
  game.settings.register(MODULE_ID, "realmColor", { name: "Colour of the kingdoms", hint: "How strongly the land is tinted on your screen. At 0 only the banners are left. Also on every kingdom's card.", scope: "client", config: true, type: Number, default: 100, range: { min: 0, max: 100, step: 5 }, onChange: () => tintRealms() });
}
