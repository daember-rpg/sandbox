/**
 * The sea of a painted map, moving: swell and gusts that bend the picture under them, sunlight netted over the
 * shallows, glints, and crests that run in and break along the shore. It lies over the still picture and only paints what moves, so the map itself is never drawn again.
 */
import { MODULE_ID } from "./constants.js";
import { mapRect } from "./atlas.js";
import { paintedNow, packNow } from "./painted.js";
import { stain } from "./atlas-smoke.js";
import { mapTexture, seasonState } from "./seasons.js";
import { refreshNight } from "./night.js";

const VERT = `attribute vec2 aVertexPosition; attribute vec2 aUv; uniform mat3 translationMatrix, projectionMatrix; varying vec2 vUv;
void main() { vUv = aUv; gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0); }`;
/**
 * The water really bends what lies under it. A filter would do that to the land, the towns and the tokens as
 * well, so this works out the colour the sea should have, and then writes only the difference between that and
 * the picture already on screen. Tokens and tiles standing on the water are told to it, and it parts around them.
 */
const FRAG = `precision highp float; varying vec2 vUv; uniform sampler2D uMap, uShore, uNoise, uMask, uMaskW; uniform vec4 uRect; uniform float uPow, uPowW, uTime, uPx, uWind; uniform vec2 uUnits; uniform vec4 uStand[16]; uniform float uStands;
float N(vec2 p, float c) { return texture2D(uNoise, p / c).r; }
float F(vec2 p, float c) { return texture2D(uNoise, p / c).g; }
float shore(vec2 uv) { vec4 s = texture2D(uShore, uv); float d = (s.r * 255.0 - 128.0) / 5.0; return d < -24.0 ? (s.g * 255.0 - 128.0) / 0.95 : d; }
// a wave narrower than a few pixels would only flicker: it lies down as the view draws back
float seen(float len) { return smoothstep(6.0, 16.0, len / uPx); }
vec2 wave(vec2 p, vec2 dir, float len, float speed, float bend) { return dir * cos(dot(dir, p) * 6.2832 / len + bend + uTime * speed) * seen(len); }
void main() {
  float d = shore(vUv); if (d > 1.8) discard;                               // dry land costs nothing
  vec2 p = vUv * uUnits; float t = uTime;
  d += (F(p, 96.0) - 0.5) * 2.6 + (F(p.yx + 31.0, 40.0) - 0.5);             // the same hand-drawn line as the map's
  float o = -d; if (o < 0.0) discard;
  vec2 w = mix(uRect.xy, uRect.zw, vUv); float cm = texture2D(uMask, vUv).r * uPow;
  if (uPowW > 0.0 && w.x >= 0.0 && w.y >= 0.0 && w.x <= 1.0 && w.y <= 1.0) cm = max(cm, texture2D(uMaskW, w).r * uPowW);
  float calm = 1.0 - smoothstep(0.18, 0.36, cm); if (calm < 0.01) discard;    // nothing moves where the sea has died

  for (int i = 0; i < 16; i++) { if (float(i) >= uStands) break; calm *= smoothstep(0.92, 1.12, length((p - uStand[i].xy) / uStand[i].zw)); }
  if (calm < 0.01) discard;                                                 // a ship lies on the water, not under it

  // the slope of the water: long swell, shorter waves across it, and a fine chop; gusts wander over it
  float bend = (N(p + vec2(t * 1.1, -t * 0.7), 190.0) - 0.5) * 13.0, gust = smoothstep(0.30, 0.72, N(p + vec2(t * 3.0, t * 1.1), 420.0)), open = smoothstep(1.0, 16.0, o);
  vec2 g = wave(p, vec2(0.80, -0.60), 74.0, 0.45, bend * 0.8 + 1.0) * 0.20 + wave(p, vec2(0.94, 0.34), 27.0, 0.80, bend) * 0.42 + wave(p, vec2(0.52, 0.85), 16.0, 1.15, bend * 1.4 + 2.0) * 0.36 + wave(p, vec2(-0.42, 0.91), 9.5, 1.60, bend * 1.9 + 4.0) * 0.26;
  vec2 chop = vec2(F(p + vec2(t * 1.9, t * 0.6), 34.0) + F(p - vec2(t * 0.8, t * 1.5), 23.0), F(p.yx + vec2(17.0 - t * 1.6, t * 0.9), 34.0) + F(p.yx + vec2(t * 1.2, 51.0 + t * 0.7), 23.0)) - 1.0;
  g = (g * (0.45 + 0.75 * gust) + chop * 0.95 * seen(7.0)) * open * uWind;

  // the picture under it, bent; never so far that the land swims
  vec2 off = g * 1.9 / uUnits; if (shore(vUv + off) > -1.5) off = vec2(0.0);
  vec3 here = texture2D(uMap, vUv).rgb, deep = texture2D(uMap, vUv + off).rgb;
  float slope = dot(g, vec2(-0.62, -0.78)), near = exp(-o / 9.0);
  vec3 T = deep * (1.0 + clamp(slope, -0.8, 0.9) * 0.20);
  T = mix(T, T * vec3(0.96, 1.07, 1.05) + vec3(0.0, 0.014, 0.012), exp(-o / 14.0) * 0.7);              // clearer over the shallows

  // sunlight gathered by the waves: a pale net over the shallows, that comes and goes further out
  if (seen(5.0) > 0.0) {
  float a1 = abs(N(p + g * 2.0 + vec2(t * 1.5, t * 0.5), 31.0) - 0.5), a2 = abs(N(p.yx - g.yx * 2.0 + vec2(9.0 - t * 1.1, t * 0.9), 25.0) - 0.5);
  float net = smoothstep(0.115, 0.0, min(a1, a2) + a1 * a2 * 1.6); net *= net * seen(5.0);
  T += vec3(0.80, 0.95, 0.88) * net * (0.15 * exp(-o / 20.0) + 0.045 * gust) * smoothstep(0.5, 4.0, o);
  }

  // the sun itself, on the faces turned to it
  float sun = pow(clamp(slope * 0.62 + 0.36, 0.0, 1.0), 9.0) * smoothstep(0.52, 0.66, F(p * vec2(0.62, 1.0) + vec2(t * 2.2, -t * 0.8), 15.0)) * seen(4.0);
  T *= 1.0 + (gust - 0.5) * 0.10 * open;                                     // the gusts themselves, as seen from high above
  T += vec3(1.0, 0.97, 0.86) * sun * 0.85 * open;

  // crests that run in and break, torn into lace, and the wash on the beach
  if (o < 32.0) {
    float bow = (N(p, 120.0) - 0.5) * 9.0 + (F(p, 210.0) - 0.5) * 3.0, ph = (o + bow) * 0.62 + t * 0.62, crest = pow(0.5 + 0.5 * sin(ph), 9.0), trail = pow(0.5 + 0.5 * sin(ph - 0.8), 3.0);
    float lace = smoothstep(0.36, 0.62, F(p + vec2(t * 0.5, 0.0), 13.0) * 0.6 + F(p.yx, 7.0) * 0.4), sets = smoothstep(0.30, 0.62, N(p + vec2(t * 0.9, 0.0), 170.0));
    float foam = (crest * (0.45 + 0.55 * lace) + trail * lace * 0.30) * near * sets * 0.62 + exp(-pow((o - 0.9 - 0.8 * sin(t * 0.5 + bow)) / 0.7, 2.0)) * 0.34;
    T = mix(T, vec3(0.93, 0.96, 0.95), clamp(foam * (0.8 + 0.3 * uWind), 0.0, 0.85));
  }
  T = mix(here, clamp(T, 0.0, 1.0), calm);
  // what covers just enough of the picture to turn it into T, and no more
  vec3 M = max(here, vec3(0.004)); float a = clamp(1.0 - min(min(T.r / M.r, T.g / M.g), T.b / M.b), 0.0, 1.0);
  gl_FragColor = vec4(max(vec3(0.0), T - here * (1.0 - a)), a);
}`;
let mesh = null, tick = null, clock = 0;
const on = () => { try { return game.settings.get(MODULE_ID, "movingWater"); } catch { return true; } };
/** Tokens and tiles on the map right now, in its own units: the largest sixteen. */
function standing(out, units) {
  const r = mapRect(), k = units[0] / r.width, all = [];
  for (const t of canvas.tokens?.placeables ?? []) if (t.visible !== false && t.center) all.push([t.center.x, t.center.y, (t.w ?? canvas.grid.size) / 2, (t.h ?? canvas.grid.size) / 2]);
  for (const t of canvas.tiles?.placeables ?? []) { const d = t.document; if (!d || d.hidden && !game.user.isGM || d.width > r.width / 3) continue; const c = t.center ?? { x: d.x + d.width / 2, y: d.y + d.height / 2 }; all.push([c.x, c.y, Math.abs(d.width) / 2, Math.abs(d.height) / 2]); }
  if (all.length > 16) all.sort((a, b) => b[2] - a[2]).length = 16;
  all.forEach((q, i) => { out[i * 4] = (q[0] - r.x) * k; out[i * 4 + 1] = (q[1] - r.y) * k; out[i * 4 + 2] = Math.max(0.5, q[2] * k); out[i * 4 + 3] = Math.max(0.5, q[3] * k); });
  return all.length;
}
export function teardownTide() { if (tick) canvas?.app?.ticker?.remove(tick); tick = null; if (mesh && !mesh.destroyed) mesh.destroy({ children: true }); mesh = null; }
export function refreshTide() {
  const L = paintedNow(), P = packNow(); if (!canvas?.ready || !on() || !P || L?.id !== canvas.scene?.id || !L.shore) return teardownTide();
  if (mesh && !mesh.destroyed && mesh.shader.uniforms.uShore === L.shore) return;
  teardownTide(); const r = mapRect(), g = new PIXI.Geometry().addAttribute("aVertexPosition", [r.x, r.y, r.x + r.width, r.y, r.x + r.width, r.y + r.height, r.x, r.y + r.height], 2).addAttribute("aUv", [0, 0, 1, 0, 1, 1, 0, 1], 2).addIndex([0, 1, 2, 0, 2, 3]);
  mesh = new PIXI.Mesh(g, PIXI.Shader.from(VERT, FRAG, { uMap: mapTexture() ?? PIXI.Texture.WHITE, uPx: 1, uWind: 1, uShore: L.shore, uNoise: P.noise, uUnits: L.units, uTime: clock, uMask: PIXI.Texture.WHITE, uMaskW: PIXI.Texture.WHITE, uPow: 0, uPowW: 0, uRect: new Float32Array([0, 0, 1, 1]), uStand: new Float32Array(64), uStands: 0 })); mesh.eventMode = "none"; mesh.name = `${MODULE_ID}-tide`;
  canvas.interface.addChildAt(mesh, 0);
  tick = (dt) => { if (!mesh || mesh.destroyed) return; if (mesh.shader.uniforms.uShore?.baseTexture?.destroyed) { teardownTide(); refreshTide(); return; } const U = mesh.shader.uniforms, s = stain, good = (t) => t && t.baseTexture && !t.baseTexture.destroyed;
    // the picture is painted anew with the seasons and the corruption: always the one on the wall
    const wall = mapTexture(); mesh.visible = !!good(wall); if (!mesh.visible) return; U.uMap = wall;
    U.uPx = L.units[0] / mapRect().width / (canvas.stage.scale.x || 1); U.uWind = { winter: 1.3, autumn: 1.12 }[seasonState()?.season] ?? 1;
    U.uStands = standing(U.uStand, L.units);
    U.uTime = clock += dt / 60; U.uPow = good(s?.tex) ? s.pow : 0; U.uMask = U.uPow ? s.tex : PIXI.Texture.WHITE; U.uPowW = good(s?.texW) ? s.powW : 0; U.uMaskW = U.uPowW ? s.texW : PIXI.Texture.WHITE; if (s) U.uRect.set(s.rect); };
  canvas.app.ticker.add(tick);
}
export function registerTide() {
  game.settings.register(MODULE_ID, "movingWater", { name: "Moving water", hint: "Swell, light and breaking waves on the sea of painted maps. Turn off on slower computers.", scope: "client", config: true, type: Boolean, default: true, onChange: () => refreshTide() });
  Hooks.on("tarlanSandbox.painted", (scene) => { if (scene.id !== canvas.scene?.id) return; refreshTide(); refreshNight(); });
}
