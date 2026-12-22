import { MODULE_ID } from "../constants.js";
import { atlasOf, fromUV, mapRect } from "../atlas.js";
import { PLACE_TYPES, isText } from "../atlas-places.js";
import { revealPlaces, showPlace, onCartoChange } from "../atlas-tools.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** Gazetteer: every place on this map — search, filter, jump to it, reveal or hide in bulk. */
export class Gazetteer extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "tarlan-sandbox-gazetteer",
    classes: ["tarlan-sandbox", "embermark", "ts-gazetteer"],
    window: { title: "Gazetteer", icon: "fa-solid fa-book-atlas", resizable: true },
    position: { width: 340, height: 520, top: 90, left: 430 },
    actions: {
      go: (_e, el) => Gazetteer.goTo(el.closest("[data-id]").dataset.id),
      open: async (_e, el) => {
        const p = atlasOf().places.find(x => x.id === el.closest("[data-id]").dataset.id);
        const doc = p?.link ? await fromUuid(p.link).catch(() => null) : null;
        if (doc?.documentName === "JournalEntryPage") doc.parent.sheet.render(true, { pageId: doc.id }); else doc?.sheet?.render(true);
      },
      eye: (_e, el) => { const id = el.closest("[data-id]").dataset.id; const p = atlasOf().places.find(x => x.id === id); revealPlaces([id], !p?.revealed); },
      show: (_e, el) => showPlace(el.closest("[data-id]").dataset.id),
      revealAll: function () { revealPlaces(this.#filtered().map(p => p.id), true); },
      hideAll: function () { revealPlaces(this.#filtered().map(p => p.id), false); }
    }
  };
  static PARTS = { main: { template: `modules/${MODULE_ID}/templates/gazetteer.hbs`, scrollable: [".ts-gaz-list"] } };

  static #instance = null;
  static toggle() {
    if (!game.user.isGM) return;
    if (this.#instance?.rendered) return this.#instance.close();
    this.#instance ??= new Gazetteer();
    this.#instance.render({ force: true });
  }
  static refresh() { if (this.#instance?.rendered) this.#instance.render(); }

  /** Pan and zoom the canvas onto a place. */
  static goTo(id) {
    const p = atlasOf().places.find(x => x.id === id);
    if (!p) return;
    const { x, y } = fromUV(p.u, p.v);
    const scale = Math.max(canvas.stage.scale.x, (window.innerWidth * 3) / mapRect().width);
    canvas.animatePan({ x, y, scale, duration: 600 });
  }

  query = ""; type = "";
  #filtered() {
    const q = this.query.trim().toLowerCase();
    return atlasOf().places
      .filter(p => (!this.type || p.type === this.type) && (!q || String(p.name ?? "").toLowerCase().includes(q)))
      .sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? "")));
  }

  async _prepareContext() {
    const list = this.#filtered();
    return {
      query: this.query,
      types: [{ id: "", label: "All types", sel: !this.type }, ...Object.entries(PLACE_TYPES).map(([id, t]) => ({ id, label: t.label, sel: this.type === id }))],
      places: list.map(p => ({ id: p.id, name: p.name || "(unnamed)", type: PLACE_TYPES[p.type]?.label ?? p.type,
        fa: PLACE_TYPES[p.type]?.fa ?? "fa-location-dot", revealed: !!p.revealed, link: !!p.link, text: isText(p.type) })),
      total: atlasOf().places.length, shown: list.length
    };
  }

  _onRender() {
    const q = this.element.querySelector('[name="q"]');
    q?.addEventListener("input", foundry.utils.debounce((e) => { this.query = e.target.value; this.render().then(() => { const n = this.element.querySelector('[name="q"]'); n?.focus(); n?.setSelectionRange(n.value.length, n.value.length); }); }, 200));
    this.element.querySelector('[name="type"]')?.addEventListener("change", (e) => { this.type = e.target.value; this.render(); });
  }
}
onCartoChange(() => Gazetteer.refresh());
