/**
 * What moves on the sea: ships that keep to the routes the GM drew, and creatures that come up now and then
 * where he let them loose. All of it runs on the wall clock, so every screen sees the same ship in the same place.
 * World map flag `ships.<id>`: { kind, name, color, pub, call, path: [[u, v]…] } (a creature has one point, its
 * waters, and `call`, the last time the GM had it come up at once). Where the sea is corrupted, so are they.
 */
import { MODULE_ID } from "./constants.js";
import { blightAtCanvas, worldOf, toArea, mapRect, newId, seesSecrets, lens } from "./atlas.js";
import { homeScene } from "./chronicle.js";
import { landMask } from "./seasons.js";
import { hint } from "./marks.js";
import { armPin } from "./apps/chronicle-pins.js";

// a creature's parts: picture, how far from the middle, how wide (both in shares of its size), when it follows, does it sway
const SERPENT = [["serpent-tail", -.53, .13, 4], ["serpent-arch3", -.36, .21, 3], ["serpent-arch2", -.15, .26, 2], ["serpent-arch", .11, .31, 1], ["serpent-head", .39, .25, 0]];
export const CRAFT = {
  cog: { label: "Merchant ship", icon: "fa-sailboat", ship: true, size: 3.0, pace: 1 }, galleon: { label: "Warship", icon: "fa-ship", ship: true, size: 4.0, pace: .8 },
  serpent: { label: "Sea serpent", icon: "fa-worm", size: 7.6, life: 17, casts: [SERPENT, SERPENT.map(q => q[0] === "serpent-head" ? ["serpent-roar", ...q.slice(1)] : q)], blight: [["x-serpent-arch2", -.42, .24, 3], ["x-serpent-arch2", -.18, .28, 2], ["x-serpent-arch", .10, .33, 1], ["x-serpent-roar", .40, .26, 0]] },
  whale: { label: "Whale", icon: "fa-fish", size: 4.6, life: 14, casts: [[["whale", 0, 1, 0]], [["whale-leap", 0, .78, 0]], [["whale-tail", 0, .52, 0]]], blight: [["x-whale", 0, .9, 0]] },
  kraken: { label: "Kraken", icon: "fa-spaghetti-monster-flying", size: 6.2, life: 18, casts: [[["kraken-arm2", .43, .15, 1, 1], ["kraken-arm", -.41, .17, 2, -1], ["kraken", 0, .46, 0], ["kraken-arm", .30, .13, 3, 1], ["kraken-arm2", -.27, .11, 4, -1]]], blight: [["x-kraken-arm", .44, .16, 1, 1], ["x-kraken-arm", -.42, .18, 2, -1], ["x-kraken", 0, .46, 0], ["x-kraken-arm", .31, .12, 3, -1]] },
  turtle: { label: "Island turtle", icon: "fa-mountain-sun", size: 5.0, life: 34, casts: [[["turtle", 0, 1, 0]]] },
  sharks: { label: "Sharks", icon: "fa-fish-fins", size: 5.2, life: 22, circle: true, casts: [[["fin", 0, .24, 0], ["fin2", 0, .15, 1], ["fin2", 0, .13, 2]]] },
  dragonturtle: { label: "Dragon turtle", icon: "fa-dragon", size: 4.6, life: 20, casts: [[["dragon-turtle", 0, 1, 0]]] }
};
export const shipsOf = (scene) => Object.entries(scene?.getFlag?.(MODULE_ID, "ships") ?? {}).filter(([, s]) => s).map(([id, s]) => ({ ...s, id }));
export const saveShip = (scene, id, ch) => scene.update({ [`flags.${MODULE_ID}.ships.${id}`]: ch === null ? null : { ...(scene.getFlag(MODULE_ID, "ships")?.[id] ?? {}), ...ch } });

