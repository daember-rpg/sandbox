/**
 * Cartographer tools (GM): place markers, draw rivers and roads, paint and heal corruption, erase.
 * Like the Sandbox brush, pointer events are taken in the capture phase and only LEFT clicks on
 * the canvas are swallowed while a tool is on — panning and zooming keep working.
 * Players: clicking a revealed place opens what it is linked to.
 */
import { MODULE_ID } from "./constants.js";
import { atlasOf, saveAtlas, newId, toUV, fromUV, mapRect, simplify, strokeDistance, STROKE, MASK_LONG, FLAG, today, corruptionReach, grownMask, worldOf, reachToCover, wardsOf, LORD_DEFAULTS, lordFade, lordDaysLeft, domainContains, domainCenter, domainInfoSync, preloadDomains } from "./atlas.js";
import { mapTexture, landMask } from "./seasons.js";
import { placeAt, nudge, openPlace, drawPlaces, refreshZoom, editing, view as placesView, setSelected, isText, PLACE_TYPES, ZOOMS, lordAt, nudgeLord, openLord, wardAt, nudgeWard, WARD_KINDS } from "./atlas-places.js";

export const carto = {
  tool: null,            // place | river | road | corrupt | heal | erase | area | lords | ward
  lordId: null,          // the lord whose domain the Lords tool paints
  placeType: "city",
  width: 2,              // stroke width 1–3
  brush: 60,             // corruption brush radius, screen pixels
  strength: 0.5
};
const listeners = new Set();
export const onCartoChange = (fn) => listeners.add(fn);
const emit = () => { for (const fn of listeners) fn(carto); };

const view = () => canvas?.app?.view ?? canvas?.app?.canvas;
const onCanvas = (e) => canvas?.ready && e.target === view();
const cpt = (e) => canvas.canvasCoordinatesFromClient({ x: e.clientX, y: e.clientY });
const swallow = (e) => { e.stopPropagation(); e.stopImmediatePropagation(); e.preventDefault(); };
const px = (n) => n / canvas.stage.scale.x;      // screen pixels → canvas units

/* ---------------------------------------------------------------- undo */
const undo = [];
async function save(mutator) {
  undo.push(JSON.stringify(atlasOf()));
  if (undo.length > 25) undo.shift();
  emit();
  return saveAtlas(mutator);
}
export async function undoLast() {
  const last = undo.pop();
  if (!last) return ui.notifications.info("Nothing to undo.");
  emit();
  await saveAtlas(() => JSON.parse(last));
  maskFromAtlas();
}
export const canUndo = () => undo.length > 0;

/* ---------------------------------------------------------------- tool switching */
export function setCartoTool(name) {
  if (name && !game.user.isGM) return;
  if (name !== "place" && selection.size) { selection = new Set(); setSelected(selection); }
  if (carto.tool === "corrupt" || carto.tool === "heal" || carto.tool === "lords") hideBrush();
  carto.tool = name;
  editing.on = name === "place" || name === "erase";
  refreshZoom();
  drawAreas();
  if (name === "corrupt" || name === "heal") maskFromAtlas();
  if (name === "heal") preloadDomains(atlasOf().lords.map(l => l.domain));
  if (name !== "lords" && name !== "ward") closeAreaHud();
  if (name !== "lords") clearAreaOverlays();
  if (name === "lords") refreshAreaOverlays();
  clearPreview();
  emit();
}

/* ---------------------------------------------------------------- previews in the interface layer */
let preview = null;
function previewG() {
  if (preview && !preview.destroyed) return preview;
  preview = new PIXI.Graphics(); preview.eventMode = "none"; preview.zIndex = 1000;
  canvas.interface.addChild(preview);
  return preview;
}
function clearPreview() { if (preview && !preview.destroyed) preview.destroy(); preview = null; }

/* ---------------------------------------------------------------- places */
const PLACE_FIELDS = (p) => {
  const types = Object.entries(PLACE_TYPES).map(([k, t]) => `<option value="${k}" ${k === p.type ? "selected" : ""}>${t.label}</option>`).join("");
  const zooms = Object.entries(ZOOMS).map(([k, l]) => `<option value="${k}" ${Number(k) === (p.zoom ?? PLACE_TYPES[p.type]?.zoom ?? 0) ? "selected" : ""}>${l}</option>`).join("");
  const sizes = [[1, "Small"], [2, "Normal"], [3, "Large"]].map(([v, l]) => `<option value="${v}" ${v === (p.size ?? 2) ? "selected" : ""}>${l}</option>`).join("");
  const esc = (s) => foundry.utils.escapeHTML?.(String(s ?? "")) ?? String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  return `<div class="ts-place-form">
    <label>Name <input type="text" name="name" value="${esc(p.name)}" placeholder="e.g. Isgard" autofocus></label>
    <div class="ts-row2">
      <label>Type <select name="type">${types}</select></label>
      <label>Size <select name="size">${sizes}</select></label>
    </div>
    <label>Shown <select name="zoom">${zooms}</select></label>
    <label class="ts-check"><input type="checkbox" name="revealed" ${p.revealed ? "checked" : ""}> Players can see it</label>
    <label>Linked to <input type="text" name="link" value="${esc(p.link)}" placeholder="Drop a journal, page or actor here"></label>
    <div class="ts-row2 ts-textonly">
      <label>Angle <input type="number" name="angle" value="${p.angle ?? 0}" min="-90" max="90" step="5"></label>
      <label>Curve <input type="range" name="curve" value="${p.curve ?? 0}" min="-100" max="100" step="5"></label>
    </div>
    <div class="ts-row2 ts-markeronly">
      <label class="ts-check"><input type="checkbox" name="ward" ${p.ward ? "checked" : ""}> Ward — holds the corruption back</label>
      <label>Radius (km) <input type="number" name="wardKm" value="${p.wardKm ?? 30}" min="5" max="400" step="5"></label>
    </div>
    ${p.ward ? `<label class="ts-check ts-markeronly"><input type="checkbox" name="wardBroken" ${p.wardBroken ? "checked" : ""}> The ward has fallen</label>` : ""}
    <label class="ts-check"><input type="checkbox" name="journal" ${p.link ? "disabled" : ""}> ${p.link ? "Already linked" : "Create a journal entry for it"}</label>
  </div>`;
};
function dropUuid(input) {
  input.addEventListener("dragover", (e) => e.preventDefault());
  input.addEventListener("drop", (e) => {
    e.preventDefault();
    try {
      const d = JSON.parse(e.dataTransfer.getData("text/plain"));
      if (d?.uuid) input.value = d.uuid;
      else if (d?.type && d?.id) input.value = `${d.type}.${d.id}`;
    } catch {}
  });
}
async function placeDialog(p, isNew) {
  const buttons = [{ action: "save", label: isNew ? "Add place" : "Save", icon: "fa-solid fa-check", default: true,
    callback: (_e, b) => {
      const f = b.form.elements;
      return { name: f.name.value.trim(), type: f.type.value, size: Number(f.size.value), zoom: Number(f.zoom.value),
        revealed: f.revealed.checked, link: f.link.value.trim() || null, angle: Number(f.angle.value) || 0, curve: Number(f.curve.value) || 0,
        ward: !!f.ward?.checked, wardKm: Number(f.wardKm?.value) || 30, wardBroken: !!f.wardBroken?.checked,
        _journal: f.journal.checked && !f.journal.disabled };
    } }];
  if (!isNew) buttons.push({ action: "delete", label: "Delete", icon: "fa-solid fa-trash", callback: () => "delete" });
  return foundry.applications.api.DialogV2.wait({
    window: { title: isNew ? "New place" : (p.name || "Place"), icon: "fa-solid fa-location-dot" },
    classes: ["tarlan-sandbox", "embermark", "ts-place-dialog"],
    content: PLACE_FIELDS(p), buttons, rejectClose: false,
    render: (_e, dialog) => {
      const root = dialog.element ?? dialog;
      const el = root.querySelector?.('input[name="link"]'); if (el) dropUuid(el);
      // angle and curve only matter for names written on the map
      const sel = root.querySelector?.('select[name="type"]'), box = root.querySelector?.(".ts-textonly");
      const marks = root.querySelectorAll?.(".ts-markeronly") ?? [];
      const sync = () => { if (box) box.style.display = isText(sel.value) ? "" : "none"; for (const m of marks) m.style.display = isText(sel.value) ? "none" : ""; };
      sel?.addEventListener("change", sync); sync();
    }
  }).catch(() => null);
}
async function createPlace(pt) {
  const { u, v } = toUV(pt);
  if (u < 0 || v < 0 || u > 1 || v > 1) return;
  const draft = { type: carto.placeType, size: 2, revealed: false };
  const res = await placeDialog(draft, true);
  if (!res || res === "delete") return;
  if (!res.name && isText(res.type)) return;
  carto.placeType = res.type;
  const place = { id: newId(), u: +u.toFixed(5), v: +v.toFixed(5), ...res };
  await withJournal(place);
  await save(a => { a.places.push(place); });
}
async function editPlace(place) {
  if (locked("places")) return;
  const res = await placeDialog(place, false);
  if (!res) return;
  const next = res === "delete" ? null : { ...place, ...res };
  if (next) await withJournal(next);
  await save(a => {
    const i = a.places.findIndex(q => q.id === place.id);
    if (i < 0) return;
    if (!next) a.places.splice(i, 1); else a.places[i] = next;
  });
  if (next) syncJournal(next);
}

