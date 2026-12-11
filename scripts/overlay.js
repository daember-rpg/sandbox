/**
 * Canvas rendering: old-map fog (unknown parchment / known sepia sketch / explored colour),
 * terrain + road overlay for the GM, hex grid, travel range, planned routes and brush cursor.
 * Everything lives in one container at the bottom of the interface group (above the map,
 * below token UI) and ignores pointer events.
 */
import { MODULE_ID, TERRAIN, FOG, PALETTE, FLAGS } from "./constants.js";
import { hexCorners, hexCenter, key, parseKey, neighbors, hexesInRect, HEX_W } from "./hexmath.js";
import { transformFor, isSandboxScene } from "./calibration.js";
import * as store from "./store.js";
import { sceneImageSrc } from "./terrain-classifier.js";
import { routePath } from "./route.js";
import { kmPerDay, partySpeed, reachable, cumulativeDays, formatDays, formatDistance } from "./pathfinding.js";
import { currentWeather } from "./journey.js";
import { knownPorts, getPlan, quote } from "./sea.js";

const MASK_RES = 0.5;
const KNOWN_RES = 0.6;
let root = null;
let L = {};          // named layers
let T = null;        // transform for the viewed scene
let visible = [];    // hexes intersecting the scene: [{col,row,k,poly:[{x,y}], c:{x,y}}]
let parchmentTex = null;
let knownTex = null;
let maskRTs = [];
export const state = { editing: false, cursor: null, cursorRadius: 0, flash: null };

const loadTex = (src) => (foundry.canvas?.loadTexture ?? globalThis.loadTexture)(src);

export async function initOverlay() {
  teardown();
  if (!canvas.ready || !isSandboxScene(canvas.scene)) return;
  T = transformFor(canvas.scene);
  if (!T) return;
  root = new PIXI.Container();
  root.name = `${MODULE_ID}-overlay`;
  root.eventMode = "none";
  root.zIndex = -1000;
  canvas.interface.addChildAt(root, 0);
  if (canvas.interface.sortableChildren) canvas.interface.sortChildren();
  for (const n of ["fog", "edges", "terrain", "grid", "reach", "routes", "sea", "flash", "cursor"]) {
    L[n] = new PIXI.Container(); L[n].eventMode = "none"; root.addChild(L[n]);
  }
  parchmentTex ??= await loadTex(`modules/${MODULE_ID}/assets/parchment.webp`);
  const src = sceneImageSrc(canvas.scene);
  await bakeKnownTexture(src);
  computeVisibleHexes();
  redrawAll();
}

export function teardown() {
  stopRouteTicker();
  for (const rt of maskRTs) rt.destroy(true);
  maskRTs = [];
  knownTex?.destroy(true); knownTex = null;
  if (root && !root.destroyed) root.destroy({ children: true });
  root = null; L = {}; T = null; visible = [];
}

export const active = () => !!root;
export const transform = () => T;

function computeVisibleHexes() {
  visible = [];
  const b = T.worldBounds();
  const pad = HEX_W;
  const R = T.rect;
  for (const h of hexesInRect(b.x0 - pad, b.y0 - pad, b.x1 + pad, b.y1 + pad)) {
    const wc = hexCenter(h.col, h.row);
    const c = T.toCanvas(wc.x, wc.y);
    const padPx = HEX_W / T.kmPerPx;
    if (c.x < R.x - padPx || c.y < R.y - padPx || c.x > R.x + R.width + padPx || c.y > R.y + R.height + padPx) continue;
    const poly = hexCorners(h.col, h.row).map(p => T.toCanvas(p.x, p.y));
    visible.push({ col: h.col, row: h.row, k: key(h.col, h.row), poly, c });
  }
}

const flat = (poly) => poly.flatMap(p => [p.x, p.y]);
const clear = (layer) => { for (const ch of layer.removeChildren()) ch.destroy({ children: true }); };

export function redrawAll() {
  if (!root) return;
  drawFog(); drawTerrain(); drawGrid(); drawReach(); drawRoutes(); drawSea(); drawCursor(); drawFlash();
}

