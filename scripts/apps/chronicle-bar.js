/**
 * The Chronicle on screen: a timeline along the bottom of the map. Everyone drags it back through the
 * campaign; the GM also sees ahead, where the coming stages of the plague are pinned to their days.
 */
import { MODULE_ID } from "../constants.js";
import { lens, practising, setLens, realDay, liveOf, worldOf, mapRect } from "../atlas.js";
import { applySeasons, meltNext } from "../seasons.js";
import { isMapScene } from "../calibration.js";
import { onAtlasChanged, setCartoTool, clearUndo, carto } from "../atlas-tools.js";
import { drawPins, clearPins as dropPins, armPin, armed } from "./chronicle-pins.js";
import { bannerOf, tellBanners } from "../marks.js";
import { tellMoment } from "../moments.js";
import { Cartographer } from "./cartographer.js";
import { clearBook, homeScene, eventsOf, stagesOf, daysOf, stateAt, dateOf, seasonAt, addEvent, updateEvent, moveEvent, tellEntry, EVENT_ICON, newStage, updateStage, stagePainter, stageEmpty, tideLine, wardStage, arrive, recordDay, delayOf, setDelay } from "../chronicle.js";

const ICON = EVENT_ICON;
const HUE = { spring: "#7d9a58", summer: "#c7a44c", autumn: "#a5552f", winter: "#a3b7c4" };
const esc = (t) => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const days = (n) => `${n} ${n === 1 ? "day" : "days"}`;

/** The entries this screen may show. What is written on a day to come stays with the GM until that day. */
const entries = () => eventsOf(scene).filter(e => gm() || e.pub && e.day <= realDay());
let el = null, scene = null, day = 0, playing = null, panel = null, painting = null, show = false, sees = null, seq = 0;
const gm = () => game.user.isGM && !show;

/* ---------------------------------------------------------------- the span of the line */
/** Past and future each get their own stretch, so a short past is not crushed by a long year ahead. */
function span() {
  const now = realDay(), evs = entries().map(e => e.day), first = Math.min(now - (gm() ? 30 : 1), daysOf(scene)[0] ?? now, ...evs);      // the GM always has a month of past to write in
  const ahead = gm() ? [...stagesOf(scene).filter(s => !s.done).map(s => s.day), ...evs] : [];
  return { now, first, last: gm() ? Math.max(now + 60, Math.ceil(now + (Math.max(now, ...ahead) - now) * 1.12)) : now, cut: gm() ? 0.5 : 1 };
}
const posOf = (d, s = span()) => d <= s.now ? (d - s.first) / (s.now - s.first) * s.cut : s.cut + (d - s.now) / (s.last - s.now) * (1 - s.cut);
const dayAt = (x, s = span()) => Math.round(x <= s.cut ? s.first + x / s.cut * (s.now - s.first) : s.now + (x - s.cut) / (1 - s.cut) * (s.last - s.now));
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/* ---------------------------------------------------------------- opening and closing */
export const isOpen = () => !!el;
export function toggle() { return el ? shut() : open(); }
export async function open() {
  if (!canvas?.ready || !isMapScene()) return ui.notifications.info("The Chronicle belongs to the world map and its area maps.");
  await (await import("./guide.js")).leavePractice();
  scene = homeScene(); day = realDay(); panel = null; show = false;
  setCartoTool(null); Cartographer.hide();
  if (game.user.isGM) await recordDay(scene).catch(() => null);
  el = document.createElement("section"); el.id = "tarlan-sandbox-chronicle"; el.className = "tarlan-sandbox embermark"; el.setAttribute("aria-label", "Chronicle");
  for (const t of ["pointerdown", "wheel", "contextmenu"]) el.addEventListener(t, e => e.stopPropagation());
  el.addEventListener("click", onClick); el.addEventListener("change", onChange);
  document.body.append(el); window.addEventListener("keydown", onKey, { capture: true });
  render();
}
/** Put the map of today back. `gone`: the canvas is being torn down, there is nothing to repaint. */
export async function shut(gone = false) {
  if (practising()) return void await (await import("./guide.js")).leavePractice(gone);
  if (!el && !lens) return;
  playing = null; painting = null; seq++;
  window.removeEventListener("keydown", onKey, { capture: true });
  clearPins(); el?.remove(); el = null; document.body.classList.remove("ts-chronicle-show");
  const was = !!lens; setLens(null); clearUndo();
  if (gone) return;
  if (carto.tool) setCartoTool(null);
  if (was) { meltNext(500); await repaint(); }
  Cartographer.refresh();
}
/** The canvas is redrawn under it (another weather, a changed setting): the bar stays, and picks up where it was. */
let away = null;
export function suspend() {
  if (!el || show || practising()) return shut(true);
  if (painting) { panel = { kind: "stage", id: painting.id }; painting = null; Cartographer.hide(); }
  playing = null; target = null; seq++; armPin(null); clearPins(); clearUndo(); setLens(null); away = scene.id;
}
export async function resume() {
  if (!el || !away) return; const id = away; away = null;
  if (!isMapScene() || homeScene()?.id !== id) return shut(true);       // another place altogether
  scene = homeScene(); render(); if (Math.floor(day) !== realDay()) await goTo(day);
}
/** The calendar turned a page: a hand that lay on today moves along with it. */
export async function newDay(from, to) {
  if (!el || show) return;
  if (Math.floor(day) === from || Math.floor(day) === to) { day = to; if (lens && !painting && !away) await goTo(to); }
  refresh();
}
/** Back to the map of today without closing, so that something can be shown on it. */
export async function toToday() {
  if (!el || show || practising()) return;
  if (painting) await stopPainting();
  playing = null; if (away) return;
  await goTo(realDay()); while (moving) await wait(40); render();
}
/** Open it at an entry (from Persona's Story, or any other module). */
export async function openAt(sceneId, id) {
  const s = game.scenes.get(sceneId); if (!s) return false;
  if (!isMapScene() || homeScene()?.id !== sceneId) {
    if (!game.user.isGM) { ui.notifications.info(`Open ${s.name} to see where it happened.`); return false; }
    await s.view(); await wait(600);
  }
  if (!el) await open(); const e = entries().find(q => q.id === id); if (!el || !e) return false;
  visit(e); return true;
}
/** One entry: its day on the line, its place on the map. */
function visit(ev) {
  armPin(null); playing = null; if (gm()) panel = { kind: "event", id: ev.id };
  goTo(ev.day, 500); render();
  if (Number.isFinite(ev.u) && scene.id === canvas.scene.id) { const r = mapRect(); canvas.animatePan({ x: r.x + ev.u * r.width, y: r.y + ev.v * r.height, duration: 900 }); }
}
export const refresh = () => { if (el && !dragging && !el.contains(document.activeElement?.matches?.("input[type=text], input[type=number]") ? document.activeElement : null)) render(); };
async function repaint() { await applySeasons(); onAtlasChanged(); }