/* ---------------------------------------------------------------- journals for places */
/** Make a journal entry for a place (in a "Places — <scene>" folder) and link it. */
async function withJournal(place) {
  const want = place._journal; delete place._journal;
  if (!want || place.link) return;
  const fname = `Places — ${canvas.scene.name}`;
  let folder = game.folders.find(f => f.type === "JournalEntry" && f.name === fname);
  folder ??= await Folder.create({ name: fname, type: "JournalEntry", color: "#7a3f26" });
  const typeLabel = PLACE_TYPES[place.type]?.label ?? "Place";
  const entry = await JournalEntry.create({
    name: place.name || typeLabel, folder: folder.id,
    ownership: { default: place.revealed ? CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER : CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE },
    flags: { [MODULE_ID]: { place: place.id } },
    pages: [{ name: place.name || typeLabel, type: "text", text: { content: `<h2>${place.name ?? ""}</h2><p><em>${typeLabel}</em></p><p></p>` } }]
  });
  place.link = entry.uuid;
}
/** A journal the Cartographer made follows its place: players can read it once the place is revealed. */
export async function syncJournal(place) {
  if (!place?.link) return;
  const doc = await fromUuid(place.link).catch(() => null);
  if (!doc || doc.documentName !== "JournalEntry" || doc.getFlag(MODULE_ID, "place") !== place.id) return;
  const lvl = place.revealed ? CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER : CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE;
  if ((doc.ownership?.default ?? 0) !== lvl) await doc.update({ "ownership.default": lvl });
}

/* ---------------------------------------------------------------- locks, selection, player view */
function locked(layer) {
  if (!atlasOf().locked?.[layer]) return false;
  ui.notifications.warn(`The ${layer} layer is locked.`);
  return true;
}
let selection = new Set();
function select(ids) { selection = new Set(ids); setSelected(selection); emit(); }
export const selectedCount = () => selection.size;
export function togglePlayerView() { placesView.asPlayer = !placesView.asPlayer; drawPlaces(); emit(); }
export async function toggleLock(layer) { await save(a => { a.locked = { ...(a.locked ?? {}), [layer]: !a.locked?.[layer] }; }); }
export async function setOpacity(layer, v) { await saveAtlas(a => { a.opacity = { ...(a.opacity ?? {}), [layer]: v }; }); }
export async function revealPlaces(ids, revealed) {
  const set = new Set(ids);
  await save(a => { for (const p of a.places) if (set.has(p.id)) p.revealed = revealed; });
  for (const p of atlasOf().places) if (set.has(p.id)) syncJournal(p);
}
async function deleteSelected() {
  if (!selection.size || locked("places")) return;
  const ids = new Set(selection);
  await save(a => { a.places = a.places.filter(p => !ids.has(p.id)); });
  select([]);
}

/* ---------------------------------------------------------------- corruption mask */
let mask = null, maskCtx = null, brushSprite = null, ring = null, dirty = false;
function maskSize() { const r = mapRect(); const k = MASK_LONG / Math.max(r.width, r.height); return [Math.round(r.width * k), Math.round(r.height * k)]; }
let reachBaked = 0;      // how much spread was folded into the brush mask (saved as 0 on the next stroke)
const paintingDomain = () => carto.tool === "lords";
function maskFromAtlas() {
  const [w, h] = maskSize();
  mask = document.createElement("canvas"); mask.width = w; mask.height = h;
  maskCtx = mask.getContext("2d", { willReadFrequently: true });
  const a = atlasOf(), reach = corruptionReach(a);
  reachBaked = 0;
  if (paintingDomain()) {
    // the Lords tool paints the selected lord's domain
    const src = a.lords.find(l => l.id === carto.lordId)?.domain;
    if (src) { const img = new Image(); img.onload = () => { maskCtx.drawImage(img, 0, 0, w, h); updateBrushSprite(); }; img.src = src; }
    return;
  }
  if (!a.corruption) return;
  if (reach > 0) {
    // the corruption has spread: paint (or heal) over what the map shows now, not the old outline
    landMask().catch(() => null).then(li => grownMask(a.corruption, reach, li)).then(g => { if (g) { greyToAlpha(g, maskCtx, w, h); reachBaked = reach; updateBrushSprite(); } });
  } else {
    const img = new Image(); img.onload = () => { maskCtx.drawImage(img, 0, 0, w, h); updateBrushSprite(); }; img.src = a.corruption;
  }
}
/** Grey density canvas → white strokes with alpha, the way masks are stored. */
function greyToAlpha(src, ctx, w, h) {
  const t = document.createElement("canvas"); t.width = w; t.height = h;
  const tx = t.getContext("2d", { willReadFrequently: true }); tx.drawImage(src, 0, 0, w, h);
  const id = tx.getImageData(0, 0, w, h), d = id.data;
  for (let i = 0; i < d.length; i += 4) { d[i + 3] = d[i]; d[i] = d[i + 1] = d[i + 2] = 255; }
  ctx.clearRect(0, 0, w, h); ctx.putImageData(id, 0, 0);
}
function updateBrushSprite() {
  if (!brushSprite || brushSprite.destroyed) return;
  brushSprite.texture.baseTexture.update();
}
function showBrushSprite() {
  if (brushSprite && !brushSprite.destroyed) return;
  const r = mapRect();
  brushSprite = new PIXI.Sprite(PIXI.Texture.from(mask));
  brushSprite.position.set(r.x, r.y); brushSprite.width = r.width; brushSprite.height = r.height;
  brushSprite.tint = paintingDomain() ? 0xa3201f : 0x1c0f18; brushSprite.alpha = paintingDomain() ? 0.42 : 0.6; brushSprite.eventMode = "none"; brushSprite.zIndex = 900;
  canvas.interface.addChild(brushSprite);
}
function hideBrush() {
  if (brushSprite && !brushSprite.destroyed) { brushSprite.texture.destroy(true); brushSprite.destroy(); }
  brushSprite = null;
  if (ring && !ring.destroyed) ring.destroy(); ring = null;
}
function drawRing(pt) {
  if (!ring || ring.destroyed) { ring = new PIXI.Graphics(); ring.eventMode = "none"; ring.zIndex = 1001; canvas.interface.addChild(ring); }
  ring.clear();
  const col = carto.tool === "heal" ? 0x8fcf7a : paintingDomain() ? 0xd8483c : 0xb3402a;
  ring.lineStyle({ width: px(2), color: 0x000000, alpha: 0.5 }).drawCircle(pt.x, pt.y, px(carto.brush) + px(1));
  ring.lineStyle({ width: px(1.5), color: col, alpha: 0.95 }).drawCircle(pt.x, pt.y, px(carto.brush));
}
let lastDab = null;
function dab(pt) {
  const r = mapRect(), [w] = maskSize();
  const x = (pt.x - r.x) / r.width * mask.width, y = (pt.y - r.y) / r.height * mask.height;
  const rad = Math.max(2, px(carto.brush) / r.width * w);
  const g = maskCtx.createRadialGradient(x, y, 0, x, y, rad);
  const a = paintingDomain() ? 1 : Math.min(1, carto.strength * 0.35);
  g.addColorStop(0, `rgba(255,255,255,${a})`); g.addColorStop(paintingDomain() ? 0.8 : 0.6, `rgba(255,255,255,${paintingDomain() ? 1 : a * 0.6})`); g.addColorStop(1, "rgba(255,255,255,0)");
  const erase = carto.tool === "heal" || (paintingDomain() && eraseStroke);
  maskCtx.globalCompositeOperation = erase ? "destination-out" : "source-over";
  maskCtx.fillStyle = g; maskCtx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  strokeDabs.push([x / mask.width, y / mask.height, rad / mask.width, a, erase]);
  dirty = true;
}
let strokeDabs = [];    // this stroke's dabs in 0–1 map units, replayed on the world map
let eraseStroke = false; // Alt held while painting a domain: rub it out
function dabAlong(pt) {
  if (!lastDab) { dab(pt); lastDab = pt; return; }
  const step = px(carto.brush) * 0.3, d = Math.hypot(pt.x - lastDab.x, pt.y - lastDab.y);
  if (d < step) return;
  const n = Math.ceil(d / step);
  for (let i = 1; i <= n; i++) dab({ x: lastDab.x + (pt.x - lastDab.x) * i / n, y: lastDab.y + (pt.y - lastDab.y) * i / n });
  lastDab = pt;
}
function maskIsEmpty() {
  const s = 64, c = document.createElement("canvas"); c.width = s; c.height = s;
  const x = c.getContext("2d"); x.drawImage(mask, 0, 0, s, s);
  const d = x.getImageData(0, 0, s, s).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 2) return false;
  return true;
}
async function commitMask() {
  if (!dirty) return;
  dirty = false;
  const dabs = strokeDabs; strokeDabs = [];
  const url = maskIsEmpty() ? null : mask.toDataURL("image/png");
  if (paintingDomain()) {
    const id = carto.lordId;
    const heart = url ? await domainCenter(url) : null;
    await save(a => {
      const l = a.lords.find(q => q.id === id); if (!l) return;
      if (!l.domain && url) l.day0 = today();
      l.domain = url;
      if (heart && !Number.isFinite(l.u)) { l.u = +heart.u.toFixed(5); l.v = +heart.v.toFixed(5); }
    });
    return;
  }
  const baked = reachBaked; reachBaked = 0;
  // healing also rubs the blight areas out under the brush (most corruption lives there now)
  const healed = carto.tool === "heal" && dabs.length ? await healAreas(dabs) : null;
  await save(a => {
    a.corruption = url;
    if (healed) {
      for (const l of a.lords) if (l.id in healed) l.domain = healed[l.id];
      a.lords = a.lords.filter(l => l.domain || l.actor);   // an area healed away entirely disappears (unless it has a lord)
    }
    if (baked > 0) {
      // the spread so far is now part of the painting; a running spread carries on from here
      a.reach = 0;
      if (a.spread?.r1 !== undefined) a.spread = { ...a.spread, r0: 0, r1: Math.max(0, a.spread.r1 - baked), day0: today() };
    }
  });
  await paintWorld(dabs);
}