// ---------------------------------------------------------------- fog
function maskSprite(drawFn) {
  const R = T.rect;
  const rt = PIXI.RenderTexture.create({ width: Math.ceil(R.width * MASK_RES), height: Math.ceil(R.height * MASK_RES) });
  maskRTs.push(rt);
  const holder = new PIXI.Container();
  const g = new PIXI.Graphics();
  drawFn(g);
  g.filters = [new PIXI.BlurFilter(Math.max(2, (HEX_W / T.kmPerPx) * 0.12 * MASK_RES))];
  holder.addChild(g);
  holder.scale.set(MASK_RES);
  holder.position.set(-R.x * MASK_RES, -R.y * MASK_RES);
  canvas.app.renderer.render(holder, { renderTexture: rt, clear: true });
  holder.destroy({ children: true });
  const s = new PIXI.Sprite(rt);
  s.position.set(R.x, R.y);
  s.scale.set(1 / MASK_RES);
  return s;
}

/**
 * The "known" look (the map as a sepia ink sketch on parchment) is baked ONCE with a 2D canvas
 * (CPU), then used as a plain texture. Doing it on the GPU with blend modes rendered black.
 */
async function loadImage(src) {
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = src;
  await img.decode();
  return img;
}

async function bakeKnownTexture(src) {
  knownTex?.destroy(true);
  knownTex = null;
  if (!src) return;
  try {
    const R = T.rect;
    const [map, parch] = await Promise.all([loadImage(src), loadImage(`modules/${MODULE_ID}/assets/parchment.webp`)]);
    const w = Math.ceil(R.width * KNOWN_RES), h = Math.ceil(R.height * KNOWN_RES);
    const cv = document.createElement("canvas");
    cv.width = w; cv.height = h;
    const ctx = cv.getContext("2d");
    ctx.fillStyle = ctx.createPattern(parch, "repeat");
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = "multiply";
    ctx.globalAlpha = 0.85;
    ctx.filter = "grayscale(1) sepia(1) contrast(1.25)";
    ctx.drawImage(map, 0, 0, w, h);
    knownTex = PIXI.Texture.from(cv);
  } catch (err) {
    console.warn(`${MODULE_ID} | could not build the sepia map; known hexes will show plain parchment`, err);
  }
}

/** Fog state of a hex as shown on the canvas (the open sea can be always visible). */
function fogState() {
  const fog = store.fogMap();
  const sea = store.seaVisible();
  return (k) => {
    const v = fog[k] ?? FOG.UNKNOWN;
    if (sea && v < FOG.EXPLORED && store.terrainAt(k) === "water") return FOG.EXPLORED;
    return v;
  };
}

/** Canvas segment of the edge a hex shares with its neighbour in direction d (order of neighbors()). */
const edgeOf = (h, d) => [h.poly[(6 - d) % 6], h.poly[(7 - d) % 6]];

