/**
 * A report for whoever has to find out what is wrong: how this map is being drawn on this screen, right now.
 * Only technical facts. No names of users, actors or scenes, no chat, nothing of the story.
 */
import { MODULE_ID } from "./constants.js";
import { isMapScene } from "./calibration.js";

const errors = [];
const note = (t) => { errors.push(`${new Date().toISOString().slice(11, 19)} ${String(t).slice(0, 600)}`); if (errors.length > 40) errors.shift(); };
const said = (args) => args.map(a => a instanceof Error ? a.stack ?? a.message : typeof a === "object" ? (() => { try { return JSON.stringify(a)?.slice(0, 200); } catch { return "[object]"; } })() : String(a)).join(" ");
/** From the first moment on, errors are remembered. */
export function registerReport() {
  window.addEventListener("error", (e) => note(`error ${e.error?.stack ?? e.message}`)); window.addEventListener("unhandledrejection", (e) => note(`promise ${e.reason?.stack ?? e.reason}`));
  for (const k of ["error", "warn"]) { const own = console[k]; console[k] = function (...a) { try { const t = said(a); if (k === "error" || t.includes(MODULE_ID)) note(`${k} ${t}`); } catch { /* never in the way */ } return own.apply(this, a); }; }
}
const safe = (f) => { try { return f(); } catch (err) { return `? ${err.message}`; } };
const look = (c) => ({ name: c.name ?? c.label ?? c.constructor?.name, visible: c.visible, alpha: +(c.worldAlpha ?? c.alpha ?? 1).toFixed(2), blend: c.blendMode ?? 0, tint: c.tint, kids: c.children?.length ?? 0, filters: (c.filters ?? []).map(f => f?.constructor?.name) });
/** The colour of the map as it was made, as the canvas shows it, and what the screen adds: nine spots each. */
function spots() {
  const s = canvas.app.renderer, W = s.width, H = s.height, out = []; canvas.app.render?.();
  const px = s.extract.pixels(null, new PIXI.Rectangle(0, 0, W / s.resolution, H / s.resolution)), w = Math.round(px.length / 4 / H) || W;
  for (const fy of [.3, .5, .7]) for (const fx of [.3, .5, .7]) { const i = (Math.floor(fy * H) * w + Math.floor(fx * w)) * 4; out.push([...px.slice(i, i + 4)].join(",")); } return out;
}
export async function report() {
  const scene = canvas.scene, env = scene?.environment?.toObject?.() ?? scene?.environment ?? {}, gl = canvas.app?.renderer?.gl;
  const N = await import("./night.js"), S = await import("./seasons.js"), Sky = await import("./sky.js");
  const data = {
    module: game.modules.get(MODULE_ID)?.version, foundry: game.version ?? game.release?.version, system: `${game.system?.id} ${game.system?.version}`, modules: [...game.modules].filter(m => (m[1] ?? m).active).map(m => `${(m[1] ?? m).id} ${(m[1] ?? m).version}`),
    screen: { gm: game.user.isGM, size: [innerWidth, innerHeight, devicePixelRatio], pixi: PIXI.VERSION, card: safe(() => { const x = gl.getExtension("WEBGL_debug_renderer_info"); return gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER); }), texture: safe(() => gl.getParameter(gl.MAX_TEXTURE_SIZE)), fps: safe(() => Math.round(canvas.app.ticker.FPS)) },
    scene: { map: safe(() => isMapScene(scene)), painted: !!scene?.getFlag(MODULE_ID, "painted"), size: [scene?.width, scene?.height], tokenVision: scene?.tokenVision, darkness: env.darknessLevel, lock: env.darknessLock, globalLight: env.globalLight?.enabled, weather: scene?.weather, tokens: scene?.tokens?.size, tiles: scene?.tiles?.size, lights: scene?.lights?.size, levels: scene?.levels?.size },
    light: { canvasDarkness: safe(() => canvas.environment.darknessLevel), night: safe(() => +N.nightNow().toFixed(3)), clock: safe(() => N.clockNight()), ownsNight: safe(() => N.ownsNight()), worldTime: game.time?.worldTime, date: safe(() => { const d = game.modules.get("foundry-kronos")?.api?.getDate?.(); return { hour: d?.hour, minute: d?.minute, secondsIntoDay: d?.secondsIntoDay }; }), pf2eSync: safe(() => scene.darknessSyncedToTime), kronosControl: scene?.getFlag("foundry-kronos", "darknessControl") },
    land: { season: safe(() => S.seasonState()), settled: safe(() => S.mapSettled()), picture: safe(() => { const t = S.mapTexture(); return t ? [t.width, t.height, !!t.baseTexture?.destroyed] : null; }), sky: safe(() => Sky.skyNow()) },
    settings: Object.fromEntries(["mapNight", "movingWater", "corruptionSmoke", "mapWeather", "seaLife", "borders", "moments", "gather", "exploration", "seasonMode"].map(k => [k, safe(() => game.settings.get(MODULE_ID, k))])),
    drawn: { stage: safe(() => canvas.stage.children.map(look)), interface: safe(() => ({ ...look(canvas.interface), children: canvas.interface.children.map(look) })), environment: safe(() => look(canvas.environment)), primary: safe(() => ({ ...look(canvas.primary), children: canvas.primary.children.slice(0, 12).map(look) })) },
    colours: safe(spots), errors
  };
  const text = JSON.stringify(data, null, 1), file = `tarlan-sandbox-report-${data.module}.txt`, save = foundry.utils.saveDataToFile ?? globalThis.saveDataToFile;
  if (save) save(text, "text/plain", file); else { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text])); a.download = file; a.click(); }
  await navigator.clipboard?.writeText?.(text).catch(() => {}); ui.notifications.info("The report was saved to your downloads."); return data;
}
