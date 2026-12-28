/**
 * Tarlan Sandbox — immersive exploration for the Tarlan campaign.
 * Stage 1 (Wayfarer): calibrated maps, world hex terrain, old-map fog, party token, travel limits and routes.
 */
import { MODULE_ID, FLAGS } from "./constants.js";
import * as store from "./store.js";
import * as overlay from "./overlay.js";
import { loadPresets, isMapScene, isSandboxScene, transformFor, ensureSharedView } from "./calibration.js";
import { registerPartyHooks, getPartyToken, partyHexOf, stepTo } from "./party.js";
import { neighbors } from "./hexmath.js";
import { registerInput, setTool, tool, onToolChange, setHarbourOpener, setPortTool } from "./input.js";
import { Harbour } from "./apps/harbour.js";
import { onVoyageChange, addPort } from "./sea.js";
import { loadEncounters } from "./encounters.js";
import { ExplorerPanel } from "./apps/explorer-panel.js";
import { showDayBanner } from "./apps/banner.js";
import { ChoicePrompt } from "./apps/choice-prompt.js";
import { EventCard, PlayerAlert, applyToCombat } from "./apps/event-card.js";
import { onJourneyChange, currentWeather, estimate } from "./journey.js";
import { formatDays } from "./pathfinding.js";
import { registerLauncherSettings, refreshLauncher, onRenderTokenHUD, setPanelOpener } from "./apps/launcher.js";
import { hexAt, key } from "./hexmath.js";
import { classifyScene } from "./terrain-classifier.js";
import { registerSeasonSettings, applySeasons, teardownSeasons, resumeSeasons, seasonState, noteTodaysWeather, inheritFrom } from "./seasons.js";
import { initPlaces, teardownPlaces, refreshZoom, drawPlaces, registerLordHover } from "./atlas-places.js";
import { registerCartoInput, onAtlasChanged, teardownCarto, setCartoTool, registerLordDrops, registerRegionSync } from "./atlas-tools.js";
import { Cartographer } from "./apps/cartographer.js";
import { Gazetteer } from "./apps/gazetteer.js";
import { MapSetup, registerMapSetup } from "./apps/map-setup.js";
import { registerSmokeSetting, registerDarknessEye } from "./atlas-smoke.js";
import { registerNightSetting, ownNight } from "./night.js";
import { registerMomentSettings, momentIn, onMoment, teardownMoment, catchUp, tellMoment } from "./moments.js";
import { regionOf, atlasOf, today } from "./atlas.js";
import { Atelier } from "./apps/atelier.js";
import { registerPainter, stopPainter } from "./painter.js";
import { adoptTowns, createPaintedScene, dressTowns, registerPaintedSetting } from "./painted.js";
import { registerSoundscape } from "./soundscape.js";
import { registerTide, refreshTide, teardownTide } from "./tide.js";
import { registerRitual } from "./ritual.js";
import * as Guide from "./apps/guide.js";
import * as Chronicle from "./apps/chronicle-bar.js";
import { registerChronicle, chronicleOnly, story } from "./chronicle.js";
import { registerBattle } from "./battle.js";
import { registerGather, assemble } from "./gather.js";
import { registerSessions, openRecap } from "./recap.js";
import { registerTrail, drawTrail, teardownTrail } from "./trail.js";
import { registerMarks, drawMarks, teardownMarks, newMark } from "./marks.js";
import { registerSky, refreshSky, teardownSky } from "./sky.js";
import { registerRealms, drawRealms, teardownRealms } from "./realms.js";
import { registerShips, drawShips, teardownShips } from "./ships.js";
import { stopLine } from "./apps/line-editor.js";
import { registerWorldPart } from "./apps/session-world.js";
import { registerReport, report } from "./report.js";
import { registerPartyParts } from "./apps/session-party.js";
import * as SessionBar from "./apps/session-bar.js";
import "./apps/realm-eye.js";

/** Exploration & travel (fog, party, routes, journeys, ports, encounters) can be switched off as a whole. */
const explore = () => { try { return game.settings.get(MODULE_ID, "exploration"); } catch { return false; } };

