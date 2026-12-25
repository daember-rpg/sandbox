/**
 * The ritual: a circle of protection that the players raise with their own hands.
 *
 * Everyone who takes part has a rune on their own screen and must hold it, all at the same time, until the
 * light has gone all the way round. Let go and it fades. Nothing here is a roll: it is a minute at the table
 * when everybody holds their breath. The GM starts it, watches, and always has the last word.
 *
 * It travels on the users themselves, so the map is never repainted for it:
 *   GM user      flags.ritual { id, name, script, color, text, secs, wander, people: [{ user, name, tint, rune }], phase, p, at }
 *   each player  flags.hold   { id, on, left }
 */
import { MODULE_ID, SOUND } from "./constants.js";
import { SCRIPTS, inscriptionOf } from "./runes.js";

const esc = (t) => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const TAU = Math.PI * 2, clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const flag = (u, k) => u?.flags?.[MODULE_ID]?.[k] ?? null;
const write = (k, v) => game.user.update({ [`flags.${MODULE_ID}.${k}`]: v }).catch(err => console.warn(`${MODULE_ID} | ritual`, err));
const master = () => [...game.users].find(u => u.isGM && u.active !== false && flag(u, "ritual")?.phase === "run") ?? null;

/* ---------------------------------------------------------------- the GM begins */
let onWon = null;
export async function openRitual(ward, done) {
  if (!game.user.isGM) return;
  if (master()) return ui.notifications.warn("A ritual is already under way.");
  const all = [...game.users].filter(u => !u.isGM && u.active), rows = all.map(u => `<label class="ts-check"><input type="checkbox" name="who" value="${u.id}" checked> ${esc(u.character?.name ?? u.name)}</label>`).join("");
  const pick = await foundry.applications.api.DialogV2.wait({
    window: { title: `Ritual: ${ward.name}` }, classes: ["tarlan-sandbox", "embermark", "ts-place-dialog"],
    content: `<p>Each player gets a rune on their own screen. The circle rises only while <b>all of them hold it together</b>.</p>${rows || "<p>No players are connected, so you get a rune yourself, to see how it feels.</p>"}
      <label class="ts-ritual-secs">How long they must hold <select name="secs"><option value="10">10 seconds</option><option value="20" selected>20 seconds</option><option value="40">40 seconds</option><option value="60">A whole minute</option></select></label>
      <label class="ts-check"><input type="checkbox" name="wander"> The runes wander, and must be followed</label>`,
    buttons: [{ action: "go", label: "Begin", icon: "fa-solid fa-hands", default: true, callback: (_e, b) => { const f = b.form; return { who: [...f.querySelectorAll('[name="who"]')].filter(x => x.checked).map(x => x.value), secs: Number(f.elements.secs.value) || 20, wander: f.elements.wander.checked }; } },
      { action: "no", label: "Not now", icon: "fa-solid fa-xmark", callback: () => null }], rejectClose: false
  }).catch(() => null);
  if (!pick || typeof pick !== "object") return;
  const users = pick.who.length ? all.filter(u => pick.who.includes(u.id)) : all.length ? null : [game.user];
  if (!users) return ui.notifications.warn("Choose at least one player.");
  return beginRitual(ward, users, pick, done);
}
export async function beginRitual(ward, users, { secs = 20, wander = false } = {}, done = null) {
  const text = inscriptionOf(ward), letters = [...new Set(text.replace(/ /g, ""))]; for (let i = 0; letters.length < users.length; i++) { const c = String.fromCharCode(97 + (i * 7) % 26); if (!letters.includes(c)) letters.push(c); }
  await (await import("./gather.js")).assemble(canvas.scene);        // every hand has to be there
  onWon = done;
  const tint = (u) => typeof u.color === "string" ? u.color : u.color?.css ?? "#e8d9b5";
  await write("ritual", { id: foundry.utils.randomID(8), name: ward.name, script: ward.script, color: ward.color, text, secs, wander, phase: "run", p: 0, at: Date.now(),
    people: users.map((u, i) => ({ user: u.id, name: u.character?.name ?? u.name, tint: tint(u), rune: letters[i].charCodeAt(0) - 97 })) });
  return true;
}
/** The GM's word: "won" raises the circle, "lost" lets it break, "off" just ends it. */
export async function endRitual(phase) {
  const r = flag(game.user, "ritual"); if (!r || r.phase !== "run") return;
  const then = onWon; onWon = null; await write("ritual", { ...r, phase, p: phase === "won" ? 1 : view?.p ?? r.p });
  if (phase === "won" && then) setTimeout(() => then(), 1500);
}
const drop = (id) => { const r = flag(game.user, "ritual"); if (!r || r.phase !== "run") return; const people = r.people.filter(q => q.user !== id); if (!people.length) return endRitual("off"); return write("ritual", { ...r, people, p: view?.p ?? r.p }); };

