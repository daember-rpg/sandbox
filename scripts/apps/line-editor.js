/**
 * Drawing on the map by clicking: a ship's route or a kingdom's borders. Click to add points, pull a point to move it,
 * pull a small one to add between, double-click to take one away; Undo, Done and Cancel stand on the screen.
 */
import { armPin, placeAt, toScreen, onCamera } from "./chronicle-pins.js";
import { worldOf, toArea, fromUV, toUV } from "../atlas.js";
import { homeScene } from "../chronicle.js";

const esc = (t) => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
let edit = null;
export const editingLine = () => !!edit;
const screenOf = ([u, v]) => { if (edit?.here) return toScreen(fromUV(u, v)); const home = homeScene(), A = canvas.scene.id === home?.id ? null : worldOf()?.area, q = A ? toArea(A, u, v) : { u, v }; return toScreen(fromUV(q.u, q.v)); };
/**
 * { scene, path, closed: a border rather than a route, min: fewest points, title, bad(a, b): why b may not follow a,
 *   done(path) }. A new line grows with every click on the map; one that was there before is only bent.
 */
export function editLine(o) {
  stopLine(); edit = { min: 2, ...o, path: (o.path ?? []).map(p => [...p]), grows: o.grows ?? !(o.path?.length), past: [], el: document.createElement("div") };
  edit.el.id = "tarlan-sandbox-line"; edit.el.className = "tarlan-sandbox embermark"; edit.el.innerHTML = `<svg width="100%" height="100%"></svg><div class="ts-line-dots"></div>`;
  edit.bar = document.createElement("div"); edit.bar.className = "tarlan-sandbox embermark ts-line-bar"; edit.bar.setAttribute("role", "toolbar"); edit.bar.setAttribute("aria-label", o.title);
  edit.bar.innerHTML = `<div><b>${esc(o.title)}</b><small></small></div><button type="button" class="ts-btn" data-l="undo"><i class="fa-solid fa-rotate-left"></i> Undo</button><button type="button" class="ts-btn" data-l="cancel">Cancel</button><button type="button" class="ts-btn go" data-l="done"><i class="fa-solid fa-check"></i> Done</button>`;
  document.body.append(edit.el, edit.bar); edit.el.addEventListener("pointerdown", grab);
  edit.el.addEventListener("dblclick", (e) => { const i = e.target.closest("[data-i]")?.dataset.i; if (i === undefined) return; if (edit.path.length <= edit.min && !edit.grows) return; keep(); edit.path.splice(Number(i), 1); show(); });
  edit.bar.addEventListener("click", (e) => { const l = e.target.closest("[data-l]")?.dataset.l; if (l === "undo") back(); if (l === "cancel") stopLine(); if (l === "done") finish(); });
  if (edit.grows) next(); show();
}
/** Where on the map: on the campaign's own (kingdoms, routes), or on this very one (`here`: roads and rivers). */
const where = (e, q) => { if (!q.here) return placeAt(e.clientX, e.clientY, q.scene); const p = toUV(canvas.canvasCoordinatesFromClient({ x: e.clientX, y: e.clientY })); return p.u < 0 || p.v < 0 || p.u > 1 || p.v > 1 ? null : p; };
const keep = () => { edit.past.push(edit.path.map(p => [...p])); };
const back = () => { const p = edit.past.pop(); if (p) { edit.path = p; show(); } };
function next() {
  armPin("line", (at, e) => { if (edit?.here && e) at = where(e, edit); if (!edit || !at) return; const p = [at.u, at.v], last = edit.path.at(-1), why = edit.bad?.(last, p); if (why) ui.notifications.warn(why); else { keep(); edit.path.push(p); } next(); show(); }, edit.scene);
}
function finish() { if (edit.path.length < edit.min) return ui.notifications.warn(edit.closed ? "Click at least three corners around the land." : edit.ask ? "Click at least two points." : "Click at least two points at sea."); const { path, done } = edit; stopLine(); done(path.map(p => p.map(n => +n.toFixed(4)))); }
export function stopLine() { if (!edit) return; const { stopped } = edit; armPin(null); edit.el.remove(); edit.bar.remove(); edit = null; stopped?.(); }
function show() {
  if (!edit) return; const P = edit.path.map(screenOf), n = P.length, f = (x) => x.toFixed(1), loop = edit.closed && n > 2;
  edit.el.querySelector("svg").innerHTML = `<polyline class="reach open"/>` + (n > 1 ? ["under", "over"].map(c => `<${loop ? "polygon" : "polyline"} class="${c} ${loop ? "" : "open"}" points="${P.map(p => `${f(p.x)},${f(p.y)}`).join(" ")}"/>`).join("") : "");
  aim(); const mids = P.slice(0, loop ? n : n - 1).map((a, i) => { const b = P[(i + 1) % n]; return Math.hypot(a.x - b.x, a.y - b.y) > 46 ? `<b class="mid" data-m="${i}" style="left:${f((a.x + b.x) / 2)}px;top:${f((a.y + b.y) / 2)}px"></b>` : ""; });
  edit.el.querySelector(".ts-line-dots").innerHTML = mids.join("") + P.map((p, i) => `<b data-i="${i}" class="${edit.grows && edit.closed && !i && n >= edit.min ? "first" : ""}" style="left:${f(p.x)}px;top:${f(p.y)}px"></b>`).join("");
  edit.bar.querySelector("small").textContent = n < edit.min ? edit.closed ? "Click around the land, corner by corner." : edit.ask ?? "Click along the way, on the water." : edit.grows ? edit.closed ? "Click the first point, or Done, to close it." : "Click to go on, or pull a point to move it." : "Pull a point to move it. Double-click takes it away.";
  edit.bar.querySelector("[data-l=undo]").disabled = !edit.past.length; edit.bar.querySelector("[data-l=done]").disabled = n < edit.min;
}
function grab(e) {
  const t = e.target.closest(".ts-line-dots b"); if (!t || !edit || e.button !== 0) return; e.preventDefault(); e.stopPropagation(); const add = t.dataset.m !== undefined, x0 = e.clientX, y0 = e.clientY; let i = Number(add ? t.dataset.m : t.dataset.i), put = false;
  const move = (ev) => { if (!put && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3) return; const at = where(ev, edit); if (!at) return; if (!put) { keep(); if (add) edit.path.splice(++i, 0, [at.u, at.v]); put = true; } edit.path[i] = [at.u, at.v]; show(); };
  const up = () => { removeEventListener("pointermove", move, true); for (const k of ["pointerup", "pointercancel"]) removeEventListener(k, up, true); if (!put && edit?.grows && edit.closed && i === 0 && !add && edit.path.length >= edit.min) return finish(); if (!put || !edit?.bad) return; const n = edit.path.length, w = (i > 0 && edit.bad(edit.path[i - 1], edit.path[i])) || (i < n - 1 && edit.bad(edit.path[i], edit.path[i + 1])) || edit.bad(null, edit.path[i]); if (w) { ui.notifications.warn(w); back(); } };
  addEventListener("pointermove", move, true); for (const k of ["pointerup", "pointercancel"]) addEventListener(k, up, true);
}
onCamera(() => show());
window.addEventListener("pointermove", (e) => { if (!edit?.grows || e.buttons) return; edit.mouse = e.target.closest?.(".ts-line-bar, .application") ? null : { x: e.clientX, y: e.clientY }; aim(); });
/** From the last point to the hand, and back to the first: how it would close. */
function aim() { const l = edit?.el.querySelector(".reach"), P = edit?.path; if (!l) return; l.setAttribute("points", edit.grows && P.length && edit.mouse ? [screenOf(P.at(-1)), edit.mouse, ...(edit.closed && P.length > 1 ? [screenOf(P[0])] : [])].map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ") : ""); }
window.addEventListener("keydown", (e) => {
  if (!edit || e.target?.matches?.("input, textarea, select")) return; const z = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z"; if (!z && !["Escape", "Enter", "Backspace"].includes(e.key)) return;
  e.preventDefault(); e.stopImmediatePropagation(); if (z || e.key === "Backspace") back(); else if (e.key === "Enter") finish(); else stopLine();
}, true);
