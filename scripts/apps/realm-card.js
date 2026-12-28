/** A kingdom's card: what is known of it, for everyone; behind "Edit", what the GM writes. */
import { MODULE_ID } from "../constants.js";
import { atlasOf, worldOf, toArea, fromUV } from "../atlas.js";
import { PLACE_TYPES } from "../atlas-places.js";
import { homeScene } from "../chronicle.js";
import { regionsOf, enter } from "../regions.js";
import { bannerURL, PATTERNS } from "./map-icons.js";
import { realmsOf, saveRealm, setState, factsOf, saysOf, knownOf, foeName, STATES, strength, tintRealms, EMBLEMS, COLORS } from "../realms.js";

const esc = (t) => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export const lookOf = (r) => ({ color: r.color, color2: r.color2, pattern: r.pattern, icon: `fa-${r.emblem ?? "crown"}`, state: r.state });
export function goTo(u, v) { const home = homeScene(), A = canvas.scene.id === home.id ? null : worldOf()?.area, q = A ? toArea(A, u, v) : { u, v }, p = fromUV(q.u, q.v); return canvas.animatePan({ x: p.x, y: p.y, duration: 450 }); }

function reading(home, r) {
  const gm = game.user.isGM, f = factsOf(home, r), town = (p) => `<button type="button" class="ts-rc-town" data-go="${esc(p.id)}"><i class="fa-solid ${PLACE_TYPES[p.type]?.fa ?? "fa-city"}"></i>${esc(p.name)}</button>`, row = (l, v) => v ? `<dt>${l}</dt><dd>${v}</dd>` : "", more = f.cities.length - 8;
  const gods = (r.gods ?? []).map((g, i) => `<button type="button" class="ts-rc-town" data-god="${i}" ${g.uuid ? "" : "disabled"}>${g.img ? `<img src="${esc(g.img)}" alt="">` : `<i class="fa-solid fa-hands-praying"></i>`}${esc(g.name)}</button>`).join("");
  const others = realmsOf(home), side = (ids) => knownOf(home, ids).map(f => { const q = others.find(x => x.id === f); return q ? `<button type="button" class="ts-rc-town" data-realm="${esc(f)}"><img class="ts-rc-flag" src="${bannerURL(lookOf(q))}" alt="">${esc(q.name)}</button>` : f.startsWith("@") ? `<span>${esc(foeName(home, f))}</span>` : ""; }).join(""), foes = side(r.foes);
  const facts = row("Enemies", foes) + row("Allies", side(r.allies)) + row("Capital", f.capital ? town(f.capital) : "") + row("Ruler", r.ruler ? r.rulerId ? `<button type="button" class="ts-rc-town" data-ruler>${esc(r.ruler)}</button>` : `<span>${esc(r.ruler)}</span>` : "") + row("Cities", f.cities.slice(0, 8).map(town).join("") + (more > 0 ? `<span>and ${more} more</span>` : "")) + row("Deities", gods) + row("Temples", f.temples.map(town).join(""));
  return `<header><img class="ts-rc-arms" src="${bannerURL(lookOf(r))}" alt=""><div><h4>${esc(r.name)}</h4><small class="${r.state}">${esc(foes ? STATES[r.state] : saysOf(home, r))}${gm && !r.pub ? " · only you see it" : ""}</small></div><button type="button" class="ts-rc-x" data-close aria-label="Close"><i class="fa-solid fa-xmark"></i></button></header>
    ${r.text ? `<p>${esc(r.text)}</p>` : ""}${facts ? `<dl>${facts}</dl>` : ""}${r.link ? `<button type="button" class="ts-btn" data-link><i class="fa-solid fa-book-open"></i> Read more</button>` : ""}
    ${regionsOf(home).filter(q => q.id !== canvas.scene.id && q.realms.includes(r.id)).map(q => `<button type="button" class="ts-btn" data-region="${esc(q.id)}"><i class="fa-solid fa-map"></i> See it up close</button>`).slice(0, 1).join("")}
    ${gm ? `<div class="ts-rc-acts"><button type="button" class="ts-btn" data-w="war"><i class="fa-solid fa-khanda"></i> ${r.state === "war" ? "Sides" : "War"}</button>${r.state === "peace" ? "" : `<button type="button" class="ts-btn" data-w="peace"><i class="fa-solid fa-dove"></i> ${r.state === "fallen" ? "Rises again" : "Peace"}</button>`}${r.state === "fallen" ? "" : `<button type="button" class="ts-btn" data-w="fallen"><i class="fa-solid fa-chess-king"></i> Falls</button>`}</div>
    <div class="ts-rc-acts"><button type="button" class="ts-btn" data-edit><i class="fa-solid fa-pen"></i> Edit</button><button type="button" class="ts-btn" data-land><i class="fa-solid fa-draw-polygon"></i> Borders</button><button type="button" class="ts-btn" data-eye><i class="fa-solid ${r.pub ? "fa-eye" : "fa-eye-slash"}"></i> ${r.pub ? "Hide" : "Show"}</button></div>` : ""}
    <label class="ts-rc-tint">Colour on your map <input type="range" min="0" max="100" step="5" value="${Math.round(strength() * 100)}" name="tint" aria-label="Colour of the kingdoms on your map"></label>`;
}
function writing(home, r) {
  const f = factsOf(home, r), swatch = (k, now) => `<div class="ts-realm-colors" data-k="${k}">${[...COLORS, "#e8d9b5"].map(c => `<button type="button" data-c="${c}" class="${now === c ? "on" : ""}" style="background:${c}" aria-label="${c}"></button>`).join("")}<input type="color" name="${k}" value="${esc(now)}" aria-label="Another colour"></div>`;
  return `<header><img class="ts-rc-arms" src="${bannerURL(lookOf(r))}" alt=""><div><input type="text" name="name" maxlength="60" value="${esc(r.name)}" aria-label="Name of the kingdom"><small>Its banner</small></div></header>
    <div class="ts-rc-patterns">${Object.entries(PATTERNS).map(([k, l]) => `<button type="button" data-p="${k}" class="${(r.pattern ?? "plain") === k ? "on" : ""}" title="${l}" aria-label="${l}"><img src="${bannerURL({ ...lookOf(r), pattern: k, state: "peace" })}" alt=""></button>`).join("")}</div>
    <div class="ts-mark-icons">${EMBLEMS.map(i => `<button type="button" data-e="${i}" class="${(r.emblem ?? "crown") === i ? "on" : ""}" aria-label="${i}"><i class="fa-solid fa-${i}"></i></button>`).join("")}</div>
    ${swatch("color", r.color)}${swatch("color2", r.color2 ?? "#e8d9b5")}
    <label class="ts-rc-field"><span>Capital</span><select name="capital"><option value="">${f.all.length ? "Its largest town" : "No town in its land yet"}</option>${f.all.map(p => `<option value="${esc(p.id)}" ${r.capital === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
    <label class="ts-rc-field"><span>Ruler</span><input type="text" name="ruler" maxlength="60" value="${esc(r.ruler)}" placeholder="a name, or drop an actor"></label>
    <label class="ts-rc-field"><span>Deities</span><input type="text" name="gods" maxlength="300" value="${esc((r.gods ?? []).map(g => g.name).join(", "))}" placeholder="names, or drop them here"></label>
    <textarea name="text" rows="3" maxlength="600" placeholder="What your players know of it" aria-label="What your players know of it">${esc(r.text)}</textarea>
    <p class="ts-rc-note">${r.link ? `<i class="fa-solid fa-book-open"></i> A journal is linked. <button type="button" class="ts-link" data-unlink>Take it off</button>` : "Drop a journal here to link it. Cities are found on the map by themselves."}</p>
    <div class="ts-ses-row"><button type="submit" class="ts-btn go">Keep</button><button type="button" class="ts-btn danger" data-del>Remove</button></div>`;
}
/** tools: { shut, redraw } from the marks. Answers the card, not yet on the page. */
export function realmCard(q, tools) {
  const home = homeScene(), card = document.createElement("form"); let r = realmsOf(home).find(x => x.id === q.id) ?? q, edit = false; card.className = "tarlan-sandbox embermark ts-mark-card ts-realm-card"; card.dataset.id = r.id;
  const fill = () => { r = realmsOf(home).find(x => x.id === q.id) ?? r; card.innerHTML = edit ? writing(home, r) : reading(home, r); card.classList.toggle("editing", edit); tools.fit?.(card); };
  const now = () => { const e = card.elements; return { ...r, name: e.name.value.trim() || r.name, color: e.color.value, color2: e.color2.value, pattern: card.querySelector("[data-p].on")?.dataset.p ?? "plain", emblem: card.querySelector("[data-e].on")?.dataset.e ?? "crown" }; };
  const show = () => { const n = lookOf(now()); card.querySelector(".ts-rc-arms").src = bannerURL(n); for (const b of card.querySelectorAll("[data-p] img")) b.src = bannerURL({ ...n, pattern: b.parentElement.dataset.p, state: "peace" }); };
  const keep = () => { const e = card.elements, n = now(), had = new Map((r.gods ?? []).map(g => [g.name.toLowerCase(), g])), gods = e.gods.value.split(",").map(s => s.trim()).filter(Boolean).map(s => had.get(s.toLowerCase()) ?? { name: s }), ruler = e.ruler.value.trim(); return saveRealm(home, r.id, { name: n.name, color: n.color, color2: n.color2, pattern: n.pattern, emblem: n.emblem, text: e.text.value.trim(), capital: e.capital.value || null, ruler, rulerId: ruler === r.ruler ? r.rulerId ?? null : null, gods }); };
  card.addEventListener("input", (e) => { const t = e.target; if (t.name === "tint") return tintRealms(t.value / 100); if (t.type === "color") { for (const b of t.parentElement.querySelectorAll("[data-c]")) b.classList.toggle("on", b.dataset.c === t.value); show(); } });
  card.addEventListener("change", (e) => { if (e.target.name === "tint") game.settings.set(MODULE_ID, "realmColor", Number(e.target.value)); });
  card.addEventListener("submit", async (e) => { e.preventDefault(); if (!edit) return; await keep(); edit = false; fill(); });
  card.addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return; const d = b.dataset, pick = (s) => { for (const x of b.parentElement.querySelectorAll(s)) x.classList.toggle("on", x === b); show(); };
    if (d.c) { b.parentElement.querySelector("input").value = d.c; return pick("[data-c]"); } if (d.p) return pick("[data-p]"); if (d.e) return pick("[data-e]");
    if ("close" in d) return tools.shut(); if (d.go) { const p = atlasOf(home).places.find(x => x.id === d.go); tools.shut(); return p && goTo(p.u, p.v); }
    if (d.region) { tools.shut(); return enter(d.region); }
    if (d.realm) { const q = realmsOf(home).find(x => x.id === d.realm); tools.shut(); if (q?.at) { goTo(...q.at); setTimeout(async () => (await import("../marks.js")).openMark(q.id), 520); } return; }
    if (d.god) return fromUuid(r.gods[d.god].uuid).then(x => x?.sheet?.render(true)).catch(() => null); if ("ruler" in d) return fromUuid(r.rulerId).then(x => x?.sheet?.render(true)).catch(() => null); if ("link" in d) return fromUuid(r.link).then(x => x?.documentName === "JournalEntryPage" ? x.parent.sheet.render(true, { pageId: x.id }) : x?.sheet?.render(true)).catch(() => null);
    if (d.w) { tools.shut(); return setState(home, r.id, d.w); } if ("edit" in d) { edit = true; fill(); return card.elements.name.focus(); } if ("eye" in d) { await saveRealm(home, r.id, { pub: !r.pub }); return fill(); }
    if ("land" in d) { tools.shut(); const [{ Cartographer }, { setCartoTool, carto }, { choose }] = await Promise.all([import("./cartographer.js"), import("../atlas-tools.js"), import("./realm-brush.js")]); Cartographer.show(); if (carto.tool !== "realm") setCartoTool("realm"); import("./realm-brush.js").then(B => { B.brush.points = true; choose(r.id); Cartographer.refresh(); }); return; }
    if ("unlink" in d) { await keep(); await saveRealm(home, r.id, { link: null }); return fill(); }
    if ("del" in d) { const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: "Remove the kingdom" }, content: `<p>Take <b>${esc(r.name)}</b> off the map? Its land belongs to nobody then.</p>` }).catch(() => false); if (ok) { tools.shut(); await saveRealm(home, r.id, null); } }
  });
  if (game.user.isGM) { card.addEventListener("dragover", (e) => e.preventDefault()); card.addEventListener("drop", async (e) => {
    let d = null; try { d = JSON.parse(e.dataTransfer.getData("text/plain")); } catch { return; } if (!d?.uuid) return; e.preventDefault(); e.stopPropagation(); const doc = await fromUuid(d.uuid).catch(() => null); if (!doc) return; if (edit) await keep(); r = realmsOf(home).find(x => x.id === r.id) ?? r;
    if (d.type === "Actor") await saveRealm(home, r.id, { ruler: doc.name, rulerId: doc.uuid }); else if (d.type === "Item") await saveRealm(home, r.id, { gods: [...(r.gods ?? []).filter(g => g.name !== doc.name), { name: doc.name, uuid: doc.uuid, img: doc.img ?? null }] }); else if (["JournalEntry", "JournalEntryPage"].includes(d.type)) await saveRealm(home, r.id, { link: doc.uuid }); else return; fill();
  }); }
  card.refill = () => { if (!edit) fill(); }; fill(); return card;
}