/* ---------------------------------------------------------------- going to a day */
let moving = false, target = null;
async function goTo(d, melt = 0) {
  day = d; paintHead();
  target = { d, melt }; if (moving) return;
  moving = true;
  try {
    while (target) {
      const { d, melt } = target; target = null; const mine = ++seq;
      if (Math.floor(d) === realDay()) setLens(null);
      else {
        const atlas = await stateAt(scene, d), s = seasonAt(d);
        if (mine !== seq || !el) return;
        setLens({ sceneId: scene.id, day: d, atlas, mode: "view", season: s });
      }
      if (melt) meltNext(melt);
      await repaint();
    }
  } finally { moving = false; }
}

/* ---------------------------------------------------------------- drawing the bar */
function lineOf(d) {
  const past = d <= realDay(), all = entries(), here = all.filter(e => e.day === Math.floor(d));
  if (here.length) return here.map(e => `<b>${esc(e.name)}</b>${e.sub ? ` ${esc(e.sub)}` : ""}`).join(" · ");
  if (!past) { const s = stagesOf(scene).filter(q => !q.done && q.day <= d).at(-1); return s ? `The land after <b>${esc(s.name)}</b>${wardStage(s) ? "" : ", if nothing stops it"}` : "Nothing has changed yet"; }
  if (d === realDay()) return all.length || daysOf(scene).length > 1 ? "The land as it is now" : "The Chronicle begins today. From now on, every day of the map is remembered.";
  const last = all.filter(e => e.day < d).at(-1); return last ? `${days(Math.floor(d) - last.day)} after <b>${esc(last.name)}</b>${last.sub ? ` ${esc(last.sub)}` : ""}` : "";
}
function countdown() {
  const s = stagesOf(scene).find(q => q.final && !q.done && (gm() || q.known)); if (!s) return "";
  const n = s.day - realDay(); return `<span class="ts-chr-doom" data-tooltip="${esc(s.name)}${gm() && !s.known ? " (only you see this)" : ""}"><i class="fa-solid fa-hourglass-half"></i> ${n > 0 ? `${days(n)} left` : "The day has come"}</span>`;
}
function paintHead() {
  if (!el?.querySelector(".ts-chr-knob")) return;    // painting a stage: no line to move along
  const s = span(), now = realDay(), n = Math.floor(day) - now, sz = seasonAt(day);
  el.querySelector(".ts-chr-date").textContent = dateOf(day);
  el.querySelector(".ts-chr-when").textContent = [n === 0 ? "Today" : n < 0 ? `${days(-n)} ago` : `in ${days(n)}`, sz ? sz.season[0].toUpperCase() + sz.season.slice(1) : null].filter(x => x && x.toLowerCase() !== dateOf(day).toLowerCase()).join(", ");
  el.querySelector(".ts-chr-line").innerHTML = lineOf(day);
  const k = el.querySelector(".ts-chr-knob"); k.style.left = `${posOf(day, s) * 100}%`; k.setAttribute("aria-valuenow", Math.floor(day)); k.setAttribute("aria-valuetext", dateOf(day));
  el.classList.toggle("future", n > 0); pins();
}
const clearPins = () => { dropPins(); tellBanners(new Map()); };
/** The entries that have a place, on the map itself; what befell a kingdom is said at its banner. */
function pins() {
  if (!el || painting) return clearPins();
  const d = Math.floor(day), sel = panel?.kind === "event" ? panel.id : null;
  const said = new Map(), own = [];
  for (const e of entries().filter(e => Number.isFinite(e.u) && Number.isFinite(e.v) && (e.id === sel || e.day <= d && e.kind === "note")).map(e => ({ ...e, open: e.id === sel || e.day === d, sel: e.id === sel }))) {
    const id = bannerOf(e); if (!id) { own.push(e); continue; } const was = said.get(id); if (!was || e.sel || !was.sel && e.day >= was.day) said.set(id, { sub: e.sub, open: e.open, sel: e.sel, day: e.day });
  }
  tellBanners(said);
  drawPins(scene, own, {
    edit: gm(), click: (id) => { if (!gm()) return; panel = { kind: "event", id }; playing = null; render(); }, placed: () => render() });
}
function render() {
  if (!el) return;
  const s = span(), G = gm(), evs = entries(), st = G ? stagesOf(scene).filter(q => !q.done) : [];
  const stops = []; for (let i = 0; i <= 32; i++) { const x = i / 32, z = seasonAt(dayAt(x, s)); stops.push(`${z ? HUE[z.season] : "#8c7a5c"} ${(x * 100).toFixed(1)}%`); }
  // every entry has a mark of its own, side by side when they share a day; only a line that is full puts them together
  let marks = [], room = Math.max(8, Math.floor((el.querySelector(".ts-chr-track")?.clientWidth || el.clientWidth - 40 || 800) / SPOT) - st.length - 2);
  for (let near = -1; ; near = near < 0 ? 0 : near + 0.006) { marks = []; for (const e of evs) { const x = posOf(e.day, s), m = marks.at(-1); if (m && x - m.x <= near) m.list.push(e); else marks.push({ x, list: [e] }); } if (marks.length <= room || near > 1) break; }
  el.classList.toggle("painting", !!painting);
  if (painting) {
    clearPins();
    el.innerHTML = `<div class="ts-chr-head"><div class="ts-chr-title"><span class="ts-chr-date">${esc(painting.name)}</span><span class="ts-chr-when">${esc([...new Set([dateOf(painting.day), `In ${days(Math.max(0, painting.day - s.now))}`])].join(", "))}</span></div>
      <div class="ts-chr-acts"><button type="button" class="ts-chr-main" data-c="done"><i class="fa-solid fa-check"></i> Done</button></div></div>
      <p class="ts-chr-line">${wardStage(painting) ? "Click the map to place a circle, or click a circle to move, change or break it. All of it happens on that day." : "Paint the corruption as it will be on that day. Everything you change belongs to this stage only."}</p>`;
    return;
  }
  el.innerHTML = `
    ${G && panel ? panelHTML() : ""}
    <div class="ts-chr-head">
      <button type="button" class="ts-chr-round" data-c="play" aria-label="${playing ? "Pause" : "Play from the beginning"}" data-tooltip="${playing ? "Pause" : "Play from the beginning"}"><i class="fa-solid ${playing ? "fa-pause" : "fa-play"}"></i></button>
      <div class="ts-chr-title"><span class="ts-chr-date"></span><span class="ts-chr-when"></span></div>
      ${countdown()}
      <div class="ts-chr-acts">${G ? `
        <button type="button" data-c="perform" data-tooltip="Everyone on this map watches the campaign so far"><i class="fa-solid fa-users"></i> Play for everyone</button>
        <button type="button" data-c="note" data-tooltip="Write something down on this day"><i class="fa-solid fa-feather"></i> Write</button>
        <button type="button" data-c="stage" data-tooltip="Paint what the corruption will be on a day to come"><i class="fa-solid fa-skull"></i> Stage</button>
        <button type="button" data-c="ward" data-tooltip="A circle of protection that rises, moves or breaks on a day to come"><i class="fa-solid fa-shield-halved"></i> Ward</button>` : ""}
        ${G ? `<button type="button" class="ts-chr-round" data-c="clean" aria-label="Clean up the Chronicle" data-tooltip="Clean up: forget old entries and days"><i class="fa-solid fa-broom"></i></button>` : ""}
        <button type="button" class="ts-chr-round" data-c="guide" aria-label="How this works" data-tooltip="How this works"><i class="fa-solid fa-question"></i></button>
        <button type="button" class="ts-chr-round" data-c="close" aria-label="Close" data-tooltip="Close"><i class="fa-solid fa-xmark"></i></button></div>
    </div>
    <div class="ts-chr-track">
      <div class="ts-chr-band" style="background:linear-gradient(90deg,${stops.join(",")})"></div>
      ${G ? `<div class="ts-chr-ahead" style="left:${s.cut * 100}%"></div>` : ""}
      ${[...new Set(evs.map(e => posOf(e.day, s)))].map(x => `<span class="ts-chr-dot" style="left:${x * 100}%"></span>`).join("")}
      ${marks.map(m => `<button type="button" class="ts-chr-mark ${m.list.every(e => !e.pub) ? "secret" : ""} ${m.list.some(e => e.id === panel?.id) ? "on" : ""}" style="left:${m.x * 100}%" data-x="${m.x}" data-c="event" data-id="${m.list.some(e => e.id === panel?.id) ? panel.id : m.list.at(-1).id}" data-ids="${m.list.map(e => e.id).join(",")}" aria-label="${esc(m.list.map(e => e.name).join(", "))}" data-tooltip="${esc(m.list.map(e => `${e.name} ${e.sub ?? ""} (${dateOf(e.day)})`.trim()).join(" · "))}"><i class="fa-solid ${ICON[m.list.at(-1).kind] ?? ICON.note}"></i>${m.list.length > 1 ? `<sup>${m.list.length}</sup>` : ""}</button>`).join("")}
      ${st.map(q => `<button type="button" class="ts-chr-stage ${q.final ? "final" : ""} ${wardStage(q) ? "ward" : ""} ${stageEmpty(q) ? "empty" : ""} ${panel?.id === q.id ? "on" : ""}" style="left:${posOf(q.day, s) * 100}%" data-x="${posOf(q.day, s)}" data-stage="${q.id}" data-tooltip="${esc(q.name)}, ${esc(dateOf(q.day))}. Drag it to another day." aria-label="${esc(q.name)}"><i class="fa-solid ${wardStage(q) ? "fa-shield-halved" : q.final ? "fa-skull-crossbones" : "fa-skull"}"></i></button>`).join("")}
      ${G ? `<span class="ts-chr-now" style="left:${s.cut * 100}%">Today</span>` : ""}
      <div class="ts-chr-knob" tabindex="0" role="slider" aria-label="Day" aria-valuemin="${s.first}" aria-valuemax="${s.last}"></div>
    </div>
    <p class="ts-chr-line"></p>`;
  paintHead();
  const track = el.querySelector(".ts-chr-track"); track.addEventListener("pointerdown", (e) => grab(e, track)); spread();
}
/** Marks that would lie on top of each other make room, as close to their own day as they can. */
const SPOT = 30;
function spread() {
  const track = el?.querySelector(".ts-chr-track"), W = track?.clientWidth; if (!W) return;
  const all = [...track.querySelectorAll("[data-x]")].map(b => ({ b, x: Number(b.dataset.x) * W })).sort((a, b) => a.x - b.x), packs = [];
  for (const m of all) {
    let p = { list: [m], mid: m.x };
    for (let q; (q = packs.at(-1)) && q.mid + q.list.length * SPOT / 2 > p.mid - p.list.length * SPOT / 2;) { packs.pop(); const list = [...q.list, ...p.list]; p = { list, mid: list.reduce((n, i) => n + i.x, 0) / list.length }; }
    const half = p.list.length * SPOT / 2; p.mid = Math.max(half - SPOT / 2, Math.min(W - half + SPOT / 2, p.mid)); packs.push(p);
  }
  for (const p of packs) p.list.forEach((m, i) => { m.b.style.left = `${p.mid + (i - (p.list.length - 1) / 2) * SPOT}px`; });
}
window.addEventListener("resize", () => { if (el && !dragging) spread(); });
function panelHTML() {
  if (panel.kind === "event") {
    const e = eventsOf(scene).find(q => q.id === panel.id); if (!e) { panel = null; return ""; }
    return `<div class="ts-chr-panel" data-kind="event"><div class="ts-chr-grid">
      <label class="wide">What happened <input type="text" name="name" value="${esc(e.name)}"></label>
      <label class="wide">In a few words <input type="text" name="sub" value="${esc(e.sub)}" placeholder="optional"></label></div>
      <label class="ts-chr-delay">On the day <input type="number" name="ago" min="0" step="1" value="${Math.abs(realDay() - e.day)}"> <select name="side" aria-label="Before or after today"><option value="-1">days ago</option><option value="1" ${e.day > realDay() ? "selected" : ""}>days from now</option></select> <span class="ts-chr-dim">(or drag its mark along the line)</span></label>
      ${e.day > realDay() ? `<label class="ts-chr-delay">When the day comes <select name="how">${[["show", "Everyone watches it"], ["quiet", "Players find it in the Chronicle"], ["ask", "Ask me first"], ["secret", "Remind only me"]].map(([k, l]) => `<option value="${k}" ${(e.how ?? "show") === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>`
        : `<label class="ts-check"><input type="checkbox" name="pub" ${e.pub ? "checked" : ""}> Players see it</label>`}
      ${armed() === e.id ? `<p class="ts-chr-tip ts-chr-arm"><i class="fa-solid fa-location-crosshairs"></i> Click the map where it happened.</p>` : ""}
      <div class="ts-chr-row"><button type="button" class="ts-chr-main" data-c="${armed() === e.id ? "pinStop" : "pin"}"><i class="fa-solid fa-location-dot"></i> ${armed() === e.id ? "Not on the map" : Number.isFinite(e.u) ? "Move it on the map" : "Put it on the map"}</button>
        ${Number.isFinite(e.u) && armed() !== e.id ? `<button type="button" data-c="pinOff" data-tooltip="Take it off the map"><i class="fa-solid fa-location-pin-lock"></i> Off the map</button>` : ""}${e.day <= realDay() ? `<button type="button" data-c="tell" data-tooltip="Everyone's view goes there and reads it"><i class="fa-solid fa-users"></i> Show it to everyone</button>` : ""}<button type="button" data-c="eventDel"><i class="fa-solid fa-trash"></i> Delete</button><button type="button" data-c="panelClose">Close</button></div></div>`;
  }
  const q = stagesOf(scene).find(x => x.id === panel.id); if (!q) { panel = null; return ""; }
  const W = wardStage(q);
  return `<div class="ts-chr-panel" data-kind="stage"><div class="ts-chr-grid">
    <label class="wide">Name <input type="text" name="name" value="${esc(q.name)}"></label>
    <label>Days from today <input type="number" name="in" min="1" step="1" value="${q.day - realDay()}"></label>
    <label>When the day comes <select name="how"><option value="show" ${q.how === "show" ? "selected" : ""}>Everyone watches it</option><option value="quiet" ${q.how === "quiet" ? "selected" : ""}>It changes quietly</option><option value="ask" ${q.how === "ask" ? "selected" : ""}>Ask me first</option></select></label></div>
    ${W || q.how === "quiet" ? "" : `<label class="ts-chr-sub">Under the name <input type="text" name="motto" maxlength="120" value="${esc(q.motto ?? tideLine(q))}" placeholder="nothing"></label>`}
    ${W ? "" : `<label class="ts-check"><input type="checkbox" name="final" ${q.final ? "checked" : ""}> This is the end of the land (starts a countdown)</label>
    ${q.final ? `<label class="ts-check"><input type="checkbox" name="known" ${q.known ? "checked" : ""}> Players see the countdown</label>` : ""}
    <label class="ts-chr-delay">Each fallen lord delays all coming stages by <input type="number" name="delay" min="0" step="1" value="${delayOf(scene)}"> days</label>`}
    ${stageEmpty(q) ? `<p class="ts-chr-tip">${W ? "No circle set yet: place one, or open an existing one to move it or let it fall." : "Nothing painted yet: when its day comes, the map stays as it is."}</p>` : ""}
    <div class="ts-chr-row"><button type="button" class="ts-chr-main" data-c="paint"><i class="fa-solid ${W ? "fa-shield-halved" : "fa-paintbrush"}"></i> ${W ? "Set the circles" : "Paint this stage"}</button>
      <button type="button" data-c="now" data-tooltip="Bring it in today"><i class="fa-solid fa-forward"></i> Bring it now</button>
      <button type="button" data-c="stageDel"><i class="fa-solid fa-trash"></i> Delete</button><button type="button" data-c="panelClose">Close</button></div></div>`;
}

/* ---------------------------------------------------------------- hands on it */
let dragging = null;
function grab(e, track) {
  if (e.button !== 0) return;
  const pin = e.target.closest("[data-stage]"), mark = e.target.closest(".ts-chr-mark"); if (mark) return gm() ? slideMark(e, mark, track) : undefined;
  e.preventDefault(); playing = null;
  const r = track.getBoundingClientRect(), s = span(), at = (ev) => clamp(dayAt(clamp((ev.clientX - r.left) / r.width, 0, 1), s), s.first, s.last);
  let moved = false; const x0 = e.clientX; dragging = pin ? "stage" : "day";
  const move = (ev) => {
    if (Math.abs(ev.clientX - x0) > 3) moved = true;
    if (pin) { if (moved) { const d = Math.max(s.now + 1, at(ev)); pin.style.left = `${posOf(d, s) * 100}%`; pin.dataset.day = d; el.querySelector(".ts-chr-line").textContent = [...new Set([dateOf(d), `In ${days(d - s.now)}`])].join(", "); } }
    else if (at(ev) !== Math.floor(day)) goTo(at(ev));
  };
  const up = async () => {
    window.removeEventListener("pointermove", move, true); window.removeEventListener("pointerup", up, true); window.removeEventListener("pointercancel", up, true); dragging = null;
    if (pin) {
      const id = pin.dataset.stage; panel = { kind: "stage", id };
      if (moved && pin.dataset.day) await updateStage(scene, id, { day: Number(pin.dataset.day) });
      const q = stagesOf(scene).find(x => x.id === id); if (q) goTo(q.day, 500);
    }
    render();
  };
  window.addEventListener("pointermove", move, true); window.addEventListener("pointerup", up, true); window.addEventListener("pointercancel", up, true);
  if (!pin) move(e);
}
/** An entry dragged along the line happened on another day. A plain click still opens it. */
let slid = false;
function slideMark(e, mark, track) {
  const r = track.getBoundingClientRect(), s = span(), x0 = e.clientX, id = mark.dataset.id; let d = null; slid = false;
  const move = (ev) => { if (d === null && Math.abs(ev.clientX - x0) <= 3) return; dragging = "mark"; d = clamp(dayAt(clamp((ev.clientX - r.left) / r.width, 0, 1), s), s.first, s.last); mark.style.left = `${posOf(d, s) * 100}%`; mark.style.zIndex = 5; el.querySelector(".ts-chr-line").textContent = dateOf(d); };
  const up = async () => {
    window.removeEventListener("pointermove", move, true); window.removeEventListener("pointerup", up, true); window.removeEventListener("pointercancel", up, true); dragging = null;
    if (d === null) return; slid = true; setTimeout(() => { slid = false; }, 80);
    panel = { kind: "event", id }; await moveEvent(scene, id, d); goTo(d, 400); render();
  };
  window.addEventListener("pointermove", move, true); window.addEventListener("pointerup", up, true); window.addEventListener("pointercancel", up, true);
}
function onKey(e) {
  if (e.target?.matches?.("input[type=text], input[type=number], textarea, select, [contenteditable]")) return;
  const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
  if (e.key === "Escape" && document.getElementById("tarlan-sandbox-guide")) return;      // the lesson closes first
  if (e.key === "Escape") { stop(); if (armed()) { armPin(null); return render(); } if (painting) return stopPainting(); if (show) { sees?.(); return; } return shut(); }
  if (painting || show || !el?.contains(document.activeElement)) return;
  const s = span(), step = { ArrowLeft: -1, ArrowRight: 1, PageDown: -30, PageUp: 30 }[e.key];
  if (step) { stop(); playing = null; goTo(clamp(Math.floor(day) + step, s.first, s.last)); }
}
async function onClick(e) {
  const b = e.target.closest("[data-c]"); if (!b) return;
  const act = b.dataset.c;
  if (act === "close") return shut();
  if (act === "guide") return (await import("./guide.js")).open();
  if (act === "play") { if (playing) { playing = null; return render(); } return play(); }
  if (act === "event") {
    if (slid) return;
    // several entries on one mark: every click opens the next of them
    const ids = (b.dataset.ids ?? b.dataset.id).split(","), at = ids.indexOf(panel?.id), ev = eventsOf(scene).find(q => q.id === (at >= 0 ? ids[(at + 1) % ids.length] : b.dataset.id)); if (ev) visit(ev);
    return;
  }
  if (!gm() && act !== "done") return;
  if (act === "clean") {
    const now = realDay(), ev = eventsOf(scene), n = ev.filter(q => q.day <= now).length, m = ev.length - n + stagesOf(scene).filter(q => !q.done).length, d = daysOf(scene).length, row = (k, on, l, t) => `<label class="ts-check"><input type="checkbox" name="${k}" ${on ? "checked" : ""}> <span>${l} <small>${t}</small></span></label>`;
    const pick = await foundry.applications.api.DialogV2.wait({ window: { title: "Clean up the Chronicle" }, classes: ["tarlan-sandbox", "embermark", "ts-place-dialog"],
      content: `<p>What should be forgotten? It is forgotten on every copy of this map, and cannot be brought back. The map of today stays as it is.</p>${row("past", true, "What has happened", `${n} ${n === 1 ? "entry" : "entries"}`)}${row("days", true, "How the land looked on past days", `${d} ${d === 1 ? "day" : "days"} remembered`)}${row("ahead", false, "What is still to come", `${m} ${m === 1 ? "entry or stage" : "entries and stages"}`)}`,
      buttons: [{ action: "go", label: "Forget it", icon: "fa-solid fa-broom", callback: (_e, b) => Object.fromEntries(["past", "days", "ahead"].map(k => [k, b.form.elements[k].checked])) }, { action: "no", label: "Keep everything", icon: "fa-solid fa-xmark", default: true, callback: () => null }], rejectClose: false }).catch(() => null);
    if (!pick || typeof pick !== "object") return; panel = null; armPin(null); await toToday(); await clearBook(pick); return render();
  }
  if (act === "perform") { await shut(); return tellMoment({ kind: "chronicle" }, scene); }
  if (act === "note") { const id = await addEvent(scene, { day: Math.floor(day), name: "A new entry" }); panel = { kind: "event", id }; pinOn(id); render(); const i = el?.querySelector('.ts-chr-panel [name="name"]'); i?.focus(); i?.select(); return; }
  if (act === "stage" || act === "ward") { const last = Math.max(realDay(), ...stagesOf(scene).filter(q => !q.done).map(q => q.day)); const id = await newStage(scene, day > realDay() ? day : act === "ward" ? realDay() + 7 : last + 30, act === "ward" ? "ward" : "plague"); panel = { kind: "stage", id }; const q = stagesOf(scene).find(x => x.id === id); goTo(q.day); return render(); }
  if (act === "tell") {
    const e = eventsOf(scene).find(q => q.id === panel?.id); if (!e) return;
    if (!e.pub) await updateEvent(scene, e.id, { pub: true });
    await toToday(); return tellEntry(scene, e);
  }
  if (act === "pin") { pinOn(panel.id); return render(); }
  if (act === "pinStop") { armPin(null); return render(); }
  if (act === "pinOff") { await updateEvent(scene, panel.id, { u: null, v: null }); return render(); }
  if (act === "panelClose") { armPin(null); panel = null; return render(); }
  if (act === "eventDel") { const id = panel.id; panel = null; armPin(null); await updateEvent(scene, id, null); return render(); }
  if (act === "stageDel") {
    const q = stagesOf(scene).find(x => x.id === panel?.id); if (!q) return;
    if (!stageEmpty(q) && !await foundry.applications.api.DialogV2.confirm({ window: { title: `Delete "${q.name}"` }, content: "<p>What you painted for this stage is lost.</p>" }).catch(() => false)) return;
    panel = null; await updateStage(scene, q.id, null); goTo(realDay(), 400); return render();
  }
  if (act === "now") { const id = panel.id, q = stagesOf(scene).find(x => x.id === id); await shut(); return arrive(scene, id, q.how !== "quiet"); }
  if (act === "paint") return paintStage(panel.id);
  if (act === "done") return stopPainting();
}
/** The next click on the map is where this entry belongs; what is being typed is kept. */
function pinOn(id) {
  armPin(id, async (at) => {
    const box = el?.querySelector('.ts-chr-panel[data-kind="event"]'), said = box && panel?.id === id ? { name: box.querySelector('[name="name"]').value.trim() || "A new entry", sub: box.querySelector('[name="sub"]').value } : {};
    document.activeElement?.blur?.(); await updateEvent(scene, id, { ...said, ...at }); render();
  }, scene);
}
async function onChange(e) {
  const f = e.target, box = f.closest(".ts-chr-panel"); if (!box || !panel) return;
  const v = f.type === "checkbox" ? f.checked : f.value;
  if (box.dataset.kind === "event" && (f.name === "ago" || f.name === "side")) { const d = realDay() + Number(box.querySelector('[name="side"]').value) * Math.max(0, Math.round(Number(box.querySelector('[name="ago"]').value)) || 0); await moveEvent(scene, panel.id, d); goTo(d, 400); }
  else if (box.dataset.kind === "event") await updateEvent(scene, panel.id, { [f.name]: v });
  else if (f.name === "delay") await setDelay(scene, Number(v));
  else if (f.name === "in") { const d = realDay() + Math.max(1, Math.round(Number(v)) || 1); await updateStage(scene, panel.id, { day: d }); goTo(d, 400); }
  else await updateStage(scene, panel.id, { [f.name]: v });
  render();
}

/* ---------------------------------------------------------------- painting a stage */
async function paintStage(id) {
  if (scene.id !== canvas.scene.id) return ui.notifications.warn(`Open ${scene.name} to paint its stages.`);
  const q = stagesOf(scene).find(x => x.id === id); if (!q) return;
  seq++; target = null; while (moving) await wait(40);
  armPin(null); const p = await stagePainter(scene, id);
  painting = q; playing = null; clearUndo();
  const hold = (atlas) => setLens({ sceneId: scene.id, day: q.day, atlas, mode: "stage", season: seasonAt(q.day), save, wardName: wardStage(q) ? q.name : null });
  async function save(out) { if (painting !== q) return; hold(out); await p.save(out); painting.name = stagesOf(scene).find(x => x.id === id)?.name ?? q.name; render(); await repaint(); Cartographer.refresh(); }
  hold(p.atlas); render(); meltNext(400); await repaint();
  Cartographer.show(); setCartoTool(wardStage(q) ? "ward" : "lords");
}
export async function stopPainting() {
  if (!painting) return;
  const q = painting; await Cartographer.hide(); if (carto.tool) setCartoTool(null); await wait(60);
  painting = null; clearUndo(); setLens(null); panel = { kind: "stage", id: q.id };
  await goTo(q.day); render();
}

/* ---------------------------------------------------------------- playing it */
async function play() {
  const s = span(), evs = entries(), me = playing = {};
  const begin = Math.max(s.first, Math.min(s.now - 1, daysOf(scene)[0] ?? s.now, ...evs.map(e => e.day))), stop = Math.floor(day) >= s.now || Math.floor(day) <= begin ? begin : Math.floor(day);
  const set = new Set([stop, s.now, ...evs.map(e => e.day), ...daysOf(scene)]); for (let i = 1; i < 18; i++) set.add(Math.round(s.first + (s.now - s.first) * i / 18));
  let line = [...set].filter(d => d >= stop && d <= s.now).sort((a, b) => a - b); const told = new Set(evs.map(e => e.day));
  // a long campaign: keep every event and thin out the quiet days between them
  while (line.length > 40 && line.some((d, i) => i && i < line.length - 1 && !told.has(d))) { let n = 0; line = line.filter((d, i) => !i || i === line.length - 1 || told.has(d) || n++ % 2); if (n < 2) break; }
  render();
  for (const d of line) {
    if (playing !== me || !el) return;
    await goTo(d, 700); while (moving) await wait(30);
    await wait(told.has(d) ? (show ? 2600 : 2000) : 620);
  }
  if (playing === me) { playing = null; if (el) render(); }
}
/** The GM plays it for the table: the whole map, the bar alone, and then back to where everyone was. */
export async function perform() {
  if (!canvas?.ready || !isMapScene()) return;
  await shut(); await open(); if (!el) return;
  show = true; day = span().first;
  const back = { x: canvas.stage.pivot.x, y: canvas.stage.pivot.y, scale: canvas.stage.scale.x }, r = mapRect();
  document.body.classList.add("ts-chronicle-show"); render();
  canvas.animatePan({ x: r.x + r.width / 2, y: r.y + r.height / 2, scale: Math.min(window.innerWidth / r.width, window.innerHeight / r.height), duration: 1200 });
  const skipped = new Promise(res => { sees = res; });
  await Promise.race([wait(1300).then(play).then(() => wait(1800)), skipped]); sees = null;
  if (!el || !show) return;
  show = false; await shut();
  if (canvas?.ready) canvas.animatePan({ ...back, duration: 1200 });
}