/**
 * Areas and the world are one land: what is painted on an area map is painted on the world map
 * too (over the rectangle the area covers), so every other area of that region shows it.
 */
async function paintWorld(dabs, clearRect = false) {
  const w = worldOf();
  if (!w || (!dabs.length && !clearRect)) return;
  const ws = w.scene, A = w.area;
  const aspect = (ws.width && ws.height) ? ws.width / ws.height : 4 / 3;
  const W = aspect >= 1 ? MASK_LONG : Math.round(MASK_LONG * aspect), H = aspect >= 1 ? Math.round(MASK_LONG / aspect) : MASK_LONG;
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d", { willReadFrequently: true });
  const wr = corruptionReach(w.atlas);
  let folded = 0;
  if (w.atlas.corruption) {
    if (wr > 0) { const g = await grownMask(w.atlas.corruption, wr, await landMask(ws).catch(() => null)); if (g) { greyToAlpha(g, x, W, H); folded = wr; } }
    else { const img = new Image(); img.src = w.atlas.corruption; await img.decode(); x.drawImage(img, 0, 0, W, H); }
  }
  const sx = A.u1 - A.u0, sy = A.v1 - A.v0;
  if (clearRect) x.clearRect(A.u0 * W, A.v0 * H, sx * W, sy * H);
  for (const [u, v, r, a, heal] of dabs) {
    const px0 = (A.u0 + u * sx) * W, py0 = (A.v0 + v * sy) * H, rad = Math.max(1, r * sx * W);
    const g = x.createRadialGradient(px0, py0, 0, px0, py0, rad);
    g.addColorStop(0, `rgba(255,255,255,${a})`); g.addColorStop(0.6, `rgba(255,255,255,${a * 0.6})`); g.addColorStop(1, "rgba(255,255,255,0)");
    x.globalCompositeOperation = heal ? "destination-out" : "source-over";
    x.fillStyle = g; x.fillRect(px0 - rad, py0 - rad, rad * 2, rad * 2);
  }
  x.globalCompositeOperation = "source-over";
  const url = c.toDataURL("image/png");
  await saveAtlas(a => {
    a.corruption = url;
    if (folded > 0) { a.reach = 0; if (a.spread?.r1 !== undefined) a.spread = { ...a.spread, r0: 0, r1: Math.max(0, a.spread.r1 - folded), day0: today() }; }
  }, ws);
}

export async function clearCorruption() {
  await save(a => { a.corruption = null; a.reach = 0; a.spread = null; a.lords = a.lords.filter(l => l.actor).map(l => ({ ...l, domain: null })); });
  await paintWorld([], true);
  maskFromAtlas();
}
export async function setPower(v) { await saveAtlas(a => { a.power = v; }); }
export async function toggleLayer(layer) { await save(a => { a.hidden[layer] = !a.hidden[layer]; }); }