/* ---------------------------------------------------------------- drawn in code, in the manner of the map */
const pics = new Map();
const INK = "#2a1a10";
function shipPicture(kind, color) {
  const key = `${kind}:${color}`; if (pics.has(key) && !pics.get(key).baseTexture?.destroyed) return pics.get(key);
  const big = kind === "galleon", W = 512, H = 512, c = document.createElement("canvas"); c.width = W; c.height = H; const x = c.getContext("2d"); x.lineJoin = x.lineCap = "round"; x.strokeStyle = INK;
  const path = (f) => { x.beginPath(); f(); }, grad = (y0, y1, a, b) => { const g = x.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, a); g.addColorStop(1, b); return g; };
  // masts and rigging
  const masts = big ? [[150, 92, 1], [262, 40, 1.22], [370, 104, .92]] : [[182, 120, .95], [288, 62, 1.22]];
  x.lineWidth = 2.4; x.globalAlpha = .75; for (const [mx, my] of masts) for (const to of [96, 440]) path(() => { x.moveTo(mx, my + 14); x.lineTo(to, 366); x.stroke(); }); x.globalAlpha = 1;
  for (const [mx, my] of masts) { x.lineWidth = 11; x.strokeStyle = INK; path(() => { x.moveTo(mx, 380); x.lineTo(mx, my); x.stroke(); }); x.lineWidth = 6; x.strokeStyle = "#7d5534"; path(() => { x.moveTo(mx, 380); x.lineTo(mx, my + 2); x.stroke(); }); }
  // sails, full of wind from the left
  const sail = (cx, top, w, h, mark) => {
    const l = cx - w / 2, r = cx + w / 2, b = top + h, shape = () => { x.moveTo(l, top); x.quadraticCurveTo(cx, top + 7, r, top); x.bezierCurveTo(r + w * .28, top + h * .3, r + w * .24, top + h * .75, r + w * .02, b); x.quadraticCurveTo(cx + w * .1, b - h * .16, l + w * .02, b); x.bezierCurveTo(l + w * .22, top + h * .7, l + w * .2, top + h * .3, l, top); };
    const g = x.createLinearGradient(l, 0, r + w * .26, 0); g.addColorStop(0, "#b99f74"); g.addColorStop(.35, "#eadbb6"); g.addColorStop(.72, "#fbf2d8"); g.addColorStop(1, "#cdb68a"); path(shape); x.fillStyle = g; x.fill(); x.save(); path(shape); x.clip();
    if (mark) { x.globalAlpha = .82; x.fillStyle = color; x.fillRect(l - 20, top + h * .36, w * 1.7, h * .27); x.globalAlpha = 1; }
    x.fillStyle = grad(top, b, "rgba(90,60,30,0)", "rgba(90,60,30,.28)"); x.fillRect(l - 20, top, w * 1.7, h); x.strokeStyle = "rgba(110,80,45,.35)"; x.lineWidth = 2; for (const k of [.3, .6]) path(() => { x.moveTo(l + w * k, top); x.quadraticCurveTo(l + w * (k + .28), top + h * .5, l + w * (k + .04), b); x.stroke(); }); x.restore();
    x.strokeStyle = INK; x.lineWidth = 5; path(shape); x.stroke(); x.lineWidth = 9; path(() => { x.moveTo(l - 8, top); x.quadraticCurveTo(cx, top + 7, r + 8, top); x.stroke(); });
  };
  for (const [mx, my, k] of masts) { sail(mx + 2, my + 128 * k, 104 * k, 118 * k, mx === masts[big ? 1 : 1][0]); sail(mx, my + 34, 74 * k, 84 * k, false); }
  path(() => { x.moveTo(424, 350); x.lineTo(masts.at(-1)[0] + 6, masts.at(-1)[1] + 50); x.quadraticCurveTo(438, 230, 482, 322); x.closePath(); }); x.fillStyle = "#eadbb6"; x.fill(); x.lineWidth = 5; x.stroke();
  // pennants
  for (const [mx, my] of masts) { path(() => { x.moveTo(mx, my); x.quadraticCurveTo(mx + 26, my - 12, mx + 60, my + 2); x.quadraticCurveTo(mx + 30, my + 6, mx, my + 20); x.closePath(); }); x.fillStyle = color; x.fill(); x.lineWidth = 3.5; x.stroke(); }
  // the hull
  const top = big ? 330 : 346, hull = () => { x.moveTo(58, top - (big ? 44 : 26)); x.lineTo(136, top - (big ? 36 : 20)); x.lineTo(146, top + 10); x.quadraticCurveTo(270, top + 38, 396, top + 4); x.lineTo(410, top - 16); x.lineTo(462, top - 26); x.quadraticCurveTo(446, 420, 392, 452); x.lineTo(118, 452); x.quadraticCurveTo(70, 410, 58, top - (big ? 44 : 26)); };
  x.lineWidth = 9; path(() => { x.moveTo(446, top - 16); x.lineTo(506, top - 52); x.stroke(); });
  path(hull); x.fillStyle = grad(top - 40, 452, "#a8713f", "#4b2c18"); x.fill(); x.save(); path(hull); x.clip(); x.strokeStyle = "rgba(38,20,10,.55)"; x.lineWidth = 3; for (let i = 0; i < 5; i++) path(() => { x.moveTo(40, top + 12 + i * 22); x.quadraticCurveTo(270, top + 46 + i * 22, 480, top - 4 + i * 22); x.stroke(); });
  x.strokeStyle = color; x.lineWidth = 11; path(() => { x.moveTo(48, top + 2); x.quadraticCurveTo(270, top + 40, 476, top - 10); x.stroke(); }); if (big) { x.fillStyle = "#1c110b"; for (let i = 0; i < 7; i++) x.fillRect(130 + i * 40, top + 46 - Math.abs(i - 3) * 2, 15, 13); } x.fillStyle = "rgba(255,226,170,.16)"; x.fillRect(40, top - 50, 450, 60); x.restore(); path(hull); x.strokeStyle = INK; x.lineWidth = 7; x.stroke();
  // the water takes the keel
  x.globalCompositeOperation = "destination-out"; x.fillStyle = grad(426, 452, "rgba(0,0,0,0)", "rgba(0,0,0,1)"); x.fillRect(0, 426, W, 90); x.globalCompositeOperation = "source-over";
  const t = PIXI.Texture.from(c, { mipmap: PIXI.MIPMAP_MODES.ON }); pics.set(key, t); return t;
}
/** The painted creatures, each cut off at its waterline (assets/painted/creatures.webp). */
let beasts = null, fetching = null;
function loadBeasts() {
  return fetching ??= (async () => { const at = `modules/${MODULE_ID}/assets/painted/creatures`, info = await (await fetch(`${at}.json`)).json(), tex = await PIXI.Assets.load(`${at}.webp`); tex.baseTexture.mipmap = PIXI.MIPMAP_MODES.ON; beasts = { rects: info.rects, base: tex.baseTexture }; drawShips(); })().catch(err => console.warn(`${MODULE_ID} | creatures`, err));
}

