/**
 * Stage 2 — the continuous journey.
 * The party token walks its route one hex at a time; each hex moves the clock by the real hours it
 * takes, so day and night (Kronos) change as they go. The journey stops by itself only when someone
 * has a decision to make: nightfall (camp), an encounter (exactly where it happens), or arrival.
 * Only the active GM's client runs the journey; everyone else just sees it happen.
 */
import { MODULE_ID, TERRAIN, HEX_KM } from "./constants.js";
import * as store from "./store.js";
import { parseKey } from "./hexmath.js";
import { kmPerDay, partySpeed, stepCost, formatDistance } from "./pathfinding.js";
import { partyLocation, getPartyToken, stepTo } from "./party.js";
import { getRoute, routePath, reachedHex } from "./route.js";
import { draw, makeStory, context, dcFor } from "./encounters.js";
import { blightAtCanvas, BLIGHT_DEEP } from "./atlas.js";
import { transformFor } from "./calibration.js";
import { hexCenter } from "./hexmath.js";

// ------------------------------------------------------------------ catalogues
export const ACTIVITIES = {
  none: { label: "—", hint: "Just travelling." },
  scout: { label: "Scout", hint: "+1 initiative for the whole party if an encounter happens." },
  search: { label: "Search", hint: "Secret Perception check in every hex to notice hidden things." },
  avoidNotice: { label: "Avoid Notice", hint: "Rolls Stealth for initiative if an encounter happens." },
  defend: { label: "Defend", hint: "Starts an encounter with a shield raised." },
  detectMagic: { label: "Detect Magic", hint: "Notices magic auras along the way." },
  investigate: { label: "Investigate", hint: "Recall Knowledge about what you pass." },
  track: { label: "Track", hint: "Follows tracks (Survival)." },
  coverTracks: { label: "Cover Tracks", hint: "Survival: hides the party's trail (half speed)." },
  follow: { label: "Follow the Expert", hint: "Helps an ally with their check." },
  repeatSpell: { label: "Repeat a Spell", hint: "Keeps a cantrip going." }
};

/** What a character does at camp — PF2e (Player Core) exploration activities plus the GM Core watch rules. */
export const CAMP_ACTIVITIES = {
  rest: { label: "Rest", hint: "Sleeps through the night (8 hours) and makes daily preparations in the morning." },
  watch: { label: "Keep watch", hint: "Takes a watch shift; notices night encounters with Perception (GM Core: Watches and Resting)." },
  treatWounds: { label: "Treat Wounds", hint: "Medicine, 10 minutes per patient (exploration)." },
  refocus: { label: "Refocus", hint: "Recovers a Focus Point (exploration, 10 minutes)." },
  repair: { label: "Repair", hint: "Crafting with a repair kit: fixes a damaged item (exploration)." },
  identifyMagic: { label: "Identify Magic", hint: "Learns about a magic item, location or effect (exploration)." },
  learnSpell: { label: "Learn a Spell", hint: "Adds a spell from your tradition (exploration)." },
  decipherWriting: { label: "Decipher Writing", hint: "Works through a difficult text (exploration)." },
  subsist: { label: "Subsist", hint: "Survival: finds food and shelter in the wild." }
};

/** Kronos weather -> travel effect. `factor` scales speed, `dc` is added to navigation. */
export const WEATHER = {
  clear: { label: "Clear", factor: 1, dc: 0 },
  cloudy: { label: "Cloudy", factor: 1, dc: 0 },
  overcast: { label: "Overcast", factor: 1, dc: 0 },
  windy: { label: "Windy", factor: 1, dc: 0 },
  fog: { label: "Fog", factor: 0.75, dc: 4 },
  rain: { label: "Rain", factor: 0.75, dc: 2 },
  storm: { label: "Storm", factor: 0.5, dc: 4 },
  snow: { label: "Snow", factor: 0.5, dc: 2 }
};

const NAV_DC = { plains: 13, forest: 18, hills: 17, mountain: 22, desert: 20, swamp: 20, snow: 20, crater: 24, volcano: 24 };
/** Chance (%) of an encounter over a full 8-hour march, by terrain. Nights use half. */
const ENCOUNTER_CHANCE = { road: 10, plains: 15, forest: 22, hills: 20, mountain: 25, desert: 20, swamp: 25, snow: 20, crater: 35, volcano: 30 };
const MARCH_HOURS = 8;
const STEP_PAUSE_MS = 900; // one hex roughly every second

