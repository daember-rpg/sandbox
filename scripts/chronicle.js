/**
 * The Chronicle: what the map looked like on each day of the campaign, what happened, and the stages of
 * the plague the GM painted ahead of time. Kept on the world map, in one flag of its own:
 *   days.<n>    the drawing as that day left it (the masks are kept once, by fingerprint, in `masks`)
 *   events.<id> { day, kind, name, sub, u, v, img, pub }
 *   stages.<id> { sort: "ward" when made for a circle, wards, wardsGone, day, name, how: "show" | "quiet" | "ask", final, known, lords, gone, corruption, done }
 * Nothing is ever deleted by merging: an entry that goes away becomes null.
 */
import { MODULE_ID } from "./constants.js";
import { liveOf, lens, realDay, worldOf, newId, onPainted, preloadDomains, domainInfoSync, toWorldUV } from "./atlas.js";
import { normSeason, seasonOn } from "./seasons.js";
import { isMapScene } from "./calibration.js";
import { tellMoment, turnOf, askToShow } from "./moments.js";

const FLAG = "chronicle", path = (...k) => `flags.${MODULE_ID}.${FLAG}.${k.join(".")}`;
export const homeScene = (scene = canvas?.scene) => worldOf(scene)?.scene ?? scene;
const read = (scene) => { const c = scene?.getFlag?.(MODULE_ID, FLAG); return { days: c?.days ?? {}, masks: c?.masks ?? {}, events: c?.events ?? {}, stages: c?.stages ?? {}, delay: c?.delay ?? 0 }; };
const listOf = (o) => Object.entries(o).filter(([, x]) => x).map(([id, x]) => ({ ...x, id }));
export const eventsOf = (scene) => listOf(read(scene).events).sort((a, b) => a.day - b.day);
export const stagesOf = (scene) => listOf(read(scene).stages).sort((a, b) => a.day - b.day);
export const daysOf = (scene) => Object.entries(read(scene).days).filter(([, x]) => x).map(([d]) => Number(d)).sort((a, b) => a - b);
export const delayOf = (scene) => read(scene).delay;
export const setDelay = (scene, n) => scene.update({ [path("delay")]: Math.max(0, Math.round(n) || 0) });
/** Is this change nothing but the Chronicle writing in its book? */
export const chronicleOnly = (changes) => {
  const rest = Object.keys(changes).filter(k => !["_id", "flags", "_stats"].includes(k)), f = changes.flags ?? {};
  return !rest.length && Object.keys(f).length === 1 && Object.keys(f[MODULE_ID] ?? {}).length === 1 && FLAG in (f[MODULE_ID] ?? {});
};
const writer = () => game.user.isGM && (game.users.activeGM?.isSelf ?? game.users.activeGM?.id === game.user.id);

/* ---------------------------------------------------------------- masks, kept once */
function print(s) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  return `m${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}${s.length.toString(36)}`;
}
const pack = (url, into, sort = "") => { if (!url) return url ?? null; if (url[0] === "#") return url; const k = sort + print(url); into[k] = url; return `#${k}`; };
const unpack = (ref, masks) => typeof ref === "string" && ref[0] === "#" ? masks[ref.slice(1)] ?? null : ref ?? null;
const packLord = (l, into, sort) => ({ ...l, domain: pack(l.domain, into, sort), ...(l.base !== undefined ? { base: pack(l.base, into) } : {}) });
const unpackLord = (l, m) => ({ ...l, domain: unpack(l.domain, m), ...(l.base !== undefined ? { base: unpack(l.base, m) } : {}) });
/** Past days are only looked at: their masks are kept small, so a long campaign stays light. */
async function lighten(url) {
  const i = new Image(); i.src = url; await i.decode();
  const c = document.createElement("canvas"); c.width = i.width; c.height = i.height; c.getContext("2d").drawImage(i, 0, 0);
  const small = c.toDataURL("image/webp", 0.8); return small.length < url.length ? small : url;
}
/** The update for a set of new masks, and for those nobody points at any more. */
function maskUpdate(c, fresh, changed) {
  const up = {}, used = new Set(), see = (r) => { if (typeof r === "string" && r[0] === "#") used.add(r.slice(1)); };
  for (const x of [...Object.values({ ...c.days, ...changed.days }).map(d => d?.atlas), ...Object.values({ ...c.stages, ...changed.stages })]) {
    if (!x) continue; see(x.corruption); see(x.corruptionBase); for (const l of x.lords ?? []) { see(l.domain); see(l.base); }
  }
  for (const [k, v] of Object.entries(fresh)) if (!c.masks[k]) up[path("masks", k)] = v;
  for (const k of Object.keys(c.masks)) if (c.masks[k] && !used.has(k)) up[path("masks", k)] = null;
  return up;
}

