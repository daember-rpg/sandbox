/**
 * Night on the map: the land turns blue, and the towns light their windows — except where the
 * corruption has swallowed them. A town that is lost while people watch goes out in front of them.
 */
import { MODULE_ID } from "./constants.js";
import { atlasOf, layerOn, fromUV, mapRect, lens, seesSecrets, visibleOn, wardRadius } from "./atlas.js";
import { paintedNow, packNow } from "./painted.js";
import { colorOf } from "./runes.js";
import { isMapScene } from "./calibration.js";
import { seasonState, seasonsLive } from "./seasons.js";

/** Lights per kind of place: how many windows, how far they spread, how strong the glow is. */
const LIGHTS = {
  capital: { n: 34, spread: 1.7, glow: 2.6 }, city: { n: 22, spread: 1.35, glow: 2.1 }, town: { n: 12, spread: 1.05, glow: 1.5 },
  village: { n: 6, spread: 0.9, glow: 1.05 }, castle: { n: 9, spread: 0.9, glow: 1.5 }, port: { n: 13, spread: 1.15, glow: 1.6 },
  temple: { n: 5, spread: 0.7, glow: 1.2 }, tower: { n: 2, spread: 0.45, glow: 1.3 }, camp: { n: 3, spread: 0.4, glow: 0.9 }
};
const DAY = 86400, VEIL = { color: 0x101d50, alpha: 0.62 };       // moonlight laid over the land at midnight
const on = () => { try { return game.settings.get(MODULE_ID, "mapNight"); } catch { return true; } };

export function registerNightSetting() {
  game.settings.register(MODULE_ID, "mapNight", {
    name: "Night on the map", hint: "At night the map turns dark and its towns light up; places lost to the corruption stay dark. Follows Kronos' time of day, or the scene's own darkness.",
    scope: "world", config: true, type: Boolean, default: true, onChange: async (v) => { if (!v && canvas.scene?.environment?.darknessLock && game.user.isGM && isMapScene()) await canvas.scene.update({ "environment.darknessLock": false }); guard(); await ownNight(); refreshNight(); }
  });
  for (const h of ["canvasInit", "canvasReady"]) Hooks.on(h, () => { try { guard(); } catch (err) { console.warn(`${MODULE_ID} | night`, err); } });
  Hooks.on("updateScene", (scene, ch) => { if (ch.environment && (scene.environment?.darknessLevel > 0 || scene.environment?.darknessLock === false)) ownNight(scene); });
}
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** How dark the world's clock says it is (0–1). Days are longer in summer, shorter in winter. */
export function clockNight() {
  if ((lens && lens.mode !== "practice") || !(ownsNight() || seasonsLive())) return 0;                       // no living calendar on this map: its hour means nothing
  let into = null; try { into = game.modules.get("foundry-kronos")?.api?.getDate?.()?.secondsIntoDay; } catch { /* no calendar yet */ }   // its midnight, not the world clock's
  const h = (Number.isFinite(into) ? into : (((game.time?.worldTime ?? 0) % DAY) + DAY) % DAY) / 3600, s = seasonState();
  const sun = s ? { summer: 1, winter: -1, spring: (s.p - 0.5) * 1.2, autumn: (0.5 - s.p) * 1.2 }[s.season] ?? 0 : 0;
  const rise = 6.5 - sun * 1.2, set = 19 + sun * 1.6;
  return 1 - smooth(rise - 0.8, rise + 0.8, h) * (1 - smooth(set - 0.8, set + 1, h));
}
/** The scene's own darkness counts only where no calendar tells the hour. */
const sceneDark = () => { if (ownsNight()) return 0; const d = canvas?.environment?.darknessLevel ?? canvas?.darknessLevel ?? canvas?.scene?.environment?.darknessLevel ?? 0; return Number.isFinite(d) ? d : 0; };

/**
 * One night is enough. PF2e and Kronos can both turn up a scene's darkness by the clock, and Foundry then blacks out
 * a map that has no lamps of its own: nothing is left to tint, and it may stay so well into the day. On a map with a
 * calendar the hour is told here alone. The scene's darkness is set to nothing and locked (both of them respect the
 * lock), and whatever else still tries on this screen is not let through. Switch "Night on the map" off to have
 * Foundry's own darkness back.
 */