function drawFog() {
  const layer = L.fog; clear(layer); clear(L.edges);
  for (const rt of maskRTs) rt.destroy(true);
  maskRTs = [];
  const R = T.rect;
  const st = fogState();
  const explored = visible.filter(h => st(h.k) >= FOG.EXPLORED);
  const known = visible.filter(h => st(h.k) >= FOG.KNOWN);

  const fogC = new PIXI.Container();
  // 1) blank parchment everywhere
  const parch = new PIXI.TilingSprite(parchmentTex, R.width, R.height);
  parch.position.set(R.x, R.y);
  parch.tileScale.set(1.5);
  fogC.addChild(parch);
  // 2) known: the baked sepia sketch, shown only on known hexes
  if (known.length && knownTex) {
    const ks = new PIXI.Sprite(knownTex);
    ks.position.set(R.x, R.y);
    ks.scale.set(1 / KNOWN_RES);
    const km = maskSprite(g => { g.beginFill(0xffffff); for (const h of known) g.drawPolygon(flat(h.poly)); g.endFill(); });
    const kc = new PIXI.Container();
    kc.addChild(ks, km); kc.mask = km;
    fogC.addChild(kc);
  }
  // 3) explored hexes are holes in the whole fog
  const em = maskSprite(g => {
    g.beginFill(0xffffff); g.drawRect(R.x - 10, R.y - 10, R.width + 20, R.height + 20); g.endFill();
    g.beginFill(0x000000); for (const h of explored) g.drawPolygon(flat(h.poly)); g.endFill();
  });
  fogC.addChild(em); fogC.mask = em;
  const dim = game.user.isGM && !store.gmPreview();
  // Bake the whole fog (parchment + sepia + masks) into ONE texture. Masks are filters, and a live
  // filter re-renders every frame; baked, the fog costs nothing until it changes again.
  const res = Math.min(KNOWN_RES, 8192 / Math.max(R.width, R.height));
  const rt = PIXI.RenderTexture.create({ width: Math.ceil(R.width * res), height: Math.ceil(R.height * res) });
  maskRTs.push(rt);
  const holder = new PIXI.Container();
  holder.addChild(fogC);
  holder.scale.set(res);
  holder.position.set(-R.x * res, -R.y * res);
  canvas.app.renderer.render(holder, { renderTexture: rt, clear: true });
  holder.destroy({ children: true });
  for (const m of maskRTs) if (m !== rt) m.destroy(true);   // the masks were only needed for the bake
  maskRTs = [rt];
  const fogSprite = new PIXI.Sprite(rt);
  fogSprite.position.set(R.x, R.y);
  fogSprite.scale.set(1 / res);
  fogSprite.alpha = dim ? 0.45 : 1;
  layer.addChild(fogSprite);

  // ink borders where explored / known meet the unknown
  const g = new PIXI.Graphics();
  const w = Math.max(1.5, (HEX_W / T.kmPerPx) * 0.06);
  const border = (set, level, alpha, width = w) => {
    g.lineStyle({ width, color: PALETTE.ink, alpha, cap: "round" });
    for (const h of set) {
      if (level === FOG.EXPLORED && store.terrainAt(h.k) === "water" && store.seaVisible()) continue; // no ink line along the open sea
      neighbors(h.col, h.row).forEach((n, d) => {
        if (st(key(n.col, n.row)) >= level) return;
        const [a, b] = edgeOf(h, d);
        g.moveTo(a.x, a.y); g.lineTo(b.x, b.y);
      });
    }
  };
  // soft ink without a live blur filter (filters re-render every frame and heat the GPU)
  border(known, FOG.KNOWN, 0.12, w * 2.2); border(known, FOG.KNOWN, 0.25);
  border(explored, FOG.EXPLORED, 0.2, w * 2.2); border(explored, FOG.EXPLORED, 0.5);
  g.alpha = dim ? 0.6 : 1;
  L.edges.addChild(g);
}

// ---------------------------------------------------------------- terrain (GM edit view)
function drawTerrain() {
  clear(L.terrain);
  if (!state.editing || !game.user.isGM) return;
  const g = new PIXI.Graphics();
  for (const h of visible) {
    const t = store.terrainAt(h.k);
    if (t === "water") continue;
    g.lineStyle({ width: store.isOverridden(h.k) ? 3 : 1, color: store.isOverridden(h.k) ? PALETTE.ember : 0x1e140a, alpha: store.isOverridden(h.k) ? 0.9 : 0.35 });
    g.beginFill(TERRAIN[t]?.color ?? 0xffffff, 0.42);
    g.drawPolygon(flat(h.poly)); g.endFill();
  }
  // roads: connect adjacent road hexes
  g.lineStyle({ width: Math.max(2, (HEX_W / T.kmPerPx) * 0.12), color: 0x6b3f1f, alpha: 0.9, cap: "round" });
  for (const h of visible) {
    if (!store.hasRoad(h.k)) continue;
    let linked = false;
    for (const n of neighbors(h.col, h.row).slice(0, 3)) { // half the neighbours to avoid double lines
      const nk = key(n.col, n.row);
      if (!store.hasRoad(nk)) continue;
      const wc = hexCenter(n.col, n.row); const c2 = T.toCanvas(wc.x, wc.y);
      g.moveTo(h.c.x, h.c.y); g.lineTo(c2.x, c2.y); linked = true;
    }
    if (!linked) g.drawCircle(h.c.x, h.c.y, Math.max(2, (HEX_W / T.kmPerPx) * 0.08));
  }
  L.terrain.addChild(g);
}

