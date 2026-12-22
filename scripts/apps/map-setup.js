/**
 * Map setup: turns any picture into a living world map, step by step, without touching a file.
 *   1. Map      — is this a world map, an area of one, or neither?
 *   2. Land     — what the module read in the picture, laid over the map; corrected by pointing at it
 *   3. Size     — how wide the world is, typed in or measured
 *   4. Climate  — where the cold comes from, lands of endless winter or summer, tried on the spot
 * Nothing is saved until the end, and the map shows every choice as it is made.
 */
import { MODULE_ID, KM_PER_MILE } from "../constants.js";
import { atlasOf, mapRect, toUV, fromUV, worldOf } from "../atlas.js";
import { sceneImageSrc } from "../terrain-classifier.js";
import { getCalibration, profileOf, roleOf, isMapScene, freeWorldBase, sceneRect, areaCalibration } from "../calibration.js";
import { previewMap, applySeasons } from "../seasons.js";
import * as R from "../mapreader.js";
import { unitNow, setUnit, per, nice, show as showKm, toSlide, fromSlide, likeWhat, widthFromGrid } from "../measure.js";
import { readoptAreas } from "../atlas-tools.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const STEPS = [["map", "Map", "fa-map"], ["land", "Land & sea", "fa-water"], ["size", "Size", "fa-ruler-combined"], ["climate", "Climate", "fa-snowflake"]];
const SIZES = [["Island", 300], ["Kingdom", 800], ["Continent", 4000], ["Whole world", 20000]];
const MODES = { teach: ["Teach", "fa-eye-dropper", "Pick a kind of land, then click the map: everything that looks like that spot becomes it."], fill: ["Fill", "fa-fill-drip", "Click inside a shape: all of it becomes this kind, up to the drawn line. Best for ink maps."], paint: ["Paint", "fa-paintbrush", "Drag over the map: exactly there. The last word on any detail."] };
const view = () => canvas?.app?.view ?? canvas?.app?.canvas;
const px = (n) => n / canvas.stage.scale.x;

