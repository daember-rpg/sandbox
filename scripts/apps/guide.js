/**
 * The Guide: short lessons on the map itself. A card says what to do, a ring shows where, and the
 * lesson moves on when it is done. Lessons that draw work on a copy of the map that is thrown away,
 * so nothing tried here reaches the campaign or the players.
 */
import { MODULE_ID } from "../constants.js";
import { lens, setLens, liveOf, atlasOf, worldOf, practising } from "../atlas.js";
import { applySeasons, meltNext } from "../seasons.js";
import { isMapScene } from "../calibration.js";
import { view } from "../atlas-places.js";
import { onAtlasChanged, setCartoTool, clearUndo, carto, togglePlayerView } from "../atlas-tools.js";
import { Cartographer } from "./cartographer.js";
import * as Chronicle from "./chronicle-bar.js";

const esc = (t) => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const CARTO = "#tarlan-sandbox-cartographer, .ts-carto", tool = (t) => `.ts-carto [data-tool="${t}"]`, control = (t) => `[data-tool="${MODULE_ID}-${t}"]`;
const pick = (t, text, label) => ({ text, target: tool(t), done: () => carto.tool === t, help: () => setCartoTool(t), before: () => showCarto(), title: `Pick ${label}` });
const showCarto = () => { if (!document.querySelector(CARTO)) Cartographer.show(); };
const count = (k) => atlasOf()[k].length;