// ---------------------------------------------------------------- grid
function drawGrid() {
  clear(L.grid);
  if (!store.showGrid() && !(state.editing && game.user.isGM)) return;
  const g = new PIXI.Graphics();
  g.lineStyle({ width: 1, color: 0xfff6e0, alpha: 0.22 });
  for (const h of visible) g.drawPolygon(flat(h.poly));
  L.grid.addChild(g);
}

// ---------------------------------------------------------------- travel range
/** Hexes the party may reach under the GM's limit (Map key -> days), or null when not limited. */
export function reachableSet() {
  const t = store.travel();
  if (t.mode !== "budget" || !t.originKey) return null;
  const kmDay = kmPerDay(partySpeed(t));
  return reachable(t.originKey, t.budgetDays, { kmDay, multFn: store.terrainMult });
}

function drawReach() {
  clear(L.reach);
  const set = reachableSet();
  if (!set) return;
  const g = new PIXI.Graphics();
  const inside = (k) => set.has(k);
  g.beginFill(PALETTE.moss, 0.10);
  for (const h of visible) if (inside(h.k)) g.drawPolygon(flat(h.poly));
  g.endFill();
  g.lineStyle({ width: Math.max(2, (HEX_W / T.kmPerPx) * 0.08), color: PALETTE.moss, alpha: 0.95 });
  for (const h of visible) {
    if (!inside(h.k)) continue;
    neighbors(h.col, h.row).forEach((n, d) => {
      if (inside(key(n.col, n.row))) return;
      const [a, b] = edgeOf(h, d);
      g.moveTo(a.x, a.y); g.lineTo(b.x, b.y);
    });
  }
  L.reach.addChild(g);
}

// ---------------------------------------------------------------- the party route
/*
 * "Clean" style: a smooth curve (not hex-to-hex zigzag), thin white dashes that flow toward the
 * destination, a soft shadow, white numbered stop pins, a dot + "D1, D2…" badge per marching day,
 * a few direction chevrons and a glass pill with distance and time at the end.
 */
let routeTicker = null;
const UI_FONT = "Signika, Roboto, Helvetica, Arial, sans-serif";

/** Chaikin corner-cutting with fixed ends. */
function chaikin(pts, iterations = 3) {
  let p = pts;
  for (let it = 0; it < iterations && p.length > 2; it++) {
    const out = [p[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i], b = p[i + 1];
      out.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
      out.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
    }
    out.push(p.at(-1));
    p = out;
  }
  return p;
}

function arcLengths(pts) {
  const L = [0];
  for (let i = 1; i < pts.length; i++) L.push(L[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  return L;
}

function pointAt(pts, L, d) {
  d = Math.max(0, Math.min(L.at(-1), d));
  let lo = 1, hi = L.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (L[m] < d) lo = m + 1; else hi = m; }
  const i = lo, f = (d - L[i - 1]) / ((L[i] - L[i - 1]) || 1);
  const a = pts[i - 1], b = pts[i];
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, ang: Math.atan2(b.y - a.y, b.x - a.x) };
}

function stopRouteTicker() {
  if (routeTicker) { canvas.app.ticker.remove(routeTicker); routeTicker = null; }
}

