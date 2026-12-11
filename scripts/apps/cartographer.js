import { MODULE_ID } from "../constants.js";
import { atlasOf, LAYERS, worldOf, corruptionPower, today } from "../atlas.js";
import { PLACE_TYPES, view } from "../atlas-places.js";
import { Gazetteer } from "./gazetteer.js";
import { carto, setCartoTool, onCartoChange, undoLast, canUndo, clearCorruption, setPower, toggleLayer,
  startSpread, stopSpread, consumeAll, pushBack, selectLord, addLord, updateLord, removeLord, defeatLord, restoreLord, assignLordActor, setLordProgress, linkLordRegion, lordsFromRegions, sceneRegions, togglePlayerView, toggleLock, setOpacity, selectedCount, actsOf, saveAct, loadAct, deleteAct, copyToScene, exportImage } from "../atlas-tools.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const TOOLS = [
  { id: "place",   label: "Places",     icon: "fa-solid fa-location-dot", hint: "Click the map to add a place; click one to edit, drag to move. Shift-click selects several; Alt-drag duplicates; Delete removes the selection." },
  { id: "river",   label: "Rivers",     icon: "fa-solid fa-water",        hint: "Draw from the source to the mouth — rivers widen as they go. Alt-click a river to remove it." },
  { id: "road",    label: "Roads",      icon: "fa-solid fa-road",         hint: "Draw a road; it is painted dashed, like the map's own. Alt-click a road to remove it." },
  { id: "corrupt", label: "Corruption", icon: "fa-solid fa-skull",        hint: "Paint where the land is dying. Go over it again to deepen it. [ and ] change the brush size." },
  { id: "heal",    label: "Heal",       icon: "fa-solid fa-seedling",     hint: "Paint the land back to life." },
  { id: "erase",   label: "Eraser",     icon: "fa-solid fa-eraser",       hint: "Click a place, river or road to remove it." },
  { id: "lords",   label: "Lords",      icon: "fa-solid fa-skull-crossbones", hint: "Each lord rules a domain: a Foundry Region, or one you paint (Alt rubs out). Then drag an NPC from the sidebar into it. Drag his portrait to move him." },
  { id: "area",    label: "Area maps",  icon: "fa-solid fa-vector-square", hint: "Drag a rectangle over the part of this map that a closer scene shows, then pick that scene. It will carry this map's corruption. Click a rectangle to change or unlink it." }
];
const LAYER_LABELS = { places: "Places", rivers: "Rivers", roads: "Roads", corruption: "Corruption" };

