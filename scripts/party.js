/**
 * The party token: which token it is, where it stands in the world, how far it may go,
 * snapping to hex centres, revealing fog, and carrying it between world and regional maps.
 */
import { MODULE_ID, FLAGS, FOG, HEX_KM } from "./constants.js";
import { hexAt, hexCenter, key, hexesInRadius, parseKey, hexDistance, hexLine } from "./hexmath.js";
import { transformFor, isSandboxScene } from "./calibration.js";
import * as store from "./store.js";
import { reachableSet } from "./overlay.js";

export function getPartyToken(scene = canvas.scene) {
  return scene?.tokens.find(t => t.getFlag(MODULE_ID, FLAGS.party)) ?? null;
}

function tokenSizePx(doc, scene) {
  const g = scene.grid.size;
  return { w: doc.width * g, h: doc.height * g };
}

export function tokenCenter(doc, data = {}) {
  const scene = doc.parent;
  const { w, h } = tokenSizePx(doc, scene);
  const x = data.x ?? doc.x, y = data.y ?? doc.y;
  return { x: x + w / 2, y: y + h / 2 };
}

/** World position + hex of the party on a scene. */
export function partyLocation(scene = canvas.scene) {
  const tok = getPartyToken(scene);
  const T = transformFor(scene);
  if (!tok || !T) return null;
  const c = tokenCenter(tok);
  const w = T.toWorld(c.x, c.y);
  const h = hexAt(w.x, w.y);
  return { token: tok, world: w, hex: h, key: key(h.col, h.row) };
}

export async function setPartyToken(tokenDoc) {
  const scene = tokenDoc.parent;
  const updates = scene.tokens.filter(t => t.getFlag(MODULE_ID, FLAGS.party) && t.id !== tokenDoc.id)
    .map(t => ({ _id: t.id, [`flags.${MODULE_ID}.-=${FLAGS.party}`]: null }));
  if (updates.length) await scene.updateEmbeddedDocuments("Token", updates);
  await tokenDoc.setFlag(MODULE_ID, FLAGS.party, true);
  await store.updateTravel({ partyActorUuid: tokenDoc.actor?.uuid ?? null });
  await fitTokenToHex(tokenDoc);
  await revealAround(scene);
}

/** Reveal fog around the party (GM only). Explored within the radius, known one ring beyond. */
export async function revealAround(scene = canvas.scene) {
  if (!game.user.isGM) return;
  const loc = partyLocation(scene);
  if (!loc) return;
  await revealHexes([loc.hex]);
}

/** Reveal around every hex in the list (explored within the radius, known one ring beyond). */
export async function revealHexes(hexes) {
  if (!game.user.isGM) return;
  const r = store.travel().revealRadius ?? 1;
  const entries = {};
  for (const c of hexes) {
    for (const h of hexesInRadius(c.col, c.row, r + 1)) { const k = key(h.col, h.row); if (!entries[k]) entries[k] = FOG.KNOWN; }
    for (const h of hexesInRadius(c.col, c.row, r)) entries[key(h.col, h.row)] = FOG.EXPLORED;
  }
  await store.raiseFog(entries);
}

/** Hex under a token's centre (optionally at a proposed position). */
function tokenHex(doc, data = {}) {
  const T = transformFor(doc.parent);
  const c = tokenCenter(doc, data);
  const w = T.toWorld(c.x, c.y);
  return hexAt(w.x, w.y);
}

/** One warning at a time (dragging can fire many attempts in a row). */
let lastWarn = { msg: null, at: 0 };
export function warnOnce(msg) {
  const now = Date.now();
  if (msg === lastWarn.msg && now - lastWarn.at < 4000) return;
  lastWarn = { msg, at: now };
  ui.notifications.warn(msg);
}

/** Move the party token to the centre of an adjacent hex (one step). */
export async function stepTo(doc, hex, { force = false } = {}) {
  const T = transformFor(doc.parent);
  const hc = hexCenter(hex.col, hex.row);
  const cc = T.toCanvas(hc.x, hc.y);
  const { w, h } = tokenSizePx(doc, doc.parent);
  const options = force ? { [MODULE_ID]: { snap: true } } : {};
  await doc.update({ x: Math.round(cc.x - w / 2), y: Math.round(cc.y - h / 2) }, options);
}