registerReport();
Hooks.once("init", () => {
  game.settings.register(MODULE_ID, "exploration", {
    name: "Exploration & travel", hint: "Fog of the old map, the party token, routes, journeys, ports and encounters. Off: only the living seasons run.",
    scope: "world", config: true, type: Boolean, default: false, requiresReload: true
  });
  store.registerSettings();
  registerSeasonSettings();
  registerLauncherSettings();
  registerMomentSettings();                            // first: Escape skips a Moment before anything else hears it
  registerMapSetup();
  registerCartoInput();
  registerLordDrops();
  registerRegionSync();
  registerLordHover();
  registerSmokeSetting();
  registerDarknessEye();
  registerNightSetting();
  registerPainter();
  registerTide();
  registerRitual();
  registerPaintedSetting(() => applySeasons());
  registerSoundscape();
  registerChronicle();
  registerBattle();
  registerGather();
  registerSessions();
  SessionBar.registerSessionBar();
  registerTrail(); registerMarks(); registerPartyParts();
  registerSky(); registerRealms(); registerShips(); registerWorldPart();
  Guide.registerGuide();
  game.keybindings.register(MODULE_ID, "openChronicle", {
    name: "Open the Chronicle (Tarlan Sandbox)", editable: [{ key: "KeyT", modifiers: ["Shift"] }],
    onDown: () => { if (!isMapScene()) return false; Chronicle.toggle(); return true; }
  });
  game.keybindings.register(MODULE_ID, "openCartographer", {
    name: "Open the Cartographer (Tarlan Sandbox)", restricted: true,
    editable: [{ key: "KeyM", modifiers: ["Shift"] }],
    onDown: () => { Cartographer.toggle(); return true; }
  });
  if (!explore()) return;
  game.keybindings.register(MODULE_ID, "openPanel", {
    name: "Open Wayfarer (Tarlan Sandbox)",
    editable: [{ key: "KeyW", modifiers: ["Shift"] }],
    onDown: () => { ExplorerPanel.toggle(); return true; }
  });
  registerStepKeys();
  registerPartyHooks();
  registerInput();
});

Hooks.once("ready", async () => {
  await loadPresets();
  game.modules.get(MODULE_ID).api = { seasons: { apply: applySeasons, state: seasonState }, atlas: { open: () => Cartographer.toggle(), read: atlasOf }, chronicle: () => Chronicle.toggle(), session: () => SessionBar.toggle(), report, recap: () => openRecap(), gather: (scene = canvas.scene) => assemble(scene, null, { stay: true, force: true }), story, showEntry: (sceneId, id) => Chronicle.openAt(sceneId, id), setup: () => MapSetup.open(), guide: () => Guide.open(), painted: createPaintedScene, moment: tellMoment };
  if (canvas.ready) { await noteTodaysWeather(); applySeasons(); initPlaces(); Guide.welcome(); }
  if (!explore()) return;
  await loadEncounters();
  await store.ensureDefaults();
  store.onDataChange((what) => {
    if (what === "lastDay") return showDayBanner();
    if (what === "journey") { onJourneyChange(); ChoicePrompt.check(); EventCard.check(); }
    if (what === "voyage") { onVoyageChange(); EventCard.check(); }
    if (what === "voyage" || what === "ports") Harbour.refresh();
    overlay.onData(what); ExplorerPanel.refresh();
  });
  onToolChange((name, opts) => {
    ExplorerPanel.refresh();
    if (!opts?.fromControls) ui.controls?.render({ reset: true });
  });
  // Small API for macros and other Tarlan modules.
  Object.assign(game.modules.get(MODULE_ID).api, {
    open: () => ExplorerPanel.toggle(),
    store, overlay, transformFor, hexAt, key, classifyScene
  });
  if (canvas.ready) { await overlay.initOverlay(); await ensureSharedView(); }
  setPanelOpener((forceOpen) => forceOpen ? ExplorerPanel.open() : ExplorerPanel.toggle());
  refreshLauncher();
  // A journey left mid-way (reload) resumes on the GM; players get any pending prompt.
  onJourneyChange(); ChoicePrompt.check(); EventCard.check(); onVoyageChange();
  setHarbourOpener((port) => Harbour.open(port));
  setPortTool(async (k) => {
    const name = await foundry.applications.api.DialogV2.prompt({
      window: { title: "New port" },
      content: `<p>Name of the port:</p><input type="text" name="name" placeholder="e.g. Isgard" autofocus>`,
      ok: { label: "Add port", callback: (_e, b) => b.form.elements.name.value.trim() }
    }).catch(() => null);
    if (name) await addPort(k, name);
  });
});

