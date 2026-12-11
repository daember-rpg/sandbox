/**
 * Sea travel: ports, ships for hire, and voyages from port to port.
 *
 * A port is a coastal land hex with a name and a dock (the water hex beside it where the ship
 * waits). Players open the harbour from the ship icon, pick a destination and a vessel; the GM
 * sets sail. Ships sail day and night, so a "day" at sea is 24 hours of travel.
 */
import { MODULE_ID, FLAGS, HEX_KM } from "./constants.js";
import * as store from "./store.js";
import { key, parseKey, neighbors, hexDistance } from "./hexmath.js";
import { presets } from "./calibration.js";
import { getPartyToken, partyLocation, stepTo } from "./party.js";
import { partyMembers, dateLabel, currentWeather, initiativeList } from "./journey.js";
import { draw, makeStory, context } from "./encounters.js";

/** Ships for hire, cheapest to finest. Price is per passenger per 100 km, in silver pieces. */
export const VESSELS = {
  skiff:   { label: "Fishing boat",     kmDay: 60,  sp100: 2,  comfort: 0, safety: 0, hint: "A fisherman takes you along. Cramped, wet, slow." },
  cog:     { label: "Coastal cog",      kmDay: 100, sp100: 5,  comfort: 1, safety: 1, hint: "A sturdy trader hugging the coast. Hammocks below deck." },
  carrack: { label: "Merchant carrack", kmDay: 140, sp100: 10, comfort: 2, safety: 2, hint: "A big merchantman with marines aboard and a cabin to share." },
  caravel: { label: "Swift caravel",    kmDay: 200, sp100: 25, comfort: 2, safety: 2, hint: "A fast courier ship. Small cabins, but you arrive soonest." },
  galleon: { label: "Noble galleon",    kmDay: 150, sp100: 60, comfort: 3, safety: 3, hint: "Private cabins, a cook and an armed escort. Travel like nobility." }
};
export const COMFORT = [
  { label: "Poor", icon: "fa-face-dizzy", effect: "Seasickness: Fortitude DC 15 on arrival or fatigued." },
  { label: "Basic", icon: "fa-bed", effect: "A hammock below deck. Rest as usual." },
  { label: "Good", icon: "fa-couch", effect: "A shared cabin: arrive rested, daily preparations on board." },
  { label: "Luxury", icon: "fa-crown", effect: "A private cabin: arrive rested and healed as after full rest." }
];
/** Chance (%) of trouble per 24 h at sea. */
export const SAFETY = [
  { label: "Risky", icon: "fa-skull", chance: 30 },
  { label: "Fair", icon: "fa-shield-halved", chance: 15 },
  { label: "Safe", icon: "fa-shield", chance: 8 },
  { label: "Very safe", icon: "fa-shield-heart", chance: 3 }
];
/** Weather at sea: speed factor and how much more likely trouble gets. */
const SEA_WEATHER = { windy: { factor: 1.15, risk: 1 }, fog: { factor: 0.75, risk: 1.5 }, rain: { factor: 0.9, risk: 1.2 }, storm: { factor: 0.5, risk: 2 }, snow: { factor: 0.8, risk: 1.3 } };
export function seaWeather() {
  const w = currentWeather();
  return { ...w, ...(SEA_WEATHER[w.condition] ?? { factor: 1, risk: 1 }) };
}

/* ---------------------------------------------------------------- ports */

const isWater = (k) => store.terrainAt(k) === "water";

/** The best water hex beside a land hex to moor a ship (the one most open to the sea). */
export function dockFor(landKey) {
  const { col, row } = parseKey(landKey);
  let best = null, bestScore = -1;
  for (const n of neighbors(col, row)) {
    const k = key(n.col, n.row);
    if (!isWater(k)) continue;
    const score = neighbors(n.col, n.row).filter(m => isWater(key(m.col, m.row))).length;
    if (score > bestScore) { best = k; bestScore = score; }
  }
  return best;
}