/* ---------------------------------------------------------------- strokes */
let drawing = null;   // { kind, pts: [x,y…] canvas units }
function drawStrokePreview() {
  const g = previewG(); g.clear();
  const r = mapRect();
  const w = (STROKE[drawing.kind].widths[carto.width - 1]) * r.width;
  const col = drawing.kind === "river" ? 0x3f7f8f : 0x6b4528;
  g.lineStyle({ width: Math.max(px(2), w * (drawing.kind === "river" ? 1.6 : 1)), color: col, alpha: 0.9, cap: PIXI.LINE_CAP.ROUND, join: PIXI.LINE_JOIN.ROUND });
  const p = drawing.pts; g.moveTo(p[0], p[1]);
  for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]);
}
async function commitStroke() {
  const d = drawing; drawing = null; clearPreview();
  if (!d || d.pts.length < 4) return;
  const r = mapRect();
  const uv = [];
  for (let i = 0; i < d.pts.length; i += 2) uv.push((d.pts[i] - r.x) / r.width, (d.pts[i + 1] - r.y) / r.height);
  const pts = simplify(uv, px(1.5) / r.width).map(n => +n.toFixed(5));
  if (pts.length < 4) return;
  await save(a => { a.strokes.push({ id: newId(), kind: d.kind, w: carto.width, pts }); });
}
function nearestStroke(pt, kinds) {
  let best = null, bd = px(14);
  for (const s of atlasOf().strokes) {
    if (kinds && !kinds.includes(s.kind)) continue;
    const d = strokeDistance(s, pt);
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}
async function removeStroke(s) { await save(a => { a.strokes = a.strokes.filter(q => q.id !== s.id); }); }

/* ---------------------------------------------------------------- pointer handling */
let dragPlace = null;   // { place, start, moved }
let areaDrag = null;    // { start, end, hit }
let dragLord = null;    // { lord, start, moved }
let dragWard = null;    // { ward, start, moved, client }
let areaStroke = null;  // { target (area id | null = new), start, moved, client }

export function registerCartoInput() {
  window.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !onCanvas(e)) return;
    const pt = cpt(e);
    if (!carto.tool) {
      // anyone: a click on a linked place opens it
      const lord = lordAt(pt);
      if (lord?.actor) { swallow(e); openLord(lord); return; }
      const ward = wardAt(pt);
      if (ward?.item) { swallow(e); fromUuid(ward.item).then(d => d?.sheet?.render(true)).catch(() => {}); return; }
      const place = placeAt(pt);
      if (place?.link) { swallow(e); openPlace(place); }
      return;
    }
    if (!game.user.isGM) return;
    swallow(e);
    switch (carto.tool) {
      case "place": {
        if (locked("places")) break;
        const place = placeAt(pt);
        if (place && e.shiftKey) { const s2 = new Set(selection); s2.has(place.id) ? s2.delete(place.id) : s2.add(place.id); select(s2); break; }
        if (place) {
          // drag a selected place → the whole selection moves; Alt-drag → duplicate
          const group = selection.has(place.id) ? [...selection] : [place.id];
          const all = atlasOf().places, start = {};
          for (const id of group) { const q = all.find(x => x.id === id); if (q) start[id] = { u: q.u, v: q.v }; }
          dragPlace = { place, start: pt, moved: false, group, origin: start, copy: e.altKey };
        } else if (selection.size) select([]);
        else createPlace(pt);
        break;
      }
      case "river": case "road": {
        if (locked(carto.tool === "river" ? "rivers" : "roads")) break;
        if (e.altKey) { const s = nearestStroke(pt, [carto.tool]); if (s) removeStroke(s); break; }
        drawing = { kind: carto.tool, pts: [pt.x, pt.y] };
        drawStrokePreview();
        break;
      }
      case "corrupt": case "heal": {
        if (locked("corruption")) break;
        if (!mask) maskFromAtlas();
        showBrushSprite(); lastDab = null; dabAlong(pt); updateBrushSprite();
        painting = true;
        break;
      }
      case "area": {
        areaDrag = { start: pt, end: pt, hit: areaAt(pt) };
        break;
      }
      case "ward": {
        closeAreaHud();
        const w = wardAt(pt);
        if (w) { dragWard = { ward: w, start: pt, moved: false, client: { x: e.clientX, y: e.clientY } }; break; }
        createWard(pt, { x: e.clientX, y: e.clientY });
        break;
      }
      case "lords": {
        // blight areas: drag to paint (inside an area = it grows, outside = a new area), click an area to open it
        closeAreaHud();
        const lord = lordAt(pt);
        if (lord) { dragLord = { lord, start: pt, moved: false }; break; }
        const { u, v } = toUV(pt);
        const hit = blightAt(u, v);
        if (e.altKey && !hit) break;
        carto.lordId = hit?.id ?? null;
        freshMask(hit?.domain);
        eraseStroke = e.altKey;
        areaStroke = { target: hit?.id ?? null, start: pt, moved: false, client: { x: e.clientX, y: e.clientY } };
        painting = true;
        break;
      }
      case "erase": {
        const place = placeAt(pt);
        if (place) { if (!locked("places")) save(a => { a.places = a.places.filter(q => q.id !== place.id); }); break; }
        const s = nearestStroke(pt);
        if (s && !locked(s.kind === "road" ? "roads" : "rivers")) removeStroke(s);
        break;
      }
    }
  }, { capture: true });

  window.addEventListener("pointermove", (e) => {
    if (!carto.tool || !canvas?.ready || !game.user.isGM) return;
    const pt = cpt(e);
    if (dragWard) {
      if (!dragWard.moved && Math.hypot(pt.x - dragWard.start.x, pt.y - dragWard.start.y) > px(5)) dragWard.moved = true;
      if (dragWard.moved) nudgeWard(dragWard.ward.id, pt);
      return;
    }
    if (dragLord) {
      if (!dragLord.moved && Math.hypot(pt.x - dragLord.start.x, pt.y - dragLord.start.y) > px(5)) dragLord.moved = true;
      if (dragLord.moved) nudgeLord(dragLord.lord.id, pt);
      return;
    }
    if (areaStroke) {
      drawRing(pt);
      if (!areaStroke.moved) {
        if (Math.hypot(pt.x - areaStroke.start.x, pt.y - areaStroke.start.y) < px(5)) return;
        areaStroke.moved = true; hideBrush(); showBrushSprite(); lastDab = null; dabAlong(areaStroke.start);
      }
      dabAlong(pt); updateBrushSprite();
      return;
    }
    if (carto.tool === "corrupt" || carto.tool === "heal" || paintingDomain()) {
      if (e.target === view() || painting) drawRing(pt);
      if (painting) { dabAlong(pt); updateBrushSprite(); }
      return;
    }
    if (areaDrag) { areaDrag.end = pt; drawAreas(); return; }
    if (dragPlace) {
      if (!dragPlace.moved && Math.hypot(pt.x - dragPlace.start.x, pt.y - dragPlace.start.y) > px(5)) dragPlace.moved = true;
      if (dragPlace.moved) {
        const r = mapRect(), du = (pt.x - dragPlace.start.x) / r.width, dv = (pt.y - dragPlace.start.y) / r.height;
        for (const id of dragPlace.group) { const o = dragPlace.origin[id]; if (o) nudge(id, fromUV(o.u + du, o.v + dv)); }
      }
      return;
    }
    if (drawing) {
      const p = drawing.pts, lx = p[p.length - 2], ly = p[p.length - 1];
      if (Math.hypot(pt.x - lx, pt.y - ly) >= px(4)) { p.push(pt.x, pt.y); drawStrokePreview(); }
    }
  }, { capture: true });

  window.addEventListener("pointerup", (e) => {
    if (e.button !== 0 || !carto.tool) return;
    if (dragWard) {
      const d = dragWard; dragWard = null; swallow(e);
      if (d.moved) { const { u, v } = toUV(cpt(e)); save(a => { const w = a.wards.find(q => q.id === d.ward.id); if (w) { w.u = +u.toFixed(5); w.v = +v.toFixed(5); } }); }
      else openWardHud(d.ward.id, d.client);
      return;
    }
    if (dragLord) {
      const d = dragLord; dragLord = null; swallow(e);
      if (d.moved) { const { u, v } = toUV(cpt(e)); save(a => { const l = a.lords.find(q => q.id === d.lord.id); if (l) { l.u = +u.toFixed(5); l.v = +v.toFixed(5); } }); }
      return;
    }
    if (dragPlace) {
      const d = dragPlace; dragPlace = null; swallow(e);
      if (d.moved) {
        const end = cpt(e), r = mapRect(), du = (end.x - d.start.x) / r.width, dv = (end.y - d.start.y) / r.height;
        save(a => {
          for (const id of d.group) {
            const q = a.places.find(x => x.id === id), o = d.origin[id];
            if (!q || !o) continue;
            if (d.copy) a.places.push({ ...q, id: newId(), u: +(o.u + du).toFixed(5), v: +(o.v + dv).toFixed(5), link: null });
            else { q.u = +(o.u + du).toFixed(5); q.v = +(o.v + dv).toFixed(5); }
          }
        });
      } else editPlace(d.place);
      return;
    }
    if (areaStroke) {
      swallow(e); painting = false; lastDab = null;
      const st = areaStroke; areaStroke = null;
      if (!st.moved) { if (st.target) openAreaHud(st.target, st.client); return; }
      commitArea(st);
      return;
    }
    if (drawing) { swallow(e); commitStroke(); return; }
    if (areaDrag) { swallow(e); const d = areaDrag; areaDrag = null; finishArea(d); return; }
    if (painting) { swallow(e); painting = false; lastDab = null; commitMask(); }
  }, { capture: true });

  window.addEventListener("keydown", (e) => {
    if (!carto.tool || !game.user.isGM) return;
    if (e.target?.closest?.("input, textarea, [contenteditable]")) return;
    if (e.key === "Escape") { drawing = null; clearPreview(); if (selection.size) select([]); else setCartoTool(null); }
    else if ((e.key === "Delete" || e.key === "Backspace") && carto.tool === "place" && selection.size) { e.preventDefault(); e.stopPropagation(); deleteSelected(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); e.stopPropagation(); undoLast(); }
    else if (e.key === "[" || e.key === "]") { carto.brush = Math.max(10, Math.min(300, carto.brush * (e.key === "]" ? 1.2 : 1 / 1.2))); emit(); }
  }, { capture: true });
}
let painting = false;

/** After the map was re-baked (the stroke is now in the image), the brush preview can go. */
export function onAtlasChanged() {
  drawPlaces();
  if (paintingDomain()) { if (!painting) hideBrush(); refreshAreaOverlays(); refreshAreaHud(); return; }
  if (carto.tool === "ward") { refreshAreaHud(); return; }
  if (brushSprite && !painting) { brushSprite.texture.destroy(true); brushSprite.destroy(); brushSprite = null; }
}
export function teardownCarto() { dragWard = null; areaStroke = null; areaOverlay = null; closeAreaHud(); dragLord = null; carto.lordId = null; selection = new Set(); placesView.asPlayer = false; areaDrag = null; areasG = null; drawing = null; dragPlace = null; painting = false; preview = null; brushSprite = null; ring = null; mask = null; carto.tool = null; editing.on = false; }

