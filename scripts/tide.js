/**
 * The sea of a painted map, moving: crests that run in and break along the shore, glints that drift over deep
 * water. It lies over the still picture and only paints what moves, so the map itself is never drawn again.
 */
import { MODULE_ID } from "./constants.js";
import { mapRect } from "./atlas.js";
import { paintedNow, packNow } from "./painted.js";
import { stain } from "./atlas-smoke.js";
import { refreshNight } from "./night.js";

const VERT = `attribute vec2 aVertexPosition; attribute vec2 aUv; uniform mat3 translationMatrix, projectionMatrix; varying vec2 vUv;
void main() { vUv = aUv; gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0); }`;
const FRAG = `precision highp float; varying vec2 vUv; uniform sampler2D uShore, uNoise, uMask, uMaskW; uniform vec4 uRect; uniform float uPow, uPowW; uniform vec2 uUnits; uniform float uTime;
float N(vec2 p, float c) { return texture2D(uNoise, p / c).r; }
float F(vec2 p, float c) { return texture2D(uNoise, p / c).g; }
void main() {
  vec4 s = texture2D(uShore, vUv); float d = (s.r * 255.0 - 128.0) / 5.0;
  if (d > 1.8) discard;                                                     // dry land costs nothing
  vec2 p = vUv * uUnits; if (d < -24.0) d = (s.g * 255.0 - 128.0) / 0.95;
  d += (F(p, 96.0) - 0.5) * 2.6 + (F(p.yx + 31.0, 40.0) - 0.5);             // the same hand-drawn line as the map's
  float o = -d; if (o < 0.0) discard;
  float t = uTime, near = exp(-o / 8.0), light = 0.0, dark = 0.0;
  if (o < 30.0) {
    float bend = (N(p, 120.0) - 0.5) * 9.0 + (F(p, 210.0) - 0.5) * 3.0;     // no crest is parallel to the next
    float ph = (o + bend) * 0.62 + t * 0.62, crest = pow(0.5 + 0.5 * sin(ph), 10.0);
    light += crest * near * 0.55 * smoothstep(0.30, 0.62, N(p + vec2(t * 0.9, 0.0), 170.0));
    light += exp(-pow((o - 0.9 - 0.8 * sin(t * 0.5 + bend)) / 0.7, 2.0)) * 0.30;   // the wash on the beach
  }
  float a = texture2D(uNoise, p / vec2(300.0, 150.0) + vec2(t * 0.0060, t * 0.0016)).b, b = texture2D(uNoise, p / vec2(230.0, 122.0) - vec2(t * 0.0048, -t * 0.0011)).b;
  float deep = smoothstep(3.0, 18.0, o); light += smoothstep(0.32, 0.46, a * b) * 0.17 * deep;
  float swell = N(p + vec2(t * 2.2, t * 0.8), 260.0) - 0.5; light += max(0.0, swell) * 0.16 * deep; dark = max(0.0, -swell) * 0.20 * deep;
  vec2 w = mix(uRect.xy, uRect.zw, vUv); float cm = texture2D(uMask, vUv).r * uPow;
  if (uPowW > 0.0 && w.x >= 0.0 && w.y >= 0.0 && w.x <= 1.0 && w.y <= 1.0) cm = max(cm, texture2D(uMaskW, w).r * uPowW);
  float calm = 1.0 - smoothstep(0.18, 0.36, cm); light *= calm; dark *= calm;    // nothing breaks where the sea has died
  gl_FragColor = vec4(vec3(0.80, 0.89, 0.91) * light, light * 0.75 + dark);
}`;
let mesh = null, tick = null, clock = 0;
const on = () => { try { return game.settings.get(MODULE_ID, "movingWater"); } catch { return true; } };
export function teardownTide() { if (tick) canvas?.app?.ticker?.remove(tick); tick = null; if (mesh && !mesh.destroyed) mesh.destroy({ children: true }); mesh = null; }
export function refreshTide() {
  const L = paintedNow(), P = packNow(); if (!canvas?.ready || !on() || !P || L?.id !== canvas.scene?.id || !L.shore) return teardownTide();
  if (mesh && !mesh.destroyed && mesh.shader.uniforms.uShore === L.shore) return;
  teardownTide(); const r = mapRect(), g = new PIXI.Geometry().addAttribute("aVertexPosition", [r.x, r.y, r.x + r.width, r.y, r.x + r.width, r.y + r.height, r.x, r.y + r.height], 2).addAttribute("aUv", [0, 0, 1, 0, 1, 1, 0, 1], 2).addIndex([0, 1, 2, 0, 2, 3]);
  mesh = new PIXI.Mesh(g, PIXI.Shader.from(VERT, FRAG, { uShore: L.shore, uNoise: P.noise, uUnits: L.units, uTime: clock, uMask: PIXI.Texture.WHITE, uMaskW: PIXI.Texture.WHITE, uPow: 0, uPowW: 0, uRect: new Float32Array([0, 0, 1, 1]) })); mesh.eventMode = "none"; mesh.name = `${MODULE_ID}-tide`;
  canvas.interface.addChildAt(mesh, 0);
  tick = (dt) => { if (!mesh || mesh.destroyed) return; if (mesh.shader.uniforms.uShore?.baseTexture?.destroyed) { teardownTide(); refreshTide(); return; } const U = mesh.shader.uniforms, s = stain, good = (t) => t && t.baseTexture && !t.baseTexture.destroyed;
    U.uTime = clock += dt / 60; U.uPow = good(s?.tex) ? s.pow : 0; U.uMask = U.uPow ? s.tex : PIXI.Texture.WHITE; U.uPowW = good(s?.texW) ? s.powW : 0; U.uMaskW = U.uPowW ? s.texW : PIXI.Texture.WHITE; if (s) U.uRect.set(s.rect); };
  canvas.app.ticker.add(tick);
}
export function registerTide() {
  game.settings.register(MODULE_ID, "movingWater", { name: "Moving water", hint: "Waves and glints on the sea of painted maps. Turn off on slower computers.", scope: "client", config: true, type: Boolean, default: true, onChange: () => refreshTide() });
  Hooks.on("tarlanSandbox.painted", (scene) => { if (scene.id !== canvas.scene?.id) return; refreshTide(); refreshNight(); });
}
