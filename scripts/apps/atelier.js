import { MODULE_ID } from "../constants.js";
import { ZOOMS } from "../atlas-places.js";
import { paintedOf, loadPack } from "../painted.js";
import { painter, onPainter, setPainter, undoPaint, canUndoPaint, changePicked, shiftPicked, pickedNames, pickNames, changeName, tryName, pickedLine, changeLine, SOILS } from "../painter.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const TOOLS = [
  { id: "move", label: "Move", icon: "fa-solid fa-hand", hint: "Click a piece, a cliff, a river or a road to choose it, and drag it anywhere; lines have handles to reshape them. Hold Shift while dragging to slip it behind the town; click again to reach what lies beneath. Alt copies, Delete removes." },
  { id: "place", label: "Place", icon: "fa-solid fa-stamp", hint: "Choose a piece below, then click the map. Hold Shift to slip it behind the town there." },
  { id: "range", label: "Range", icon: "fa-solid fa-mountain", hint: "Draw a line: a chain of mountains rises along it." },
  { id: "cliff", label: "Cliff", icon: "fa-solid fa-stairs", hint: "Draw the edge: the ground drops along it. The wall faces you where it can; hold Alt when you start to drop the other side instead. Click a cliff to change it." },
  { id: "forest", label: "Forest", icon: "fa-solid fa-tree", hint: "Paint, and trees grow. Hold Alt to clear trees and nothing else." },
  { id: "land", label: "Land", icon: "fa-solid fa-earth-europe", hint: "Paint new land into the sea. The beach and the waves follow by themselves." },
  { id: "sea", label: "Sea", icon: "fa-solid fa-water", hint: "Let the sea take land: bays, straits and lakes." },
  { id: "soil", label: "Ground", icon: "fa-solid fa-paint-roller", hint: "Paint what the land is made of: snow, desert, swamp, scorched earth. Hold Alt when you start to bring back what was there." },
  { id: "erase", label: "Erase", icon: "fa-solid fa-eraser", hint: "Rub out every piece and cliff under the brush. The land stays." }
];
const FAMILIES = { mountain: "Mountains", hill: "Hills", tree: "Trees", wood: "Woods" };
const NAMES = { sanddune1: "Dune 1", sanddune2: "Dune 2", sanddune3: "Dune 3", rockarch1: "Rock arch 1", rockarch2: "Rock arch 2", rockarch3: "Rock arch 3", rockarch4: "Grey rock arch", earthmounds1: "Earth mound", earthmounds2: "Earth mounds", thornbush1: "Thorn bush 1", thornbush2: "Thorn bush 2", thorntree: "Thorn tree", spiretown: "Town with a spire", gatetown: "Town with a gate", highcity: "City of towers", sandtown: "Desert town", snowcrag: "Snowy crag", snowhills: "Snowy hills", desertcity: "Desert city", snowpeak: "Snowy peak", harbor: "Harbour town", blackfort: "Black fortress", canyon: "Canyon", spine: "Diagonal range", mesa: "Table mountain", foothills1: "Foothills", foothills2: "Low hill", crag: "Green crag", walled: "Walled town", khaledin: "Khaledin", woodhouse: "House in the woods", mixedwood: "Mixed wood", shore1: "Windswept tree", shore2: "Windswept tree" };
const label = (n) => NAMES[n] ?? n.replace(/(\d+)$/, " $1").replace(/^snow(?=[a-z])/, "snowy ").replace("wood", " wood").replace("  ", " ").replace(/^./, c => c.toUpperCase());