/* ---------------------------------------------------------------- area maps (world → closer scenes) */
let areasG = null;
function areaAt(pt) {
  const { u, v } = toUV(pt);
  return atlasOf().areas.find(a => u >= a.u0 && u <= a.u1 && v >= a.v0 && v <= a.v1) ?? null;
}
export function drawAreas() {
  if (areasG && !areasG.destroyed) areasG.destroy({ children: true });
  areasG = null;
  if (carto.tool !== "area" || !canvas?.ready) return;
  areasG = new PIXI.Container(); areasG.eventMode = "none"; areasG.zIndex = 950;
  canvas.interface.addChild(areasG);
  const g = new PIXI.Graphics(); areasG.addChild(g);
  const box = (a, col, fill) => {
    const p0 = fromUV(a.u0, a.v0), p1 = fromUV(a.u1, a.v1);
    g.lineStyle({ width: px(2.5), color: 0x000000, alpha: 0.5 }).drawRect(p0.x, p0.y, p1.x - p0.x, p1.y - p0.y);
    g.lineStyle({ width: px(1.5), color: col, alpha: 1 }).beginFill(col, fill).drawRect(p0.x, p0.y, p1.x - p0.x, p1.y - p0.y).endFill();
    return p0;
  };
  for (const a of atlasOf().areas) {
    const p0 = box(a, 0xe8d9b5, 0.08);
    const name = game.scenes.get(a.sceneId)?.name ?? "(missing scene)";
    const t = new PIXI.Text(name, { fontFamily: ["Cinzel", "serif"], fontWeight: "700", fontSize: px(15), fill: 0xf2e4c4, stroke: 0x1a1410, strokeThickness: px(4) });
    t.resolution = 2; t.position.set(p0.x + px(6), p0.y + px(4)); areasG.addChild(t);
  }
  if (areaDrag) {
    const a = rectOf(areaDrag);
    box(a, 0xc8743f, 0.15);
  }
}
function rectOf(d) {
  const a = toUV(d.start), b = toUV(d.end);
  const c = (x) => Math.max(0, Math.min(1, x));
  return { u0: c(Math.min(a.u, b.u)), v0: c(Math.min(a.v, b.v)), u1: c(Math.max(a.u, b.u)), v1: c(Math.max(a.v, b.v)) };
}
async function finishArea(d) {
  const r = rectOf(d);
  const dragged = Math.hypot(d.end.x - d.start.x, d.end.y - d.start.y) > px(12);
  if (!dragged && d.hit) return editArea(d.hit);
  drawAreas();
  if (!dragged) return;
  const sceneId = await pickScene("Which scene shows this area?", null);
  if (!sceneId) return drawAreas();
  await save(a => {
    a.areas = a.areas.filter(x => x.sceneId !== sceneId);
    a.areas.push({ id: newId(), sceneId, ...Object.fromEntries(Object.entries(r).map(([k, v]) => [k, +v.toFixed(5)])) });
  });
  // the area must not itself point back at this map
  const other = game.scenes.get(sceneId);
  if (other?.getFlag(MODULE_ID, FLAG)?.areas?.some(x => x.sceneId === canvas.scene.id)) ui.notifications.warn("That scene also lists this one as its area — remove that link there.");
  ui.notifications.info(`${other?.name}: it now shows this map's corruption over the area you marked.`);
  drawAreas();
}
async function pickScene(title, current, extra = []) {
  const opts = game.scenes.filter(s => s.id !== canvas.scene.id)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(s => `<option value="${s.id}" ${s.id === current ? "selected" : ""}>${foundry.utils.escapeHTML?.(s.name) ?? s.name}</option>`).join("");
  return foundry.applications.api.DialogV2.wait({
    window: { title, icon: "fa-solid fa-map" }, classes: ["tarlan-sandbox", "embermark", "ts-place-dialog"],
    content: `<div class="ts-place-form"><label>Scene <select name="scene">${opts}</select></label></div>`,
    buttons: [{ action: "ok", label: "Choose", icon: "fa-solid fa-check", default: true, callback: (_e, b) => b.form.elements.scene.value }, ...extra],
    rejectClose: false
  }).catch(() => null);
}
async function editArea(area) {
  const res = await pickScene("Area map", area.sceneId, [{ action: "delete", label: "Unlink", icon: "fa-solid fa-link-slash", callback: () => "delete" }]);
  if (!res) return;
  await save(a => {
    if (res === "delete") a.areas = a.areas.filter(x => x.id !== area.id);
    else { const x = a.areas.find(q => q.id === area.id); if (x) x.sceneId = res; }
  });
  drawAreas();
}

/* ---------------------------------------------------------------- corruption over time */
/** Spread outward by `dist` (fraction of the map width) over `days`, keeping the painted density. */
export async function startSpread(dist, days) {
  const r0 = corruptionReach(atlasOf());
  await save(x => { x.spread = { day0: today(), day1: today() + Math.max(1, days), r0, r1: r0 + Math.max(0, dist) }; x.reach = r0; });
}
/** The doom clock: the corruption takes the whole land in `days` unless it is stopped. */
export async function consumeAll(days) {
  const a = atlasOf();
  if (!a.corruption) return ui.notifications.warn("Paint where the corruption begins first.");
  ui.notifications.info("Working out how far it has to spread…");
  const need = await reachToCover(a.corruption, await landMask(), wardsOf(a));
  if (need === null) return ui.notifications.warn("Couldn't find the land on this map.");
  const r0 = corruptionReach(a);
  if (need <= r0) return ui.notifications.info("The corruption already covers all the land.");
  await save(x => { x.spread = { day0: today(), day1: today() + Math.max(1, days), r0, r1: need, all: true, announced: false }; x.reach = r0; });
}
/** A victory: the corruption falls back to where it stood `days` ago, and the doom day moves that much later. */
export async function pushBack(days) {
  const a = atlasOf();
  if (!a.spread?.r1 && a.spread?.r1 !== 0) return ui.notifications.warn("The corruption isn't spreading right now.");
  await save(x => { x.spread = { ...x.spread, day0: x.spread.day0 + days, day1: x.spread.day1 + days, announced: false }; });
  ui.notifications.info(`The corruption recedes — ${days} days won back.`);
}
export async function stopSpread() {
  const r = corruptionReach(atlasOf());
  await save(x => { x.spread = null; x.reach = +r.toFixed(4); });
}

/* ---------------------------------------------------------------- map states (acts) */
const ACTS = "atlasActs";
export const actsOf = () => canvas.scene?.getFlag(MODULE_ID, ACTS) ?? [];
const snapshot = () => { const a = foundry.utils.deepClone(atlasOf()); delete a.areas; return a; };
export async function saveAct() {
  const name = await foundry.applications.api.DialogV2.prompt({
    window: { title: "Save this map state" }, classes: ["tarlan-sandbox", "embermark", "ts-place-dialog"],
    content: `<div class="ts-place-form"><label>Name <input type="text" name="name" placeholder="e.g. Act 2 — the Blight" autofocus></label></div>`,
    ok: { label: "Save", callback: (_e, b) => b.form.elements.name.value.trim() }, rejectClose: false
  }).catch(() => null);
  if (!name) return;
  const acts = actsOf().filter(x => x.name !== name);
  acts.push({ id: newId(), name, at: Date.now(), data: snapshot() });
  await canvas.scene.update({ [`flags.${MODULE_ID}.${ACTS}`]: acts });
  ui.notifications.info(`Map state "${name}" saved.`);
  emit();
}
export async function loadAct(id) {
  const act = actsOf().find(x => x.id === id);
  if (!act) return;
  const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: `Load "${act.name}"` }, content: "<p>Replace what is on the map now with this saved state? (Ctrl+Z brings the current one back.)</p>" }).catch(() => false);
  if (!ok) return;
  await save(a => ({ ...foundry.utils.deepClone(act.data), areas: a.areas }));
  maskFromAtlas();
}
export async function deleteAct(id) {
  await canvas.scene.update({ [`flags.${MODULE_ID}.${ACTS}`]: actsOf().filter(x => x.id !== id) });
  emit();
}