/* ---------------------------------------------------------------- at sea */
let box = null, tick = null;
const on = () => { try { return game.settings.get(MODULE_ID, "seaLife"); } catch { return true; } };
const seed = (id, n) => { let h = 2166136261 ^ n; for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619); h ^= h >>> 13; h = Math.imul(h, 3266489909); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
/** The route rounded into a line, with its length. */
function smooth(path, k) {
  let P = path.map(p => [p[0] * k, p[1]]); for (let j = 0; j < 3 && P.length > 2; j++) { const Q = [P[0]]; for (let i = 0; i < P.length - 1; i++) { const [a, b] = [P[i], P[i + 1]]; Q.push([a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25], [a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75]); } Q.push(P.at(-1)); P = Q; }
  const at = [0]; for (let i = 1; i < P.length; i++) at.push(at[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1])); return { P, at, len: at.at(-1) };
}
function along(R, d) { let i = 1; while (i < R.at.length - 1 && R.at[i] < d) i++; const a = R.P[i - 1], b = R.P[i], t = Math.max(0, Math.min(1, (d - R.at[i - 1]) / Math.max(1e-6, R.at[i] - R.at[i - 1]))); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }
export function teardownShips() { if (tick) canvas?.app?.ticker?.remove(tick); tick = null; if (box && !box.destroyed) box.destroy({ children: true }); box = null; }
const called = new Map();
function dress(q, list) {
  for (const p of q.parts) { p.b.destroy(); p.tex.destroy(); } q.parts = [];
  for (const [name, off, wide, wait, sway] of list) { const r = beasts.rects[name], tex = new PIXI.Texture(beasts.base, new PIXI.Rectangle(...r)), b = new PIXI.Sprite(tex), w = q.size * wide; b.anchor.set(.5, 1); b.scale.set(w / r[2] * (sway < 0 ? -1 : 1), w / r[2]); q.body.addChild(b); q.parts.push({ b, tex, r, w, off: off * q.size, wait, sway: !!sway }); }
}
/** The clock everything at sea goes by; the bench holds it still. */
export const sea = { now: () => Date.now() / 1000 };
export function drawShips() {
  teardownShips(); if (!canvas?.ready || !canvas.scene || !on() || (lens && lens.mode !== "practice")) return; const scene = homeScene(), all = shipsOf(scene).filter(s => (s.pub || seesSecrets()) && s.path?.length); if (!all.length) return;
  const A = canvas.scene.id === scene.id ? { u0: 0, v0: 0, u1: 1, v1: 1 } : worldOf()?.area; if (!A) return; const R = mapRect(), k = scene.width / scene.height, unit = R.width / 100 / Math.sqrt(A.u1 - A.u0), put = (x, y) => { const q = toArea(A, x / k, y); return [R.x + q.u * R.width, R.y + q.v * R.height, q.u > -.05 && q.v > -.05 && q.u < 1.05 && q.v < 1.05]; };
  box = new PIXI.Container(); box.name = `${MODULE_ID}-ships`; box.eventMode = "none"; const craft = [];
  for (const s of all) {
    const K = CRAFT[s.kind] ?? CRAFT.cog, c = new PIXI.Container(), size = unit * K.size; c.alpha = s.pub ? 1 : .55; box.addChild(c);
    if (K.ship) { const wake = new PIXI.Graphics(), b = new PIXI.Sprite(shipPicture(s.kind, s.color ?? "#8f2f2a")); b.anchor.set(.5, .86); b.width = b.height = size; c.addChild(wake, b); craft.push({ s, K, c, b, wake, size, scale: b.scale.x, R: smooth(s.path, k) }); }
    else if (beasts) {
      const foam = new PIXI.Graphics(), body = new PIXI.Container(); c.addChild(body, foam); if (s.call && called.get(s.id)?.call !== s.call) called.set(s.id, { call: s.call, at: Math.abs(Date.now() - s.call) < 90000 ? sea.now() : -1e9 });
      craft.push({ s, K, c, body, foam, size, cast: null, parts: [] });
    }
  }
  const top = Math.max(-1, ...canvas.interface.children.map((c, i) => [`${MODULE_ID}-smoke`, `${MODULE_ID}-tide`, `${MODULE_ID}-realms`].includes(c.name) ? i : -1)); canvas.interface.addChildAt(box, top + 1);
  if (!beasts && all.some(s => !CRAFT[s.kind]?.ship)) loadBeasts();
  tick = () => {
    if (!box || box.destroyed) return; const t = sea.now();
    for (const q of craft) {
      if (q.K.ship) {
        if (q.R.len <= 0) continue; const speed = .0036 * q.K.pace, one = q.R.len / speed + 14, T = (t + seed(q.s.id, 1) * one * 2) % (one * 2), back = T > one, d = Math.min(q.R.len, Math.max(0, (T % one) * speed)), e = back ? q.R.len - d : d, moving = d > 0 && d < q.R.len;      // it rests a while in harbour
        const p = along(q.R, e), n = along(q.R, Math.max(0, Math.min(q.R.len, e + (back ? -1 : 1) * .006))), [X, Y, seen] = put(...p); q.c.visible = seen; if (!seen) continue;
        const dx = n[0] - p[0], left = Math.abs(dx) > 1e-4 ? dx < 0 : q.left ?? false; q.left = left; q.c.position.set(X, Y + Math.sin(t * 1.3 + q.size) * q.size * .012); q.b.scale.x = q.scale * (left ? -1 : 1); q.b.rotation = Math.sin(t * .9 + seed(q.s.id, 2) * 6) * .035;
        const g = q.wake, w = q.size; g.clear(); if (moving) for (let i = 0; i < 5; i++) { const f = i / 5 + (t * .22 % .2), s = left ? 1 : -1; g.lineStyle({ width: w * .018 * (1 - f * .6), color: 0xf4fbf8, alpha: .55 * (1 - f), cap: "round" }); g.moveTo(s * w * (.22 + f * .55), w * (.015 + f * .05)); g.quadraticCurveTo(s * w * (.32 + f * .55), w * (.045 + f * .07), s * w * (.42 + f * .55), w * (.02 + f * .05)); }
        g.lineStyle(0).beginFill(0xf4fbf8, .32).drawEllipse(0, w * .012, w * .37, w * .035).endFill();
      } else {
        // now and then, somewhere in its waters; or right now, if the GM has called it
        const slot = 54, L = q.K.life, i = Math.floor(t / slot), hail = called.get(q.s.id), now = hail && t - hail.at < L, at = now ? t - hail.at : t - i * slot, key = now ? hail.call % 9973 : i, up = now || seed(q.s.id, i * 7) < .55 && at < L;
        if (!up) { q.c.visible = false; q.cast = null; continue; }
        const a = seed(q.s.id, key * 7 + 1) * 6.283, r = seed(q.s.id, key * 7 + 2) * .03, left = Math.cos(a) < 0, f = at / L, [bx, by] = [q.s.path[0][0] * k, q.s.path[0][1]], go = q.K.circle ? 0 : (left ? -1 : 1) * (f - .5) * .04, [X, Y, seen] = put(bx + Math.cos(a * 3) * r + go, by + Math.sin(a * 3) * r * .7); q.c.visible = seen; if (!seen) continue;
        if (q.cast !== `${key}`) { q.cast = `${key}`; q.sick = blightAtCanvas({ x: X, y: Y }) > .35; const list = q.sick ? q.K.blight : q.K.casts[Math.floor(seed(q.s.id, key * 7 + 3) * q.K.casts.length)]; dress(q, list ?? []); }        // what has no corrupted kin stays away from the dark
        q.c.position.set(X, Y); q.c.scale.x = left && !q.K.circle ? -1 : 1; const g = q.foam; g.clear();
        for (const [j, p] of q.parts.entries()) {
          const ease = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); }, h = ease((at - p.wait * .45) / 1.9) * ease((L - .3 - p.wait * .35 - at) / 1.9) * (.94 + .06 * Math.sin(t * 1.5 - p.wait * 1.1)); p.b.visible = h > .02; if (h <= .02) continue;
          let x = p.off, y = 0; if (q.K.circle) { const w = t * .5 + j * 2.3, R = q.size * (.42 - j * .07); x = Math.cos(w) * R; y = Math.sin(w) * R * .42; p.b.scale.x = Math.abs(p.b.scale.x) * (Math.sin(w) > 0 ? -1 : 1); }
          // it rises out of the water: only what is above it is there
          p.tex.frame = new PIXI.Rectangle(p.r[0], p.r[1], p.r[2], Math.max(1, p.r[3] * h)); p.b.position.set(x, y); p.b.rotation = p.sway ? Math.sin(t * 1.1 + j * 1.7) * .07 : 0;
          const rx = p.w * (.50 + .02 * Math.sin(t * 2 + j)), ry = Math.min(p.w * .075, q.size * .03), lw = q.size * .0075;
          for (const [from, to, m, al] of [[.12, 1.3, 1, .5], [1.5, 3.02, 1, .5], [.5, 1.9, 1.16, .22], [2.2, 2.8, 1.16, .22]]) { g.lineStyle({ width: lw * (m > 1 ? .7 : 1), color: q.sick ? 0x8f8a90 : 0xdcebea, alpha: al * Math.min(1, h * 2), cap: "round" }); for (let n = 0; n <= 10; n++) { const z = from + (to - from) * n / 10, fx = x + Math.cos(z) * rx * m, fy = y + Math.sin(z) * ry * m; n ? g.lineTo(fx, fy) : g.moveTo(fx, fy); } }
        }
      }
    }
  };
  tick(); canvas.app.ticker.add(tick);
}