// ------------------------------------------------------------------ helpers
export const kronos = () => game.modules.get("foundry-kronos")?.active ? game.modules.get("foundry-kronos")?.api ?? null : null;
export function kronosStatus() {
  const m = game.modules.get("foundry-kronos");
  if (!m?.active) return "missing";
  return m.api ? "ok" : "old";
}

export function currentWeather() {
  const w = kronos()?.getWeather?.();
  return w ? { ...w, ...(WEATHER[w.condition] ?? WEATHER.clear) } : { condition: "clear", ...WEATHER.clear, tempMin: null, tempMax: null };
}

export function dateLabel() {
  const d = kronos()?.getDate?.();
  if (!d) return null;
  return `${d.day} ${d.monthName} ${d.year} · ${String(d.hour).padStart(2, "0")}:${String(d.minute).padStart(2, "0")}`;
}

export function partyMembers() {
  const tokActor = getPartyToken()?.actor;
  const party = tokActor?.type === "party" ? tokActor : game.actors.party;
  const members = party?.members?.filter(a => a) ?? [];
  if (members.length) return members;
  return game.actors.filter(a => a.type === "character" && a.hasPlayerOwner);
}

/** Most days a plan can list; later days repeat the last one. */
export const MAX_PLAN_DAYS = 30;
export const currentDay = () => Math.max(1, store.journey().day ?? 1);

/**
 * Each character's day-by-day plan: flags.tarlan-sandbox.plan = [{ road, camp }, …] (index 0 = day 1).
 * Days past the end of the list repeat its last entry; with no plan at all, the older single choice is used.
 */
function planEntry(a, day) {
  const plan = a.getFlag(MODULE_ID, "plan");
  if (!Array.isArray(plan) || !plan.length) return null;
  return plan[Math.max(1, Math.min(day, plan.length)) - 1] ?? null;
}
export const activityOf = (a, day = currentDay()) => {
  const v = planEntry(a, day)?.road ?? a.getFlag(MODULE_ID, "activity");
  return ACTIVITIES[v] ? v : "none";
};
export const campActivityOf = (a, day = currentDay()) => {
  const v = planEntry(a, day)?.camp ?? a.getFlag(MODULE_ID, "campActivity");
  return CAMP_ACTIVITIES[v] ? v : "rest";
};
/** The plan filled out to n days (pre-filling from what is already chosen). */
export function planOf(a, n) {
  return Array.from({ length: n }, (_, i) => ({ road: activityOf(a, i + 1), camp: campActivityOf(a, i + 1) }));
}
/** Change one day of a character's plan (key is "road" or "camp"). */
export async function setPlanDay(a, day, key, value, extra = {}) {
  const n = Math.max(day, (a.getFlag(MODULE_ID, "plan") ?? []).length, 1);
  const plan = planOf(a, n);
  plan[day - 1][key] = value;
  await a.update({ [`flags.${MODULE_ID}.plan`]: plan, ...extra });
}
/** How many days the plan pop-up should list right now. */
export function daysToPlan() {
  const j = store.journey();
  const left = Math.ceil(estimate()?.days ?? 0);
  const started = ["idle", "preparing"].includes(j.status) ? 0 : currentDay() - 1;
  return Math.max(1, Math.min(MAX_PLAN_DAYS, Math.max(started + left, j.status === "idle" ? 0 : j.plannedDays ?? 0)));
}
export const readyFor = (a) => a.getFlag(MODULE_ID, "ready") ?? null;

function statMod(actor, slug) {
  const stat = slug === "perception" ? actor.perception ?? actor.system?.perception : actor.skills?.[slug];
  return Number(stat?.mod ?? stat?.totalModifier ?? stat?.check?.mod ?? stat?.value ?? 0) || 0;
}
async function d20() { return (await new Roll("1d20").evaluate()).total; }

