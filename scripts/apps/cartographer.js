import { MODULE_ID } from "../constants.js";
import { staging, practising, atlasOf, visibleOn, homeOf, LAYERS, worldOf, corruptionPower, today, lordFade, lordDaysLeft } from "../atlas.js";
import { fit, PLACE_TYPES, ZOOMS, view } from "../atlas-places.js";
import { Gazetteer } from "./gazetteer.js";
import { isMapScene, profileOf } from "../calibration.js";
import { show as showKm, mapWidthKm } from "../measure.js";
import { paintedOf, createPaintedScene } from "../painted.js";
import { Atelier } from "./atelier.js";
import { MapSetup } from "./map-setup.js";
import { previewBrush, carto, setCartoTool, onCartoChange, undoLast, canUndo, clearCorruption, setPower, toggleLayer,
  startSpread, stopSpread, consumeAll, pushBack, selectLord, addLord, updateLord, removeLord, defeatLord, restoreLord, assignLordActor, setLordProgress, linkLordRegion, lordsFromRegions, sceneRegions, selectNames, namesNow, tryNames, changeNames, togglePlayerView, toggleLock, setOpacity, selectedCount, actsOf, saveAct, loadAct, deleteAct, copyToScene, exportImage } from "../atlas-tools.js";

import { homeScene } from "../chronicle.js";
import { realmsOf, saveRealm, saysOf } from "../realms.js";
import { brush, choose, chosen, newRealm, penRealm, reach, shareOut, undoLand, onBrush, putAway } from "./realm-brush.js";
import { bannerURL } from "./map-icons.js";
import { lookOf } from "./realm-card.js";
import { drawPoints, fewerPoints } from "./realm-points.js";
import { chosenStroke, pickStroke, fewerKnots, drawStroke, onStroke } from "./stroke-points.js";
import { setStroke, dropStroke } from "../atlas-tools.js";
import { sendOut, shipsOf, CRAFT } from "../ships.js";
import { openMark } from "../marks.js";
import { unveil, newRegion, regionsOf, enter, openRegion, dropRegion } from "../regions.js";
import { fromUV, toArea } from "../atlas.js";

