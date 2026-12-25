import { MODULE_ID } from "../constants.js";
import { staging, practising, atlasOf, visibleOn, homeOf, LAYERS, worldOf, corruptionPower, today, lordFade, lordDaysLeft } from "../atlas.js";
import { PLACE_TYPES, ZOOMS, view } from "../atlas-places.js";
import { Gazetteer } from "./gazetteer.js";
import { isMapScene, profileOf } from "../calibration.js";
import { show as showKm, mapWidthKm } from "../measure.js";
import { paintedOf, createPaintedScene } from "../painted.js";
import { Atelier } from "./atelier.js";
import { MapSetup } from "./map-setup.js";
import { previewBrush, carto, setCartoTool, onCartoChange, undoLast, canUndo, clearCorruption, setPower, toggleLayer,
  startSpread, stopSpread, consumeAll, pushBack, selectLord, addLord, updateLord, removeLord, defeatLord, restoreLord, assignLordActor, setLordProgress, linkLordRegion, lordsFromRegions, sceneRegions, selectNames, namesNow, tryNames, changeNames, togglePlayerView, toggleLock, setOpacity, selectedCount, actsOf, saveAct, loadAct, deleteAct, copyToScene, exportImage } from "../atlas-tools.js";

import { homeScene } from "../chronicle.js";
import { drawBorder, realmsOf, STATES } from "../realms.js";
import { sendOut, shipsOf, CRAFT } from "../ships.js";
import { openMark } from "../marks.js";
import { fromUV, toArea } from "../atlas.js";

/** Over to it, and open its card. */
function fly(id) {
  const home = homeScene(), it = realmsOf(home).find(r => r.id === id) ?? shipsOf(home).find(q => q.id === id); if (!it) return; const [u, v] = it.at ?? it.path[0], A = canvas.scene.id === home.id ? null : worldOf()?.area, q = A ? toArea(A, u, v) : { u, v }, p = fromUV(q.u, q.v);
  canvas.animatePan({ x: p.x, y: p.y, duration: 450 }); setTimeout(() => openMark(id), 520);
}
const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const TOOLS = [
  { id: "place",   label: "Places",     icon: "fa-solid fa-location-dot", hint: "Choose a kind below and click the map to add a place; click one to edit, drag to move. Drag its name to put it wherever you like. Shift-click selects several; Alt-drag duplicates; Delete removes the selection." },
  { id: "river",   label: "Rivers",     icon: "fa-solid fa-water",        hint: "Draw from the source to the mouth — rivers widen as they go. Alt-click a river to remove it." },
  { id: "road",    label: "Roads",      icon: "fa-solid fa-road",         hint: "Draw a road; it is painted dashed, like the map's own. Alt-click a road to remove it." },
  { id: "lords",   label: "Corruption", icon: "fa-solid fa-skull", hint: "Paint corrupted land: start inside an area to grow it, outside to make a new one (Alt rubs out). Click inside an area to name it, reveal it, give it a lord (drag an NPC there) and unleash it before your players — until then only you see it." },
  { id: "heal",    label: "Heal",       icon: "fa-solid fa-seedling",     hint: "Paint the land back to life — it rubs out corruption wherever you pass." },
  { id: "ward",    label: "Wards",      icon: "fa-solid fa-shield-halved", hint: "Click the map to raise a circle of protection — a ritual, an artifact, a relic. The corruption cannot touch the land inside. Click a circle to edit it, drag it to move it." },
  { id: "erase",   label: "Eraser",     icon: "fa-solid fa-eraser",       hint: "Click a place, river or road to remove it." },
  { id: "realm",   label: "Kingdoms",   icon: "fa-solid fa-flag",         hint: "Draw a land's borders by clicking around it; the coast cuts them by itself. Click a banner on the map to name it, colour it, change its borders or remove it." },
  { id: "sea",     label: "Sea",        icon: "fa-solid fa-sailboat",     hint: "Choose what to put at sea. Everything there has a buoy: click it to change or remove it, drag it to move it." },
  { id: "area",    label: "Area maps",  icon: "fa-solid fa-draw-polygon", hint: "Drag a rectangle over the part of this map that a closer scene shows, then pick that scene. It will carry this map's corruption. Click a rectangle to change or unlink it." }
];
const LAYER_LABELS = { places: "Places", rivers: "Rivers", roads: "Roads", corruption: "Corruption" };

