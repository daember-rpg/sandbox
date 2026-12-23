/**
 * The map has a sound. What lies under the pointer is heard: surf on the coast, a brook along a river,
 * leaves and birds in a forest (crickets at night), wind on the heights, and something that is not
 * quite a voice inside the corruption. All of it is made here, on each player's own screen; no files.
 */
import { MODULE_ID, SOUND } from "./constants.js";
import { isMapScene } from "./calibration.js";
import { groundAt, seasonState } from "./seasons.js";
import { blightAtCanvas, mapRect } from "./atlas.js";
import { nightNow } from "./night.js";

const volume = () => { if (!SOUND) return 0; try { return Math.max(0, Math.min(100, game.settings.get(MODULE_ID, "mapSound"))) / 100; } catch { return 0; } };
const muted = () => { try { return game.settings.get("core", "globalAmbientVolume") === 0; } catch { return false; } };
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x)), step = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/** Builds the instrument in any audio context. `set(mix)` moves it; `sing(mix, night)` lets a bird, a cricket or a whisper out. */
export function instrument(ctx, out) {
  const rate = ctx.sampleRate, master = ctx.createGain(); master.gain.value = 0; master.connect(out);
  const noise = (brown) => { const n = Math.floor(rate * 7), b = ctx.createBuffer(1, n, rate), d = b.getChannelData(0); let l = 0; for (let i = 0; i < n; i++) { const w = Math.random() * 2 - 1; if (brown) { l = (l + .02 * w) / 1.02; d[i] = l * 3.5; } else d[i] = w; } if (brown) { const k = Math.floor(rate * .3); for (let i = 0; i < k; i++) d[i] = d[i] * (i / k) + d[n - k + i] * (1 - i / k); const c = ctx.createBuffer(1, n - k, rate); c.getChannelData(0).set(d.subarray(0, n - k)); return c; } return b; };
  const WHITE = noise(false), BROWN = noise(true), layers = {};
  const src = (buf, speed = 1) => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.playbackRate.value = speed; s.start(0, Math.random() * 3); return s; };
  const filt = (type, f, q = .7) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; return n; };
  const gain = (v) => { const g = ctx.createGain(); g.gain.value = v; return g; };
  const lfo = (param, hz, depth) => { const o = ctx.createOscillator(), g = gain(depth); o.frequency.value = hz; o.connect(g); g.connect(param); o.start(0); };
  const layer = (name) => { const g = gain(0); g.connect(master); layers[name] = g; return g; };
  const chain = (...n) => n.reduce((a, b) => (a.connect(b), b));
  { // surf: a deep body, and foam that comes and goes at two unequal paces
    const g = layer("sea"), body = gain(.5), foam = gain(.13), foam2 = gain(.09); chain(src(BROWN), filt("lowpass", 420), body, g); lfo(body.gain, .09, .2);
    chain(src(WHITE), filt("bandpass", 900, .5), foam, g); lfo(foam.gain, .113, .11); chain(src(WHITE, .8), filt("highpass", 2400), filt("lowpass", 7000), foam2, gain(.55), g); lfo(foam2.gain, .071, .08); }
  { const g = layer("brook"), a = gain(.2), b = gain(.14); chain(src(WHITE, .7), filt("bandpass", 760, 2.4), a, g); lfo(a.gain, 2.3, .07); lfo(a.gain, 3.7, .05); chain(src(WHITE), filt("bandpass", 1900, 3), b, g); lfo(b.gain, 5.1, .06); lfo(b.gain, 1.3, .05); chain(src(BROWN), filt("lowpass", 300), gain(.2), g); }
  { const g = layer("wind"), f = filt("bandpass", 420, 1.6), v = gain(.75); chain(src(BROWN, 1.3), f, v, g); lfo(f.frequency, .061, 190); lfo(f.frequency, .173, 80); lfo(v.gain, .087, .35); const w = filt("bandpass", 1150, 9), u = gain(.05); chain(src(WHITE), w, u, g); lfo(w.frequency, .049, 260); lfo(u.gain, .11, .045); }
  { const g = layer("leaves"), v = gain(.16); chain(src(WHITE, .6), filt("bandpass", 3100, .5), v, g); lfo(v.gain, .19, .09); lfo(v.gain, .47, .04); }
  { const g = layer("dark"), v = gain(.6); chain(src(BROWN, .5), filt("lowpass", 130), v, g); lfo(v.gain, .13, .25); for (const [f, a] of [[43.6, .17], [46.2, .13], [65.4, .05]]) { const o = ctx.createOscillator(); o.type = "sine"; o.frequency.value = f; o.start(0); chain(o, gain(a), g); } }
  const T = () => ctx.currentTime, pan = () => { const p = ctx.createStereoPanner?.(); if (p) p.pan.value = Math.random() * 1.6 - .8; return p ?? gain(1); };
  const bird = (to) => { // a phrase of two to five notes, each a quick slide
    const p = pan(), v = gain(1); chain(p, v, to); let t = T() + .05; const base = 2200 + Math.random() * 1900, n = 2 + Math.floor(Math.random() * 4);
    for (let i = 0; i < n; i++) { const o = ctx.createOscillator(), g = gain(0), f = base * (.86 + Math.random() * .34), d = .06 + Math.random() * .1; o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * (.78 + Math.random() * .55), t + d); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.05, t + .012); g.gain.exponentialRampToValueAtTime(.0004, t + d); chain(o, g, p); o.start(t); o.stop(t + d + .02); t += d + .03 + Math.random() * .12; } };
  const cricket = (to) => { const p = pan(), f = 4100 + Math.random() * 700; p.connect(to); let t = T() + .05; for (let i = 0; i < 9; i++) { const o = ctx.createOscillator(), g = gain(0); o.frequency.value = f; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.02, t + .008); g.gain.linearRampToValueAtTime(0, t + .034); chain(o, g, p); o.start(t); o.stop(t + .05); t += i % 3 === 2 ? .16 : .052; } };
  const whisper = (to) => { // breath shaped like syllables, never a word
    const p = pan(), a = filt("bandpass", 1500, 5), b = filt("bandpass", 2700, 7), g = gain(0), s = ctx.createBufferSource(); s.buffer = WHITE; s.playbackRate.value = .55; let t = T() + .05; const t0 = t, n = 3 + Math.floor(Math.random() * 5); g.gain.setValueAtTime(0, t);
    for (let i = 0; i < n; i++) { const d = .11 + Math.random() * .2; a.frequency.setTargetAtTime(700 + Math.random() * 1700, t, .05); b.frequency.setTargetAtTime(1900 + Math.random() * 1700, t, .05); g.gain.linearRampToValueAtTime(.10 + Math.random() * .09, t + d * .35); g.gain.linearRampToValueAtTime(.012, t + d); t += d; } g.gain.linearRampToValueAtTime(0, t + .25);
    s.connect(a); s.connect(b); a.connect(g); b.connect(g); chain(g, p, to); s.start(t0, Math.random() * 3); s.stop(t + .4); };
  return {
    set(mix, vol, tau = .7) { const t = T(); master.gain.setTargetAtTime(vol * 1.15, t, .4); for (const [k, g] of Object.entries(layers)) g.gain.setTargetAtTime(clamp(mix[k] ?? 0), t, tau); },
    sing(mix, night, winter) { if (mix.leaves > .25 && !winter && Math.random() < (night ? .5 : .17) * mix.leaves) (night ? cricket : bird)(layers.leaves); if (mix.dark > .3 && Math.random() < .10) whisper(layers.dark); }
  };
}

