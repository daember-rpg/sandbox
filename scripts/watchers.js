/**
 * The darkness notices whoever looks at it — on that person's screen only.
 * Near its edge, ink smoke leans out and drifts towards the pointer; inside it, eyes open, follow the
 * pointer, blink, and shut if it comes too close. Circles of protection burn the smoke away.
 */
import { MODULE_ID } from "./constants.js";
import { mapRect, blightAtCanvas } from "./atlas.js";

const REACH = 7.5, MAX_PUFFS = 80, MAX_EYES = 6;      // reach in map units (hundredths of its width)
let puffTex = null, eyeTex = null, irisTex = null;
function canvasTex(size, paint) { const c = document.createElement("canvas"); c.width = size[0]; c.height = size[1]; paint(c.getContext("2d"), ...size); return PIXI.Texture.from(c); }
function textures() {
  if (puffTex?.[0] && !puffTex[0].baseTexture?.destroyed) return;
  puffTex = [1, 2, 3].map(seed => canvasTex([128, 128], (x) => {
    let k = seed * 71; const rnd = () => (k = (k * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 26; i++) { const a = rnd() * 6.283, d = Math.pow(rnd(), 0.8) * 34, r = 10 + rnd() * 22, px = 64 + Math.cos(a) * d, py = 64 + Math.sin(a) * d * 0.7, g = x.createRadialGradient(px, py, 0, px, py, r); g.addColorStop(0, "rgba(255,255,255,.20)"); g.addColorStop(1, "rgba(255,255,255,0)"); x.fillStyle = g; x.fillRect(0, 0, 128, 128); }
  }));
  const almond = (x, w, h, k) => { x.beginPath(); x.moveTo(w * (0.5 - 0.36 * k), h * 0.52); x.quadraticCurveTo(w * 0.46, h * (0.5 - 0.36 * k), w * (0.5 + 0.36 * k), h * 0.44); x.quadraticCurveTo(w * 0.56, h * (0.5 + 0.30 * k), w * (0.5 - 0.36 * k), h * 0.52); x.closePath(); };
  eyeTex = canvasTex([128, 96], (x, w, h) => {
    const g = x.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2); g.addColorStop(0, "rgba(255,110,40,.50)"); g.addColorStop(0.5, "rgba(220,40,20,.16)"); g.addColorStop(1, "rgba(200,20,10,0)"); x.fillStyle = g; x.fillRect(0, 0, w, h);
    const e = x.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w * 0.36); e.addColorStop(0, "#ffe9a0"); e.addColorStop(0.45, "#ff9a35"); e.addColorStop(1, "#b3220f"); almond(x, w, h, 1); x.fillStyle = e; x.shadowColor = "#ff5a20"; x.shadowBlur = 8; x.fill();
  });
  irisTex = canvasTex([32, 64], (x, w, h) => { x.fillStyle = "#120404"; x.beginPath(); x.ellipse(w / 2, h / 2, w * 0.22, h * 0.42, 0, 0, 6.3); x.fill(); });
}

let smoke = null, stare = null, roots = [], eyes = [], sense = 0, t = 0, circles = [];
export function setupWatchers(wards) {
  teardownWatchers(); textures();
  smoke = new PIXI.Container(); smoke.eventMode = "none"; smoke.name = `${MODULE_ID}-wisps`;
  stare = new PIXI.Container(); stare.eventMode = "none"; stare.name = `${MODULE_ID}-eyes`;
  const under = () => { const i = canvas.interface.children.findIndex(c => c.name === `${MODULE_ID}-places`); return i < 0 ? canvas.interface.children.length : i; };
  canvas.interface.addChildAt(smoke, under()); canvas.interface.addChildAt(stare, under());
  circles = wards;
}
export function teardownWatchers() {
  for (const c of [smoke, stare]) if (c && !c.destroyed) c.destroy({ children: true });
  smoke = stare = null; roots = []; eyes = [];
}
const dark = (x, y) => blightAtCanvas({ x, y });
const warded = (x, y, k = 1.0) => circles.find(c => Math.hypot(x - c.x, y - c.y) < c.r * k);