/** The Atelier: the pieces of a painted map, and the tools that move them. */
export class Atelier extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "tarlan-sandbox-atelier", classes: ["tarlan-sandbox", "embermark", "ts-carto", "ts-atelier"],
    window: { title: "Atelier", icon: "fa-solid fa-palette", resizable: false }, position: { width: 340, height: "auto", top: 90, left: 110 },
    actions: {
      tool: (_e, b) => setPainter(painter.tool === b.dataset.tool ? null : b.dataset.tool),
      family: function (_e, b) { painter.family = b.dataset.family; this.render(); },
      piece: function (_e, b) { painter.piece = b.dataset.piece; if (painter.tool !== "place") setPainter("place"); else this.render(); },
      trees: function (_e, b) { painter.trees = b.dataset.trees; this.render(); },
      soil: function (_e, b) { painter.soil = b.dataset.soil; this.render(); },
      layer: function (_e, b) { painter.layer = b.dataset.layer; this.render(); },
      allNames: () => pickNames("all"), noNames: () => pickNames(null),
      evenNames: () => { const all = pickedNames(), n = Math.round(all.reduce((s, p) => s + (p.nameSize ?? 100), 0) / all.length); changeName({ nameSize: n }); },
      flip: () => { const s = pickedLine(); if (s) changeLine({ flip: !s.flip }); },
      remove: () => pickedLine() ? changeLine(null) : pickedNames().length ? changeName(null) : changePicked(() => null),
      behind: () => shiftPicked(false),
      front: () => shiftPicked(true),
      undo: () => undoPaint(),
      cartographer: async function () { await this.close(); (await import("./cartographer.js")).Cartographer.show(); }
    }
  };
  static PARTS = { main: { template: `modules/${MODULE_ID}/templates/atelier.hbs`, scrollable: [".ts-carto-body"] } };
  static #one = null;
  static show() { if (!game.user.isGM || !paintedOf()) return; this.#one ??= new Atelier(); this.#one.render({ force: true }); if (!painter.tool) setPainter("move"); }
  static refresh() { if (this.#one?.rendered) this.#one.render(); }
  static async hide() { if (this.#one?.rendered) await this.#one.close(); }

  async _prepareContext() {
    const line = pickedLine(), some = pickedNames(), one = some.length === 1 ? some[0] : null;
    const P = await loadPack(), t = TOOLS.find(q => q.id === painter.tool), p = painter.picked, m = p ? P.pieces[P.names[p[0]]] : null;
    const thumb = (n) => `background-image:url('${P.thumbs}');background-position:-${P.pieces[n].t[0] * 48}px -${P.pieces[n].t[1] * 48}px`;
    return {
      tools: TOOLS.map(q => ({ ...q, active: q.id === painter.tool })), hint: t?.hint ?? "Pick a tool. The map is repainted as you work, for everyone.",
      isPlace: painter.tool === "place", isForest: painter.tool === "forest", isBrush: ["forest", "land", "sea", "soil", "erase"].includes(painter.tool), isSize: ["place", "range", "cliff"].includes(painter.tool),
      families: Object.entries(FAMILIES).map(([id, l]) => ({ id, label: l, active: id === painter.family })),
      pieces: P.names.filter(n => P.pieces[n].f === painter.family).map(n => ({ id: n, label: label(n), thumb: thumb(n), active: n === painter.piece })),
      trees: [["mixed", "Mixed"], ["pine", "Pines"], ["broad", "Broadleaf"], ["jungle", "Jungle"], ["savanna", "Savanna"]].map(([id, l]) => ({ id, label: l, active: id === painter.trees })),
      isSoil: painter.tool === "soil", soils: Object.entries(SOILS).map(([id, [l, r, g, b]]) => ({ id, label: l, color: id === "original" ? "transparent" : `rgb(${r},${g},${b})`, active: id === painter.soil })),
      picked: m ? { name: label(P.names[p[0]]), thumb: thumb(P.names[p[0]]), size: Math.round(p[3] / 10 / m.w * 100) } : null,
      layers: [["auto", "By position"], ["behind", "Behind towns"], ["front", "In front"]].map(([id, l]) => ({ id, label: l, active: id === painter.layer })),
      name: one ? { text: one.name, size: Math.round(one.nameSize ?? 100), angle: Math.round(one.angle ?? 0) } : null, names: some.length > 1 ? some.length : 0, anyName: some.length > 0, offerNames: false,
      line: line ? { name: { cliff: "Cliff", river: "River", road: "Road" }[line.kind], cliff: line.kind === "cliff", height: Math.round((line.h ?? 16) / 16 * 100), widths: ["Thin", "Medium", "Wide"].map((l, i) => ({ id: i + 1, label: l, on: (line.w ?? 2) === i + 1 })) } : null,
      zooms: Object.entries(ZOOMS).map(([id, l]) => ({ id, label: l, on: some.length > 0 && some.every(q => String(q.zoom ?? 0) === id) })), mixed: !some.every(q => (q.zoom ?? 0) === (some[0].zoom ?? 0)),
      size: painter.size, brush: painter.brush, canUndo: canUndoPaint()
    };
  }
  _onRender() {
    const el = this.element, slide = (n, live, done) => { const i = el.querySelector(`[name="${n}"]`); i?.addEventListener("input", () => { i.nextElementSibling.textContent = n === "brush" ? i.value : n === "nameAngle" ? `${i.value}°` : `${i.value}%`; live?.(Number(i.value)); }); if (done) i?.addEventListener("change", () => done(Number(i.value))); };
    slide("size", v => { painter.size = v; }); slide("brush", v => { painter.brush = v; });
    slide("nameSize", v => tryName({ nameSize: v }), v => changeName({ nameSize: v })); slide("nameAngle", v => tryName({ angle: v }), v => changeName({ angle: v }));
    const by = (v) => (q) => ({ nameSize: Math.max(30, Math.min(300, Math.round((q.nameSize ?? 100) * v / 100))) });
    slide("namesScale", v => tryName(by(v)), v => changeName(by(v)));
    el.querySelector('[name="nameZoom"]')?.addEventListener("change", e => { if (e.target.value !== "") changeName({ zoom: Number(e.target.value) }); });
    el.querySelector('[name="nameText"]')?.addEventListener("change", e => { const t = e.target.value.trim(); if (t) changeName({ name: t }); });
    slide("lineHeight", null, v => changeLine({ h: Math.max(4, Math.round(16 * v / 100)) }));
    el.querySelector('[name="lineWidth"]')?.addEventListener("change", e => changeLine({ w: Number(e.target.value) }));
    slide("pickedSize", null, async v => { const P = await loadPack(); changePicked(p => { p[3] = Math.round(P.pieces[P.names[p[0]]].w * v / 100 * 10); return p; }); });
  }
  _onClose(o) { super._onClose?.(o); setPainter(null); }
}
onPainter(() => Atelier.refresh());
