/**
 * The session bar: one small strip with only what the GM needs while playing. Pass the days, show an entry,
 * raise or break a circle, deal with a lord, reveal a place, call everyone to the map, tell what came before.
 */
import { MODULE_ID } from "../constants.js";
import { liveOf, realDay } from "../atlas.js";
import { PLACE_TYPES } from "../atlas-places.js";
import * as T from "../atlas-tools.js";
import { eventsOf, stagesOf, dateOf, updateEvent, tellEntry, EVENT_ICON } from "../chronicle.js";
import { openRitual } from "../ritual.js";
import { assemble } from "../gather.js";
import { scriptOf, colorOf } from "../runes.js";
import { sessionNow, beginSession, openRecap, campaignMap } from "../recap.js";

const esc = (t) => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
let el = null, open = null, busy = false;
const PARTS = [["days", "fa-sun", "Days"], ["show", "fa-feather", "Entries"], ["ward", "fa-shield-halved", "Circles"], ["lord", "fa-skull", "Corruption"], ["place", "fa-location-dot", "Places"], ["story", "fa-book-open", "Session"]];
export const extra = [];                                 // other parts of the module add theirs: [id, icon, label, html(scene), act(what, id, scene)]
const days = (n) => n === 0 ? "today" : n > 0 ? `in ${n} ${n === 1 ? "day" : "days"}` : `${-n} ${n === -1 ? "day" : "days"} ago`;
const row = (icon, name, sub, acts) => `<li><i class="fa-solid ${icon}"></i><div><b>${esc(name)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</div>${acts}</li>`;
const act = (what, id, label, cls = "") => `<button type="button" class="ts-btn ${cls}" data-s="${what}" data-id="${esc(id)}">${label}</button>`;
const list = (rows, none) => rows.length ? `<ul>${rows.join("")}</ul>` : `<p class="ts-muted">${none}</p>`;

