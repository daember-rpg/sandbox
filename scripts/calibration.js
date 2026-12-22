/**
 * Calibration: a similarity transform between a scene's pixels and WORLD kilometres.
 * Stored on the Scene as a flag, relative to the scene rectangle (not the padded canvas),
 * so padding changes don't matter and a resized scene is rescaled automatically.
 *
 *   world.x = a*px - b*py + tx
 *   world.y = b*px + a*py + ty
 * where (px,py) are pixels from the scene rectangle's top-left, measured at `refWidth`.
 */
import { MODULE_ID, FLAGS } from "./constants.js";

let PRESETS = null;
export async function loadPresets() {
  if (PRESETS) return PRESETS;
  const res = await fetch(`modules/${MODULE_ID}/data/presets.json`);
  PRESETS = await res.json();
  return PRESETS;
}
export const presets = () => PRESETS;

export function sceneRect(scene) {
  const d = (scene === canvas.scene && canvas.dimensions) ? canvas.dimensions : scene?.dimensions;
  if (!d) return null;
  return { x: d.sceneX, y: d.sceneY, width: d.sceneWidth, height: d.sceneHeight };
}

export function getCalibration(scene = canvas.scene) {
  return scene?.getFlag(MODULE_ID, FLAGS.calibration) ?? null;
}
export function isSandboxScene(scene = canvas.scene) {
  return !!scene?.getFlag(MODULE_ID, FLAGS.enabled) && !!getCalibration(scene);
}

/** Build converters for a scene. Returns null if the scene is not calibrated. */
export function transformFor(scene = canvas.scene) {
  const cal = getCalibration(scene);
  const rect = sceneRect(scene);
  if (!cal || !rect) return null;
  const k = cal.refWidth / rect.width; // scene px -> reference px
  const { a, b, tx, ty } = cal;
  const det = a * a + b * b;
  return {
    scene, rect, cal,
    /** km per canvas pixel (scale) */
    kmPerPx: Math.sqrt(det) * k,
    toWorld(cx, cy) {
      const px = (cx - rect.x) * k, py = (cy - rect.y) * k;
      return { x: a * px - b * py + tx, y: b * px + a * py + ty };
    },
    toCanvas(wx, wy) {
      const dx = wx - tx, dy = wy - ty;
      const px = (a * dx + b * dy) / det, py = (-b * dx + a * dy) / det;
      return { x: px / k + rect.x, y: py / k + rect.y };
    },
    /** World-km bounding box of the scene rectangle. */
    worldBounds() {
      const c = [this.toWorld(rect.x, rect.y), this.toWorld(rect.x + rect.width, rect.y),
        this.toWorld(rect.x, rect.y + rect.height), this.toWorld(rect.x + rect.width, rect.y + rect.height)];
      return {
        x0: Math.min(...c.map(p => p.x)), y0: Math.min(...c.map(p => p.y)),
        x1: Math.max(...c.map(p => p.x)), y1: Math.max(...c.map(p => p.y))
      };
    },
    containsWorld(wx, wy) {
      const p = this.toCanvas(wx, wy);
      return p.x >= rect.x && p.y >= rect.y && p.x <= rect.x + rect.width && p.y <= rect.y + rect.height;
    }
  };
}

/** Apply a stored preset (the scene must show that image, at any scale). */
export async function applyPreset(scene, presetId) {
  const p = PRESETS.presets.find(x => x.id === presetId);
  if (!p) throw new Error(`Unknown preset ${presetId}`);
  const rect = sceneRect(scene);
  const aspectScene = rect.width / rect.height, aspectImg = p.image[0] / p.image[1];
  if (Math.abs(aspectScene / aspectImg - 1) > 0.02) {
    ui.notifications.warn(`The scene's proportions (${rect.width}×${rect.height}) don't match "${p.label}" (${p.image[0]}×${p.image[1]}). Use two-point calibration instead.`);
    return false;
  }
  await scene.update({
    [`flags.${MODULE_ID}.${FLAGS.calibration}`]: { a: p.a, b: p.b, tx: p.tx, ty: p.ty, refWidth: p.image[0], presetId: p.id, ignore: p.ignore ?? [] },
    [`flags.${MODULE_ID}.${FLAGS.enabled}`]: true,
    tokenVision: false
  });
  return true;
}

