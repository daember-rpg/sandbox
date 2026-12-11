/**
 * Persistent data. Everything is keyed by WORLD hex keys ("col,row"), never by pixels,
 * so swapping or recalibrating a map image never loses terrain, roads or fog.
 */
import { MODULE_ID, SETTINGS, TERRAIN, FOG } from "./constants.js";

export const DEFAULT_TRAVEL = {
  speed: 25,          // party Speed in feet (slowest member)
  mounted: false,     // riding horses: Speed 40
  mode: "locked",     // locked | budget | free
  budgetDays: 1,
  originKey: null,    // hex the budget is measured from
  revealRadius: 1,    // hexes revealed around the party
  stepMode: true,     // the party moves one hex per move
  progress: 0,        // days of travel carried over towards the next hex
  advanceClock: true, // accepting a travel day moves the clock 24 h
  partyActorUuid: null
};

export const DEFAULT_JOURNEY = {
  status: "idle",     // idle | preparing | travelling | paused | camp | event
  phase: null,        // id of the current prompt round (set out / each camp)
  marchHours: 0,      // hours marched since the last camp
  hexProgress: 0,     // hours spent toward the next hex
  navDone: false,     // today's navigation check already rolled
  pauseAtCamp: false, // stop at every camp (otherwise nights resolve on their own)
  day: 1,             // which day of the journey it is (1-based) — picks each character's plan for that day
  plannedDays: 0,     // days the route was expected to take when the party set out
  event: null,
  log: []
};

const onChangeHooks = new Set();
export function onDataChange(fn) { onChangeHooks.add(fn); }
function fire(what) { for (const fn of onChangeHooks) { try { fn(what); } catch (e) { console.error(e); } } }

const HOT = new Set();
export function registerSettings() {
  for (const k of [SETTINGS.terrainAuto, SETTINGS.terrainOverrides, SETTINGS.roads, SETTINGS.fog]) HOT.add(k);
  const world = (name, def) => game.settings.register(MODULE_ID, name, {
    scope: "world", config: false, type: Object, default: def, onChange: () => { memo.delete(name); fire(name); }
  });
  world(SETTINGS.terrainAuto, {});
  world(SETTINGS.terrainOverrides, {});
  world(SETTINGS.roads, {});
  world(SETTINGS.fog, {});
  world(SETTINGS.travel, { ...DEFAULT_TRAVEL });
  world(SETTINGS.lastDay, {});
  world(SETTINGS.journey, { ...DEFAULT_JOURNEY });
  world(SETTINGS.ports, {});   // { landHexKey: { name, dock: waterHexKey } }
  world(SETTINGS.voyage, { status: "idle" });
  world(SETTINGS.encounterConfig, { disabled: {}, weights: {} });
  game.settings.register(MODULE_ID, SETTINGS.seaVisible, {
    scope: "world", config: false, type: Boolean, default: true, onChange: () => fire(SETTINGS.seaVisible)
  });
  game.settings.register(MODULE_ID, SETTINGS.initialized, { scope: "world", config: false, type: Boolean, default: false });
  game.settings.register(MODULE_ID, SETTINGS.defaultsVersion, { scope: "world", config: false, type: Number, default: 1 });

  game.settings.register(MODULE_ID, SETTINGS.animateRoute, {
    name: "Animate the route line", hint: "Flowing dashes along the planned route. Turn off to save GPU on slower machines.",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: () => fire(SETTINGS.animateRoute)
  });
  game.settings.register(MODULE_ID, SETTINGS.units, {
    name: "Distance units", hint: "How travel distances are shown to you.",
    scope: "client", config: true, type: String, choices: { km: "Kilometres", mi: "Miles" }, default: "km",
    onChange: () => fire(SETTINGS.units)
  });
  game.settings.register(MODULE_ID, SETTINGS.gmPreview, {
    name: "GM: preview fog as a player", scope: "client", config: false, type: Boolean, default: false,
    onChange: () => fire(SETTINGS.gmPreview)
  });
  game.settings.register(MODULE_ID, SETTINGS.showGrid, {
    name: "Show hex grid", hint: "Draw a faint hex grid over Sandbox maps.",
    scope: "client", config: true, type: Boolean, default: false,
    onChange: () => fire(SETTINGS.showGrid)
  });
}

// The big hex maps are read thousands of times per route search: keep them in memory and drop the
// copy whenever the setting changes (see registerSettings).
const memo = new Map();
const get = (k) => {
  if (memo.has(k)) return memo.get(k);
  const v = game.settings.get(MODULE_ID, k);
  if (HOT.has(k)) memo.set(k, v);
  return v;
};
const set = (k, v) => game.settings.set(MODULE_ID, k, v);

// ---------- terrain ----------
export function terrainAt(k) {
  const o = get(SETTINGS.terrainOverrides)[k];
  if (o) return o;
  return get(SETTINGS.terrainAuto)[k] ?? "water";
}
export function isOverridden(k) { return !!get(SETTINGS.terrainOverrides)[k]; }
export function hasRoad(k) { return !!get(SETTINGS.roads)[k]; }

