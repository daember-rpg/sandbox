/**
 * What the party and the rumours leave on the map.
 *   marks    each player's own seals, in their colour. User flag `marks.<id>`: { scene, u, v, text, icon, hide }
 *   rumours  something told in a tavern that may or may not be so. World map flag `rumours.<id>`:
 *            { u, v, name, text, day, pub, state: "open" | "true" | "false" }
 * Both are kept on the world map and shown on its area maps as well. Names appear under the pointer only.
 */
import { MODULE_ID } from "./constants.js";
import { worldOf, toArea, fromUV, newId, realDay, seesSecrets, lens } from "./atlas.js";
import { homeScene, addEvent, dateOf } from "./chronicle.js";
import { tellMoment, momentOver } from "./moments.js";
import { isMapScene } from "./calibration.js";
import { armPin, armed, placeAt, toScreen } from "./apps/chronicle-pins.js";
import { onCamera, drawIcons, moveIcon, clearIcons, bindIcons } from "./apps/map-icons.js";
import { shipsOf, saveShip, changeRoute, atSea, CRAFT } from "./ships.js";
import { visibleRealms, saveRealm, setState, drawBorder, LINES, STATES, EMBLEMS, COLORS } from "./realms.js";

const esc = (t) => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const flag = (d, k) => d?.flags?.[MODULE_ID]?.[k] ?? null;
export const ICONS = { "location-dot": "Here", question: "Unsure", "circle-exclamation": "Danger", coins: "Treasure", campground: "Camp", heart: "Friend", skull: "Foe", star: "Goal" };
const tint = (u) => typeof u.color === "string" ? u.color : u.color?.css ?? "#e8d9b5";
const setting = () => { try { return game.settings.get(MODULE_ID, "partyMarks"); } catch { return true; } };

const borders = () => { try { return game.settings.get(MODULE_ID, "borders"); } catch { return true; } };
export const marksOf = (scene) => [...(game.users ?? [])].flatMap(u => Object.entries(flag(u, "marks") ?? {}).filter(([, m]) => m && m.scene === scene.id).map(([id, m]) => ({ ...m, id, user: u.id, who: u.character?.name ?? u.name, tint: tint(u), mine: u.id === game.user.id })));
export const saveMark = (user, id, ch) => user.update({ [`flags.${MODULE_ID}.marks.${id}`]: ch === null ? null : { ...(flag(user, "marks")?.[id] ?? {}), ...ch } });
export const rumoursOf = (scene) => Object.entries(scene?.getFlag?.(MODULE_ID, "rumours") ?? {}).filter(([, r]) => r).map(([id, r]) => ({ ...r, id })).sort((a, b) => b.day - a.day);
export const saveRumour = (scene, id, ch) => scene.update({ [`flags.${MODULE_ID}.rumours.${id}`]: ch === null ? null : { ...(scene.getFlag(MODULE_ID, "rumours")?.[id] ?? {}), ...ch } });
/** The rumour is let loose: it appears on the players' map, and may be shown to all of them. */
export async function spreadRumour(scene, id, show = true) {
  const r = rumoursOf(scene).find(q => q.id === id); if (!r) return; if (show) await tellMoment({ kind: "note", u: r.u, v: r.v, name: r.name, sub: r.text || null, over: "They say that…" }, scene);
  await saveRumour(scene, id, { pub: true, day: realDay() });
}
/** The truth comes out, and goes into the Chronicle. */
export async function settleRumour(scene, id, truth) {
  const r = rumoursOf(scene).find(q => q.id === id); if (!r) return;
  const pick = await foundry.applications.api.DialogV2.wait({ window: { title: r.name }, classes: ["tarlan-sandbox", "embermark", "ts-place-dialog"],
    content: `<p>${truth ? "It was true." : "It was a lie."} This goes into the Chronicle.</p><label class="ts-moment-sub">What the party learned <input type="text" name="sub" maxlength="120" value="${esc(truth ? r.text : "")}" placeholder="nothing"></label><label class="ts-check"><input type="checkbox" name="show" checked> Everyone watches it on the map</label>`,
    buttons: [{ action: "go", label: truth ? "It was true" : "It was a lie", icon: `fa-solid ${truth ? "fa-check" : "fa-xmark"}`, default: true, callback: (_e, b) => ({ sub: b.form.elements.sub.value.trim(), show: b.form.elements.show.checked }) }, { action: "no", label: "Not yet", callback: () => null }], rejectClose: false }).catch(() => null);
  if (!pick || typeof pick !== "object") return; const over = truth ? "The rumour was true" : "The rumour was a lie";
  if (pick.show) await tellMoment({ kind: "note", u: r.u, v: r.v, name: r.name, sub: pick.sub || null, over }, scene);
  await saveRumour(scene, id, { state: truth ? "true" : "false", pub: true, truth: pick.sub, day: r.day, ended: realDay() });
  await addEvent(scene, { name: r.name, sub: pick.sub ? `${over}: ${pick.sub}` : over, u: r.u, v: r.v }); if (pick.show) await momentOver();
}