/** Skills a character may use for initiative (PF2e: Perception unless an activity says otherwise). */
export const INIT_SKILLS = {
  perception: "Perception", stealth: "Stealth", deception: "Deception", diplomacy: "Diplomacy",
  intimidation: "Intimidation", performance: "Performance", survival: "Survival", athletics: "Athletics"
};
/** Who rolls what for initiative when the journey stops. Nobody rolls yet: the GM releases each roll. */
export function initiativeList(members, when) {
  return members.map(a => {
    const act = activityOf(a), campAct = campActivityOf(a);
    let skill = "perception", reason = ACTIVITIES[act]?.label ?? "";
    if (when === "day" && act === "avoidNotice") skill = "stealth";
    if (when === "night") reason = campAct === "watch" ? "On watch" : "Asleep";
    if (when === "sea") reason = "Aboard";
    if (when === "day" && (act === "none" || !act)) reason = "Travelling";
    return { id: a.id, name: a.name, skill, reason };
  });
}
function degree(die, total, dc) {
  let d = total >= dc + 10 ? 3 : total >= dc ? 2 : total <= dc - 10 ? 0 : 1;
  if (die === 20) d = Math.min(3, d + 1);
  if (die === 1) d = Math.max(0, d - 1);
  return d;
}
export const DEGREE = ["Critical failure", "Failure", "Success", "Critical success"];
export const terrainKey = (k) => store.hasRoad(k) ? "road" : store.terrainAt(k);
export const terrainLabel = (k) => terrainKey(k) === "road" ? "Road" : (TERRAIN[terrainKey(k)]?.label ?? terrainKey(k));

/** Marching hours to cross into hex k in the current weather. */
export function hoursFor(k) {
  const kd = kmPerDay(partySpeed(store.travel()));
  return stepCost(k, kd, store.terrainMult) * MARCH_HOURS / currentWeather().factor / blightFactor(k);
}
/** Corrupted land is slow going: dead ground, choking air, every step a struggle. */
export const BLIGHT_SPEED = 0.7;
export function blightFactor(k) {
  const T = transformFor(canvas.scene);
  if (!T || !k) return 1;
  const { col, row } = parseKey(k), w = hexCenter(col, row), c = T.toCanvas(w.x, w.y);
  return blightAtCanvas(c) > BLIGHT_DEEP ? BLIGHT_SPEED : 1;
}

/** Estimate for the route card: total marching hours and march days. */
export function estimate() {
  const rp = routePath();
  if (!rp || rp.path.length < 2) return null;
  let hours = 0;
  for (const k of rp.path.slice(1)) hours += hoursFor(k);
  return { hexes: rp.path.length - 1, km: (rp.path.length - 1) * HEX_KM, hours, days: hours / MARCH_HOURS, blocked: rp.blocked };
}

function log(state, text, secret = false) {
  const entry = { text, secret, date: dateLabel(), at: Date.now() };
  state.log = [...(state.log ?? []), entry].slice(-40);
}

async function tellPlayers(text) {
  await store.setLastDay({ text, date: dateLabel(), at: Date.now() });
}

const newPhase = () => foundry.utils.randomID();

// ------------------------------------------------------------------ GM controls
const isRunner = () => game.users.activeGM?.isSelf;

export async function setOut() {
  if (!getRoute()) return ui.notifications.warn("Plan a route first.");
  await store.updateJourney({ status: "preparing", phase: newPhase(), event: null, day: 1, plannedDays: Math.ceil(estimate()?.days ?? 1) });
}
export async function go() {
  const j = store.journey();
  await store.updateJourney({ status: "travelling", navDone: j.status === "preparing" ? false : j.navDone });
}
export async function pause() { await store.updateJourney({ status: "paused" }); }
export async function resume() { await store.updateJourney({ status: "travelling", event: null }); }
export async function endJourney() {
  await store.updateJourney({ status: "idle", phase: null, marchHours: 0, hexProgress: 0, navDone: false, event: null, day: 1 });
}
export async function setPauseAtCamp(v) { await store.updateJourney({ pauseAtCamp: !!v }); }

