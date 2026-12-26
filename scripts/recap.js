/**
 * Sessions, and what is told at the start of one: "Previously in Tarlan". The map itself is the film: it flies
 * from place to place through what happened since last time. The GM picks the scenes and may change every line.
 * World setting `sessions`: [{ n, at (real time), day }]
 */
import { MODULE_ID } from "./constants.js";
import { realDay, fromUV, mapRect } from "./atlas.js";
import { homeScene, eventsOf, dateOf } from "./chronicle.js";
import { tellMoment, takeStage, fitName } from "./moments.js";
import { isMapScene } from "./calibration.js";

const esc = (t) => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export const sessions = () => { try { return game.settings.get(MODULE_ID, "sessions") ?? []; } catch { return []; } };
export const sessionNow = () => sessions().at(-1) ?? null;
export async function beginSession() {
  const list = sessions(), s = { n: (list.at(-1)?.n ?? 0) + 1, at: Date.now(), day: realDay() };
  await game.settings.set(MODULE_ID, "sessions", [...list, s].slice(-200)); Hooks.callAll("tarlanSandbox.session", s); return s;
}
/** The map the campaign lives on: this one, or the one that holds the story. */
export function campaignMap() {
  const here = homeScene(); if (here && isMapScene(here) && !here.getFlag(MODULE_ID, "secret")) return here;
  const f = (s, k) => s.getFlag(MODULE_ID, k), maps = [...game.scenes].filter(s => !f(s, "secret") && f(s, "mapRole") !== "none" && isMapScene(s));
  return maps.find(s => f(s, "chronicle") && f(s, "painted")) ?? maps.find(s => f(s, "chronicle")) ?? maps[0] ?? null;
}
/** What was told since the last session began. A session just begun looks back at the one before it. */
export function sinceLast(scene) {
  const told = eventsOf(scene).filter(e => e.pub && e.name && !e.wait && e.day <= realDay()), list = sessions(), now = list.at(-1);
  const fresh = now && Date.now() - now.at < 3 * 3600e3 && !told.some(e => e.at > now.at), mark = fresh ? list.at(-2) : now;
  const mine = mark ? told.filter(e => e.at ? e.at >= mark.at : e.day >= mark.day) : [];
  return { told, mine: (mine.length ? mine : told.slice(-5)).slice(-12) };
}
export async function openRecap(scene = campaignMap()) {
  if (!game.user.isGM) return; if (!scene) return ui.notifications.warn("There is no world map to tell the story on.");
  const { told, mine } = sinceLast(scene); if (!told.length) return ui.notifications.warn("The Chronicle has nothing to tell yet.");
  const ids = new Set(mine.map(e => e.id)), rows = told.slice(-40).map(e => `<div class="ts-recap-row"><input type="checkbox" name="on" value="${esc(e.id)}" ${ids.has(e.id) ? "checked" : ""} aria-label="Show ${esc(e.name)}"><div><b>${esc(e.name)}</b><small>${esc(dateOf(e.day))}</small></div><input type="text" name="line" data-id="${esc(e.id)}" maxlength="160" value="${esc(e.sub)}" placeholder="nothing"></div>`).join("");
  const n = sessionNow()?.n, pick = await foundry.applications.api.DialogV2.wait({
    window: { title: "Previously…" }, classes: ["tarlan-sandbox", "embermark", "ts-place-dialog", "ts-recap-dialog"], position: { width: 620 },
    content: `<label class="ts-moment-sub">It opens with <input type="text" name="over" maxlength="60" value="Previously in"></label><label class="ts-moment-sub">Title <input type="text" name="name" maxlength="60" value="${esc(scene.name)}"></label>
      <div class="ts-recap-list">${rows}</div><label class="ts-moment-sub">It ends with <input type="text" name="end" maxlength="140" value="${n ? `Session ${n}` : "The story goes on"}"></label>`,
    buttons: [{ action: "go", label: "Play it for everyone", icon: "fa-solid fa-play", default: true, callback: (_e, b) => { const f = b.form, lines = Object.fromEntries([...f.querySelectorAll("[name=line]")].map(i => [i.dataset.id, i.value.trim()])); return { over: f.elements.over.value.trim(), name: f.elements.name.value.trim(), end: f.elements.end.value.trim(), ids: [...f.querySelectorAll("[name=on]")].filter(i => i.checked).map(i => i.value), lines }; } },
      { action: "no", label: "Not now", icon: "fa-solid fa-xmark", callback: () => null }], rejectClose: false
  }).catch(() => null);
  if (!pick || typeof pick !== "object") return;
  const beats = told.filter(e => pick.ids.includes(e.id)).map(e => ({ name: e.name, sub: pick.lines[e.id] || null, over: dateOf(e.day), u: e.u ?? null, v: e.v ?? null, img: e.img ?? null, blood: ["rise", "emerge", "tide", "wardfall"].includes(e.kind) }));
  return tellMoment({ kind: "recap", over: pick.over || null, name: pick.name || scene.name, sub: pick.end || null, beats }, scene);
}