/* `practice` works on the copy; `done` moves on by itself; `help` is the "Do it for me" button. */
const LESSONS = [
  { id: "start", icon: "fa-compass", title: "Finding your way", about: "Where everything is", practice: true, steps: [
    { title: "The feather", text: "Everything you draw starts in the <b>Cartographer</b>. Open it with the feather in the Token controls, or press <b>Shift+M</b>.", target: control("cartographer"), done: () => !!document.querySelector(CARTO), help: () => Cartographer.show() },
    { title: "Your tools", text: "Pick one, then work on the map. Click it again to put it down. The line below them always says what the tool does.", target: ".ts-carto .ts-carto-group" },
    { title: "Nothing is final", text: "<b>Undo</b>, or Ctrl+Z, takes back your last steps.", target: '.ts-carto [data-action="undo"]' },
    { title: "See what they see", text: "Turn on <b>As player</b> to check what is still secret. Click it again to come back.", target: '.ts-carto [data-action="playerView"]', done: () => view.asPlayer, help: () => togglePlayerView() },
    { title: "Back to your own eyes", text: "Turn it off again.", target: '.ts-carto [data-action="playerView"]', done: () => !view.asPlayer, help: () => togglePlayerView() }
  ] },
  { id: "places", icon: "fa-location-dot", title: "Towns and names", about: "Put a place on the map", practice: true, steps: [
    pick("place", "The small icons below the tools choose what you are adding: a capital, a town, a village, a castle, a danger, a name.", "Places"),
    { title: "Add a town", text: "Click anywhere on the land, give it a name and press <b>Add place</b>. On a painted map you also choose its picture and how big it is.", map: true, was: () => count("places"), done: (n) => count("places") > n },
    { title: "Move its name", text: "Drag the <b>name</b> to put it where it reads best. Drag the town itself and both move.", map: true, was: () => JSON.stringify(atlasOf().places), done: (p) => JSON.stringify(atlasOf().places) !== p },
    { title: "Let them discover it", text: "Click a place to open it. <b>Reveal to everyone</b> takes every player there, with its name in large letters. The <b>Gazetteer</b> lists all your places.", target: '.ts-carto [data-action="gazetteer"]' }
  ] },
  { id: "corruption", icon: "fa-skull", title: "Corruption and its lords", about: "Paint it, unleash it, defeat it", practice: true, steps: [
    pick("lords", "Corrupted land is painted in areas.", "Corruption"),
    { title: "Paint an area", text: "Hold the button and paint over some clean land. Only you see it for now.", map: true, was: () => count("lords"), done: (n) => count("lords") > n },
    { title: "Its panel", text: "A click inside an area opens this panel. Name it here. A lord is optional: drag an <b>NPC</b> from the sidebar onto it.", target: ".ts-area-hud:not(.ts-ward-hud)" },
    { title: "Unleash it", text: "When the moment comes at the table, this makes the corruption well up before everyone. Try it: only you will see this one.", target: '.ts-area-hud [data-a="unleash"]', was: () => atlasOf().lords.filter(l => !l.secret).length, done: (n) => atlasOf().lords.filter(l => !l.secret).length > n },
    { title: "Growing and shrinking", text: "Start a stroke <b>inside</b> an area to grow it, or hold <b>Alt</b> to rub it out.", map: true },
    { title: "When a lord falls", text: "If he dies in combat you are asked whether his land heals. You can also press <b>Defeated!</b> in his panel. The land clears over days of game time." }
  ] },
  { id: "circles", icon: "fa-shield-halved", title: "Circles of protection", about: "Land the corruption cannot touch", practice: true, steps: [
    pick("ward", "A ritual or an artifact can hold the corruption back.", "Wards"),
    { title: "Raise a circle", text: "Click on the map where it should stand.", map: true, was: () => count("wards"), done: (n) => count("wards") > n },
    { title: "Runes and size", text: "Choose the script, write an inscription the players can decipher, and set the radius. You can also drag the <b>line of the circle</b> on the map.", target: ".ts-ward-hud" },
    { title: "Show it", text: "Until it is raised, only you see it and it holds nothing back. <b>Raise it before everyone</b> plays the scene for the table. <b>Ritual with the players</b> lets them raise it together. If the circle breaks one day, this panel is where you say so.", target: '.ts-ward-hud [data-a="raise"]' }
  ] },
  { id: "chronicle", icon: "fa-timeline", title: "The Chronicle", about: "Look back at the campaign", steps: [
    { title: "Open it", text: "Your players have this button too. Or press <b>Shift+T</b>.", target: control("chronicle"), done: () => Chronicle.isOpen(), help: () => Chronicle.open() },
    { title: "Go back in time", text: "Drag the round handle to the left. The map returns to that day. If the Chronicle is still young, there is little to see yet.", target: ".ts-chr-track", was: () => lens?.mode === "view", done: (w) => !w && lens?.mode === "view" },
    { title: "It writes itself", text: "Every scene you show on the map leaves a mark here. Use <b>Write</b> to add your own, then click the map where it happened.", target: '#tarlan-sandbox-chronicle [data-c="note"]' },
    { title: "The recap", text: "<b>Play for everyone</b> shows the campaign so far to the whole table. A good way to open a session.", target: '#tarlan-sandbox-chronicle [data-c="perform"]' }
  ] },
  { id: "stages", icon: "fa-hourglass-half", title: "Stages of the plague", about: "Paint what is still to come", steps: [
    { title: "Open the Chronicle", text: "The right half of the line, after today, is the future. Only you see it.", target: control("chronicle"), done: () => Chronicle.isOpen(), help: () => Chronicle.open() },
    { title: "Pin a day", text: "<b>Stage</b> adds a skull to the line. Drag it to any day. This one is real, so press it when you are ready; a stage can be deleted.", target: '#tarlan-sandbox-chronicle [data-c="stage"]' },
    { title: "Paint it ahead", text: "Click a skull, then <b>Paint this stage</b>. You paint the corruption as it will be on that day, and today's map stays as it is.", target: "#tarlan-sandbox-chronicle .ts-chr-ahead" },
    { title: "It comes by itself", text: "When the calendar reaches the day, the corruption advances. Mark a stage as <b>the end of the land</b> to start a countdown. Circles and freed lands still hold. <b>Ward</b> does the same for a circle that rises or breaks on a set day." }
  ] },
  { id: "areas", icon: "fa-draw-polygon", title: "Region maps", about: "Link a closer map to this one", steps: [
    { title: "One land, two maps", text: "With <b>Area maps</b>, drag a rectangle over the part of this map a closer scene shows, then choose that scene. From then on they share corruption and circles.", target: tool("area"), before: () => showCarto() },
    { title: "Work on either", text: "Paint on the region map and it appears here, and the other way round. Click a rectangle to change or unlink it.", target: tool("area"), before: () => showCarto() }
  ] },
  { id: "newmap", icon: "fa-earth-europe", title: "Another world map", about: "Use a map that isn't Tarlan", steps: [
    { title: "Any picture works", text: "Create a scene with your map, right-click it in the Scenes sidebar and choose <b>World map setup</b>. For this map, the same window is here.", target: '.ts-carto [data-action="setup"]', before: () => showCarto() },
    { title: "Four short pages", text: "Say what the scene is, check what was read as sea, forest and mountains, give the map its size, and choose its climate. You can correct every colour by hand." }
  ] }
];
const FOR_PLAYERS = { id: "player", icon: "fa-compass", title: "A living map", about: "What you can do here", steps: [
  { title: "It moves with the world", text: "The seasons turn on this map, night falls, and what happens in the campaign leaves its trace. Drag with the right button to look around, and scroll to come closer." },
  { title: "Touch things", text: "Click a town to open what is known about it. If there is corruption, rest your pointer inside it and wait. If there is a circle of runes, rest your pointer on its seal: your character may be able to read it." },
  { title: "Look back", text: "The <b>Chronicle</b> takes you to any past day of the campaign. Open it with this button or <b>Shift+T</b>, then drag the handle or press play.", target: control("chronicle"), done: () => Chronicle.isOpen(), help: () => Chronicle.open() }
] };