/** Batch-edit helpers (GM only). `changes` = { key: value|null } */
async function patch(settingKey, changes) {
  const cur = foundry.utils.deepClone(get(settingKey));
  for (const [k, v] of Object.entries(changes)) {
    if (v === null || v === undefined || v === false || v === 0) delete cur[k];
    else cur[k] = v;
  }
  await set(settingKey, cur);
}
export const patchOverrides = (c) => patch(SETTINGS.terrainOverrides, c);
export const patchRoads = (c) => patch(SETTINGS.roads, c);
export const patchFog = (c) => patch(SETTINGS.fog, c);
export async function replaceAuto(obj) { await set(SETTINGS.terrainAuto, obj); }
export async function mergeAuto(changes) {
  const cur = foundry.utils.deepClone(get(SETTINGS.terrainAuto));
  for (const [k, v] of Object.entries(changes)) {
    if (!v || v === "water") delete cur[k]; else cur[k] = v;
  }
  await set(SETTINGS.terrainAuto, cur);
}

// ---------- fog ----------
export function fogAt(k) { return get(SETTINGS.fog)[k] ?? FOG.UNKNOWN; }
export function fogMap() { return get(SETTINGS.fog); }
export async function setFogAll(obj) { await set(SETTINGS.fog, obj); }

/** Raise fog state (never lowers it): used for automatic reveal. */
export async function raiseFog(entries) {
  const cur = foundry.utils.deepClone(get(SETTINGS.fog));
  let changed = false;
  for (const [k, v] of Object.entries(entries)) {
    if ((cur[k] ?? 0) < v) { cur[k] = v; changed = true; }
  }
  if (changed) await set(SETTINGS.fog, cur);
}

// ---------- travel ----------
export function travel() { return { ...DEFAULT_TRAVEL, ...get(SETTINGS.travel) }; }
export async function updateTravel(changes) { await set(SETTINGS.travel, { ...travel(), ...changes }); }
// ---------- sea ----------
export const ports = () => get(SETTINGS.ports) ?? {};
export async function setPorts(obj) { await set(SETTINGS.ports, obj); }
export const voyage = () => ({ status: "idle", ...get(SETTINGS.voyage) });
export async function updateVoyage(changes, replace = false) { await set(SETTINGS.voyage, replace ? changes : { ...voyage(), ...changes }); }
/** Bounding box (cols/rows) of the mapped world, for searches over the open sea. */
export function worldHexBounds() {
  let c0 = Infinity, c1 = -Infinity, r0 = Infinity, r1 = -Infinity;
  for (const k of Object.keys(get(SETTINGS.terrainAuto))) {
    const [c, r] = k.split(",").map(Number);
    if (c < c0) c0 = c; if (c > c1) c1 = c; if (r < r0) r0 = r; if (r > r1) r1 = r;
  }
  if (!Number.isFinite(c0)) return null;
  return { c0: c0 - 4, c1: c1 + 4, r0: r0 - 4, r1: r1 + 4 };
}

/** The encounter the party is in right now, on land (journey) or at sea (voyage). */
export function activeEvent() {
  const j = journey();
  if (j.status === "event" && j.event) return { src: "land", e: j.event };
  const v = voyage();
  if (v.status === "event" && v.event) return { src: "sea", e: v.event };
  return null;
}
export async function updateActiveEvent(e) {
  const a = activeEvent(); if (!a) return;
  if (a.src === "land") await updateJourney({ event: e });
  else await updateVoyage({ event: e });
}

export function journey() { return { ...DEFAULT_JOURNEY, ...get(SETTINGS.journey) }; }
export async function updateJourney(changes) { await set(SETTINGS.journey, { ...journey(), ...changes }); }
export const lastDay = () => get(SETTINGS.lastDay);
export const setLastDay = (v) => set(SETTINGS.lastDay, v);

// ---------- client ----------
export const units = () => get(SETTINGS.units);
export const animateRoute = () => get(SETTINGS.animateRoute);
export const gmPreview = () => get(SETTINGS.gmPreview);
export const showGrid = () => get(SETTINGS.showGrid);
export const seaVisible = () => get(SETTINGS.seaVisible);
export const setSeaVisible = (v) => set(SETTINGS.seaVisible, v);
export const setGmPreview = (v) => set(SETTINGS.gmPreview, v);

/** First run: load the Tarlan defaults generated from the world map. */
export async function ensureDefaults() {
  if (!game.user.isGM) return;
  if (get(SETTINGS.initialized)) return upgradeDefaults();
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/world-defaults.json`);
    const data = await res.json();
    await set(SETTINGS.terrainAuto, data.terrainAuto ?? {});
    await set(SETTINGS.terrainOverrides, data.terrainOverrides ?? {});
    await set(SETTINGS.roads, data.roads ?? {});
    await set(SETTINGS.initialized, true);
    await set(SETTINGS.defaultsVersion, data.version ?? 1);
    ui.notifications.info(`${game.modules.get(MODULE_ID).title}: loaded Tarlan default terrain and roads.`);
  } catch (err) {
    console.error(`${MODULE_ID} | failed to load defaults`, err);
  }
}

export function terrainMult(k) {
  if (hasRoad(k) && terrainAt(k) !== "water") return 1;
  return TERRAIN[terrainAt(k)]?.mult ?? 1;
}

/** Newer default data: add hexes that were missing, never overwrite anything already stored. */
async function upgradeDefaults() {
  try {
    const data = await (await fetch(`modules/${MODULE_ID}/data/world-defaults.json`)).json();
    if ((data.version ?? 1) <= get(SETTINGS.defaultsVersion)) return;
    const auto = foundry.utils.deepClone(get(SETTINGS.terrainAuto));
    let added = 0;
    for (const [k, v] of Object.entries(data.terrainAuto ?? {})) if (!auto[k]) { auto[k] = v; added++; }
    if (added) await set(SETTINGS.terrainAuto, auto);
    await set(SETTINGS.defaultsVersion, data.version);
  } catch (err) { console.error(`${MODULE_ID} | defaults upgrade failed`, err); }
}