function drawRoutes() {
  stopRouteTicker();
  clear(L.routes);
  const rp = routePath();
  if (!rp || rp.path.length < 2) return;
  const t = store.travel();
  const kmDay = kmPerDay(partySpeed(t));
  const hexPx = HEX_W / T.kmPerPx;
  const raw = rp.path.map(k => { const { col, row } = parseKey(k); const w = hexCenter(col, row); return T.toCanvas(w.x, w.y); });

  // Smooth each leg between stops separately, so the curve passes exactly through every stop.
  const breaks = [0, ...rp.marks.filter(i => i > 0 && i < raw.length - 1), raw.length - 1];
  let curve = [];
  for (let s = 0; s < breaks.length - 1; s++) {
    const leg = chaikin(raw.slice(breaks[s], breaks[s + 1] + 1), 3);
    curve = curve.concat(s ? leg.slice(1) : leg);
  }
  const CL = arcLengths(curve), total = CL.at(-1);
  const RL = arcLengths(raw), rawTotal = RL.at(-1) || 1;
  // A position along the hex path (index + fraction) -> distance along the smooth curve.
  const along = (idx, f) => ((RL[idx] + (RL[idx + 1] - RL[idx]) * f) / rawTotal) * total;

  const w = Math.max(2.5, hexPx * 0.085);
  const dash = Math.max(8, hexPx * 0.36), gap = Math.max(6, hexPx * 0.26);

  // soft shadow (static)
  const shadow = new PIXI.Graphics();
  for (const [k, a] of [[3.6, 0.07], [2.6, 0.1], [1.8, 0.14]]) {      // layered strokes = soft shadow, no filter
    shadow.lineStyle({ width: w * k, color: 0x000000, alpha: a, cap: "round", join: "round" });
    shadow.moveTo(curve[0].x, curve[0].y); for (const p of curve.slice(1)) shadow.lineTo(p.x, p.y);
  }
  L.routes.addChild(shadow);

  // flowing dashes (animated toward the destination)
  const dashes = new PIXI.Graphics();
  L.routes.addChild(dashes);
  const period = dash + gap;
  let offset = 0;
  const drawDashes = () => {
    dashes.clear();
    dashes.lineStyle({ width: w, color: 0xffffff, alpha: 0.97, cap: "round" });
    for (let d = -period + offset; d < total; d += period) {
      const d0 = Math.max(0, d), d1 = Math.min(total, d + dash);
      if (d1 <= d0) continue;
      const a = pointAt(curve, CL, d0);
      dashes.moveTo(a.x, a.y);
      // follow the curve inside the dash
      for (let x = d0 + 4; x < d1; x += 4) { const p = pointAt(curve, CL, x); dashes.lineTo(p.x, p.y); }
      const b = pointAt(curve, CL, d1); dashes.lineTo(b.x, b.y);
    }
  };
  drawDashes();
  if (store.animateRoute()) {
    // ~20 redraws a second is smooth enough for a slow flow and far lighter than every frame
    const speed = period / 0.8; // one dash period every 0.8 s
    let acc = 0;
    routeTicker = () => {
      acc += canvas.app.ticker.deltaMS;
      if (acc < 50) return;
      offset = (offset + speed * acc / 1000) % period; acc = 0;
      drawDashes();
    };
    canvas.app.ticker.add(routeTicker);
  }

  const deco = new PIXI.Graphics();
  // direction arrowheads: small solid triangles sitting on the line, kept clear of pins
  const keepClear = rp.marks.map(i => raw[i]).concat([raw[0]]);
  const clearR = Math.max(10, hexPx * 0.3) * 2.2;
  const step = Math.max(hexPx * 3.2, 110);
  const arrowsAt = [];
  for (let d = step * 0.5; d < total - step * 0.3; d += step) {
    const p = pointAt(curve, CL, d);
    if (keepClear.some(q => Math.hypot(p.x - q.x, p.y - q.y) < clearR)) continue;
    arrowsAt.push(p);
  }
  const arrowShadow = new PIXI.Graphics();
  const drawArrow = (g, p, color, alpha, dx = 0, dy = 0, grow = 0) => {
    const L = Math.max(9, w * 3.4) + grow, H = Math.max(6, w * 2.2) + grow;
    const ca = Math.cos(p.ang), sa = Math.sin(p.ang);
    const rot = (x, y) => [p.x + dx + x * ca - y * sa, p.y + dy + x * sa + y * ca];
    g.beginFill(color, alpha);
    g.drawPolygon([...rot(L * 0.55, 0), ...rot(-L * 0.45, -H), ...rot(-L * 0.2, 0), ...rot(-L * 0.45, H)]);
    g.endFill();
  };

  // marching-day dots + badges
  const wx = currentWeather();
  const cum = cumulativeDays(rp.path, { kmDay: kmDay * (wx.factor || 1), multFn: store.terrainMult });
  const dayPts = [];
  let nextDay = 1;
  for (let i = 1; i < cum.length; i++) {
    while (cum[i] >= nextDay - 1e-9 && nextDay < cum.at(-1) - 0.05) {
      const f = (nextDay - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1);
      dayPts.push({ n: nextDay, p: pointAt(curve, CL, along(i - 1, f)) });
      nextDay++;
    }
  }
  const dotR = Math.max(4, w * 1.25);
  // arrows that would sit on a day dot are dropped
  const arrows = arrowsAt.filter(p => !dayPts.some(d => Math.hypot(p.x - d.p.x, p.y - d.p.y) < Math.max(18, hexPx * 0.45)));
  for (const p of arrows) drawArrow(arrowShadow, p, 0x1e1a17, 0.3, 0, 1.5, 1.5);
  for (const p of arrows) drawArrow(deco, p, 0xffffff, 1);
  for (const { p } of dayPts) {
    deco.lineStyle({ width: Math.max(1.5, w * 0.5), color: 0x1e1a17, alpha: 0.75 });
    deco.beginFill(0xffffff, 1); deco.drawCircle(p.x, p.y, dotR); deco.endFill();
  }
  // start marker: white ring with a dark centre
  const s0 = raw[0];
  deco.lineStyle(0); deco.beginFill(0xffffff, 1); deco.drawCircle(s0.x, s0.y, dotR * 2); deco.endFill();
  deco.beginFill(0x2b2622, 1); deco.drawCircle(s0.x, s0.y, dotR); deco.endFill();
  L.routes.addChild(arrowShadow, deco);

  const fs = Math.max(11, Math.min(22, hexPx * 0.3));
  const badgeStyle = new PIXI.TextStyle({ fontFamily: UI_FONT, fontSize: fs * 0.82, fill: 0xffffff, fontWeight: "700" });
  // reserve space for the destination pill and the stop pins so day badges never sit under them
  const pinR = Math.max(10, hexPx * 0.3);
  const end = raw.at(-1);
  const slow = (wx.factor || 1) < 1 ? ` · ${wx.label} −${Math.round((1 - wx.factor) * 100)}%` : "";
  const label = `${formatDistance((rp.path.length - 1) * HEX_W, store.units())} · ${formatDays(cum.at(-1))}${slow}${rp.blocked ? " · blocked" : ""}`;
  const pillStyle = new PIXI.TextStyle({ fontFamily: UI_FONT, fontSize: fs, fill: 0xffffff, fontWeight: "600" });
  const ptxt = new PIXI.Text(label, pillStyle);
  const ph = fs * 2.1, pw = ptxt.width + fs * 2.8;
  const px = end.x - pw / 2, py = end.y - pinR - ph - fs * 0.6;
  const pad = fs * 0.4;
  const hitsPill = (x, y, w, h) => x < px + pw + pad && x + w > px - pad && y < py + ph + pad && y + h > py - pad;
  const nearPin = (p) => rp.marks.some(idx => Math.hypot(p.x - raw[idx].x, p.y - raw[idx].y) < pinR * 1.6);
  let lastBadge = null;
  for (const { n, p } of dayPts) {
    if (lastBadge && Math.hypot(p.x - lastBadge.x, p.y - lastBadge.y) < fs * 4) continue; // keep it uncluttered
    const txt = new PIXI.Text(`D${n}`, badgeStyle);
    const bw = txt.width + fs * 0.9, bh = fs * 1.35;
    const bx = p.x - bw / 2, by = p.y - dotR - bh - fs * 0.3;
    if (hitsPill(bx, by, bw, bh) || nearPin(p)) { txt.destroy(); continue; }
    lastBadge = p;
    const bg = new PIXI.Graphics();
    bg.beginFill(0x14110f, 0.78); bg.drawRoundedRect(bx, by, bw, bh, bh / 2); bg.endFill();
    txt.anchor.set(0.5); txt.position.set(p.x, by + bh / 2);
    L.routes.addChild(bg, txt);
  }

  // numbered stop pins
  const pinStyle = new PIXI.TextStyle({ fontFamily: UI_FONT, fontSize: pinR * 1.05, fill: 0x1e1a17, fontWeight: "700" });
  rp.marks.forEach((idx, n) => {
    const p = raw[idx];
    const sh = new PIXI.Graphics();
    for (const [k, a] of [[1.3, 0.06], [1.17, 0.09], [1.06, 0.14]]) { sh.beginFill(0x000000, a); sh.drawCircle(p.x, p.y + pinR * 0.15, pinR * k); sh.endFill(); }
    const pin = new PIXI.Graphics();
    pin.beginFill(0xffffff, 1); pin.drawCircle(p.x, p.y, pinR); pin.endFill();
    const txt = new PIXI.Text(String(n + 1), pinStyle);
    txt.anchor.set(0.5); txt.position.set(p.x, p.y + 0.5);
    L.routes.addChild(sh, pin, txt);
  });

  // glass pill with distance and time, above the destination
  const pshadow = new PIXI.Graphics();
  for (const [g2, a] of [[fs * 0.5, 0.08], [fs * 0.25, 0.14]]) { pshadow.beginFill(0x000000, a); pshadow.drawRoundedRect(px - g2, py + fs * 0.25 - g2 * 0.5, pw + g2 * 2, ph + g2, (ph + g2) / 2); pshadow.endFill(); }
  const pill = new PIXI.Graphics();
  pill.beginFill(0x14110f, 0.8); pill.drawRoundedRect(px, py, pw, ph, ph / 2); pill.endFill();
  pill.beginFill(rp.blocked ? 0xd9603f : 0xe0b04a, 1); pill.drawCircle(px + fs * 1.05, py + ph / 2, fs * 0.32); pill.endFill();
  ptxt.anchor.set(0, 0.5); ptxt.position.set(px + fs * 1.75, py + ph / 2);
  L.routes.addChild(pshadow, pill, ptxt);
}