/** The Cartographer: draw on the map by hand. */
export class Cartographer extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "tarlan-sandbox-cartographer",
    classes: ["tarlan-sandbox", "embermark", "ts-carto"],
    window: { title: "Cartographer", icon: "fa-solid fa-feather-pointed", resizable: false },
    position: { width: 300, height: "auto", top: 90, left: 110 },
    actions: {
      tool: function (_e, el) { const t = el.dataset.tool; setCartoTool(carto.tool === t ? null : t); },
      ptype: function (_e, el) { carto.placeType = el.dataset.type; if (carto.tool !== "place") setCartoTool("place"); this.render(); },
      width: function (_e, el) { carto.width = Number(el.dataset.w); this.render(); },
      layer: (_e, el) => toggleLayer(el.dataset.layer),
      lock: (_e, el) => toggleLock(el.dataset.layer),
      gazetteer: () => Gazetteer.toggle(),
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
      lordEye: (_e, el) => { const id = el.closest("[data-lord]").dataset.lord; const l = atlasOf().lords.find(q => q.id === id); updateLord(id, { revealed: !l?.revealed }); },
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
  static PARTS = { main: { template: `modules/${MODULE_ID}/templates/cartographer.hbs` } };

  static #instance = null;
  static toggle() {
    if (!game.user.isGM) return;
    if (this.#instance?.rendered) return this.#instance.close();
    this.#instance ??= new Cartographer();
    this.#instance.render({ force: true });
  }
  static refresh() { if (this.#instance?.rendered) this.#instance.render(); }

  async _prepareContext() {
    const a = atlasOf();
    if (a.spread && a.spread.r1 === undefined) a.spread = null;   // an old 0.8.0 spread
    const tool = TOOLS.find(t => t.id === carto.tool);
    return {
      tools: TOOLS.map(t => ({ ...t, active: t.id === carto.tool })),
      tool, hint: tool?.hint ?? "Pick a tool. Everything you draw is saved with this scene and seen by everyone.",
      isPlace: carto.tool === "place", isStroke: carto.tool === "river" || carto.tool === "road",
      isBrush: carto.tool === "corrupt" || carto.tool === "heal" || carto.tool === "lords",
      types: Object.entries(PLACE_TYPES).map(([id, t]) => ({ id, label: t.label, fa: t.fa, active: id === carto.placeType })),
      widths: [[1, "Thin"], [2, "Medium"], [3, "Wide"]].map(([w, label]) => ({ w, label, active: carto.width === w })),
      brush: Math.round(carto.brush), strength: Math.round(carto.strength * 100), power: Math.round(corruptionPower(a) * 100),
      spread: a.spread ? {
        day: Math.max(0, Math.min(a.spread.day1 - a.spread.day0, today() - a.spread.day0)), days: a.spread.day1 - a.spread.day0,
        left: Math.max(0, a.spread.day1 - today()), all: !!a.spread.all, done: today() >= a.spread.day1
      } : null,
      acts: actsOf().map(x => ({ id: x.id, name: x.name })),
      world: (() => { const w = worldOf(); return w ? { name: w.scene.name, corrupt: !!w.atlas.corruption } : null; })(),
      areas: (a.areas ?? []).map(x => game.scenes.get(x.sceneId)?.name).filter(Boolean),
      hasCorruption: !!a.corruption,
      layers: LAYERS.map(id => ({ id, label: LAYER_LABELS[id], on: !a.hidden?.[id], locked: !!a.locked?.[id], opacity: Math.round((a.opacity?.[id] ?? 1) * 100) })),
      asPlayer: view.asPlayer, selected: selectedCount(),
      isLords: carto.tool === "lords",
      lords: (a.lords ?? []).map(l => {
        const t = today(), creep = Math.max(0, Math.min(1, ((l.alive === false ? l.defeatedDay : t) - (l.day0 ?? t)) / Math.max(1, l.days)));
        const cleanse = l.alive === false ? Math.max(0, Math.min(1, (t - l.defeatedDay) / Math.max(1, l.cleanseDays))) : 0;
        const regions = sceneRegions().map(r => ({ id: r.id, name: r.name, sel: r.id === l.regionId }));
        return { ...l, regions, painted: !l.regionId, progress: Math.round(creep * 100), selected: l.id === carto.lordId, dead: l.alive === false, hasDomain: !!l.domain, placed: Number.isFinite(l.u),
          status: l.alive === false ? (cleanse >= 1 ? "Fallen — his land is clean" : `Fallen — cleansing ${Math.round(cleanse * 100)}%`)
            : !l.domain ? "Paint his domain" : !l.actor ? "Drag an NPC into his domain" : `Corrupting his domain: ${Math.round(creep * 100)}%` };
      }),
      counts: { places: a.places.length, rivers: a.strokes.filter(s => s.kind === "river").length, roads: a.strokes.filter(s => s.kind === "road").length },
      canUndo: canUndo()
    };
  }

  _onRender() {
    const el = this.element;
    el.querySelector('[name="brush"]')?.addEventListener("input", (e) => { carto.brush = Number(e.target.value); e.target.nextElementSibling.textContent = e.target.value; });
    el.querySelector('[name="strength"]')?.addEventListener("input", (e) => { carto.strength = Number(e.target.value) / 100; e.target.nextElementSibling.textContent = e.target.value + "%"; });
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