export class MapSetup extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "tarlan-sandbox-setup", classes: ["tarlan-sandbox", "embermark", "ts-setup"],
    window: { title: "Map setup", icon: "fa-solid fa-earth-europe", resizable: false },
    position: { width: 390, height: "auto", top: 80, left: 110 },
    actions: {
      step: function (_e, el) { this.go(el.dataset.step); },
      next: function () { this.go(STEPS[STEPS.findIndex(s => s[0] === this.step) + 1]?.[0]); },
      back: function () { this.go(STEPS[STEPS.findIndex(s => s[0] === this.step) - 1]?.[0]); },
      role: function (_e, el) { this.role = el.dataset.role; if (this.role === "none") return this.saveNone(); this.go(this.role === "area" ? "map" : "land"); },
      mode: function (_e, el) { this.mode = el.dataset.mode; this.drawRing(null); this.sizeRing(); this.render(); },
      kind: function (_e, el) { this.kind = el.dataset.kind; this.render(); },
      undo: function () { this.undo(); },
      reread: function () { this.remember(); this.own = false; this.read(true); },
      ownReading: function () { this.own = true; this.d.protos = null; this.overlay(); this.show(); this.render(); },
      overlay: function () { this.showing = !this.showing; this.overlay(); this.render(); },
      size: function (_e, el) { this.setWidth(Number(el.dataset.km)); this.render(); },
      keep: function (_e, el) { this.keep = el.dataset.keep; this.render(); },
      measure: function () { this.tool = this.tool === "measure" ? null : "measure"; this.line = null; this.marks(); this.render(); },
      cold: function (_e, el) { this.d.climate.cold = el.dataset.cold; this.show(); this.render(); },
      season: function (_e, el) { this.season = this.season === el.dataset.season ? null : el.dataset.season; this.show(); this.render(); },
      zone: function (_e, el) { this.tool = this.tool === el.dataset.kind ? null : el.dataset.kind; this.render(); },
      dropZone: function (_e, el) { this.d.climate.zones.splice(Number(el.dataset.i), 1); this.marks(); this.show(); this.render(); },
      save: function () { this.save(); }, exportSetup: function () { this.exportFile(); }, importSetup: function () { this.importFile(); }
    }
  };
  static PARTS = { main: { template: `modules/${MODULE_ID}/templates/map-setup.hbs`, scrollable: [".ts-setup-body"] } };
  static current = null;
  static async open(step = null) {
    if (!game.user.isGM || !canvas?.ready) return;
    if (this.current?.rendered) return this.current.close();
    (await import("./cartographer.js")).Cartographer.hide();
    const a = this.current = new MapSetup(); a.begin(); if (step && a.role) a.step = step; await a.render({ force: true });
    if (a.step !== "map") a.load();
    a.marks();
  }
  static shut() { this.current?.close?.(); this.current = null; }

  begin() {
    const s = this.scene = canvas.scene, p = profileOf(s), cal = getCalibration(s), rect = sceneRect(s);
    this.own = !p && !!cal && !cal.fromWorld;                       // Tarlan's maps, read by their own rules
    this.role = roleOf(s) ?? (isMapScene(s) ? (worldOf(s) ? "area" : "world") : null);
    this.step = this.role && this.role !== "none" ? "land" : "map";
    this.mode = "teach"; this.kind = "water"; this.brush = 40; this.showing = true; this.tool = null; this.season = null; this.back = []; this.line = null; this.keep = "look"; this.ruler = true; this.bare = !p && !this.own;
    this.oldKm = cal && rect ? Math.hypot(cal.a, cal.b) * cal.refWidth : null;
    this.d = { protos: p?.protos ?? null, style: p?.style ?? "colour", strength: p?.strength ?? 100, hand: null, handUrl: p?.hand ?? null,
      widthKm: cal && rect ? Math.round(Math.hypot(cal.a, cal.b) * cal.refWidth) : Math.round(widthFromGrid(s) ?? 4000), sized: !!cal || !!widthFromGrid(s), byGrid: !cal && !!widthFromGrid(s), climate: { cold: "north", chill: 50, zones: [], ...foundry.utils.deepClone(p?.climate ?? {}) } };
  }
  setWidth(km) { this.d.widthKm = Math.max(1, Math.min(200000, km)); this.d.sized = true; this.d.byGrid = false; this.marks(); }
  /** Circles and warded places on this map. */
  get rings() { const a = atlasOf(this.scene); return a.wards.length + a.places.filter(p => p.ward).length; }
  get src() { return sceneImageSrc(this.scene); }
  go(step) { if (!step) return; this.step = step; this.drawRing(null); this.tool = null; this.season = step === "climate" ? this.season ?? "winter" : null; this.load(); this.overlay(); this.marks(); this.show(); this.render(); }

  /* ---- reading */
  async load() {
    if (this.F || this.busy || !this.src) return;
    this.busy = true; this.render();
    try {
      const { px: data, w, h } = await R.imagePixels(this.src, R.READ_LONG); this.F = R.features(data, w, h);
      this.d.hand = await R.unpackHand(this.d.handUrl, w, h) ?? new Uint8Array(w * h);
      if (this.d.protos || this.own) this.sort(); else this.read(false);
    } catch (err) { console.error(`${MODULE_ID} | map setup`, err); this.failed = true; }
    this.busy = false; this.overlay(); this.show(); this.render();
  }
  read(again) {
    const r = R.autoRead(this.F); this.d.protos = r.protos; this.d.style = r.style; this.sure = r.sure; this.d.strength = r.style === "ink" ? 60 : 100;
    this.d.hand = new Uint8Array(this.F.w * this.F.h); if (r.sea) r.sea.forEach((v, i) => { if (v) this.d.hand[i] = R.KIND.water + 1; });
    this.sort(); if (again) { this.overlay(); this.show(); this.render(); }
  }
  sort() { this.cls = this.d.protos ? R.classify(this.F, this.d.protos, this.d.hand) : null; this.stamp = Date.now(); }
  remember() { this.back.push({ protos: this.d.protos?.map(p => p.slice()) ?? null, hand: this.d.hand?.slice(), style: this.d.style, own: this.own }); if (this.back.length > 15) this.back.shift(); }
  undo() { const b = this.back.pop(); if (!b) return; Object.assign(this.d, { protos: b.protos, hand: b.hand, style: b.style }); this.own = b.own; this.sort(); this.overlay(); this.show(); this.render(); }
  apply(u, v) {
    if (!this.F || !this.cls) return;
    const { w, h } = this.F, x = Math.max(0, Math.min(w - 1, Math.floor(u * w))), y = Math.max(0, Math.min(h - 1, Math.floor(v * h))), k = R.KIND[this.kind];
    if (this.mode === "teach") {
      this.remember(); const s = R.sampleAt(this.F, x, y, k);
      // a newer lesson about nearly the same colour replaces the older one
      this.d.protos = this.d.protos.filter(p => !(p[5] && p[4] !== k && Math.hypot((p[0] - s[0]) * 0.6, p[1] - s[1], p[2] - s[2]) < 4)); this.d.protos.push(s);
      if (this.d.hand[y * w + x] && this.d.hand[y * w + x] !== k + 1) { const { area } = R.flood(w, h, [y * w + x], i => this.d.hand[i] === this.d.hand[y * w + x]) ; area.forEach((q, i) => { if (q) this.d.hand[i] = 0; }); }
    } else if (this.mode === "fill") {
      const { area, why } = R.fillFrom(this.F, x, y);
      if (!area) return ui.notifications.warn(why === "leak" ? "That would fill almost the whole map: the drawn line has gaps. Use Paint to close it, or Teach." : "Nothing to fill there: click a little to the side of the line.");
      this.remember(); area.forEach((q, i) => { if (q) this.d.hand[i] = k + 1; });
    }
    this.sort(); this.overlay(); this.show(); this.render();
  }
  daub(u, v) {
    const { w, h } = this.F, k = R.KIND[this.kind] + 1, r = Math.max(1, px(this.brush) / mapRect().width * w), cx = u * w, cy = v * h;
    for (let y = Math.max(0, Math.floor(cy - r)); y < Math.min(h, cy + r); y++) for (let x = Math.max(0, Math.floor(cx - r)); x < Math.min(w, cx + r); x++) if ((x - cx) ** 2 + (y - cy) ** 2 < r * r) { this.d.hand[y * w + x] = k; this.cls[y * w + x] = k - 1; }
    this.overlay();
  }

  /* ---- what the map shows */
  overlay() {
    const on = this.step === "land" && this.showing && this.cls && this.F;
    if (!on) { this.sprite?.destroy({ texture: true, baseTexture: true }); this.sprite = null; return; }
    const { w, h } = this.F; this.cv ??= Object.assign(document.createElement("canvas"), { width: w, height: h });
    const x = this.cv.getContext("2d"), d = x.createImageData(w, h);
    for (let i = 0; i < w * h; i++) { const c = R.KIND_INFO[R.KINDS[this.cls[i]]].color, o = i * 4; d.data[o] = c[0]; d.data[o + 1] = c[1]; d.data[o + 2] = c[2]; d.data[o + 3] = 255; }
    x.putImageData(d, 0, 0);
    if (this.sprite && !this.sprite.destroyed) return this.sprite.texture.baseTexture.update();
    const r = mapRect(); this.sprite = new PIXI.Sprite(PIXI.Texture.from(this.cv)); this.sprite.position.set(r.x, r.y); this.sprite.width = r.width; this.sprite.height = r.height; this.sprite.alpha = 0.62; this.sprite.eventMode = "none"; this.sprite.zIndex = 800;
    canvas.interface.addChild(this.sprite);
  }
  /** The pointer on the map: the brush at its true size, or the spot being picked, in the colour of the chosen land. */
  drawRing(pt) {
    if (!pt) { if (this.ring && !this.ring.destroyed) this.ring.destroy(); this.ring = null; return; }
    if (!this.ring || this.ring.destroyed) { this.ring = new PIXI.Graphics(); this.ring.eventMode = "none"; this.ring.zIndex = 820; canvas.interface.addChild(this.ring); }
    const g = this.ring.clear(), land = this.step === "land", [r, gr, b] = land ? R.KIND_INFO[this.kind].color : this.tool === "summer" ? [255, 176, 58] : this.tool === "winter" ? [159, 220, 255] : [255, 138, 74], col = (r << 16) | (gr << 8) | b;
    const rad = land ? (this.mode === "paint" ? px(this.brush) : px(7)) : this.tool === "measure" ? px(7) : 0.1 * mapRect().width;
    if (land && this.mode === "paint") g.beginFill(col, 0.28).drawCircle(pt.x, pt.y, rad).endFill();
    g.lineStyle({ width: px(4), color: 0x120c08, alpha: 0.75 }).drawCircle(pt.x, pt.y, rad); g.lineStyle({ width: px(2), color: 0xffffff, alpha: 1 }).drawCircle(pt.x, pt.y, rad);
    if (rad > px(12) || !land) return; g.lineStyle(0).beginFill(col).drawCircle(pt.x, pt.y, px(4)).endFill();
  }
  /** While the slider moves, show the brush in the middle of the screen. */
  sizeRing() {
    if (this.step !== "land" || this.mode !== "paint") return;
    this.drawRing(this.last ?? canvas.canvasCoordinatesFromClient({ x: window.innerWidth / 2, y: window.innerHeight / 2 }));
  }
  marks() {
    if (this.g && !this.g.destroyed) this.g.destroy(); this.g = null;
    const g = this.g = new PIXI.Graphics(); g.eventMode = "none"; g.zIndex = 810; canvas.interface.addChild(g);
    if (this.step === "climate") for (const z of this.d.climate.zones) { const p = fromUV(z.u, z.v), c = z.kind === "summer" ? 0xffb03a : 0x9fdcff; g.lineStyle({ width: px(2.5), color: c, alpha: 0.95 }).beginFill(c, 0.10).drawCircle(p.x, p.y, z.r * mapRect().width).endFill(); }
    if (this.step === "size") {
      const r = mapRect(), txt = (t, x, y) => { const q = new PIXI.Text(t, { fontFamily: ["Cinzel", "serif"], fontWeight: "700", fontSize: 40, fill: 0xfff4dc, lineJoin: "round", stroke: 0x1a1210, strokeThickness: 10 }); q.scale.set(px(0.45)); q.anchor.set(0.5, 1); q.position.set(x, y); g.addChild(q); }, day = 24 * KM_PER_MILE / Math.max(1, this.d.widthKm) * r.width, n = Math.max(1, Math.ceil(px(120) / day)), y = r.y + r.height * 0.94, x0 = r.x + r.width * 0.06;
      for (const [w, c] of [[6, 0x120c08], [3, 0xf2e4c4]]) { g.lineStyle({ width: px(w), color: c }).moveTo(x0, y).lineTo(x0 + day * n, y); for (let i = 0; i <= n; i++) g.moveTo(x0 + day * i, y - px(7)).lineTo(x0 + day * i, y + px(7)); }
      txt(`${n} ${n === 1 ? "day" : "days"} on foot`, x0 + day * n / 2, y - px(10));
      // the whole width, along the top
      const ty = r.y + r.height * 0.05; for (const [w, c] of [[6, 0x120c08], [3, 0xf2e4c4]]) g.lineStyle({ width: px(w), color: c }).moveTo(r.x + px(8), ty).lineTo(r.x + r.width - px(8), ty).moveTo(r.x + px(8), ty - px(9)).lineTo(r.x + px(8), ty + px(9)).moveTo(r.x + r.width - px(8), ty - px(9)).lineTo(r.x + r.width - px(8), ty + px(9));
      txt(showKm(this.d.widthKm), r.x + r.width / 2, ty - px(6));
      if (this.line?.[1]) { const a = fromUV(...this.line[0]), b = fromUV(...this.line[1]); txt(showKm(Math.hypot(b.x - a.x, b.y - a.y) / r.width * this.d.widthKm), (a.x + b.x) / 2, Math.min(a.y, b.y) - px(12)); }
      if (this.line) { const a = fromUV(...this.line[0]), b = fromUV(...(this.line[1] ?? this.line[0])); for (const [w, c] of [[7, 0x120c08], [3, 0xff8a4a]]) { g.lineStyle({ width: px(w), color: c }).moveTo(a.x, a.y).lineTo(b.x, b.y); for (const q of [a, b]) g.beginFill(c).drawCircle(q.x, q.y, px(w)).endFill(); } }
    }
  }
  /** Lay the unsaved choices on the map itself. */
  show() {
    clearTimeout(this.later);
    this.later = setTimeout(() => {
      if (!this.rendered) return;
      const p = { spring: 0.7, summer: 0.6, autumn: 0.7, winter: 0.5 }[this.season];
      previewMap({ sceneId: this.scene.id, profile: this.own ? profileOf(this.scene) : this.profile(false), state: this.season ? { season: this.season, p, day: 40 } : null });
    }, 180);
  }
  profile(final = true) {
    if (!this.d.protos) return null;
    return { v: 1, protos: this.d.protos, style: this.d.style, strength: this.d.strength, hand: this.F ? R.packHand(this.d.hand, this.F.w, this.F.h) : this.d.handUrl, climate: foundry.utils.deepClone(this.d.climate), stamp: final ? foundry.utils.randomID(6) : `d${this.stamp ?? 0}` };
  }

  /* ---- keeping it */
  async saveNone() {
    const had = atlasOf(this.scene); if (had.places.length || had.lords.length || had.strokes.length) { const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: "Not a map" }, content: "<p>Everything drawn on this scene will be hidden (not deleted). Go on?</p>" }).catch(() => false); if (!ok) return; }
    await this.scene.update({ [`flags.${MODULE_ID}.mapRole`]: "none" }); ui.notifications.info(`${this.scene.name}: the Sandbox stays out of this scene.`); this.close();
  }
  async save() {
    const linked = this.role === "area" && worldOf(this.scene);
    if (!this.own && !linked && !this.d.sized) { this.go("size"); return ui.notifications.warn("One thing left: say how wide this world is."); }
    const s = this.scene, rect = sceneRect(s), f = `flags.${MODULE_ID}`, up = { [`${f}.mapRole`]: this.role ?? "world" }, old = getCalibration(s), w = worldOf(s);
    if (!this.own) {
      const p = this.profile(); if (p) up[`${f}.mapProfile`] = p;
      const fromWorld = this.role === "area" && w ? areaCalibration(w.scene, w.area, s) : null;
      if (fromWorld) up[`${f}.calibration`] = { ...fromWorld, fromWorld: true };
      else { const base = freeWorldBase(s), a = this.d.widthKm / rect.width; up[`${f}.calibration`] = { a, b: 0, tx: base, ty: 0, refWidth: rect.width, presetId: null, ignore: [], base }; }
      // a new size: the circles keep how they look on the map (their numbers change), or keep their numbers
      const k = this.oldKm && !fromWorld ? this.d.widthKm / this.oldKm : 1, at = atlasOf(s);
      if (Math.abs(k - 1) > 0.001 && this.keep === "look" && this.rings) up[`${f}.atlas`] = { ...at, wards: at.wards.map(q => ({ ...q, km: nice(q.km * k, 3) })), places: at.places.map(q => q.ward ? { ...q, wardKm: nice(q.wardKm * k, 3) } : q) };
      if (this.ruler && s.grid?.size > 0) { const u = unitNow(); up["grid.distance"] = +((fromWorld ? fromWorld.a * fromWorld.refWidth : this.d.widthKm) / per(u) / (rect.width / s.grid.size)).toFixed(2); up["grid.units"] = u; }
      if (this.bare && s.grid?.type) up["grid.type"] = 0;      // gridless
      if (this.travel !== undefined) up[`${f}.enabled`] = !!this.travel;
    } else if (old && Math.abs(this.d.widthKm - Math.hypot(old.a, old.b) * old.refWidth) > 2) ui.notifications.warn("This map keeps the size it was calibrated with. Read it anew to give it another.");
    this.saved = true; await previewMap(null); await s.update(up); await readoptAreas(s); await applySeasons();
    ui.notifications.info(`${s.name} is ready.`); await this.close();
    const { Cartographer } = await import("./cartographer.js"); Cartographer.show();
  }
  exportFile() {
    const data = JSON.stringify({ sandboxMap: 1, name: this.scene.name, widthKm: this.d.widthKm, profile: this.profile() }), a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([data], { type: "application/json" })); a.download = `${this.scene.name.replace(/[^\w-]+/g, "-")}-map-setup.json`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  importFile() {
    const i = Object.assign(document.createElement("input"), { type: "file", accept: ".json" });
    i.onchange = async () => { try { const q = JSON.parse(await i.files[0].text()); if (!q.sandboxMap || !q.profile?.protos) throw 0; this.own = false; this.d.widthKm = q.widthKm || this.d.widthKm; Object.assign(this.d, { protos: q.profile.protos, style: q.profile.style, strength: q.profile.strength ?? 100, climate: { cold: "north", chill: 50, zones: [], ...q.profile.climate }, handUrl: q.profile.hand }); this.F = null; this.role ??= "world"; this.go("land"); } catch { ui.notifications.warn("That file is not a map setup."); } };
    i.click();
  }

  /* ---- the panel */
  async _prepareContext() {
    const s = this.scene, sh = this.cls ? R.shares(this.cls) : {}, i = STEPS.findIndex(q => q[0] === this.step), k = per(), unit = unitNow(), walls = s.walls?.size ?? 0, inWorld = worldOf(s), days = this.d.widthKm / (24 * KM_PER_MILE);
    return {
      name: s.name, steps: STEPS.map(([id, label, icon]) => ({ id, label, icon, active: id === this.step, off: !this.role && id !== "map" })),
      isMap: this.step === "map", isLand: this.step === "land", isSize: this.step === "size", isClimate: this.step === "climate", role: { world: this.role === "world", area: this.role === "area" },
      walls: walls > 8 ? walls : 0, inWorld: inWorld?.scene.name, areaAlone: this.role === "area" && !inWorld, noImage: !this.src, failed: this.failed, busy: this.busy, own: this.own, ready: !!this.cls,
      reading: this.cls ? this.sentence(sh) : "", unsure: this.sure === false,
      kinds: ["water", "plains", "forest", "mountain", "desert", "snow", "ink"].map(id => ({ id, label: R.KIND_INFO[id].label, color: `rgb(${R.KIND_INFO[id].color})`, part: this.cls ? `${Math.round((sh[id] ?? 0) * 100)}%` : "", active: id === this.kind })),
      modes: Object.entries(MODES).map(([id, [label, icon]]) => ({ id, label, icon, active: id === this.mode })), hint: MODES[this.mode][2], isPaint: this.mode === "paint", brush: this.brush, showing: this.showing, canUndo: this.back.length > 0,
      width: Math.round(this.d.widthKm / k), km: unit === "km", mi: unit === "mi", unit, unsized: !this.d.sized, byGrid: this.d.byGrid, slide: toSlide(this.d.widthKm, 50, 40000), like: likeWhat(this.d.widthKm), rings: this.oldKm && Math.abs(this.d.widthKm / this.oldKm - 1) > 0.001 ? this.rings : 0, one: this.rings === 1, keepLook: this.keep === "look", ruler: this.ruler, gridded: !!s.grid?.type, bare: this.bare, hasGrid: s.grid?.size > 0, sizes: SIZES.map(([label, km]) => ({ label, km, active: Math.abs(this.d.widthKm - km) < 1 })), measuring: this.tool === "measure", measured: !!this.line?.[1], days: days >= 10 ? Math.round(days) : days.toFixed(1), locked: this.own || (this.role === "area" && !!inWorld),
      colds: [["north", "North", "fa-arrow-up"], ["south", "South", "fa-arrow-down"], ["both", "Both", "fa-arrows-up-down"], ["none", "Nowhere", "fa-equals"]].map(([id, label, icon]) => ({ id, label, icon, active: this.d.climate.cold === id })), chill: this.d.climate.chill, strength: this.d.strength,
      seasons: [["spring", "fa-seedling"], ["summer", "fa-sun"], ["autumn", "fa-leaf"], ["winter", "fa-snowflake"]].map(([id, icon]) => ({ id, icon, label: id[0].toUpperCase() + id.slice(1), active: this.season === id })),
      zones: this.d.climate.zones.map((z, n) => ({ n, winter: z.kind !== "summer", r: Math.round(z.r * 100) })), zoneW: this.tool === "winter", zoneS: this.tool === "summer",
      noCalendar: !game.modules.get("foundry-kronos")?.active, explore: (() => { try { return game.settings.get(MODULE_ID, "exploration"); } catch { return false; } })(), travel: this.travel ?? !!s.getFlag(MODULE_ID, "enabled"),
      first: i === 0, last: i === STEPS.length - 1, canSave: !!this.role && (this.own || !!this.d.protos)
    };
  }
  sentence(sh) {
    const pct = (k) => Math.round((sh[k] ?? 0) * 100), land = 100 - pct("water") - pct("ink"), top = ["plains", "forest", "mountain", "desert", "snow"].filter(k => pct(k) > 1).sort((a, b) => sh[b] - sh[a]).slice(0, 3).map(k => R.KIND_INFO[k].label.toLowerCase());
    return `${this.d.style === "ink" ? "Drawn in ink. " : ""}${pct("water")}% sea, ${land}% land${top.length ? ` (mostly ${top.join(", ")})` : ""}${pct("ink") > 4 ? `, ${pct("ink")}% left alone` : ""}.`;
  }
  _onRender() {
    const el = this.element, on = (n, ev, fn) => el.querySelector(`[name="${n}"]`)?.addEventListener(ev, fn), num = (e) => Number(e.target.value);
    on("brush", "input", (e) => { this.brush = num(e); e.target.nextElementSibling.textContent = this.brush; this.sizeRing(); }); on("unit", "change", async (e) => { await setUnit(e.target.value); this.marks(); this.render(); }); on("ruler", "change", (e) => { this.ruler = e.target.checked; }); on("bare", "change", (e) => { this.bare = e.target.checked; });
    on("wide", "input", (e) => { this.setWidth(nice(fromSlide(num(e), 50, 40000) / per(), 2) * per()); el.querySelector('[name="width"]').value = Math.round(this.d.widthKm / per()); el.querySelector(".ts-setup-like").textContent = likeWhat(this.d.widthKm); });
    on("wide", "change", () => this.render());
    on("width", "change", (e) => { const v = num(e); if (v > 0) { this.setWidth(v * per()); this.render(); } });
    on("distance", "change", (e) => { const v = num(e), [a, b] = this.line ?? []; if (!(v > 0) || !b) return; const r = mapRect(), len = Math.hypot(b[0] - a[0], (b[1] - a[1]) * r.height / r.width); if (len < 0.005) return; this.setWidth(v * per() / len); this.tool = null; this.line = null; this.drawRing(null); this.marks(); this.render(); });
    on("chill", "change", (e) => { this.d.climate.chill = num(e); this.show(); }); on("strength", "change", (e) => { this.d.strength = num(e); this.show(); }); on("travel", "change", (e) => { this.travel = e.target.checked; });
    for (const z of el.querySelectorAll("[data-zone]")) z.addEventListener("input", (e) => { this.d.climate.zones[Number(z.dataset.zone)].r = num(e) / 100; if (e.target.nextElementSibling) e.target.nextElementSibling.textContent = `${e.target.value}%`; this.marks(); this.show(); });
    if (this.step === "size") this.marks();
  }
  _onClose(options) {
    super._onClose?.(options); clearTimeout(this.later); this.step = "closed";
    this.sprite?.destroy({ texture: true, baseTexture: true }); this.sprite = null; if (this.g && !this.g.destroyed) this.g.destroy(); this.g = null; this.drawRing(null); this.F = this.cls = null;
    if (MapSetup.current === this) MapSetup.current = null; if (!this.saved) previewMap(null);
  }
}