/** Two-point calibration: scene canvas points c1,c2 correspond to world km points w1,w2. */
export async function applyTwoPoint(scene, c1, w1, c2, w2) {
  const rect = sceneRect(scene);
  const p1 = { x: c1.x - rect.x, y: c1.y - rect.y }, p2 = { x: c2.x - rect.x, y: c2.y - rect.y };
  const dpx = p2.x - p1.x, dpy = p2.y - p1.y, dwx = w2.x - w1.x, dwy = w2.y - w1.y;
  const den = dpx * dpx + dpy * dpy;
  if (den < 100) throw new Error("The two points are too close together.");
  // complex division (dw / dp)
  const a = (dwx * dpx + dwy * dpy) / den;
  const b = (dwy * dpx - dwx * dpy) / den;
  const tx = w1.x - (a * p1.x - b * p1.y);
  const ty = w1.y - (b * p1.x + a * p1.y);
  await scene.update({
    [`flags.${MODULE_ID}.${FLAGS.calibration}`]: { a, b, tx, ty, refWidth: rect.width, presetId: null, ignore: [] },
    [`flags.${MODULE_ID}.${FLAGS.enabled}`]: true,
    tokenVision: false
  });
  return { kmPerPx: Math.hypot(a, b), rotationDeg: Math.atan2(b, a) * 180 / Math.PI };
}

export async function disableScene(scene) {
  await scene.update({ [`flags.${MODULE_ID}.${FLAGS.enabled}`]: false });
}

/** Suggest a preset whose proportions match the scene. */
export function suggestPreset(scene) {
  const rect = sceneRect(scene);
  if (!rect || !PRESETS) return null;
  const ar = rect.width / rect.height;
  let best = null, bestErr = 0.02;
  for (const p of PRESETS.presets) {
    const err = Math.abs(ar / (p.image[0] / p.image[1]) - 1);
    if (err < bestErr) { best = p; bestErr = err; }
  }
  return best;
}

/** All calibrated sandbox scenes whose rectangle contains the given world point. */
export function scenesCovering(wx, wy) {
  return game.scenes.filter(s => isSandboxScene(s)).filter(s => transformFor(s)?.containsWorld(wx, wy));
}

/**
 * On a Sandbox map everyone sees what the party sees: the Sandbox fog decides visibility, so
 * Foundry's per-token vision must be off (otherwise players who don't own the party token see black).
 */
export async function ensureSharedView(scene = canvas.scene) {
  if (!game.user.isGM || !game.users.activeGM?.isSelf || !isSandboxScene(scene)) return;
  if (scene.tokenVision === false) return;
  await scene.update({ tokenVision: false });
  ui.notifications.info(`${scene.name}: Token Vision turned off — on Sandbox maps everyone sees what the party has explored.`);
}

/* ---------------------------------------------------------------- which scenes are maps */
/**
 * The module only lives on world maps and their area maps. A scene is one when the GM said so in the
 * Map setup; scenes from before the setup existed count when they are calibrated or already drawn on.
 */
export const roleOf = (scene) => scene?.getFlag?.(MODULE_ID, "mapRole") ?? null;
export function isMapScene(scene = canvas?.scene) {
  if (!scene) return false;
  const role = roleOf(scene);
  if (role) return role !== "none";
  if (getCalibration(scene)) return true;
  const a = scene.getFlag(MODULE_ID, "atlas");
  if (a && (a.places?.length || a.strokes?.length || a.lords?.length || a.wards?.length || a.areas?.length || a.corruption)) return true;
  return !!game.scenes?.some?.(s => s.getFlag(MODULE_ID, "atlas")?.areas?.some(x => x.sceneId === scene.id));
}
/** How this map's picture is read and what its climate is (null: Tarlan's own maps, read the old way). */
export const profileOf = (scene) => scene?.getFlag?.(MODULE_ID, "mapProfile") ?? null;
/** Every new world gets a stretch of the kilometre grid of its own, so terrain never mixes between worlds. */
export function freeWorldBase(scene) {
  const own = getCalibration(scene)?.base; if (own) return own;
  const used = new Set(game.scenes.map(s => getCalibration(s)?.base).filter(Boolean));
  let n = 100000; while (used.has(n)) n += 100000; return n;
}
/** The calibration of an area map: the rectangle it covers on its (calibrated) world map. */
export function areaCalibration(world, area, scene) {
  const T = transformFor(world), rect = sceneRect(scene); if (!T || !rect) return null;
  const W = T.rect, p0 = T.toWorld(W.x + area.u0 * W.width, W.y + area.v0 * W.height), p1 = T.toWorld(W.x + area.u1 * W.width, W.y + area.v1 * W.height);
  return { a: (p1.x - p0.x) / rect.width, b: 0, tx: p0.x, ty: p0.y, refWidth: rect.width, presetId: null, ignore: [], base: T.cal.base ?? 0 };
}