/* ---------------------------------------------------------------- what everyone sees */
let view = null;
/** For the bench, and for anyone who wants to look: the ritual on this screen. */
export const ritualNow = () => view;
const holds = (r, q) => q.user === game.user.id && view?.mine !== null && view ? view.mine : (() => { const h = flag(game.users.get(q.user), "hold"); return h?.id === r.id && !!h.on; })();

function follow() {
  const gm = master(), r = gm ? flag(gm, "ritual") : null;
  if (view) {
    const mine = flag(view.gm, "ritual");
    if (mine?.id === view.r.id && mine.phase === "run") { view.p = view.set && Math.abs(view.p - mine.p) < .02 ? view.p : mine.p; view.set = true; view.r = mine; if (!mine.people.some(q => q.user === game.user.id) && !game.user.isGM) close(); return; }
    if (view.end) return;
    if (mine?.id === view.r.id && (mine.phase === "won" || mine.phase === "lost")) return finish(mine.phase);
    close();
  }
  if (r && (game.user.isGM || r.people.some(q => q.user === game.user.id))) open(gm, r);
}
function open(gm, r) {
  const el = document.createElement("div"); el.className = "tarlan-sandbox embermark ts-ritual"; el.style.setProperty("--rune", `#${(r.color ?? 0xf0a63c).toString(16).padStart(6, "0")}`);
  el.innerHTML = `<canvas></canvas><div class="ts-ritual-head"><small>The ritual</small><h2>${esc(r.name)}</h2><p></p></div>
    <div class="ts-ritual-foot">${game.user.id === gm.id ? `<button type="button" data-r="won"><i class="fa-solid fa-circle-check"></i> It succeeds</button><button type="button" data-r="lost"><i class="fa-solid fa-heart-crack"></i> It fails</button><button type="button" data-r="off"><i class="fa-solid fa-xmark"></i> Stop</button>` : `<button type="button" data-r="leave">Step out of the circle</button>`}</div>`;
  document.body.append(el);
  const cv = el.querySelector("canvas"); view = { gm, r, el, cv, x: cv.getContext("2d"), p: r.p ?? 0, set: true, mine: null, ptr: null, key: false, t: 0, last: performance.now(), glow: {}, sparks: [], end: null, soot: soot(), off: [] };
  const on = (t, e, f, o) => { t.addEventListener(e, f, o); view.off.push(() => t.removeEventListener(e, f, o)); };
  el.querySelector(".ts-ritual-foot").addEventListener("click", (e) => { const k = e.target.closest("[data-r]")?.dataset.r; if (!k) return; if (k === "leave") { write("hold", { id: view.r.id, on: false, left: true }); close(); } else endRitual(k); });
  on(cv, "pointerdown", (e) => { if (e.button) return; e.preventDefault(); wake(); view.ptr = { x: e.clientX, y: e.clientY }; try { cv.setPointerCapture(e.pointerId); } catch {} const q = reached(e.clientX, e.clientY); if (q && game.user.isGM && q.user !== game.user.id) { view.ptr = null; dropAsk(q); } });
  on(window, "pointermove", (e) => { if (view?.ptr) { view.ptr.x = e.clientX; view.ptr.y = e.clientY; } });
  for (const k of ["pointerup", "pointercancel"]) on(window, k, () => { if (view) view.ptr = null; });
  on(window, "blur", () => { if (view) { view.ptr = null; view.key = false; } });
  // the space bar holds a rune too, as long as it stands still
  on(window, "keydown", (e) => { if (e.code !== "Space" || /INPUT|TEXTAREA/.test(e.target?.tagName)) return; e.preventDefault(); e.stopImmediatePropagation(); wake(); if (view && !view.r.wander) view.key = true; }, true);
  on(window, "keyup", (e) => { if (e.code !== "Space") return; e.preventDefault(); e.stopImmediatePropagation(); if (view) view.key = false; }, true);
  view.raf = requestAnimationFrame(frame);
}
/** The GM clicks somebody else's rune: a second click takes them out. */
function dropAsk(q) {
  if (view.asked?.user === q.user && view.t - view.asked.t < 4) { view.asked = null; return drop(q.user); }
  view.asked = { user: q.user, name: q.name, t: view.t };
}
function finish(how) { if (!view || view.end) return; view.end = { how, t: 0 }; view.ptr = null; view.key = false; view.el.classList.add("over"); view.el.querySelector(".ts-ritual-head p").textContent = how === "won" ? "The circle stands" : "The light goes out"; toll(how); }
function close() {
  if (!view) return; const v = view; view = null; cancelAnimationFrame(v.raf); for (const f of v.off) f(); v.el.classList.add("gone"); setTimeout(() => v.el.remove(), 700); hush();
  if (flag(game.user, "hold")?.on) write("hold", { id: v.r.id, on: false });
}

