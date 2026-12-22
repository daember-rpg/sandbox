/**
 * The darkness inside the corruption, alive: it swirls slowly, and it notices whoever looks at it.
 * Rest the pointer near its edge and tongues of it reach towards you — each player sees it come for
 * them alone — but never into a circle of protection.
 * Off for anyone who unticks "Animated corruption" in the module settings.
 */
import { MODULE_ID } from "./constants.js";
import { atlasOf, layerOn, mapRect, toUV, corruptionTexture, corruptionPower, corruptionReach, worldOf, wardsOf, lordLayers, hasCorruption, blightAtCanvas } from "./atlas.js";
import { landMask } from "./seasons.js";

export function registerSmokeSetting() {
  game.settings.register(MODULE_ID, "corruptionSmoke", {
    name: "Animated corruption", hint: "The darkness inside corrupted land slowly moves and swirls, and reaches for your pointer. Turn off on slower computers.",
    scope: "client", config: true, type: Boolean, default: true, onChange: () => refreshSmoke()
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
/**
 * Tendrils: they are born on the stain's edge and wind towards the pointer, each at its own pace;
 * when it leaves (or a circle of protection stands in the way) they shrink back.
 */
const REACH = 0.075, MAX = 9;          // how far away they sense the pointer (of the map width); how many at once
let tendrils = [], sense = 0, ink = null, circles = [];
function feel() {
  const r = mapRect(), k = r.width / r.height;
  const dark = (u, v) => blightAtCanvas({ x: r.x + u * r.width, y: r.y + v * r.height }) > 0.36;
  for (const t of tendrils) t.alive = eye.lure > 0.05 && Math.hypot(t.u - eye.x, (t.v - eye.y) / k) < REACH * 1.15 && dark(t.u + t.iu, t.v + t.iv)
    && !dark(t.u + (eye.x - t.u) * 0.35, t.v + (eye.y - t.v) * 0.35);      // the way to the pointer lies over living land
  if (eye.lure < 0.3 || dark(eye.x, eye.y)) return;     // already inside: there is nothing to reach for
  const turn = Math.random() * 0.3;
  for (let i = 0; i < 30; i++) {
    if (tendrils.filter(t => t.alive).length >= MAX) return;
    const a = i / 30 * Math.PI * 2 + turn, cx = Math.cos(a), cy = Math.sin(a) * k;
    for (let d = 0.004; d < REACH; d += 0.0025) {
      const u = eye.x + cx * d, v = eye.y + cy * d;
      if (!dark(u, v)) continue;
      if (d < 0.012) break;                              // too close to stretch
      const gap = 0.007 + Math.random() * 0.006;
      if (!tendrils.some(t => Math.hypot(t.u - u, (t.v - v) / k) < gap)) tendrils.push({ u, v, iu: cx * 0.004, iv: cy * 0.004, alive: true, grow: 0, seed: Math.random() * 100, pace: 0.5 + Math.random(), want: 0.5 + Math.random() * 0.42, fat: 0.7 + Math.random() * 0.7, bend: (Math.random() < 0.5 ? -1 : 1) * (0.25 + Math.random() * 0.45) });
      break;
    }
  }
}
function drawTendrils(dt) {
  if (!ink || ink.destroyed) return;
  sense -= dt; if (sense <= 0) { sense = 14; if (eye.lure > 0.05 || tendrils.length) feel(); }
  ink.clear();
  if (!tendrils.length) return;
  const r = mapRect(), W = r.width, ex = r.x + eye.x * W, ey = r.y + eye.y * r.height;
  tendrils = tendrils.filter(t => t.alive || t.grow > 0.02);
  for (const t of tendrils) {
    t.grow += ((t.alive ? t.want * (0.86 + 0.14 * Math.sin(clock * 1.3 * t.pace + t.seed)) * eye.lure : 0) - t.grow) * Math.min(1, dt / (t.alive ? 40 / t.pace : 22));
    const x0 = r.x + (t.u + t.iu * 1.6) * W, y0 = r.y + (t.v + t.iv * 1.6) * r.height, dx = ex - x0, dy = ey - y0, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
    const pts = []; const n = 26;
    for (let i = 0; i <= n; i++) {
      const s = i / n, q = s * t.grow;
      const side = (Math.sin(q * Math.PI) * t.bend * 0.45 + Math.sin(s * 5.5 - clock * 1.5 * t.pace + t.seed) * 0.11 * s + Math.sin(s * 11 + clock * 0.9 + t.seed * 2) * 0.035 * s) * L * Math.min(1, t.grow * 1.6);
      const x = x0 + dx * q + nx * side, y = y0 + dy * q + ny * side;
      if (circles.some(c => Math.hypot(x - c.x, y - c.y) < c.r * 1.03)) break;    // it cannot cross
      pts.push([x, y]);
    }
    if (pts.length < 3) continue;
    const m = pts.length - 1, base = Math.min(W * 0.0030, L * t.grow * 0.085) * t.fat;
    for (const [k, alpha] of [[2.4, 0.14], [1.5, 0.28], [0.9, 0.90]]) {          // smoke around it, then the ink itself
      const left = [], right = [];
      pts.forEach(([x, y], i) => {
        const [px, py] = pts[Math.max(0, i - 1)], [qx, qy] = pts[Math.min(m, i + 1)], l = Math.hypot(qx - px, qy - py) || 1;
        const w = base * k * Math.pow(1 - i / m, 0.8) * Math.min(1, 0.1 + i / 3) * (1 + 0.12 * Math.sin(i * 1.3 + t.seed));
        left.push(x - (qy - py) / l * w, y + (qx - px) / l * w); right.unshift(x + (qy - py) / l * w, y - (qx - px) / l * w);
      });
      ink.beginFill(0x0a070c, alpha).drawPolygon([...left, ...right]).endFill();
    }
  }
}
let clock = 0;                 // keeps running across repaints, so the darkness never jumps

export function teardownSmoke() {
  if (tick) canvas?.app?.ticker?.remove(tick);
  tick = null;
  if (mesh && !mesh.destroyed) mesh.destroy({ children: true });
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
    uEye: new Float32Array([eye.x, eye.y]), uLure: eye.lure,
    uMask: tex ?? blank(), uMaskW: texW ?? blank(), uPow: tex ? corruptionPower(a) : 0, uPowW: texW ? corruptionPower(w.atlas) : 0,
    uRect: new Float32Array(world ? [w.area.u0, w.area.v0, w.area.u1, w.area.v1] : [0, 0, 1, 1]),
    uTime: clock, uAspect: r.width / r.height, uAlpha: a.opacity?.corruption ?? 1
  };
  mesh = new PIXI.Mesh(geom, PIXI.Shader.from(VERT, FRAG, uniforms));
  mesh.eventMode = "none"; mesh.name = `${MODULE_ID}-smoke`;
  ink = new PIXI.Graphics(); ink.eventMode = "none"; ink.alpha = a.opacity?.corruption ?? 1; mesh.addChild(ink);
  circles = wardsOf(a).map(q => ({ x: r.x + q.u * r.width, y: r.y + q.v * r.height, r: q.r * r.width }));
  canvas.interface.addChildAt(mesh, 0);
  tick = (dt) => {
    if (!mesh || mesh.destroyed) return;
    if (mesh.shader.uniforms.uMask?.baseTexture?.destroyed || mesh.shader.uniforms.uMaskW?.baseTexture?.destroyed) { refreshSmoke(); return; }
    const U = mesh.shader.uniforms, idle = performance.now() - eye.at;
    U.uTime = clock += dt / 60;
    eye.lure += ((idle < 6000 ? 1 : 0) - eye.lure) * Math.min(1, dt / (idle < 6000 ? 55 : 110));
    eye.x += (eye.tx - eye.x) * Math.min(1, dt / 16); eye.y += (eye.ty - eye.y) * Math.min(1, dt / 16);
    U.uEye[0] = eye.x; U.uEye[1] = eye.y; U.uLure = eye.lure;
    drawTendrils(dt);
  };
  canvas.app.ticker.add(tick);
}
