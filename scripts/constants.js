export const MODULE_ID = "tarlan-sandbox";
export const MODULE_TITLE = "Tarlan Sandbox";

/** Hex size: PF2e hexploration standard, 12 miles flat-to-flat. */
export const HEX_MILES = 12;
export const KM_PER_MILE = 1.609344;
export const HEX_KM = HEX_MILES * KM_PER_MILE; // 19.312 km

/** Hours of travel per day (PF2e: 8 hours of marching). */
export const TRAVEL_HOURS_PER_DAY = 8;

/** Terrain catalogue. `mult` divides travel speed (PF2e difficult = 2, greater difficult = 3). */
export const TERRAIN = {
  plains:   { label: "Plains",   color: 0xc4d66e, mult: 1 },
  forest:   { label: "Forest",   color: 0x286e37, mult: 2 },
  hills:    { label: "Hills",    color: 0xbe965a, mult: 2 },
  mountain: { label: "Mountain", color: 0x784628, mult: 3 },
  desert:   { label: "Desert",   color: 0xf0c86e, mult: 2 },
  swamp:    { label: "Swamp",    color: 0x5a7a5a, mult: 2 },
  snow:     { label: "Snow",     color: 0xf0f8ff, mult: 2 },
  crater:   { label: "Crater",   color: 0x5a281e, mult: 3 },
  volcano:  { label: "Volcano",  color: 0xdc3c14, mult: 3 },
  water:    { label: "Water",    color: 0x3c6e8c, mult: Infinity }
};

export const FOG = { UNKNOWN: 0, KNOWN: 1, EXPLORED: 2 };

export const MOVE_MODES = {
  locked: "Locked",
  budget: "Limited (GM sets how far)",
  free: "Free"
};

export const SETTINGS = {
  terrainAuto: "terrainAuto",
  terrainOverrides: "terrainOverrides",
  roads: "roads",
  fog: "fog",
  travel: "travel",
  lastDay: "lastDay",
  journey: "journey",
  initialized: "initialized",
  seaVisible: "seaVisible",
  defaultsVersion: "defaultsVersion",
  units: "units",
  animateRoute: "animateRoute",
  gmPreview: "gmPreview",
  showGrid: "showGrid",
  ports: "ports",
  voyage: "voyage",
  encounterConfig: "encounterConfig"
};

export const FLAGS = {
  calibration: "calibration",
  enabled: "enabled",
  party: "party",
  route: "route",
  voyagePlan: "voyagePlan"
};

/** Embermark palette */
export const PALETTE = {
  charcoal: 0x2b2622,
  clay: 0x9c5a3c,
  parchment: 0xe8d9b5,
  moss: 0x5f7a4a,
  ember: 0xb3402a,
  ink: 0x46281a
};

/** The sounds made in code are resting until recorded ones take their place; only a lord's fall is still heard. */
export const SOUND = false;