/* ---------------------------------------------------------------- copy & export */
export async function copyToScene() {
  const id = await pickScene("Copy everything drawn here to…", null);
  if (!id) return;
  const target = game.scenes.get(id);
  const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: "Copy the map drawing" },
    content: `<p>Places, rivers, roads and corruption will replace what is drawn on <b>${target.name}</b>. Positions are kept relative to the map image, so it works best on another version of the same map.</p>` }).catch(() => false);
  if (!ok) return;
  await target.update({ [`flags.${MODULE_ID}.${FLAG}`]: { ...snapshot(), areas: target.getFlag(MODULE_ID, FLAG)?.areas ?? [] } });
  ui.notifications.info(`Copied to ${target.name}.`);
}
export async function exportImage() {
  const tex = mapTexture();
  if (!tex) return ui.notifications.warn("This scene has no map image to export.");
  const r = mapRect(), renderer = canvas.app.renderer;
  const W = tex.width, H = tex.height, kx = W / r.width, ky = H / r.height;
  const rt = PIXI.RenderTexture.create({ width: W, height: H });
  const bg = new PIXI.Sprite(tex);
  renderer.render(bg, { renderTexture: rt, clear: true });
  const places = canvas.interface.children.find(c => c.name === `${MODULE_ID}-places`);
  if (places?.visible) {
    const m = new PIXI.Matrix().translate(-r.x, -r.y).scale(kx, ky);
    renderer.render(places, { renderTexture: rt, clear: false, transform: m });
  }
  const cnv = renderer.extract.canvas(rt);
  rt.destroy(true); bg.destroy();
  cnv.toBlob((blob) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `${(canvas.scene.name || "map").replace(/[^\w\- ]+/g, "")}.png`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }, "image/png");
}

/* ---------------------------------------------------------------- corruption lords */
export function selectLord(id) {
  carto.lordId = id;
  if (carto.tool !== "lords") setCartoTool("lords");
  refreshAreaOverlays(); emit();
}
export async function addLord() {
  const id = newId();
  setCartoTool("lords");
  ui.notifications.info("Paint corrupted land on the map. Click inside an area afterwards to give it a lord.");
  return id;
}
export async function updateLord(id, changes) { await save(a => { const l = a.lords.find(q => q.id === id); if (l) Object.assign(l, changes); }); }
export async function removeLord(id) {
  const l = atlasOf().lords.find(q => q.id === id);
  const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: "Remove lord" }, content: `<p>Remove <b>${l?.name ?? "this lord"}</b> and his domain from the map?</p>` }).catch(() => false);
  if (!ok) return;
  if (carto.lordId === id) { carto.lordId = null; hideBrush(); }
  await save(a => { a.lords = a.lords.filter(q => q.id !== id); });
}
/** Give a lord his NPC: the actor's name and portrait, placed where it was dropped (or the domain's heart). */
export async function assignLordActor(id, actor, pt = null) {
  let uv = pt ? toUV(pt) : null;
  if (!uv) { const l = atlasOf().lords.find(q => q.id === id); if (l && !Number.isFinite(l.u)) uv = await domainCenter(l.domain); }
  await save(a => {
    const l = a.lords.find(q => q.id === id); if (!l) return;
    l.actor = actor.uuid; l.name = actor.name; l.img = (actor.img && !actor.img.includes("mystery-man")) ? actor.img : (actor.prototypeToken?.texture?.src || actor.img);   // the portrait, not the framed token
    if (uv) { l.u = +uv.u.toFixed(5); l.v = +uv.v.toFixed(5); }
  });
}
/** The lord falls: cleansing spreads from where he fell, and the doom clock is pushed back. */
export async function defeatLord(id) {
  const l = atlasOf().lords.find(q => q.id === id); if (!l) return;
  const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: `${l.name} is defeated` },
    content: `<p>The corruption starts to lift from where he fell and is gone from this area in <b>${Number.isFinite(l.cleanseDays) ? l.cleanseDays : LORD_DEFAULTS.cleanseDays} days</b> (change this in the area's panel).</p>` }).catch(() => false);
  if (!ok) return;
  await save(a => {
    const q = a.lords.find(x => x.id === id); if (!q) return;
    q.alive = false; q.defeatedDay = today();
  });
  ChatMessage.create({ speaker: { alias: "The Blight" }, whisper: l.revealed ? [] : ChatMessage.getWhisperRecipients("GM"),
    content: `<p><b>${l.name} has fallen.</b> The ash begins to lift; day by day the corruption recedes from the land he held.</p>` });
}
/** Set how far a living lord has already corrupted his domain (0–100%), without waiting for days to pass. */
export async function setLordProgress(id, pct) {
  await save(a => { const l = a.lords.find(q => q.id === id); if (l) l.day0 = today() - Math.round(Math.max(0, Math.min(1, pct / 100)) * Math.max(1, l.days)); });
}
export async function restoreLord(id) { await updateLord(id, { alive: true, defeatedDay: null }); }

/** Drag an actor from the sidebar onto the map while the Lords tool is on → it becomes that lord. */
export function registerLordDrops() {
  window.addEventListener("dragover", (e) => { if (carto.tool === "lords" && onCanvas(e)) e.preventDefault(); }, { capture: true });
  window.addEventListener("drop", (e) => {
    if (!game.user.isGM || carto.tool !== "lords" || !onCanvas(e)) return;
    let data = null; try { data = JSON.parse(e.dataTransfer.getData("text/plain")); } catch {}
    if (data?.type !== "Actor") return;
    swallow(e);
    const pt = cpt(e);
    dropActor({ ...data, x: pt.x, y: pt.y });
  }, { capture: true });
  Hooks.on("dropCanvasData", (_canvas, data) => {
    if (!game.user.isGM || carto.tool !== "lords" || data?.type !== "Actor") return;
    dropActor(data);
    return false;   // no token
  });
}

let lastDrop = 0;
async function dropActor(data) {
  if (Date.now() - lastDrop < 400) return;   // the hook and our own listener may both see the same drop
  lastDrop = Date.now();
  const actor = await fromUuid(data.uuid ?? `Actor.${data.id}`).catch(() => null);
  if (!actor) return ui.notifications.warn("Couldn't find that actor.");
  const pt = Number.isFinite(data.x) ? { x: data.x, y: data.y } : null;
  let target = null;
  if (pt) { const { u, v } = toUV(pt); for (const l of atlasOf().lords) if (await domainContains(l.domain, u, v)) { target = l.id; break; } }
  target ??= carto.lordId;
  if (!target) return ui.notifications.info("Create a lord and paint his domain first.");
  await assignLordActor(target, actor, pt);
  selectLord(target);
  ui.notifications.info(`${actor.name} now rules this domain.`);
}

/* ---------------------------------------------------------------- lords on Foundry Regions */
/** The regions of this scene a lord can rule. */
export const sceneRegions = () => [...(canvas.scene?.regions ?? [])];

/** Draw a Region's shape into a domain mask (white = domain), the same size as painted domains. */
function rasterRegion(region) {
  const [w, h] = maskSize(), r = mapRect();
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const x = c.getContext("2d");
  const X = (px) => (px - r.x) / r.width * w, Y = (py) => (py - r.y) / r.height * h;
  x.fillStyle = "#fff";
  const polys = region.polygons ?? region.object?.polygons ?? null;
  if (polys?.length) {
    // Foundry has already merged the shapes and cut the holes: even-odd keeps the holes empty
    const path = new Path2D();
    for (const poly of polys) {
      const pts = poly.points ?? [];
      if (pts.length < 6) continue;
      path.moveTo(X(pts[0]), Y(pts[1]));
      for (let i = 2; i < pts.length; i += 2) path.lineTo(X(pts[i]), Y(pts[i + 1]));
      path.closePath();
    }
    x.fill(path, "evenodd");
  } else {
    for (const sh of region.shapes ?? []) {
      x.globalCompositeOperation = sh.hole ? "destination-out" : "source-over";
      x.beginPath();
      if (sh.type === "polygon" && sh.points?.length >= 6) {
        x.moveTo(X(sh.points[0]), Y(sh.points[1]));
        for (let i = 2; i < sh.points.length; i += 2) x.lineTo(X(sh.points[i]), Y(sh.points[i + 1]));
        x.closePath();
      } else if (sh.type === "rectangle") {
        x.save(); x.translate(X(sh.x), Y(sh.y)); x.rotate((sh.rotation ?? 0) * Math.PI / 180);
        x.rect(0, 0, sh.width / r.width * w, sh.height / r.height * h); x.restore();
      } else if (sh.type === "ellipse" || sh.type === "circle") {
        const rx = (sh.radiusX ?? sh.radius) / r.width * w, ry = (sh.radiusY ?? sh.radius) / r.height * h;
        x.ellipse(X(sh.x), Y(sh.y), rx, ry, (sh.rotation ?? 0) * Math.PI / 180, 0, Math.PI * 2);
      }
      x.fill();
    }
    x.globalCompositeOperation = "source-over";
  }
  return c.toDataURL("image/png");
}