const calendar = () => !!game.modules.get("foundry-kronos")?.active;
export const ownsNight = (scene = canvas?.scene) => !!scene && on() && calendar() && isMapScene(scene);
let locking = false;
export async function ownNight(scene = canvas?.scene) {
  if (locking || !scene || !game.user.isGM || !(game.users.activeGM?.isSelf ?? game.users.activeGM?.id === game.user.id) || !ownsNight(scene)) return;
  const env = scene.environment ?? {}, dark = (env.darknessLevel ?? 0) > 0, held = scene.getFlag("foundry-kronos", "darknessControl") === true;
  if (!dark && env.darknessLock === true && !held) return;
  locking = true;
  try {
    if (dark && env.darknessLock === true) await scene.update({ "environment.darknessLock": false });       // a locked level cannot be changed
    await scene.update({ "environment.darknessLevel": 0, "environment.darknessLock": true, ...(held ? { "flags.foundry-kronos.darknessControl": false } : {}) }, { animateDarkness: 0 });
  } catch (err) { console.warn(`${MODULE_ID} | night`, err); } finally { locking = false; }
}
/** Every way to darken the canvas goes through here, animations too. */
function guard() {
  const env = canvas?.environment; if (!env?.initialize) return;
  if (!env.tarlanGuard) {
    const own = env.initialize; env.tarlanGuard = true;
    env.initialize = function (o = {}, ...rest) { return own.call(this, ownsNight() ? { ...o, environment: { ...(o?.environment ?? {}), darknessLevel: 0 } } : o, ...rest); };
  }
  if (ownsNight() && env.darknessLevel > 0) env.initialize();
}