/** Over to it, and open its card. */
function fly(id) {
  const home = homeScene(), it = realmsOf(home).find(r => r.id === id) ?? shipsOf(home).find(q => q.id === id); if (!it) return; const [u, v] = it.at ?? it.path[0], A = canvas.scene.id === home.id ? null : worldOf()?.area, q = A ? toArea(A, u, v) : { u, v }, p = fromUV(q.u, q.v);
  canvas.animatePan({ x: p.x, y: p.y, duration: 450 }); setTimeout(() => openMark(id), 520);
}
const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const TOOLS = [
  { id: "place",   group: 0, label: "Places",     icon: "fa-solid fa-location-dot", hint: "Click the map to add a place. Click one to edit it, drag to move it or its name.", tips: "Shift-click selects several. Alt-drag copies. Delete removes." },
  { id: "river",   group: 0, label: "Rivers",     icon: "fa-solid fa-water",        hint: "Draw a river with one stroke, or click along its course point by point. Click a river to change it.", tips: "Pull a point to bend it, or pull anywhere along the river for a new point. Right-click, double-click or Delete takes a point away. Alt-click removes a river." },
  { id: "road",    group: 0, label: "Roads",      icon: "fa-solid fa-road",         hint: "Draw a road with one stroke, or click along the way point by point. Click a road to change it.", tips: "Pull a point to bend it, or pull anywhere along the road for a new point. Right-click, double-click or Delete takes a point away. Alt-click removes a road." },
  { id: "erase",   group: 0, label: "Eraser",     icon: "fa-solid fa-eraser",       hint: "Click a place, a river or a road to remove it." },
  { id: "lords",   group: 1, label: "Corruption", icon: "fa-solid fa-skull",        hint: "Paint the land that is lost. Click inside an area to name it, give it a lord and unleash it.", tips: "Start inside an area to grow it, outside for a new one. Alt rubs out. Only you see it until it is unleashed." },
  { id: "heal",    group: 1, label: "Heal",       icon: "fa-solid fa-seedling",     hint: "Paint the land back to life." },
  { id: "ward",    group: 1, label: "Wards",      icon: "fa-solid fa-shield-halved", hint: "Click the map to put a circle of protection. Click one to edit it, drag to move it.", tips: "It holds nothing back, and your players do not see it, until it is raised." },
  { id: "realm",   group: 2, label: "Kingdoms",   icon: "fa-solid fa-flag",         hint: "Draw a kingdom corner by corner, or let one grow around its capital. Then pull the points of its borders." , tips: "Click a kingdom to choose it. With Paint, a stroke that begins on land takes land; one that begins at sea takes water. Alt rubs out. No kingdom reaches into another." },
  { id: "sea",     group: 2, label: "Sea",        icon: "fa-solid fa-sailboat",     hint: "Choose what to put at sea. Click its buoy to change it, drag the buoy to move it." },
  { id: "area",    group: 2, label: "Area maps",  icon: "fa-solid fa-draw-polygon", hint: "Drag a rectangle over what a closer map shows, then choose that scene.", tips: "It will carry this map's corruption. Click a rectangle to change or unlink it." }
];
const GROUPS = ["The map", "Light and dark", "The world"];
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
      width: function (_e, el) { carto.width = Number(el.dataset.w); const s = chosenStroke(); if (s) setStroke(s.id, { w: carto.width }); this.render(); },
      strokeFewer: () => fewerKnots(),
      strokeDrop: () => { const s = chosenStroke(); if (s) dropStroke(s.id); },
      strokeDone: () => pickStroke(null),
      craft: (_e, el) => sendOut(homeScene(), el.dataset.kind),
      allNames: () => selectNames(),
      evenNames: () => changeNames({ even: true }),
      newRealm: () => newRealm(),
      penRealm: () => penRealm(),
      penAgain: () => penRealm(brush.id),
      fewerPoints: () => fewerPoints(),
      realmPick: (_e, el) => choose(el.dataset.id),
      realmCard: (_e, el) => fly(el.dataset.id),
      realmEye: (_e, el) => { const r = realmsOf(homeScene()).find(q => q.id === el.dataset.id); return r && saveRealm(homeScene(), r.id, { pub: !r.pub }); },
      realmMode: function (_e, el) { brush.points = el.dataset.m === "points"; brush.erase = el.dataset.m === "erase"; this.render(); drawPoints(); },
      shareOut: () => shareOut(),
      unveil: () => unveil(),
      newRegion: () => newRegion(brush.id),
      regionGo: (_e, el) => enter(el.dataset.id),
      regionEye: (_e, el) => { const r = regionsOf().find(q => q.id === el.dataset.id); return r && openRegion(r.id, !r.open); },
      regionDel: (_e, el) => dropRegion(el.dataset.id),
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
      undo: () => carto.tool === "realm" ? undoLand() : undoLast(),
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
      staging: staging(), painted: !!paintedOf(), fitted: !!paintedOf() && ["place", "river", "road"].includes(carto.tool), fitOn: fit.on,
      groups: GROUPS.map((label, g) => ({ label, tools: TOOLS.filter(t => t.group === g && (!staging() || ["lords", "heal", "ward"].includes(t.id)) && !(practising() && t.group === 2)).map(t => ({ ...t, active: t.id === carto.tool })) })).filter(g => g.tools.length),
      tool, hint: tool?.hint ?? "Choose what you want to work on.", tips: tool?.tips ?? null,
      width: showKm(mapWidthKm()), sizeable: !!profileOf(canvas.scene) && !worldOf(),
      isPlace: carto.tool === "place", isStroke: carto.tool === "river" || carto.tool === "road",
      isBrush: carto.tool === "heal" || carto.tool === "lords", isHeal: carto.tool === "heal",
      isRealm: carto.tool === "realm", isSea: carto.tool === "sea", crafts: Object.entries(CRAFT).map(([id, q]) => ({ id, label: q.label, icon: q.icon })),
      realms: carto.tool === "realm" ? realmsOf(homeScene()).map(r => ({ id: r.id, name: r.name, pub: r.pub, on: r.id === brush.id, img: bannerURL(lookOf(r)), says: saysOf(homeScene(), r) })) : [], waiting: brush.waiting, penSea: brush.sea, regions: carto.tool === "realm" ? regionsOf().map(r => ({ id: r.id, name: r.name, open: r.open, on: r.id === canvas.scene.id, says: r.realms.map(id => realmsOf(homeScene()).find(q => q.id === id)?.name).filter(Boolean).join(", ") })) : [],
      realm: carto.tool === "realm" && chosen() ? { points: brush.points, paint: !brush.points && !brush.erase, erase: !brush.points && brush.erase, size: brush.size, take: brush.take, name: chosen().name, seed: chosen().seed, most: Math.round(mapWidthKm(homeScene()) * .4 / 10) * 10 } : null, ships: carto.tool === "sea" ? shipsOf(homeScene()).map(q => ({ ...q, icon: CRAFT[q.kind]?.icon, says: q.pub ? CRAFT[q.kind]?.ship ? "sails its route" : "comes up now and then" : "only you see it" })) : [],
      types: Object.entries(PLACE_TYPES).map(([id, t]) => ({ id, label: t.label, fa: t.fa, active: id === carto.placeType })),
      widths: [[1, "Thin"], [2, "Medium"], [3, "Wide"]].map(([w, label]) => ({ w, label, active: (chosenStroke()?.w ?? carto.width) === w })), stroke: chosenStroke() ? { name: carto.tool === "river" ? "This river" : "This road" } : null,
      brush: Math.round(carto.brush), strength: Math.round(carto.strength * 100), power: Math.round(corruptionPower(a) * 100),
      spread: null,
      acts: actsOf().map(x => ({ id: x.id, name: x.name })),
      world: (() => { const w = worldOf(); return w ? { name: w.scene.name, corrupt: !!w.atlas.corruption || w.atlas.lords.some(l => l.domain) } : null; })(),
      areas: (a.areas ?? []).map(x => game.scenes.get(x.sceneId)?.name).filter(Boolean),
      hasCorruption: !!a.corruption || a.lords.some(l => l.domain),
      layers: LAYERS.map(id => ({ id, label: LAYER_LABELS[id], on: !a.hidden?.[id], locked: !!a.locked?.[id], opacity: Math.round((a.opacity?.[id] ?? 1) * 100) })),
      asPlayer: view.asPlayer, selected: selectedCount(), several: selectedCount() > 1, zooms: Object.entries(ZOOMS).map(([id, l]) => ({ id, label: l, on: namesNow().zoom === Number(id) })), mixed: namesNow().zoom === null, general: !carto.tool, secret: !!homeScene()?.getFlag?.(MODULE_ID, "secret"), aboutDark: !carto.tool || ["lords", "heal"].includes(carto.tool),
      isLords: carto.tool === "lords",
      lords: visibleOn("lords").map(l => {
        const regions = l._area ? [] : sceneRegions().map(r => ({ id: r.id, name: r.name, sel: r.id === l.regionId }));
        return { ...l, regions, painted: !l.regionId, selected: l.id === carto.lordId, dead: l.alive === false, hasDomain: !!l.domain, placed: Number.isFinite(l.u),
          status: l.alive === false ? (lordFade(l) >= 1 ? "Lord fallen — the land is clean" : `Lord fallen — clean in ${lordDaysLeft(l)} ${lordDaysLeft(l) === 1 ? "day" : "days"}`) : !l.domain ? "Not painted yet" : (l.actor ? `Ruled by ${l.name}` : "No lord") + (l.secret ? " · only you see it" : "") };
      }),
      counts: { places: a.places.length, rivers: a.strokes.filter(s => s.kind === "river").length, roads: a.strokes.filter(s => s.kind === "road").length },
      canUndo: carto.tool === "realm" ? brush.past.length > 0 : canUndo()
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
    const on = (n, t, f) => el.querySelector(`[name="${n}"]`)?.addEventListener(t, f), says = (e, u = "") => { e.target.nextElementSibling.textContent = `${e.target.value}${u}`; };
    on("realmSize", "input", (e) => { brush.size = Number(e.target.value); says(e); }); on("fitZoom", "change", (e) => { fit.on = e.target.checked; }); on("realmSea", "change", (e) => { brush.sea = e.target.checked; }); on("realmTake", "change", (e) => { brush.take = e.target.checked; });
    on("realmReach", "input", (e) => { says(e, " km"); reach(Number(e.target.value)); }); on("realmReach", "change", (e) => reach(Number(e.target.value), true));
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
onCartoChange(() => { if (carto.tool !== "realm") putAway(); drawPoints(); drawStroke(); Cartographer.refresh(); });
onStroke(() => Cartographer.refresh()); onBrush(() => { if (carto.tool === "realm") Cartographer.refresh(); });
// what the panel lists can also be changed from the map or the session bar
for (const h of ["updateScene", "deleteScene", "createScene"]) Hooks.on(h, (_s, ch) => { if ((h !== "updateScene" || ch?.ownership || ch?.name) && carto.tool === "realm") setTimeout(() => Cartographer.refresh(), 0); });
Hooks.on("updateScene", (_s, ch) => { const f = ch.flags?.[MODULE_ID]; if (f && ("realms" in f || "ships" in f) && ["realm", "sea"].includes(carto.tool)) Cartographer.refresh(); });