Hooks.on("canvasReady", async () => {
  resumeSeasons();
  applySeasons();
  setTimeout(ownNight, 400); adoptTowns().then(() => dressTowns()).catch(err => console.warn(`${MODULE_ID} | towns`, err));
  setCartoTool(null);
  initPlaces();
  Cartographer.refresh();
  Guide.welcome();
  Chronicle.resume(); setTimeout(catchUp, 900);
  if (!explore()) return;
  if (tool.name) setTool(null, { fromControls: true });
  await overlay.initOverlay();
  ExplorerPanel.refresh();
  ui.controls?.render({ reset: true });
  refreshLauncher();
  await ensureSharedView();
});

Hooks.on("tarlanSandbox.drawn", () => { drawTrail(); drawMarks(); drawShips(); refreshSky(); drawRealms(); });
Hooks.on("canvasTearDown", () => { teardownTrail(); stopLine(); teardownMarks(); teardownSky(); teardownRealms(); teardownShips(); teardownTide(); stopPainter(); Atelier.hide(); Guide.stop(true); Chronicle.suspend(); MapSetup.shut(); teardownMoment(); teardownSeasons(); teardownCarto(); teardownPlaces(); if (explore()) overlay.teardown(); });
Hooks.on("canvasPan", () => refreshZoom());
Hooks.on("kronosDayChanged", async () => { await noteTodaysWeather(); applySeasons(); drawPlaces(); Cartographer.refresh(); checkDoom(); });

/** GM: the day the corruption takes the whole land, say so once — and let other modules react. */
async function checkDoom() {
  if (!game.user.isGM) return;
  for (const scene of game.scenes) {
    const s = scene.getFlag(MODULE_ID, "atlas")?.spread;
    if (!s?.all || s.announced || today() < s.day1) continue;
    await scene.update({ [`flags.${MODULE_ID}.atlas.spread.announced`]: true });
    ChatMessage.create({ whisper: ChatMessage.getWhisperRecipients("GM"), speaker: { alias: "Cartographer" },
      content: `<p><b>${scene.name}</b>: the corruption has consumed the whole land.</p>` });
    Hooks.callAll("tarlanSandbox.landConsumed", scene);
  }
}
// corruption spreading by the day also works without Kronos
let lastDay = null;
Hooks.on("updateWorldTime", () => {
  const d = today();
  if (lastDay === null) { lastDay = d; return; }
  if (d === lastDay) return;
  lastDay = d;
  if (game.modules.get("foundry-kronos")?.active) return;   // Kronos announces the day itself
  if (atlasOf().spread || atlasOf().lords?.length || inheritFrom) { applySeasons(); drawPlaces(); Cartographer.refresh(); }
  checkDoom();
});
Hooks.on("kronosReady", () => applySeasons());
// Scenes: switch living seasons on or off from the Scenes sidebar (right-click a scene).
const seasonMenu = (_app, options) => {
  const idOf = (li) => { const el = li?.[0] ?? li; return el?.dataset?.entryId ?? el?.dataset?.documentId ?? el?.closest?.("[data-entry-id]")?.dataset?.entryId; };
  options.push({
    label: "World map setup", icon: '<i class="fa-solid fa-earth-europe"></i>', visible: () => game.user.isGM,
    onClick: async (_event, li) => { const scene = game.scenes.get(idOf(li)); if (!scene) return; if (scene.id !== canvas.scene?.id) await scene.view(); setTimeout(() => MapSetup.open(), 300); }
  });
  options.push({
    label: "Living seasons: on / off", icon: '<i class="fa-solid fa-leaf"></i>',
    visible: (li) => game.user.isGM && isMapScene(game.scenes.get(idOf(li))),
    onClick: async (_event, li) => {
      const el = li?.[0] ?? li;
      const id = el?.dataset?.entryId ?? el?.dataset?.documentId ?? el?.closest?.("[data-entry-id]")?.dataset?.entryId;
      const scene = game.scenes.get(id); if (!scene) return;
      const on = seasonsOn(scene);
      await scene.setFlag(MODULE_ID, "seasons", !on);
      ui.notifications.info(`Living seasons ${!on ? "on" : "off"} for ${scene.name}.`);
      if (scene.id === canvas.scene?.id) applySeasons();
    }
  });
};
Hooks.on("getSceneContextOptions", seasonMenu);
Hooks.on("getSceneDirectoryEntryContext", seasonMenu);
function seasonsOn(scene) {
  const f = scene.getFlag(MODULE_ID, "seasons");
  return f ?? !!transformFor(scene);
}

