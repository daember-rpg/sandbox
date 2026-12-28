/**
 * Moments: the story happens ON the map, in front of everyone.
 *
 * The GM triggers one (a lord falls, a circle of protection is raised or breaks, a place is
 * revealed). It is written on the scene as a small flag, so every player looking at that map —
 * or at an area map covering that spot — sees the camera travel there, the light or the darkness
 * do its work, and the name appear. Then their view goes back to where it was.
 */
import { MODULE_ID, SOUND } from "./constants.js";
import { lens, practising, atlasOf, lordLayers, fromUV, mapRect, worldOf, toArea, kmToPx, newId, grownMask, wardsOf } from "./atlas.js";
import { SCRIPTS, scriptOf, colorOf, inscriptionOf, layRunes, drawGlyph } from "./runes.js";
import { landMask } from "./seasons.js";
import { transformFor } from "./calibration.js";
import { bannerURL } from "./apps/map-icons.js";

const FLAG = "moment";
const KINDS = {
  //        what it is   effect length, pull of the camera (how many effect radii fit the screen), minimum radius (of the map width)
  fall:     { id: 0, secs: 7.0, fit: 2.7, min: 0.06, tone: "gold" },
  ward:     { id: 1, secs: 6.4, fit: 2.9, min: 0.02, tone: "gold" },
  place:    { id: 2, secs: 5.2, fit: 5.5, min: 0.03, tone: "gold" },
  note:     { id: 2, secs: 6.2, fit: 5.5, min: 0.03, tone: "gold" },   // an entry of the Chronicle, told on its day
  wardfall: { id: 3, secs: 5.6, fit: 2.9, min: 0.02, tone: "blood" },
  rise:     { id: 4, secs: 6.6, fit: 2.7, min: 0.06, tone: "blood" },   // a lord takes (or takes back) his land
  emerge:   { id: 5, secs: 6.6, fit: 2.7, min: 0.06, tone: "blood" },   // corruption breaks out, with or without a lord
  tide:     { id: 5, secs: 7.2, fit: 2.1, min: 0.2, tone: "blood" },    // a stage of the plague arrives: all of it moves at once
  // what befalls a kingdom, each with a face of its own
  war:      { id: 0, secs: 6.8, fit: 3.4, min: 0.045, tone: "war", fate: true },
  peace:    { id: 1, secs: 7.0, fit: 3.4, min: 0.045, tone: "peace", fate: true },
  ruin:     { id: 2, secs: 7.2, fit: 3.4, min: 0.045, tone: "ash", fate: true },
  dawn:     { id: 3, secs: 6.8, fit: 3.4, min: 0.045, tone: "dawn", fate: true }
};
/** How the news of a kingdom is shown: from its state, or from the words of an older entry. */
export function fateOf(e) { if (!e?.realm) return "note"; const s = e.sub ?? ""; return { war: "war", peace: "peace", fallen: "ruin", risen: "dawn" }[e.state] ?? (/^goes to war/.test(s) ? "war" : /^(makes|is at) peace/.test(s) ? "peace" : /^is no more/.test(s) ? "ruin" : /^rises from/.test(s) ? "dawn" : "note"); }
const wordy = (k) => k === "note" || !!KINDS[k]?.fate;         // told even where it has no place on this map
const setting = (k, d) => { try { return game.settings.get(MODULE_ID, k); } catch { return d; } };

export function registerMomentSettings() {
  game.settings.register(MODULE_ID, "moments", {
    name: "Moments on the map", hint: "When something great happens, your view travels there and you watch it. Off: your view stays where it is.",
    scope: "client", config: true, type: Boolean, default: true
  });
  game.settings.register(MODULE_ID, "momentSound", {
    name: "Sound of a lord's fall", hint: "Heard when a lord is destroyed (0 = silent).",
    scope: "client", config: true, type: Number, default: 50, range: { min: 0, max: 100, step: 5 }
  });
  window.addEventListener("keydown", (e) => { if (e.key === "Escape" && playing) { e.preventDefault(); e.stopImmediatePropagation(); playing.skip(); } }, { capture: true });
}

const quote = (t) => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
/** GM: ask before something big, with the choice to play it for everyone and the line read under the name (`sub`: what it would say). → { show, sub } or null */
export async function askToShow(title, html, show = true, sub = null, { hint = "nothing", read = null } = {}) {
  if (lens && !practising()) return { show: false };                  // painting a stage of the future: nobody watches that
  return foundry.applications.api.DialogV2.wait({
    window: { title }, classes: ["tarlan-sandbox", "embermark", "ts-place-dialog"],
    content: `${html}<label class="ts-check"><input type="checkbox" name="show" ${show ? "checked" : ""}> Everyone watches it happen on the map</label>${sub === null ? "" : `<label class="ts-moment-sub">Under the name <input type="text" name="sub" maxlength="120" value="${quote(sub)}" placeholder="${quote(hint)}"></label>`}`,
    buttons: [
      { action: "yes", label: "Do it", icon: "fa-solid fa-check", default: true, callback: (_e, b) => ({ ...(read?.(b.form) ?? {}), show: b.form.elements.show.checked, ...(sub === null ? {} : { sub: b.form.elements.sub.value.trim() }) }) },
      { action: "no", label: "Not yet", icon: "fa-solid fa-xmark", callback: () => null }
    ], rejectClose: false
  }).then(r => (r && typeof r === "object") ? r : null).catch(() => null);
}