/* ---------------------------------------------------------------- writing down the days */
const worth = (a) => !!(a.corruption || a.lords.length || a.wards.length || a.places.length || a.strokes.length);
export async function recordDay(scene) {
  if (!writer() || !scene || worldOf(scene) || !isMapScene(scene)) return;
  const a = foundry.utils.deepClone(liveOf(scene)); if (!worth(a) && !daysOf(scene).length) return;
  delete a.areas; if (scene.getFlag(MODULE_ID, "painted")) { a.places = a.places.filter(p => p.type !== "name"); a.strokes = []; }     // the land's own lettering is always today's
  const c = read(scene), day = realDay(), fresh = {};
  a.corruption = pack(a.corruption, fresh, "d"); a.lords = a.lords.map(l => packLord(l, fresh, "d"));
  const last = daysOf(scene).filter(d => d <= day).at(-1);
  if (last !== undefined && JSON.stringify(c.days[last].atlas) === JSON.stringify(a)) return;
  for (const k of Object.keys(fresh)) if (!c.masks[k]) fresh[k] = await lighten(fresh[k]).catch(() => fresh[k]);
  const entry = { atlas: a, date: dateOf(day) };
  await scene.update({ ...maskUpdate(c, fresh, { days: { [day]: entry } }), [path("days", day)]: entry });
}
export async function addEvent(scene, e) {
  if (!game.user.isGM) return;
  const id = newId();
  await scene.update({ [path("events", id)]: { day: realDay(), kind: "note", name: "", sub: "", u: null, v: null, img: null, pub: true, ...e } });
  return id;
}
/** Only what changed is written, so a name and a place given at the same moment do not undo each other. */
export const updateEvent = (scene, id, ch) => scene.update(ch === null ? { [path("events", id)]: null } : Object.fromEntries(Object.entries(ch).map(([k, v]) => [path("events", id, k), v])));

/** The whole book, taken along to another map: the update that writes it there in place of what that one had. */
export function bookFor(from, to) {
  const a = read(from), b = read(to), up = { [path("delay")]: a.delay };
  for (const k of ["days", "masks", "events", "stages"]) for (const id of new Set([...Object.keys(a[k]), ...Object.keys(b[k])])) if (a[k][id] || b[k][id]) up[path(k, id)] = a[k][id] ? foundry.utils.deepClone(a[k][id]) : null;
  return up;
}

/* ---------------------------------------------------------------- the map on any day */
function hydrate(scene, atlas) {
  const m = read(scene).masks, a = foundry.utils.deepClone(atlas);
  a.corruption = unpack(a.corruption, m); a.lords = (a.lords ?? []).map(l => unpackLord(l, m)); a.areas = liveOf(scene).areas;
  return scene.getFlag(MODULE_ID, "painted") ? onPainted(a, liveOf(scene)) : a;
}
/** Past days as they were written down; today as it is; days to come with the stages painted for them. */
export async function stateAt(scene, day) {
  const now = realDay(), days = daysOf(scene);
  if (day > now) return futureAt(scene, day);
  const last = days.filter(d => d <= day).at(-1) ?? days[0];
  return last === undefined || day === now ? liveOf(scene) : hydrate(scene, read(scene).days[last].atlas);
}
async function futureAt(scene, day, skip = null) {
  let a = foundry.utils.deepClone(liveOf(scene));
  for (const s of stagesOf(scene)) if (!s.done && s.day <= day && s.id !== skip) a = await applyStage(a, s, read(scene).masks);
  return a;
}

