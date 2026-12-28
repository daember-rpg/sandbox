/**
 * Cartographer tools (GM): place markers, draw rivers and roads, paint and heal corruption, erase.
 * Like the Sandbox brush, pointer events are taken in the capture phase and only LEFT clicks on
 * the canvas are swallowed while a tool is on — panning and zooming keep working.
 * Players: clicking a revealed place opens what it is linked to.
 */
import { MODULE_ID } from "./constants.js";
import { areaCalibration, getCalibration, profileOf, sceneRect } from "./calibration.js";
import { regionOf, atlasOf, saveAtlas, newId, toUV, fromUV, mapRect, simplify, strokeDistance, STROKE, MASK_LONG, FLAG, today, corruptionReach, grownMask, worldOf, reachToCover, wardsOf, LORD_DEFAULTS, lordFade, lordDaysLeft, domainContains, domainCenter, domainInfoSync, preloadDomains, staging, practising, lens, liveOf, onPainted, visibleOn, wardRadius, homeOf, toArea, toWorldUV } from "./atlas.js";
import { mapTexture, landMask, applySeasons } from "./seasons.js";
import { SCRIPTS, scriptOf, colorOf, runesSVG, plain, downloadAlphabet } from "./runes.js";
import { unitNow, setUnit, per, nice, show as showKm, mapWidthKm, toSlide, fromSlide } from "./measure.js";
import { bookFor, eventsOf, stagesOf } from "./chronicle.js";
import { openRitual } from "./ritual.js";
import { ART, ART_OF, loadPack, paintedOf } from "./painted.js";
import { seaTool, drawMarks } from "./marks.js";
import { stopLine } from "./apps/line-editor.js";
import { tellMoment, askToShow, turnOf } from "./moments.js";
import { sayAloud } from "./say.js";
import { closeness, placeAt, hitPlace, previewPlace, NAME_SPOTS, nudge, openPlace, drawPlaces, refreshZoom, editing, view as placesView, setSelected, isText, PLACE_TYPES, ZOOMS, lordAt, nudgeLord, openLord, wardAt, nudgeWard, previewWard, wardEdgeAt, WARD_KINDS } from "./atlas-places.js";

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

const esc = (t) => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const view = () => canvas?.app?.view ?? canvas?.app?.canvas;
const onCanvas = (e) => canvas?.ready && e.target === view();
const cpt = (e) => canvas.canvasCoordinatesFromClient({ x: e.clientX, y: e.clientY });
const swallow = (e) => { e.stopPropagation(); e.stopImmediatePropagation(); e.preventDefault(); };
const px = (n) => n / canvas.stage.scale.x;      // screen pixels → canvas units

/* ---------------------------------------------------------------- undo */
const undo = [];         // each step: [{ scene, json }] — one gesture can touch an area map and its world map
async function save(mutator, scene = canvas.scene, { join = false } = {}) {
  const before = { scene: scene.id, json: JSON.stringify(atlasOf(scene)) };
  if (join && undo.length) undo.at(-1).push(before); else undo.push([before]);
  if (undo.length > 25) undo.shift();
  emit();
  return saveAtlas(mutator, scene);
}
export async function undoLast() {
  const step = undo.pop();
  if (!step) return ui.notifications.info("Nothing to undo.");
  emit();
  for (const { scene, json } of [...step].reverse()) { const s = game.scenes.get(scene); if (s) await saveAtlas(() => JSON.parse(json), s); }
  maskFromAtlas();
}
/** Steps never cross between the present and a stage of the future. */
export const clearUndo = () => { undo.length = 0; emit(); };
export const canUndo = () => undo.length > 0;

