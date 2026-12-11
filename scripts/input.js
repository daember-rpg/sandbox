/**
 * Pointer input for the Sandbox tools (brush, route planner, calibration pick).
 * Listens in the capture phase on window and only swallows LEFT clicks on the canvas
 * while one of our tools is active, so panning, zooming and token dragging keep working otherwise.
 */
import { MODULE_ID, FLAGS, FOG } from "./constants.js";
import { hexAt, key, hexesInRadius } from "./hexmath.js";
import * as overlay from "./overlay.js";
import * as store from "./store.js";
import { partyLocation, getPartyToken, partyHexOf, stepTo } from "./party.js";
import { hexDistance } from "./hexmath.js";
import { addWaypoint, removeLastWaypoint, canEditRoute } from "./route.js";

export const tool = { name: null, pickCallback: null };
/** kind: what is painted (terrain | road | fog); erase: rub it out instead (Alt while painting erases too). */
export const brush = { kind: "terrain", erase: false, terrain: "forest", fog: FOG.EXPLORED, radius: 0 };
let altErase = false;
const erasing = () => brush.erase || altErase;

const listeners = new Set();
export function onToolChange(fn) { listeners.add(fn); }
function emit(opts) { for (const fn of listeners) fn(tool.name, opts); }

export function setTool(name, opts = {}) {
  if (name && name !== "pick" && name !== "planner" && !game.user.isGM) return;
  tool.name = name;
  if (name !== "pick") tool.pickCallback = null;
  overlay.setEditing(name === "brush");
  overlay.setCursor(null);
  emit(opts);
}

/** Ask the user to click a point on the canvas. Resolves with canvas coordinates. */
export function pickPoint() {
  return new Promise(resolve => { tool.pickCallback = resolve; setTool("pick"); });
}

let painting = null; // Map key -> value while dragging

const view = () => canvas?.app?.view ?? canvas?.app?.canvas;
const onCanvas = (e) => canvas?.ready && e.target === view();
const toWorld = (e) => {
  const p = canvas.canvasCoordinatesFromClient({ x: e.clientX, y: e.clientY });
  const T = overlay.transform();
  return T ? { canvas: p, world: T.toWorld(p.x, p.y) } : { canvas: p, world: null };
};
const swallow = (e) => { e.stopPropagation(); e.stopImmediatePropagation(); e.preventDefault(); };

function brushHexes(world) {
  const h = hexAt(world.x, world.y);
  return hexesInRadius(h.col, h.row, brush.radius);
}

function brushValue() {
  const rub = erasing();
  switch (brush.kind) {
    case "terrain": return rub ? null : brush.terrain;   // erasing = back to what the map itself shows
    case "road": return rub ? null : true;
    case "fog": return rub ? FOG.UNKNOWN : brush.fog;    // erasing = blank parchment again
  }
}

async function commitPaint() {
  const changes = Object.fromEntries(painting);
  painting = null;
  overlay.setCursor(null);
  if (!Object.keys(changes).length) return;
  if (brush.kind === "terrain") await store.patchOverrides(changes);
  else if (brush.kind === "road") await store.patchRoads(changes);
  else if (brush.kind === "fog") await store.patchFog(changes);
}

async function planRouteTo(world) {
  if (!partyLocation()) return ui.notifications.warn("There's no party token on this map yet.");
  if (!canEditRoute()) return ui.notifications.warn("The route is locked while the party is travelling.");
  const h = hexAt(world.x, world.y);
  await addWaypoint(key(h.col, h.row));
}

/** Step travel: with the party token selected, clicking a neighbouring hex walks it there. */
function stepContext(e) {
  if (tool.name || !overlay.active() || !store.travel().stepMode) return null;
  const doc = getPartyToken();
  if (!doc?.object?.controlled || !doc.isOwner) return null;
  const { world } = toWorld(e);
  if (!world) return null;
  const target = hexAt(world.x, world.y);
  const from = partyHexOf(doc);
  return hexDistance(from, target) === 1 ? { doc, target } : null;
}