const OVER = ["trail", "rumours", "realms", "ships"];
Hooks.on("updateScene", async (scene, changes) => {
  const moment = momentIn(changes);
  if (moment) { onMoment(scene); if (moment.only) return; }
  if (foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.chronicle`)) { Chronicle.refresh(); if (chronicleOnly(changes)) return; }
  // the trail and the rumours lie over the map: it need not be painted again for them
  const own = Object.keys(changes.flags?.[MODULE_ID] ?? {}); if (own.some(k => OVER.includes(k))) { if (own.includes("trail")) drawTrail(); if (own.includes("ships")) drawShips(); if (own.includes("realms")) drawRealms(); drawMarks(); }
  if (own.length && own.every(k => OVER.includes(k)) && !Object.keys(changes).some(k => !["_id", "flags", "_stats"].includes(k))) return;
  if (scene.id !== canvas.scene?.id) {
    // a region and its world map are one land: whatever is built on one shows on the other
    const mine = changes.flags?.[MODULE_ID] ?? {}; if (canvas.scene && (regionOf(canvas.scene)?.of === scene.id && ("painted" in mine || "atlas" in mine) || regionOf(scene)?.of === canvas.scene.id && "painted" in mine)) { applySeasons(); onAtlasChanged(); Cartographer.refresh(); Gazetteer.refresh(); return; }
    // the world map changed: an area map open right now follows its corruption
    if (!foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.atlas`) || !canvas.scene) return;
    const links = scene.getFlag(MODULE_ID, "atlas")?.areas?.some(a => a.sceneId === canvas.scene.id);
    if (links || inheritFrom === scene.id) { applySeasons(); onAtlasChanged(); Cartographer.refresh(); }
    return;
  }
  if (foundry.utils.hasProperty(changes, `flags.${MODULE_ID}`) || "background" in changes) applySeasons();
  if (foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.atlas`)) { onAtlasChanged(); Cartographer.refresh(); Gazetteer.refresh(); }
  if (foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.painted`)) Atelier.refresh();
  if (!explore()) return;
  if (foundry.utils.hasProperty(changes, `flags.${MODULE_ID}`) || "width" in changes || "height" in changes || "padding" in changes) {
    await overlay.initOverlay();
    ExplorerPanel.refresh();
    ui.controls?.render({ reset: true });
    refreshLauncher();
  }
});

Hooks.on("renderTokenHUD", (...a) => { if (explore()) onRenderTokenHUD(...a); });
// The player list re-renders often (connections, characters): put the button back each time.
Hooks.on("renderPlayers", () => { if (explore()) refreshLauncher(); });
Hooks.on("renderPlayerList", () => { if (explore()) refreshLauncher(); });

Hooks.on("updateUser", (user, changes) => {
  if (!explore()) return;
  const f = changes.flags?.[MODULE_ID]; if (f && Object.keys(f).every(k => ["ritual", "hold", "gather", "here", "marks"].includes(k))) return;     // the ritual keeps its own watch
  if (foundry.utils.hasProperty(changes, `flags.${MODULE_ID}`)) { overlay.onData("routes"); if (user.isSelf) ExplorerPanel.refresh(); }
});
Hooks.on("userConnected", () => { if (explore()) overlay.onData("routes"); });

Hooks.on("updateToken", (doc) => {
  if (!explore()) return;
  if (doc.parent?.id !== canvas.scene?.id || !doc.getFlag(MODULE_ID, FLAGS.party)) return;
  overlay.onData("routes"); // the route is recomputed from where the party stands
  overlay.onData("sea");
  ExplorerPanel.refresh();
  Harbour.refresh();
});