/** Make a Region the lord's domain (null = back to a painted domain, keeping the current shape). */
export async function linkLordRegion(id, regionId) {
  const region = regionId ? canvas.scene.regions.get(regionId) : null;
  const domain = region ? rasterRegion(region) : undefined;
  const heart = domain ? await domainCenter(domain) : null;
  await save(a => {
    const l = a.lords.find(q => q.id === id); if (!l) return;
    l.regionId = region?.id ?? null;
    if (domain) {
      if (!l.domain) l.day0 = today();
      l.domain = domain;
      if (region && (!l.name || /^Blighted area|^Corrupted area|^Corruption Lord/.test(l.name))) l.name = region.name;
    }
  });
  refreshAreaOverlays();
}
/** One lord for every region that has none yet. */
export async function lordsFromRegions() {
  const taken = new Set(atlasOf().lords.map(l => l.regionId).filter(Boolean));
  const free = sceneRegions().filter(r => !taken.has(r.id));
  if (!free.length) return ui.notifications.info(sceneRegions().length ? "Every region already has a lord." : "This scene has no regions yet — draw some with Foundry's Regions tool.");
  const made = [];
  for (const region of free) {
    const domain = rasterRegion(region), heart = await domainCenter(domain);
    made.push({ id: newId(), name: region.name, actor: null, img: null, regionId: region.id, domain,
      u: null, v: null, alive: true, day0: today(), revealed: false, ...LORD_DEFAULTS });
  }
  await save(a => { a.lords.push(...made); });
  selectLord(made[0].id);
  ui.notifications.info(`${made.length} corrupted ${made.length === 1 ? "area" : "areas"} made from regions — click inside one to give it a lord.`);
}
/** A region was reshaped or removed: its lord's domain follows (GM only). */
export function registerRegionSync() {
  const resync = foundry.utils.debounce(async (scene) => {
    if (!game.user.isGM || scene?.id !== canvas.scene?.id) return;
    const a = atlasOf(), linked = a.lords.filter(l => l.regionId);
    if (!linked.length) return;
    const fresh = {};
    for (const l of linked) {
      const region = canvas.scene.regions.get(l.regionId);
      fresh[l.id] = region ? rasterRegion(region) : null;
    }
    await saveAtlas(x => { for (const l of x.lords) if (l.id in fresh) { if (fresh[l.id]) l.domain = fresh[l.id]; else l.regionId = null; } });
  }, 400);
  Hooks.on("updateRegion", (region, changes) => { if ("shapes" in changes || "name" in changes) resync(region.parent); });
  Hooks.on("deleteRegion", (region) => resync(region.parent));
}

/* ---------------------------------------------------------------- blight areas: paint, overlays, in-map panel */
/** The area under a map point (uses already-decoded domains; they are preloaded with the tool). */
function blightAt(u, v) {
  for (const l of [...atlasOf().lords].reverse()) { const info = domainInfoSync(l.domain); if (info?.has(u, v)) return l; }
  return null;
}
/** Start a stroke on a fresh brush canvas holding the area's current shape (or nothing, for a new area). */
function freshMask(dataURL) {
  const [w, h] = maskSize();
  mask = document.createElement("canvas"); mask.width = w; mask.height = h;
  maskCtx = mask.getContext("2d", { willReadFrequently: true });
  const info = domainInfoSync(dataURL);
  if (info) maskCtx.drawImage(info.img, 0, 0, w, h);
  dirty = false; strokeDabs = [];
}
async function commitArea(st) {
  const url = maskIsEmpty() ? null : mask.toDataURL("image/png");
  dirty = false; strokeDabs = [];
  if (st.target) {
    const id = st.target;
    if (!url) { await save(a => { a.lords = a.lords.filter(q => q.id !== id); }); carto.lordId = null; }
    else await save(a => { const l = a.lords.find(q => q.id === id); if (l) l.domain = url; });
  } else if (url) {
    const id = newId(), n = atlasOf().lords.length + 1;
    await save(a => { a.lords.push({ id, name: `Corrupted area ${n}`, actor: null, img: null, u: null, v: null, domain: url,
      alive: true, day0: today(), revealed: false, ...LORD_DEFAULTS }); });
    carto.lordId = id;
  }
  hideBrush();
  await preloadDomains(atlasOf().lords.map(l => l.domain));
  refreshAreaOverlays(); emit();
}

/** While the tool is on, every area shows as a red wash (the selected one stronger) so you can see what you painted. */
let areaOverlay = null;
function clearAreaOverlays() { if (areaOverlay && !areaOverlay.destroyed) areaOverlay.destroy({ children: true, texture: true }); areaOverlay = null; }
export async function refreshAreaOverlays() {
  if (carto.tool !== "lords" || !canvas?.ready) return clearAreaOverlays();
  const list = atlasOf().lords.filter(l => l.domain);
  await preloadDomains(list.map(l => l.domain));
  clearAreaOverlays();
  if (carto.tool !== "lords") return;
  const r = mapRect();
  areaOverlay = new PIXI.Container(); areaOverlay.eventMode = "none"; areaOverlay.zIndex = 890;
  for (const l of list) {
    const info = domainInfoSync(l.domain); if (!info) continue;
    const sp = new PIXI.Sprite(PIXI.Texture.from(info.solid));
    sp.position.set(r.x, r.y); sp.width = r.width; sp.height = r.height;
    sp.tint = l.alive === false ? 0x6f8f5a : 0xa3201f;
    sp.alpha = l.id === carto.lordId ? 0.42 : 0.22;
    areaOverlay.addChild(sp);
  }
  canvas.interface.addChild(areaOverlay);
}

/* the panel that opens where you click inside an area */
let hud = null, hudId = null;
export function closeAreaHud() { hud?.remove(); hud = null; hudId = null; }
function refreshAreaHud() {
  if (hudId?.startsWith?.("ward:")) { openWardHud(hudId.slice(5), null, true); return; }
  if (hudId) { const pos = hud ? { x: parseFloat(hud.style.left), y: parseFloat(hud.style.top) } : null; openAreaHud(hudId, pos, true); } }
function openAreaHud(id, at, keep = false) {
  const l = atlasOf().lords.find(q => q.id === id);
  if (!l) return closeAreaHud();
  const esc = (t) => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const dead = l.alive === false;
  const pos = keep && hud ? { x: parseFloat(hud.style.left), y: parseFloat(hud.style.top) } : { x: (at?.x ?? 200) + 14, y: (at?.y ?? 200) - 20 };
  hud?.remove();
  carto.lordId = id; hudId = id;
  hud = document.createElement("div");
  hud.className = "tarlan-sandbox embermark ts-area-hud";
  hud.style.left = `${Math.min(pos.x, window.innerWidth - 300)}px`; hud.style.top = `${Math.min(Math.max(10, pos.y), window.innerHeight - 380)}px`;
  hud.innerHTML = `
    <header><input type="text" name="name" value="${esc(l.name)}"><button type="button" data-a="close" title="Close"><i class="fa-solid fa-xmark"></i></button></header>
    <div class="ts-area-lord ${l.actor ? "has" : ""}" data-drop>
      ${l.actor ? `<img src="${esc(l.img)}" alt=""><div><b>${esc(l.name)}</b><small>${dead ? "Fallen" : "Rules this area"}</small></div>`
        : `<i class="fa-solid fa-user-plus"></i><div><b>Add a lord</b><small>Drag an NPC from the sidebar here</small></div>`}
    </div>
    ${dead ? (lordFade(l) >= 1 ? `<p class="ts-area-status"><i class="fa-solid fa-seedling"></i> The lord has fallen; this land is clean.</p>`
      : `<p class="ts-area-status"><i class="fa-solid fa-seedling"></i> The corruption is lifting — ${Math.round(lordFade(l) * 100)}%, clean in ${lordDaysLeft(l)} ${lordDaysLeft(l) === 1 ? "day" : "days"}. <a data-a="cleannow">Clean now</a></p>`) : ""}
    ${l.actor ? `<label class="ts-area-fade">Fades over <input type="number" name="cleanseDays" min="0" max="365" value="${Number.isFinite(l.cleanseDays) ? l.cleanseDays : LORD_DEFAULTS.cleanseDays}"> days after he falls</label>` : ""}
    <footer>
      <button type="button" data-a="eye" title="${l.revealed ? "Players see it" : "Hidden from players"}"><i class="fa-solid ${l.revealed ? "fa-eye" : "fa-eye-slash"}"></i></button>
      ${l.actor ? (dead ? `<button type="button" data-a="restore"><i class="fa-solid fa-rotate-left"></i> Rises again</button>`
        : `<button type="button" class="kill" data-a="defeat"><i class="fa-solid fa-khanda"></i> Defeated!</button>`) : `<span></span>`}
      <button type="button" data-a="delete" title="Delete this area"><i class="fa-solid fa-trash"></i></button>
    </footer>`;
  document.body.appendChild(hud);
  const on = (sel, ev, fn) => hud.querySelector(sel)?.addEventListener(ev, fn);
  on('[name="name"]', "change", (e) => updateLord(id, { name: e.target.value.trim() || l.name }));
  on('[data-a="close"]', "click", () => { closeAreaHud(); refreshAreaOverlays(); });
  on('[data-a="eye"]', "click", () => updateLord(id, { revealed: !l.revealed }));
  on('[data-a="defeat"]', "click", () => defeatLord(id));
  on('[data-a="restore"]', "click", () => restoreLord(id));
  on('[data-a="cleannow"]', "click", () => updateLord(id, { defeatedDay: today() - 9999 }));
  on('[name="cleanseDays"]', "change", (e) => updateLord(id, { cleanseDays: Math.max(0, Math.min(365, Math.round(Number(e.target.value) || 0))) }));
  on('[data-a="delete"]', "click", async () => { await removeLord(id); closeAreaHud(); });
  const drop = hud.querySelector("[data-drop]");
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", async (e) => {
    e.preventDefault(); drop.classList.remove("over");
    let d = null; try { d = JSON.parse(e.dataTransfer.getData("text/plain")); } catch {}
    if (d?.type !== "Actor") return ui.notifications.info("Drag an actor (NPC) from the sidebar.");
    const actor = await fromUuid(d.uuid ?? `Actor.${d.id}`).catch(() => null);
    if (actor) assignLordActor(id, actor, null);
  });
  refreshAreaOverlays(); emit();
}
window.addEventListener("keydown", (e) => { if (e.key === "Escape" && hud) closeAreaHud(); });