export function partyHexOf(doc) { return tokenHex(doc); }

/** Last hex each party token was seen on (per client), to reveal the whole path of a move. */
const lastHex = new Map();

/** GM: limit today's movement to `days` from where the party stands now. */
export async function setBudget(days, scene = canvas.scene) {
  const loc = partyLocation(scene);
  if (!loc) return ui.notifications.warn("Set a party token on this map first.");
  await store.updateTravel({ mode: "budget", budgetDays: days, originKey: loc.key });
}

// ------------------------------------------------------------------ hooks
export function registerPartyHooks() {
  // Any token dropped on a Sandbox map arrives at hex size.
  Hooks.on("preCreateToken", (doc) => {
    if (!isSandboxScene(doc.parent)) return;
    const size = hexTokenSize(doc.parent);
    if (!size) return;
    doc.updateSource({ width: size, height: size, flags: { pf2e: { linkToActorSize: false } } });
  });

  Hooks.on("preUpdateToken", (doc, changes, options) => {
    if (!("x" in changes || "y" in changes)) return;
    if (options?.[MODULE_ID]?.snap) return;
    if (!doc.getFlag(MODULE_ID, FLAGS.party) || !isSandboxScene(doc.parent)) return;
    const from = tokenHex(doc);
    const h = tokenHex(doc, changes); const k = key(h.col, h.row);
    const t = store.travel();
    const js = store.journey().status;
    if (store.voyage().status !== "idle") {
      warnOnce("The party is at sea.");
      return false;
    }
    if (!game.user.isGM && js !== "idle" && js !== "paused") {
      warnOnce("The party is on a journey — the GM moves it now.");
      return false;
    }
    // One hex per move (applies to the GM too, unless the GM turns step mode off).
    if (t.stepMode && hexDistance(from, h) > 1) {
      warnOnce("One hex at a time: select the party token and click a neighbouring hex.");
      return false;
    }
    if (game.user.isGM) return; // otherwise the GM moves freely
    if (t.mode === "locked") {
      warnOnce("The GM hasn't opened travel yet.");
      return false;
    }
    if (store.terrainAt(k) === "water" && !store.hasRoad(k)) {
      warnOnce("You can't walk on water — you'll need a ship.");
      return false;
    }
    if (t.mode === "budget") {
      const set = reachableSet();
      if (set && !set.has(k)) {
        warnOnce(`That's beyond how far the GM allowed for now (${t.budgetDays} ${t.budgetDays === 1 ? "day" : "days"}).`);
        return false;
      }
    }
  });

  Hooks.on("updateToken", async (doc, changes) => {
    if (!("x" in changes || "y" in changes)) return;
    if (!doc.getFlag(MODULE_ID, FLAGS.party) || !isSandboxScene(doc.parent)) return;
    // No second "snap" move (it fought Foundry's own movement and made the token bounce):
    // the hex is read from wherever the token's centre lands.
    const to = tokenHex(doc);
    const from = lastHex.get(doc.id) ?? to;
    lastHex.set(doc.id, to);
    if (game.users.activeGM?.isSelf) {
      await waitForAnimation(doc);
      await revealHexes(hexLine(from, to)); // the whole path, not only where it stopped
    }
  });

  // Tokens dropped on a Sandbox map arrive already sized to one hex.
  Hooks.on("preCreateToken", (doc, data) => {
    const scene = doc.parent;
    if (!isSandboxScene(scene)) return;
    const size = hexTokenSize(scene);
    if (!size) return;
    const g = scene.grid.size;
    const oldW = (data.width ?? doc.width) * g, oldH = (data.height ?? doc.height) * g;
    const cx = (data.x ?? doc.x) + oldW / 2, cy = (data.y ?? doc.y) + oldH / 2;
    doc.updateSource({
      width: size, height: size,
      x: Math.round(cx - (size * g) / 2), y: Math.round(cy - (size * g) / 2),
      "flags.pf2e.linkToActorSize": false
    });
  });
}

