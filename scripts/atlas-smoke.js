/**
 * Slow, drifting smoke over the corruption — a light overlay, one cheap shader pass per frame.
 * Off for anyone who unticks "Animated corruption smoke" in the module settings.
 */
import { MODULE_ID } from "./constants.js";
import { atlasOf, layerOn, mapRect, corruptionTexture, corruptionPower, corruptionReach, worldOf, wardsOf, lordLayers, hasCorruption } from "./atlas.js";
import { landMask } from "./seasons.js";

export function registerSmokeSetting() {
  game.settings.register(MODULE_ID, "corruptionSmoke", {
    name: "Animated corruption", hint: "The darkness inside corrupted land slowly moves and swirls. Turn off on slower computers.",
    scope: "client", config: true, type: Boolean, default: true, onChange: () => refreshSmoke()
  });
}

const FRAG = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uMask, uMaskW;
uniform vec4 uRect;
uniform float uPow, uPowW, uTime, uAspect, uAlpha;
float h(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float n(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h(i), h(i + vec2(1, 0)), u.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), u.x), u.y); }
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * n(p); p *= 2.03; a *= 0.5; } return s; }
void main() {
  float cm = texture2D(uMask, vUv).r * uPow;
  vec2 w = mix(uRect.xy, uRect.zw, vUv);
  if (uPowW > 0.0 && w.x >= 0.0 && w.y >= 0.0 && w.x <= 1.0 && w.y <= 1.0) cm = max(cm, texture2D(uMaskW, w).r * uPowW);
  if (cm < 0.12) discard;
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

export function teardownSmoke() {
  if (tick) canvas?.app?.ticker?.remove(tick);
  tick = null;
  if (mesh && !mesh.destroyed) mesh.destroy();
  mesh = null;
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
    uMask: tex ?? blank(), uMaskW: texW ?? blank(), uPow: tex ? corruptionPower(a) : 0, uPowW: texW ? corruptionPower(w.atlas) : 0,
    uRect: new Float32Array(world ? [w.area.u0, w.area.v0, w.area.u1, w.area.v1] : [0, 0, 1, 1]),
    uTime: 0, uAspect: r.width / r.height, uAlpha: a.opacity?.corruption ?? 1
  };
  mesh = new PIXI.Mesh(geom, PIXI.Shader.from(VERT, FRAG, uniforms));
  mesh.eventMode = "none"; mesh.name = `${MODULE_ID}-smoke`;
  canvas.interface.addChildAt(mesh, 0);
  tick = (dt) => {
    if (!mesh || mesh.destroyed) return;
    if (mesh.shader.uniforms.uMask?.baseTexture?.destroyed || mesh.shader.uniforms.uMaskW?.baseTexture?.destroyed) { refreshSmoke(); return; }
    mesh.shader.uniforms.uTime += dt / 60;
  };
  canvas.app.ticker.add(tick);
}