/* ---------------------------------------------------------------- what this person has done */
const KEY = "guide";
const memory = () => { try { return { seen: false, done: [], ...game.settings.get(MODULE_ID, KEY) }; } catch { return { seen: true, done: [] }; } };
const remember = (ch) => game.settings.set(MODULE_ID, KEY, { ...memory(), ...ch });
export function registerGuide() {
  game.settings.register(MODULE_ID, KEY, { scope: "client", config: false, type: Object, default: { seen: false, done: [] } });
  game.keybindings.register(MODULE_ID, "openGuide", {
    name: "Open the Guide (Tarlan Sandbox)", editable: [{ key: "KeyH", modifiers: ["Shift"] }],
    onDown: () => { if (!isMapScene()) return false; card ? stop() : open(); return true; }
  });
}
/** The first time someone stands before a living map: offered once, never pressed on anyone. */
let offered = false;
export function welcome() {
  if (offered || memory().seen || !isMapScene()) return;
  offered = true;
  setTimeout(() => { if (!canvas?.ready || !isMapScene() || card || document.body.classList.contains("ts-moment-on")) { offered = false; return; } menu(true); }, 2500);
}

/* ---------------------------------------------------------------- the copy */
async function repaint() { await applySeasons(); onAtlasChanged(); }
async function enterPractice() {
  const scene = canvas.scene;
  if (Chronicle.isOpen() || lens) await Chronicle.shut();
  clearUndo();
  const hold = (atlas) => setLens({ sceneId: scene.id, atlas, mode: "practice", save });
  async function save(out) { hold(out); await repaint(); Cartographer.refresh(); }
  hold(foundry.utils.deepClone(liveOf(scene)));
  Cartographer.refresh();
}
/** The copy goes away, and with it any window still waiting to write to it. */
export async function leavePractice(gone = false) {
  if (!practising()) return;
  if (view.asPlayer) togglePlayerView();
  for (const app of foundry.applications.instances?.values?.() ?? []) if (app.options?.classes?.includes?.("ts-place-dialog")) app.close();
  setCartoTool(null); setLens(null); clearUndo();
  if (run?.lesson.practice) { run = null; shell(null); }
  if (gone) return;
  meltNext(400); await repaint(); Cartographer.refresh();
}