/* ---------------------------------------------------------------- the film */
const read = (b) => Math.min(8200, 3300 + 48 * ((b.sub ?? "").length + b.name.length * .5));
export function playRecap(scene, m) {
  if (scene.id !== canvas.scene?.id || !canvas.ready) return;
  let still = true; try { still = !game.settings.get(MODULE_ID, "moments"); } catch { /* bench */ }
  const back = { x: canvas.stage.pivot.x, y: canvas.stage.pivot.y, scale: canvas.stage.scale.x }, timers = [], after = (ms, f) => timers.push(setTimeout(f, ms));
  document.getElementById("tarlan-sandbox-moment")?.remove();
  const el = document.createElement("div"); el.id = "tarlan-sandbox-moment"; el.className = "gold recap"; el.setAttribute("role", "status"); document.body.append(el);
  let over = false; const leave = takeStage(end);
  document.body.classList.add("ts-moment-on"); void el.offsetWidth; el.classList.add("on", "dark");
  function say(b, wait = 60) {
    el.querySelector(".tsm-title")?.remove(); el.classList.remove("named"); el.classList.toggle("blood", !!b.blood); el.classList.toggle("gold", !b.blood);
    const t = document.createElement("div"); t.className = "tsm-title"; const add = (c, s) => { if (s) t.append(fitName(Object.assign(document.createElement("div"), { className: c, textContent: s }), s)); };
    if (b.img) { const f = document.createElement("div"), i = document.createElement("img"); f.className = "tsm-face"; i.alt = ""; i.onerror = () => f.remove(); i.src = b.img; f.append(i); t.append(f); }
    add("tsm-over", b.over); add("tsm-name", b.name); t.append(Object.assign(document.createElement("i"), { className: "tsm-rule" })); add("tsm-sub", b.sub);
    el.append(t); void t.offsetWidth; after(wait, () => el.classList.add("named"));
  }
  const r = mapRect(), whole = Math.min(innerWidth / r.width, innerHeight / r.height), min = CONFIG?.Canvas?.minZoom ?? .1;
  const go = (b, ms) => { if (still) return; const put = Number.isFinite(b?.u) && Number.isFinite(b?.v), at = put ? fromUV(b.u, b.v) : { x: r.x + r.width / 2, y: r.y + r.height / 2 }; canvas.animatePan({ x: at.x, y: at.y, scale: Math.max(min, Math.min(CONFIG?.Canvas?.maxZoom ?? 3, whole * (put ? 3.1 : 1.05))), duration: ms }); };
  let t = 400; const beats = m.beats ?? [];
  after(t, () => say({ over: m.over, name: m.name })); go(beats[0], 10); t += 4300;
  beats.forEach((b, i) => {
    after(t, () => { el.classList.remove("named", "dark"); if (i) go(b, 1700); }); t += i ? 900 : 700;
    after(t, () => say(b, 500)); t += read(b);
  });
  after(t, () => { el.classList.remove("named"); go(null, 2200); Hooks.callAll("tarlanSandbox.recapTrail", scene); }); t += 1500;
  after(t, () => say({ over: dateOf(realDay()), name: m.sub ?? "The story goes on" })); t += 4200;
  after(t, () => end());
  function end() {
    if (over) return; over = true; timers.forEach(clearTimeout); leave(); document.body.classList.remove("ts-moment-on"); el.classList.add("out"); setTimeout(() => el.remove(), 900);
    if (!still && canvas?.ready && canvas.scene?.id === scene.id) canvas.animatePan({ ...back, duration: 1400 });
  }
}
export function registerSessions() { game.settings.register(MODULE_ID, "sessions", { scope: "world", config: false, type: Array, default: [] }); }
