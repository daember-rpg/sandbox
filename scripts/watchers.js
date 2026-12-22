/**
 * The darkness notices whoever looks at it — on that person's screen only.
 * Near its edge, ink smoke leans out and drifts towards the pointer; circles of protection burn it away.
 * (Inside it, the land remembers what it was: that part lives in the shader of atlas-smoke.js.)
 */
import { MODULE_ID } from "./constants.js";
import { mapRect, blightAtCanvas } from "./atlas.js";

const REACH = 7.5, MAX_PUFFS = 80;      // reach in map units (hundredths of its width)
let puffTex = null;
function canvasTex(size, paint) { const c = document.createElement("canvas"); c.width = size[0]; c.height = size[1]; paint(c.getContext("2d"), ...size); return PIXI.Texture.from(c); }
function textures() {
  if (puffTex?.[0] && !puffTex[0].baseTexture?.destroyed) return;
  puffTex = [1, 2, 3].map(seed => canvasTex([128, 128], (x) => {
    let k = seed * 71; const rnd = () => (k = (k * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 26; i++) { const a = rnd() * 6.283, d = Math.pow(rnd(), 0.8) * 34, r = 10 + rnd() * 22, px = 64 + Math.cos(a) * d, py = 64 + Math.sin(a) * d * 0.7, g = x.createRadialGradient(px, py, 0, px, py, r); g.addColorStop(0, "rgba(255,255,255,.20)"); g.addColorStop(1, "rgba(255,255,255,0)"); x.fillStyle = g; x.fillRect(0, 0, 128, 128); }
  }));
}

let smoke = null, roots = [], sense = 0, t = 0, circles = [];
export function setupWatchers(wards) {
  teardownWatchers(); textures();
  smoke = new PIXI.Container(); smoke.eventMode = "none"; smoke.name = `${MODULE_ID}-wisps`;
  const under = () => { const i = canvas.interface.children.findIndex(c => c.name === `${MODULE_ID}-places`); return i < 0 ? canvas.interface.children.length : i; };
  canvas.interface.addChildAt(smoke, under());
  circles = wards;
}
export function teardownWatchers() {
  if (smoke && !smoke.destroyed) smoke.destroy({ children: true });
  smoke = null; roots = [];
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
}
/** Every frame, from the corruption's own ticker. eye: { x, y, lure } in map fractions. */
export function moveWatchers(dt, eye, alpha = 1) {
  if (!smoke || smoke.destroyed) return;
  const r = mapRect(), U = r.width / 100, ex = r.x + eye.x * r.width, ey = r.y + eye.y * r.height; t += dt / 60;
  sense -= dt; if (sense <= 0) { sense = 12; if (eye.lure > 0.05) feel(ex, ey, eye.lure, U); else roots = []; }
  smoke.alpha = alpha;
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
}
