/**
 * The seals, marks and banners, drawn in the map's own picture. As elements of the page they swam behind the camera:
 * page and map are not put on the screen at the same moment. Here one drawing holds both, so they cannot come apart.
 * What is left on the page is an invisible button over each, for the pointer and the keyboard.
 */
import { MODULE_ID } from "../constants.js";

const groups = new Map(), followers = new Set(), cache = new Map(), glyphs = new Map();
const still = window.matchMedia?.("(prefers-reduced-motion: reduce)");
let root = null;
const RES = () => Math.min(4, Math.max(2, (window.devicePixelRatio || 1) * 1.6));
const TEXT = '"Spectral", serif', TITLE = '"Cinzel", serif';

/** Called in the very frame the camera moves, with the camera where it will be seen. */
export function onCamera(fn) { followers.add(fn); }
let eye = "";
export function lookAgain(force = false) { const s = canvas?.stage; if (!s || !canvas.ready) return; const k = [s.pivot.x, s.pivot.y, s.scale.x, s.position.x, s.position.y].join(); if (k === eye && !force) return; eye = k; for (const f of followers) try { f(); } catch { /* the map is going away */ } }

/** A Font Awesome class as a letter that can be drawn. */
function glyph(name) {
  if (glyphs.has(name)) return glyphs.get(name); const i = document.createElement("i"); i.className = `fa-solid ${name}`; i.style.cssText = "position:absolute;visibility:hidden"; document.body.append(i);
  const st = getComputedStyle(i, "::before"), c = st.content?.match(/^["'](.+?)["']/)?.[1] ?? "", g = { c, font: `${st.fontWeight || 900} %px ${st.fontFamily || '"Font Awesome 6 Free"'}` }; i.remove(); if (c) glyphs.set(name, g); return g;
}
function letter(x, name, px, at, color) { const g = glyph(name); if (!g.c) return; x.font = g.font.replace("%", px); x.fillStyle = color; x.textAlign = "center"; x.textBaseline = "alphabetic"; const m = x.measureText(g.c); x.fillText(g.c, at[0] + (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2, at[1] + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2); }
/** A small picture, kept; `at` is the point of it that stands on the map. */
function sheet(key, w, h, at, draw) {
  const r = RES(); key = `${r}|${key}`; let t = cache.get(key);
  if (!t || t.tex.destroyed || !t.tex.baseTexture || t.tex.baseTexture.destroyed) { const c = document.createElement("canvas"); c.width = Math.ceil(w * r); c.height = Math.ceil(h * r); const x = c.getContext("2d"); x.scale(r, r); x.translate(at[0], at[1]); draw(x); t = { tex: new PIXI.Texture(new PIXI.BaseTexture(c)) }; cache.set(key, t); }
  const s = new PIXI.Sprite(t.tex); s.anchor.set(at[0] * r / t.tex.width, at[1] * r / t.tex.height); s.scale.set(1 / r); return s;
}
const shade = (x, blur, y = 2, a = .55) => { const r = RES(); x.shadowColor = `rgba(10,6,4,${a})`; x.shadowBlur = blur * r; x.shadowOffsetY = y * r; }, bare = (x) => { x.shadowColor = "transparent"; };
const disc = (x, cx, cy, r, fill, edge, w = 2) => { shade(x, 6); x.beginPath(); x.arc(cx, cy, r, 0, 7); x.fillStyle = edge; x.fill(); bare(x); x.beginPath(); x.arc(cx, cy, r - w, 0, 7); x.fillStyle = fill; x.fill(); };
const grey = (c) => { const n = parseInt(String(c).replace("#", "").slice(0, 6), 16) || 0, l = Math.round(((n >> 16 & 255) * .21 + (n >> 8 & 255) * .72 + (n & 255) * .07) * .75); return `rgb(${l},${l},${l})`; };
export const PATTERNS = { plain: "Plain", pale: "Halved", fess: "Halved across", band: "Band", cross: "Cross", bend: "Diagonal", chevron: "Chevron", stripes: "Stripes" };
/** The second colour, over a cloth that reaches from (-15, -19) to (15, 21). */
function weave(x, pattern) {
  const box = (...a) => x.fillRect(...a), poly = (...P) => { x.beginPath(); P.forEach((q, i) => x[i ? "lineTo" : "moveTo"](...q)); x.closePath(); x.fill(); };
  if (pattern === "pale") box(0, -19, 15, 40); else if (pattern === "fess") box(-15, -1, 30, 22); else if (pattern === "band") box(-15, -9, 30, 11); else if (pattern === "cross") { box(-4, -19, 8, 40); box(-15, -8, 30, 8); }
  else if (pattern === "bend") poly([-15, -19], [-7, -19], [15, 9], [15, 19], [-15, -9]); else if (pattern === "chevron") poly([-15, 9], [0, -7], [15, 9], [15, 19], [0, 3], [-15, 19]); else if (pattern === "stripes") for (const k of [-9, 3]) box(k, -19, 6, 40);
}
/** The same banner as a picture for the page. */
const arms = new Map();
export function bannerURL(q) { const k = JSON.stringify([q.color, q.color2, q.pattern, q.icon, q.state]); if (arms.has(k)) return arms.get(k); const c = document.createElement("canvas"); c.width = 192; c.height = 216; const x = c.getContext("2d"); x.scale(4, 4); x.translate(24, 26); hang(x, q, 4); const u = c.toDataURL(); if (glyph(q.icon).c) arms.set(k, u); return u; }
function hang(x, q) {
  const dead = q.state === "fallen", cut = dead ? [[0, 0], [1, 0], [1, .62], [.78, .70], [.82, .92], [.55, .74], [.34, .88], [.26, .66], [0, .80]] : [[0, 0], [1, 0], [1, 1], [.5, .78], [0, 1]];
  const path = (g = 0) => { x.beginPath(); cut.forEach(([a, b], i) => x[i ? "lineTo" : "moveTo"](-15 + a * 30 + (a < .5 ? -g : a > .5 ? g : 0), -19 + b * 40 + (b > .3 ? g : 0))); x.closePath(); }, ink = (c) => dead ? grey(c) : c;
  if (q.ring) { path(3); x.fillStyle = "#f3c27a"; x.fill(); } shade(x, 4); path(); x.fillStyle = ink(q.color); x.fill(); bare(x);
  x.save(); path(); x.clip(); x.fillStyle = ink(q.color2 ?? "#e8d9b5"); weave(x, q.pattern); x.restore();
  const g = x.createLinearGradient(-15, 0, 15, 0); g.addColorStop(0, "rgba(0,0,0,.28)"); g.addColorStop(.45, "rgba(255,255,255,.12)"); g.addColorStop(1, "rgba(0,0,0,.22)"); path(); x.fillStyle = g; x.fill();
  shade(x, 2, 1, .4); x.beginPath(); x.roundRect(-18, -21, 36, 4, 2); x.fillStyle = "#5a3b22"; x.fill(); bare(x); x.save(); x.shadowColor = "rgba(20,12,8,.9)"; x.shadowBlur = 5; letter(x, q.icon, 15, [0, -4], dead ? "#bdb6a8" : "#fbf1da"); x.restore();
}
const SHAPES = {
  /** An entry of the Chronicle: a round seal, on its spot. */
  pin: (q) => sheet(`pin|${q.icon}|${!!q.ring}`, 56, 56, [28, 28], (x) => { if (q.ring) { x.beginPath(); x.arc(0, 0, 18, 0, 7); x.fillStyle = "#f3c27a"; x.fill(); } disc(x, 0, 0, 15, "#7a3f27", "#ecd9ad"); letter(x, q.icon, 13, [0, 0], "#f6e8c6"); }),
  /** A mark or a rumour: a small medal on a stem. */
  mark: (q) => sheet(`mark|${q.icon}|${q.color}|${!!q.hid}`, 48, 56, [24, 44], (x) => { x.fillStyle = q.color; x.fillRect(-1, -8, 2, 9); if (q.hid) x.setLineDash([3, 2.5]); disc(x, 0, -20, 13, "#2b2622", q.hid ? "#2b2622" : q.color); if (q.hid) { x.beginPath(); x.arc(0, -20, 12, 0, 7); x.strokeStyle = q.color; x.lineWidth = 2; x.stroke(); x.setLineDash([]); } letter(x, q.icon, 12, [0, -20], q.color); }),
  /** A kingdom's banner, whole or torn. */
  banner: (q) => sheet(`banner|${q.icon}|${q.color}|${q.color2}|${q.pattern}|${q.state}|${!!q.ring}`, 64, 72, [32, 34], (x) => {
    hang(x, q);
    if (q.state === "war") { x.beginPath(); x.arc(15, -19, 9, 0, 7); x.fillStyle = "#a92f20"; x.fill(); letter(x, "fa-khanda", 10, [15, -19], "#fff3dc"); }
  })
};
/** What lies behind a banner: embers under one at war, ash under one that is no more. */
const aura = (state) => sheet(`aura|${state}`, 116, 116, [58, 58], (x) => { const g = x.createRadialGradient(0, -4, 8, 0, -4, 54), c = state === "war" ? ["rgba(214,44,18,1)", "rgba(160,22,10,.62)", "rgba(110,14,8,0)"] : ["rgba(34,32,32,.85)", "rgba(40,38,38,.5)", "rgba(40,38,38,0)"]; c.forEach((q, i) => g.addColorStop([0, .5, 1][i], q)); x.fillStyle = g; x.fillRect(-58, -58, 116, 116); });
/** The words beside it: { b, small, side: "right" or "up", from: how far off }. */
function plate(l) {
  const x = document.createElement("canvas").getContext("2d"), F = [`700 14px ${TITLE}`, `italic 13px ${TEXT}`], cut = (s, f, max) => { x.font = f; s = String(s ?? ""); if (x.measureText(s).width <= max) return s; while (s && x.measureText(`${s}…`).width > max) s = s.slice(0, -1); return `${s}…`; };
  const b = cut(l.b, F[0], 380), s = l.small ? cut(l.small, F[1], 380) : ""; x.font = F[0]; let w = x.measureText(b).width; if (s) { x.font = F[1]; w = Math.max(w, x.measureText(s).width); } w = Math.ceil(w) + 24; const h = s ? 46 : 32, up = l.side === "up", at = up ? [w / 2 + 6, h + 6 + l.from] : [6 - l.from, h / 2 + 6];
  return sheet(`plate|${l.state ?? ""}|${b}|${s}|${l.side}|${l.from}`, w + 12, h + 12, at, (c) => { const X = up ? -w / 2 : l.from, Y = up ? -h - l.from : -h / 2; shade(c, 5, 2, .4); c.beginPath(); c.roundRect(X, Y, w, h, 6); c.fillStyle = "rgba(27,21,18,.95)"; c.fill(); bare(c); c.textAlign = up ? "center" : "left"; c.textBaseline = "alphabetic"; const tx = up ? 0 : X + 12; c.font = F[0]; c.fillStyle = "#f1e4c3"; c.fillText(b, tx, Y + (s ? 20 : 21)); if (s) { c.font = F[1]; c.fillStyle = { war: "#f08a6c", peace: "#b9d3c0", fallen: "#a7a29a" }[l.state] ?? "#d9c8a2"; c.fillText(s, tx, Y + 37); } });
}

function stand() {
  if (!canvas?.stage || root && !root.destroyed && root.parent === canvas.stage) return root;
  root = new PIXI.Container(); root.name = `${MODULE_ID}-icons`; root.eventMode = "none"; root.zIndex = 1e6;
  // the last moment before the picture is drawn: the camera is where it will be seen
  root.updateTransform = function () {
    lookAgain(); const z = canvas.stage.scale.x || 1, quiet = document.body.classList.contains("ts-moment-on"), now = performance.now(), pulse = .675 + .325 * Math.cos(now / 541);
    for (const [name, g] of groups) { g.box.visible = !quiet || name === "pins"; const k = (g.size?.() ?? 1) / z; for (const c of g.box.children) { c.scale.set(k); if (c.sway) c.children[0].alpha = c.sway * (still?.matches ? 1 : pulse); if (c.burns) c.glow.alpha = c.burns * (still?.matches ? .75 : .62 + .22 * Math.sin(now / 210 + c.x) * Math.sin(now / 137) + .16 * Math.sin(now / 620)); } }
    PIXI.Container.prototype.updateTransform.call(this);
  };
  canvas.stage.addChild(root); for (const g of groups.values()) root.addChild(g.box); return root;
}
/** items: { id, x, y: on the map, shape, icon, color, state, ring, hid, alpha, sway, label, open } */
export function drawIcons(name, items, size = null) {
  fonts(); if (!stand()) return; let g = groups.get(name); if (!g || g.box.destroyed) { g = { box: new PIXI.Container(), hot: null }; g.box.sortableChildren = true; groups.set(name, g); root.addChild(g.box); }
  g.items = items; g.size = size; g.box.removeChildren().forEach(c => c.destroy({ children: true }));
  for (const q of items) { const c = new PIXI.Container(); c.name = q.id; c.item = q; c.position.set(q.x, q.y); c.visible = q.on !== false; c.addChild(SHAPES[q.shape](q)); c.children[0].alpha = q.alpha ?? 1; if (q.sway) c.sway = q.alpha ?? 1; if (q.shape === "banner" && ["war", "fallen"].includes(q.state)) { c.glow = c.addChildAt(aura(q.state), 0); c.glow.alpha = (q.alpha ?? 1) * .8; if (q.state === "war") c.burns = q.alpha ?? 1; } g.box.addChild(c); }
  words(g);
}
function words(g) { for (const c of g.box.children) { const on = !!c.item.label && (c.item.open || g.hot === c.name); if (on && !c.said) c.addChild(c.said = plate(c.item.label)); if (c.said) c.said.visible = on; c.zIndex = g.hot === c.name ? 3 : c.item.ring ? 2 : c.item.open ? 1 : 0; } }
/** The pointer is over this one, or over none. */
export function pointAt(name, id) { const g = groups.get(name); if (g && g.hot !== id) { g.hot = id; words(g); } }
export function moveIcon(name, id, x, y) { const c = groups.get(name)?.box.children.find(q => q.name === id); if (c) c.position.set(x, y); }
export function clearIcons(name) { const g = groups.get(name); if (!g) return; groups.delete(name); if (!g.box.destroyed) g.box.destroy({ children: true }); }
/** Hovering and focusing the invisible buttons shows the words. */
export function bindIcons(name, el, sel) {
  const id = (e) => e.target.closest?.(sel)?.dataset.id ?? null; el.addEventListener("pointerover", (e) => pointAt(name, id(e))); el.addEventListener("pointerout", (e) => { if (!e.relatedTarget?.closest?.(sel) || !el.contains(e.relatedTarget)) pointAt(name, null); });
  el.addEventListener("focusin", (e) => { if (e.target.matches?.(":focus-visible")) pointAt(name, id(e)); }); el.addEventListener("focusout", () => pointAt(name, null));
}
/** Pictures made before the letters had arrived are made again. */
let asked = false;
function fonts() { if (asked || !document.fonts?.load) return; asked = true; const fa = glyph("fa-feather"); Promise.allSettled([`700 14px ${TITLE}`, `italic 13px ${TEXT}`, fa.font.replace("%", 14)].map((f, i) => document.fonts.load(f, i === 2 ? fa.c || "A" : "A"))).then(() => { cache.clear(); glyphs.clear(); for (const [n, g] of [...groups]) drawIcons(n, g.items, g.size); }); }
Hooks.on("canvasReady", () => { eye = ""; stand(); });
Hooks.on("canvasTearDown", () => { for (const n of [...groups.keys()]) clearIcons(n); if (root && !root.destroyed) root.destroy({ children: true }); root = null; });
Hooks.on("canvasPan", () => lookAgain());
