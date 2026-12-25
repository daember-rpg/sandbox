/**
 * The Chronicle's entries on the map: a small seal where each thing happened. They are there while the
 * Chronicle is open. The GM puts one down with a click and drags it anywhere; players only read them.
 */
import { worldOf, toArea, toWorldUV, toUV, fromUV } from "../atlas.js";

const esc = (t) => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
let box = null, list = [], opts = {}, home = null, arm = null, drag = null;
const area = () => home && canvas.scene?.id !== home.id ? worldOf()?.area ?? null : null;
/** Where a point of the map is on the screen right now. The stage's own transform is only brought up to date when it is next drawn. */
export const toScreen = (p) => { const s = canvas.stage; return { x: (p.x - s.pivot.x) * s.scale.x + s.position.x, y: (p.y - s.pivot.y) * s.scale.y + s.position.y }; };
/** A point on the screen → where that is on the world map the Chronicle belongs to; null off the map. */
export function placeAt(x, y, scene = null) {
  if (scene) home = scene;
  const { u, v } = toUV(canvas.canvasCoordinatesFromClient({ x, y })); if (u < 0 || v < 0 || u > 1 || v > 1) return null;
  const A = area(), q = A ? toWorldUV(A, u, v) : { u, v }; return { u: +q.u.toFixed(5), v: +q.v.toFixed(5) };
}
const view = () => canvas?.app?.view ?? canvas?.app?.canvas;

export function drawPins(scene, events, o) {
  home = scene; opts = o; list = events; if (drag) return;
  if (!box) { box = document.createElement("div"); box.id = "tarlan-sandbox-pins"; box.className = "tarlan-sandbox"; document.body.append(box); box.addEventListener("pointerdown", grab); }
  box.innerHTML = events.map(e => `<button type="button" class="ts-pin ${e.open ? "open" : ""} ${e.sel ? "sel" : ""} ${e.pub ? "" : "secret"}" data-id="${esc(e.id)}" aria-label="${esc(e.name)}"><i class="fa-solid fa-feather"></i><span><b>${esc(e.name)}</b>${e.sub ? `<small>${esc(e.sub)}</small>` : ""}</span></button>`).join("");
  settle();
}
function settle() {
  if (!box || !canvas?.ready) return; const A = area();
  for (const b of box.children) {
    const e = list.find(q => q.id === b.dataset.id); if (!e || drag?.b === b) continue;
    const q = A ? toArea(A, e.u, e.v) : e, off = q.u < 0 || q.v < 0 || q.u > 1 || q.v > 1; b.style.display = off ? "none" : ""; if (off) continue;
    const p = toScreen(fromUV(q.u, q.v)); b.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`;
  }
}
export function clearPins() { armPin(null); drag = null; box?.remove(); box = null; list = []; }
function grab(e) {
  const b = e.target.closest(".ts-pin"); if (!b || e.button !== 0) return; e.preventDefault(); e.stopPropagation();
  const id = b.dataset.id, x0 = e.clientX, y0 = e.clientY; let moved = false; if (opts.edit) drag = { b };
  const move = (ev) => { if (!opts.edit || !moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return; moved = true; b.classList.add("held"); b.style.transform = `translate(${ev.clientX}px, ${ev.clientY}px)`; };
  const up = async (ev) => {
    for (const t of ["pointerup", "pointercancel"]) window.removeEventListener(t, up, true); window.removeEventListener("pointermove", move, true); drag = null;
    if (!moved) { b.classList.toggle("open"); return opts.click?.(id); }
    const at = ev.type === "pointerup" ? placeAt(ev.clientX, ev.clientY) : null; if (!at) return settle();
    await (await import("../chronicle.js")).updateEvent(home, id, at); opts.placed?.();
  };
  window.addEventListener("pointermove", move, true); for (const t of ["pointerup", "pointercancel"]) window.addEventListener(t, up, true);
}

/* ---------------------------------------------------------------- the next click on the map */
export const armed = () => arm?.id ?? null;
export function armPin(id, done = null, scene = home) { arm = id ? { id, done } : null; if (scene) home = scene; document.body.classList.toggle("ts-pin-arm", !!id); }
window.addEventListener("pointerdown", (e) => {
  if (!arm || e.button !== 0 || e.target !== view()) return;
  const at = placeAt(e.clientX, e.clientY); e.preventDefault(); e.stopImmediatePropagation(); if (!at) return;
  const done = arm.done; armPin(null); done?.(at, e);
}, { capture: true });
/**
 * What lies over the map as plain page elements has to follow the camera in the very frame it moves. Foundry tells of a
 * pan only when it is over, so the camera itself is watched, just before each picture is drawn.
 */
const followers = new Set(); let eye = "", watched = null;
const watch = () => { const s = canvas?.stage; if (!s || !canvas.ready) return; const k = [s.pivot.x, s.pivot.y, s.scale.x, s.position.x, s.position.y].join(); if (k === eye) return; eye = k; for (const f of followers) try { f(); } catch { /* the map is going away */ } };
export function onCamera(fn) { followers.add(fn); }
Hooks.on("canvasReady", () => { const t = canvas.app?.ticker; if (t && watched !== t) { watched = t; t.add(watch, null, -24); } eye = ""; });
onCamera(settle); Hooks.on("canvasPan", () => { eye = ""; watch(); });