/* ---------------------------------------------------------------- tool switching */
export function setCartoTool(name) {
  if (name && !game.user.isGM) return;
  if (name !== "place" && selection.size) { selection = new Set(); setSelected(selection); }
  if (carto.tool === "corrupt" || carto.tool === "heal" || carto.tool === "lords") hideBrush();
  if (name !== carto.tool) closeAreaHud();            // a panel belongs to its own tool
  carto.tool = name;
  if (seaTool.on !== (name === "sea")) { seaTool.on = name === "sea"; drawMarks(); }
  if (name !== "sea" && name !== "realm") stopLine();
  editing.on = name === "place" || name === "erase";
  refreshZoom();
  drawAreas();
  if (name === "corrupt" || name === "heal") maskFromAtlas();
  if (name === "heal") preloadDomains(visibleOn("lords").map(l => l.domain));
  if (name !== "ward" && view()) view().style.cursor = "";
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
const ART_NAME = { spiretown: "With a spire", gatetown: "With a gate", highcity: "City of towers", sandtown: "Desert town", desertcity: "Desert city", harbor: "Harbour town", blackfort: "Black fortress", khaledin: "Khaledin", walled: "Walled town", tieredcity: "City of tiered roofs", rivertown: "River trade town", caravanserai: "Caravanserai", stiltvillage: "Village on stilts", cliffmonastery: "Cliff monastery", jungletemple: "Jungle temple", pyramid: "Overgrown pyramid", steppecamp: "Steppe camp", yurts: "Yurts", whitetents: "White tents", redtents: "Red tents" };
const artGrid = (p, P) => `<div class="ts-markeronly ts-art"><span>How it looks</span><input type="hidden" name="art" value="${p.art ?? ""}"><div class="ts-art-grid"><button type="button" data-art="" class="${p.art ? "" : "on"}" title="A round seal" aria-label="A round seal"><i class="fa-solid fa-location-dot"></i></button>${ART.map(n => `<button type="button" data-art="${n}" class="${p.art === n ? "on" : ""}" title="${ART_NAME[n] ?? n.replace(/^./, c => c.toUpperCase())}" aria-label="${ART_NAME[n] ?? n}"><span class="ts-atelier-thumb" style="background-image:url('${P.thumbs}');background-position:-${P.pieces[n].t[0] * 48}px -${P.pieces[n].t[1] * 48}px"></span></button>`).join("")}</div>
    <label class="ts-artonly">Size of the drawing <span class="ts-namesize"><input type="range" name="artSize" value="${p.artSize ?? 100}" min="8" max="250" step="1"><output>${p.artSize ?? 100}%</output></span></label></div>`;
const PLACE_FIELDS = (p, P = null) => {
  const types = Object.entries(PLACE_TYPES).map(([k, t]) => `<option value="${k}" ${k === p.type ? "selected" : ""}>${t.label}</option>`).join("");
  const zooms = Object.entries(ZOOMS).map(([k, l]) => `<option value="${k}" ${Number(k) === (p.zoom ?? PLACE_TYPES[p.type]?.zoom ?? 0) ? "selected" : ""}>${l}</option>`).join("");
  const sizes = [[1, "Small"], [2, "Normal"], [3, "Large"]].map(([v, l]) => `<option value="${v}" ${v === (p.size ?? 2) ? "selected" : ""}>${l}</option>`).join("");
  const esc = (s) => foundry.utils.escapeHTML?.(String(s ?? "")) ?? String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  return `<div class="ts-place-form">
    <label>Name <input type="text" name="name" value="${esc(p.name)}" placeholder="e.g. Isgard" autofocus></label>
    <label>How to say it <span class="ts-say"><input type="text" name="say" value="${esc(p.say)}" placeholder="e.g. TRÓ-nuf: shown when you point at the name"><button type="button" data-hear title="Hear the name" aria-label="Hear the name"><i class="fa-solid fa-volume-high"></i></button></span></label>
    <div class="ts-row2">
      <label>Type <select name="type">${types}</select></label>
      <label class="ts-notart">Size <select name="size">${sizes}</select></label>
    </div>${P ? artGrid(p, P) : ""}
    <div class="ts-row2">
      <label class="ts-markeronly">Name goes <select name="nameSpot">${Object.entries(NAME_SPOTS).map(([k, l]) => `<option value="${k}" ${k === (p.nameSpot ?? "below") ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <label>Name size <span class="ts-namesize"><input type="range" name="nameSize" value="${p.nameSize ?? 100}" min="40" max="300" step="5"><output>${p.nameSize ?? 100}%</output></span></label>
    </div>
    <label class="ts-check ts-markeronly"><input type="checkbox" name="nameAll"> Use this name position and size for every place</label>
    <label>Shown <select name="zoom">${zooms}</select></label>
    <label class="ts-check"><input type="checkbox" name="revealed" ${p.revealed ? "checked" : ""}> Players can see it</label>
    ${regionOf(canvas.scene) ? `<label class="ts-check"><input type="checkbox" name="onMain" ${p.near ? "" : "checked"}> Also on the main map</label>` : ""}
    <label>Linked to <input type="text" name="link" value="${esc(p.link)}" placeholder="Drop a journal, page or actor here"></label>
    <div class="ts-row2 ts-textonly">
      <label>Angle <input type="number" name="angle" value="${p.angle ?? 0}" min="-90" max="90" step="5"></label>
      <label>Curve <input type="range" name="curve" value="${p.curve ?? 0}" min="-100" max="100" step="5"></label>
    </div>
    <div class="ts-row2 ts-markeronly">
      <label class="ts-check"><input type="checkbox" name="ward" ${p.ward ? "checked" : ""}> Ward — holds the corruption back</label>
      <label>Radius (${unitNow()}) <input type="number" name="wardKm" value="${+((p.wardKm ?? startKm()) / per()).toFixed(1)}" min="0.1" step="any"></label>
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
  const P = paintedOf() ? await loadPack().catch(() => null) : null;
  const buttons = [{ action: "save", label: isNew ? "Add place" : "Save", icon: "fa-solid fa-check", default: true,
    callback: (_e, b) => {
      const f = b.form.elements;
      return { ...(P ? { art: isText(f.type.value) ? null : f.art.value || null, artSize: Number(f.artSize.value) || 100 } : {}), name: f.name.value.trim(), type: f.type.value, say: f.say.value.trim() || null, size: Number(f.size.value), zoom: Number(f.zoom.value),
        nameSpot: f.nameSpot.value, nameSize: Number(f.nameSize.value) || 100, _nameAll: f.nameAll.checked && !isText(f.type.value),
        revealed: f.revealed.checked, ...(f.onMain ? { near: !f.onMain.checked } : {}), link: f.link.value.trim() || null, angle: Number(f.angle.value) || 0, curve: Number(f.curve.value) || 0,
        ward: !!f.ward?.checked, wardKm: +((Number(f.wardKm?.value) || 0) * per()).toFixed(2) || startKm(), wardBroken: !!f.wardBroken?.checked,
        _journal: f.journal.checked && !f.journal.disabled };
    } }];
  if (!isNew) buttons.push({ action: "show", label: "Reveal to everyone", icon: "fa-solid fa-wand-sparkles", callback: () => "show" });
  if (!isNew) buttons.push({ action: "delete", label: "Delete", icon: "fa-solid fa-trash", callback: () => "delete" });
  return foundry.applications.api.DialogV2.wait({
    window: { title: isNew ? "New place" : (p.name || "Place"), icon: "fa-solid fa-location-dot" },
    classes: ["tarlan-sandbox", "embermark", "ts-place-dialog"],
    content: PLACE_FIELDS(p, P), buttons, rejectClose: false,
    render: (_e, dialog) => {
      const root = dialog.element ?? dialog;
      const el = root.querySelector?.('input[name="link"]'); if (el) dropUuid(el);
      root.querySelector?.("[data-hear]")?.addEventListener("click", () => sayAloud(root.querySelector('[name="name"]').value));
      // angle and curve only matter for names written on the map
      const sel = root.querySelector?.('select[name="type"]'), box = root.querySelector?.(".ts-textonly");
      const marks = root.querySelectorAll?.(".ts-markeronly") ?? [];
      const sync = () => { if (box) box.style.display = isText(sel.value) ? "" : "none"; for (const m of marks) m.style.display = isText(sel.value) ? "none" : ""; };
      // on a painted map a place wears a picture: its kind brings one along, until another is chosen by hand
      const art = root.querySelector?.('[name="art"]'), artSize = root.querySelector?.('[name="artSize"]'); let byHand = !isNew;
      const wear = (n) => { art.value = n; for (const b of root.querySelectorAll("[data-art]")) b.classList.toggle("on", b.dataset.art === n); dress(); }, dress = () => { const on = !!art?.value && !isText(sel.value); for (const q of root.querySelectorAll(".ts-artonly")) q.style.display = on ? "" : "none"; for (const q of root.querySelectorAll(".ts-notart")) q.style.display = on ? "none" : ""; };
      if (art) { for (const b of root.querySelectorAll("[data-art]")) b.addEventListener("click", () => { byHand = true; wear(b.dataset.art); show(); }); sel.addEventListener("change", () => { if (!byHand && !isText(sel.value)) wear(ART_OF[sel.value] ?? ""); dress(); }); artSize.addEventListener("input", () => { artSize.nextElementSibling.textContent = `${artSize.value}%`; show(); }); dress(); }
      sel?.addEventListener("change", sync); sync();
      // the map follows along while the window is open
      const show = () => {
        const size = root.querySelector('[name="nameSize"]'), out = size?.nextElementSibling; if (out) out.textContent = `${size.value}%`;
        if (!isNew) previewPlace(p.id, { ...(art && !isText(sel.value) ? { art: art.value || null, artSize: Number(artSize.value) } : {}), name: root.querySelector('[name="name"]').value, size: Number(root.querySelector('[name="size"]').value), nameSpot: root.querySelector('[name="nameSpot"]').value, nameSize: Number(size.value),
          angle: Number(root.querySelector('[name="angle"]').value) || 0, curve: Number(root.querySelector('[name="curve"]').value) || 0 });
      };
      for (const n of ["name", "size", "nameSpot", "nameSize", "angle", "curve"]) root.querySelector?.(`[name="${n}"]`)?.addEventListener("input", show);
    }
  }).catch(() => null);
}
let lastName = {};       // a new place starts with the name position and size used last
/** Take the name settings out of a dialog's answer: remember them, and spread them to every place if asked. */
function nameSettings(res) {
  const all = res._nameAll; delete res._nameAll;
  if (!isText(res.type)) lastName = { nameSpot: res.nameSpot === "free" ? "below" : res.nameSpot, nameSize: res.nameSize };
  return (a) => { if (all) for (const q of a.places) if (!isText(q.type)) { q.nameSize = res.nameSize; if (res.nameSpot !== "free") q.nameSpot = res.nameSpot; } };
}
async function createPlace(pt) {
  const { u, v } = toUV(pt);
  if (u < 0 || v < 0 || u > 1 || v > 1) return;
  const painted = !!paintedOf(), near = closeness(), draft = { type: carto.placeType, size: 2, revealed: false, ...(painted ? { nameSize: near > 1 ? 40 : 60, ...(near > 1.8 ? { zoom: 3 } : {}), artSize: Math.max(10, Math.round(100 / near)), art: isText(carto.placeType) ? null : ART_OF[carto.placeType] ?? null } : {}), ...lastName };
  const res = await placeDialog(draft, true);
  if (!res || res === "delete") return;
  if (!res.name && isText(res.type)) return;
  carto.placeType = res.type;
  const spread = nameSettings(res);
  const place = { id: newId(), u: +u.toFixed(5), v: +v.toFixed(5), ...res };
  await withJournal(place);
  await save(a => { a.places.push(place); spread(a); });
}
async function editPlace(place) {
  if (locked("places")) return;
  const res = await placeDialog(place, false);
  if (!res || res === "show") drawPlaces();          // drop the preview
  if (!res) return;
  if (res === "show") return showPlace(place.id);
  const spread = res === "delete" ? null : nameSettings(res);
  const next = res === "delete" ? null : { ...place, ...res };
  if (next) await withJournal(next);
  await save(a => {
    const i = a.places.findIndex(q => q.id === place.id);
    if (i < 0) return;
    if (!next) a.places.splice(i, 1); else { a.places[i] = next; spread(a); }
  });
  if (next) syncJournal(next);
}

/** Reveal a place as a scene of its own: every player's map travels there while it is drawn in. */
export async function showPlace(id) {
  const p = atlasOf().places.find(q => q.id === id); if (!p) return;
  const scene = canvas.scene;
  await tellMoment({ kind: "place", u: p.u, v: p.v, name: p.name || PLACE_TYPES[p.type]?.label, over: isText(p.type) ? "" : PLACE_TYPES[p.type]?.label }, scene);
  await turnOf("place");
  if (canvas.scene?.id === scene.id) return revealPlaces([id], true);
  await saveAtlas(a => { const q = a.places.find(x => x.id === id); if (q) q.revealed = true; }, scene);
}

/* ---------------------------------------------------------------- journals for places */
/** Make a journal entry for a place (in a "Places — <scene>" folder) and link it. */
async function withJournal(place) {
  const want = place._journal; delete place._journal;
  if (!want || place.link || lens) return;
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
  if (lens) return;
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
/** Every name on the map: of towns, regions, seas. */
export const selectNames = () => select(atlasOf().places.filter(p => p.name && (isText(p.type) || p.nameSpot !== "none")).map(p => p.id));
const chosen = () => atlasOf().places.filter(p => selection.has(p.id));
/** What they have in common, for the panel. */
export const namesNow = () => { const all = chosen(), z = new Set(all.map(p => p.zoom ?? PLACE_TYPES[p.type]?.zoom ?? 0)); return { zoom: z.size === 1 ? [...z][0] : null }; };
const scaled = (p, k) => Math.max(30, Math.min(300, Math.round((p.nameSize ?? 100) * k / 100)));
export const tryNames = (k) => { for (const p of chosen()) previewPlace(p.id, { nameSize: scaled(p, k) }); };
export async function changeNames({ scale = null, even = false, zoom = null } = {}) { const ids = new Set(selection), all = chosen(), mean = Math.round(all.reduce((s, p) => s + (p.nameSize ?? 100), 0) / Math.max(1, all.length)); if (all.length) await save(a => { for (const p of a.places) if (ids.has(p.id)) { if (scale) p.nameSize = scaled(p, scale); if (even) p.nameSize = mean; if (zoom !== null) p.zoom = zoom; } }); }
export function togglePlayerView() { placesView.asPlayer = !placesView.asPlayer; applySeasons(); drawPlaces(); emit(); }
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
/** Show the brush at its true size in the middle of the screen (while its slider moves). */
export function previewBrush() { if (canvas?.ready && (carto.tool === "heal" || carto.tool === "lords")) drawRing(cpt({ clientX: window.innerWidth / 2, clientY: window.innerHeight / 2 })); }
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
  // healing also rubs the corrupted areas out under the brush (most corruption lives there)
  const healed = dabs.length ? await healAreas(dabs) : null;
  await save(a => { a.corruption = url; if (healed) putDomains(a, healed); });
  await healWorld(dabs);
}

/** Lay new shapes on corrupted areas; one healed away entirely disappears (unless it has a lord). */
function putDomains(a, shapes) {
  for (const l of a.lords) if (l.id in shapes) l.domain = shapes[l.id];
  a.lords = a.lords.filter(l => l.domain || l.actor);
}
/** The size of a scene's corruption masks. */
function sceneMaskSize(scene) {
  const k = (scene.width && scene.height) ? scene.width / scene.height : 4 / 3;
  return k >= 1 ? [MASK_LONG, Math.round(MASK_LONG / k)] : [Math.round(MASK_LONG * k), MASK_LONG];
}
/** A brush stroke made on an area map, in world map coordinates. */
function dabsToWorld(dabs, A) {
  return dabs.map(([u, v, r, a, erase]) => { const p = toWorldUV(A, u, v); return [p.u, p.v, r * (A.u1 - A.u0), a, erase]; });
}
/**
 * Areas and the world are one land: healing on an area map heals the world map there too — the
 * painted corruption and every corrupted area the brush passes over. `whole` heals the entire patch.
 */
async function healWorld(dabs, whole = false) {
  const w = worldOf();
  if (!w || (!dabs.length && !whole)) return;
  const A = w.area, [W, H] = sceneMaskSize(w.scene), wd = dabsToWorld(dabs, A);
  const rub = async (src) => {
    const img = new Image(); img.src = src; await img.decode();
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    const x = c.getContext("2d", { willReadFrequently: true });
    x.drawImage(img, 0, 0, W, H);
    if (whole) x.clearRect(A.u0 * W, A.v0 * H, (A.u1 - A.u0) * W, (A.v1 - A.v0) * H);
    else stampDabs(x, wd, W, H, { erase: true, firm: false });
    return anyInk(x, W, H) ? c.toDataURL("image/png") : null;
  };
  const painted = w.atlas.corruption ? await rub(w.atlas.corruption) : null;
  let shapes = null;
  if (whole) { shapes = {}; for (const l of w.atlas.lords) if (l.domain) shapes[l.id] = await rub(l.domain); }
  else shapes = await healAreas(wd, w.atlas.lords, [W, H]);
  if (!w.atlas.corruption && !shapes) return;
  await save(a => { a.corruption = painted; if (shapes) putDomains(a, shapes); }, w.scene, { join: true });
}
/** Replay brush dabs on a mask. `solid`: corrupted areas are whole shapes; `firm`: rub them out decisively. */
function stampDabs(x, dabs, W, H, { solid = false, erase = false, firm = false } = {}) {
  for (const [u, v, r, a, rub] of dabs) {
    const cx = u * W, cy = v * H, rad = Math.max(1.5, r * W), g = x.createRadialGradient(cx, cy, 0, cx, cy, rad);
    const k = solid ? 1 : firm ? Math.min(1, a * 3) : a, edge = solid ? 0.8 : firm ? 0.7 : 0.6;
    g.addColorStop(0, `rgba(255,255,255,${k})`); g.addColorStop(edge, `rgba(255,255,255,${solid || firm ? k : k * 0.6})`); g.addColorStop(1, "rgba(255,255,255,0)");
    x.globalCompositeOperation = (erase || rub) ? "destination-out" : "source-over";
    x.fillStyle = g; x.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
  }
  x.globalCompositeOperation = "source-over";
}
function anyInk(x, W, H) {
  const d = x.getImageData(0, 0, W, H).data;
  for (let i = 3; i < d.length; i += 16) if (d[i] > 20) return true;
  return false;
}

export async function clearCorruption() {
  await save(a => { a.corruption = null; a.reach = 0; a.spread = null; a.lords = a.lords.filter(l => l.actor).map(l => ({ ...l, domain: null })); });
  await healWorld([], true);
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
/** A road or river made up close is as thin as it looks there. */
const slim = () => { const k = closeness(); return k > 1.3 ? { k: +Math.max(.15, 1 / k).toFixed(2) } : {}; };
/** A click, not a stroke: it chooses the line it falls on, puts a chosen one down, or begins a new line point by point. */
async function clickStroke({ kind, hit, at }) {
  const S = await import("./apps/stroke-points.js"); if (hit) return S.pickStroke(hit); if (S.chosenStroke()) return S.pickStroke(null);
  const { editLine } = await import("./apps/line-editor.js"), { u, v } = toUV(at); if (u < 0 || v < 0 || u > 1 || v > 1) return;
  editLine({ here: true, path: [[u, v]], grows: true, min: 2, title: kind === "river" ? "Draw a river" : "Draw a road", ask: "Click along the way, point by point.", done: (path) => save(a => { a.strokes.push({ id: newId(), kind, w: carto.width, ...slim(), ...S.throughPoints(path) }); }) });
}
/** What changes on a line that is there already. */
export async function setStroke(id, ch) { await save(a => { a.strokes = a.strokes.map(s => s.id === id ? { ...s, ...ch } : s); }); }
export async function dropStroke(id) { await removeStroke({ id }); }
async function commitStroke() {
  const d = drawing; drawing = null; clearPreview();
  if (d && d.pts.length < 4) return clickStroke(d);
  if (!d) return; (await import("./apps/stroke-points.js")).pickStroke(null);
  const r = mapRect();
  const uv = [];
  for (let i = 0; i < d.pts.length; i += 2) uv.push((d.pts[i] - r.x) / r.width, (d.pts[i + 1] - r.y) / r.height);
  const pts = simplify(uv, px(1.5) / r.width).map(n => +n.toFixed(5));
  if (pts.length < 4) return;
  await save(a => { a.strokes.push({ id: newId(), kind: d.kind, w: carto.width, ...slim(), pts }); });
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
let dragEdge = null;    // { ward, x, y, R, km0, km } — a circle being resized by its line
let dragName = null;    // { place, start, at, unit, moved } — the name alone, not the place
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
        const hit = hitPlace(pt), place = hit?.place;
        if (hit?.name && !e.shiftKey && !e.altKey && !selection.has(place.id)) { dragName = { place, start: pt, at: hit.at, unit: hit.unit, moved: false }; break; }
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
        { let s = nearestStroke(pt, [carto.tool]); if (s && !s.id) { const id = newId(), i = atlasOf().strokes.indexOf(s); s = { id }; save(a => { const q = a.strokes.filter(x => x.kind === carto.tool); for (const x of q) if (!x.id) x.id = x === a.strokes[i] ? id : newId(); }); } drawing = { kind: carto.tool, pts: [pt.x, pt.y], at: pt, hit: s?.id ?? null }; }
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
        const edge = wardAt(pt) ? null : wardEdgeAt(pt, px(9));
        if (edge) { dragEdge = { ...edge, km0: edge.ward.km, km: edge.ward.km, off: Math.hypot(pt.x - edge.x, pt.y - edge.y) - edge.R }; break; }
        closeAreaHud();
        const w = wardAt(pt);
        if (w) { dragWard = { ward: w, start: pt, moved: false, client: { x: e.clientX, y: e.clientY } }; break; }
        createWard(pt, { x: e.clientX, y: e.clientY });
        break;
      }
      case "lords": {
        // corrupted areas: drag to paint (inside an area = it grows, outside = a new area), click an area to open it
        closeAreaHud();
        const lord = lordAt(pt);
        if (lord) { dragLord = { lord, start: pt, moved: false }; break; }
        const { u, v } = toUV(pt);
        const hit = blightAt(u, v);
        if (e.altKey && !hit) break;
        // a click opens the area; a stroke grows it — unless its lord has fallen: new corruption there is a new area
        const grow = hit && (hit.alive !== false || e.altKey) ? hit : null;
        carto.lordId = hit?.id ?? null;
        freshMask(grow);
        eraseStroke = e.altKey;
        areaStroke = { hit: hit?.id ?? null, target: grow?.id ?? null, frozen: !!atlasOf().locked?.corruption, start: pt, moved: false, client: { x: e.clientX, y: e.clientY } };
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
    if (dragEdge) {
      const d = dragEdge, R = Math.max(px(6), Math.hypot(pt.x - d.x, pt.y - d.y) - d.off);
      d.km = Math.max(0.1, nice(d.km0 * R / d.R / per(), 2) * per()); previewWard(d.ward.id, d.km); sizeLabel(pt, showKm(d.km));
      if (hudId === `ward:${d.ward.id}`) { const i = hud?.querySelector('[name="kmExact"]'); if (i) i.value = +(d.km / per()).toFixed(1); }
      return;
    }
    if (carto.tool === "ward" && !dragWard) view().style.cursor = !wardAt(pt) && wardEdgeAt(pt, px(9)) ? "nwse-resize" : "";
    if (dragName) {
      const d = dragName;
      if (!d.moved && Math.hypot(pt.x - d.start.x, pt.y - d.start.y) > px(5)) d.moved = true;
      if (d.moved) previewPlace(d.place.id, d.to = { nameSpot: "free", nameX: +(d.at[0] + (pt.x - d.start.x) / d.unit).toFixed(3), nameY: +(d.at[1] + (pt.y - d.start.y) / d.unit).toFixed(3) });
      return;
    }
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
        areaStroke.moved = true;
        if (areaStroke.frozen) { locked("corruption"); return; }
        hideBrush(); showBrushSprite(); lastDab = null; dabAlong(areaStroke.start);
      }
      if (areaStroke.frozen) return;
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
    if (dragEdge) {
      const d = dragEdge; dragEdge = null; swallow(e); sizeLabel(null);
      if (d.km !== d.km0) updateWard(d.ward.id, { km: +d.km.toFixed(2) }); else openWardHud(d.ward.id, { x: e.clientX, y: e.clientY });
      return;
    }
    if (dragName) {
      const d = dragName; dragName = null; swallow(e);
      if (d.to) save(a => { const q = a.places.find(x => x.id === d.place.id); if (q) Object.assign(q, d.to); });
      else editPlace(d.place);
      return;
    }
    if (dragWard) {
      const d = dragWard; dragWard = null; swallow(e);
      if (d.moved) { const { u, v } = toUV(cpt(e)); moveHome("wards", d.ward.id, u, v); }
      else openWardHud(d.ward.id, d.client);
      return;
    }
    if (dragLord) {
      const d = dragLord; dragLord = null; swallow(e);
      if (d.moved) { const { u, v } = toUV(cpt(e)); moveHome("lords", d.lord.id, u, v); }
      else openAreaHud(d.lord.id, { x: e.clientX, y: e.clientY });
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
      if (!st.moved) { if (st.hit) openAreaHud(st.hit, st.client); return; }
      if (st.frozen) return;
      st.end = { x: e.clientX, y: e.clientY };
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
    if (e.key === "Escape" && !document.querySelector(".ts-mark-card")) { drawing = null; clearPreview(); if (selection.size) select([]); else setCartoTool(null); }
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
/** A distance written next to the pointer. */
let label = null;
function sizeLabel(pt, text) {
  if (!pt) { if (label && !label.destroyed) label.destroy(); label = null; return; }
  if (!label || label.destroyed) { label = new PIXI.Text("", { fontFamily: ["Cinzel", "serif"], fontWeight: "700", fontSize: 40, fill: 0xfff4dc, lineJoin: "round", stroke: 0x1a1210, strokeThickness: 10 }); label.eventMode = "none"; label.zIndex = 1200; label.anchor.set(0, 1); canvas.interface.addChild(label); }
  label.text = text; label.scale.set(px(0.5)); label.position.set(pt.x + px(14), pt.y - px(8));
}
export function teardownCarto() { dragEdge = null; label = null; dragName = null; dragWard = null; areaStroke = null; areaOverlay = null; closeAreaHud(); dragLord = null; carto.lordId = null; selection = new Set(); placesView.asPlayer = false; areaDrag = null; areasG = null; drawing = null; dragPlace = null; painting = false; preview = null; brushSprite = null; ring = null; mask = null; carto.tool = null; editing.on = false; }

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
  await adoptArea(other, atlasOf().areas.find(x => x.sceneId === sceneId));
  ui.notifications.info(`${other?.name}: it now shows this map's corruption over the area you marked.`);
  drawAreas();
}
/** A linked area map takes its scale, colours and climate from this world map (unless it was set up on its own). */
async function adoptArea(scene, area) {
  if (!scene || !area || (getCalibration(scene) && !getCalibration(scene).fromWorld)) return;
  const cal = areaCalibration(canvas.scene, area, scene), mine = profileOf(canvas.scene), up = { [`flags.${MODULE_ID}.mapRole`]: "area" };
  if (cal) up[`flags.${MODULE_ID}.calibration`] = { ...cal, fromWorld: true };
  if (mine && !profileOf(scene)) up[`flags.${MODULE_ID}.mapProfile`] = { ...foundry.utils.deepClone(mine), hand: null, climate: { ...mine.climate, zones: (mine.climate?.zones ?? []).map(z => ({ ...z, ...toArea(area, z.u, z.v), r: z.r / (area.u1 - area.u0) })) } };
  await scene.update(up);
}
/** The world map got another size: every area map that takes its scale from it follows. */
export async function readoptAreas(world) {
  for (const area of atlasOf(world).areas) {
    const s = game.scenes.get(area.sceneId), old = getCalibration(s); if (!old?.fromWorld) continue;
    const cal = areaCalibration(world, area, s); if (cal) await s.update({ [`flags.${MODULE_ID}.calibration`]: { ...cal, fromWorld: true } });
  }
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
    content: `<div class="ts-place-form"><label>Name <input type="text" name="name" placeholder="e.g. Act 2 — the Corruption" autofocus></label></div>`,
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
/** A painted map has its own names, rivers and roads: they stay, and what the campaign added comes on top. */
async function copyToPainted(target, theirs) {
  const base = target.getFlag(MODULE_ID, "painted").base, from = canvas.scene;
  if (lens) return ui.notifications.warn("Close the Chronicle first.");
  if (base !== "tarlan") return ui.notifications.warn("That map shows only a region. Choose the painted continent.");
  const old = liveOf(from), regions = (old.areas ?? []).filter(x => game.scenes.get(x.sceneId)), book = eventsOf(from).length + stagesOf(from).length;
  const pick = await foundry.applications.api.DialogV2.wait({ window: { title: `The campaign on ${target.name}` }, classes: ["tarlan-sandbox", "embermark", "ts-place-dialog"],
    content: `<p><b>Move</b> takes everything along for good: places, corruption, lords and circles, the whole Chronicle${book ? ` (${book} ${book === 1 ? "entry" : "entries"} and every day written down)` : ""}, ${regions.length ? `the ${regions.length === 1 ? "region map" : `${regions.length} region maps`} linked here` : "links to region maps"}, map notes and the players' tokens.</p>
      <p><b>${esc(from.name)}</b> is then put to rest: it stays in your scenes with everything on it, as a plain picture. <i>Map setup</i> there wakes it again.</p>
      <p><b>Copy</b> only brings what is drawn, to look at. This map goes on as it is.</p><p>The painted map keeps its own names, rivers and roads.</p>`,
    buttons: [{ action: "move", label: "Move the campaign", icon: "fa-solid fa-truck-moving", default: true }, { action: "copy", label: "Only copy", icon: "fa-solid fa-copy" }, { action: "no", label: "Not now", icon: "fa-solid fa-xmark" }], rejectClose: false }).catch(() => null);
  if (pick !== "move" && pick !== "copy") return;
  const next = { ...onPainted(foundry.utils.deepClone(old), theirs), hidden: old.hidden ?? {}, areas: pick === "move" ? foundry.utils.deepClone(regions).concat((theirs.areas ?? []).filter(x => !regions.some(r => r.sceneId === x.sceneId) && game.scenes.get(x.sceneId))) : theirs.areas ?? [] };
  await target.update({ [`flags.${MODULE_ID}.${FLAG}`]: next, ...(pick === "move" ? bookFor(from, target) : {}) });
  if (pick === "copy") return ui.notifications.info(`Copied to ${target.name}.`);
  // tokens and notes stand on the same spot of the land
  const a = sceneRect(from), b = sceneRect(target), put = (d, w = 0, h = 0, W = w, H = h) => ({ ...d, x: Math.round(b.x + (d.x + w / 2 - a.x) / a.width * b.width - W / 2), y: Math.round(b.y + (d.y + h / 2 - a.y) / a.height * b.height - H / 2) }), bare = (d) => { const o = d.toObject(); for (const k of ["_id", "level", "levels", "_stats", "sort"]) delete o[k]; return o; };
  const here = new Set(target.tokens?.map?.(t => t.actorId) ?? []), tokens = (from.tokens?.filter?.(t => (t.getFlag(MODULE_ID, "party") || t.actor?.hasPlayerOwner) && !here.has(t.actorId)) ?? []).map(t => { const o = bare(t), ga = from.grid.size, gb = target.grid.size; return put(o, o.width * ga, o.height * ga, o.width * gb, o.height * gb); });
  const has = new Set(target.notes?.map?.(n => `${n.entryId}/${n.pageId}`) ?? []), notes = (from.notes?.filter?.(n => !has.has(`${n.entryId}/${n.pageId}`)) ?? []).map(n => put(bare(n)));
  for (const [type, data] of [["Token", tokens], ["Note", notes]]) if (data.length) await target.createEmbeddedDocuments(type, data).catch(err => { console.warn(`${MODULE_ID} | move`, err); ui.notifications.warn(`The ${type === "Token" ? "tokens" : "map notes"} could not be moved: drag them over by hand.`); });
  await from.update({ [`flags.${MODULE_ID}.mapRole`]: "none" });
  closeAreaHud(); setCartoTool(null); await target.view(); ui.notifications.info(`The campaign now lives on ${target.name}.`, { permanent: true });
}
export async function copyToScene() {
  const id = await pickScene("Copy everything drawn here to…", null);
  if (!id || id === canvas.scene.id) return;
  const target = game.scenes.get(id), theirs = target.getFlag(MODULE_ID, FLAG) ?? {};
  if (target.getFlag(MODULE_ID, "painted") && !canvas.scene.getFlag(MODULE_ID, "painted")) return copyToPainted(target, theirs);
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
/** Change a lord or a circle where it is really kept (this map, or the world map this one is part of). */
async function updateHome(kind, id, changes, h = homeOf(kind, id)) {
  if (!h) return;
  await save(a => { const x = a[kind].find(q => q.id === id); if (x) Object.assign(x, changes); }, h.scene);
}
const homeUV = (h, u, v) => { const p = h?.area ? toWorldUV(h.area, u, v) : { u, v }; return { u: +p.u.toFixed(5), v: +p.v.toFixed(5) }; };
const moveHome = (kind, id, u, v) => updateHome(kind, id, homeUV(homeOf(kind, id), u, v));

export const updateLord = (id, changes) => updateHome("lords", id, changes);
export async function removeLord(id) {
  const h = homeOf("lords", id); if (!h) return;
  const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: "Remove corrupted area" }, content: `<p>Remove <b>${h.item.name ?? "this area"}</b>${h.item.actor ? " and its lord" : ""} from the map?</p>` }).catch(() => false);
  if (!ok) return false;
  if (carto.lordId === id) { carto.lordId = null; hideBrush(); }
  await save(a => { a.lords = a.lords.filter(q => q.id !== id); }, h.scene);
  return true;
}
const DEFAULT_NAME = /^(Corrupted|Blighted) area|^Corruption Lord/;
/** What the players may call this land: the name the GM gave it, never "Corrupted area 3". */
const landOf = (l) => l.land || (!l.actor && !DEFAULT_NAME.test(l.name ?? "") ? l.name : "") || "";
/**
 * An NPC takes a corrupted area: the first lord of a land without one, a usurper in place of a living
 * lord, or — on land whose lord has fallen — a new one, and the corruption comes back with him.
 */
export async function assignLordActor(id, actor, pt = null) {
  const h = homeOf("lords", id); if (!h) return;
  const l = h.item, fallen = l.alive === false, other = l.actor && l.actor !== actor.uuid;
  if (fallen && !other && l.actor) return restoreLord(id);
  let show = false, line;
  if (fallen || other) {
    const land = landOf(l) || "this land";
    const ask = await askToShow(fallen ? `${actor.name} claims ${land}` : `${actor.name} overthrows ${l.name}`,
      fallen ? `<p><b>${esc(l.name)}</b> has fallen here. With <b>${esc(actor.name)}</b> the corruption takes the whole area back.</p>` : `<p><b>${esc(actor.name)}</b> rules here from now on, in place of <b>${esc(l.name)}</b>.</p>`, l.revealed && !l.secret, fallen ? `claims ${landOf(l) || "the land of the fallen"}` : `overthrows ${l.name}`);
    if (!ask) return;
    show = ask.show; line = ask.sub;
  }
  let at = null;
  if (pt) { const { u, v } = toUV(pt); at = homeUV(h, u, v); }
  else if (!Number.isFinite(l.u) || fallen) {
    at = await domainCenter(l.domain);
    // on an area map the heart may lie elsewhere in the world: seat him where the panel was opened instead
    if (at && h.area && hudAt) { const q = toArea(h.area, at.u, at.v); if (q.u < 0 || q.v < 0 || q.u > 1 || q.v > 1) at = homeUV(h, hudAt.u, hudAt.v); }
  }
  const portrait = (actor.img && !actor.img.includes("mystery-man")) ? actor.img : (actor.prototypeToken?.texture?.src || actor.img);   // the portrait, not the framed token
  const next = { actor: actor.uuid, name: actor.name, img: portrait, land: landOf(l), alive: true, defeatedDay: null,
    ...(at ? { u: +at.u.toFixed(5), v: +at.v.toFixed(5) } : {}), ...(show ? { revealed: true, secret: false } : other || fallen ? { revealed: false } : {}),
    past: other ? [...(l.past ?? []), { name: l.name, img: l.img, actor: l.actor, fell: fallen, day: fallen ? l.defeatedDay ?? today() : today() }].slice(-12) : l.past ?? [] };
  if (show) {
    await tellMoment({ kind: "rise", ...await stageOf({ ...h, item: { ...l, ...next } }), grow: fallen, name: actor.name, img: portrait, sub: line ?? (fallen ? `claims ${next.land || "the land of the fallen"}` : `overthrows ${l.name}`) }, h.scene);
    await turnOf("rise");
  }
  await updateHome("lords", id, next, h);
}
/** Everyone watches the corruption break out in the shape it was painted (and meets its lord, if he is to be seen). */
/** What is read under the name when an area is shown to everyone, unless the GM wrote something else. */
const areaLine = (l) => { const land = landOf(l); return l.actor ? l.secret ? `takes ${land || "this land"}` : `rules ${land || "this land"}` : land ? "is lost to the corruption" : ""; };
export async function unleashArea(id) {
  const h = homeOf("lords", id); if (!h) return;
  const l = h.item, land = landOf(l), hidden = !!l.secret, lord = !!l.actor;
  closeAreaHud(); setCartoTool(null);
  const words = lord ? { name: l.name, img: l.img } : { name: land || "The corruption spreads" };
  words.sub = l.motto ?? areaLine(l);
  const kind = lord ? "rise" : "emerge";
  await tellMoment({ kind, ...await stageOf(h), grow: hidden || !lord, ...words }, h.scene);
  await turnOf(kind);
  await updateHome("lords", id, { secret: false, ...(lord ? { revealed: true } : {}) }, h);
}
/** Where a lord sits and how far his land reaches, for the camera (world map coordinates of his home scene). */
async function stageOf(h) {
  const l = h.item, info = l.domain ? (await preloadDomains([l.domain]), domainInfoSync(l.domain)) : null;
  const u = Number.isFinite(l.u) ? l.u : info?.cu ?? 0.5, v = Number.isFinite(l.v) ? l.v : info?.cv ?? 0.5;
  const [x0, y0, x1, y1] = info?.box ?? [u - 0.05, v - 0.05, u + 0.05, v + 0.05];
  const k = h.scene.width / h.scene.height || 4 / 3, far = Math.max(...[[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([a, b]) => Math.hypot(a - u, (b - v) / k)));
  return { u, v, far: +far.toFixed(4), lord: l.id, r: Math.max(0.03, Math.min(0.35, Math.hypot(x1 - x0, y1 - y0) * 0.5)) };
}
/** The lord falls: his land starts to heal from where he fell — and everyone may watch it happen. */
export async function defeatLord(id, given = null) {
  const h = given?.home ?? homeOf("lords", id); if (!h) return;
  const l = h.item, days = Number.isFinite(l.cleanseDays) ? l.cleanseDays : LORD_DEFAULTS.cleanseDays;
  const ask = given ?? await askToShow(`${l.name} is defeated`, `<p>The corruption starts to lift from where he fell and is gone from this area ${days > 0 ? `in <b>${days} days</b>` : "<b>at once</b>"} (change this in the area's panel).</p>`, l.revealed && !l.secret, `has fallen, and ${landOf(l) || "the land"} begins to heal`);
  if (!ask) return;
  if (ask.show) { await tellMoment({ kind: "fall", day: l.slain ?? null, ...await stageOf(h), name: l.name, img: l.img, sub: ask.sub ?? `has fallen, and ${landOf(l) || "the land"} begins to heal` }, h.scene); await turnOf("fall"); }
  await updateHome("lords", id, { alive: false, slain: null, defeatedDay: given?.day ?? l.slain ?? today(), ...(ask.show ? { revealed: true, secret: false } : {}) }, h);
  if (lens) return;
  if (!ask.show) { const q = await stageOf(h); Hooks.callAll("tarlanSandbox.moment", { kind: "fall", day: l.slain ?? null, name: l.name, img: l.img, sub: ask.sub ?? `has fallen${landOf(l) ? ` in ${landOf(l)}` : ""}`, u: q.u, v: q.v, hidden: !l.revealed || l.secret }, h.scene); }
  Hooks.callAll("tarlanSandbox.lordFell", l, h.scene);
  ChatMessage.create({ speaker: { alias: "The Corruption" }, whisper: (ask.show || (l.revealed && !l.secret)) ? [] : ChatMessage.getWhisperRecipients("GM"),
    content: `<p><b>${esc(l.name)} has fallen.</b> The ash begins to lift; day by day the corruption recedes from the land he held.</p>` });
}
/** Set how far a living lord has already corrupted his domain (0–100%), without waiting for days to pass. */
export async function setLordProgress(id, pct) {
  await save(a => { const l = a.lords.find(q => q.id === id); if (l) l.day0 = today() - Math.round(Math.max(0, Math.min(1, pct / 100)) * Math.max(1, l.days)); });
}
export async function restoreLord(id) {
  const h = homeOf("lords", id); if (!h) return;
  const ask = await askToShow(`${h.item.name} rises again`, "<p>The corruption takes this whole area back.</p>", false, landOf(h.item) ? `rises again in ${landOf(h.item)}` : "rises again");
  if (!ask) return;
  if (ask.show) { await tellMoment({ kind: "rise", ...await stageOf(h), grow: true, name: h.item.name, img: h.item.img, sub: ask.sub ?? "rises again" }, h.scene); await turnOf("rise"); }
  await updateHome("lords", id, { alive: true, defeatedDay: null, ...(ask.show ? { revealed: true, secret: false } : {}) }, h);
}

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
  if (pt) { const { u, v } = toUV(pt); await preloadDomains(visibleOn("lords").map(l => l.domain)); target = blightAt(u, v)?.id ?? null; }
  target ??= carto.lordId;
  if (!target) return ui.notifications.info("Drop him inside a corrupted area.");
  await assignLordActor(target, actor, pt);
  selectLord(target);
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
      u: null, v: null, alive: true, day0: today(), revealed: false, secret: true, ...LORD_DEFAULTS });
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

/* ---------------------------------------------------------------- corrupted areas: paint, overlays, in-map panel */
/** The area under a map point (uses already-decoded domains; they are preloaded with the tool). Living ones first. */
function blightAt(u, v) {
  let fallen = null;
  for (const l of visibleOn("lords").reverse()) {
    const p = l._area ? toWorldUV(l._area, u, v) : { u, v };
    if (!domainInfoSync(l.domain)?.has(p.u, p.v)) continue;
    if (l.alive !== false) return l;
    fallen ??= l;
  }
  return fallen;
}
/** Start a stroke on a fresh brush canvas holding the area's current shape (or nothing, for a new area). */
function freshMask(lord) {
  const [w, h] = maskSize();
  mask = document.createElement("canvas"); mask.width = w; mask.height = h;
  maskCtx = mask.getContext("2d", { willReadFrequently: true });
  const info = domainInfoSync(lord?.domain), A = lord?._area;
  if (info && A) { const kx = w / (A.u1 - A.u0), ky = h / (A.v1 - A.v0); maskCtx.drawImage(info.img, -A.u0 * kx, -A.v0 * ky, kx, ky); }
  else if (info) maskCtx.drawImage(info.img, 0, 0, w, h);
  dirty = false; strokeDabs = [];
}
async function commitArea(st) {
  const dabs = strokeDabs; dirty = false; strokeDabs = [];
  const h = st.target ? homeOf("lords", st.target) : null, w = worldOf();
  const scene = h?.scene ?? w?.scene ?? canvas.scene, area = h ? h.area : w?.area ?? null;
  let url = null;
  if (area) {
    // the stroke was made on an area map: the land it corrupts belongs to the world map
    const [W, H] = sceneMaskSize(scene), c = document.createElement("canvas"); c.width = W; c.height = H;
    const x = c.getContext("2d", { willReadFrequently: true }), info = domainInfoSync(h?.item.domain);
    if (info) x.drawImage(info.img, 0, 0, W, H);
    stampDabs(x, dabsToWorld(dabs, area), W, H, { solid: true });
    url = anyInk(x, W, H) ? c.toDataURL("image/png") : null;
  } else url = maskIsEmpty() ? null : mask.toDataURL("image/png");
  if (h) {
    if (!url) { await save(a => { a.lords = a.lords.filter(q => q.id !== st.target); }, scene); carto.lordId = null; }
    else await save(a => { const l = a.lords.find(q => q.id === st.target); if (l) l.domain = url; }, scene);
  } else if (url) {
    const id = newId(), names = new Set(atlasOf(scene).lords.map(l => l.name));
    let n = 1; while (names.has(`Corrupted area ${n}`)) n++;
    await save(a => { a.lords.push({ id, name: `Corrupted area ${n}`, actor: null, img: null, u: null, v: null, domain: url,
      alive: true, day0: today(), revealed: false, secret: !staging(), ...LORD_DEFAULTS }); }, scene);
    carto.lordId = id; st.made = id;
  }
  hideBrush();
  await preloadDomains(visibleOn("lords").map(l => l.domain));
  refreshAreaOverlays(); emit();
  if (st.made && !areaStroke && carto.tool === "lords") openAreaHud(st.made, besideArea(st.made) ?? st.end ?? st.client);
}
/** A spot on screen next to an area, so its panel never covers what is being painted. */
function besideArea(id) {
  const h = homeOf("lords", id), info = domainInfoSync(h?.item.domain); if (!info) return null;
  const [x0, y0, x1] = info.box, m = canvas.stage.worldTransform;
  const at = (u, v) => { const q = h.area ? toArea(h.area, u, v) : { u, v }, p = fromUV(q.u, q.v); return m.apply(new PIXI.Point(p.x, p.y)); };
  const a = at(x0, y0), b = at(x1, y0), y = Math.max(40, a.y);
  if (b.x + 320 < window.innerWidth) return { x: b.x, y };
  return a.x > 330 ? { x: a.x - 330, y } : null;
}

/** While the tool is on, every area shows as a red wash (the selected one stronger) so you can see what you painted. */
let areaOverlay = null;
function clearAreaOverlays() { if (areaOverlay && !areaOverlay.destroyed) areaOverlay.destroy({ children: true, texture: true }); areaOverlay = null; }
export async function refreshAreaOverlays() {
  if (carto.tool !== "lords" || !canvas?.ready) return clearAreaOverlays();
  const list = visibleOn("lords").filter(l => l.domain);
  await preloadDomains(list.map(l => l.domain));
  clearAreaOverlays();
  if (carto.tool !== "lords") return;
  const r = mapRect();
  areaOverlay = new PIXI.Container(); areaOverlay.eventMode = "none"; areaOverlay.zIndex = 890;
  for (const l of list) {
    const info = domainInfoSync(l.domain); if (!info) continue;
    const sp = new PIXI.Sprite(PIXI.Texture.from(info.solid));
    const A = l._area, w = A ? r.width / (A.u1 - A.u0) : r.width, h = A ? r.height / (A.v1 - A.v0) : r.height;
    sp.position.set(r.x - (A ? A.u0 * w : 0), r.y - (A ? A.v0 * h : 0)); sp.width = w; sp.height = h;
    sp.tint = l.alive === false ? 0x6f8f5a : l.secret ? 0xd08a2a : 0xa3201f;
    sp.alpha = l.id === carto.lordId ? 0.42 : 0.22;
    areaOverlay.addChild(sp);
  }
  const clip = new PIXI.Graphics().beginFill(0xffffff).drawRect(r.x, r.y, r.width, r.height).endFill();
  areaOverlay.addChild(clip); areaOverlay.mask = clip;     // a world area may reach beyond this map
  canvas.interface.addChild(areaOverlay);
}

/* the panel that opens where you click inside an area */
let hud = null, hudId = null, hudAt = null;   // hudAt: the map point the panel was opened at
export function closeAreaHud() { hud?.remove(); hud = null; hudId = null; }
function refreshAreaHud() {
  if (hudId?.startsWith?.("ward:")) { openWardHud(hudId.slice(5), null, true); return; }
  if (hudId) { const pos = hud ? { x: parseFloat(hud.style.left), y: parseFloat(hud.style.top) } : null; openAreaHud(hudId, pos, true); } }
function openAreaHud(id, at, keep = false) {
  const l = homeOf("lords", id)?.item;
  if (!l) return closeAreaHud();
  if (at && !keep) hudAt = toUV(canvas.canvasCoordinatesFromClient(at));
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
      ${l.actor ? `<img src="${esc(l.img)}" alt=""><div><b>${esc(l.name)}</b><small>${dead ? "Fallen. Drag another NPC here and he claims this land" : "Rules this area. Drag another NPC here to overthrow him"}</small></div>`
        : `<i class="fa-solid fa-user-plus"></i><div><b>Add a lord</b><small>Drag an NPC from the sidebar here</small></div>`}
    </div>
    ${l.actor ? `<label class="ts-area-land">His land <input type="text" name="land" value="${esc(l.land)}" placeholder="e.g. The Vale of Ash"></label>` : ""}
    ${l.past?.length ? `<div class="ts-area-past"><span>Before him</span>${l.past.map(q => `<img src="${esc(q.img)}" alt="" class="${q.fell ? "fell" : ""}" title="${esc(q.name)} — ${q.fell ? "fallen" : "overthrown"}">`).join("")}</div>` : ""}
    ${dead ? (lordFade(l) >= 1 ? `<p class="ts-area-status"><i class="fa-solid fa-seedling"></i> The lord has fallen; this land is clean.</p>`
      : `<p class="ts-area-status"><i class="fa-solid fa-seedling"></i> The corruption is lifting — ${Math.round(lordFade(l) * 100)}%, clean in ${lordDaysLeft(l)} ${lordDaysLeft(l) === 1 ? "day" : "days"}. <a data-a="cleannow">Clean now</a></p>`) : ""}
    ${l.actor ? `<label class="ts-area-fade">Fades over <input type="number" name="cleanseDays" min="0" max="365" value="${Number.isFinite(l.cleanseDays) ? l.cleanseDays : LORD_DEFAULTS.cleanseDays}"> days after he falls</label>` : ""}
    <div class="ts-area-sees"><span>Players see</span>
      <button type="button" data-a="secret" class="${l.secret ? "" : "on"}" title="${l.secret ? "Only you see this corruption" : "Players see the corrupted land"}"><i class="fa-solid ${l.secret ? "fa-eye-slash" : "fa-eye"}"></i> The land</button>
      ${l.actor ? `<button type="button" data-a="eye" class="${l.revealed && !l.secret ? "on" : ""}" ${l.secret ? "disabled" : ""} title="${l.revealed ? "Players see the lord's seal" : "Players don't know who rules here"}"><i class="fa-solid ${l.revealed && !l.secret ? "fa-eye" : "fa-eye-slash"}"></i> The lord</button>` : ""}
    </div>
    ${l.alive === false || staging() ? "" : `<label class="ts-area-land">Under the name <input type="text" name="motto" maxlength="120" value="${esc(l.motto ?? areaLine(l))}" placeholder="nothing" title="What everyone reads when you show it"></label>`}
    ${dead || staging() ? "" : `<button type="button" class="ts-show" data-a="unleash"><i class="fa-solid fa-wand-sparkles"></i> ${l.secret ? "Unleash it before everyone" : l.actor && !l.revealed ? "Reveal its lord to everyone" : "Show it to everyone again"}</button>`}
    <footer>
      ${l.actor ? (dead ? `<button type="button" data-a="restore"><i class="fa-solid fa-rotate-left"></i> Rises again</button>`
        : `<button type="button" class="kill" data-a="defeat"><i class="fa-solid fa-khanda"></i> Defeated!</button>`) : `<span></span>`}
      <button type="button" data-a="delete" title="Delete this area"><i class="fa-solid fa-trash"></i></button>
    </footer>`;
  document.body.appendChild(hud);
  hud.style.top = `${Math.max(10, Math.min(parseFloat(hud.style.top), window.innerHeight - hud.offsetHeight - (staging() ? 220 : 10)))}px`;
  const on = (sel, ev, fn) => hud.querySelector(sel)?.addEventListener(ev, fn);
  on('[name="name"]', "change", (e) => updateLord(id, { name: e.target.value.trim() || l.name }));
  on('[data-a="close"]', "click", () => { closeAreaHud(); refreshAreaOverlays(); });
  on('[data-a="unleash"]', "click", () => unleashArea(id));
  on('[name="motto"]', "change", (e) => updateLord(id, { motto: e.target.value.trim() }));
  on('[name="land"]', "change", (e) => updateLord(id, { land: e.target.value.trim() }));
  on('[data-a="secret"]', "click", () => updateLord(id, { secret: !l.secret }));
  on('[data-a="eye"]', "click", () => updateLord(id, { revealed: !l.revealed }));
  on('[data-a="defeat"]', "click", () => defeatLord(id));
  on('[data-a="restore"]', "click", () => restoreLord(id));
  on('[data-a="cleannow"]', "click", () => updateLord(id, { defeatedDay: today() - 9999 }));
  on('[name="cleanseDays"]', "change", (e) => updateLord(id, { cleanseDays: Math.max(0, Math.min(365, Math.round(Number(e.target.value) || 0))) }));
  on('[data-a="delete"]', "click", async () => { if (await removeLord(id)) closeAreaHud(); });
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
let lastScript = "dwarven";
/** A new circle is easy to see on this map, whatever its scale. */
const startKm = (scene) => nice(mapWidthKm(scene ?? canvas.scene) * 0.03, 1);
async function createWard(pt, client) {
  const { u, v } = toUV(pt);
  if (u < 0 || v < 0 || u > 1 || v > 1) return;
  const id = newId(), w = worldOf(), at = homeUV(w, u, v);   // on an area map the circle stands on the world map
  await save(a => { a.wards.push({ id, name: lens?.wardName ?? "Circle of protection", kind: "ritual", script: lastScript, inscription: "", color: null, km: startKm(w?.scene), ...at, item: null, broken: false, revealed: staging() }); }, w?.scene ?? canvas.scene);
  openWardHud(id, client);
}
/** Can this map's size be edited (Tarlan's own maps were measured by hand)? */
export const isMapSized = (scene = worldOf()?.scene ?? canvas.scene) => !!profileOf(scene);
export const updateWard = (id, changes) => updateHome("wards", id, changes);
/** Players watch the circle being drawn on the map. */
function besideWard(id) {
  const w = visibleOn("wards").find(q => q.id === id); if (!w) return null;
  const c = fromUV(w.u, w.v), p = canvas.stage.worldTransform.apply(new PIXI.Point(c.x, c.y)), R = wardRadius(w) * canvas.stage.scale.x + 26;
  const x = p.x + R + 300 < window.innerWidth ? p.x + R : p.x - R - 300 > 0 ? p.x - R - 290 : null;
  return x === null ? null : { x, y: p.y - 200 };
}
export const WARD_LINE = "The darkness cannot cross this line";
export async function raiseWard(id) {
  const h = homeOf("wards", id); if (!h) return;
  closeAreaHud();
  await tellMoment({ kind: "ward", u: h.item.u, v: h.item.v, km: h.item.km, script: scriptOf(h.item), inscription: h.item.inscription ?? null, color: h.item.color ?? null, name: h.item.name, sub: h.item.motto ?? WARD_LINE }, h.scene);
  await turnOf("ward");
  await updateHome("wards", id, { revealed: true, broken: false }, h);
}
export async function toggleWard(id) {
  const h = homeOf("wards", id); if (!h) return;
  if (h.item.broken) return updateWard(id, { broken: false });
  const ask = await askToShow(`${h.item.name} falls`, "<p>The circle breaks and the corruption may enter again.</p>", h.item.revealed, "The circle is broken");
  if (!ask) return;
  if (ask.show) { await tellMoment({ kind: "wardfall", u: h.item.u, v: h.item.v, km: h.item.km, script: scriptOf(h.item), inscription: h.item.inscription ?? null, color: h.item.color ?? null, name: h.item.name, sub: ask.sub ?? "The circle is broken" }, h.scene); await turnOf("wardfall"); }
  await updateHome("wards", id, { broken: true, ...(ask.show ? { revealed: true } : {}) }, h);
}
function openWardHud(id, at, keep = false) {
  const w = homeOf("wards", id)?.item;
  if (!w) return closeAreaHud();
  const pos = keep && hud ? { x: parseFloat(hud.style.left), y: parseFloat(hud.style.top) } : besideWard(id) ?? { x: (at?.x ?? 200) + 14, y: (at?.y ?? 200) - 20 };
  const wide = mapWidthKm(homeOf("wards", id).scene), lo = wide * 0.002, hi = wide * 0.5;
  hud?.remove();
  hudId = `ward:${id}`;
  hud = document.createElement("div");
  hud.className = "tarlan-sandbox embermark ts-area-hud ts-ward-hud";
  hud.style.left = `${Math.min(pos.x, window.innerWidth - 300)}px`; hud.style.top = `${Math.min(Math.max(10, pos.y), window.innerHeight - 340)}px`;
  const kinds = Object.entries(WARD_KINDS).map(([k, d]) => `<button type="button" data-kind="${k}" class="${w.kind === k ? "on" : ""}"><i class="fa-solid ${d.fa}"></i> ${d.label}</button>`).join("");
  hud.innerHTML = `
    <header><input type="text" name="name" value="${esc(w.name)}"><button type="button" data-a="close" title="Close"><i class="fa-solid fa-xmark"></i></button></header>
    <div class="ts-ward-kinds">${kinds}</div>
    <div class="ts-rune-scripts">${Object.entries(SCRIPTS).map(([k, q]) => `<button type="button" data-script="${k}" class="${k === scriptOf(w) ? "on" : ""}" style="--rune:#${(k === scriptOf(w) ? colorOf(w) : q.color).toString(16).padStart(6, "0")}" title="${q.label} runes">${runesSVG(k, "rae", { h: 20 })}<small>${q.label}</small></button>`).join("")}</div>
    <label class="ts-rune-text">The runes say <input type="text" name="inscription" maxlength="90" value="${esc(w.inscription)}" placeholder="${esc(w.name)}"></label>
    <label class="ts-rune-text">Under its name <input type="text" name="motto" maxlength="120" value="${esc(w.motto ?? WARD_LINE)}" placeholder="nothing" title="What everyone reads when the circle rises"></label>
    <div class="ts-rune-line" style="color:#${colorOf(w).toString(16).padStart(6, "0")}">${runesSVG(scriptOf(w), plain(w.inscription) || w.name, { h: 18 })}</div>
    <div class="ts-rune-tools"><label title="The colour of its light">Light <input type="color" name="color" value="#${colorOf(w).toString(16).padStart(6, "0")}"></label>${w.color ? `<a data-a="uncolor">Default</a>` : "<span></span>"}<button type="button" data-a="alphabet" title="Download this alphabet as a picture, to hand to your players"><i class="fa-solid fa-scroll"></i> Alphabet</button></div>
    <div class="ts-ward-size"><span>Radius</span><input type="range" name="km" min="0" max="1000" step="1" value="${toSlide(w.km, lo, hi)}" aria-label="Radius">
      <input type="number" name="kmExact" value="${+(w.km / per()).toFixed(1)}" min="0.1" step="any" aria-label="Radius"><select name="unit" aria-label="Unit"><option value="km" ${unitNow() === "km" ? "selected" : ""}>km</option><option value="mi" ${unitNow() === "mi" ? "selected" : ""}>mi</option></select></div>
    <small class="ts-ward-tip">Or drag the circle's line on the map. This map is ${showKm(wide)} wide${isMapSized() ? ` <a data-a="mapsize">change</a>` : ""}.</small>
    <div class="ts-area-lord ${w.item ? "has" : ""}" data-drop>
      ${w.item ? `<img src="${esc(w.itemImg)}" alt=""><div><b>${esc(w.itemName)}</b><small>Players click the circle to see it</small></div>`
        : `<i class="fa-solid fa-gem"></i><div><b>Link the artifact</b><small>Drag an item or journal here (optional)</small></div>`}
    </div>
    ${w.revealed || w.broken || staging() ? "" : `<p class="ts-ward-wait"><i class="fa-solid fa-eye-slash"></i> Not raised yet. Only you see it, and it holds nothing back.</p>`}
    ${w.broken || staging() ? "" : `<button type="button" class="ts-show" data-a="raise"><i class="fa-solid fa-wand-sparkles"></i> Raise it before everyone</button>`}
    ${staging() || practising() ? "" : `<button type="button" class="ts-show ts-ritual-go" data-a="ritual" title="Everyone holds a rune on their own screen, together"><i class="fa-solid fa-hands"></i> Ritual with the players</button>`}
    <footer>
      <button type="button" data-a="eye" title="${w.revealed ? "It stands, and players see it" : "Raise it quietly: players see it and the corruption gives way"}"><i class="fa-solid ${w.revealed ? "fa-eye" : "fa-eye-slash"}"></i></button>
      <button type="button" class="${w.broken ? "" : "kill"}" data-a="fall">${w.broken ? `<i class="fa-solid fa-rotate-left"></i> Restore the ward` : `<i class="fa-solid fa-heart-crack"></i> The ward falls`}</button>
      <button type="button" data-a="delete" title="Remove"><i class="fa-solid fa-trash"></i></button>
    </footer>`;
  document.body.appendChild(hud);
  hud.style.top = `${Math.max(10, Math.min(parseFloat(hud.style.top), window.innerHeight - hud.offsetHeight - (staging() ? 220 : 10)))}px`;
  const on = (sel, ev, fn) => hud.querySelector(sel)?.addEventListener(ev, fn);
  on('[name="name"]', "change", (e) => updateWard(id, { name: e.target.value.trim() || w.name }));
  const slid = (e) => nice(fromSlide(Number(e.target.value), lo, hi) / per(), 2) * per();
  on('[name="km"]', "input", (e) => { const km = slid(e); hud.querySelector('[name="kmExact"]').value = +(km / per()).toFixed(1); previewWard(id, km); });
  on('[name="km"]', "change", (e) => updateWard(id, { km: +slid(e).toFixed(2) }));
  on('[name="kmExact"]', "change", (e) => { const v = Number(e.target.value) * per(); if (v > 0) updateWard(id, { km: +Math.min(v, wide).toFixed(2) }); });
  on('[name="unit"]', "change", async (e) => { await setUnit(e.target.value); openWardHud(id, null, true); });
  on('[data-a="mapsize"]', "click", async () => { closeAreaHud(); setCartoTool(null); (await import("./apps/map-setup.js")).MapSetup.open("size"); });
  for (const b of hud.querySelectorAll("[data-script]")) b.addEventListener("click", () => { lastScript = b.dataset.script; updateWard(id, { script: lastScript, color: null }); });
  on('[name="inscription"]', "input", (e) => { hud.querySelector(".ts-rune-line").innerHTML = runesSVG(scriptOf(w), plain(e.target.value) || w.name, { h: 18 }); });
  on('[name="motto"]', "change", (e) => updateWard(id, { motto: e.target.value.trim() }));
  on('[name="inscription"]', "change", (e) => updateWard(id, { inscription: e.target.value.trim() }));
  on('[name="color"]', "change", (e) => updateWard(id, { color: e.target.value }));
  on('[data-a="uncolor"]', "click", () => updateWard(id, { color: null }));
  on('[data-a="alphabet"]', "click", () => downloadAlphabet(scriptOf(w)));
  for (const b of hud.querySelectorAll("[data-kind]")) b.addEventListener("click", () => updateWard(id, { kind: b.dataset.kind }));
  on('[data-a="close"]', "click", () => closeAreaHud());
  on('[data-a="eye"]', "click", () => updateWard(id, { revealed: !w.revealed }));
  on('[data-a="fall"]', "click", () => toggleWard(id));
  on('[data-a="raise"]', "click", () => raiseWard(id));
  on('[data-a="ritual"]', "click", () => { const h = homeOf("wards", id); if (h) openRitual({ ...h.item, script: scriptOf(h.item), color: colorOf(h.item) }, () => raiseWard(id)).then(on => { if (on) closeAreaHud(); }); });
  on('[data-a="delete"]', "click", async () => { await save(a => { a.wards = a.wards.filter(q => q.id !== id); }, homeOf("wards", id)?.scene); closeAreaHud(); });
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

/** Apply heal dabs to corrupted areas; returns { areaId: newDataURL | null } for the ones the brush touched. */
async function healAreas(dabs, from = atlasOf().lords, size = maskSize()) {
  const lords = from.filter(l => l.domain);
  if (!lords.length) return null;
  await preloadDomains(lords.map(l => l.domain));
  const [w, h] = size, out = {};
  for (const l of lords) {
    const info = domainInfoSync(l.domain); if (!info) continue;
    const touched = dabs.some(([u, v, r]) => [[0, 0], [r, 0], [-r, 0], [0, r * w / h], [0, -r * w / h]].some(([du, dv]) => info.has(u + du, v + dv)));
    if (!touched) continue;
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const x = c.getContext("2d", { willReadFrequently: true });
    x.drawImage(info.img, 0, 0, w, h);
    stampDabs(x, dabs, w, h, { erase: true, firm: true });
    out[l.id] = anyInk(x, w, h) ? c.toDataURL("image/png") : null;
  }
  return Object.keys(out).length ? out : null;
}
