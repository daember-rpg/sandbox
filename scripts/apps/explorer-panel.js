import { MODULE_ID, MODULE_TITLE, TERRAIN, FOG, FLAGS, HEX_KM } from "../constants.js";
import * as store from "../store.js";
import * as overlay from "../overlay.js";
import { tool, brush, setTool, pickPoint } from "../input.js";
import { presets, getCalibration, applyPreset, applyTwoPoint, suggestPreset, isSandboxScene, disableScene, scenesCovering, transformFor } from "../calibration.js";
import { classifyScene } from "../terrain-classifier.js";
import { partyLocation, setPartyToken, setBudget, revealAround, carryPartyTo, hexLabel, fitTokenToHex } from "../party.js";
import { kmPerDay, partySpeed, formatDistance, formatDays } from "../pathfinding.js";
import { hexCenter, parseKey } from "../hexmath.js";
import { cumulativeDays } from "../pathfinding.js";
import { ACTIVITIES, CAMP_ACTIVITIES, partyMembers, activityOf, campActivityOf, readyFor, currentDay, setPlanDay, currentWeather, dateLabel, kronos, kronosStatus, estimate, setOut, go, pause, resume, endJourney, setPauseAtCamp, continueAtDawn } from "../journey.js";
import { getRoute, canEditRoute, clearRoute } from "../route.js";
import { EventCard } from "./event-card.js";
import { ChoicePrompt } from "./choice-prompt.js";
import { Harbour } from "./harbour.js";
import { partyPort } from "../sea.js";
import { triggerHere } from "../encounters.js";
import { EncounterTables } from "./encounter-tables.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class ExplorerPanel extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "tarlan-sandbox-explorer",
    classes: ["tarlan-sandbox", "embermark"],
    window: { title: "Wayfarer — Tarlan Sandbox", icon: "fa-solid fa-compass", resizable: true },
    position: { width: 460, height: "auto" },
    actions: {
      switchPane: ExplorerPanel.#onTab,
      openPlan: () => ChoicePrompt.openManual(),
      mode: ExplorerPanel.#onMode,
      setOrigin: ExplorerPanel.#onSetOrigin,
      planner: ExplorerPanel.#onPlanner,
      clearRoute: ExplorerPanel.#onClearRoute,
      setParty: ExplorerPanel.#onSetParty,
      fitToken: ExplorerPanel.#onFitToken,
      viewScene: ExplorerPanel.#onViewScene,
      carryParty: ExplorerPanel.#onCarryParty,
      applyPreset: ExplorerPanel.#onApplyPreset,
      twoPoint: ExplorerPanel.#onTwoPoint,
      disableScene: ExplorerPanel.#onDisableScene,
      recalc: ExplorerPanel.#onRecalc,
      brushTool: ExplorerPanel.#onBrushTool,
      portTool: function () { setTool(tool.name === "port" ? null : "port"); this.render(); },
      openHarbour: (_e, el) => Harbour.open(el.dataset.port || undefined),
      encounterHere: () => triggerHere(),
      encounterTables: () => EncounterTables.open(),
      brushTerrain: ExplorerPanel.#onBrushTerrain,
      brushKind: function (_e, el) { brush.kind = el.dataset.kind; this.render(); },
      brushErase: function (_e, el) { brush.erase = el.dataset.erase === "1"; this.render(); },
      revealParty: ExplorerPanel.#onRevealParty,
      knowAll: ExplorerPanel.#onKnowAll,
      resetFog: ExplorerPanel.#onResetFog,
      gmPreview: ExplorerPanel.#onGmPreview,
      setOut: () => setOut(),
      go: () => go(),
      pause: () => pause(),
      resume: () => resume(),
      dawn: () => continueAtDawn(),
      endJourney: ExplorerPanel.#onEndJourney,
      openEvent: () => EventCard.check()
    }
  };

  static PARTS = { main: { template: `modules/${MODULE_ID}/templates/explorer-panel.hbs`, scrollable: [".ts-body"] } };

  activeTab = "travel";
  lastRecalc = null;
  twoPoint = { a: null, b: null };

  static #instance = null;
  static toggle() {
    if (this.#instance?.rendered) return this.#instance.close();
    this.#instance ??= new ExplorerPanel();
    if (game.user.isGM && !isSandboxScene(canvas.scene)) this.#instance.activeTab = "map";
    this.#instance.render({ force: true });
  }
  static refresh() { if (this.#instance?.rendered) this.#instance.render(); }
  static open() {
    this.#instance ??= new ExplorerPanel();
    this.#instance.activeTab = "travel";
    this.#instance.render({ force: true });
  }

  async _prepareContext() {
    const isGM = game.user.isGM;
    const t = store.travel();
    const units = store.units();
    const scene = canvas.scene;
    const sandbox = isSandboxScene(scene);
    const cal = getCalibration(scene);
    const T = transformFor(scene);
    const P = presets();
    const loc = sandbox ? partyLocation(scene) : null;
    const speed = partySpeed(t);
    const kmDay = kmPerDay(speed);

    let here = null;
    if (loc) {
      const terr = store.terrainAt(loc.key);
      const wc = hexCenter(loc.hex.col, loc.hex.row);
      here = {
        hex: hexLabel(loc.key),
        terrain: TERRAIN[terr]?.label ?? terr,
        road: store.hasRoad(loc.key),
        token: loc.token.name,
        maps: scenesCovering(wc.x, wc.y).filter(s => s.id !== scene.id).map(s => ({ id: s.id, name: s.name, active: s.active }))
      };
    }

    const r = sandbox ? getRoute() : null;
    const est = r ? estimate() : null;
    const routeCtx = {
      exists: !!r, canEdit: canEditRoute(),
      stops: r?.waypoints.length ?? 0, editedBy: r?.editedBy,
      distance: est ? formatDistance(est.km, units) : "—",
      days: est ? formatDays(est.days) : "—",
      hexes: est?.hexes ?? 0, blocked: est?.blocked
    };

    const j = store.journey();
    const camp = j.status === "camp";
    const allMembers = sandbox ? partyMembers() : [];
    const readyCount = allMembers.filter(a => readyFor(a) === j.phase).length;
    const statusText = {
      idle: ["fa-flag", r ? "Ready to set out when the GM says so." : "Plan a route to start a journey."],
      preparing: ["fa-hourglass-half", "Setting out — everyone picks what they do on the road."],
      travelling: ["fa-person-hiking", "On the road…"],
      paused: ["fa-pause", "The journey is paused."],
      camp: ["fa-campground", "Camp for the night."],
      event: ["fa-triangle-exclamation", "Stopped: something happened."]
    }[j.status] ?? ["fa-flag", ""];
    const journeyCtx = {
      status: j.status, icon: statusText[0], text: statusText[1],
      idle: j.status === "idle", preparing: j.status === "preparing", travelling: j.status === "travelling",
      paused: j.status === "paused", camp, event: j.status === "event",
      pauseAtCamp: j.pauseAtCamp, readyCount, memberCount: allMembers.length,
      showMarch: ["travelling", "paused", "event"].includes(j.status),
      marchPct: Math.min(100, Math.round((j.marchHours / 8) * 100)),
      marchText: `${Math.round(j.marchHours * 10) / 10} of 8 hours marched today`,
      log: isGM ? [...(j.log ?? [])].reverse().slice(0, 15) : []
    };

    const modeText = {
      locked: "Travel is closed. The GM will open it.",
      budget: `Travel open: up to ${formatDays(t.budgetDays)} from ${t.originKey ? "hex " + hexLabel(t.originKey) : "the party"}.`,
      free: "Travel is free."
    }[t.mode];

    const sug = suggestPreset(scene);
    const pres = (P?.presets ?? []).map(p => ({ ...p, selected: cal?.presetId ? cal.presetId === p.id : sug?.id === p.id }));
    const anchors = (P?.anchors ?? []).map(a => a.name);

    const weather = currentWeather();
    const opts = (list, cur) => Object.entries(list).map(([id, v]) => ({ id, label: v.label, hint: v.hint, selected: cur === id }));
    const members = allMembers.map(a => ({
      id: a.id, name: a.name, img: a.img, canEdit: a.isOwner,
      ready: j.status === "preparing" && readyFor(a) === j.phase,
      travel: opts(ACTIVITIES, activityOf(a)),
      camp: opts(CAMP_ACTIVITIES, campActivityOf(a))
    }));
    return {
      isGM, sandbox, scene: scene?.name ?? "—",
      day: {
        date: dateLabel(), hasKronos: !!kronos(), kronosOld: kronosStatus() === "old", kronosVersion: game.modules.get("foundry-kronos")?.version,
        weather: weather.label, temp: weather.tempMax != null ? `${Math.round(weather.tempMin)}–${Math.round(weather.tempMax)}°C` : null,
        slowed: weather.factor < 1, factorPct: Math.round(weather.factor * 100),
        members
      },
      journey: journeyCtx,
      planDay: currentDay(),
      canPlan: ChoicePrompt.myMembers().length > 0,
      tabs: { travel: this.activeTab === "travel", map: this.activeTab === "map" },
      travel: t, modeText,
      modes: [
        { id: "locked", label: "Locked", icon: "fa-lock", active: t.mode === "locked" },
        { id: "budget", label: "Limited", icon: "fa-hourglass-half", active: t.mode === "budget" },
        { id: "free", label: "Free", icon: "fa-unlock", active: t.mode === "free" }
      ],
      speeds: [15, 20, 25, 30, 35, 40, 50, 60].map(s => ({ value: s, selected: s === t.speed })),
      budgets: [0.25, 0.5, 1, 2, 3, 5, 7].map(d => ({ value: d, label: formatDays(d), selected: d === t.budgetDays })),
      kmDay: formatDistance(kmDay, units), speed,
      units, unitsKm: units === "km", unitsMi: units === "mi",
      here, route: routeCtx, plannerOn: tool.name === "planner",
      portOn: tool.name === "port",
      portList: Object.entries(store.ports()).map(([key, p]) => ({ key, name: p.name })).sort((a, b) => a.name.localeCompare(b.name)),
      sea: seaCtx(),
      cal: cal ? {
        preset: cal.presetId ? (P?.presets.find(p => p.id === cal.presetId)?.label ?? cal.presetId) : "Two-point calibration",
        scale: T ? `${Math.round(T.kmPerPx * 1000)} m per pixel` : "—",
        hexPx: T ? Math.round(HEX_KM / T.kmPerPx) : 0
      } : null,
      presets: pres, anchors,
      twoA: this.twoPoint.a ?? anchors[0], twoB: this.twoPoint.b ?? anchors[1],
      lastRecalc: this.lastRecalc,
      brushOn: tool.name === "brush", brush,
      brushKinds: [
        { id: "terrain", label: "Terrain", icon: "fa-mountain-sun" },
        { id: "road", label: "Road", icon: "fa-road" },
        { id: "fog", label: "Fog", icon: "fa-cloud" }
      ].map(m => ({ ...m, on: m.id === brush.kind })),
      brushErase: brush.erase,
      brushIsTerrain: brush.kind === "terrain", brushIsFog: brush.kind === "fog",
      eraseHint: { terrain: "Erasing returns hexes to what the map itself shows.", road: "Erasing removes roads.", fog: "Erasing returns hexes to blank parchment." }[brush.kind],
      terrains: Object.entries(TERRAIN).map(([id, v]) => ({ id, label: v.label, color: "#" + v.color.toString(16).padStart(6, "0"), active: brush.terrain === id })),
      fogStates: [
        { value: FOG.UNKNOWN, label: "Unknown (blank parchment)" },
        { value: FOG.KNOWN, label: "Known (sepia sketch)" },
        { value: FOG.EXPLORED, label: "Explored (full colour)" }
      ].map(f => ({ ...f, selected: f.value === brush.fog })),
      radii: [0, 1, 2, 3].map(r => ({ value: r, label: r === 0 ? "1 hex" : `${r} ring${r > 1 ? "s" : ""}`, selected: r === brush.radius })),
      gmPreview: store.gmPreview(),
      revealRadius: t.revealRadius,
      seaVisible: store.seaVisible()
    };
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const el = this.element;
    el.querySelectorAll("[data-change]").forEach(input => {
      input.addEventListener("change", (ev) => this.#onChange(ev));
    });
  }

  async #onChange(ev) {
    const el = ev.currentTarget;
    const v = el.type === "checkbox" ? el.checked : el.value;
    switch (el.dataset.change) {
      case "speed": await store.updateTravel({ speed: Number(v) }); break;
      case "mounted": await store.updateTravel({ mounted: !!v }); break;
      case "budgetDays": {
        const days = Number(v);
        if (store.travel().mode === "budget") await setBudget(days);
        else await store.updateTravel({ budgetDays: days });
        break;
      }
      case "units": await game.settings.set(MODULE_ID, "units", v); break;
      case "revealRadius": await store.updateTravel({ revealRadius: Number(v) }); break;
      case "seaVisible": await store.setSeaVisible(!!v); break;
      case "stepMode": await store.updateTravel({ stepMode: !!v }); break;
      case "pauseAtCamp": await setPauseAtCamp(!!v); break;
      case "activity": case "campActivity": {
        // edits today's entry of the day-by-day plan
        const actor = game.actors.get(el.dataset.actor);
        if (actor?.isOwner) await setPlanDay(actor, currentDay(), el.dataset.change === "activity" ? "road" : "camp", v);
        break;
      }
      case "brushFog": brush.fog = Number(v); break;
      case "brushRadius": brush.radius = Number(v); break;
      case "twoA": this.twoPoint.a = v; break;
      case "twoB": this.twoPoint.b = v; break;
    }
    this.render();
  }

  // ---------- actions
  static #onTab(ev, target) { this.activeTab = target.dataset.pane; this.render(); }

  static async #onMode(ev, target) {
    const mode = target.dataset.mode;
    if (mode === "budget") await setBudget(store.travel().budgetDays || 1);
    else await store.updateTravel({ mode });
  }
  static async #onSetOrigin() { await setBudget(store.travel().budgetDays || 1); }

  static #onPlanner() { setTool(tool.name === "planner" ? null : "planner"); this.render(); }
  static async #onClearRoute() { await clearRoute(); }

  static async #onSetParty() {
    const tok = canvas.tokens.controlled[0]?.document;
    if (!tok) return ui.notifications.warn("Select the token that represents the party first.");
    await setPartyToken(tok);
    ui.notifications.info(`${tok.name} is now the party token.`);
    this.render();
  }

  static async #onFitToken() {
    const loc = partyLocation(canvas.scene);
    if (loc) await fitTokenToHex(loc.token);
  }

  static async #onViewScene(ev, target) { await game.scenes.get(target.dataset.scene)?.view(); }
  static async #onCarryParty(ev, target) { await carryPartyTo(game.scenes.get(target.dataset.scene)); }

  static async #onApplyPreset() {
    const id = this.element.querySelector("[name=preset]")?.value;
    if (await applyPreset(canvas.scene, id)) ui.notifications.info("Map calibrated.");
  }

  static async #onTwoPoint() {
    const P = presets();
    const nameA = this.element.querySelector("[name=twoA]").value;
    const nameB = this.element.querySelector("[name=twoB]").value;
    if (nameA === nameB) return ui.notifications.warn("Pick two different places.");
    const A = P.anchors.find(a => a.name === nameA), B = P.anchors.find(a => a.name === nameB);
    ui.notifications.info(`Click on ${nameA} on this map.`);
    const c1 = await pickPoint();
    ui.notifications.info(`Now click on ${nameB}.`);
    const c2 = await pickPoint();
    try {
      const r = await applyTwoPoint(canvas.scene, c1, A, c2, B);
      ui.notifications.info(`Calibrated: ${Math.round(r.kmPerPx * 1000)} m per pixel, rotation ${r.rotationDeg.toFixed(1)}°.`);
    } catch (err) { ui.notifications.error(err.message); }
  }

  static async #onDisableScene() {
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: "Turn off Sandbox on this scene?" },
      content: "<p>The overlay disappears from this scene. World data (terrain, fog) is kept.</p>"
    });
    if (ok) await disableScene(canvas.scene);
  }

  static async #onRecalc() {
    ui.notifications.info("Reading the map colours…");
    try {
      const { result, count } = await classifyScene(canvas.scene);
      const autoNow = game.settings.get(MODULE_ID, "terrainAuto");
      const changed = Object.keys(result).filter(k => (autoNow[k] ?? "water") !== result[k]);
      const overrides = game.settings.get(MODULE_ID, "terrainOverrides");
      const keptOverrides = Object.keys(result).filter(k => overrides[k]).length;
      await store.mergeAuto(result);
      this.lastRecalc = { count, changed: changed.length, kept: keptOverrides };
      overlay.flash(changed);
      ui.notifications.info(`Terrain recalculated: ${count} hexes read, ${changed.length} changed (highlighted). ${keptOverrides} hand-painted hexes kept.`);
    } catch (err) {
      console.error(err);
      ui.notifications.error(`Recalculation failed: ${err.message}`);
    }
    this.render();
  }

  static #onBrushTool() { setTool(tool.name === "brush" ? null : "brush"); this.render(); }
  static #onBrushTerrain(ev, target) { brush.terrain = target.dataset.terrain; brush.kind = "terrain"; brush.erase = false; this.render(); }

  static async #onRevealParty() { await revealAround(canvas.scene); }

  static async #onKnowAll() {
    const auto = game.settings.get(MODULE_ID, "terrainAuto");
    const over = game.settings.get(MODULE_ID, "terrainOverrides");
    const fog = foundry.utils.deepClone(store.fogMap());
    for (const k of new Set([...Object.keys(auto), ...Object.keys(over)])) if ((fog[k] ?? 0) < FOG.KNOWN) fog[k] = FOG.KNOWN;
    await store.setFogAll(fog);
  }

  static async #onResetFog() {
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: "Reset all fog?" },
      content: "<p>Every hex goes back to blank parchment, on every map. This can't be undone.</p>"
    });
    if (ok) { await store.setFogAll({}); await revealAround(canvas.scene); }
  }

  static async #onEndJourney() {
    const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: "End the journey?" }, content: "<p>The party stays where it is. The route is kept.</p>" });
    if (ok) await endJourney();
  }

  static async #onGmPreview() { await store.setGmPreview(!store.gmPreview()); this.render(); }
}

function seaCtx() {
  const v = store.voyage(), ports = store.ports();
  if (v.status !== "idle") return { show: true, atSea: true, to: ports[v.to]?.name ?? "?", pct: v.path?.length ? Math.round(v.idx / Math.max(1, v.path.length - 1) * 100) : 0 };
  const p = partyPort();
  return p ? { show: true, atSea: false, port: ports[p].name } : { show: false };
}