// ---------------------------------------------------------------- brush cursor / flash
function drawCursor() {
  clear(L.cursor);
  if (!state.cursor) return;
  const g = new PIXI.Graphics();
  g.lineStyle({ width: 3, color: PALETTE.ember, alpha: 0.95 });
  for (const h of state.cursor) {
    const poly = hexCorners(h.col, h.row).map(p => T.toCanvas(p.x, p.y));
    g.drawPolygon(flat(poly));
  }
  L.cursor.addChild(g);
}

export function setCursor(hexes) { state.cursor = hexes; if (root) drawCursor(); }

function drawFlash() {
  clear(L.flash);
  if (!state.flash?.size) return;
  const g = new PIXI.Graphics();
  g.lineStyle({ width: 4, color: 0xffd34d, alpha: 1 });
  for (const h of visible) if (state.flash.has(h.k)) g.drawPolygon(flat(h.poly));
  L.flash.addChild(g);
}

export function flash(keys, ms = 12000) {
  state.flash = new Set(keys);
  if (root) drawFlash();
  setTimeout(() => { state.flash = null; if (root) drawFlash(); }, ms);
}

export function setEditing(on) {
  state.editing = on;
  if (root) { drawTerrain(); drawGrid(); }
}

export function onData(what) {
  if (!root) return;
  switch (what) {
    case "fog": case "gmPreview": case "seaVisible": drawFog(); break;
    case "terrainAuto": case "terrainOverrides": drawFog(); drawTerrain(); drawReach(); drawRoutes(); break;
    case "roads": drawTerrain(); drawReach(); drawRoutes(); break;
    case "travel": drawReach(); drawRoutes(); break;
    case "units": case "weather": case "animateRoute": drawRoutes(); break;
    case "showGrid": drawGrid(); break;
    case "routes": drawRoutes(); break;
    case "sea": case "ports": case "voyage": drawSea(); break;
    case "journey": case "lastDay": case "initialized": case "defaultsVersion": break; // nothing on the map changes
    default: redrawAll();
  }
}