function panel(scene) {
  const now = realDay(), a = scene ? liveOf(scene) : { lords: [], wards: [], places: [] };
  if (open === "days") {
    const next = scene ? [...eventsOf(scene).filter(e => e.wait && e.day > now), ...stagesOf(scene).filter(s => !s.done && s.day > now)].sort((p, q) => p.day - q.day)[0] : null;
    return `<h3>${esc(dateOf(now))}</h3><div class="ts-ses-row">${[1, 3, 7].map(n => act("pass", n, `+${n} ${n === 1 ? "day" : "days"}`)).join("")}</div>${next ? `<ul>${row("fa-hourglass-half", next.name, `planned ${days(next.day - now)}`, act("pass", next.day - now, "Go to that day"))}</ul>` : `<p class="ts-muted">Nothing is planned in the Chronicle.</p>`}`;
  }
  if (open === "show") {
    const all = scene ? eventsOf(scene).filter(e => e.name) : [], ahead = all.filter(e => e.day > now).slice(0, 8), past = all.filter(e => e.day <= now).slice(-10).reverse();
    return list([...ahead, ...past].map(e => row(EVENT_ICON[e.kind] ?? EVENT_ICON.note, e.name, `${days(e.day - now)}${e.pub && !e.wait ? "" : " · only you know"}`, act("tell", e.id, e.day > now ? "Today, now" : "Show"))), "The Chronicle has no entries yet.");
  }
  if (open === "ward") return list(a.wards.map(w => row(w.broken ? "fa-burst" : "fa-shield-halved", w.name, w.broken ? "broken" : w.revealed ? "standing" : "not raised yet", w.revealed && !w.broken ? act("break", w.id, "Break it") : act("ritual", w.id, "Ritual") + act("raise", w.id, "Raise it"))), "No circles on this map. Make one with the Cartographer.");
  if (open === "lord") return list(a.lords.map(l => { const dead = l.alive === false; return row(dead ? "fa-seedling" : "fa-skull", l.name, dead ? "fallen, the land heals" : l.secret || !l.revealed ? "your players have not seen it" : l.actor ? "rules his land" : "no lord", dead ? act("rise", l.id, "Rises again") : (l.secret || !l.revealed ? act("unleash", l.id, "Unleash") : "") + (l.actor ? act("fall", l.id, "He falls", "danger") : "")); }), "No corruption on this map.");
  if (open === "place") return list(a.places.filter(p => !p.revealed && p.name).map(p => row(PLACE_TYPES[p.type]?.fa ?? "fa-location-dot", p.name, PLACE_TYPES[p.type]?.label, act("reveal", p.id, "Reveal"))), "Your players already know every place.");
  if (open === "story") { const s = sessionNow(); return `<h3>${s ? `Session ${s.n}` : "No session yet"}</h3>${s ? `<p class="ts-muted">Began on ${esc(dateOf(s.day))}.</p>` : ""}<div class="ts-ses-col">${act("begin", "", `Begin session ${(s?.n ?? 0) + 1}`)}${act("recap", "", "Tell what came before")}${act("gather", "", "Bring everyone to the map")}${act("chronicle", "", "Open the Chronicle")}${act("sweep", "", "Take things off the map")}${act("report", "", `<i class="fa-solid fa-bug"></i> Something looks wrong: make a report`)}</div>`; }
  return extra.find(x => x[0] === open)?.[3](scene) ?? "";
}
function draw() {
  if (!el) return; const scene = campaignMap(), top = el.querySelector(".ts-ses-panel ul")?.scrollTop ?? 0;
  el.innerHTML = `<div class="ts-ses-strip"><span class="ts-ses-grip" title="Drag"><i class="fa-solid fa-grip-vertical"></i></span>${[...PARTS.slice(0, 5), ...extra, PARTS[5]].map(([id, icon, label]) => `<button type="button" data-part="${id}" aria-expanded="${open === id}" class="${open === id ? "on" : ""}"><i class="fa-solid ${icon}"></i><span>${label}</span></button>`).join("")}<button type="button" class="ts-ses-x" data-s="close" aria-label="Close"><i class="fa-solid fa-xmark"></i></button></div>${open ? `<div class="ts-ses-panel ${busy ? "busy" : ""}">${panel(scene)}</div>` : ""}`;
  const ul = el.querySelector(".ts-ses-panel ul"); if (ul) ul.scrollTop = top;
  el.classList.toggle("up", el.offsetTop > innerHeight * .55);
}
/** The tools work on the map on screen: go there first. */
async function toMap(scene) { if (canvas.scene?.id === scene.id) return; await scene.view(); for (let i = 0; i < 80 && !(canvas.ready && canvas.scene?.id === scene.id); i++) await new Promise(r => setTimeout(r, 100)); }
async function run(what, id) {
  const scene = campaignMap(); if (what === "close") return shut();
  if (what === "pass") return game.time.advance(86400 * Number(id));
  if (what === "report") return (await import("../report.js")).report();
  if (!scene) return ui.notifications.warn("There is no world map in this world yet.");
  if (what === "begin") { await beginSession(); return openRecap(scene); }
  if (what === "recap") return openRecap(scene);
  if (what === "gather") return assemble(scene, null, { stay: true, force: true });
  if (what === "sweep") {
    const row = (k, l) => `<label class="ts-check"><input type="checkbox" name="${k}"> ${l}</label>`, keys = ["marks", "rumours", "trail", "realms", "ships"], pick = await foundry.applications.api.DialogV2.wait({ window: { title: "Take things off the map" }, classes: ["tarlan-sandbox", "embermark", "ts-place-dialog"],
      content: `<p>What goes? It cannot be brought back. The Chronicle keeps its entries: its own broom cleans those.</p>${row("marks", "Everyone's marks")}${row("rumours", "Every rumour")}${row("trail", "The party's trail")}${row("realms", "Every kingdom")}${row("ships", "Ships and creatures")}`,
      buttons: [{ action: "go", label: "Take them off", icon: "fa-solid fa-broom", callback: (_e, f) => Object.fromEntries(keys.map(k => [k, f.form.elements[k].checked])) }, { action: "no", label: "Leave it", default: true, callback: () => null }], rejectClose: false }).catch(() => null);
    return pick && typeof pick === "object" ? (await import("../marks.js")).sweepMap(scene, pick) : null;
  }
  if (what === "tell") { const e = eventsOf(scene).find(q => q.id === id), day = Math.min(e.day, realDay()); if (!e.pub || e.wait || day !== e.day) await updateEvent(scene, id, { day, wait: false, pub: true, at: Date.now() }); return tellEntry(scene, { ...e, day }); }
  for (const x of extra) if (what.startsWith(`${x[0]}-`)) return x[4](what.slice(x[0].length + 1), id, scene);
  await toMap(scene);
  if (what === "chronicle") return (await import("./chronicle-bar.js")).toggle();
  if (what === "raise") return T.raiseWard(id); if (what === "break") return T.toggleWard(id);
  if (what === "ritual") { const w = liveOf(scene).wards.find(q => q.id === id); return openRitual({ ...w, script: scriptOf(w), color: colorOf(w) }, () => T.raiseWard(id)); }
  if (what === "fall") return T.defeatLord(id); if (what === "rise") return T.restoreLord(id); if (what === "unleash") return T.unleashArea(id);
  if (what === "reveal") return T.showPlace(id);
}
export const isOpen = () => !!el;
export const toggle = () => el ? shut() : show();
export function shut() { el?.remove(); el = null; open = null; game.settings.set(MODULE_ID, "sessionBar", { ...pos(), on: false }); }
const pos = () => { try { return game.settings.get(MODULE_ID, "sessionBar") ?? {}; } catch { return {}; } };
const place = (x, y) => { el.style.left = `${Math.max(4, Math.min(innerWidth - el.offsetWidth - 4, x))}px`; el.style.top = `${Math.max(4, Math.min(innerHeight - 50, y))}px`; };
export function show() {
  if (el || !game.user.isGM) return;
  el = document.createElement("div"); el.id = "tarlan-sandbox-session"; el.className = "tarlan-sandbox embermark"; document.body.append(el); draw();
  const p = pos(); place(p.x ?? (innerWidth - el.offsetWidth) / 2, p.y ?? 54); draw();
  game.settings.set(MODULE_ID, "sessionBar", { ...p, on: true });
  el.addEventListener("click", async (e) => {
    const part = e.target.closest("[data-part]")?.dataset.part, b = e.target.closest("[data-s]"); if (part) { open = open === part ? null : part; return draw(); }
    if (!b || busy) return; if (b.dataset.s === "close") return shut();
    busy = true; draw(); try { await run(b.dataset.s, b.dataset.id); } catch (err) { console.error(`${MODULE_ID} | session bar`, err); } finally { busy = false; draw(); }
  });
  el.addEventListener("pointerdown", (e) => {
    if (!e.target.closest(".ts-ses-grip")) return; e.preventDefault(); const dx = e.clientX - el.offsetLeft, dy = e.clientY - el.offsetTop;
    const move = (ev) => el && place(ev.clientX - dx, ev.clientY - dy), up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); if (!el) return; game.settings.set(MODULE_ID, "sessionBar", { on: true, x: el.offsetLeft, y: el.offsetTop }); draw(); };
    addEventListener("pointermove", move); addEventListener("pointerup", up);
  });
}
let soon = null; export const refresh = () => { if (!el) return; clearTimeout(soon); soon = setTimeout(draw, 120); };
export function registerSessionBar() {
  game.settings.register(MODULE_ID, "sessionBar", { scope: "client", config: false, type: Object, default: {} });
  game.keybindings.register(MODULE_ID, "sessionBar", { name: "Open the session bar (Tarlan Sandbox)", restricted: true, editable: [{ key: "KeyB", modifiers: ["Shift"] }], onDown: () => { toggle(); return true; } });
  Hooks.once("ready", () => { if (game.user.isGM && pos().on) show(); });
  Hooks.on("updateWorldTime", refresh); Hooks.on("canvasReady", refresh); Hooks.on("tarlanSandbox.session", refresh);
  Hooks.on("updateScene", (_s, ch) => { if (ch.flags?.[MODULE_ID]) refresh(); });
}