/** The Cartographer: draw on the map by hand. */
export class Cartographer extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "tarlan-sandbox-cartographer",
    classes: ["tarlan-sandbox", "embermark", "ts-carto"],
    window: { title: "Cartographer", icon: "fa-solid fa-feather-pointed", resizable: false },
    position: { width: 340, height: "auto", top: 90, left: 110 },
    actions: {
      tool: function (_e, el) { const t = el.dataset.tool; setCartoTool(carto.tool === t ? null : t); },
      ptype: function (_e, el) { carto.placeType = el.dataset.type; if (carto.tool !== "place") setCartoTool("place"); this.render(); },
      width: function (_e, el) { carto.width = Number(el.dataset.w); this.render(); },
      craft: (_e, el) => sendOut(homeScene(), el.dataset.kind),
      allNames: () => selectNames(),
      evenNames: () => changeNames({ even: true }),
      newRealm: () => drawBorder(homeScene()),
      openMark: (_e, el) => fly(el.dataset.id),
      layer: (_e, el) => toggleLayer(el.dataset.layer),
      lock: (_e, el) => toggleLock(el.dataset.layer),
      gazetteer: () => Gazetteer.toggle(),
      session: () => import("./session-bar.js").then(S => S.toggle()),
      setup: function () { this.close(); MapSetup.open(); },
      mapSize: function () { this.close(); MapSetup.open("size"); },
      chronicle: () => import("./chronicle-bar.js").then(C => C.toggle()),
      guide: () => import("./guide.js").then(G => G.open()),
      atelier: function () { this.close(); Atelier.show(); },
      paintedNew: () => createPaintedScene(),
      stageDone: () => import("./chronicle-bar.js").then(C => C.stopPainting()),
      playerView: () => togglePlayerView(),
      undo: () => undoLast(),
      spread: function () {
        const el = this.element;
        const dist = Number(el.querySelector('[name="spreadTo"]').value) / 100, days = Number(el.querySelector('[name="spreadDays"]').value);
        if (!(days > 0)) return ui.notifications.warn("How many days should it take?");
        startSpread(dist, days);
      },
      consumeAll: function () {
        const days = Number(this.element.querySelector('[name="doomDays"]').value);
        if (!(days > 0)) return ui.notifications.warn("How many days until the land is lost?");
        consumeAll(days);
      },
      stopSpread: () => stopSpread(),
      pushBack: function () { const d = Number(this.element.querySelector('[name="pushDays"]').value); if (d > 0) pushBack(d); },
      saveAct: () => saveAct(),
      addLord: () => addLord(),
      lordsFromRegions: () => lordsFromRegions(),
      pickLord: (_e, el) => selectLord(el.closest("[data-lord]").dataset.lord),
      openArea: (_e, el) => { const id = el.closest("[data-lord]").dataset.lord; selectLord(id); },
      lordEye: (_e, el) => { const id = el.closest("[data-lord]").dataset.lord; const l = homeOf("lords", id)?.item; updateLord(id, { revealed: !l?.revealed }); },
      lordDefeat: (_e, el) => defeatLord(el.closest("[data-lord]").dataset.lord),
      lordRestore: (_e, el) => restoreLord(el.closest("[data-lord]").dataset.lord),
      lordRemove: (_e, el) => removeLord(el.closest("[data-lord]").dataset.lord),
      lordRestart: (_e, el) => updateLord(el.closest("[data-lord]").dataset.lord, { day0: today() }),
      loadAct: (_e, el) => loadAct(el.dataset.id),
      deleteAct: (_e, el) => deleteAct(el.dataset.id),
      copy: () => copyToScene(),
      exportImage: () => exportImage(),
      clearCorruption: async () => {
        const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: "Clear corruption" }, content: "<p>Heal the whole map at once?</p>" }).catch(() => false);
        if (ok) clearCorruption();
      }
    }
  };
  static PARTS = { main: { template: `modules/${MODULE_ID}/templates/cartographer.hbs`, scrollable: [".ts-carto-body", ".ts-carto-lords"] } };

  static #instance = null;
  static toggle() {
    if (!game.user.isGM) return;
    if (this.#instance?.rendered) return this.#instance.close();
    if (!isMapScene()) return MapSetup.open();         // a tavern or a dungeon: first ask whether this is a map at all
    this.#instance ??= new Cartographer();
    this.#instance.render({ force: true });
  }
  /** Open it, or bring it up to date if it already is. */
  static show() { if (this.#instance?.rendered) this.#instance.render(); else this.toggle(); }
  static async hide() { if (this.#instance?.rendered) await this.#instance.close(); }
  static refresh() { if (this.#instance?.rendered) this.#instance.render(); }

  async _prepareContext() {
    const a = atlasOf();
    if (a.spread && a.spread.r1 === undefined) a.spread = null;   // an old 0.8.0 spread
    const tool = TOOLS.find(t => t.id === carto.tool);
    return {
      staging: staging(), painted: !!paintedOf(),
      tools: TOOLS.filter(t => !staging() || t.id === "lords" || t.id === "heal" || t.id === "ward").filter(t => !practising() ||  !["area", "realm", "sea"].includes(t.id)).map(t => ({ ...t, active: t.id === carto.tool })),
      tool, hint: staging() && tool?.id === "lords" ? "Start inside an area to grow it, outside to make a new one; Alt rubs out. Click inside an area to name it or give it a lord." : tool?.hint ?? "Pick a tool. Everything you draw is saved with this scene and seen by everyone.",
      width: showKm(mapWidthKm()), sizeable: !!profileOf(canvas.scene) && !worldOf(),
      isPlace: carto.tool === "place", isStroke: carto.tool === "river" || carto.tool === "road",
      isBrush: carto.tool === "heal" || carto.tool === "lords", isHeal: carto.tool === "heal",
      isRealm: carto.tool === "realm", isSea: carto.tool === "sea", crafts: Object.entries(CRAFT).map(([id, q]) => ({ id, label: q.label, icon: q.icon })),
      realms: carto.tool === "realm" ? realmsOf(homeScene()).map(r => ({ ...r, says: `${STATES[r.state]}${r.pub ? "" : " · only you see it"}` })) : [], ships: carto.tool === "sea" ? shipsOf(homeScene()).map(q => ({ ...q, icon: CRAFT[q.kind]?.icon, says: q.pub ? CRAFT[q.kind]?.ship ? "sails its route" : "comes up now and then" : "only you see it" })) : [],
      types: Object.entries(PLACE_TYPES).map(([id, t]) => ({ id, label: t.label, fa: t.fa, active: id === carto.placeType })),
      widths: [[1, "Thin"], [2, "Medium"], [3, "Wide"]].map(([w, label]) => ({ w, label, active: carto.width === w })),
      brush: Math.round(carto.brush), strength: Math.round(carto.strength * 100), power: Math.round(corruptionPower(a) * 100),
      spread: null,
      acts: actsOf().map(x => ({ id: x.id, name: x.name })),
      world: (() => { const w = worldOf(); return w ? { name: w.scene.name, corrupt: !!w.atlas.corruption || w.atlas.lords.some(l => l.domain) } : null; })(),
      areas: (a.areas ?? []).map(x => game.scenes.get(x.sceneId)?.name).filter(Boolean),
      hasCorruption: !!a.corruption || a.lords.some(l => l.domain),
      layers: LAYERS.map(id => ({ id, label: LAYER_LABELS[id], on: !a.hidden?.[id], locked: !!a.locked?.[id], opacity: Math.round((a.opacity?.[id] ?? 1) * 100) })),
      asPlayer: view.asPlayer, selected: selectedCount(), several: selectedCount() > 1, zooms: Object.entries(ZOOMS).map(([id, l]) => ({ id, label: l, on: namesNow().zoom === Number(id) })), mixed: namesNow().zoom === null, general: !carto.tool, aboutDark: !carto.tool || ["lords", "heal"].includes(carto.tool),
      isLords: carto.tool === "lords",
      lords: visibleOn("lords").map(l => {
        const regions = l._area ? [] : sceneRegions().map(r => ({ id: r.id, name: r.name, sel: r.id === l.regionId }));
        return { ...l, regions, painted: !l.regionId, selected: l.id === carto.lordId, dead: l.alive === false, hasDomain: !!l.domain, placed: Number.isFinite(l.u),
          status: l.alive === false ? (lordFade(l) >= 1 ? "Lord fallen — the land is clean" : `Lord fallen — clean in ${lordDaysLeft(l)} ${lordDaysLeft(l) === 1 ? "day" : "days"}`) : !l.domain ? "Not painted yet" : (l.actor ? `Ruled by ${l.name}` : "No lord") + (l.secret ? " · only you see it" : "") };
      }),
      counts: { places: a.places.length, rivers: a.strokes.filter(s => s.kind === "river").length, roads: a.strokes.filter(s => s.kind === "road").length },
      canUndo: canUndo()
    };
  }

  _onRender() {
    const el = this.element;
    // a lesson works on a copy: what would write to the real scene waits until it is over
    if (practising()) for (const b of el.querySelectorAll('[data-action="saveAct"],[data-action="loadAct"],[data-action="deleteAct"],[data-action="setup"],[data-action="mapSize"],[data-action="copy"],[data-action="chronicle"],[data-action="lordsFromRegions"]')) b.disabled = true;
    el.querySelector('[name="brush"]')?.addEventListener("input", (e) => { carto.brush = Number(e.target.value); e.target.nextElementSibling.textContent = e.target.value; previewBrush(); });
    el.querySelector('[name="strength"]')?.addEventListener("input", (e) => { carto.strength = Number(e.target.value) / 100; e.target.nextElementSibling.textContent = e.target.value + "%"; });
    const ns = el.querySelector('[name="namesScale"]'); ns?.addEventListener("input", () => { ns.nextElementSibling.textContent = `${ns.value}%`; tryNames(Number(ns.value)); }); ns?.addEventListener("change", () => changeNames({ scale: Number(ns.value) }));
    el.querySelector('[name="namesZoom"]')?.addEventListener("change", (e) => { if (e.target.value !== "") changeNames({ zoom: Number(e.target.value) }); });
    const pw = el.querySelector('[name="power"]');
    pw?.addEventListener("input", (e) => { e.target.nextElementSibling.textContent = e.target.value + "%"; });
    pw?.addEventListener("change", (e) => setPower(Number(e.target.value) / 100));
    // lord cards: rename, numbers, and dropping an actor straight onto a card
    for (const card of el.querySelectorAll("[data-lord]")) {
      const id = card.dataset.lord;
      card.querySelector('[name="lordName"]')?.addEventListener("change", (e) => updateLord(id, { name: e.target.value.trim() || "Corruption Lord" }));
      card.querySelector('[name="lordRegion"]')?.addEventListener("change", (e) => linkLordRegion(id, e.target.value || null));
      card.querySelector('[name="lordProgress"]')?.addEventListener("input", (e) => { e.target.nextElementSibling.textContent = e.target.value + "%"; });
      card.querySelector('[name="lordProgress"]')?.addEventListener("change", (e) => setLordProgress(id, Number(e.target.value)));
      for (const f of ["days", "pushDays", "cleanseDays"]) card.querySelector(`[name="${f}"]`)?.addEventListener("change", (e) => updateLord(id, { [f]: Math.max(1, Number(e.target.value) || 1) }));
      card.addEventListener("dragover", (e) => e.preventDefault());
      card.addEventListener("drop", async (e) => {
        e.preventDefault();
        let d = null; try { d = JSON.parse(e.dataTransfer.getData("text/plain")); } catch {}
        if (d?.type !== "Actor") return;
        const actor = await fromUuid(d.uuid ?? `Actor.${d.id}`).catch(() => null);
        if (actor) assignLordActor(id, actor, null);
      });
    }
    for (const op of el.querySelectorAll('[data-opacity]')) op.addEventListener("change", (e) => setOpacity(e.target.dataset.opacity, Number(e.target.value) / 100));
  }

  _onClose(options) { super._onClose?.(options); setCartoTool(null); }
}
onCartoChange(() => Cartographer.refresh());
// what the panel lists can also be changed from the map or the session bar
Hooks.on("updateScene", (_s, ch) => { const f = ch.flags?.[MODULE_ID]; if (f && ("realms" in f || "ships" in f) && ["realm", "sea"].includes(carto.tool)) Cartographer.refresh(); });