/* ---------------------------------------------------------------- stages */
/** `live` with what the stage changed from its own starting point: what it added is added, what it took is taken. */
async function carry(live, base, next) {
  if (live === base || !live) return live === base ? next : (base ? null : next);
  const load = async (u) => { if (!u) return null; const i = new Image(); i.src = u; await i.decode(); return i; };
  const [L, B, N] = await Promise.all([load(live), load(base), load(next)]), W = L.width, H = L.height;
  const less = (p, q) => { const c = document.createElement("canvas"); c.width = W; c.height = H; const x = c.getContext("2d"); if (p) x.drawImage(p, 0, 0, W, H); if (q) { x.globalCompositeOperation = "destination-out"; for (let i = 0; i < 3; i++) x.drawImage(q, 0, 0, W, H); } return c; };
  const out = document.createElement("canvas"); out.width = W; out.height = H; const x = out.getContext("2d");
  x.drawImage(L, 0, 0); x.drawImage(less(N, B), 0, 0);
  x.globalCompositeOperation = "destination-out"; x.drawImage(less(B, N), 0, 0);
  return out.toDataURL("image/png");
}
const PLAIN = "Circle of protection";
async function applyStage(a, s, masks) {
  a = { ...a, lords: a.lords.map(l => ({ ...l })) };
  if (s.corruption !== undefined && s.corruption !== s.corruptionBase) a.corruption = await carry(a.corruption, unpack(s.corruptionBase, masks), unpack(s.corruption, masks));
  a.lords = a.lords.filter(l => !(s.gone ?? []).includes(l.id));
  for (const raw of s.lords ?? []) {
    const { base, ...q } = unpackLord(raw, masks), l = a.lords.find(x => x.id === q.id);
    if (!l) { a.lords.push(q); continue; }
    if (l.alive === false) continue;                      // his land was freed: the plague does not take it back by itself
    l.domain = await carry(l.domain, base ?? null, q.domain);
    if (!l.actor && q.actor) Object.assign(l, { actor: q.actor, name: q.name, img: q.img, land: q.land, u: q.u, v: q.v });
    else if (!l.actor && q.name !== l.name && raw.renamed) l.name = q.name;
    if (!l.domain) a.lords = a.lords.filter(x => x !== l);
  }
  // circles: new ones are raised; of the old ones only what the stage changed is changed, and what is gone stays gone
  a.wards = a.wards.filter(w => !(s.wardsGone ?? []).includes(w.id));
  for (const raw of s.wards ?? []) {
    const q = raw.made && s.sort === "ward" && raw.made.name === PLAIN ? { ...raw, made: { ...raw.made, name: s.name } } : raw;     // the circle carries the name given on the line
    const i = a.wards.findIndex(x => x.id === q.id);
    if (i >= 0) a.wards[i] = { ...a.wards[i], ...(q.made ?? q.ch) }; else if (q.made) a.wards.push({ ...q.made });
  }
  return a;
}
/** The map as it will be once this stage has come (over today's map and the stages before it). */
export async function stageResult(scene, id) {
  const all = stagesOf(scene), s = all.find(x => x.id === id); if (!s) return null;
  let a = foundry.utils.deepClone(liveOf(scene)); const m = read(scene).masks;
  for (const q of all) { if (q.done && q.id !== id) continue; if (q.id === id) return applyStage(a, q, m); a = await applyStage(a, q, m); }
  return a;
}
/** The ground a stage is painted on: today, with every stage due before it. */
async function stageBase(scene, id) {
  let a = foundry.utils.deepClone(liveOf(scene));
  for (const q of stagesOf(scene)) { if (q.id === id) break; if (!q.done) a = await applyStage(a, q, read(scene).masks); }
  return a;
}
export async function newStage(scene, day, sort = "plague") {
  const id = newId(), n = stagesOf(scene).filter(s => (s.sort ?? "plague") === sort).length + 1;
  await scene.update({ [path("stages", id)]: { day: Math.max(realDay() + 1, Math.round(day)), sort, name: sort === "ward" ? `Circle ${n}` : `Stage ${n}`, wards: [], wardsGone: [], how: "show", final: false, known: false, lords: [], gone: [], done: null } });
  return id;
}
export function updateStage(scene, id, ch) {
  const old = read(scene).stages[id], next = ch === null ? null : { ...old, ...ch };
  // renaming the day renames the circle it raises, unless that one was given a name of its own
  if (next && ch.name && old?.sort === "ward") next.wards = (old.wards ?? []).map(w => w.made && [PLAIN, old.name].includes(w.made.name) ? { ...w, made: { ...w.made, name: ch.name } } : w);
  return scene.update({ [path("stages", id)]: next });
}
/** What the GM paints while a stage is open goes to the stage, as a difference from the ground below it. */
export async function stagePainter(scene, id) {
  const base = await stageBase(scene, id), atlas = await stageResult(scene, id);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  return { atlas, save: async (out) => {
    const c = read(scene), s = c.stages[id]; if (!s) return;
    const fresh = {}, lords = [];
    for (const l of out.lords) { const b = base.lords.find(q => q.id === l.id); if (!b || !same(b, l)) lords.push(packLord({ ...l, base: b?.domain ?? null, renamed: !!b && b.name !== l.name }, fresh)); }
    const wards = [];
    for (const w of out.wards) {
      const b = base.wards.find(q => q.id === w.id);
      if (!b) wards.push({ id: w.id, made: w });
      else if (!same(b, w)) wards.push({ id: w.id, ch: Object.fromEntries(Object.keys(w).filter(k => !same(b[k], w[k])).map(k => [k, w[k]])) });
    }
    // …and a single circle renamed in its own panel gives the day its name
    const made = wards.filter(w => w.made), name = s.sort === "ward" && made.length === 1 && made[0].made.name !== PLAIN ? made[0].made.name : s.name;
    const next = { ...s, name, wards, wardsGone: base.wards.filter(b => !out.wards.some(w => w.id === b.id)).map(b => b.id), lords, gone: base.lords.filter(b => !out.lords.some(l => l.id === b.id)).map(b => b.id), corruption: pack(out.corruption, fresh), corruptionBase: pack(base.corruption, fresh) };
    await scene.update({ ...maskUpdate(c, fresh, { stages: { [id]: next } }), [path("stages", id)]: next });
  } };
}
/** Does it only touch circles? Then it is a circle's day, not the plague's. */
export const wardStage = (s) => plagueless(s) && (s.sort === "ward" || !!(s.wards?.length || s.wardsGone?.length));
const plagueless = (s) => !(s.lords?.length || s.gone?.length || (s.corruption ?? null) !== (s.corruptionBase ?? null));
export const stageEmpty = (s) => !(s.wards?.length || s.wardsGone?.length || s.lords?.length || s.gone?.length || (s.corruption ?? null) !== (s.corruptionBase ?? null));