Hooks.on("getSceneControlButtons", (controls) => {
  const list = Array.isArray(controls) ? controls : Object.values(controls);
  // the Chronicle belongs to everyone
  const hands = controls.tokens ?? controls.token ?? list.find(c => c?.name === "tokens" || c?.name === "token");
  if (hands?.tools && isMapScene()) hands.tools[`${MODULE_ID}-chronicle`] = {
    name: `${MODULE_ID}-chronicle`, title: "Chronicle — look back at the campaign (Shift+T)",
    icon: "fa-solid fa-timeline", order: Object.keys(hands.tools).length + 9, button: true, visible: true, onChange: () => Chronicle.toggle()
  };
  if (hands?.tools && isMapScene()) hands.tools[`${MODULE_ID}-mark`] = {
    name: `${MODULE_ID}-mark`, title: "Leave a mark on the map (Shift+N)", icon: "fa-solid fa-map-pin", order: Object.keys(hands.tools).length + 9, button: true, visible: true, onChange: () => newMark()
  };
  if (!game.user.isGM) return;
  if (hands?.tools) hands.tools[`${MODULE_ID}-session`] = {
    name: `${MODULE_ID}-session`, title: "Session bar: what you need while playing (Shift+B)",
    icon: "fa-solid fa-dice-d20", order: Object.keys(hands.tools).length + 9, button: true, visible: true, onChange: () => SessionBar.toggle()
  };
  for (const name of ["tokens", "notes"]) {
    const group = controls[name] ?? controls[name.replace(/s$/, "")] ?? list.find(c => c?.name === name || c?.name === name.replace(/s$/, ""));
    if (!group?.tools) continue;
    group.tools[`${MODULE_ID}-cartographer`] = {
      name: `${MODULE_ID}-cartographer`, title: "Cartographer — draw on the map (Shift+M)",
      icon: "fa-solid fa-feather-pointed", order: Object.keys(group.tools).length + 10, button: true,
      visible: true, onChange: () => Cartographer.toggle()
    };
  }
});

Hooks.on("getSceneControlButtons", (controls) => {
  if (!explore()) return;
  const list = Array.isArray(controls) ? controls : Object.values(controls);
  const tokens = controls.tokens ?? controls.token ?? list.find(c => c?.name === "tokens" || c?.name === "token");
  if (!tokens?.tools) { console.warn(`${MODULE_ID} | token controls not found`, controls); return; }
  const base = Object.keys(tokens.tools).length;
  const sandbox = isSandboxScene(canvas?.scene);
  tokens.tools[`${MODULE_ID}-panel`] = {
    name: `${MODULE_ID}-panel`,
    title: "Wayfarer (Tarlan Sandbox)",
    icon: "fa-solid fa-compass",
    order: base + 1,
    button: true,
    visible: game.user.isGM || sandbox,
    onChange: () => ExplorerPanel.toggle()
  };
  tokens.tools[`${MODULE_ID}-planner`] = {
    name: `${MODULE_ID}-planner`,
    title: "Plan a route",
    icon: "fa-solid fa-map-location-dot",
    order: base + 2,
    toggle: true,
    active: tool.name === "planner",
    visible: sandbox,
    onChange: (event, active) => setTool(active ? "planner" : null, { fromControls: true })
  };
  tokens.tools[`${MODULE_ID}-brush`] = {
    name: `${MODULE_ID}-brush`,
    title: "Paint terrain, roads and fog",
    icon: "fa-solid fa-paintbrush",
    order: base + 3,
    toggle: true,
    active: tool.name === "brush",
    visible: game.user.isGM && sandbox,
    onChange: (event, active) => setTool(active ? "brush" : null, { fromControls: true })
  };
});

/** A Wayfarer button at the top of the Scenes sidebar, next to Create Scene / Create Folder. */
Hooks.on("renderSceneDirectory", (app, html) => {
  if (!explore()) return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  const actions = root?.querySelector(".header-actions");
  if (!actions || actions.querySelector(".tarlan-sandbox-open")) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "tarlan-sandbox-open";
  btn.innerHTML = `<i class="fa-solid fa-compass"></i> Wayfarer`;
  btn.addEventListener("click", (ev) => { ev.preventDefault(); ExplorerPanel.toggle(); });
  actions.append(btn);
});