/** GM: play a moment for everyone looking at this map. u, v (and r) are in that scene's map coordinates. */
export async function tellMoment(m, scene = canvas.scene) {
  if (practising()) return onMoment(scene, { over: null, sub: null, ...m, id: newId() });      // a lesson: on this screen only
  if (!game.user.isGM || !scene || lens) return;
  await (await import("./gather.js")).assemble(scene, m);         // everyone to the map, and only when it is fully there
  await scene.update({ [`flags.${MODULE_ID}.${FLAG}`]: { over: null, sub: null, r: null, km: null, script: null, inscription: null, color: null, img: null, grow: false, lord: null, far: null, stage: null, day: null, beats: null, arms: null, ...m, id: newId() } });
  Hooks.callAll("tarlanSandbox.moment", m, scene);
}
/** When, after a moment is told, the map itself should change: under the flash, never before it (ms). */
export const TURN = { fall: 2750, rise: 4600, emerge: 4600, ward: 3300, wardfall: 2600, place: 1800, tide: 4600 };
export const turnOf = (kind) => {
  const trying = practising();
  // a lesson left half-way: what was about to happen never does, least of all on the real map
  return new Promise(r => setTimeout(() => { if (!trying || practising()) r(); }, lens && !trying ? 0 : TURN[kind] ?? 0));
};
/** Does this scene change carry a moment? And is it nothing but a moment (so the map needn't be repainted)? */
export function momentIn(changes) {
  const f = changes?.flags?.[MODULE_ID];
  if (!f || !(FLAG in f)) return null;
  const rest = Object.keys(changes).filter(k => !["_id", "flags", "_stats"].includes(k));
  return { only: !rest.length && Object.keys(changes.flags).length === 1 && Object.keys(f).length === 1 };
}
let seen = null, heard = null;
/**
 * The canvas came back: a moment that was cut short, or told while it was away, is shown now. Only one that
 * this very session was told of, moments ago: what lies stored on the scene is history, and is never replayed
 * to somebody who has just logged in.
 */
export function catchUp() {
  const scene = worldOf()?.scene ?? canvas?.scene, m = scene?.getFlag(MODULE_ID, FLAG);
  if (m?.id && heard?.id === m.id && m.id !== seen && performance.now() - heard.at < 15000 && m.kind !== "chronicle") onMoment(scene, m);
}
/** A scene got a moment: show it here if this is that map, or an area map of that spot. */
export function onMoment(scene, m = scene.getFlag(MODULE_ID, FLAG)) {
  if (m?.id && heard?.id !== m.id) heard = { id: m.id, at: performance.now() };
  if (!m || !canvas?.ready) return;
  seen = m.id;
  if (m.kind === "chronicle") return void import("./apps/chronicle-bar.js").then(C => C.perform());
  if (m.kind === "recap") return void import("./recap.js").then(R => R.playRecap(scene, m));
  if (m.kind === "journey") return void import("./trail.js").then(T => T.playJourney(scene));
  const kind = KINDS[m.kind]; if (!kind) return;
  let { u, v } = m, frac = m.r;
  // an entry with no place, or one beyond the edge of this area map: the words alone, the view stays where it is
  const still = () => { if (scene.id === canvas.scene.id || worldOf()?.scene.id === scene.id) play({ ...m, spread: null, still: true, u: 0.5, v: 0.5, R: 0.1 * mapRect().width, exact: null }); };
  if (wordy(m.kind) && !(Number.isFinite(u) && Number.isFinite(v))) return still();
  const spread = m.grow ? { scene, id: m.lord, stage: m.stage, u: m.u, v: m.v, far: m.far, area: scene.id === canvas.scene.id ? null : worldOf()?.area ?? null } : null;
  if (m.km && scene.id !== canvas.scene.id) { const T = transformFor(scene); frac = m.km / (T ? T.kmPerPx * T.rect.width : 1500); }
  if (scene.id !== canvas.scene.id) {
    const w = worldOf(); if (w?.scene.id !== scene.id) return;
    ({ u, v } = toArea(w.area, u, v));
    if (u < 0 || v < 0 || u > 1 || v > 1) return wordy(m.kind) ? still() : undefined;
    if (frac) frac = Math.min(0.5, frac / (w.area.u1 - w.area.u0));
  } else if (m.km) frac = kmToPx(m.km) / mapRect().width;
  play({ ...m, spread, u, v, R: Math.max(kind.min, frac ?? 0) * mapRect().width, exact: !!m.km && frac ? frac * mapRect().width : null });
}

