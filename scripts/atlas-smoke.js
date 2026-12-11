/**
 * Slow, drifting smoke over the corruption — a light overlay, one cheap shader pass per frame.
 * Off for anyone who unticks "Animated corruption smoke" in the module settings.
 */
import { MODULE_ID } from "./constants.js";
import { atlasOf, layerOn, mapRect, corruptionTexture, corruptionPower, corruptionReach, worldOf, wardsOf, lordLayers, hasCorruption } from "./atlas.js";
import { landMask } from "./seasons.js";

export function registerSmokeSetting() {
  game.settings.register(MODULE_ID, "corruptionSmoke", {
    name: "Animated corruption smoke", hint: "Smoke drifts slowly over corrupted land. Turn off on slower computers.",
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
  if (cm < 0.25) discard;
  vec2 p = vUv * vec2(uAspect, 1.0);
  vec2 drift = vec2(uTime * 0.010, uTime * 0.006);
  float warp = fbm(p * 3.0 + drift * 2.0);
  float s = fbm(p * 7.0 + vec2(warp * 1.6) - drift * 3.0);
  float wisps = smoothstep(0.50, 0.80, s) * smoothstep(0.25, 0.60, cm);
  float a = wisps * 0.42 * uAlpha;
  gl_FragColor = vec4(vec3(0.045, 0.04, 0.05) * a, a);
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
