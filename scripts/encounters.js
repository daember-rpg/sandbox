/**
 * Encounter tables: what actually happens when the journey or the voyage stops.
 *
 * Tables live in data/encounters.json (Tarlan regions, biomes and the sea). The GM can switch
 * entries off or change how often they come up (world setting "encounterConfig").
 *
 * An encounter ("story") is drawn for the place, time and ship, then played from a card:
 * the GM picks how the party reacts, players roll the checks themselves, the result is applied
 * (time lost, damage, conditions, coins, fog) and everyone reads what happened.
 */
import { MODULE_ID, SETTINGS } from "./constants.js";
import * as store from "./store.js";
import { parseKey, hexCenter, hexesInRadius, key } from "./hexmath.js";
import { blightAtCanvas, BLIGHT_DEEP } from "./atlas.js";
import { partyLocation, tokenCenter } from "./party.js";
import { partyMembers, dateLabel, terrainKey, terrainLabel, initiativeList, activityOf, kronos } from "./journey.js";
import { regionOf } from "./sea.js";

let TABLES = { events: [] };
export async function loadEncounters() {
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/encounters.json`);
    TABLES = await res.json();
  } catch (err) { console.warn(`${MODULE_ID} | no encounter tables`, err); }
  return TABLES;
}
export const allEvents = () => TABLES.events ?? [];
export const config = () => ({ disabled: {}, weights: {}, ...(game.settings.get(MODULE_ID, SETTINGS.encounterConfig) ?? {}) });
export async function setConfig(c) { await game.settings.set(MODULE_ID, SETTINGS.encounterConfig, c); }

/* ---------------------------------------------------------------- level & DCs */

const LEVEL_DC = [14, 15, 16, 18, 19, 20, 22, 23, 24, 26, 27, 28, 30, 31, 32, 34, 35, 36, 38, 39, 40, 42, 44, 46, 48, 50];
const ADJUST = { "very easy": -5, easy: -2, standard: 0, hard: 2, "very hard": 5 };
export function partyLevel() {
  const lv = partyMembers().map(a => Number(a.level ?? a.system?.details?.level?.value ?? 1)).filter(Number.isFinite);
  return lv.length ? Math.max(0, Math.round(lv.reduce((a, b) => a + b, 0) / lv.length)) : 1;
}
export function dcFor(difficulty = "standard", level = partyLevel()) {
  if (typeof difficulty === "number") return difficulty;
  return LEVEL_DC[Math.min(LEVEL_DC.length - 1, level)] + (ADJUST[difficulty] ?? 0);
}
const SKILL_LABEL = {
  perception: "Perception", fortitude: "Fortitude", reflex: "Reflex", will: "Will",
  acrobatics: "Acrobatics", arcana: "Arcana", athletics: "Athletics", crafting: "Crafting", deception: "Deception",
  diplomacy: "Diplomacy", intimidation: "Intimidation", medicine: "Medicine", nature: "Nature", occultism: "Occultism",
  performance: "Performance", religion: "Religion", society: "Society", stealth: "Stealth", survival: "Survival", thievery: "Thievery"
};
export const skillLabel = (s) => SKILL_LABEL[s] ?? s;
function statOf(a, skill) {
  if (skill === "perception") return a.perception;
  if (["fortitude", "reflex", "will"].includes(skill)) return a.saves?.[skill];
  return a.skills?.[skill];
}
const modOf = (a, skill) => { const s = statOf(a, skill); return Number(s?.mod ?? s?.totalModifier ?? 0) || 0; };

/* ---------------------------------------------------------------- drawing */

/** Where and when the party is, for picking an encounter. */
export function context(src = "land", extra = {}) {
  const loc = partyLocation();
  const k = loc?.key;
  const biome = k ? (src === "sea" ? "water" : (terrainKey(k) === "road" ? store.terrainAt(k) : terrainKey(k))) : "plains";
  const region = k ? regionOf(k, hexCenter)?.id ?? null : null;
  // standing in the corruption? (sampled under the party token)
  const tc = loc?.token ? tokenCenter(loc.token) : null;
  const blight = !extra.sea && src !== "sea" && blightAtCanvas(tc) > BLIGHT_DEEP;
  return { src, hex: k, biome, region, sea: src === "sea", road: k ? store.hasRoad(k) : false, blight, ...extra };
}

function fits(ev, ctx) {
  const w = ev.where ?? {};
  if (w.blight && !ctx.blight) return false;     // the Blight's own encounters only happen inside it
  if (w.sea && !ctx.sea) return false;
  if (!w.sea && ctx.sea) return false;
  if (w.biomes?.length && !w.biomes.includes(ctx.biome)) return false;
  if (w.regions?.length && !w.regions.includes(ctx.region)) return false;
  if (w.road === true && !ctx.road) return false;
  if (ev.when && ev.when !== "any" && ctx.when && ev.when !== ctx.when) return false;
  if (ctx.sea && Array.isArray(ev.safety) && ctx.safety !== undefined && !ev.safety.includes(ctx.safety)) return false;
  return true;
}
/** All entries that could happen here, with their effective weights. */
export function candidates(ctx) {
  const cfg = config();
  return allEvents().filter(ev => !cfg.disabled[ev.id] && fits(ev, ctx)).map(ev => {
    let weight = cfg.weights[ev.id] ?? ev.weight ?? 1;
    if (ev.where?.regions?.length) weight *= 1.5;       // local colour comes up a bit more often
    if (ctx.blight) weight *= ev.where?.blight ? 4 : 0.5; // inside the corruption, it shapes what you meet
    return { ev, weight };
  }).filter(c => c.weight > 0);
}
export function draw(ctx) {
  const list = candidates(ctx);
  const total = list.reduce((a, c) => a + c.weight, 0);
  if (!total) return null;
  let r = Math.random() * total;
  for (const c of list) { r -= c.weight; if (r <= 0) return c.ev; }
  return list.at(-1).ev;
}
/** A fresh story object for an event (stored inside journey.event / voyage.event). */
export function makeStory(ev) {
  if (!ev) return null;
  return { id: ev.id, at: Date.now(), level: partyLevel(), option: null, stage: "choose", requests: {}, gmRolls: {}, result: null };
}
export const eventById = (id) => allEvents().find(e => e.id === id) ?? null;

/* ---------------------------------------------------------------- playing it */

const active = () => store.activeEvent();
async function saveStory(story) {
  const a = active(); if (!a) return;
  await store.updateActiveEvent({ ...a.e, story });
}

/** GM: replace the drawn encounter (another one for the same place), or pick a specific one. */
export async function redraw(id = null) {
  const a = active(); if (!a) return;
  const ctx = context(a.src, { when: a.e.when === "night" ? "night" : "day", safety: a.e.safetyIdx });
  const ev = id ? eventById(id) : draw(ctx);
  if (ev) await saveStory(makeStory(ev));
}

/** GM: choose how the party reacts. Options without a check resolve at once. */
export async function chooseOption(idx, whoId = null) {
  const a = active(); const story = a?.e?.story; const ev = eventById(story?.id);
  const opt = ev?.options?.[idx]; if (!opt) return;
  story.option = idx;
  if (!opt.check) { story.stage = "resolved"; story.result = await applyOutcome(ev, opt, { degree: null, rolls: {} }); return saveStory(story); }
  const members = partyMembers();
  const mode = opt.check.mode ?? "group";
  const skill = opt.check.skill;
  const who = mode === "one"
    ? [whoId ?? members.slice().sort((x, y) => modOf(y, skill) - modOf(x, skill))[0]?.id].filter(Boolean)
    : members.map(m => m.id);
  story.requests = Object.fromEntries(who.map(id => [id, skill]));
  story.gmRolls = {};
  story.stage = "rolling";
  await saveStory(story);
}
/** GM: change who makes a "one person" check. */
export async function setRoller(actorId) {
  const story = active()?.e?.story; if (!story || story.stage !== "rolling") return;
  const skill = Object.values(story.requests)[0];
  story.requests = { [actorId]: skill };
  await saveStory(story);
}

function degree(die, total, dc) {
  let d = total >= dc + 10 ? 3 : total >= dc ? 2 : total <= dc - 10 ? 0 : 1;
  if (die === 20) d = Math.min(3, d + 1);
  if (die === 1) d = Math.max(0, d - 1);
  return d;
}
export const DEGREE_LABEL = ["Critical failure", "Failure", "Success", "Critical success"];

async function rollCheck(a, skill, dc, { secret }) {
  const stat = statOf(a, skill);
  try {
    if (stat?.roll) {
      const roll = await stat.roll({ dc: { value: dc }, rollMode: secret ? "blindroll" : undefined, skipDialog: secret });
      if (roll) {
        const die = roll.dice?.[0]?.total ?? null;
        return { skill, total: roll.total, die, degree: Number.isFinite(roll.degreeOfSuccess) ? roll.degreeOfSuccess : degree(die, roll.total, dc) };
      }
      return null;
    }
  } catch (err) { console.warn(`${MODULE_ID} | check fell back to a plain d20`, err); }
  const die = (await new Roll("1d20").evaluate()).total;
  const total = die + modOf(a, skill);
  return { skill, total, die, degree: degree(die, total, dc) };
}
const dcOf = (story, opt) => dcFor(opt.check.dc ?? "standard", story.level ?? partyLevel());

/** Player: roll the check the GM asked for; the result is kept on the actor. */
export async function playerRoll(actorId) {
  const story = active()?.e?.story; const ev = eventById(story?.id); const opt = ev?.options?.[story?.option];
  const a = game.actors.get(actorId);
  if (!a?.isOwner || !opt?.check || !story.requests?.[actorId]) return;
  const res = await rollCheck(a, opt.check.skill, dcOf(story, opt), { secret: false });
  if (res) await a.setFlag(MODULE_ID, "checkRoll", { at: story.at, ...res });
}
/** GM: roll for someone (secretly). */
export async function gmRoll(actorId) {
  const story = active()?.e?.story; const ev = eventById(story?.id); const opt = ev?.options?.[story?.option];
  const a = game.actors.get(actorId); if (!a || !opt?.check) return;
  const res = await rollCheck(a, opt.check.skill, dcOf(story, opt), { secret: true });
  if (!res) return;
  story.gmRolls = { ...(story.gmRolls ?? {}), [actorId]: res };
  await saveStory(story);
}
/** Everyone's result for the current check. */
export function checkResults(story = active()?.e?.story) {
  const out = {};
  if (!story) return out;
  for (const id of Object.keys(story.requests ?? {})) {
    const f = game.actors.get(id)?.getFlag(MODULE_ID, "checkRoll");
    if (f?.at === story.at) out[id] = { ...f, by: "player" };
    else if (story.gmRolls?.[id]) out[id] = { ...story.gmRolls[id], by: "gm" };
  }
  return out;
}

/** GM: settle the check with the rolls in so far and apply what happens. */
export async function resolve() {
  const a = active(); const story = a?.e?.story; const ev = eventById(story?.id); const opt = ev?.options?.[story?.option];
  if (!opt?.check || story.stage !== "rolling") return;
  const rolls = checkResults(story);
  const ids = Object.keys(rolls);
  if (!ids.length) return ui.notifications.warn("Nobody has rolled yet.");
  const mode = opt.check.mode ?? "group";
  let deg;
  if (mode === "each") deg = null;                       // judged per person
  else if (mode === "one") deg = rolls[ids[0]].degree;
  else {                                                 // group: at least half must succeed
    const ok = ids.filter(id => rolls[id].degree >= 2).length;
    const crit = ids.filter(id => rolls[id].degree === 3).length;
    const fumble = ids.filter(id => rolls[id].degree === 0).length;
    deg = ok * 2 >= ids.length ? (crit * 2 >= ids.length ? 3 : 2) : (fumble * 2 > ids.length ? 0 : 1);
  }
  story.stage = "resolved";
  story.result = await applyOutcome(ev, opt, { degree: deg, rolls, mode });
  await saveStory(story);
}

/* ---------------------------------------------------------------- consequences */

const outcomeFor = (opt, deg) => {
  if (deg === null || deg === undefined) return null;
  if (deg === 3) return opt.criticalSuccess ?? opt.success;
  if (deg === 2) return opt.success;
  if (deg === 0) return opt.criticalFailure ?? opt.failure;
  return opt.failure;
};
const fill = (formula, level) => String(formula).replaceAll("{level}", String(Math.max(1, level)));
async function rollFormula(f, level) {
  if (typeof f === "number") return f;
  return (await new Roll(fill(f, level)).evaluate()).total;
}

/**
 * Apply an outcome. Returns { degree, text, lines[] } — what everyone reads afterwards.
 * Effects: delay {hours|days}, damage {formula}, heal {formula}, condition {slug, value},
 * coins {gp|sp}, reveal {radius}, combat. Targets: "all" (default), "failed" (mode each), "roller".
 */
async function applyOutcome(ev, opt, { degree: deg, rolls, mode }) {
  const level = partyLevel();
  const members = partyMembers();
  const lines = [];
  const texts = [];
  let combat = !!opt.combat;

  const run = async (effects = [], targets = members, roller = targets) => {
    for (const fx of effects) {
      const who = fx.target === "roller" ? roller : fx.target === "random" ? [targets[Math.floor(Math.random() * targets.length)]].filter(Boolean) : targets;
      switch (fx.type) {
        case "delay": {
          const h = fx.days ? (await rollFormula(fx.days, level)) * 24 : await rollFormula(fx.hours ?? 1, level);
          if (game.user.isGM) await game.time.advance(Math.round(h * 3600));
          lines.push(`${h >= 24 ? `${(h / 24).toFixed(h % 24 ? 1 : 0)} day(s)` : `${h} hour(s)`} lost.`);
          break;
        }
        case "damage": case "heal": {
          for (const a of who) {
            const n = await rollFormula(fx.formula ?? "1d6", level);
            const hp = a.system?.attributes?.hp;
            if (hp) {
              const v = fx.type === "damage" ? Math.max(0, hp.value - n) : Math.min(hp.max, hp.value + n);
              await a.update({ "system.attributes.hp.value": v });
            }
            lines.push(`${a.name} ${fx.type === "damage" ? "takes" : "recovers"} ${n}${fx.damageType ? ` ${fx.damageType}` : ""} ${fx.type === "damage" ? "damage" : "HP"}.`);
          }
          break;
        }
        case "condition": {
          for (const a of who) {
            try { for (let i = 0; i < (fx.value ?? 1); i++) await a.increaseCondition?.(fx.slug); } catch (err) { console.warn(err); }
            lines.push(`${a.name} is ${fx.slug}${fx.value > 1 ? ` ${fx.value}` : ""}.`);
          }
          break;
        }
        case "coins": {
          const gp = fx.gp ? await rollFormula(fx.gp, level) : 0, sp = fx.sp ? await rollFormula(fx.sp, level) : 0;
          const money = `${gp ? `${Math.abs(gp)} gp` : ""}${gp && sp ? " and " : ""}${sp ? `${Math.abs(sp)} sp` : ""}`;
          if (gp < 0 || sp < 0) {
            // a cost: each person pays it
            const short = [];
            for (const a of who) {
              let ok = false;
              try { ok = await a.inventory?.removeCoins?.({ gp: Math.abs(Math.min(0, gp)), sp: Math.abs(Math.min(0, sp)) }); } catch (err) { console.warn(err); }
              if (!ok) short.push(a.name);
            }
            lines.push(`Each pays ${money}.${short.length ? ` Not enough coin: ${short.join(", ")}.` : ""}`);
          } else {
            const each = { gp: Math.floor(gp / Math.max(1, who.length)), sp: Math.floor(sp / Math.max(1, who.length)) };
            for (const a of who) { try { await a.inventory?.addCoins?.(each); } catch (err) { console.warn(err); } }
            lines.push(`Found ${money}${who.length > 1 ? ", shared out" : ""}.`);
          }
          break;
        }
        case "reveal": {
          const loc = partyLocation();
          if (loc && game.user.isGM) {
            const { col, row } = parseKey(loc.key);
            const entries = {};
            for (const h of hexesInRadius(col, row, fx.radius ?? 3)) entries[key(h.col, h.row)] = 1;
            await store.raiseFog(entries);
          }
          lines.push("The land around is revealed on the map.");
          break;
        }
        case "combat": combat = true; break;
      }
    }
  };

  if (deg === null && mode === "each") {
    // each person faces it alone
    for (const [id, r] of Object.entries(rolls)) {
      const a = game.actors.get(id); if (!a) continue;
      const o = outcomeFor(opt, r.degree);
      if (o?.text) texts.push(`${a.name}: ${o.text}`);
      await run(o?.effects, [a], [a]);
      if (o?.combat) combat = true;
    }
  } else {
    const o = deg === null ? { text: opt.text, effects: opt.effects } : outcomeFor(opt, deg);
    if (o?.text) texts.push(o.text);
    const roller = mode === "one" ? [game.actors.get(Object.keys(rolls)[0])].filter(Boolean) : members;
    await run(o?.effects, members, roller.length ? roller : members);
    if (o?.combat) combat = true;
  }
  if (combat) lines.push("It comes to a fight.");
  return { degree: deg, text: texts.join("\n"), lines, combat, date: dateLabel() };
}

/* ---------------------------------------------------------------- GM: an encounter right here */

/** Start an encounter where the party stands, whatever it is doing (land only). */
export async function triggerHere(id = null) {
  if (!game.user.isGM) return;
  if (store.activeEvent()) return ui.notifications.warn("There is already an encounter under way.");
  if (store.voyage().status !== "idle") return ui.notifications.warn("The party is at sea — encounters there come from the voyage.");
  const loc = partyLocation();
  if (!loc) return ui.notifications.warn("There's no party token on this map.");
  const j = store.journey();
  const when = (kronos()?.isDaylight?.() ?? true) ? "day" : "night";
  const ctx = context("land", { when });
  const ev = id ? eventById(id) : draw(ctx);
  if (!ev) return ui.notifications.warn("No encounter in the tables fits this place.");
  const members = partyMembers();
  await store.updateJourney({
    status: "event",
    event: {
      type: "encounter", at: Date.now(), when, manual: true, prevStatus: j.status, hex: loc.key, terrain: terrainLabel(loc.key),
      scouts: when === "day" ? members.filter(a => activityOf(a) === "scout").map(a => a.name) : [],
      initiative: initiativeList(members, when), requests: {}, gmRolls: {}, story: makeStory(ev)
    }
  });
}