export const tideLine = (s) => s.final ? "nothing is left untouched" : "the corruption advances";
/** The stage comes: the whole stain moves at once, and from then on it is the map. */
export async function arrive(scene, id, show) {
  const s = stagesOf(scene).find(x => x.id === id); if (!s || s.done) return;
  const next = await stageResult(scene, id);
  const moved = (s.lords ?? []).map(l => next.lords.find(q => q.id === l.id)).filter(l => l?.domain && !l.secret && l.alive !== false);
  await preloadDomains(moved.map(l => l.domain));
  const infos = moved.map(l => ({ l, i: domainInfoSync(l.domain) })).filter(q => q.i);
  let where = { u: 0.5, v: 0.5, far: 0.6, r: 0.35 };
  if (infos.length) {
    const box = infos.reduce((b, { i }) => [Math.min(b[0], i.box[0]), Math.min(b[1], i.box[1]), Math.max(b[2], i.box[2]), Math.max(b[3], i.box[3])], [1, 1, 0, 0]);
    const k = scene.width / scene.height || 4 / 3, w = box[2] - box[0], h = (box[3] - box[1]) / k;
    where = { u: (box[0] + box[2]) / 2, v: (box[1] + box[3]) / 2, far: +(Math.hypot(w, h) / 2).toFixed(4), r: Math.max(0.12, Math.min(0.4, Math.hypot(w, h) / 2)) };
  }
  const tale = { kind: "tide", ...where, stage: id, grow: true, name: s.name, over: s.final ? "The end of the land" : null, sub: s.motto ?? tideLine(s) };
  // a day of circles: the first one raised, or broken, is the scene
  const before = liveOf(scene).wards, change = wardStage(s) ? next.wards.map(w => ({ w, b: before.find(q => q.id === w.id) })).find(({ w, b }) => !w.broken !== !(b?.broken ?? true)) : null;
  if (wardStage(s)) {
    const w = change?.w, broke = !!w?.broken;
    const scenes = w ? { kind: broke ? "wardfall" : "ward", u: w.u, v: w.v, km: w.km, script: w.script ?? null, inscription: w.inscription ?? null, color: w.color ?? null, name: w.name === PLAIN ? s.name : w.name, sub: broke ? "The circle is broken" : w.motto ?? "The darkness cannot cross this line" } : null;
    if (scenes && show) { await tellMoment(scenes, scene); await turnOf(scenes.kind); }
    else if (scenes) Hooks.callAll("tarlanSandbox.moment", { ...scenes, hidden: !w.revealed }, scene);
  }
  else if (show && infos.length) { await tellMoment(tale, scene); await turnOf("tide"); }
  else if (show) await tellMoment({ ...tale, grow: false, stage: null }, scene);
  else Hooks.callAll("tarlanSandbox.moment", { ...tale, hidden: true }, scene);
  const out = await stageResult(scene, id);              // the map may have changed while we watched
  await scene.update({ [`flags.${MODULE_ID}.atlas`]: { ...out, areas: liveOf(scene).areas }, [path("stages", id)]: { ...s, id: null, done: realDay() } });
  if (s.final) { ChatMessage.create({ whisper: ChatMessage.getWhisperRecipients("GM"), speaker: { alias: "Chronicle" }, content: `<p><b>${foundry.utils.escapeHTML?.(scene.name) ?? scene.name}</b>: the last stage has come.</p>` }); Hooks.callAll("tarlanSandbox.landConsumed", scene); }
}
let arriving = false;
/** The GM's screen: bring in every stage whose day has come. Several at once (a long journey): only the last is shown. */
export async function checkStages() {
  if (!writer() || arriving) return;
  arriving = true;
  try {
    for (const scene of game.scenes) {
      if (scene.getFlag(MODULE_ID, "mapRole") === "none") continue;
      const due = stagesOf(scene).filter(s => !s.done && s.day <= realDay() && !waved.has(`${s.id}:${realDay()}`));
      if (!due.length) continue;
      if (lens) await (await import("./apps/chronicle-bar.js")).shut();
      for (const [i, s] of due.entries()) {
        let show = s.how !== "quiet" && i === due.length - 1;
        if (s.how === "ask") {
          const ask = await askToShow(`${s.name}: its day has come`, wardStage(s) ? "<p>The circles change as you set them for this day.</p>" : "<p>The corruption advances to the stage you painted.</p>", show);
          if (!ask) { waved.add(`${s.id}:${realDay()}`); break; }        // not yet: asked again tomorrow, or bring it in from the Chronicle
          show = ask.show;
        }
        await arrive(scene, s.id, show);
      }
    }
  } catch (err) { console.error(`${MODULE_ID} | stages`, err); }
  finally { arriving = false; }
}
const waved = new Set();

