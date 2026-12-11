import { MODULE_ID } from "../constants.js";
import { allEvents, config, setConfig, triggerHere, candidates, context } from "../encounters.js";
import { TERRAIN } from "../constants.js";
import { regions } from "../sea.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** GM: browse the encounter tables, switch entries off, change how often they come up, try one. */
export class EncounterTables extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "tarlan-sandbox-tables",
    classes: ["tarlan-sandbox", "embermark"],
    window: { title: "Encounter tables", icon: "fa-solid fa-dice", resizable: true },
    position: { width: 620, height: 640 },
    actions: {
      tryIt: (_e, el) => triggerHere(el.dataset.id),
      filter: function (_e, el) { this.filter = el.dataset.filter; this.render(); }
    }
  };
  static PARTS = { main: { template: `modules/${MODULE_ID}/templates/encounter-tables.hbs`, scrollable: [".ts-table-list"] } };
  static #instance = null;
  static open() { this.#instance ??= new EncounterTables(); this.#instance.render({ force: true }); }
  filter = "here";

  async _prepareContext() {
    const cfg = config();
    const regionLabel = Object.fromEntries(regions().map(r => [r.id, r.label]));
    const here = new Set(candidates(context("land", {})).map(c => c.ev.id));
    const rows = allEvents().map(ev => {
      const w = ev.where ?? {};
      const whereText = w.sea ? "At sea" : [
        w.regions?.length ? w.regions.map(r => regionLabel[r] ?? r).join(", ") : null,
        w.biomes?.length ? w.biomes.map(b => TERRAIN[b]?.label ?? b).join(", ") : "Any land",
        w.road ? "on roads" : null, ev.when && ev.when !== "any" ? `${ev.when} only` : null
      ].filter(Boolean).join(" · ");
      return {
        id: ev.id, title: ev.title, where: whereText, sea: !!w.sea, tarlan: ev.tags?.includes("tarlan"),
        on: !cfg.disabled[ev.id], weight: cfg.weights[ev.id] ?? ev.weight ?? 1, here: here.has(ev.id)
      };
    });
    const f = this.filter;
    const shown = rows.filter(r => f === "all" || (f === "sea" && r.sea) || (f === "tarlan" && r.tarlan) || (f === "land" && !r.sea) || (f === "here" && r.here));
    return {
      rows: shown, filter: f, count: shown.length,
      filters: [["here", "Fits here"], ["tarlan", "Tarlan"], ["land", "Land"], ["sea", "Sea"], ["all", "All"]].map(([id, label]) => ({ id, label, on: id === f }))
    };
  }

  _onRender() {
    this.element.querySelectorAll("[data-toggle]").forEach(cb => cb.addEventListener("change", async () => {
      const c = config(); c.disabled = { ...c.disabled };
      if (cb.checked) delete c.disabled[cb.dataset.toggle]; else c.disabled[cb.dataset.toggle] = true;
      await setConfig(c);
    }));
    this.element.querySelectorAll("[data-weight]").forEach(inp => inp.addEventListener("change", async () => {
      const c = config(); c.weights = { ...c.weights, [inp.dataset.weight]: Math.max(0, Number(inp.value) || 0) };
      await setConfig(c);
    }));
  }
}