/* ---------------------------------------------------------------- on the map */
/** While the Sea tool is in hand, everything at sea has a buoy to take hold of. */
export const seaTool = { on: false };
let box = null, card = null, drag = null, list = [];
const area = (home) => canvas.scene?.id !== home.id ? worldOf()?.area ?? null : null;
export function teardownMarks() { card?.remove(); card = null; clearIcons("marks"); box?.remove(); box = null; list = []; hint(null); }
export function drawMarks() {
  if (drag) return; const home = canvas?.ready && canvas.scene ? homeScene() : null; if (!home || !isMapScene(home) || (lens && lens.mode !== "view")) return teardownMarks();
  const now = lens?.day ?? realDay(), all = seesSecrets();
  list = [...rumoursOf(home).filter(r => (r.pub || all) && r.day <= now && r.state === "open").map(r => ({ ...r, kind: "rumour" })), ...(setting() && !lens ? marksOf(home).filter(m => !m.hide || m.mine || all).map(m => ({ ...m, kind: "mark" })) : [])];
  if (borders()) list.push(...visibleRealms(home).filter(r => r.at).map(r => ({ ...r, u: r.at[0], v: r.at[1], kind: "realm" })));
  if (seaTool.on && game.user.isGM && !lens) list.push(...shipsOf(home).filter(q => q.path?.length).map(q => ({ ...q, u: q.path[0][0], v: q.path[0][1], craft: q.kind, kind: "buoy" })));
  if (!list.length) { clearIcons("marks"); box?.remove(); box = null; return; }
  if (!box) { box = document.createElement("div"); box.id = "tarlan-sandbox-marks"; box.className = "tarlan-sandbox embermark"; document.body.append(box); box.addEventListener("pointerdown", grab); bindIcons("marks", box, ".ts-mark"); }
  looks = new Map(list.map(q => [q.id, lookOf(q)]));
  box.innerHTML = list.map(q => `<button type="button" class="ts-mark ts-${q.kind === "realm" ? "banner" : q.kind} ${q.kind === "realm" || q.kind === "rumour" ? esc(q.state) : ""}" data-id="${esc(q.id)}" aria-label="${esc(looks.get(q.id).label.b)}, ${esc(looks.get(q.id).label.small)}"></button>`).join("");
  paint();
  settle();
}
let looks = new Map(), news = new Map();
/** What the Chronicle has to say of a kingdom stands at its banner: id → { sub, open, sel }. */
export function tellBanners(told) { const k = (m) => JSON.stringify([...m]); if (k(told) === k(news)) return; news = told; if (box) drawMarks(); }
/** The banner an entry belongs to, if it is on the map: a kingdom's wars, its peace and its end need no seal of their own. */
export function bannerOf(e) { return list.find(q => q.kind === "realm" && (e.realm ? q.id === e.realm : q.name === e.name && (LINES.includes(e.sub) || Math.hypot(q.u - e.u, q.v - e.v) < .02)))?.id ?? null; }
/** How it is drawn, and its words. */
function lookOf(q) {
  const up = (b, small, from = 42) => ({ b, small, side: "up", from }), hid = q.kind === "mark" ? q.hide : !q.pub, base = { hid, alpha: hid ? .6 : 1 };
  if (q.kind === "realm") { const n = news.get(q.id); return { ...base, shape: "banner", icon: `fa-${q.emblem ?? "crown"}`, color: q.color, state: q.state, ring: n?.sel, open: n?.open, label: { b: q.name, small: `${n?.open && n.sub ? n.sub : STATES[q.state]}${q.pub ? "" : " · only you see it"}`, side: "right", from: 26 } }; }
  if (q.kind === "buoy") return { ...base, shape: "mark", icon: CRAFT[q.craft]?.icon, color: "#9fd0dc", label: up(q.name, q.pub ? "Click to change it" : "Only you see it") };
  if (q.kind === "mark") return { ...base, shape: "mark", icon: `fa-${ICONS[q.icon] ? q.icon : "location-dot"}`, color: q.tint, label: up(q.text || ICONS[q.icon] || "Here", q.who) };
  return { ...base, shape: "mark", icon: "fa-question", color: "#e8d9b5", sway: true, label: up(q.name, q.pub ? "They say…" : "Only you know") };
}
const spot = (e, A) => { const q = A ? toArea(A, e.u, e.v) : e; return q.u < 0 || q.v < 0 || q.u > 1 || q.v > 1 ? null : fromUV(q.u, q.v); };
const size = () => Math.max(.62, Math.min(1.1, Math.pow(canvas.stage.scale.x * canvas.scene.width / innerWidth, .4)));
function paint() { const A = area(homeScene()); drawIcons("marks", list.map(q => ({ q, p: spot(q, A) })).filter(x => x.p).map(({ q, p }) => ({ ...looks.get(q.id), id: q.id, x: p.x, y: p.y })), size); }
function settle() {
  if (!box || !canvas?.ready) return; const A = area(homeScene()), k = size();
  for (const b of box.children) { const e = list.find(q => q.id === b.dataset.id); if (!e || drag === b) continue; const at = spot(e, A); b.style.display = at ? "" : "none"; if (!at) continue; const p = toScreen(at); b.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) scale(${k.toFixed(3)})`; }
  if (card?.dataset.id && !card.contains(document.activeElement)) shut();
}
/** Take things off the map in one go: marks, rumours, the trail, kingdoms, what is at sea. */
export async function sweepMap(scene, pick) {
  const f = (k) => `flags.${MODULE_ID}.${k}`, up = {}; if (pick.rumours) for (const r of rumoursOf(scene)) up[f(`rumours.${r.id}`)] = null; if (pick.trail) up[f("trail")] = null; if (pick.realms) for (const id of Object.keys(scene.getFlag(MODULE_ID, "realms") ?? {})) up[f(`realms.${id}`)] = null; if (pick.ships) for (const s of shipsOf(scene)) up[f(`ships.${s.id}`)] = null;
  if (Object.keys(up).length) await scene.update(up); if (pick.marks) for (const u of game.users ?? []) { const mine = Object.entries(flag(u, "marks") ?? {}).filter(([, m]) => m?.scene === scene.id); if (mine.length) await u.update(Object.fromEntries(mine.map(([id]) => [f(`marks.${id}`), null]))); } drawMarks();
}
const mayEdit = (q) => q.kind === "mark" ? q.mine : game.user.isGM;
function grab(e) {
  const b = e.target.closest(".ts-mark"), q = b && list.find(x => x.id === b.dataset.id); if (!q || e.button !== 0) return; e.preventDefault(); e.stopPropagation(); const x0 = e.clientX, y0 = e.clientY; let moved = false; if (mayEdit(q)) drag = b;
  const move = (ev) => { if (!mayEdit(q) || !moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return; moved = true; shut(); b.style.transform = `translate(${ev.clientX}px, ${ev.clientY}px)`; const c = canvas.canvasCoordinatesFromClient({ x: ev.clientX, y: ev.clientY }); moveIcon("marks", q.id, c.x, c.y); };
  const up = async (ev) => { removeEventListener("pointermove", move, true); for (const t of ["pointerup", "pointercancel"]) removeEventListener(t, up, true); drag = null; if (!moved) return open(q, b.getBoundingClientRect());
    const at = ev.type === "pointerup" ? placeAt(ev.clientX, ev.clientY, homeScene()) : null; if (!at) { paint(); return settle(); } if (q.kind === "buoy") { const home = homeScene(), d = [at.u - q.u, at.v - q.v], path = q.path.map(p => [+(p[0] + d[0]).toFixed(4), +(p[1] + d[1]).toFixed(4)]); if (!(await Promise.all(path.map(p => atSea(home, ...p)))).every(Boolean)) { ui.notifications.warn("Part of it would be on land there."); paint(); return settle(); } await saveShip(home, q.id, { path }); return drawMarks(); }
    await (q.kind === "realm" ? saveRealm(homeScene(), q.id, { at: [at.u, at.v] }) : q.kind === "mark" ? saveMark(game.user, q.id, at) : saveRumour(homeScene(), q.id, at)); drawMarks(); };
  addEventListener("pointermove", move, true); for (const t of ["pointerup", "pointercancel"]) addEventListener(t, up, true);
}
function shut() { card?.remove(); card = null; }
/** A small card beside a mark or a rumour: to read it, or to write it. */
function open(q, near) {
  if (q.kind === "realm") return openRealm(q, near); if (q.kind === "buoy") return openShip(q, near);
  shut(); const edit = mayEdit(q), home = homeScene(), mark = q.kind === "mark"; card = document.createElement("form"); card.className = "tarlan-sandbox embermark ts-mark-card"; card.dataset.id = q.id;
  card.innerHTML = mark ? (edit ? `<input type="text" name="text" maxlength="80" value="${esc(q.text)}" placeholder="What is here?" aria-label="What is here?"><div class="ts-mark-icons">${Object.entries(ICONS).map(([i, l]) => `<button type="button" data-i="${i}" class="${(q.icon ?? "location-dot") === i ? "on" : ""}" title="${l}" aria-label="${l}"><i class="fa-solid fa-${i}"></i></button>`).join("")}</div><div class="ts-ses-row"><button type="submit" class="ts-btn">Keep</button>${q.fresh ? "" : `<button type="button" class="ts-btn danger" data-m="del">Remove</button>`}</div>`
      : `<b>${esc(q.text || ICONS[q.icon] || "Here")}</b><small>${esc(q.who)}</small>${game.user.isGM ? `<div class="ts-ses-row"><button type="button" class="ts-btn" data-m="hide">${q.hide ? "Show again" : "Hide from the others"}</button><button type="button" class="ts-btn danger" data-m="del">Remove</button></div>` : ""}`)
    : edit ? `<input type="text" name="name" maxlength="80" value="${esc(q.name)}" placeholder="They say that…" aria-label="The rumour in a few words"><textarea name="text" maxlength="400" rows="3" placeholder="What is told, as your players hear it" aria-label="What is told">${esc(q.text)}</textarea>${q.state === "open" || q.fresh ? `<div class="ts-ses-row"><button type="submit" class="ts-btn">Keep</button>${q.pub ? `<button type="button" class="ts-btn" data-m="true">It is true</button><button type="button" class="ts-btn" data-m="false">It is a lie</button>` : `<button type="button" class="ts-btn" data-m="spread">Let them hear it</button>`}</div>` : `<div class="ts-ses-row"><button type="submit" class="ts-btn">Keep</button></div>`}${q.fresh ? "" : `<button type="button" class="ts-link" data-m="del">Remove</button>`}`
      : `<b>${esc(q.name)}</b><small>${q.state === "true" ? "It was true" : q.state === "false" ? "It was a lie" : `Heard on ${esc(dateOf(q.day))}`}</small>${q.text ? `<p>${esc(q.text)}</p>` : ""}${q.truth ? `<p><em>${esc(q.truth)}</em></p>` : ""}`;
  document.body.append(card); const w = card.offsetWidth, h = card.offsetHeight; card.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, near.right + 10))}px`; card.style.top = `${Math.max(8, Math.min(innerHeight - h - 8, near.top - 10))}px`;
  let icon = q.icon ?? "location-dot"; const owner = mark ? game.users.get(q.user) ?? game.user : null;
  const keep = async () => { const f = card.elements; if (mark) await saveMark(game.user, q.id, { scene: home.id, u: q.u, v: q.v, text: f.text.value.trim(), icon }); else await saveRumour(home, q.id, { u: q.u, v: q.v, name: f.name.value.trim() || "A rumour", text: f.text.value.trim(), ...(q.fresh ? { day: realDay(), pub: false, state: "open" } : {}) }); };
  card.addEventListener("submit", async (e) => { e.preventDefault(); await keep(); shut(); drawMarks(); });
  card.addEventListener("click", async (e) => { const i = e.target.closest("[data-i]"), m = e.target.closest("[data-m]")?.dataset.m; if (i) { icon = i.dataset.i; card.querySelectorAll("[data-i]").forEach(x => x.classList.toggle("on", x === i)); return; } if (!m) return;
    if (edit && !mark && m !== "del") await keep(); shut(); if (m === "del") await (mark ? saveMark(owner, q.id, null) : saveRumour(home, q.id, null)); else if (m === "hide") await saveMark(owner, q.id, { hide: !q.hide }); else if (m === "spread") await spreadRumour(home, q.id); else await settleRumour(home, q.id, m === "true"); drawMarks(); });
  if (edit) card.querySelector("input")?.focus();
}
/** A kingdom's own card. */
function openRealm(q, near) {
  shut(); const gm = game.user.isGM, home = homeScene(); card = document.createElement("form"); card.className = "tarlan-sandbox embermark ts-mark-card ts-realm-card"; card.dataset.id = q.id;
  card.innerHTML = !gm ? `<b>${esc(q.name)}</b><small>${STATES[q.state]}</small>${q.text ? `<p>${esc(q.text)}</p>` : ""}` : `<input type="text" name="name" maxlength="60" value="${esc(q.name)}" aria-label="Name of the kingdom"><textarea name="text" rows="2" maxlength="400" placeholder="What your players know of it" aria-label="What your players know of it">${esc(q.text)}</textarea>
    <div class="ts-realm-colors">${COLORS.map(c => `<button type="button" data-c="${c}" class="${q.color === c ? "on" : ""}" style="background:${c}" aria-label="Colour ${c}"></button>`).join("")}<input type="color" name="color" value="${esc(q.color)}" aria-label="Another colour"></div>
    <div class="ts-mark-icons">${EMBLEMS.map(i => `<button type="button" data-e="${i}" class="${q.emblem === i ? "on" : ""}" aria-label="${i}"><i class="fa-solid fa-${i}"></i></button>`).join("")}</div>
    <div class="ts-seg">${Object.entries(STATES).map(([k, l]) => `<button type="button" data-w="${k}" class="${q.state === k ? "active" : ""}">${l}</button>`).join("")}</div>
    <label class="ts-check"><input type="checkbox" name="pub" ${q.pub ? "checked" : ""}> Your players see it</label>
    <div class="ts-ses-row"><button type="submit" class="ts-btn">Keep</button><button type="button" class="ts-btn" data-r="border">Borders</button><button type="button" class="ts-btn danger" data-r="del">Remove</button></div>`;
  document.body.append(card); card.style.left = `${Math.max(8, Math.min(innerWidth - card.offsetWidth - 8, near.right + 10))}px`; card.style.top = `${Math.max(8, Math.min(innerHeight - card.offsetHeight - 8, near.top - 10))}px`; if (!gm) return;
  const f = card.elements, keep = () => saveRealm(home, q.id, { name: f.name.value.trim() || q.name, text: f.text.value.trim(), color: f.color.value, emblem: card.querySelector("[data-e].on")?.dataset.e ?? q.emblem, pub: f.pub.checked });
  const pick = (sel, el) => card.querySelectorAll(sel).forEach(x => x.classList.toggle("on", x === el)); f.color.addEventListener("input", () => pick("[data-c]", null));
  card.addEventListener("submit", async (e) => { e.preventDefault(); await keep(); shut(); });
  card.addEventListener("click", async (e) => { const b = e.target.closest("button"); if (!b) return; const { c, e: em, w, r } = b.dataset; if (c) { f.color.value = c; return pick("[data-c]", b); } if (em) return pick("[data-e]", b);
    if (w) { await keep(); shut(); return setState(home, q.id, w); } if (r === "border") { await keep(); shut(); return drawBorder(home, q.id); } if (r === "del") { shut(); await saveRealm(home, q.id, null); } });
}
/** A ship's or a creature's card. */
function openShip(q, near) {
  shut(); const home = homeScene(), K = CRAFT[q.craft]; card = document.createElement("form"); card.className = "tarlan-sandbox embermark ts-mark-card"; card.dataset.id = q.id;
  card.innerHTML = `<input type="text" name="name" maxlength="60" value="${esc(q.name)}" aria-label="Its name">${K.ship ? `<div class="ts-realm-colors">${COLORS.map(c => `<button type="button" data-c="${c}" class="${q.color === c ? "on" : ""}" style="background:${c}" aria-label="Colour ${c}"></button>`).join("")}<input type="color" name="color" value="${esc(q.color ?? "#8f2f2a")}" aria-label="Another colour"></div>` : ""}<label class="ts-check"><input type="checkbox" name="pub" ${q.pub ? "checked" : ""}> Your players see it</label>
    <button type="button" class="ts-btn" data-r="${K.ship ? "route" : "now"}">${K.ship ? "Change its route" : "Come up now"}</button><div class="ts-ses-row"><button type="submit" class="ts-btn">Keep</button><button type="button" class="ts-btn danger" data-r="del">Remove</button></div>`;
  document.body.append(card); card.style.left = `${Math.max(8, Math.min(innerWidth - card.offsetWidth - 8, near.right + 10))}px`; card.style.top = `${Math.max(8, Math.min(innerHeight - card.offsetHeight - 8, near.top - 10))}px`;
  const f = card.elements, keep = (more = {}) => saveShip(home, q.id, { name: f.name.value.trim() || q.name, pub: f.pub.checked, ...(K.ship ? { color: f.color.value } : {}), ...more });
  card.addEventListener("submit", async (e) => { e.preventDefault(); await keep(); shut(); });
  card.addEventListener("click", async (e) => { const b = e.target.closest("button"); if (!b) return; if (b.dataset.c) { f.color.value = b.dataset.c; return card.querySelectorAll("[data-c]").forEach(x => x.classList.toggle("on", x === b)); } const r = b.dataset.r; if (!r) return; if (r === "del") { shut(); return saveShip(home, q.id, null); } await keep(r === "now" ? { call: Date.now() } : {}); shut(); if (r === "route") changeRoute(home, q.id); });
}
/** Open the card of something on the map, once it is drawn there. */
export function openMark(id, tries = 10) { const q = list.find(x => x.id === id), b = box?.querySelector(`[data-id="${CSS.escape(id)}"]`); if (q && b) return open(q, b.getBoundingClientRect()); if (tries) setTimeout(() => openMark(id, tries - 1), 100); }

/* ---------------------------------------------------------------- the next click */
let sign = null;
export function hint(text) { sign?.remove(); sign = null; if (!text) return; sign = document.createElement("div"); sign.className = "tarlan-sandbox embermark ts-map-hint"; sign.setAttribute("role", "status"); sign.innerHTML = `${esc(text)} <kbd>Esc</kbd>`; document.body.append(sign); }
/** Wait for a click on the map; `again` keeps asking until Escape. */
export function askSpot(text, done, again = false) {
  const home = homeScene(); if (!home || !isMapScene(home)) return ui.notifications.warn("Open the world map first."); shut(); hint(text);
  const next = () => armPin("spot", (at, ev) => { if (again) next(); else hint(null); done(at, ev); }, home); next();
}
const near = (at) => { const home = homeScene(), A = area(home), q = A ? toArea(A, at.u, at.v) : at, p = toScreen(fromUV(q.u, q.v)); return { right: p.x + 12, top: p.y - 12 }; };
export const newMark = () => askSpot("Click the map to leave your mark.", (at) => open({ kind: "mark", id: newId(), ...at, text: "", icon: "location-dot", mine: true, fresh: true, user: game.user.id }, near(at)));
export const newRumour = () => askSpot("Click the map where the rumour is about.", (at) => open({ kind: "rumour", id: newId(), ...at, name: "", text: "", state: "open", fresh: true }, near(at)));
export const openRumour = (id) => { const q = list.find(x => x.id === id), b = box?.querySelector(`[data-id="${CSS.escape(id)}"]`); if (q && b) open(q, b.getBoundingClientRect()); };

export function registerMarks() {
  game.settings.register(MODULE_ID, "partyMarks", { name: "The party's marks", hint: "Show what you and the others have marked on the map.", scope: "client", config: true, type: Boolean, default: true, onChange: () => drawMarks() });
  game.keybindings.register(MODULE_ID, "newMark", { name: "Leave a mark on the map (Tarlan Sandbox)", editable: [{ key: "KeyN", modifiers: ["Shift"] }], onDown: () => { if (!isMapScene()) return false; newMark(); return true; } });
  window.addEventListener("keydown", (e) => { if (e.key !== "Escape" || !(sign || card)) return; e.preventDefault(); e.stopImmediatePropagation(); if (armed() === "spot") armPin(null); hint(null); shut(); }, true);
  window.addEventListener("pointerdown", (e) => { if (card && !card.contains(e.target) && !e.target.closest?.(".ts-mark")) shut(); }, true);
  onCamera(settle); Hooks.on("updateUser", (_u, ch) => { if (ch.flags?.[MODULE_ID]?.marks) drawMarks(); });
}