/** Camp is over: skip to the next sunrise (rolling the night), then march on. */
let dawnBusy = false;
/** Seconds from now until the next sunrise — always more than 0 and never more than one day. */
function secondsToDawn() {
  const DAY = 86400;
  const k = kronos();
  const sunrise = Number(k?.getSun?.()?.sunrise ?? 360);           // minutes past midnight
  const d = k?.getDate?.() ?? game.time.components ?? {};
  const now = Number(d.hour ?? 0) * 60 + Number(d.minute ?? 0);
  let min = Math.round(sunrise) - now;
  if (!Number.isFinite(min)) return 10 * 3600;
  while (min <= 0) min += 1440;
  while (min > 1440) min -= 1440;
  return Math.min(DAY, Math.max(60, min * 60));
}

export async function continueAtDawn({ skipRoll = false } = {}) {
  if (dawnBusy) return;                 // never let two nights pass for one camp
  dawnBusy = true;
  try { await passTheNight(skipRoll); } finally { dawnBusy = false; }
}

async function passTheNight(skipRoll) {
  const j = store.journey();
  if (!["camp", "event"].includes(j.status)) return;
  const seconds = secondsToDawn();
  // Night encounter, noticed by whoever keeps watch.
  const loc = partyLocation();
  const chance = (ENCOUNTER_CHANCE[loc ? terrainKey(loc.key) : "plains"] ?? 15) / 2;
  const roll = Math.ceil(Math.random() * 100);
  if (!skipRoll && roll <= chance) {
    const u = 0.15 + Math.random() * 0.7;
    await game.time.advance(Math.round(seconds * u));
    const watchers = [];
    for (const a of partyMembers().filter(m => campActivityOf(m) === "watch")) {
      const die = await d20();
      watchers.push({ name: a.name, skill: "Perception", die, total: die + statMod(a, "perception") });
    }
    const event = { type: "encounter", at: Date.now(), when: "night", hex: loc?.key, terrain: loc ? terrainLabel(loc.key) : "", chance, roll, watchers, noWatch: !watchers.length, initiative: initiativeList(partyMembers(), "night"), requests: {}, gmRolls: {}, story: makeStory(draw(context("land", { when: "night" }))) };
    log(j, `Night encounter in ${event.terrain}.`);
    await store.updateJourney({ status: "event", event, log: j.log, marchHours: 0, hexProgress: j.hexProgress, navDone: false });
    await tellPlayers("Something moves in the dark around the camp…");
    return;
  }
  await game.time.advance(seconds);
  log(j, `${skipRoll ? "The night passes" : "A quiet night"} (${(seconds / 3600).toFixed(1)} h until dawn).`, true);
  await store.updateJourney({ status: "travelling", marchHours: 0, navDone: false, log: j.log, event: null, day: (j.day ?? 1) + 1 });
}

// ------------------------------------------------------------------ the runner
let running = false;

/** Called on every journey change; only the active GM's client walks the party. */
export function onJourneyChange() {
  if (!isRunner()) return;
  const j = store.journey();
  if (j.status === "camp" && !j.pauseAtCamp && scheduledDawn !== j.phase) {
    const phase = scheduledDawn = j.phase;   // one timer per camp, however many updates arrive meanwhile
    setTimeout(() => { const now = store.journey(); if (now.status === "camp" && now.phase === phase) continueAtDawn(); }, 1500);
  }
  if (j.status === "travelling" && !running) run();
}

let scheduledDawn = null;
/** Save progress without touching the status (the GM may have paused meanwhile). */
const saveProgress = (j) => store.updateJourney({ marchHours: j.marchHours, hexProgress: j.hexProgress, navDone: j.navDone, log: j.log });

async function run() {
  running = true;
  try {
    while (store.journey().status === "travelling") {
      const step = await advanceOnce();
      if (!step) break;
    }
  } catch (err) {
    console.error(`${MODULE_ID} | journey stopped`, err);
    ui.notifications.error(`The journey stopped: ${err.message}`);
    await store.updateJourney({ status: "paused" });
  } finally {
    running = false;
    if (store.journey().status === "travelling") setTimeout(onJourneyChange, 0);
  }
}