export async function addPort(landKey, name) {
  if (isWater(landKey)) return ui.notifications.warn("A port must be on the coast, not in the water.");
  const dock = dockFor(landKey);
  if (!dock) return ui.notifications.warn("That hex has no water beside it.");
  await store.setPorts({ ...store.ports(), [landKey]: { name: name || "Port", dock } });
}
export async function removePort(landKey) {
  const p = { ...store.ports() }; delete p[landKey];
  await store.setPorts(p);
}
export async function renamePort(landKey, name) {
  const p = store.ports(); if (!p[landKey]) return;
  await store.setPorts({ ...p, [landKey]: { ...p[landKey], name } });
}
/** Ports this user knows about (players: only where the map is no longer blank). */
export function knownPorts() {
  return Object.entries(store.ports())
    .filter(([k]) => game.user.isGM || store.fogAt(k) >= 1)
    .map(([k, p]) => ({ key: k, ...p }));
}
/** Ports you can sail TO: every port the GM hasn't marked secret (sea lanes are common knowledge). */
export function destinationPorts() {
  return Object.entries(store.ports())
    .filter(([, p]) => game.user.isGM || !p.secret)
    .map(([k, p]) => ({ key: k, ...p }));
}
export async function setPortSecret(landKey, secret) {
  const p = store.ports(); if (!p[landKey]) return;
  await store.setPorts({ ...p, [landKey]: { ...p[landKey], secret: !!secret } });
}