/* ---------------------------------------------------------------- the card */
let card = null, ring = null, run = null, timer = null;
function shell(html, kind = "") {
  if (html === null) { card?.remove(); ring?.remove(); card = ring = null; clearInterval(timer); timer = null; window.removeEventListener("keydown", onKey, { capture: true }); return; }
  if (!card) {
    card = document.createElement("section"); card.id = "tarlan-sandbox-guide"; card.setAttribute("aria-live", "polite");
    for (const t of ["pointerdown", "wheel", "contextmenu"]) card.addEventListener(t, e => e.stopPropagation());
    card.addEventListener("click", onClick);
    ring = document.createElement("div"); ring.id = "tarlan-sandbox-guide-ring";
    document.body.append(ring, card);
    window.addEventListener("keydown", onKey, { capture: true });
  }
  card.className = `tarlan-sandbox embermark ${kind}`; card.style.cssText = ""; ring.style.display = "none"; card.innerHTML = html;
}
function menu(first = false) {
  const gm = game.user.isGM, done = new Set(memory().done);
  if (first) shell(`<h2>${gm ? "Your map can do more now" : "This map is alive"}</h2>
    <p>${gm ? "Short lessons show you where everything is. You try things on a copy, so nothing changes in your campaign." : "Three short tips, one minute."}</p>
    <div class="ts-guide-row"><button type="button" data-g="later">Skip</button><button type="button" class="ts-guide-go" data-g="${gm ? "menu" : "player"}">${gm ? "See the lessons" : "Show me"}</button></div>
    <p class="ts-guide-foot">Open it whenever you like with Shift+H.</p>`, "ts-guide-menu first");
  else shell(`<header><h2>Guide</h2><button type="button" class="ts-guide-x" data-g="stop" aria-label="Close"><i class="fa-solid fa-xmark"></i></button></header>
    <div class="ts-guide-list">${LESSONS.map(l => `<button type="button" data-g="lesson" data-id="${l.id}"><i class="fa-solid ${l.icon}"></i><span><b>${esc(l.title)}</b><small>${esc(l.about)}</small></span>${done.has(l.id) ? `<i class="fa-solid fa-check" aria-label="Done"></i>` : ""}</button>`).join("")}</div>
    <p class="ts-guide-foot">Lessons that draw use a copy of the map. Shift+H opens this again.</p>`, "ts-guide-menu");
}
export async function open() {
  if (!canvas?.ready || !isMapScene()) return ui.notifications.info("Open your world map first: the Guide works on the map itself.");
  await stop(); remember({ seen: true });
  game.user.isGM ? menu() : start(FOR_PLAYERS);
}
export async function stop(gone = false) {
  run = null; shell(null);
  await leavePractice(gone);
}
async function start(lesson) {
  if (lesson.practice && worldOf()) return ui.notifications.info(`This lesson is taught on the world map. Open ${worldOf().scene.name} first.`);
  shell(null);
  if (lesson.practice) await enterPractice(); else await leavePractice();
  if (lesson.id === "areas" || lesson.id === "newmap") await Chronicle.shut();      // it would lie over the tools
  run = { lesson, i: 0 }; step(0);
}
function step(i) {
  const L = run.lesson;
  if (i >= L.steps.length) return finish();
  const s = L.steps[i]; run.i = i; run.moving = false;
  s.before?.(); run.was = s.was?.();
  const skipDone = !s.was && s.done?.(run.was);            // already so (the window was open): say it, and let them read
  shell(`<header><span>${esc(L.title)}</span><button type="button" class="ts-guide-x" data-g="stop" aria-label="Leave the lesson" title="Leave the lesson"><i class="fa-solid fa-xmark"></i></button></header>
    <h2>${esc(s.title)}</h2><p>${s.text}</p>
    ${L.practice && i === 0 ? `<p class="ts-guide-foot">You are on a copy of the map. Nothing here is kept.</p>` : ""}
    <div class="ts-guide-row"><span class="ts-guide-count">${i + 1} of ${L.steps.length}</span>
      ${i ? `<button type="button" data-g="back">Back</button>` : ""}
      ${s.done && s.help && !skipDone ? `<button type="button" data-g="help">Do it for me</button>` : ""}
      <button type="button" class="${s.done && !skipDone ? "" : "ts-guide-go"}" data-g="next">${s.done && !skipDone ? "Skip step" : i === L.steps.length - 1 ? "Done" : "Next"}</button></div>`, s.map ? "map" : "");
  place(); clearInterval(timer);
  timer = setInterval(() => {
    if (!run || !card) return clearInterval(timer);
    place();
    if (s.done && !skipDone && !run.moving && s.done(run.was)) { run.moving = true; card.classList.add("good"); const me = run; setTimeout(() => { if (run === me && me.i === i) step(i + 1); }, 700); }
  }, 150);
}
async function finish() {
  const id = run.lesson.id; await stop();
  remember({ seen: true, done: [...new Set([...memory().done, id])] });
  if (game.user.isGM) menu();
}
/** The ring on the thing being talked about, the card beside it, never over it. */
function place() {
  const s = run?.lesson.steps[run.i], hid = document.body.classList.contains("ts-moment-on"); if (!card || !s) return;
  card.style.visibility = hid ? "hidden" : ""; 
  let t = s.target ? [...document.querySelectorAll(s.target)].find(e => e.getClientRects().length) : null;
  if (t && s.target.includes(".ts-carto")) { const r = t.getBoundingClientRect(); if (r.bottom > window.innerHeight || r.top < 0 || hiddenIn(t, r)) t.scrollIntoView({ block: "nearest" }); }
  const r = t?.getBoundingClientRect(), W = card.offsetWidth, H = card.offsetHeight, m = 14, vw = window.innerWidth, vh = window.innerHeight;
  if (!r || hid) { ring.style.display = "none"; if (!r) Object.assign(card.style, { left: `${(vw - W) / 2}px`, top: `${vh - H - 100}px` }); return; }
  Object.assign(ring.style, { display: "block", left: `${r.left - 5}px`, top: `${r.top - 5}px`, width: `${r.width + 10}px`, height: `${r.height + 10}px` });
  // beside the whole window it belongs to, so the rest of it stays readable
  const b = (t.closest(".ts-carto, .ts-area-hud, #tarlan-sandbox-chronicle") ?? t).getBoundingClientRect(), y = Math.max(10, Math.min(vh - H - 10, r.top + r.height / 2 - H / 2));
  const [x, yy] = b.right + m + W < vw ? [b.right + m, y] : b.left - m - W > 0 ? [b.left - m - W, y] : [Math.max(10, Math.min(vw - W - 10, r.left + r.width / 2 - W / 2)), b.top - m - H > 0 ? b.top - m - H : Math.min(vh - H - 10, b.bottom + m)];
  Object.assign(card.style, { left: `${x}px`, top: `${yy}px` });
}
const hiddenIn = (t, r) => { const b = t.closest(".ts-carto-body")?.getBoundingClientRect(); return !!b && (r.bottom > b.bottom + 1 || r.top < b.top - 1); };
function onKey(e) {
  if (e.key !== "Escape" || e.target?.matches?.("input, textarea, select") || document.body.classList.contains("ts-moment-on")) return;
  e.preventDefault(); e.stopImmediatePropagation(); if (!memory().seen) remember({ seen: true }); stop();
}
function onClick(e) {
  const b = e.target.closest("[data-g]"); if (!b) return;
  const g = b.dataset.g;
  if (g === "later") { remember({ seen: true }); return stop(); }
  if (g === "stop") return stop();
  if (g === "menu") { remember({ seen: true }); return menu(); }
  if (g === "player") { remember({ seen: true }); return start(FOR_PLAYERS); }
  if (g === "lesson") return start(LESSONS.find(l => l.id === b.dataset.id));
  if (!run) return;
  if (g === "help") return run.lesson.steps[run.i].help();
  if (g === "back") return step(run.i - 1);
  if (g === "next") return step(run.i + 1);
}