/** Left clicks on the map belong to the setup while it is asking for something. */
export function registerMapSetup() {
  let painting = false;
  const mine = (e) => { const a = MapSetup.current; return a?.rendered && canvas?.ready && e.target === view() && (a.step === "land" && a.cls && a.showing || a.tool) ? a : null; };
  const at = (e) => { const { u, v } = toUV(canvas.canvasCoordinatesFromClient({ x: e.clientX, y: e.clientY })); return [Math.max(0, Math.min(1, u)), Math.max(0, Math.min(1, v))]; };
  const eat = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
  window.addEventListener("pointerdown", (e) => {
    const a = e.button === 0 ? mine(e) : null; if (!a) return; eat(e); const [u, v] = at(e);
    if (a.step === "land") { if (a.mode === "paint") { a.remember(); painting = true; a.daub(u, v); } else a.apply(u, v); return; }
    if (a.tool === "measure") { if (!a.line || a.line[1]) a.line = [[u, v], null]; else { a.line[1] = [u, v]; a.render(); } a.marks(); return; }
    if (a.d.climate.zones.length >= 8) return ui.notifications.warn("Eight of these lands is the most a map can hold.");
    a.d.climate.zones.push({ u: +u.toFixed(4), v: +v.toFixed(4), r: 0.1, kind: a.tool }); a.tool = null; a.drawRing(null); a.marks(); a.show(); a.render();
  }, { capture: true });
  window.addEventListener("pointermove", (e) => {
    const a = MapSetup.current; if (!a?.rendered) return;
    if (mine(e)) { a.last = canvas.canvasCoordinatesFromClient({ x: e.clientX, y: e.clientY }); a.drawRing(a.last); }
    else if (!painting && e.target?.name !== "brush") a.drawRing(null);
  }, { capture: true, passive: true });
  window.addEventListener("wheel", (e) => { const a = MapSetup.current; if (a?.rendered && a.ring) requestAnimationFrame(() => { if (a.ring && a.last) a.drawRing(a.last = canvas.canvasCoordinatesFromClient({ x: e.clientX, y: e.clientY })); }); }, { passive: true });
  window.addEventListener("keydown", (e) => {
    const a = MapSetup.current; if (!a?.rendered || a.step !== "land" || a.mode !== "paint" || !["[", "]"].includes(e.key) || e.target?.closest?.("input:not([type=range]), textarea")) return;
    e.preventDefault(); e.stopImmediatePropagation(); a.brush = Math.round(Math.max(6, Math.min(160, a.brush * (e.key === "]" ? 1.2 : 1 / 1.2)))); a.render(); a.sizeRing();
  }, { capture: true });
  window.addEventListener("pointermove", (e) => { if (!painting || !MapSetup.current?.F) return; MapSetup.current.daub(...at(e)); }, { capture: true });
  window.addEventListener("pointerup", (e) => { if (!painting) return; painting = false; const a = MapSetup.current; if (!a?.F) return; eat(e); a.sort(); a.overlay(); a.show(); a.render(); }, { capture: true });
}