/** Regions (the regional maps) as world-km boxes, for grouping ports on the world map. */
export function regions() {
  const list = presets()?.presets ?? [];
  return list.filter(p => p.id !== "tarlan-world").map(p => {
    const [w, h] = p.image;
    const pts = [[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => ({ x: p.a * x - p.b * y + p.tx, y: p.b * x + p.a * y + p.ty }));
    return { id: p.id, label: p.label, x0: Math.min(...pts.map(q => q.x)), x1: Math.max(...pts.map(q => q.x)), y0: Math.min(...pts.map(q => q.y)), y1: Math.max(...pts.map(q => q.y)) };
  });
}
export function regionOf(landKey, hexCenterFn) {
  const { col, row } = parseKey(landKey);
  const c = hexCenterFn(col, row);
  return regions().find(r => c.x >= r.x0 && c.x <= r.x1 && c.y >= r.y0 && c.y <= r.y1) ?? null;
}

export function portAtDock(dockKey) {
  return Object.entries(store.ports()).find(([, p]) => p.dock === dockKey)?.[0] ?? null;
}

/* ---------------------------------------------------------------- sea routes */

/** Shortest water path between two docks (hex keys, both ends included), or null. */
export function seaPath(fromDock, toDock) {
  if (fromDock === toDock) return [fromDock];
  const b = store.worldHexBounds();
  if (!b) return null;
  const inside = (c, r) => c >= b.c0 && c <= b.c1 && r >= b.r0 && r <= b.r1;
  const prev = new Map([[fromDock, null]]);
  const queue = [fromDock];
  for (let i = 0; i < queue.length; i++) {
    const k = queue[i];
    if (k === toDock) break;
    const { col, row } = parseKey(k);
    for (const n of neighbors(col, row)) {
      if (!inside(n.col, n.row)) continue;
      const nk = key(n.col, n.row);
      if (prev.has(nk) || !isWater(nk)) continue;
      prev.set(nk, k); queue.push(nk);
    }
  }
  if (!prev.has(toDock)) return null;
  const path = [];
  for (let k = toDock; k; k = prev.get(k)) path.push(k);
  return path.reverse();
}

/** Everything the harbour needs to show for one destination and one vessel. */
export function quote(fromPort, toPort, vesselId, passengers = partyMembers().length || 1) {
  const ports = store.ports();
  const a = ports[fromPort], b = ports[toPort], v = VESSELS[vesselId];
  if (!a || !b || !v) return null;
  const path = seaPath(a.dock, b.dock);
  if (!path) return { blocked: true };
  const km = Math.max(1, path.length - 1) * HEX_KM;
  const wx = seaWeather();
  const days = km / (v.kmDay * wx.factor);
  const spEach = Math.max(1, Math.round(km / 100 * v.sp100));
  return { path, km, days, spEach, spTotal: spEach * passengers, passengers, vessel: v, weather: wx };
}
export function formatCoins(sp) {
  const gp = Math.floor(sp / 10), rest = sp % 10;
  return [gp ? `${gp} gp` : "", rest ? `${rest} sp` : ""].filter(Boolean).join(" ") || "0 sp";
}

/* ---------------------------------------------------------------- the plan (players can edit) */

export const getPlan = () => getPartyToken()?.getFlag(MODULE_ID, FLAGS.voyagePlan) ?? null;
export async function setPlan(plan) {
  const tok = getPartyToken();
  if (!tok?.isOwner) return;
  if (!plan) await tok.unsetFlag(MODULE_ID, FLAGS.voyagePlan);
  else await tok.setFlag(MODULE_ID, FLAGS.voyagePlan, { ...plan, by: game.user.name });
}
/** The port the party is at: on the port hex, on its dock, or right next to either. */
export function partyPort() {
  const loc = partyLocation();
  if (!loc) return null;
  const here = parseKey(loc.key);
  let best = null, bestD = Infinity;
  for (const [k, p] of Object.entries(store.ports())) {
    const d = Math.min(hexDistance(here, parseKey(k)), hexDistance(here, parseKey(p.dock)));
    if (d <= 1 && d < bestD) { best = k; bestD = d; }
  }
  return best;
}

/* ---------------------------------------------------------------- the voyage (GM runs it) */

const isRunner = () => game.users.activeGM?.isSelf;
let sailing = false;

/** GM: set sail with the current plan. Optionally takes the fare from each passenger's purse. */
export async function setSail({ charge = true } = {}) {
  if (!game.user.isGM) return;
  const plan = getPlan();
  const from = partyPort();
  if (!plan?.to) return ui.notifications.warn("Choose a destination first.");
  if (!from || plan.from !== from) return ui.notifications.warn("The party must be in the port it sails from.");
  if (store.journey().status !== "idle") return ui.notifications.warn("Finish the overland journey first.");
  const q = quote(from, plan.to, plan.vessel);
  if (!q || q.blocked) return ui.notifications.warn("No sea route to that port.");
  const passengers = partyMembers();
  const paid = [], short = [];
  if (charge) {
    for (const a of passengers) {
      const ok = await a.inventory?.removeCoins?.({ sp: q.spEach }).catch(() => false);
      (ok ? paid : short).push(a.name);
    }
  }
  const ports = store.ports();
  await store.updateVoyage({
    status: "sailing", from, to: plan.to, vessel: plan.vessel, path: q.path, idx: 0, hours: 0,
    km: q.km, startedAt: dateLabel(), event: null,
    log: [`Set sail from ${ports[from].name} on a ${q.vessel.label.toLowerCase()} — ${Math.round(q.km)} km to ${ports[plan.to].name}.`,
      ...(short.length ? [`Could not pay the fare: ${short.join(", ")}.`] : [])]
  }, true);
  await store.setLastDay({ text: `The party sets sail for ${ports[plan.to].name}.`, date: dateLabel(), at: Date.now() });
  if (short.length) ui.notifications.warn(`Not enough coin for the fare (${formatCoins(q.spEach)} each): ${short.join(", ")}.`);
}
export async function pauseVoyage() { await store.updateVoyage({ status: "paused" }); }
export async function resumeVoyage() { await store.updateVoyage({ status: "sailing", event: null }); }
/** Stop the voyage. The ship puts the party ashore on the nearest coast (never left in the water). */
export async function abandonVoyage() {
  await store.updateVoyage({ status: "idle" }, true);
  await new Promise(r => setTimeout(r, 50));
  const doc = getPartyToken(), loc = partyLocation();
  if (!doc || !loc || !isWater(loc.key)) return;
  const shore = nearestLand(loc.key);
  if (shore) await stepTo(doc, parseKey(shore), { force: true });
  await store.setLastDay({ text: "The voyage is abandoned; the ship puts the party ashore.", date: dateLabel(), at: Date.now() });
}
function nearestLand(fromKey) {
  const seen = new Set([fromKey]), queue = [fromKey];
  for (let i = 0; i < queue.length && i < 20000; i++) {
    const { col, row } = parseKey(queue[i]);
    for (const n of neighbors(col, row)) {
      const k = key(n.col, n.row);
      if (seen.has(k)) continue;
      if (!isWater(k)) return k;
      seen.add(k); queue.push(k);
    }
  }
  return null;
}

export function onVoyageChange() {
  if (!isRunner() || sailing) return;
  if (store.voyage().status === "sailing") run();
}

async function run() {
  sailing = true;
  try {
    while (store.voyage().status === "sailing") {
      if (!(await sailOnce())) break;
    }
  } catch (err) {
    console.error(`${MODULE_ID} | voyage stopped`, err);
    ui.notifications.error(`The voyage stopped: ${err.message}`);
    await store.updateVoyage({ status: "paused" });
  } finally { sailing = false; }
}

/** One hex of sailing. Returns false when the voyage stops. */
async function sailOnce() {
  const v = store.voyage();
  const doc = getPartyToken();
  const vessel = VESSELS[v.vessel];
  if (!doc || !vessel || !v.path?.length) { await store.updateVoyage({ status: "paused" }); return false; }

  // Leaving the harbour: board at the dock.
  if (v.idx === 0 && v.hours === 0) {
    await stepTo(doc, parseKey(v.path[0]), { force: true });
  }
  const wx = seaWeather();
  const full = (HEX_KM / (vessel.kmDay * wx.factor)) * 24;
  const hours = Math.max(0.05, full - (v.hours ?? 0));   // what is left of this hex (after a stop at sea)

  // Trouble at sea?
  const perDay = SAFETY[vessel.safety].chance * wx.risk / 100;
  const p = 1 - Math.pow(1 - Math.min(0.95, perDay), hours / 24);
  if (Math.random() < p) {
    const part = hours * (0.2 + Math.random() * 0.6);
    await game.time.advance(Math.round(part * 3600));
    const ev = draw(context("sea", { when: "any", safety: vessel.safety, weather: wx.condition }));
    const what = ev?.title ?? (wx.condition === "storm" ? "The storm turns dangerous" : "Trouble on the water");
    const event = {
      at: Date.now(), when: "sea", what, weather: wx.label, safety: SAFETY[vessel.safety].label, safetyIdx: vessel.safety,
      terrain: "open sea", initiative: initiativeList(partyMembers(), "sea"), requests: {}, gmRolls: {}, scouts: [], story: makeStory(ev)
    };
    await store.updateVoyage({ status: "event", hours: v.hours + part, event, log: [...(v.log ?? []), `${what} (${dateLabel()}).`].slice(-30) });
    await store.setLastDay({ text: `${what}…`, date: dateLabel(), at: Date.now() });
    return false;
  }

  await game.time.advance(Math.round(hours * 3600));
  const idx = v.idx + 1;
  if (store.voyage().status !== "sailing") return false;
  if (idx >= v.path.length) return arrive(v);
  if (store.voyage().status !== "sailing") return false;   // paused or abandoned meanwhile
  await stepTo(doc, parseKey(v.path[idx]), { force: true });
  if (idx === v.path.length - 1) return arrive(v);       // at the destination's dock: go ashore
  if (store.voyage().status !== "sailing") return false;
  await store.updateVoyage({ idx, hours: 0 });
  await new Promise(r => setTimeout(r, 700));
  return store.voyage().status === "sailing";
}

async function arrive(v) {
  const doc = getPartyToken();
  const ports = store.ports();
  const vessel = VESSELS[v.vessel];
  await stepTo(doc, parseKey(v.to), { force: true });
  // Comfort on arrival.
  const notes = [];
  if (vessel.comfort === 0) {
    for (const a of partyMembers()) {
      const fort = a.saves?.fortitude;
      let total;
      try { total = (await fort?.roll({ dc: { value: 15 }, label: "Seasickness", rollMode: "blindroll", skipDialog: true }))?.total; } catch { total = undefined; }
      if (total === undefined) total = (await new Roll("1d20").evaluate()).total + Number(fort?.mod ?? 0);
      if (total < 15) { notes.push(`${a.name} is seasick (fatigued).`); try { await a.increaseCondition?.("fatigued"); } catch {} }
    }
  } else if (vessel.comfort >= 2) notes.push(vessel.comfort === 3 ? "Everyone arrives rested and healed." : "Everyone arrives rested.");
  await store.updateVoyage({ status: "idle" }, true);
  await setPlan(null);
  const text = `The ship docks at ${ports[v.to]?.name ?? "port"}.${notes.length ? " " + notes.join(" ") : ""}`;
  await store.setLastDay({ text, date: dateLabel(), at: Date.now() });
  return false;
}