/* ---------------------------------------------------------------- circles of protection (rituals, artifacts, relics) */
async function createWard(pt, client) {
  const { u, v } = toUV(pt);
  if (u < 0 || v < 0 || u > 1 || v > 1) return;
  const id = newId();
  await save(a => { a.wards.push({ id, name: "Circle of protection", kind: "ritual", km: 25, u: +u.toFixed(5), v: +v.toFixed(5), item: null, broken: false, revealed: true }); });
  openWardHud(id, client);
}
export async function updateWard(id, changes) { await save(a => { const w = a.wards.find(q => q.id === id); if (w) Object.assign(w, changes); }); }
function openWardHud(id, at, keep = false) {
  const w = atlasOf().wards.find(q => q.id === id);
  if (!w) return closeAreaHud();
  const esc = (t) => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const pos = keep && hud ? { x: parseFloat(hud.style.left), y: parseFloat(hud.style.top) } : { x: (at?.x ?? 200) + 14, y: (at?.y ?? 200) - 20 };
  hud?.remove();
  hudId = `ward:${id}`;
  hud = document.createElement("div");
  hud.className = "tarlan-sandbox embermark ts-area-hud ts-ward-hud";
  hud.style.left = `${Math.min(pos.x, window.innerWidth - 300)}px`; hud.style.top = `${Math.min(Math.max(10, pos.y), window.innerHeight - 340)}px`;
  const kinds = Object.entries(WARD_KINDS).map(([k, d]) => `<button type="button" data-kind="${k}" class="${w.kind === k ? "on" : ""}"><i class="fa-solid ${d.fa}"></i> ${d.label}</button>`).join("");
  hud.innerHTML = `
    <header><input type="text" name="name" value="${esc(w.name)}"><button type="button" data-a="close" title="Close"><i class="fa-solid fa-xmark"></i></button></header>
    <div class="ts-ward-kinds">${kinds}</div>
    <label class="ts-area-row">Radius <input type="range" name="km" min="5" max="200" step="5" value="${w.km}"><span>${w.km} km</span></label>
    <div class="ts-area-lord ${w.item ? "has" : ""}" data-drop>
      ${w.item ? `<img src="${esc(w.itemImg)}" alt=""><div><b>${esc(w.itemName)}</b><small>Players click the circle to see it</small></div>`
        : `<i class="fa-solid fa-gem"></i><div><b>Link the artifact</b><small>Drag an item or journal here (optional)</small></div>`}
    </div>
    <footer>
      <button type="button" data-a="eye" title="${w.revealed ? "Players see it" : "Hidden from players"}"><i class="fa-solid ${w.revealed ? "fa-eye" : "fa-eye-slash"}"></i></button>
      <button type="button" class="${w.broken ? "" : "kill"}" data-a="fall">${w.broken ? `<i class="fa-solid fa-rotate-left"></i> Restore the ward` : `<i class="fa-solid fa-heart-crack"></i> The ward falls`}</button>
      <button type="button" data-a="delete" title="Remove"><i class="fa-solid fa-trash"></i></button>
    </footer>`;
  document.body.appendChild(hud);
  const on = (sel, ev, fn) => hud.querySelector(sel)?.addEventListener(ev, fn);
  on('[name="name"]', "change", (e) => updateWard(id, { name: e.target.value.trim() || w.name }));
  on('[name="km"]', "input", (e) => { e.target.nextElementSibling.textContent = `${e.target.value} km`; });
  on('[name="km"]', "change", (e) => updateWard(id, { km: Number(e.target.value) }));
  for (const b of hud.querySelectorAll("[data-kind]")) b.addEventListener("click", () => updateWard(id, { kind: b.dataset.kind }));
  on('[data-a="close"]', "click", () => closeAreaHud());
  on('[data-a="eye"]', "click", () => updateWard(id, { revealed: !w.revealed }));
  on('[data-a="fall"]', "click", () => updateWard(id, { broken: !w.broken }));
  on('[data-a="delete"]', "click", async () => { await save(a => { a.wards = a.wards.filter(q => q.id !== id); }); closeAreaHud(); });
  const drop = hud.querySelector("[data-drop]");
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", async (e) => {
    e.preventDefault(); drop.classList.remove("over");
    let d = null; try { d = JSON.parse(e.dataTransfer.getData("text/plain")); } catch {}
    const doc = d?.uuid ? await fromUuid(d.uuid).catch(() => null) : null;
    if (!doc) return ui.notifications.info("Drag an item (or a journal) from the sidebar.");
    const img = doc.img ?? doc.thumb ?? "icons/svg/item-bag.svg";
    await updateWard(id, { item: doc.uuid, itemName: doc.name, itemImg: img, name: (w.name === "Circle of protection" ? doc.name : w.name) });
  });
}

/** Apply heal dabs to every blight area's shape; returns { areaId: newDataURL | null } for the ones that changed. */
async function healAreas(dabs) {
  const lords = atlasOf().lords.filter(l => l.domain);
  if (!lords.length) return null;
  await preloadDomains(lords.map(l => l.domain));
  const [w, h] = maskSize(), out = {};
  for (const l of lords) {
    const info = domainInfoSync(l.domain); if (!info) continue;
    // only areas the brush actually touched
    const touched = dabs.some(([u, v, r]) => { for (const [du, dv] of [[0, 0], [r, 0], [-r, 0], [0, r * w / h], [0, -r * w / h]]) if (info.has(u + du, v + dv)) return true; return false; });
    if (!touched) continue;
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const x = c.getContext("2d", { willReadFrequently: true });
    x.drawImage(info.img, 0, 0, w, h);
    x.globalCompositeOperation = "destination-out";
    for (const [u, v, r, a] of dabs) {
      const px0 = u * w, py0 = v * h, rad = Math.max(2, r * w);
      const g = x.createRadialGradient(px0, py0, 0, px0, py0, rad);
      // areas are solid shapes: heal them firmly so a pass clearly opens the land
      const k = Math.min(1, a * 3);
      g.addColorStop(0, `rgba(0,0,0,${k})`); g.addColorStop(0.7, `rgba(0,0,0,${k})`); g.addColorStop(1, "rgba(0,0,0,0)");
      x.fillStyle = g; x.fillRect(px0 - rad, py0 - rad, rad * 2, rad * 2);
    }
    const d = x.getImageData(0, 0, w, h).data; let any = false;
    for (let i = 3; i < d.length; i += 16) if (d[i] > 20) { any = true; break; }
    out[l.id] = any ? c.toDataURL("image/png") : null;
  }
  return Object.keys(out).length ? out : null;
}
