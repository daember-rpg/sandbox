/** The session bar's own pages for the party: the rumours they have heard, and the way they have gone. */
import { extra, refresh } from "./session-bar.js";
import { rumoursOf, newRumour, openRumour, spreadRumour, settleRumour, askSpot, marksOf, saveMark, ICONS, newMark } from "../marks.js";
import { trailOf, addPoint, undoPoint, showTrail, followToken, followed, clearSession } from "../trail.js";
import { tellMoment } from "../moments.js";
import { sessionNow } from "../recap.js";
import { fromUV } from "../atlas.js";

const esc = (t) => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const act = (what, id, label, cls = "") => `<button type="button" class="ts-btn ${cls}" data-s="${what}" data-id="${esc(id)}">${label}</button>`;
const row = (icon, name, sub, acts) => `<li><i class="fa-solid ${icon}"></i><div><b>${esc(name)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</div>${acts}</li>`;
const there = async (scene) => { if (canvas.scene?.id !== scene.id) { await scene.view(); for (let i = 0; i < 80 && !(canvas.ready && canvas.scene?.id === scene.id); i++) await new Promise(r => setTimeout(r, 100)); } };

function rumours(scene) {
  if (!scene) return `<p class="ts-muted">There is no world map yet.</p>`; const all = rumoursOf(scene);
  return `<div class="ts-ses-col">${act("rumour-new", "", `<i class="fa-solid fa-plus"></i> New rumour`)}</div>${all.length ? `<ul>${all.map(r => row(r.state === "true" ? "fa-check" : r.state === "false" ? "fa-xmark" : "fa-question", r.name, r.state === "true" ? "it was true" : r.state === "false" ? "it was a lie" : r.pub ? "your players have heard it" : "only you know", r.state !== "open" ? "" : r.pub ? act("rumour-true", r.id, "True") + act("rumour-false", r.id, "A lie") : act("rumour-spread", r.id, "Let them hear it"))).join("")}</ul>` : ""}`;
}
async function onRumour(what, id, scene) {
  if (what === "spread") return spreadRumour(scene, id); if (what === "true" || what === "false") return settleRumour(scene, id, what === "true");
  await there(scene); return what === "new" ? newRumour() : openRumour(id);
}
function party(scene) {
  if (!scene) return `<p class="ts-muted">There is no world map yet.</p>`; const t = trailOf(scene), n = sessionNow()?.n ?? 1, f = followed(), here = t.pts.filter(p => p[3] === n).length, marks = marksOf(scene);
  return `<h3>The way they went</h3><p class="ts-muted">${f ? `It follows <b>${esc(f.name)}</b> wherever that token goes.` : "Select the party's token and let the trail follow it, or draw the way by clicking the map."}</p>
    <div class="ts-ses-grid">${act("party-follow", "", f ? "Stop following" : "Follow the selected token")}${act("party-draw", "", "Draw the way")}${act("party-undo", "", "Take back a step")}${act("party-show", "", t.hidden ? "Show it to the players" : "Hide it from the players")}${t.pts.length > 1 ? act("party-play", "", "Show the whole journey") : ""}${here ? act("party-clear", n, `Erase session ${n}`, "danger") : ""}</div>
    <h3>Marks</h3>${marks.length ? `<ul>${marks.map(m => row(`fa-${ICONS[m.icon] ? m.icon : "location-dot"}`, m.text || ICONS[m.icon] || "Here", `${m.who}${m.hide ? " · hidden" : ""}`, act("party-find", m.id, "Go there") + act("party-hide", `${m.user}:${m.id}`, m.hide ? "Show" : "Hide"))).join("")}</ul>` : `<p class="ts-muted">Nobody has marked anything. Players do it with Shift+N or the pin in the Token controls.</p>`}`;
}
async function onParty(what, id, scene) {
  if (what === "undo") return undoPoint(scene); if (what === "show") return showTrail(scene, trailOf(scene).hidden);
  if (what === "play") return tellMoment({ kind: "journey", name: scene.name }, scene);
  if (what === "clear") { const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: "Erase the way" }, content: `<p>Erase the way of session ${Number(id)}?</p>` }).catch(() => false); return ok ? clearSession(scene, Number(id)) : null; }
  if (what === "follow") { const now = followed(), doc = canvas.tokens?.controlled?.[0]?.document; if (!now && !doc) return ui.notifications.warn("Select the party's token first."); await followToken(now ? null : doc); return refresh(); }
  if (what === "hide") { const [u, m] = id.split(":"), user = game.users.get(u); return saveMark(user, m, { hide: !user.flags["tarlan-sandbox"].marks[m].hide }); }
  await there(scene); if (what === "draw") return askSpot("Click along the way they went.", (at) => addPoint(scene, at), true);
  if (what === "find") { const m = marksOf(scene).find(q => q.id === id), p = fromUV(m.u, m.v); return canvas.animatePan({ x: p.x, y: p.y, scale: Math.max(canvas.stage.scale.x, innerWidth / canvas.scene.width * 2.4), duration: 900 }); }
}
export function registerPartyParts() {
  extra.push(["rumour", "fa-comment-dots", "Rumours", rumours, onRumour], ["party", "fa-shoe-prints", "Party", party, onParty]);
  Hooks.on("updateUser", (_u, ch) => { if (ch.flags?.["tarlan-sandbox"]?.marks) refresh(); }); Hooks.on("updateToken", (_d, ch) => { if (ch.flags?.["tarlan-sandbox"]) refresh(); });
}