/** Top-left position that centres the token on its hex, or null if it is already there. */
function snapTarget(doc) {
  const T = transformFor(doc.parent);
  const c = tokenCenter(doc);
  const w = T.toWorld(c.x, c.y);
  const h = hexAt(w.x, w.y);
  const hc = hexCenter(h.col, h.row);
  const cc = T.toCanvas(hc.x, hc.y);
  const { w: tw, h: th } = tokenSizePx(doc, doc.parent);
  const x = Math.round(cc.x - tw / 2), y = Math.round(cc.y - th / 2);
  return (Math.abs(x - doc.x) > 1 || Math.abs(y - doc.y) > 1) ? { x, y } : null;
}

/** Wait for the token's movement animation (if any) so fog redraws don't stutter it. */
async function waitForAnimation(doc) {
  const obj = doc.object;
  const p = obj?.movementAnimationPromise ?? obj?.animationContexts?.get?.(obj?.animationName)?.promise;
  if (p instanceof Promise) { try { await p; } catch { /* cancelled */ } }
  else await new Promise(r => setTimeout(r, 350));
}

/** Size the party token to fit inside one hex of this map (about 80% of a hex). */
export function hexTokenSize(scene) {
  const T = transformFor(scene);
  if (!T) return null;
  const hexPx = HEX_KM / T.kmPerPx;
  return Math.max(0.1, Math.round((hexPx * 0.8 / scene.grid.size) * 100) / 100);
}

export async function fitTokenToHex(tokenDoc) {
  const size = hexTokenSize(tokenDoc.parent);
  if (!size || (Math.abs(tokenDoc.width - size) < 0.01 && Math.abs(tokenDoc.height - size) < 0.01)) return;
  // PF2e keeps token size tied to creature size unless this flag is off.
  await tokenDoc.update({ width: size, height: size, "flags.pf2e.linkToActorSize": false }, { animate: false, [MODULE_ID]: { snap: true } });
  const target = snapTarget(tokenDoc);
  if (target) await tokenDoc.update(target, { animate: false, [MODULE_ID]: { snap: true } });
}

/** GM: move (or create) the party token on another sandbox scene at the same world spot, then activate it. */
export async function carryPartyTo(targetScene, { activate = true } = {}) {
  const from = partyLocation(canvas.scene);
  if (!from) return ui.notifications.warn("No party token on this map.");
  const T2 = transformFor(targetScene);
  if (!T2) return ui.notifications.warn(`${targetScene.name} isn't calibrated.`);
  const hc = hexCenter(from.hex.col, from.hex.row);
  const c = T2.toCanvas(hc.x, hc.y);
  let tok = getPartyToken(targetScene);
  if (tok) {
    const size = hexTokenSize(targetScene);
    if (size && Math.abs(tok.width - size) > 0.01) await tok.update({ width: size, height: size, "flags.pf2e.linkToActorSize": false }, { animate: false, [MODULE_ID]: { snap: true } });
    const { w, h } = tokenSizePx(tok, targetScene);
    await tok.update({ x: Math.round(c.x - w / 2), y: Math.round(c.y - h / 2) }, { animate: false, [MODULE_ID]: { snap: true } });
  } else {
    const actor = from.token.actor ?? (store.travel().partyActorUuid ? await fromUuid(store.travel().partyActorUuid) : null);
    if (!actor) return ui.notifications.warn("The party token has no actor to copy.");
    const td = await actor.getTokenDocument();
    const data = td.toObject();
    const size = hexTokenSize(targetScene);
    if (size) { data.width = size; data.height = size; foundry.utils.setProperty(data, "flags.pf2e.linkToActorSize", false); }
    const g = targetScene.grid.size;
    data.x = Math.round(c.x - (data.width * g) / 2);
    data.y = Math.round(c.y - (data.height * g) / 2);
    foundry.utils.setProperty(data, `flags.${MODULE_ID}.${FLAGS.party}`, true);
    await targetScene.createEmbeddedDocuments("Token", [data]);
  }
  if (activate) await targetScene.activate();
  else await targetScene.view();
}

export function hexLabel(k) {
  const { col, row } = parseKey(k);
  return `${col}·${row}`;
}