// ------------------------------------------------------------------ keyboard steps
/**
 * WASD / arrows move the selected party token ONE hex (Foundry's own keys move one grid square,
 * which on the world map is about three hexes). Hexes have six sides: W/S zig-zag north/south,
 * A/D go west/east, Q/E/Z/C take the diagonals. Falls through to Foundry when the party token
 * isn't selected on a Sandbox map.
 */
const DIR = { E: 0, NE: 1, NW: 2, W: 3, SW: 4, SE: 5 };
let zig = false, lastStep = 0;

function keyStep(pick) {
  if (!isSandboxScene(canvas?.scene) || !store.travel().stepMode) return false;
  const doc = getPartyToken();
  if (!doc?.object?.controlled || !doc.isOwner) return false;
  const now = Date.now();
  if (now - lastStep < 220) return true; // swallow key repeat while the token animates
  lastStep = now;
  const from = partyHexOf(doc);
  const d = typeof pick === "function" ? pick() : pick;
  stepTo(doc, neighbors(from.col, from.row)[d]);
  return true;
}

function registerStepKeys() {
  const P = CONST.KEYBINDING_PRECEDENCE.PRIORITY;
  const bind = (name, label, keys, pick) => game.keybindings.register(MODULE_ID, name, {
    name: `Step party: ${label}`, hint: "Moves the selected party token one hex on Sandbox maps.",
    editable: keys.map(key => ({ key })), precedence: P, repeat: true,
    onDown: () => keyStep(pick)
  });
  bind("stepNorth", "north", ["KeyW", "ArrowUp"], () => (zig = !zig) ? DIR.NE : DIR.NW);
  bind("stepSouth", "south", ["KeyS", "ArrowDown"], () => (zig = !zig) ? DIR.SE : DIR.SW);
  bind("stepWest", "west", ["KeyA", "ArrowLeft"], DIR.W);
  bind("stepEast", "east", ["KeyD", "ArrowRight"], DIR.E);
  bind("stepNorthWest", "north-west", ["KeyQ"], DIR.NW);
  bind("stepNorthEast", "north-east", ["KeyE"], DIR.NE);
  bind("stepSouthWest", "south-west", ["KeyZ"], DIR.SW);
  bind("stepSouthEast", "south-east", ["KeyC"], DIR.SE);
}

// Stage 2: keep the panel's date, weather and activities current.
// Weather changes re-plan the remaining days (rain and snow slow the march).
let lastWeather = null;
Hooks.on("updateWorldTime", () => {
  if (!explore()) return;
  ExplorerPanel.refresh();
  const wx = currentWeather();
  const sig = `${wx.condition}:${wx.factor}`;
  if (sig === lastWeather) return;
  const first = lastWeather === null;
  lastWeather = sig;
  if (first) return;
  overlay.onData("weather");
  const j = store.journey();
  if (game.user.isGM && ["travelling", "camp", "paused"].includes(j.status)) {
    const est = estimate();
    const msg = wx.factor < 1
      ? `${wx.label} slows the party (−${Math.round((1 - wx.factor) * 100)}%).${est ? ` About ${formatDays(est.days)} to go.` : ""}`
      : `The weather clears.${est ? ` About ${formatDays(est.days)} to go.` : ""}`;
    ui.notifications.info(msg);
  }
});
Hooks.on("kronosDayChanged", () => { if (explore()) ExplorerPanel.refresh(); });
Hooks.on("kronosReady", () => { if (explore()) ExplorerPanel.refresh(); });
Hooks.on("updateActor", (actor, changes) => {
  if (!explore()) return;
  if (!foundry.utils.hasProperty(changes, `flags.${MODULE_ID}`)) return;
  ExplorerPanel.refresh();
  if (foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.initRoll`) || foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.checkRoll`)) {
    EventCard.refresh(); if (!game.user.isGM) PlayerAlert.refresh();
  }
});
// A combat started during an encounter takes the initiatives rolled on the road.
Hooks.on("createCombatant", (c) => {
  if (!explore()) return;
  if (!game.user.isGM || game.users.activeGM?.id !== game.user.id) return;
  if (store.activeEvent()) setTimeout(() => applyToCombat(false), 250);
});

import "./regions.js";
import "./closeup.js";
import "./say.js";
