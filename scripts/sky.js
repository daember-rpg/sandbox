/**
 * Clouds crossing the land, with their shadows under them and lightning inside a storm, as many as Kronos' weather
 * has today. The rain, snow and fog that fall are Foundry's own effects, which Kronos already puts on the scene.
 * They lie in the world map's own measure, so an area map sees the same clouds pass over the same hills, and run on
 * the wall clock, so every screen sees the same sky.
 */
import { MODULE_ID } from "./constants.js";
import { mapRect, worldOf, lens } from "./atlas.js";
import { isMapScene } from "./calibration.js";
import { seasonsLive } from "./seasons.js";

const VERT = `attribute vec2 aVertexPosition; attribute vec2 aUv; uniform mat3 translationMatrix, projectionMatrix; varying vec2 vP;
void main() { vP = aUv; gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0); }`;
const FRAG = `precision highp float; varying vec2 vP; uniform sampler2D uNoise; uniform float uTime, uCover, uDark, uStorm, uFine, uShow; uniform vec2 uWind;
float n(vec2 p) { return texture2D(uNoise, p).r; }
const mat2 R1 = mat2(0.80, 0.60, -0.60, 0.80), R2 = mat2(0.36, 0.93, -0.93, 0.36);      // each layer lies at its own angle: no grid shows
float body(vec2 p) { return n(p * 0.43) * 0.58 + n(R1 * p * 1.07 + 0.37) * 0.28 + n(R2 * p * 2.3 + 0.11) * 0.14; }
float h(float x) { return fract(sin(x * 91.17) * 4373.13); }
void main() {
  vec2 p = vP - uWind, k = vP - uWind * 1.25; float edge = 1.0 - uCover;
  float d = body(p) + (n(R1 * k * 4.7) - 0.5) * 0.085 + (n(R2 * k * 10.0) - 0.5) * 0.035 * uFine;
  float c = smoothstep(edge - 0.02, edge + 0.27, d);
  float sh = smoothstep(edge - 0.02, edge + 0.16, body(p + vec2(0.010, -0.022)));      // the shadow falls down and to the left
  float up = body(p + vec2(0.006, 0.011));                                              // brighter where it rises towards the light
  float lit = clamp(0.80 + (d - up) * 3.4, 0.0, 1.0);
  vec3 cloud = mix(mix(vec3(0.72, 0.77, 0.84), vec3(0.33, 0.36, 0.42), uDark), mix(vec3(1.0, 0.99, 0.96), vec3(0.62, 0.64, 0.68), uDark), lit);
  float a = c * mix(0.58, 0.60, uDark), s = sh * mix(0.17, 0.26, uDark) * (1.0 - a);
  vec3 col = cloud * a; float al = a + s;
  if (uStorm > 0.01) { float beat = uTime / 3.7, i = floor(beat), t = fract(beat) * 3.7; if (h(i) > 0.42) { vec2 at = vec2(h(i + 0.3) * 1.33, h(i + 0.7)); float fl = (exp(-t * 9.0) + 0.7 * exp(-abs(t - 0.21) * 22.0)) * exp(-pow(length(vP - at) / 0.24, 2.0)) * uStorm * (0.25 + 0.75 * c); col += vec3(0.80, 0.86, 1.0) * fl * 0.85; al = max(al, fl * 0.5); } }
  gl_FragColor = vec4(col, clamp(al, 0.0, 1.0)) * uShow;
}`;
/** Periodic noise with an even spread of values, so that "cover" means what it says. */
let tile = null;
function noise() {
  if (tile && !tile.baseTexture?.destroyed) return tile; const N = 256, v = new Float32Array(N * N); let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (const [cells, amp] of [[4, 1], [8, .55], [16, .3], [32, .17], [64, .09]]) {
    const g = Float32Array.from({ length: cells * cells }, rnd), s = N / cells;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const X = x / s, Y = y / s, i = X | 0, j = Y | 0, fx = X - i, fy = Y - j, a = fx * fx * (3 - 2 * fx), b = fy * fy * (3 - 2 * fy), q = (p, r) => g[(r % cells) * cells + p % cells]; v[y * N + x] += amp * ((q(i, j) * (1 - a) + q(i + 1, j) * a) * (1 - b) + (q(i, j + 1) * (1 - a) + q(i + 1, j + 1) * a) * b); }
  }
  const order = Uint32Array.from(v.keys()).sort((a, b) => v[a] - v[b]), c = document.createElement("canvas"); c.width = c.height = N; const x = c.getContext("2d"), d = x.createImageData(N, N);
  order.forEach((at, i) => { d.data[at * 4] = d.data[at * 4 + 1] = d.data[at * 4 + 2] = i / order.length * 255; d.data[at * 4 + 3] = 255; }); x.putImageData(d, 0, 0);
  tile = PIXI.Texture.from(c); tile.baseTexture.wrapMode = PIXI.WRAP_MODES.REPEAT; return tile;
}
//               cover dark storm speed
const SKIES = { clear: [.20, 0, 0, 1], cloudy: [.42, .06, 0, 1], overcast: [.55, .34, 0, .8], fog: [.24, .1, 0, .4], rain: [.44, .5, 0, 1.3], storm: [.50, .85, 1, 2.2], snow: [.42, .1, 0, .9], windy: [.38, .05, 0, 3.2] };
const KEYS = ["uCover", "uDark", "uStorm"], PACE = KEYS.length;
/** Coming closer, one is already half beneath the clouds; and nobody can draw through them. */
const near = () => { if (document.querySelector("#tarlan-sandbox-cartographer, #tarlan-sandbox-atelier, #tarlan-sandbox-border")) return 0; const z = canvas.stage.scale.x * mapRect().width / innerWidth; return 1 - .5 * Math.max(0, Math.min(1, (z - 1.3) / 1.9)); };
let mesh = null, tick = null, now = null, drift = 0;
const on = () => { try { return game.settings.get(MODULE_ID, "mapWeather"); } catch { return true; } };
/** Today's weather by Kronos. */
export function skyNow() { let c = null; try { c = game.modules.get("foundry-kronos")?.api?.getWeather?.()?.condition; } catch { /* no calendar yet */ } return SKIES[c] ? c : null; }
export function teardownSky() { if (tick) canvas?.app?.ticker?.remove(tick); tick = null; if (mesh && !mesh.destroyed) mesh.destroy(); mesh = null; }
export function refreshSky() {
  const want = canvas?.ready && on() && isMapScene() && seasonsLive() && (!lens || lens.mode === "practice") ? skyNow() : null;
  if (!want) { teardownSky(); now = null; return; } if (mesh && !mesh.destroyed) return; teardownSky();
  const r = mapRect(), w = worldOf(), A = w?.area ?? { u0: 0, v0: 0, u1: 1, v1: 1 }, d = w?.scene ?? canvas.scene, k = (d.width / d.height) || 4 / 3; now ??= SKIES[want].slice();
  const g = new PIXI.Geometry().addAttribute("aVertexPosition", [r.x, r.y, r.x + r.width, r.y, r.x + r.width, r.y + r.height, r.x, r.y + r.height], 2).addAttribute("aUv", [A.u0 * k, A.v0, A.u1 * k, A.v0, A.u1 * k, A.v1, A.u0 * k, A.v1], 2).addIndex([0, 1, 2, 0, 2, 3]);
  mesh = new PIXI.Mesh(g, PIXI.Shader.from(VERT, FRAG, { uNoise: noise(), uTime: 0, uWind: new Float32Array(2), uFine: 1, uShow: 1, ...Object.fromEntries(KEYS.map((q, i) => [q, now[i]])) })); mesh.eventMode = "none"; mesh.name = `${MODULE_ID}-sky`;
  // over the land, the sea and the smoke, under the night, the lights and the names
  const top = Math.max(-1, ...canvas.interface.children.map((c, i) => [`${MODULE_ID}-smoke`, `${MODULE_ID}-tide`, `${MODULE_ID}-realms`, `${MODULE_ID}-ships`].includes(c.name) ? i : -1)); canvas.interface.addChildAt(mesh, top + 1);
  let since = 0, goal = SKIES[want];
  tick = (dt) => {
    if (!mesh || mesh.destroyed) return; since -= dt; if (since <= 0) { since = 60; const c = skyNow(); if (!c) return refreshSky(); goal = SKIES[c]; }
    const U = mesh.shader.uniforms, f = Math.min(1, dt / 240); for (let i = 0; i <= PACE; i++) now[i] += (goal[i] - now[i]) * f; KEYS.forEach((q, i) => { U[q] = now[i]; }); U.uShow += (near() - U.uShow) * Math.min(1, dt / 40);
    // the wall clock, so that everyone looks at the same clouds; what the wind adds beyond its usual pace is each screen's own
    const t = Date.now() / 1000 % 72000; drift += dt / 60 * (now[PACE] - 1) * .0042; U.uTime = t; U.uWind[0] = t * .0042 + drift; U.uWind[1] = -(t * .0011 + drift * .26);
  };
  tick(0); mesh.shader.uniforms.uShow = near(); canvas.app.ticker.add(tick);
}
export function registerSky() {
  game.settings.register(MODULE_ID, "mapWeather", { name: "Clouds over the map", hint: "Clouds cross the map with Kronos' weather of the day. Turn off on slower computers.", scope: "client", config: true, type: Boolean, default: true, onChange: () => refreshSky() });
  for (const h of ["kronosDayChanged", "kronosWeatherChanged", "updateWorldTime"]) Hooks.on(h, () => refreshSky());
}
