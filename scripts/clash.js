/**
 * Where the corruption presses against a circle of protection, the circle fights back — each people in
 * its own way: dwarven hammer blows, elven ribbons of light, dragon fire, celestial rays, thorns,
 * arcane shields, infernal lightning, breaking waves. Only the stretch being touched is awake, and a
 * circle nothing touches costs nothing at all.
 */
import { MODULE_ID } from "./constants.js";
import { fromUV, mapRect, visibleOn, wardRadius, seesSecrets, blightAtCanvas } from "./atlas.js";
import { scriptOf, colorOf } from "./runes.js";

const STYLE = { dwarven: 0, elven: 1, draconic: 2, celestial: 3, druidic: 4, arcane: 5, infernal: 6, tidal: 7 };
const VERT = `
precision mediump float;
attribute vec2 aVertexPosition; attribute vec2 aUv;
uniform mat3 translationMatrix, projectionMatrix;
varying vec2 vP;
void main() { vP = aUv; gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0); }`;
// vP: 1 = the circle's line.  q: distance from the line in "hands" (uW of the radius each), + is outside
const HEAD = `
precision highp float;
varying vec2 vP;
uniform float uT, uW, uK, uSeed; uniform vec3 uCol; uniform sampler2D uTouch;
#define TAU 6.2831853
#define ss smoothstep
float h1(float n) { return fract(sin(n * 127.1 + uSeed) * 43758.5453); }
float h(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float n(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h(i), h(i + vec2(1, 0)), u.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), u.x), u.y); }
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * n(p); p = p * 2.03 + 7.1; a *= 0.5; } return s; }
// round little lights, one per cell, twinkling
float motes(vec2 p, float size, float t) { vec2 g = p * size, c = floor(g); float k = h(c + 2.3); vec2 o = vec2(h(c + 4.1), h(c + 8.7)) * 0.6 + 0.2; return ss(0.17, 0.0, length(fract(g) - o)) * step(0.5, k) * pow(max(0.0, sin(t * (0.8 + k) + k * 40.0)), 3.0); }
// noise carried along a direction for ever: two copies take turns, so it never stretches into threads
float flow(vec2 p, vec2 d, float v) { float k = abs(v) / 2.6, a = fract(k), b = fract(k + 0.5), g = sign(v) * 2.6; return mix(fbm(p + d * (a - 0.5) * g), fbm(p + d * (b - 0.5) * g + 17.3), abs(a * 2.0 - 1.0)); }
float touch(float a) { return texture2D(uTouch, vec2(fract(a / TAU), 0.5)).r; }
`;
const LIGHT = {
0: `// hammer blows: block after block is struck, flashes, and throws sparks
  float N = max(8.0, floor(TAU / uW / 1.9)), ca = a / TAU * N, id = floor(ca), fx = fract(ca) - 0.5;
  float hot = touch((id + 0.5) / N * TAU), k = fract(uT * 0.42 + h1(id)), hit = exp(-k * 6.5) * hot;
  L += col * hit * ss(0.46, 0.40, abs(fx)) * ss(-0.75, -0.55, q) * ss(0.34, 0.26, q) * 0.85;
  L += white * hit * exp(-fx * fx * 14.0) * exp(-q * q * 9.0) * 0.9;
  L += col * exp(-pow((q - k * 1.9) / 0.10, 2.0)) * ss(0.62, 0.2, abs(fx)) * hot * (1.0 - k) * 0.7;
  for (int j = 0; j < 4; j++) { float J = float(j) + id * 7.0, sp = 1.2 + h1(J) * 1.6; vec2 s = vec2((h1(J + 3.0) - 0.5) * (0.4 + k * 1.3), sp * k * (1.6 - k * 0.6)); L += mix(col, white, 0.5) * exp(-(pow(fx - s.x, 2.0) * 130.0 + pow(q - s.y, 2.0) * 46.0)) * hot * (1.0 - k) * 1.5; }`,
1: `// ribbons of light weave outwards and leaves drift off them
  for (int j = 0; j < 3; j++) { float J = float(j), K = floor(TAU / uW / (2.4 + J)), y = 0.32 + J * 0.34 + sin(a * K + uT * (0.8 - J * 0.45) + J * 2.0) * (0.20 + J * 0.05);
    float w = 0.05 + 0.03 * J; L += mix(col, white, 0.35 - J * 0.12) * (exp(-pow((q - y) / w, 2.0)) * 0.95 + exp(-pow((q - y) / (w * 4.0), 2.0)) * 0.22) * c * (0.75 - J * 0.17); }
  float N = max(6.0, floor(TAU / uW / 1.3)), ca = a / TAU * N + uT * 0.05, id = mod(floor(ca), N), fx = fract(ca) - 0.5, k = fract(uT * 0.22 + h1(id));
  vec2 d = vec2(fx - sin(k * 6.0 + id) * 0.2, (q - 0.2 - k * 1.8) * 0.8); float r1 = uT * 1.4 + id; d = mat2(cos(r1), -sin(r1), sin(r1), cos(r1)) * d;
  L += col * ss(0.16, 0.06, length(d * vec2(1.0, 2.4))) * touch(a) * sin(k * 3.1416) * 1.1;`,
2: `// the line burns: tongues of dragon fire lick at the dark
  float f1 = flow(P * 1.15, dir, -uT * 1.9), g2 = flow(P * 2.6 + 9.0, dir, -uT * 3.0), body = f1 * 0.72 + g2 * 0.36;
  float fl = ss(0.30 + max(0.0, q) * 0.27, 0.62 + max(0.0, q) * 0.27, body + 0.10) * ss(-0.22, 0.02, q) * c;
  L += mix(vec3(0.95, 0.16, 0.03), vec3(1.0, 0.62, 0.16), ss(0.25, 0.95, fl)) * fl * 1.15 + vec3(1.0, 0.9, 0.6) * pow(fl, 4.0) * ss(0.7, 0.0, q) * 0.7;
  float N = floor(TAU / uW / 0.8), ca = a / TAU * N, id = floor(ca), k = fract(uT * 0.5 + h1(id)); L += vec3(1.0, 0.6, 0.2) * exp(-(pow(fract(ca) - 0.5 - sin(k * 7.0 + id) * 0.25, 2.0) * 60.0 + pow(q - 0.3 - k * 2.0, 2.0) * 50.0)) * c * (1.0 - k) * step(0.45, h1(id + 5.0));`,
3: `// spears of light, slowly turning, that the dark withers under
  float ray = pow(n(dir * 1.35 / uW + uT * 0.22), 3.2) * 2.6 + pow(n(dir * 2.9 / uW - uT * 0.31 + 4.0), 4.0) * 2.0;
  L += mix(col, white, 0.45) * ray * exp(-max(0.0, q) * 1.05) * ss(-0.08, 0.05, q) * c * 0.85;
  L += white * exp(-q * q * 14.0) * c * (0.45 + 0.35 * sin(uT * 1.7 + a * 3.0));
  L += white * motes(P + vec2(uT * 0.10, -uT * 0.16), 1.9, uT * 1.5) * ss(1.9, 0.3, q) * step(0.0, q) * c * 1.4;`,
4: `// roots and thorns push out, budding as they go
  float K = 1.0 / uW;
  for (int j = 0; j < 3; j++) { float J = float(j), y = 0.10 + J * 0.30 + (fbm(dir * K * (0.55 + J * 0.2) + J * 5.0 + uT * 0.05) - 0.45) * 1.25, w = 0.075 - J * 0.013;
    float line = ss(w, w * 0.4, abs(q - y)); dark = max(dark, ss(w * 2.1, w, abs(q - y)) * c * 0.75); L += col * line * c * (0.62 + 0.22 * sin(uT * 1.1 + J * 2.0 + a * 4.0)); }
  float N = max(8.0, floor(TAU / uW / 0.95)), ca = a / TAU * N, id = floor(ca), fx = fract(ca) - 0.5 - (h1(id) - 0.5) * 0.4, len = (0.45 + h1(id + 2.0) * 0.8) * (0.72 + 0.28 * sin(uT * 1.6 + id * 2.3)) * touch((id + 0.5) / N * TAU);
  float th = ss(0.10 * (1.0 - q / max(len, 0.01)), 0.0, abs(fx + q * 0.18 * sign(h1(id + 9.0) - 0.5))) * step(0.0, q) * step(q, len); L += col * th * 0.95;
  L += vec3(0.95, 1.0, 0.6) * exp(-(fx * fx + pow(q - len - 0.05, 2.0)) * 150.0) * touch(a) * (0.5 + 0.5 * sin(uT * 2.0 + id));`,
5: `// a shield of hexagons that only shows where it is struck
  vec2 H = P * 1.55, s3 = vec2(1.0, 1.7320508), A1 = mod(H, s3) - s3 * 0.5, B1 = mod(H - s3 * 0.5, s3) - s3 * 0.5, G = dot(A1, A1) < dot(B1, B1) ? A1 : B1; vec2 cell = H - G;
  vec2 ag = abs(G); float e = max(dot(ag, s3 * 0.5), ag.x), id = h(floor(cell * 4.0 + 0.5)), k = fract(uT * (0.30 + id * 0.25) + id * 7.0), hit = exp(-k * 4.0);
  float zone = ss(-0.35, 0.0, q) * ss(1.55, 0.7, q) * c;
  L += col * (ss(0.41, 0.49, e) * (0.28 + hit * 1.1) + hit * 0.42 * ss(0.55, 0.1, e)) * zone; L += white * ss(0.46, 0.495, e) * hit * zone * 0.7;
  L += mix(col, white, 0.4) * exp(-pow((q - fract(uT * 0.4) * 1.6) / 0.07, 2.0)) * c * (1.0 - fract(uT * 0.4)) * 0.5;`,
6: `// red lightning crawls along the line and earths itself in the dark
  float K = 1.0 / uW;
  for (int j = 0; j < 3; j++) { float J = float(j), st = floor(uT * (7.0 + J * 2.0)) + J * 13.0, on = step(0.35, h1(st)), y = 0.05 + (fbm(dir * K * (0.9 + J * 0.4) + st * 3.7) - 0.42) * (1.5 + J * 0.8);
    float dl = abs(q - y); L += (mix(col, white, 0.65) * ss(0.055, 0.0, dl) * 1.3 + col * exp(-dl * 7.0) * 0.55) * on * c; }
  float beat = pow(0.5 + 0.5 * sin(uT * 2.6), 5.0); L += col * exp(-abs(q) * 3.2) * c * (0.25 + 0.75 * beat);
  L += col * pow(1.0 - abs(2.0 * fbm(P * 1.7 + 3.0) - 1.0), 9.0) * ss(1.5, 0.1, q) * step(-0.1, q) * c * (0.4 + beat);`,
7: `// waves break against the dark, foam and all
  float wob = (fbm(dir / uW * 0.9 + uT * 0.12) - 0.5) * 1.1;
  for (int j = 0; j < 3; j++) { float k = fract(uT * 0.26 + float(j) / 3.0), y = k * 1.75 + wob * (0.3 + k), back = ss(y - 0.55, y, q) * ss(y + 0.05, y, q);
    float foam = ss(0.40, 0.75, flow(P * 3.0 + float(j) * 9.0, dir, -uT * 0.8)); L += (col * back * 0.75 + white * exp(-pow((q - y) / 0.075, 2.0)) * (0.35 + foam * 0.9)) * (1.0 - k) * ss(0.0, 0.12, k) * c; }
  L += white * motes(P + vec2(-uT * 0.12, uT * 0.18), 2.4, uT * 2.0) * ss(1.7, 0.2, q) * step(-0.1, q) * c * 1.1;`
};
const frag = (style) => `${HEAD}
void main() {
  float r = length(vP), q = (r - 1.0) / uW; if (q < -0.95 || q > 2.35) discard;
  float a = atan(vP.y, vP.x); if (a < 0.0) a += TAU;
  float c = touch(a); if (c < 0.02) discard;
  vec2 dir = vP / r, P = vP / uW; vec3 col = uCol, white = vec3(1.0, 0.97, 0.90), L = vec3(0.0);
  // the dark heaves against the line
  float heave = flow(P * 1.25, dir, uT * 0.75), dark = ss(0.02, 0.35, q) * ss(1.9, 0.6, q) * ss(0.40, 0.72, heave + 0.30 * ss(1.1, 0.1, q)) * c * 0.85;
  float press = flow(P * 1.9 + 5.0, dir, uT * 1.1);
  L += mix(col, white, 0.35) * exp(-q * q * 26.0) * c * (0.35 + 0.9 * ss(0.42, 0.75, press));
  ${LIGHT[style]}
  float f = ss(-0.95, -0.5, q) * ss(2.35, 1.6, q) * uK; L *= f; dark = clamp(dark * f, 0.0, 1.0);
  float cover = clamp(max(L.r, max(L.g, L.b)) * 0.5, 0.0, 0.75);
  gl_FragColor = vec4(vec3(0.028, 0.022, 0.030) * dark + L * 0.95, max(dark, cover));
}`;