/** Light that is only ever added: the usual ADD would also cover, in Foundry's own picture of this group, and dull what lies below. */
const GLOW = 30;
function glowing() { const st = canvas.app.renderer.state, gl = canvas.app.renderer.gl; if (!st?.blendModes || !gl) return PIXI.BLEND_MODES.ADD; st.blendModes[GLOW] ??= [gl.ONE, gl.ONE, gl.ZERO, gl.ONE]; return GLOW; }
let tint = null, box = null, tick = null, level = null, dot = null, seen = new Map(), sceneId = null;
/** A soft round light, drawn once. */
function glowTexture() {
  if (dot && !dot.baseTexture?.destroyed) return dot;
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const x = c.getContext("2d"), g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.12, "rgba(255,255,255,.62)"); g.addColorStop(0.4, "rgba(255,255,255,.17)"); g.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return dot = PIXI.Texture.from(c);
}
function seeded(id) { let h = 2166136261; for (const c of String(id)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296; }

/** How dark it is on the map right now, by the calendar or by the scene. */
export const nightNow = () => Math.max(clockNight(), sceneDark());
export function teardownNight() {
  if (tick) canvas?.app?.ticker?.remove(tick); tick = null;
  if (tint && !tint.destroyed) tint.destroy(); tint = null;
  if (box && !box.destroyed) box.destroy({ children: true }); box = null;
}

let lastBlight = () => 0;
export function refreshNight(a = atlasOf(), blight = lastBlight) {
  lastBlight = blight;
  const keep = level;
  teardownNight();
  if (!canvas?.ready || !on()) { level = null; return; }
  if (sceneId !== canvas.scene.id) { sceneId = canvas.scene.id; seen = new Map(); }
  const r = mapRect(), unit = r.width / 100, tex = glowTexture(), glow = glowing(), all = seesSecrets(), lights = [];
  // a plain veil, never a multiplying one: Foundry draws this whole group into a picture of its own first, where
  // there is no map underneath to multiply with, and all that comes of it is black
  tint = new PIXI.Sprite(PIXI.Texture.WHITE);
  tint.position.set(r.x, r.y); tint.width = r.width; tint.height = r.height; tint.tint = VEIL.color; tint.eventMode = "none"; tint.name = `${MODULE_ID}-night`;
  box = new PIXI.Container(); box.eventMode = "none"; box.name = `${MODULE_ID}-lights`;
  const light = (x, y, size, color, alpha) => {
    const s = new PIXI.Sprite(tex); s.anchor.set(0.5); s.position.set(x, y); s.width = s.height = size; s.tint = color; s.blendMode = glow;
    box.addChild(s); return { s, alpha };
  };
  const now = new Map(), L0 = paintedNow(), P = packNow(), drawn = L0?.id === canvas.scene.id && P && L0.list ? L0.list.filter(p => P.pieces[P.names[p[0]]]?.lit) : [], per = drawn.length ? r.width / L0.units[0] : 1;
  // towns drawn on the map itself: every window where the picture has one
  for (const p of drawn) {
    const m = P.pieces[P.names[p[0]]], w = p[3] / 10 * per, h = w * m.r[3] / m.r[2], x = r.x + p[1] / 10 * per, y = r.y + p[2] / 10 * per, id = `drawn:${p[1]},${p[2]}`, lost = blight((x - r.x) / r.width, (y - w * .22 - r.y) / r.height) > 0.42, was = seen.get(id);
    now.set(id, !lost); if (lost && !was) continue;
    const rnd = seeded(id), bits = [light(x, y - h * .34, w * 2.3, 0xff8f33, 0.30), light(x, y - h * .30, w * 1.15, 0xffb765, 0.26)];
    for (const [a, b] of m.lit) { if (rnd() < .22) continue; const s = w * (0.030 + rnd() * 0.022) + per * .8, k = .55 + rnd() * .45; bits.push(light(x + a * w, y - b * h, s * 2.6, 0xff9d3c, 0.45 * k)); bits.push(light(x + a * w, y - b * h, s, 0xffd48a, k)); }
    lights.push({ bits, seed: rnd() * 100, out: lost ? 0 : null });
  }
  const housed = (p) => drawn.some(q => Math.hypot(p.u * L0.units[0] - q[1] / 10, p.v * L0.units[1] - q[2] / 10 + q[3] / 40) < q[3] / 16);
  if (layerOn(a, "places")) for (const p of a.places) {
    const L = LIGHTS[p.type]; if (!L || (!all && !p.revealed) || housed(p)) continue;
    const lost = blight(p.u, p.v) > 0.42, was = seen.get(p.id);
    now.set(p.id, !lost);
    if (lost && !was) continue;                       // it was dark already
    const rnd = seeded(p.id), size = [0.8, 1, 1.3][Math.max(0, Math.min(2, (p.size ?? 2) - 1))], u = unit * size, at = fromUV(p.u, p.v), bits = [];
    bits.push(light(at.x, at.y, u * L.glow * 5.2, 0xff8f33, 0.62));
    bits.push(light(at.x, at.y, u * L.glow * 2.3, 0xffb765, 0.5));
    for (let i = 0; i < L.n; i++) {
      const t = rnd() * Math.PI * 2, d = u * (0.62 + Math.sqrt(rnd()) * L.spread);
      bits.push(light(at.x + Math.cos(t) * d, at.y + Math.sin(t) * d * 0.8, u * (0.30 + rnd() * 0.36), rnd() < 0.8 ? 0xffc873 : 0xffe9c4, 0.85 + rnd() * 0.15));
    }
    lights.push({ bits, seed: rnd() * 100, out: lost ? 0 : null });
  }
  for (const w of visibleOn("wards")) {               // standing circles shine in the dark
    if (w.broken || !w.revealed) continue;
    const at = fromUV(w.u, w.v), R = wardRadius(w), g = new PIXI.Graphics();
    for (const [k, al] of [[0.9, 0.10], [0.5, 0.16], [0.2, 0.35]]) g.lineStyle({ width: unit * k, color: colorOf(w), alpha: al }).drawCircle(at.x, at.y, R);
    g.blendMode = glow; box.addChild(g);
    lights.push({ bits: [{ s: g, alpha: 1 }], seed: w.u * 50, out: null, slow: true });
  }
  seen = now;
  // under the markers, above the map and the moving darkness
  const smoke = Math.max(-1, ...canvas.interface.children.map((c, i) => ["smoke", "tide", "realms", "ships", "sky"].some(k => c.name === `${MODULE_ID}-${k}`) ? i : -1));
  canvas.interface.addChildAt(tint, smoke + 1);
  canvas.interface.addChildAt(box, smoke + 2);
  level = keep;
  let t = 0, wait = 0, goal = 0;
  const step = (dt) => {
    if (!box || box.destroyed) return;
    t += dt / 60; wait -= dt;
    if (wait <= 0) { wait = 8; const c = clockNight(), d = sceneDark(); goal = { dark: Math.max(c, d), tint: Math.max(0, c - d) }; level ??= { ...goal }; }
    const k = Math.min(1, dt / 40);                   // the hour can jump; the light never does
    level.dark += (goal.dark - level.dark) * k; level.tint += (goal.tint - level.tint) * k;
    tint.alpha = VEIL.alpha * level.tint; tint.visible = tint.alpha > 0.004;
    const glow = smooth(0.25, 0.8, level.dark);
    box.visible = glow > 0.01;
    if (!box.visible) return;
    for (const L of lights) {
      let life = 1;
      if (L.out !== null) { L.out += dt / 60; life = L.out > 4.5 ? 0 : L.out < 1.2 ? 1 : Math.max(0, 1 - (L.out - 1.2) / 3) * (Math.sin(L.out * 23 + L.seed) > -0.3 ? 1 : 0.25); }
      L.bits.forEach((b, i) => {
        const dying = L.out !== null && L.out > 1.2 + (i % 9) * 0.35 ? 0 : 1;   // window by window
        const f = L.slow ? 0.8 + 0.2 * Math.sin(t * 0.9 + L.seed) : 0.86 + 0.14 * Math.sin(t * (1.1 + (i % 5) * 0.37) + L.seed + i * 2.1);
        b.s.alpha = b.alpha * f * glow * life * dying;
      });
    }
  };
  tick = step; step(0);
  canvas.app.ticker.add(tick);
}
