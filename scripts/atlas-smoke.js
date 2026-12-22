/**
 * The darkness inside the corruption, alive: it swirls slowly, and it notices whoever looks at it.
 * Its smoke leans towards the pointer and eyes open in the dark (watchers.js).
 * Off for anyone who unticks "Animated corruption" in the module settings.
 */
import { MODULE_ID } from "./constants.js";
import { atlasOf, layerOn, mapRect, toUV, corruptionTexture, corruptionPower, corruptionReach, worldOf, wardsOf, lordLayers, hasCorruption, visibleOn, fromUV, wardRadius } from "./atlas.js";
import { refreshClash } from "./clash.js";
import { colorOf } from "./runes.js";
import { setupWatchers, moveWatchers, teardownWatchers } from "./watchers.js";
import { landMask } from "./seasons.js";

export function registerSmokeSetting() {
  game.settings.register(MODULE_ID, "corruptionSmoke", {
    name: "Animated corruption", hint: "The darkness inside corrupted land slowly moves, notices your pointer, and clashes with the circles of protection. Turn off on slower computers.",
    scope: "client", config: true, type: Boolean, default: true, onChange: () => { refreshSmoke(); refreshClash(); }
  });
}

const FRAG = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uMask, uMaskW;
uniform vec4 uRect;
uniform float uPow, uPowW, uTime, uAspect, uAlpha, uLure;
uniform vec2 uEye;             // the pointer, in map units
float h(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float n(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h(i), h(i + vec2(1, 0)), u.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), u.x), u.y); }
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * n(p); p *= 2.03; a *= 0.5; } return s; }
float dens(vec2 at) {
  float c = (at.x < 0.0 || at.y < 0.0 || at.x > 1.0 || at.y > 1.0) ? 0.0 : texture2D(uMask, at).r * uPow;
  vec2 w = mix(uRect.xy, uRect.zw, at);
  if (uPowW > 0.0 && w.x >= 0.0 && w.y >= 0.0 && w.x <= 1.0 && w.y <= 1.0) c = max(c, texture2D(uMaskW, w).r * uPowW);
  return c;
}
void main() {
  float cm = dens(vUv);
  if (cm < 0.12) discard;
  float near = smoothstep(0.075, 0.0, length((uEye - vUv) * vec2(1.0, 1.0 / uAspect))) * uLure;
  vec2 p = vUv * vec2(uAspect, 1.0) * 1.6;
  float t = uTime;
  // the darkness flows: noise warped by noise, each layer drifting its own way
  vec2 q = vec2(fbm(p * 3.0 + vec2(0.0, t * 0.05)), fbm(p * 3.0 + vec2(5.2, -t * 0.04)));
  vec2 r = vec2(fbm(p * 4.0 + q * 2.5 + vec2(t * 0.03, 1.7)), fbm(p * 4.0 + q * 2.5 + vec2(8.3, t * 0.035)));
  float f = fbm(p * 6.0 + r * 3.0);
  float inside = smoothstep(0.30, 0.55, cm);
  float edge = smoothstep(0.12, 0.30, cm) * (1.0 - inside);
  float shadow = smoothstep(0.42, 0.82, f) * inside;                                   // pools of deeper dark that swirl
  float haze = smoothstep(0.60, 0.92, 1.0 - abs(2.0 * r.x - 1.0)) * inside;             // pale ash ribbons drifting over it
  float tend = smoothstep(0.55, 0.80, f) * edge * (0.75 + 0.25 * sin(t * 0.8 + f * 6.0)); // tendrils breathing at the rim
  float a = shadow * 0.55 + tend * 0.4;
  a = min(1.0, a + near * inside * 0.30 * smoothstep(0.35, 0.7, f));      // and it thickens under the pointer
  float ha = haze * 0.16;
  vec3 rgb = vec3(0.015, 0.01, 0.025) * a + vec3(0.36, 0.32, 0.38) * ha;
  gl_FragColor = vec4(rgb, a + ha) * uAlpha;
}`;
const VERT = `
precision mediump float;
attribute vec2 aVertexPosition; attribute vec2 aUv;
uniform mat3 translationMatrix, projectionMatrix;
varying vec2 vUv;
void main() { vUv = aUv; gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0); }`;

let mesh = null, tick = null, seq = 0;
let BLANK = null;
const blank = () => (BLANK && !BLANK.baseTexture?.destroyed) ? BLANK : (BLANK = PIXI.Texture.fromBuffer(new Uint8Array(4), 1, 1));

/* the pointer, as the darkness knows it: it follows a little late, and loses interest when you leave */
const eye = { x: 0, y: 0, tx: 0, ty: 0, at: -1e9, lure: 0 };
export function registerDarknessEye() {
  window.addEventListener("pointermove", (e) => {
    if (!mesh || !canvas?.ready || e.target !== (canvas.app?.view ?? canvas.app?.canvas)) return;
    const { u, v } = toUV(canvas.canvasCoordinatesFromClient({ x: e.clientX, y: e.clientY }));
    if (eye.lure < 0.02 || Math.hypot(u - eye.x, v - eye.y) > 0.25) { eye.x = u; eye.y = v; }
    eye.tx = u; eye.ty = v; eye.at = performance.now();
  }, { passive: true });
}
let clock = 0;                 // keeps running across repaints, so the darkness never jumps

export function teardownSmoke() {
  if (tick) canvas?.app?.ticker?.remove(tick);
  tick = null;
  if (mesh && !mesh.destroyed) mesh.destroy({ children: true });
  mesh = null;
  teardownWatchers();
}

export async function refreshSmoke() {
  const my = ++seq;
  if (!canvas?.ready || !canvas.scene) return teardownSmoke();
  let on = true; try { on = game.settings.get(MODULE_ID, "corruptionSmoke"); } catch {}
  const a = atlasOf(), w = worldOf();
  const local = on && layerOn(a, "corruption") && hasCorruption(a);
  const world = on && w && layerOn(w.atlas, "corruption") && layerOn(a, "corruption") && hasCorruption(w.atlas);
  if (!local && !world) return teardownSmoke();
  const land = await landMask().catch(() => null);
  const tex = local ? await corruptionTexture(a.corruption, corruptionReach(a), land, wardsOf(a), lordLayers(a)) : null;
  const texW = world ? await corruptionTexture(w.atlas.corruption, corruptionReach(w.atlas), await landMask(w.scene).catch(() => null), wardsOf(w.atlas, w.scene), lordLayers(w.atlas)) : null;
  if (my !== seq || !canvas?.ready) return;
  teardownSmoke();
  const r = mapRect();
  const geom = new PIXI.Geometry()
    .addAttribute("aVertexPosition", [r.x, r.y, r.x + r.width, r.y, r.x + r.width, r.y + r.height, r.x, r.y + r.height], 2)
    .addAttribute("aUv", [0, 0, 1, 0, 1, 1, 0, 1], 2).addIndex([0, 1, 2, 0, 2, 3]);
  const uniforms = {
    uEye: new Float32Array([eye.x, eye.y]), uLure: eye.lure,
    uMask: tex ?? blank(), uMaskW: texW ?? blank(), uPow: tex ? corruptionPower(a) : 0, uPowW: texW ? corruptionPower(w.atlas) : 0,
    uRect: new Float32Array(world ? [w.area.u0, w.area.v0, w.area.u1, w.area.v1] : [0, 0, 1, 1]),
    uTime: clock, uAspect: r.width / r.height, uAlpha: a.opacity?.corruption ?? 1
  };
  mesh = new PIXI.Mesh(geom, PIXI.Shader.from(VERT, FRAG, uniforms));
  mesh.eventMode = "none"; mesh.name = `${MODULE_ID}-smoke`;
  canvas.interface.addChildAt(mesh, 0);
  setupWatchers(visibleOn("wards").filter(q => !q.broken).map(q => ({ ...fromUV(q.u, q.v), r: wardRadius(q), color: colorOf(q) })));
  tick = (dt) => {
    if (!mesh || mesh.destroyed) return;
    if (mesh.shader.uniforms.uMask?.baseTexture?.destroyed || mesh.shader.uniforms.uMaskW?.baseTexture?.destroyed) { refreshSmoke(); return; }
    const U = mesh.shader.uniforms, idle = performance.now() - eye.at;
    U.uTime = clock += dt / 60;
    eye.lure += ((idle < 6000 ? 1 : 0) - eye.lure) * Math.min(1, dt / (idle < 6000 ? 55 : 110));
    eye.x += (eye.tx - eye.x) * Math.min(1, dt / 16); eye.y += (eye.ty - eye.y) * Math.min(1, dt / 16);
    U.uEye[0] = eye.x; U.uEye[1] = eye.y; U.uLure = eye.lure;
    moveWatchers(dt, eye, a.opacity?.corruption ?? 1);
  };
  canvas.app.ticker.add(tick);
}