let box = null, tick = null, clock = 0, awake = new Map();
export function teardownClash() {
  if (tick) canvas?.app?.ticker?.remove(tick); tick = null;
  if (box && !box.destroyed) { for (const m of box.children) m.__touch?.destroy(true); box.destroy({ children: true }); }
  box = null;
}
/** How hard the corruption leans on a circle, all the way round (64 readings, 0–1). */
export function touchOf(x, y, R, N = 64) {
  const raw = Array.from({ length: N }, (_, i) => { const a = (i + 0.5) / N * Math.PI * 2; let m = 0; for (const k of [1.03, 1.09, 1.16]) m = Math.max(m, blightAtCanvas({ x: x + Math.cos(a) * R * k, y: y + Math.sin(a) * R * k })); return Math.max(0, Math.min(1, (m - 0.2) / 0.3)); });
  return raw.map((_, i) => (raw[(i + N - 2) % N] + 2 * raw[(i + N - 1) % N] + 3 * raw[i] + 2 * raw[(i + 1) % N] + raw[(i + 2) % N]) / 9);
}
export function refreshClash() {
  teardownClash();
  let on = true; try { on = game.settings.get(MODULE_ID, "corruptionSmoke"); } catch {}
  if (!on || !canvas?.ready) return;
  const all = seesSecrets(), unit = mapRect().width / 100, still = new Map(), under = canvas.interface.children.findIndex(c => c.name === `${MODULE_ID}-places`);
  box = new PIXI.Container(); box.eventMode = "none"; box.name = `${MODULE_ID}-clash`;
  for (const w of visibleOn("wards")) {
    if (w.broken || (!all && !w.revealed)) continue;
    const at = fromUV(w.u, w.v), R = wardRadius(w), t = touchOf(at.x, at.y, R);
    if (Math.max(...t) < 0.08) continue;
    const buf = new Uint8Array(64 * 2 * 4); t.forEach((v, i) => { for (const row of [0, 64]) { const o = (row + i) * 4; buf[o] = Math.round(v * 255); buf[o + 3] = 255; } });
    const tex = PIXI.Texture.fromBuffer(buf, 64, 2, { wrapMode: PIXI.WRAP_MODES.REPEAT, mipmap: PIXI.MIPMAP_MODES.OFF, scaleMode: PIXI.SCALE_MODES.LINEAR, alphaMode: PIXI.ALPHA_MODES.NPM });
    const hand = Math.min(unit * 0.95, R * 0.34), W = hand / R, s = R * (1 + W * 2.4), e = s / R, c = colorOf(w);
    const geom = new PIXI.Geometry().addAttribute("aVertexPosition", [-s, -s, s, -s, s, s, -s, s], 2).addAttribute("aUv", [-e, -e, e, -e, e, e, -e, e], 2).addIndex([0, 1, 2, 0, 2, 3]);
    const mesh = new PIXI.Mesh(geom, PIXI.Shader.from(VERT, frag(STYLE[scriptOf(w)]), { uT: clock, uW: W, uK: awake.get(w.id) ?? 0, uSeed: (w.id?.charCodeAt(1) ?? 5) % 31, uCol: new Float32Array([(c >> 16 & 255) / 255, (c >> 8 & 255) / 255, (c & 255) / 255]), uTouch: tex }));
    mesh.position.set(at.x, at.y); mesh.__touch = tex; mesh.__id = w.id; box.addChild(mesh); still.set(w.id, awake.get(w.id) ?? 0);
  }
  awake = still;
  if (!box.children.length) return teardownClash();
  canvas.interface.addChildAt(box, Math.max(0, under));
  tick = (dt) => {
    if (!box || box.destroyed) return;
    clock += Math.min(dt, 6) / 60;
    for (const m of box.children) { const U = m.shader.uniforms; U.uT = clock; U.uK += (1 - U.uK) * Math.min(1, dt / 50); awake.set(m.__id, U.uK); }
  };
  canvas.app.ticker.add(tick);
}