/** What is heard at a point of the map, from what lies around it. */
export function hear(pt, scale) {
  const r = mapRect(), R = 70 / scale, near = groundAt((pt.x - r.x) / r.width, (pt.y - r.y) / r.height, R / r.width), wide = near ? groundAt((pt.x - r.x) / r.width, (pt.y - r.y) / r.height, .035) : null;
  if (!near || pt.x < r.x || pt.y < r.y || pt.x > r.x + r.width || pt.y > r.y + r.height) return null;
  const dark = blightAtCanvas(pt), land = 1 - near.water, river = near.water > .012 && wide.water < .14 ? step(.01, .07, near.water) : 0, sea = river ? 0 : step(.08, .6, near.water), forest = step(.08, .42, near.forest) * (1 - dark), rock = step(.12, .5, near.rock) * land;
  return { sea: sea * .9, brook: river * .75 * (1 - dark * .6), wind: clamp(.10 + rock * .75 + sea * .12 + dark * .15 - forest * .05), leaves: forest * .95, dark: step(.12, .6, dark) };
}
let ctx = null, inst = null, timer = null, last = null, asleep = false;
export const soundNow = () => ({ running: ctx?.state === "running", mix: last });
function tick() {
  if (!inst || !ctx) return;
  const quiet = document.hidden || !canvas?.ready || !isMapScene() || !(volume() > 0) || muted();
  if (quiet) { inst.set({}, 0); if (!asleep) { asleep = true; setTimeout(() => { if (asleep && ctx.state === "running") ctx.suspend(); }, 2500); } return; }
  if (asleep || ctx.state === "suspended") { asleep = false; ctx.resume(); }
  const p = pointer && pointer.over ? canvas.canvasCoordinatesFromClient({ x: pointer.x, y: pointer.y }) : canvas.stage.pivot, mix = hear(p, canvas.stage.scale.x);
  if (mix || !last) last = mix ?? { wind: .1 };
  inst.set(last, volume() * (document.body.classList.contains("ts-moment-on") ? .3 : 1)); inst.sing(last, nightNow() > .5, seasonState()?.season === "winter");
}
let pointer = null;
export function registerSoundscape() {
  game.settings.register(MODULE_ID, "mapSound", {
    name: "Sound of the map", hint: "Surf, brooks, forests, wind on the heights and whispers in the corruption, from whatever is under your pointer (0 = silent). Also silent while Foundry's Ambient volume is at zero.",
    scope: "client", config: SOUND, type: Number, default: 45, range: { min: 0, max: 100, step: 5 }
  });
  if (!SOUND) return;
  // browsers only let sound start after a click or a key
  const wake = () => { if (ctx || !(volume() > 0) || !canvas?.ready || !isMapScene()) return; try { ctx = new (window.AudioContext ?? window.webkitAudioContext)(); inst = instrument(ctx, ctx.destination); timer = setInterval(tick, 220); } catch (err) { console.warn(`${MODULE_ID} | map sound`, err); } };
  for (const t of ["pointerdown", "keydown"]) window.addEventListener(t, wake, { capture: true, passive: true });
  window.addEventListener("pointermove", (e) => { pointer = { x: e.clientX, y: e.clientY, over: e.target === (canvas?.app?.view ?? canvas?.app?.canvas) }; }, { capture: true, passive: true });
}