// ---------------------------------------------------------------- sea: ports and voyages
const dockCanvas = (k) => { const { col, row } = parseKey(k); const w = hexCenter(col, row); return T.toCanvas(w.x, w.y); };
const portRadius = () => Math.max(12, (HEX_W / T.kmPerPx) * 0.3);

/** The ship icons to draw: one per known port, on every map. */
function portIcons() {
  return knownPorts().map(p => ({ c: dockCanvas(p.dock), port: p.key }));
}

/** Which port's ship icon is under this canvas point (its land hex key), if any. */
export function portAtPoint(p) {
  if (!root) return null;
  const r = portRadius() * 1.25;
  for (const ic of portIcons()) {
    if (Math.hypot(p.x - ic.c.x, p.y - ic.c.y) <= r) return ic.port;
  }
  return null;
}

function drawShip(g, c, r, { fill = 0x14110f, ink = 0xffffff, alpha = 0.88 } = {}) {
  for (const [k, a] of [[1.3, 0.06], [1.15, 0.1]]) { g.beginFill(0x000000, a); g.drawCircle(c.x, c.y + r * 0.12, r * k); g.endFill(); }
  g.lineStyle({ width: Math.max(1, r * 0.08), color: 0xffffff, alpha: 0.6 });
  g.beginFill(fill, alpha); g.drawCircle(c.x, c.y, r); g.endFill();
  g.lineStyle(0);
  // sail
  g.beginFill(ink, 1);
  g.drawPolygon([c.x - r * 0.05, c.y - r * 0.62, c.x - r * 0.05, c.y + r * 0.12, c.x - r * 0.5, c.y + r * 0.12]);
  g.drawPolygon([c.x + r * 0.08, c.y - r * 0.5, c.x + r * 0.08, c.y + r * 0.12, c.x + r * 0.45, c.y + r * 0.12]);
  // hull
  g.drawPolygon([c.x - r * 0.62, c.y + r * 0.22, c.x + r * 0.62, c.y + r * 0.22, c.x + r * 0.38, c.y + r * 0.52, c.x - r * 0.38, c.y + r * 0.52]);
  g.endFill();
}

