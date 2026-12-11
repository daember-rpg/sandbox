/**
 * The party route — ONE route, stored on the party token, so there is never a mess of routes.
 * It is a list of waypoints; the path between them is always recomputed from where the party
 * stands now, so it stays correct as the party moves. Waypoints drop off once reached.
 */
import { MODULE_ID, FLAGS } from "./constants.js";
import * as store from "./store.js";
import { findRoute, kmPerDay, partySpeed, stepCost } from "./pathfinding.js";
import { getPartyToken, partyLocation } from "./party.js";

export function getRoute() {
  const r = getPartyToken()?.getFlag(MODULE_ID, FLAGS.route);
  return r?.waypoints?.length ? r : null;
}

/** May the current user edit the route right now? */
export function canEditRoute() {
  const tok = getPartyToken();
  if (!tok) return false;
  if (game.user.isGM) return true;
  if (!tok.isOwner) return false;
  const status = store.journey().status;
  return status === "idle" || status === "paused";
}

const kmDay = () => kmPerDay(partySpeed(store.travel()));

/** Full hex path: party hex → waypoint 1 → waypoint 2 … Returns { path, waypointIndex[], blocked }. */
export function routePath(route = getRoute()) {
  const loc = partyLocation();
  if (!loc || !route) return null;
  const path = [loc.key];
  const marks = [];
  let cur = loc.key, blocked = false;
  for (const w of route.waypoints) {
    if (w === cur) { marks.push(path.length - 1); continue; }
    const seg = findRoute(cur, w, { kmDay: kmDay(), multFn: store.terrainMult });
    if (!seg) { blocked = true; break; }
    path.push(...seg.path.slice(1));
    marks.push(path.length - 1);
    cur = w;
  }
  return { path, marks, blocked };
}

/** Travel hours (marching) for each step of a path, in clear weather. */
export function stepHours(path) {
  const kd = kmDay();
  return path.slice(1).map(k => stepCost(k, kd, store.terrainMult) * 8);
}

async function save(waypoints) {
  const tok = getPartyToken();
  if (!tok) return ui.notifications.warn("There's no party token on this map yet.");
  if (!canEditRoute()) return ui.notifications.warn("The route is locked while the party is travelling.");
  pending = waypoints;
  try {
    if (!waypoints.length) await tok.unsetFlag(MODULE_ID, FLAGS.route);
    else await tok.setFlag(MODULE_ID, FLAGS.route, { waypoints, editedBy: game.user.name, at: Date.now() });
  } finally { pending = null; }
}

// Clicks are handled one after another, each on top of the previous result, so fast clicks never
// overwrite each other.
let queue = Promise.resolve();
let pending = null; // waypoints saved but not yet echoed back by the server
const current = () => pending ?? getRoute()?.waypoints ?? [];
const enqueue = (fn) => (queue = queue.then(fn).catch(err => console.error(`${MODULE_ID} | route`, err)));

export function addWaypoint(k) { return enqueue(() => addWaypointNow(k)); }
async function addWaypointNow(k) {
  const loc = partyLocation();
  const cur = current();
  const last = cur.at(-1) ?? loc?.key;
  if (k === last) return;
  if (store.terrainAt(k) === "water" && !store.hasRoad(k)) return ui.notifications.warn("The party can't travel over water.");
  if (last && !findRoute(last, k, { kmDay: kmDay(), multFn: store.terrainMult })) return ui.notifications.warn("No land route to that hex.");
  await save([...cur, k]);
}

export function removeLastWaypoint() {
  return enqueue(async () => {
    const cur = current();
    if (!cur.length) return;
    await save(cur.slice(0, -1));
  });
}

export function clearRoute() { return enqueue(() => save([])); }

/** Called by the journey when the party enters a hex: drop the waypoints it has reached. */
export async function reachedHex(k) {
  const tok = getPartyToken();
  const r = getRoute();
  if (!tok || !r) return;
  // Only the NEXT stop counts: a route that loops may cross a later stop's hex on the way.
  if (r.waypoints[0] !== k) return;
  const rest = r.waypoints.slice(1);
  if (!rest.length) await tok.unsetFlag(MODULE_ID, FLAGS.route);
  else await tok.setFlag(MODULE_ID, FLAGS.route, { ...r, waypoints: rest });
}