let openHarbour = null;
export function setHarbourOpener(fn) { openHarbour = fn; }
let portTool = null;
export function setPortTool(fn) { portTool = fn; }

export function registerInput() {
  window.addEventListener("pointerdown", (e) => {
    if (!tool.name && e.button === 0 && onCanvas(e)) {
      // A ship icon opens that port's harbour.
      if (overlay.active()) {
        const port = overlay.portAtPoint(canvas.canvasCoordinatesFromClient({ x: e.clientX, y: e.clientY }));
        if (port) { swallow(e); openHarbour?.(port); return; }
      }
      const step = stepContext(e);
      if (step) { swallow(e); stepTo(step.doc, step.target); }
      return;
    }
    if (!tool.name || e.button !== 0 || !onCanvas(e)) return;
    if (tool.name === "pick") {
      swallow(e);
      const cp = canvas.canvasCoordinatesFromClient({ x: e.clientX, y: e.clientY });
      const cb = tool.pickCallback; setTool(null); cb?.(cp); return;
    }
    if (!overlay.active()) return;
    const { world } = toWorld(e);
    swallow(e);
    if (!world) return;
    if (tool.name === "brush" && game.user.isGM) {
      altErase = e.altKey;
      painting = new Map();
      for (const h of brushHexes(world)) painting.set(key(h.col, h.row), brushValue());
      overlay.setCursor([...painting.keys()].map(k => { const [c, r] = k.split(",").map(Number); return { col: c, row: r }; }));
    } else if (tool.name === "planner") {
      planRouteTo(world);
    } else if (tool.name === "port" && game.user.isGM) {
      // one port per click: leave the tool, keep the clicked hex marked while the name is asked
      const h = hexAt(world.x, world.y);
      setTool(null);
      overlay.flash([key(h.col, h.row)], 6000);
      portTool?.(key(h.col, h.row));
    }
  }, { capture: true });

  window.addEventListener("pointermove", (e) => {
    if (!tool.name && canvas?.ready && overlay.active() && e.target === view()) {
      const step = stepContext(e);
      overlay.setCursor(step ? [step.target] : null);
      return;
    }
    if (!tool.name || !overlay.active() || !canvas?.ready) return;
    if (tool.name === "brush" && game.user.isGM) {
      if (e.target !== view() && !painting) return;
      const { world } = toWorld(e);
      if (!world) return;
      const hs = brushHexes(world);
      if (painting) {
        for (const h of hs) painting.set(key(h.col, h.row), brushValue());
        overlay.setCursor([...painting.keys()].map(k => { const [c, r] = k.split(",").map(Number); return { col: c, row: r }; }));
      } else overlay.setCursor(hs);
    } else if ((tool.name === "planner" || tool.name === "port") && e.target === view()) {
      const { world } = toWorld(e);
      if (world) { const h = hexAt(world.x, world.y); overlay.setCursor([h]); }
    }
  }, { capture: true });

  // Planner: a right click (without dragging, so panning still works) removes the last waypoint.
  let rightDown = null;
  window.addEventListener("pointerdown", (e) => {
    if (tool.name === "planner" && e.button === 2 && onCanvas(e)) rightDown = { x: e.clientX, y: e.clientY };
  }, { capture: true });
  window.addEventListener("pointerup", (e) => {
    if (e.button === 2 && rightDown && tool.name === "planner") {
      if (Math.hypot(e.clientX - rightDown.x, e.clientY - rightDown.y) < 6) removeLastWaypoint();
      rightDown = null;
    }
  }, { capture: true });

  window.addEventListener("pointerup", (e) => {
    if (!painting) return;
    if (e.button === 0) { swallow(e); commitPaint(); }
  }, { capture: true });

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && tool.name) { painting = null; setTool(null); }
  });
}