function drawSea() {
  if (!L.sea) return;
  clear(L.sea);
  const r = portRadius();
  const hexPx = HEX_W / T.kmPerPx;
  const v = store.voyage();
  // the sea route: the voyage under way, or the plan being looked at in the harbour
  let path = null, ghost = false;
  if (v.status !== "idle" && v.path?.length) path = v.path.slice(Math.max(0, v.idx));
  else {
    const plan = getPlan();
    const q = plan?.from && plan?.to ? quote(plan.from, plan.to, plan.vessel ?? "cog") : null;
    if (q?.path) { path = q.path; ghost = true; }
  }
  if (path?.length > 1) {
    const pts = chaikin(path.map(dockCanvas), 3);
    const w = Math.max(2, hexPx * 0.07);
    const g = new PIXI.Graphics();
    for (const [k, a] of [[3, 0.08], [2, 0.12]]) {
      g.lineStyle({ width: w * k, color: 0x0b2233, alpha: a, cap: "round", join: "round" });
      g.moveTo(pts[0].x, pts[0].y); for (const p of pts.slice(1)) g.lineTo(p.x, p.y);
    }
    // dotted wake
    const CL = arcLengths(pts), total = CL.at(-1);
    const gap = Math.max(10, hexPx * 0.28);
    g.lineStyle(0);
    for (let d = 0; d < total; d += gap) {
      const p = pointAt(pts, CL, d);
      g.beginFill(0xdff3ff, ghost ? 0.75 : 0.95); g.drawCircle(p.x, p.y, w * 0.75); g.endFill();
    }
    L.sea.addChild(g);
  }
  // ship icons at every known port
  const g = new PIXI.Graphics();
  for (const ic of portIcons()) drawShip(g, ic.c, r);
  // the party's ship, out at sea
  if (v.status !== "idle" && v.path?.length) {
    const here = v.path[Math.min(v.idx, v.path.length - 1)];
    drawShip(g, dockCanvas(here), r * 0.9, { fill: 0x9c5a3c, alpha: 0.95 });
  }
  L.sea.addChild(g);
}