/* ---------------------------------------------------------------- dates */
const kronos = () => { const m = game.modules.get("foundry-kronos"); return m?.active ? m.api : null; };
const COMMON = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
function calendarDay(day) {
  const k = kronos(); let now, cal; try { now = k?.getDate?.(); cal = k?.getCalendar?.(); } catch { return null; }
  if (!now || !cal || !Number.isFinite(now.month) || !Number.isFinite(now.day)) return null;
  let diff = Math.floor(day) - realDay();
  if (!cal.monthDays) {
    const t = new Date(Date.UTC(2000, 0, 1)); t.setUTCFullYear(now.year - (cal.yearOffset ?? 0), now.month - 1, now.day + diff);
    return { year: t.getUTCFullYear() + (cal.yearOffset ?? 0), month: t.getUTCMonth() + 1, day: t.getUTCDate(), cal };
  }
  const len = cal.monthDays; let { year, month } = now, d = now.day + diff;
  while (d > len[month - 1]) { d -= len[month - 1]; if (++month > len.length) { month = 1; year++; } }
  while (d < 1) { if (--month < 1) { month = len.length; year--; } d += len[month - 1]; }
  return { year, month, day: d, cal };
}
export function dateOf(day) {
  const c = calendarDay(day); if (!c) { const n = Math.floor(day) - realDay(); return n === 0 ? "Today" : n < 0 ? `${-n} ${n === -1 ? "day" : "days"} ago` : `In ${n} ${n === 1 ? "day" : "days"}`; }
  return `${c.day} ${c.cal.months?.[c.month - 1] ?? c.month} ${c.year}${c.cal.era ? ` ${c.cal.era}` : ""}`;
}
/** Season and how far through it, by the calendar's own boundaries. */
export function seasonAt(day) {
  const c = calendarDay(day), bounds = c?.cal.seasons;
  if (!bounds?.length) { const s = seasonOn(day); return s ? { season: s.season, p: s.p } : null; }
  const len = c.cal.monthDays ?? COMMON, at = (m, d) => len.slice(0, m - 1).reduce((a, b) => a + b, 0) + d, year = len.reduce((a, b) => a + b, 0);
  const st = bounds.map(b => ({ s: b.season, d: at(b.month, b.day) })).sort((a, b) => a.d - b.d), n = Math.min(year, at(c.month, c.day));
  let i = st.length - 1; for (let k = 0; k < st.length; k++) if (n >= st[k].d) i = k; if (n < st[0].d) i = st.length - 1;
  const from = n >= st[i].d ? st[i].d : st[i].d - year, nx = st[(i + 1) % st.length].d, to = nx > from ? nx : nx + year;
  const season = normSeason(st[i].s); return season ? { season, p: Math.max(0, Math.min(1, (n - from) / Math.max(1, to - from))) } : null;
}