/* ---------------------------------------------------------------- drawing it */
function soot() {                                        // one soft puff, drawn many times
  const c = document.createElement("canvas"); c.width = c.height = 256; const x = c.getContext("2d");
  for (let i = 0; i < 26; i++) { const a = Math.random() * TAU, d = Math.random() * 62, r = 28 + Math.random() * 48, X = 128 + Math.cos(a) * d, Y = 128 + Math.sin(a) * d, g = x.createRadialGradient(X, Y, 0, X, Y, r); g.addColorStop(0, "rgba(9,7,10,.30)"); g.addColorStop(1, "rgba(9,7,10,0)"); x.fillStyle = g; x.fillRect(0, 0, 256, 256); }
  return c;
}
const rgb = (n) => [n >> 16 & 255, n >> 8 & 255, n & 255], ink = (n, a) => `rgba(${rgb(n).join(",")},${a})`;
/** One rune in strokes. */
function glyph(x, script, i, cx, cy, h, style, k = 1) {
  const S = SCRIPTS[script] ?? SCRIPTS.dwarven; x.strokeStyle = x.fillStyle = style; x.lineWidth = S.w * h * k; x.lineCap = x.lineJoin = "round";
  for (const s of S.glyph(i)) { x.beginPath(); if (s.dot) { x.arc(cx + s.dot[0] * h, cy + s.dot[1] * h, s.dot[2] * h * k, 0, TAU); x.fill(); continue; } s.p.forEach(([a, b], j) => j ? x.lineTo(cx + a * h, cy + b * h) : x.moveTo(cx + a * h, cy + b * h)); x.stroke(); }
}
/** Where everyone stands: you at the bottom, the others around. */
function stations(v) {
  const W = v.el.clientWidth || innerWidth, H = v.el.clientHeight || innerHeight, n = v.r.people.length, me = v.r.people.findIndex(q => q.user === game.user.id), R = Math.min(W * .30, H * .27), cx = W / 2, cy = H * .5, out = R * 1.36;
  const at = v.r.people.map((q, i) => {
    let a = Math.PI / 2 + (i - Math.max(0, me)) / n * TAU, rr = out;
    if (v.r.wander) { const s = i * 2.1 + 1; a += Math.sin(v.t * .43 + s) * .30 + Math.sin(v.t * .71 + s * 2) * .16; rr += Math.sin(v.t * .57 + s * 3) * R * .11; }
    return { q, i, a, x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr, me: i === me, s: i === me ? 46 : 32 };
  });
  return { W, H, R, cx, cy, at };
}
const reached = (x, y) => view ? stations(view).at.find(s => Math.hypot(s.x - x, s.y - y) < s.s * 1.35)?.q ?? null : null;
function frame(now) {
  const v = view; if (!v) return; v.raf = requestAnimationFrame(frame);
  const dt = Math.min(.1, (now - v.last) / 1000); v.last = now; v.t += dt; if (v.end) v.end.t += dt;
  const g = stations(v), { W, H, R, cx, cy } = g, k = Math.min(1.5, devicePixelRatio || 1), x = v.x;
  if (v.cv.width !== Math.round(W * k) || v.cv.height !== Math.round(H * k)) { v.cv.width = Math.round(W * k); v.cv.height = Math.round(H * k); }
  x.setTransform(k, 0, 0, k, 0, 0); x.clearRect(0, 0, W, H);
  v.at = g.at;
  // is my hand on my rune?
  const mine = g.at.find(s => s.me);
  if (mine && !v.end) { const on = v.key || !!v.ptr && Math.hypot(v.ptr.x - mine.x, v.ptr.y - mine.y) < mine.s * (v.r.wander ? 1.5 : 1.8); if (on !== v.mine) { v.mine = on; write("hold", { id: v.r.id, on, left: false }); } }
  let held = 0; for (const s of g.at) { const on = !v.end && holds(v.r, s.q); if (on) held++; v.glow[s.q.user] = (v.glow[s.q.user] ?? 0) + ((v.end?.how === "won" ? 1 : on ? 1 : 0) - (v.glow[s.q.user] ?? 0)) * Math.min(1, dt * (on ? 5 : 3)); }
  const all = held === g.at.length && held > 0;
  if (!v.end) { v.p = clamp(v.p + (all ? dt / v.r.secs : -dt / (v.r.secs * .55))); if (all !== v.all) { v.all = all; if (v.gm.id === game.user.id && v.r.phase === "run" && v.set) { v.set = true; write("ritual", { ...v.r, p: +v.p.toFixed(3) }); } } if (v.p >= 1 && v.gm.id === game.user.id && !v.done) { v.done = true; endRitual("won"); } }
  const won = v.end?.how === "won", lost = v.end?.how === "lost", p = won ? 1 : lost ? v.p * clamp(1 - v.end.t * 1.4) : v.p, col = lost ? 0xc4302a : v.r.color ?? 0xf0a63c;
  // the dark presses in, and is held back by as much light as there is
  const back = won ? 1 + v.end.t * 2.2 : lost ? -v.end.t * .9 : p * .55 + (all ? .12 : 0);
  for (let i = 0; i < 30; i++) { const a = i * 2.39996 + v.t * (.03 + (i % 5) * .008) * (i % 2 ? 1 : -1), d = R * (1.55 + (i % 7) * .20 + back * .9) + Math.sin(v.t * .5 + i) * 18, s = R * (1.25 + (i % 4) * .22); x.globalAlpha = won ? clamp(.8 - v.end.t * .9) : .8; x.drawImage(v.soot, cx + Math.cos(a) * d * 1.25 - s / 2, cy + Math.sin(a) * d - s / 2, s, s); }
  x.globalAlpha = 1; x.globalCompositeOperation = "lighter";
  const lit = x.createRadialGradient(cx, cy, 0, cx, cy, R * 1.5); lit.addColorStop(0, ink(col, .05 + p * .34)); lit.addColorStop(.62, ink(col, .03 + p * .12)); lit.addColorStop(1, ink(col, 0)); x.fillStyle = lit; x.fillRect(cx - R * 1.5, cy - R * 1.5, R * 3, R * 3);
  x.globalCompositeOperation = "source-over"; const well = x.createRadialGradient(cx, cy, 0, cx, cy, R * .78); well.addColorStop(0, `rgba(10,8,9,${won ? clamp(.86 - v.end.t) : .86})`); well.addColorStop(.62, `rgba(10,8,9,${won ? clamp(.7 - v.end.t) : .7})`); well.addColorStop(1, "rgba(10,8,9,0)"); x.fillStyle = well; x.fillRect(cx - R, cy - R, R * 2, R * 2); x.globalCompositeOperation = "lighter";
  // threads of light from every hand to the circle
  for (const s of g.at) { const q = v.glow[s.q.user]; if (q < .02) continue; const ex = cx + Math.cos(s.a) * R, ey = cy + Math.sin(s.a) * R; for (let n = 0; n < 3; n++) { x.beginPath(); for (let j = 0; j <= 10; j++) { const t = j / 10, w = Math.sin(t * Math.PI) * 9 * Math.sin(v.t * (3.1 + n) + j * .9 + n * 2 + s.i), X = s.x + (ex - s.x) * t - Math.sin(s.a) * w, Y = s.y + (ey - s.y) * t + Math.cos(s.a) * w; j ? x.lineTo(X, Y) : x.moveTo(X, Y); } x.strokeStyle = ink(col, .30 * q); x.lineWidth = n ? 1.4 : 5; x.stroke(); } }
  x.globalCompositeOperation = "source-over";
  // the circle: first only scratched in the ground, then alight as far as the light has come
  const ring = (r, a0, a1, w, st) => { x.beginPath(); x.arc(cx, cy, r, a0, a1); x.lineWidth = w; x.strokeStyle = st; x.stroke(); };
  const inner = R * .80, from = -Math.PI / 2, to = from + p * TAU, shake = !all && p > .02 && !v.end ? .72 + .28 * Math.sin(v.t * 23) * Math.sin(v.t * 7) : 1;
  ring(R, 0, TAU, 2, "rgba(232,217,181,.30)"); ring(inner, 0, TAU, 1.2, "rgba(232,217,181,.22)");
  if (p > .001) { x.globalCompositeOperation = "lighter"; ring(R, from, to, 16, ink(col, .16 * shake)); ring(R, from, to, 7, ink(col, .34 * shake)); ring(R, from, to, 2.6, `rgba(255,244,216,${.95 * shake})`); ring(inner, from, to, 1.8, ink(col, .8 * shake));
    if (!won && !lost) { const hx = cx + Math.cos(to) * R, hy = cy + Math.sin(to) * R, h = x.createRadialGradient(hx, hy, 0, hx, hy, 34); h.addColorStop(0, `rgba(255,246,222,${.95 * shake})`); h.addColorStop(.25, ink(col, .5 * shake)); h.addColorStop(1, ink(col, 0)); x.fillStyle = h; x.fillRect(hx - 34, hy - 34, 68, 68); }
    x.globalCompositeOperation = "source-over"; }
  const word = v.r.text, times = Math.max(1, Math.round(TAU * R * .9 / ((word.length + 1) * R * .145))), seq = `${word} `.repeat(times), n = seq.length, gh = Math.min(R * .13, TAU * R * .9 / n * 1.05);
  for (let i = 0; i < n; i++) { if (seq[i] === " ") continue; const a = from + (i + .5) / n * TAU, on = (i + .5) / n < p; x.save(); x.translate(cx + Math.cos(a) * R * .9, cy + Math.sin(a) * R * .9); x.rotate(a + Math.PI / 2); if (on) glyph(x, v.r.script, seq.charCodeAt(i) - 97, 0, 0, gh, ink(col, .35 * shake), 2.6); glyph(x, v.r.script, seq.charCodeAt(i) - 97, 0, 0, gh, on ? `rgba(255,246,222,${.96 * shake})` : "rgba(232,217,181,.26)"); x.restore(); }
  // embers rise from the light
  if ((all || won) && Math.random() < dt * 60) { const a = from + Math.random() * p * TAU; v.sparks.push({ x: cx + Math.cos(a) * R, y: cy + Math.sin(a) * R, vx: (Math.random() - .5) * 26, vy: -20 - Math.random() * 46, t: 0, l: .8 + Math.random() * 1.3 }); }
  v.sparks = v.sparks.filter(s => (s.t += dt) < s.l); for (const s of v.sparks) { s.x += s.vx * dt; s.y += s.vy * dt; x.fillStyle = `rgba(255,226,170,${Math.sin(s.t / s.l * Math.PI) * .9})`; x.beginPath(); x.arc(s.x, s.y, 1.5, 0, TAU); x.fill(); }
  // everyone's rune
  for (const s of g.at) {
    const q = v.glow[s.q.user], b = s.me && q < .4 && !v.end ? .5 + .5 * Math.sin(v.t * 3.4) : 0, r = s.s * (1 - q * .05);
    if (q > .02 || b) { const h = x.createRadialGradient(s.x, s.y, r * .4, s.x, s.y, r * 2.1); h.addColorStop(0, ink(col, .55 * q + .22 * b)); h.addColorStop(1, ink(col, 0)); x.fillStyle = h; x.beginPath(); x.arc(s.x, s.y, r * 2.1, 0, TAU); x.fill(); }
    x.beginPath(); x.arc(s.x, s.y, r, 0, TAU); x.fillStyle = "rgba(20,15,13,.94)"; x.fill(); x.lineWidth = s.me ? 3 : 2; x.strokeStyle = q > .5 ? ink(col, 1) : s.me ? `rgba(232,217,181,${.55 + b * .45})` : "rgba(232,217,181,.38)"; x.stroke();
    x.beginPath(); x.arc(s.x, s.y, r + 5, 0, TAU); x.lineWidth = 1.5; x.strokeStyle = s.q.tint; x.globalAlpha = .75; x.stroke(); x.globalAlpha = 1;
    if (q > .05) glyph(x, v.r.script, s.q.rune, s.x, s.y, r * 1.05, ink(col, .5 * q), 2.4); glyph(x, v.r.script, s.q.rune, s.x, s.y, r * 1.05, q > .4 ? "rgba(255,247,226,.98)" : `rgba(232,217,181,${s.me ? .9 : .55})`);
    const below = Math.sin(s.a) > -.35; x.font = `600 ${s.me ? 17 : 15}px Cinzel, serif`; x.textAlign = "center"; x.textBaseline = "middle"; x.lineWidth = 4; x.strokeStyle = "rgba(12,9,8,.85)"; x.fillStyle = "#f1e4c3"; const T = s.q.name.length > 22 ? `${s.q.name.slice(0, 21)}…` : s.q.name, ty = s.y + (below ? r + 24 : -r - 22); x.strokeText(T, s.x, ty); x.fillText(T, s.x, ty);
  }
  if (won) { const f = clamp(1 - v.end.t / 1.1); x.globalCompositeOperation = "lighter"; const F = x.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * .8); F.addColorStop(0, `rgba(255,244,214,${.85 * f})`); F.addColorStop(.4, ink(col, .5 * f)); F.addColorStop(1, ink(col, 0)); x.fillStyle = F; x.fillRect(0, 0, W, H); ring(R * (1 + v.end.t * 1.3), 0, TAU, 5, ink(col, .8 * f)); x.globalCompositeOperation = "source-over"; }
  if (!v.end) { const line = v.el.querySelector(".ts-ritual-head p"), left = g.at.filter(s => !holds(v.r, s.q)), me = left.some(s => s.me), t = v.asked && v.t - v.asked.t < 4 ? `Click again to take ${v.asked.name} out` : all ? "Hold it. All of you." : me ? (v.r.wander ? "Press your rune, and stay with it" : "Press your rune and hold it, or hold the space bar") : left.length === 1 ? `Waiting for ${left[0].q.name}` : `Waiting for ${left.length} hands`; if (line.textContent !== t) line.textContent = t; v.el.dataset.all = all ? "1" : ""; }
  hum(g.at.map(s => v.glow[s.q.user]), p, !!v.end);
  if (v.end && v.end.t > (won ? 1.5 : 2.2)) close();
}