function feel(ex, ey, lure, U) {
  // where the edge of the stain faces the pointer: smoke rises there
  roots = [];
  if (lure > 0.2 && dark(ex, ey) < 0.36) for (let i = 0; i < 26; i++) {
    const a = (i + Math.random()) / 26 * Math.PI * 2, cx = Math.cos(a), cy = Math.sin(a);
    for (let d = U * 0.7; d < U * REACH; d += U * 0.28) if (dark(ex + cx * d, ey + cy * d) > 0.36) { roots.push({ x: ex + cx * (d + U * 0.35), y: ey + cy * (d + U * 0.35), d }); break; }
  }
  roots.sort((p, q) => p.d - q.d); roots.length = Math.min(roots.length, 9);
  // eyes open in the deep dark round about
  if (lure > 0.5 && eyes.filter(e => !e.shut).length < MAX_EYES) for (let k = 0; k < 7; k++) {
    const a = Math.random() * Math.PI * 2, d = U * (2.0 + Math.random() * 6.5), x = ex + Math.cos(a) * d, y = ey + Math.sin(a) * d, m = U * 0.8;
    if ([[0, 0], [m, 0], [-m, 0], [0, m], [0, -m]].some(([p, q]) => dark(x + p, y + q) < 0.55) || warded(x, y, 1.15) || eyes.some(e => Math.hypot(e.x - x, e.y - y) < U * 2.1)) continue;
    openEyes(x, y, U); break;
  }
}
function openEyes(x, y, U) {
  const c = new PIXI.Container(), size = U * (0.42 + Math.random() * 0.42), pair = [];
  c.position.set(x, y); c.rotation = (Math.random() - 0.5) * 0.35;
  for (const side of [-1, 1]) {
    const lid = new PIXI.Container(), e = new PIXI.Sprite(eyeTex), p = new PIXI.Sprite(irisTex);
    e.anchor.set(0.5); p.anchor.set(0.5); e.width = size * 1.35 * side; e.height = size; p.height = size * 0.44; p.width = size * 0.22;
    lid.addChild(e, p); lid.position.set(side * size * 0.62, 0); lid.scale.y = 0; c.addChild(lid); pair.push({ lid, p });
  }
  stare.addChild(c);
  eyes.push({ c, x, y, size, pair, open: 0, wait: Math.random() * 40, blink: 90 + Math.random() * 260, life: 420 + Math.random() * 700, shut: false, pace: 0.6 + Math.random() * 0.8 });
}
/** Every frame, from the corruption's own ticker. eye: { x, y, lure } in map fractions. */
export function moveWatchers(dt, eye, alpha = 1) {
  if (!smoke || smoke.destroyed) return;
  const r = mapRect(), U = r.width / 100, ex = r.x + eye.x * r.width, ey = r.y + eye.y * r.height; t += dt / 60;
  sense -= dt; if (sense <= 0) { sense = 12; if (eye.lure > 0.05) feel(ex, ey, eye.lure, U); else roots = []; }
  smoke.alpha = stare.alpha = alpha;
  for (const q of roots) if (smoke.children.length < MAX_PUFFS && Math.random() < 0.085 * dt * eye.lure) {
    const s = new PIXI.Sprite(puffTex[Math.floor(Math.random() * 3)]); s.anchor.set(0.5); s.tint = 0x0b080d; s.alpha = 0; s.rotation = Math.random() * 6.3;
    s.position.set(q.x + (Math.random() - 0.5) * U * 1.1, q.y + (Math.random() - 0.5) * U * 1.1);
    s.puff = { age: 0, life: 110 + Math.random() * 90, size: U * (1.1 + Math.random() * 1.2), vx: 0, vy: 0, seed: Math.random() * 50, spin: (Math.random() - 0.5) * 0.012 };
    smoke.addChild(s);
  }
  for (let i = smoke.children.length - 1; i >= 0; i--) {
    const s = smoke.children[i], p = s.puff; p.age += dt; const k = p.age / p.life;
    if (k >= 1) { s.destroy(); continue; }
    const dx = ex - s.x, dy = ey - s.y, L = Math.hypot(dx, dy) || 1, pull = U * 0.0021 * Math.min(1, L / (U * 1.5)) * eye.lure;
    const sx = Math.sin(s.y / U * 1.1 + t * 0.7 + p.seed) * U * 0.0009, sy = Math.cos(s.x / U * 1.2 - t * 0.6 + p.seed) * U * 0.0009;   // it curls as it goes
    p.vx = (p.vx + (dx / L * pull + sx) * dt) * Math.pow(0.965, dt); p.vy = (p.vy + (dy / L * pull + sy) * dt) * Math.pow(0.965, dt);
    s.x += p.vx * dt; s.y += p.vy * dt; s.rotation += p.spin * dt;
    const c = warded(s.x, s.y, 1.06);
    if (c) { p.burn = true; s.tint = c.color; s.blendMode = PIXI.BLEND_MODES.ADD; p.vx *= 0.6; p.vy *= 0.6; p.age += dt * 5; }
    const size = p.size * (0.45 + 0.85 * Math.sqrt(k)); s.width = size * 1.25; s.height = size;
    s.alpha = Math.min(1, k * 5) * Math.pow(1 - k, 1.3) * (p.burn ? 0.8 : 0.9);
  }
  eyes = eyes.filter(e => {
    e.wait -= dt; e.life -= dt; e.blink -= dt;
    const dx = ex - e.x, dy = ey - e.y, L = Math.hypot(dx, dy) || 1;
    if (e.life < 0 || eye.lure < 0.12 || L < U * 1.15 || L > U * 12) e.shut = true;       // shy of a hand too close, bored of one gone
    const want = e.shut || e.wait > 0 || e.blink < 7 ? 0 : 1; if (e.blink < 0) e.blink = 110 + Math.random() * 300;
    e.open += (want - e.open) * Math.min(1, dt / (want ? 16 * e.pace : 3.2));
    const cos = Math.cos(-e.c.rotation), sin = Math.sin(-e.c.rotation), lx = (dx * cos - dy * sin) / L, ly = (dx * sin + dy * cos) / L;
    for (const { lid, p } of e.pair) { lid.scale.y = e.open; lid.alpha = Math.min(1, e.open * 1.6); p.x += (lx * e.size * 0.17 - p.x) * Math.min(1, dt / 7); p.y += (ly * e.size * 0.08 - p.y) * Math.min(1, dt / 7); }
    if (e.shut && e.open < 0.02) { e.c.destroy({ children: true }); return false; }
    return true;
  });
}