/** One slice of travel. Returns false when the journey stopped. */
async function advanceOnce() {
  const j = store.journey();
  const rp = routePath();
  const doc = getPartyToken();
  if (!doc || !partyLocation()) { await store.updateJourney({ status: "paused" }); return false; }
  if (!rp || rp.path.length < 2) { await arrive(j); return false; } // last stop reached (route cleared)
  const next = rp.path[1];
  const weather = currentWeather();
  const members = partyMembers();

  // Start of a march day: navigation (roads need none).
  if (j.marchHours === 0 && !j.navDone) {
    j.navDone = true;
    if (!store.hasRoad(next) && members.length) {
      const dc = (NAV_DC[store.terrainAt(next)] ?? 15) + weather.dc;
      const best = members.map(a => ({ a, mod: statMod(a, "survival") })).sort((x, y) => y.mod - x.mod)[0];
      const die = await d20(); const total = die + best.mod; const deg = degree(die, total, dc);
      log(j, `Navigation — ${best.a.name}: ${total} vs DC ${dc} (${DEGREE[deg]}).`, true);
      if (deg <= 1) {
        const lost = deg === 0 ? MARCH_HOURS : MARCH_HOURS / 2;
        await game.time.advance(Math.round(lost * 3600));
        j.marchHours += lost;
        log(j, deg === 0 ? "The party got lost and wasted the day." : "The party lost its way for a while.");
        await tellPlayers(deg === 0 ? "The party loses its way and wanders for the whole day." : "The way is hard to find; hours are lost.");
        if (j.marchHours >= MARCH_HOURS - 1e-6) return camp(j);
      }
    }
  }

  const need = hoursFor(next);
  const avail = MARCH_HOURS - j.marchHours;
  const dt = Math.min(Math.max(0, need - j.hexProgress), avail);

  // Encounter somewhere inside this slice?
  const chanceDay = (ENCOUNTER_CHANCE[terrainKey(next)] ?? 15) * (blightFactor(next) < 1 ? 1.5 : 1);   // the corruption draws trouble
  const p = 1 - Math.pow(1 - chanceDay / 100, dt / MARCH_HOURS);
  if (Math.random() < p) {
    const u = Math.random();
    const part = dt * u;
    await game.time.advance(Math.round(part * 3600));
    j.marchHours += part; j.hexProgress += part;
    const loc = partyLocation();
    const scouts = members.filter(a => activityOf(a) === "scout").map(a => a.name);
    const event = { type: "encounter", at: Date.now(), when: "day", hex: loc.key, terrain: terrainLabel(next), chance: Math.round(p * 100), scouts, initiative: initiativeList(members, "day"), requests: {}, gmRolls: {}, story: makeStory(draw(context("land", { when: "day" }))) };
    log(j, `Encounter on the way into ${event.terrain}.`);
    await store.updateJourney({ marchHours: j.marchHours, hexProgress: j.hexProgress, navDone: j.navDone, log: j.log, status: "event", event });
    await tellPlayers("Something blocks the way…");
    return false;
  }

  await game.time.advance(Math.round(dt * 3600));
  j.marchHours += dt; j.hexProgress += dt;

  if (j.hexProgress >= need - 1e-6) {
    j.hexProgress = 0;
    await stepTo(doc, parseKey(next), { force: true });
    await reachedHex(next);
    // Search: a secret Perception check in every hex entered.
    for (const a of members.filter(m => activityOf(m) === "search")) {
      const die = await d20();
      log(j, `Search — ${a.name}: Perception ${die + statMod(a, "perception")} in ${terrainLabel(next)}.`, true);
    }
    await saveProgress(j);
    await new Promise(r => setTimeout(r, STEP_PAUSE_MS));
  } else {
    await saveProgress(j);
  }

  if (j.marchHours >= MARCH_HOURS - 1e-6) return camp(j);
  return store.journey().status === "travelling";
}

async function camp(j) {
  log(j, `End of day ${j.day ?? 1}: the party makes camp (${dateLabel()}).`);
  // a night inside the corruption: everyone resists it (PF2e Fortitude, the GM applies the outcome)
  const here = partyLocation();
  if (here?.key && blightFactor(here.key) < 1) {
    const dc = dcFor("hard");
    log(j, `The camp lies inside the corruption — Fortitude DC ${dc}.`);
    ChatMessage.create({ speaker: { alias: "The Corruption" }, content:
      `<p><b>The corruption seeps into the camp.</b> The air tastes of ash; nothing grows, nothing sings.</p>
       <p>Each traveller attempts @Check[fortitude|dc:${dc}|traits:disease].</p>
       <p><em>Critical success:</em> no effect, and +2 to this save for the rest of the journey. <em>Failure:</em> drained 1. <em>Critical failure:</em> drained 2 and fatigued.</p>` });
  }
  await store.updateJourney({ marchHours: j.marchHours, hexProgress: j.hexProgress, navDone: j.navDone, log: j.log, status: "camp", phase: newPhase() });
  const left = estimate();
  if (j.pauseAtCamp) await tellPlayers(left ? `Night falls. The party makes camp — about ${Math.ceil(left.days)} more ${Math.ceil(left.days) === 1 ? "day" : "days"} to go.` : "Night falls. The party makes camp.");
  return false;
}