/* ---------------------------------------------------------------- its sound: every hand adds a voice */
let ac = null, voices = null;
const loud = () => { if (!SOUND) return 0; try { return game.settings.get("core", "globalInterfaceVolume") === 0 ? 0 : clamp(game.settings.get(MODULE_ID, "momentSound") / 100); } catch { return .5; } };
const CHORD = [1, 1.5, 2, 2.25, 3, 4, 4.5, 6];
function wake() { if (!loud()) return; try { ac ??= new AudioContext(); if (ac.state === "suspended") ac.resume(); } catch { ac = null; } }
function hum(list, p, over) {
  if (!ac || ac.state !== "running") return;
  if (!voices) { const out = ac.createGain(); out.gain.value = 0; const lp = ac.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 500; lp.connect(out); out.connect(ac.destination); voices = { out, lp, v: [] }; }
  const t = ac.currentTime, pitch = 98 * (SCRIPTS[view?.r.script]?.pitch ?? 1);
  list.forEach((g, i) => {
    let o = voices.v[i]; if (!o) { const gain = ac.createGain(); gain.gain.value = 0; gain.connect(voices.lp); const osc = [0, 4].map(c => { const q = ac.createOscillator(); q.type = "triangle"; q.frequency.value = pitch * CHORD[i % 8]; q.detune.value = c; q.connect(gain); q.start(); return q; }); o = voices.v[i] = { gain, osc }; }
    o.gain.gain.setTargetAtTime(g * .11 / Math.sqrt(1 + i * .5), t, .18);
  });
  voices.lp.frequency.setTargetAtTime(420 + p * 2100, t, .3); voices.out.gain.setTargetAtTime(over ? 0 : loud(), t, over ? .5 : .1);
}
function toll(how) {
  if (!ac || ac.state !== "running" || !loud()) return; const t = ac.currentTime, base = (how === "won" ? 196 : 61) * (SCRIPTS[view?.r.script]?.pitch ?? 1);
  for (const [k, a] of how === "won" ? [[1, .30], [1.5, .2], [2, .2], [3.01, .10]] : [[1, .5], [1.06, .4]]) { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = base * k; if (how !== "won") o.frequency.exponentialRampToValueAtTime(base * k * .5, t + 1.6); g.gain.setValueAtTime(a * loud(), t); g.gain.exponentialRampToValueAtTime(.0001, t + 2.4); o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + 2.5); }
}
function hush() { if (!voices) return; const v = voices; voices = null; v.out.gain.setTargetAtTime(0, ac.currentTime, .15); setTimeout(() => { for (const o of v.v) for (const q of o?.osc ?? []) q.stop(); v.out.disconnect(); }, 900); }

/* ---------------------------------------------------------------- listening */
export function registerRitual() {
  Hooks.on("updateUser", (user, ch) => {
    const f = ch.flags?.[MODULE_ID]; if (!f) return;
    if ("ritual" in f) follow();
    if (f.hold?.left && view?.gm.id === game.user.id && f.hold.id === view.r.id) drop(user.id);
  });
  // whoever loses the connection does not hold the others back
  Hooks.on("userConnected", (user, there) => {
    if (there || !view) return;
    if (user.id === view.gm.id) return close();
    if (view.gm.id === game.user.id && view.r.people.some(q => q.user === user.id)) { ui.notifications.info(`${user.name} lost the connection: the ritual goes on without them.`); drop(user.id); }
  });
  Hooks.once("ready", () => { if (flag(game.user, "ritual")) write("ritual", null); setTimeout(follow, 1200); });
}