/* ---------------------------------------------------------------- listening */
export function registerChronicle() {
  let timer = null; const due = new Set();
  const later = (scene) => { due.add(scene.id); clearTimeout(timer); timer = setTimeout(async () => { const ids = [...due]; due.clear(); for (const id of ids) await recordDay(game.scenes.get(id)).catch(err => console.warn(`${MODULE_ID} | chronicle`, err)); }, 3000); };
  Hooks.on("updateScene", (scene, ch) => { if (writer() && ch.flags?.[MODULE_ID]?.atlas) later(scene); });
  Hooks.once("ready", () => { if (!writer()) return; for (const s of game.scenes) if (s.getFlag(MODULE_ID, "atlas") && !daysOf(s).length) later(s); setTimeout(checkStages, 4000); });
  let last = null;
  Hooks.on("updateWorldTime", () => { const d = realDay(); if (d === last) return; const first = last === null; last = d; import("./apps/chronicle-bar.js").then(C => C.refresh()); if (!first || d) checkStages(); });
  Hooks.on("tarlanSandbox.moment", (m, scene) => {
    if (m.kind === "chronicle" || !m.name || !writer()) return;
    const w = worldOf(scene), at = w && Number.isFinite(m.u) ? toWorldUV(w.area, m.u, m.v) : m;
    addEvent(w?.scene ?? scene, { day: Number.isFinite(m.day) ? m.day : realDay(), kind: m.kind, name: m.name, sub: m.sub ?? "", u: at.u ?? null, v: at.v ?? null, img: m.img ?? null, pub: !m.hidden });
  });
  // a victory buys time: the stages still to come are pushed back
  Hooks.on("tarlanSandbox.lordFell", async (l, scene) => {
    const n = delayOf(scene); if (!n) return;
    const up = {}; for (const s of stagesOf(scene)) if (!s.done && s.day > realDay() && !wardStage(s)) up[path("stages", s.id, "day")] = s.day + n;
    if (Object.keys(up).length) { await scene.update(up); ui.notifications.info(`The coming stages are ${n} days further away.`); }
  });
}