/* ---------------------------------------------------------------- the effect */
const VERT = `
precision mediump float;
attribute vec2 aVertexPosition; attribute vec2 aUv;
uniform mat3 translationMatrix, projectionMatrix;
varying vec2 vP;
void main() { vP = aUv; gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0); }`;
// vP runs from -2 to 2; the effect's own radius is 1
const FRAG = `
precision highp float;
varying vec2 vP;
uniform float uT, uKind, uSeed, uBlob;
uniform vec3 uGold;
#define TAU 6.2831853
float h(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float n(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h(i), h(i + vec2(1, 0)), u.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), u.x), u.y); }
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * n(p); p = p * 2.03 + 7.1; a *= 0.5; } return s; }
float ss(float a, float b, float x) { return smoothstep(a, b, x); }
float ring(float r, float at, float w) { float d = (r - at) / w; return exp(-d * d); }
// embers: one spark per cell, drifting upwards and dying
float sparks(vec2 p, float t, float size, float density) {
  p.y += t * 0.16;
  p.x += sin(p.y * 5.0 + t) * 0.02;
  vec2 g = p * size, c = floor(g); float k = h(c + uSeed);
  if (k > density) return 0.0;
  vec2 o = vec2(h(c + 3.7), h(c + 9.2)) * 0.7 + 0.15;
  float d = length(fract(g) - o), life = fract(k * 91.7 + t * (0.25 + k));
  return ss(0.13, 0.0, d) * sin(life * 3.14159);
}
void main() {
  float r = length(vP), a = atan(vP.y, vP.x), t = uT;
  if (r > 2.0) discard;
  vec2 dir = vP / max(r, 0.001);                      // noise around the circle uses this, not the angle: no seam
  vec3 gold = uGold, white = vec3(1.0, 0.96, 0.86), blood = vec3(0.80, 0.10, 0.08);
  vec3 add = vec3(0.0); float dark = 0.0;
  float fade = ss(2.0, 1.5, r);
  if (uKind < 0.5) {                                  // a lord falls: the dark is drawn into him, then light breaks out
    float pull = ss(0.0, 1.5, t) * (1.0 - ss(1.5, 1.75, t));
    float swirl = fbm(mat2(cos(r * 2.6 + t * 1.5), -sin(r * 2.6 + t * 1.5), sin(r * 2.6 + t * 1.5), cos(r * 2.6 + t * 1.5)) * dir * 1.9 + dir * (r * 1.3 + t * 1.5) + uSeed);
    float tight = mix(1.5, 0.18, ss(0.2, 1.55, t));
    dark = pull * ss(0.30, 0.62, swirl) * ss(tight + 0.45, tight * 0.4, r) * 0.95;
    dark = max(dark, pull * ss(tight * 0.7, 0.0, r));
    float b = t - 1.6;
    if (b > 0.0) {
      float front = 1.55 * (1.0 - exp(-b * 0.85)), rough = (fbm(dir * 3.4 + uSeed + b * 0.4) - 0.5) * 0.16;
      float on = 1.0 - ss(2.6, 4.6, b);
      add += white * exp(-b * 3.2) * exp(-r * r * 5.0) * 2.4;                       // the flash
      add += mix(gold, white, 0.45) * ring(r, front + rough, 0.022 + b * 0.012) * on * 0.95;
      add += gold * ring(r, front + rough, 0.10 + b * 0.02) * on * 0.30;
      add += gold * ss(front + rough, front + rough - 0.55, r) * exp(-b * 0.75) * 0.42;   // land lit behind the front
      float rays = pow(fbm(dir * 6.0 + uSeed * 3.0 + b * 0.2), 3.0) * 3.2;
      add += gold * rays * exp(-b * 1.1) * ss(1.5, 0.1, r) * ss(0.0, 0.2, b);
      add += mix(gold, white, 0.3) * (sparks(vP, t, 9.0, 0.42) + sparks(vP * 1.7 + 4.0, t, 9.0, 0.35) * 0.7) * ss(front + 0.1, front - 0.3, r) * ss(0.1, 0.7, b) * (1.0 - ss(3.4, 5.2, b)) * 1.3;
    }
  } else if (uKind < 1.5) {                           // a circle of protection draws itself, its runes catch, a dome of light
    float ang = mod(a + TAU * 0.25, TAU) / TAU, drawn = ss(0.0, 1.0, t / 2.2) * 1.02, near = ring(r, 1.0, 0.016), soft = ring(r, 1.0, 0.075);
    float lit = step(ang, drawn), off = 1.0 - ss(4.4, 6.2, t);
    add += gold * (near * 1.15 + soft * 0.28) * lit * off;
    vec2 head = vec2(cos(drawn * TAU - TAU * 0.25), sin(drawn * TAU - TAU * 0.25));
    float hd = length(vP - head);
    add += white * (exp(-hd * hd * 260.0) * 1.8 + exp(-hd * hd * 26.0) * 0.55) * (1.0 - ss(2.1, 2.5, t)) * ss(0.0, 0.15, t);
    float b = t - 2.3;
    if (b > 0.0) {
      add += mix(gold, white, 0.5) * exp(-b * 2.8) * ss(1.02, 0.5, r) * 0.42;
      add += gold * ring(r, 1.0 + b * 0.32, 0.03 + b * 0.05) * exp(-b * 1.4) * 0.8;
      float veil = 0.5 + 0.5 * fbm(vP * 3.0 + vec2(0.0, -t * 0.4));
      add += gold * veil * ss(1.0, 0.75, r) * (0.10 + 0.22 * ss(0.5, 1.0, r)) * exp(-b * 0.55);
      add += gold * sparks(vP, t, 10.0, 0.3) * ss(1.0, 0.8, r) * ss(0.0, 0.6, b) * (1.0 - ss(2.2, 3.8, b));
    }
  } else if (uKind < 2.5) {                           // a place is found: a breath of light and slow rays
    float on = ss(0.1, 0.9, t) * (1.0 - ss(3.6, 5.1, t));
    float rays = pow(0.5 + 0.5 * sin(a * 9.0 + t * 0.35 + 2.0 * n(dir * 2.0 + t * 0.2)), 5.0) * 0.6 + pow(0.5 + 0.5 * sin(a * 5.0 - t * 0.27 + 1.0), 7.0) * 0.6;
    add += gold * rays * ss(1.7, 0.15, r) * 0.34 * on;
    add += gold * exp(-r * r * 3.4) * 0.40 * on;
    float b = t - 0.7;
    if (b > 0.0) add += white * ring(r, 0.25 + 1.2 * (1.0 - exp(-b * 1.5)), 0.03) * exp(-b * 1.5) * 0.9;
    add += mix(gold, white, 0.4) * sparks(vP * 1.2, t, 8.0, 0.35) * ss(1.5, 0.3, r) * on;
  } else if (uKind < 3.5) {                           // a circle breaks: it flickers, cracks into pieces, and the dark runs in
    float ang = mod(a + TAU * 0.25, TAU) / TAU, c = floor(ang * 26.0), k = h(vec2(c, uSeed + 5.0));
    float gone = ss(1.0 + k * 0.9, 1.25 + k * 0.9, t), out1 = max(0.0, t - 1.0 - k * 0.9) * (0.10 + k * 0.15);
    float flick = 0.65 + 0.35 * step(0.35, h(vec2(floor(t * 14.0), 3.0)));
    add += mix(gold, blood, ss(0.5, 1.6, t)) * (ring(r, 1.0 + out1, 0.018) * 1.3 + ring(r, 1.0 + out1, 0.07) * 0.4) * flick * (1.0 - gone * ss(0.0, 1.4, t - 1.0 - k * 0.9));
    float inw = ss(1.7, 4.2, t), edge = 1.15 - 1.15 * inw, f = fbm(dir * (2.2 + r) + uSeed - t * 0.35);
    dark = ss(edge - 0.10, edge + 0.30, r + (f - 0.5) * 0.75) * ss(1.6, 2.3, t) * (1.0 - ss(1.05, 1.45, r)) * (1.0 - ss(4.4, 5.5, t)) * 0.9;
  } else {                                            // a lord rises again
    float b = max(0.0, t - 0.5), front = 1.45 * (1.0 - exp(-b * 0.8)), f = fbm(dir * (2.0 + r * 1.2 - t * 0.55) + uSeed);
    dark = ss(front + 0.12, front - 0.40, r + (f - 0.5) * 0.7) * ss(0.2, 0.8, t) * (1.0 - ss(3.4, 5.4, t)) * 0.94 * uBlob;
    float beat = pow(max(0.0, sin(t * 3.4)), 6.0);
    add += blood * exp(-r * r * 22.0) * (0.35 + 0.9 * beat) * (uKind > 4.5 ? 0.45 : 1.0) * ss(0.3, 1.0, t) * (1.0 - ss(4.4, 5.8, t));
    add += blood * ring(r, front, 0.05) * exp(-b * 0.8) * 0.5 * uBlob;
  }
  dark = clamp(dark * fade, 0.0, 1.0); add *= fade;
  // premultiplied: darkness covers; light adds, but covers a little too, so gold stays gold over green land
  float cover = clamp(max(add.r, max(add.g, add.b)) * 0.55, 0.0, 0.8);
  gl_FragColor = vec4(vec3(0.02, 0.013, 0.022) * dark + add * 0.92, max(dark, cover));
}`;