async function arrive(j) {
  log(j, "Destination reached.");
  await store.updateJourney({ log: j.log, status: "idle", phase: null, marchHours: 0, hexProgress: 0, navDone: false, event: null, day: 1 });
  await tellPlayers("The party reaches its destination.");
}


/* ---------- initiative at an encounter ---------- */

/** GM: change which skill a character rolls for initiative. */
export async function setInitSkill(actorId, skill) {
  const e = store.activeEvent()?.e; if (!e?.initiative) return;
  const row = e.initiative.find(r => r.id === actorId); if (!row) return;
  row.skill = skill;
  await store.updateActiveEvent(e);
}
/** GM: let these characters' players roll initiative (all of them when ids is empty). */
export async function requestInitiative(ids = []) {
  const e = store.activeEvent()?.e; if (!e?.initiative) return;
  e.requests ??= {};
  for (const r of e.initiative) if (!ids.length || ids.includes(r.id)) e.requests[r.id] = r.skill;
  await store.updateActiveEvent(e);
}
/** GM: roll for a character in secret instead (blind roll to the GM). */
export async function gmRollInitiative(actorId) {
  const e = store.activeEvent()?.e; const row = e?.initiative?.find(r => r.id === actorId);
  const a = game.actors.get(actorId); if (!row || !a) return;
  const res = await rollInitiativeCheck(a, row.skill, e, { secret: true });
  if (!res) return;
  e.gmRolls ??= {}; e.gmRolls[actorId] = res;
  await store.updateActiveEvent(e);
}
/** Player (or GM): roll the requested initiative for an owned character; the result is kept on the actor. */
export async function playerRollInitiative(actorId) {
  const e = store.activeEvent()?.e; const a = game.actors.get(actorId);
  const skill = e?.requests?.[actorId];
  if (!a?.isOwner || !skill) return;
  const res = await rollInitiativeCheck(a, skill, e, { secret: false });
  if (res) await a.setFlag(MODULE_ID, "initRoll", { at: e.at, ...res });
}
/** The roll itself, through the PF2e system when possible (so modifiers and chat cards are right). */
async function rollInitiativeCheck(a, skill, e, { secret }) {
  const stat = skill === "perception" ? a.perception : a.skills?.[skill];
  const scout = e.when === "day" && (e.scouts?.length ?? 0) > 0;
  try {
    if (stat?.roll) {
      const modifiers = scout && game.pf2e?.Modifier ? [new game.pf2e.Modifier({ label: "Scouting", slug: "scout", modifier: 1, type: "circumstance" })] : [];
      const roll = await stat.roll({ extraRollOptions: ["initiative"], modifiers, rollMode: secret ? "blindroll" : undefined, skipDialog: secret });
      if (!roll) return null;
      return { skill, total: roll.total, die: roll.dice?.[0]?.total ?? null };
    }
  } catch (err) { console.warn("tarlan-sandbox | initiative roll fell back to a plain d20", err); }
  const die = await d20();
  return { skill, total: die + statMod(a, skill) + (scout ? 1 : 0), die };
}
/** Everyone's initiative result for the current encounter (player rolls on actors, GM rolls in the event). */
export function initiativeResults() {
  const e = store.activeEvent()?.e; if (!e) return {};
  const out = {};
  for (const r of e.initiative ?? []) {
    const f = game.actors.get(r.id)?.getFlag(MODULE_ID, "initRoll");
    if (f?.at === e.at) out[r.id] = { ...f, by: "player" };
    else if (e.gmRolls?.[r.id]) out[r.id] = { ...e.gmRolls[r.id], by: "gm" };
  }
  return out;
}