/* ---------------------------------------------------------------- sent out by the GM */
let plan = null;
/** Is it water there? Unknown counts as yes. */
async function wet(scene) { const m = await landMask(scene).catch(() => null); if (!m?.land) return () => true; const k = m.land.some?.(q => q > 1) ? 1 : 255; return (u, v) => m.land[Math.min(m.h - 1, Math.floor(v * m.h)) * m.w + Math.min(m.w - 1, Math.floor(u * m.w))] * k <= 110; }
export async function sendOut(scene, kind) {
  stopPlan(); const K = CRAFT[kind], sea = await wet(scene), me = plan = { path: [], g: new PIXI.Graphics() }; me.g.eventMode = "none"; canvas.interface.addChild(me.g);
  const over = (a, b) => { for (let i = 1; i < 24; i++) if (!sea(a[0] + (b[0] - a[0]) * i / 24, a[1] + (b[1] - a[1]) * i / 24)) return true; return false; };
  const save = async () => { const path = me.path; stopPlan(); if (path.length < (K.ship ? 2 : 1)) return; const n = shipsOf(scene).filter(s => s.kind === kind).length; await saveShip(scene, newId(), { kind, name: n ? `${K.label} ${n + 1}` : K.label, color: ["#8f2f2a", "#33588f", "#4f7a3f", "#c9a13b"][shipsOf(scene).length % 4], pub: true, path }); };
  me.save = save; hint(K.ship ? "Click along its route at sea. Enter sends it out." : "Click the sea where it lives.");
  const next = () => armPin("ship", (at) => { if (plan !== me) return; const p = [at.u, at.v]; if (!sea(...p)) { ui.notifications.warn("That is land."); return next(); } const last = me.path.at(-1); if (last && over(last, p)) { ui.notifications.warn("There is land in between. Go around it in smaller steps."); return next(); }
    me.path.push(p); if (!K.ship) return save(); const A = canvas.scene.id === scene.id ? { u0: 0, v0: 0, u1: 1, v1: 1 } : worldOf().area, R = mapRect(); me.g.clear().lineStyle({ width: R.width / 700, color: 0xf3e6c8, alpha: .9 }); me.path.forEach((q, i) => { const z = toArea(A, ...q), X = R.x + z.u * R.width, Y = R.y + z.v * R.height; i ? me.g.lineTo(X, Y) : me.g.moveTo(X, Y); me.g.drawCircle(X, Y, R.width / 400); me.g.moveTo(X, Y); }); next(); }, scene); next();
}
export function stopPlan() { if (!plan) return; const p = plan; plan = null; armPin(null); if (!p.g.destroyed) p.g.destroy(); hint(null); }
export function registerShips() {
  game.settings.register(MODULE_ID, "seaLife", { name: "Ships and creatures", hint: "Ships on their routes, and what lives in the deep.", scope: "client", config: true, type: Boolean, default: true, onChange: () => drawShips() });
  window.addEventListener("keydown", (e) => { if (!plan || !["Escape", "Enter"].includes(e.key)) return; e.preventDefault(); e.stopImmediatePropagation(); e.key === "Enter" ? plan.save() : stopPlan(); }, true);
}