/* ---------------------------------------------------------------- what befalls a kingdom: war, peace, its end, its return */
const FATES = FRAG.slice(0, FRAG.indexOf("void main()")) + `
// one stroke of a blade, along the angle A, struck at the moment T
float blade(vec2 p, float A, float T, float t) {
  float c = cos(A), s = sin(A); vec2 q = vec2(p.x * c + p.y * s, -p.x * s + p.y * c); float b = t - T; if (b < 0.0) return 0.0;
  float head = mix(-1.5, 1.5, ss(0.0, 0.26, b)), thin = max(0.0, 1.0 - pow(abs(q.x) / 1.45, 2.0)), w = 0.004 + 0.030 * thin * (1.0 + b * 0.8);
  return exp(-q.y * q.y / (w * w)) * thin * step(q.x, head) * (0.35 + 0.65 * exp(-abs(head - q.x) * 1.6)) * exp(-max(0.0, b - 0.22) * 1.9);
}
void main() {
  float r = length(vP), t = uT; if (r > 2.0) discard; vec2 dir = vP / max(r, 0.001);
  vec3 add = vec3(0.0), veil = vec3(0.0); float cov = 0.0, fade = ss(2.0, 1.45, r);
  if (uKind < 0.5) {                                  // war: two blades meet, and the map itself begins to burn there
    vec3 steel = vec3(0.92, 0.95, 1.0), fire = vec3(1.0, 0.34, 0.08), red = vec3(0.72, 0.06, 0.04); float hit = t - 0.95;
    float cut = blade(vP, 0.62, 0.55, t) + blade(vP, 2.52, 0.80, t); add += mix(red, steel, clamp(cut * 1.6, 0.0, 1.0)) * cut * 1.5;
    if (hit > 0.0) {
      add += vec3(1.0, 0.80, 0.62) * exp(-hit * 6.0) * exp(-r * r * 14.0) * 1.8;
      for (int i = 0; i < 26; i++) { float k = float(i), g = h(vec2(k, uSeed)), a = g * TAU, sp = 0.5 + 1.1 * h(vec2(k, 3.1)); float life = 0.6 + 0.8 * h(vec2(k, 7.7)); if (hit > life) continue;
        vec2 at = vec2(cos(a), sin(a)) * sp * (1.0 - exp(-hit * 2.2)) * 0.62 + vec2(0.0, hit * hit * 0.32), d = vP - at; add += mix(fire, steel, exp(-hit * 4.0)) * exp(-dot(d, d) * 5200.0) * (1.0 - hit / life) * 1.6; }
      float f = fbm(vP * 4.2 + uSeed), g2 = fbm(vP * 11.0 - uSeed), front = 1.02 * (1.0 - exp(-hit * 0.62)), e = r + (f - 0.5) * 0.75 + (g2 - 0.5) * 0.18, off = 1.0 - ss(4.3, 6.1, t);
      float burnt = ss(front + 0.02, front - 0.14, e), lip = ring(e, front, 0.030), glow = ring(e, front, 0.13);
      cov = burnt * 0.62 * off; veil = vec3(0.075, 0.045, 0.040);
      float cracks = pow(1.0 - abs(2.0 * fbm(vP * 7.0 + 3.0) - 1.0), 14.0), flick = 0.7 + 0.3 * n(vec2(t * 7.0, uSeed));
      add += (fire * lip * 1.25 + red * glow * 0.75) * flick * off * ss(0.0, 0.25, hit) + fire * cracks * burnt * 0.55 * flick * off * exp(-max(0.0, front - e) * 1.4);
      add += mix(fire, red, 0.35) * (sparks(vP, t * 2.2, 10.0, 0.34) + sparks(vP * 1.6 + 5.0, t * 2.6, 9.0, 0.28)) * ss(1.35, 0.3, r) * ss(0.1, 0.8, hit) * off * 1.25;
      float smoke = ss(0.48, 0.78, fbm(vP * 2.1 + vec2(uSeed, t * 0.42))) * ss(1.5, 0.5, r) * ss(0.4, 1.8, hit) * off * 0.42; veil = mix(veil, vec3(0.13, 0.11, 0.11), smoke / max(0.001, cov + smoke)); cov = max(cov, smoke);
    }
  } else if (uKind < 1.5) {                           // peace: still water, morning haze, white petals coming down
    vec3 dawn = vec3(0.74, 0.88, 0.84), white = vec3(0.98, 1.0, 0.97); float on = ss(0.1, 1.6, t) * (1.0 - ss(4.8, 6.6, t));
    cov = ss(1.5, 0.0, r) * 0.30 * on * (0.75 + 0.25 * fbm(vP * 1.6 + vec2(t * 0.10, uSeed))); veil = dawn;
    for (int i = 0; i < 4; i++) { float b = t - 0.5 - float(i) * 1.05; if (b < 0.0) continue; float at = 1.45 * (1.0 - exp(-b * 0.42)); add += white * (ring(r, at, 0.012 + b * 0.006) * 0.55 + ring(r, at - 0.03, 0.07) * 0.14) * exp(-b * 0.62) * ss(0.0, 0.35, b); }
    for (int j = 0; j < 2; j++) { float z = 3.6 + float(j) * 1.7; vec2 p = vP * z; p.y -= t * (0.95 + float(j) * 0.35); p.x += sin(p.y * 0.9 + t * 0.8 + float(j)) * 0.38; vec2 c = floor(p); float k = h(c + uSeed + float(j) * 17.0); if (k > 0.34) continue;
      vec2 o = fract(p) - (vec2(h(c + 3.7), h(c + 9.2)) * 0.5 + 0.25); float a = k * 40.0 + t * (k * 6.0 - 1.0); o = vec2(o.x * cos(a) + o.y * sin(a), -o.x * sin(a) + o.y * cos(a)); o.y *= 1.6 + 1.5 * abs(sin(t * 1.3 + k * 30.0));
      float leaf = ss(0.135, 0.095, length(o)) * ss(1.45, 0.9, r) * on; veil = mix(veil, white, leaf); cov = max(cov, leaf * 0.94); }
  } else if (uKind < 2.5) {                           // the end: the colour goes out of the land, it cracks, and ash comes down
    float off = 1.0 - ss(5.0, 6.8, t), f = fbm(vP * 2.6 + uSeed), gone = ss(0.2, 3.0, t), e = r + (f - 0.5) * 0.6, inw = 1.45 * (1.0 - gone) - 0.12;
    float dead = ss(inw - 0.05, inw + 0.30, e) * ss(1.42, 1.0, e) * off; cov = dead * 0.70; veil = mix(vec3(0.34, 0.335, 0.33), vec3(0.20, 0.195, 0.20), fbm(vP * 6.0 - uSeed));
    float vein = 1.0 - abs(2.0 * fbm(vP * 3.1 + uSeed * 2.0) - 1.0), crack = pow(vein, 26.0) * ss(1.25 * ss(1.4, 3.2, t), 1.25 * ss(1.4, 3.2, t) - 0.25, r) * ss(1.4, 1.8, t) * off; veil = mix(veil, vec3(0.03), clamp(crack * 1.6, 0.0, 1.0)); cov = max(cov, clamp(crack * 1.4, 0.0, 0.92));
    add += vec3(0.75, 0.22, 0.07) * exp(-r * r * 60.0) * ss(0.2, 0.8, t) * (1.0 - ss(2.2, 3.6, t)) * (0.6 + 0.4 * n(vec2(t * 6.0, 1.0)));      // the last ember, and it goes out
    for (int j = 0; j < 2; j++) { float z = 9.0 + float(j) * 5.0; vec2 p = vP * z; p.y -= t * (0.75 + float(j) * 0.4); p.x += sin(p.y * 0.6 + t * 0.5) * 0.5; vec2 c = floor(p); float k = h(c + uSeed + float(j) * 11.0); if (k > 0.42) continue; vec2 o = fract(p) - (vec2(h(c + 3.7), h(c + 9.2)) * 0.6 + 0.2); float a = ss(0.10 + 0.05 * k, 0.03, length(o)) * ss(1.5, 0.9, r) * ss(0.8, 2.2, t) * off; veil = mix(veil, vec3(0.70, 0.69, 0.67), a); cov = max(cov, a * 0.85); }
  } else {                                            // it rises again: the grey is pushed back, green and morning light behind it
    vec3 gold = vec3(1.0, 0.82, 0.48), green = vec3(0.30, 0.46, 0.24); float f = fbm(vP * 3.2 + uSeed), front = 1.6 * ss(0.7, 4.0, t), e = r + (f - 0.5) * 0.5, off = 1.0 - ss(4.6, 6.4, t);
    cov = ss(front - 0.05, front + 0.22, e) * ss(1.42, 1.0, e) * ss(0.0, 0.7, t) * 0.66 * off; veil = vec3(0.32, 0.315, 0.31);
    add += (gold * ring(e, front, 0.05) * 0.42 + green * ring(e, front - 0.14, 0.20) * 0.42) * ss(0.7, 1.2, t) * off + gold * exp(-r * r * 3.0) * 0.30 * ss(0.8, 2.4, t) * off;
    add += mix(gold, green, 0.4) * sparks(vP, t, 9.0, 0.38) * ss(front, front - 0.4, r) * off * 1.1;
  }
  add *= fade; cov = clamp(cov * fade, 0.0, 1.0); float light = clamp(max(add.r, max(add.g, add.b)) * 0.55, 0.0, 0.8);
  gl_FragColor = vec4(veil * cov + add * 0.92, max(cov, light));
}`;

/**
 * The stain itself, in the very shape the GM painted: it wells up at its heart and runs outwards in
 * tongues, a red-hot rim ahead of it, until it lies exactly where the map will show it from now on.
 */
const GROW_VERT = `
precision mediump float;
attribute vec2 aVertexPosition; attribute vec2 aUv;
uniform mat3 translationMatrix, projectionMatrix;
varying vec2 vUv;
void main() { vUv = aUv; gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0); }`;
const GROW_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uLand;       // the finished stain (red = density)
uniform vec2 uHeart; uniform float uFar, uAspect, uT, uFade;
float h(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float n(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h(i), h(i + vec2(1, 0)), u.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), u.x), u.y); }
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * n(p); p = p * 2.03 + 3.7; a *= 0.5; } return s; }
void main() {
  if (vUv.x < 0.0 || vUv.y < 0.0 || vUv.x > 1.0 || vUv.y > 1.0) discard;
  float d = texture2D(uLand, vUv).r;
  if (d < 0.10) discard;
  vec2 p = vUv * vec2(uAspect, 1.0), to = (vUv - uHeart) * vec2(1.0, 1.0 / uAspect);
  float grain = fbm(p * 26.0), veins = 1.0 - abs(2.0 * fbm(p * 14.0 + 5.0) - 1.0);
  float r = length(to) / uFar + (grain - 0.5) * 0.34 - pow(veins, 4.0) * 0.20;    // it runs ahead along veins
  float x = clamp((uT - 0.30) / 3.6, 0.0, 1.0), front = -0.25 + 1.65 * (1.0 - pow(1.0 - x, 1.35));
  float body = smoothstep(0.27, 0.42, d + (grain - 0.5) * 0.35), in0 = smoothstep(front + 0.015, front - 0.05, r) * body;
  float rim = exp(-pow((r - front) / 0.045, 2.0)) * body * (1.0 - smoothstep(0.86, 1.0, x));
  float churn = fbm(p * 9.0 + vec2(uT * 0.25, -uT * 0.18));
  vec3 ink = vec3(0.045, 0.040, 0.048) + churn * 0.05;
  float a = in0 * 0.93 * uFade;
  vec3 hot = vec3(0.95, 0.20, 0.07) * rim * 0.95 + vec3(1.0, 0.55, 0.25) * pow(rim, 5.0) * 0.5;
  vec3 crack = vec3(0.75, 0.12, 0.05) * pow(veins, 9.0) * exp(-max(0.0, front - r) * 5.0) * in0 * (1.0 - smoothstep(0.8, 1.0, x)) * 0.9;
  gl_FragColor = vec4(ink * a + (hot + crack) * uFade, max(a, rim * 0.5 * uFade));
}`;
async function growMesh({ scene, id, stage: stageId, u, v, far, area }) {
  // one area, or — when a stage of the plague arrives — the whole stain as it will be
  const a = stageId ? await (await import("./chronicle.js")).stageResult(scene, stageId) : atlasOf(scene), l = stageId ? null : a?.lords.find(q => q.id === id);
  if (!a || (!stageId && !l?.domain)) return null;
  const land = await landMask(scene).catch(() => null);
  const cnv = await grownMask(stageId ? a.corruption : null, 0, land, wardsOf(a, scene), stageId ? lordLayers(a) : [{ id, domain: l.domain, u: l.u, v: l.v, creep: 1, cleanse: 0 }]);
  if (!cnv || !canvas?.ready) return null;
  // a copy of our own: the mask cache may let go of its canvas while this is still on screen
  const own = document.createElement("canvas"); own.width = cnv.width; own.height = cnv.height; own.getContext("2d").drawImage(cnv, 0, 0);
  const r = mapRect(), A = area ?? { u0: 0, v0: 0, u1: 1, v1: 1 };
  const geom = new PIXI.Geometry()
    .addAttribute("aVertexPosition", [r.x, r.y, r.x + r.width, r.y, r.x + r.width, r.y + r.height, r.x, r.y + r.height], 2)
    .addAttribute("aUv", [A.u0, A.v0, A.u1, A.v0, A.u1, A.v1, A.u0, A.v1], 2).addIndex([0, 1, 2, 0, 2, 3]);
  const tex = PIXI.Texture.from(own), mesh = new PIXI.Mesh(geom, PIXI.Shader.from(GROW_VERT, GROW_FRAG, { uLand: tex, uHeart: new Float32Array([u, v]), uFar: Math.max(0.02, far ?? 0.2), uAspect: own.width / own.height, uT: 0, uFade: 1 }));
  mesh.eventMode = "none"; mesh.name = `${MODULE_ID}-growth`;
  mesh.once("destroyed", () => tex.destroy(true));
  return mesh;
}

let playing = null;
/** Something else takes the stage (the recap): Escape and a new moment end it like any other. Returns how to leave it. */
export function takeStage(skip) { playing?.skip(true); const me = playing = { skip }; return () => { if (playing === me) playing = null; }; }
export const momentPlaying = () => !!playing;
/** Until what is being shown is over (or half a minute, whatever happens). */
export async function momentOver() { await new Promise(r => setTimeout(r, 400)); for (let i = 0; i < 150 && playing; i++) await new Promise(r => setTimeout(r, 200)); }

function play(m) {
  try { stage(m); }
  catch (err) { console.error(`${MODULE_ID} | moment`, err); playing?.skip(true); document.body.classList.remove("ts-moment-on"); }   // never leave the screen dark
}
function stage(m) {
  playing?.skip(true);
  const kind = KINDS[m.kind], quiet = !setting("moments", true);
  const at = fromUV(m.u, m.v), R = m.exact ?? m.R;
  const back = { x: canvas.stage.pivot.x, y: canvas.stage.pivot.y, scale: canvas.stage.scale.x };
  const timers = []; let done = false, mesh = null, tick = null, growth = null;
  if (m.spread) growMesh(m.spread).then(g => {
    if (!g) return; if (done) return g.destroy();
    growth = g;
    // on the land, under the seals and names
    const under = canvas.interface.children.findIndex(c => c.name === `${MODULE_ID}-places`);
    canvas.interface.addChildAt(g, Math.max(0, under));
  }).catch(err => console.warn(`${MODULE_ID} | moment`, err));
  const after = (ms, fn) => timers.push(setTimeout(fn, ms));
  const me = playing = { skip: (replaced = false) => end(replaced) };

  const fly = quiet ? 0 : 1500;
  const lead = quiet ? 0 : 1150;                     // the effect starts just before the camera settles
  if (!quiet) {
    const fit = Math.min(window.innerWidth, window.innerHeight) / (R * kind.fit);
    const cfg = CONFIG?.Canvas ?? {};
    const scale = Math.max(cfg.minZoom ?? 0.1, Math.min(cfg.maxZoom ?? 3, 2.2, fit));
    if (!m.still) canvas.animatePan({ x: at.x, y: at.y + (kind.fate ? window.innerHeight * 0.13 / scale : 0), scale, duration: fly });
    curtain(m, kind, lead);
  }
  after(lead, () => {
    if (done || !canvas?.ready || m.still) return;
    const own = m.kind === "ward" || m.kind === "wardfall", col = own ? colorOf(m) : 0xffcc6b;
    const hue = new Float32Array([(col >> 16 & 255) / 255, (col >> 8 & 255) / 255, (col & 255) / 255]);
    const s = R * 2, geom = new PIXI.Geometry()
      .addAttribute("aVertexPosition", [-s, -s, s, -s, s, s, -s, s], 2)
      .addAttribute("aUv", [-2, -2, 2, -2, 2, 2, -2, 2], 2).addIndex([0, 1, 2, 0, 2, 3]);
    mesh = new PIXI.Mesh(geom, PIXI.Shader.from(VERT, kind.fate ? FATES : FRAG, { uT: 0, uKind: kind.id, uGold: hue, uBlob: m.spread ? 0 : 1, uSeed: (m.id?.charCodeAt(0) ?? 7) % 17 }));
    mesh.position.set(at.x, at.y); mesh.eventMode = "none"; mesh.name = `${MODULE_ID}-moment`; mesh.zIndex = 2000;
    canvas.interface.addChild(mesh);
    // the runes of this very circle catch fire one after the other as the line passes them
    const runes = [];
    if (m.kind === "ward") {
      const script = scriptOf(m), lay = layRunes(inscriptionOf(m), R, mapRect().width / 100);
      for (const q of lay.runes) {
        const c = new PIXI.Container(), halo = new PIXI.Graphics(), g = new PIXI.Graphics();
        halo.beginFill(col, 0.10).drawCircle(0, 0, lay.h * 0.95).endFill().beginFill(col, 0.16).drawCircle(0, 0, lay.h * 0.6).endFill(); halo.blendMode = PIXI.BLEND_MODES.ADD;
        drawGlyph(g, script, q.i, lay.h, 0xfffaf0); c.addChild(halo, g);
        c.position.set(Math.cos(q.a) * lay.r, Math.sin(q.a) * lay.r); c.rotation = q.a + Math.PI / 2; c.alpha = 0; mesh.addChild(c);
        runes.push({ c, halo, when: 0.12 + ((q.a + Math.PI / 2 + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2) * 2.15 });
      }
    }
    tick = (dt) => { if (mesh && !mesh.destroyed) {
      const t = mesh.shader.uniforms.uT += Math.min(dt, 6) / 60;
      if (growth && !growth.destroyed) { growth.shader.uniforms.uT = t; growth.shader.uniforms.uFade = 1 - Math.min(1, Math.max(0, (t - 4.6) / 1.3)); }
      for (const q of runes) { const k = t - q.when; q.c.alpha = k < 0 ? 0 : Math.min(1, k * 5) * (1 - Math.min(1, Math.max(0, (t - 4.6) / 1.4))); q.c.scale.set(1 + 0.7 * Math.exp(-Math.max(0, k) * 5)); q.halo.alpha = 0.5 + 1.5 * Math.exp(-Math.max(0, k) * 2.2); }
    } };
    canvas.app.ticker.add(tick);
    if (!quiet) chord(m.kind, own ? SCRIPTS[scriptOf(m)].pitch : 1);
  });
  after(lead + kind.secs * 1000, () => end());

  function end(replaced = false) {
    if (done) return; done = true;
    timers.forEach(clearTimeout);
    if (tick) canvas?.app?.ticker?.remove(tick);
    if (mesh && !mesh.destroyed) mesh.destroy({ children: true });
    if (growth && !growth.destroyed) growth.destroy();
    document.getElementById("tarlan-sandbox-moment")?.classList.add("out");
    document.body.classList.remove("ts-moment-on");
    setTimeout(() => { if (playing === null || playing === me) document.getElementById("tarlan-sandbox-moment")?.remove(); }, 900);
    if (playing === me) playing = null;
    if (!quiet && !replaced && !m.still && canvas?.ready) canvas.animatePan({ ...back, duration: 1400 });
  }
}
/** The map scene is going away: stop at once, without moving the camera. */
export function teardownMoment() {
  if (playing) seen = null;
  playing?.skip(true); document.getElementById("tarlan-sandbox-moment")?.remove(); }

/** A long name is set smaller from the start, so it never has to break anew while it is on screen. */
export const fitName = (el, text) => { el.style.setProperty("--fit", Math.max(.5, Math.min(1, 24 / Math.max(1, String(text ?? "").length))).toFixed(3)); return el; };
/** Dark bands, the name in large letters. */
function curtain(m, kind, lead) {
  document.getElementById("tarlan-sandbox-moment")?.remove();
  const el = document.createElement("div");
  el.id = "tarlan-sandbox-moment"; el.className = `${kind.tone}${kind.fate ? " fate" : ""}`; el.setAttribute("role", "status");
  const title = document.createElement("div"); title.className = "tsm-title";
  const add = (cls, text) => { if (!text) return; const d = document.createElement("div"); d.className = cls; d.textContent = text; if (cls === "tsm-name") fitName(d, text); title.append(d); };
  if (m.img) { const f = document.createElement("div"), i = document.createElement("img"); f.className = `tsm-face ${m.kind === "fall" ? "dead" : ""}`; i.alt = ""; i.onerror = () => f.remove(); i.src = m.img; f.append(i); title.append(f); }
  if (m.arms?.by?.length) {
    const row = document.createElement("div"), flags = (list) => { const s = document.createElement("span"); for (const q of list ?? []) { const i = document.createElement("img"); i.alt = ""; i.src = bannerURL(q); s.append(i); } return s; }, icon = { war: "fa-khanda", peace: "fa-dove" }[m.kind];
    row.className = "tsm-arms"; row.setAttribute("aria-hidden", "true"); row.append(flags(m.arms.by)); if (icon) row.append(Object.assign(document.createElement("i"), { className: `fa-solid ${icon}` })); if (m.arms.against?.length) row.append(flags(m.arms.against)); title.append(row);
  }
  add("tsm-over", m.over); add("tsm-name", m.name); title.append(Object.assign(document.createElement("i"), { className: "tsm-rule" })); add("tsm-sub", m.sub);
  el.append(title);
  document.body.append(el);
  document.body.classList.add("ts-moment-on");
  void el.offsetWidth; el.classList.add("on");
  setTimeout(() => el.classList.add("named"), lead + (m.kind === "ward" ? 1500 : m.kind === "place" ? 500 : 1700));
}

/* ---------------------------------------------------------------- sound, made on the spot */
let ac = null;
function chord(kind, pitch = 1) {
  const vol = SOUND || kind === "fall" ? setting("momentSound", 50) / 100 : 0; if (!(vol > 0)) return;
  try {
    ac ??= new (window.AudioContext ?? window.webkitAudioContext)();
    if (ac.state === "suspended") ac.resume();
    score(ac, ac.destination, kind, vol, pitch);
  } catch (err) { console.warn(`${MODULE_ID} | moment sound`, err); }
}
/** Writes the sound of a moment into any audio context (also an offline one, for testing). */
export function score(ctx, out, kind, vol, pitch = 1) {
  const t0 = ctx.currentTime + 0.03, master = ctx.createGain(); master.gain.value = vol * 0.5;
  const comp = ctx.createDynamicsCompressor(); master.connect(comp); comp.connect(out);
  const tone = (f, at, dur, gain, { type = "sine", to = null, attack = 0.02 } = {}) => {
    f *= pitch; if (to) to *= pitch;
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = type;
    o.frequency.setValueAtTime(f, t0 + at); if (to) o.frequency.exponentialRampToValueAtTime(to, t0 + at + dur);
    g.gain.setValueAtTime(0.0001, t0 + at); g.gain.exponentialRampToValueAtTime(gain, t0 + at + attack); g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + dur);
    o.connect(g); g.connect(master); o.start(t0 + at); o.stop(t0 + at + dur + 0.05);
  };
  const wind = (at, dur, gain, f0, f1, peak = 0.7) => {
    const len = Math.ceil(ctx.sampleRate * dur), buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(); s.buffer = buf; f.type = "bandpass"; f.Q.value = 0.9;
    f.frequency.setValueAtTime(f0, t0 + at); f.frequency.exponentialRampToValueAtTime(f1, t0 + at + dur);
    g.gain.setValueAtTime(0.0001, t0 + at); g.gain.exponentialRampToValueAtTime(gain, t0 + at + dur * peak); g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + dur);
    s.connect(f); f.connect(g); g.connect(master); s.start(t0 + at);
  };
  const boom = (at, g = 0.9) => { tone(95, at, 1.8, g, { to: 32, attack: 0.008 }); wind(at, 0.7, g * 0.4, 700, 90, 0.04); };
  const bells = (at, notes, g = 0.12, gap = 0.11) => notes.forEach((f, i) => { tone(f, at + i * gap, 3.4, g); tone(f * 2.76, at + i * gap, 1.2, g * 0.22); });
  const pad = (at, notes, dur, g = 0.09) => notes.forEach(f => { tone(f, at, dur, g, { type: "triangle", attack: dur * 0.35 }); tone(f * 1.004, at, dur, g * 0.7, { attack: dur * 0.4 }); });
  if (kind === "fall") { wind(0, 1.65, 0.5, 120, 1400, 0.94); boom(1.6); pad(1.7, [146.8, 220, 293.7, 370], 4.8); bells(1.9, [587.3, 740, 880, 1174.7]); }
  else if (kind === "ward") { pad(0, [196, 293.7], 5.4); bells(0.1, [392, 440, 493.9, 587.3, 659.3, 784], 0.08, 0.36); boom(2.3, 0.45); bells(2.35, [784, 987.8, 1174.7], 0.12, 0.05); }
  else if (kind === "place") { pad(0, [174.6, 261.6, 349.2], 4.6, 0.08); bells(0.7, [523.3, 698.5, 1046.5], 0.11, 0.16); }
  else if (kind === "wardfall") { bells(0, [784, 740], 0.08, 0.5); for (let i = 0; i < 7; i++) tone(1300 + i * 217, 1 + i * 0.12, 0.5, 0.05, { type: "triangle", to: 700 + i * 90 }); boom(1.8, 0.7); pad(1.9, [73.4, 77.8, 110], 3.4, 0.14); }
  else if (kind === "rise" || kind === "emerge") { wind(0, 3.4, 0.42, 60, 520, 0.8); boom(0.3, 0.7); boom(1.7, 0.55); boom(3.4, 0.95); pad(0.3, kind === "rise" ? [65.4, 69.3, 98, 138.6] : [65.4, 69.3, 98], 5.6, 0.15); }
  else { boom(0.4, 0.8); boom(2.3, 0.6); boom(4.1, 0.45); pad(0.4, [65.4, 69.3, 98], 5.2, 0.15); wind(0.4, 4, 0.25, 90, 420, 0.5); }
}
