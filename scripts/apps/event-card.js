import { MODULE_ID } from "../constants.js";
import * as store from "../store.js";
import { resume, endJourney, continueAtDawn, INIT_SKILLS, setInitSkill, requestInitiative, gmRollInitiative, playerRollInitiative, initiativeResults, partyMembers } from "../journey.js";
import { getPartyToken } from "../party.js";
import { resumeVoyage, abandonVoyage } from "../sea.js";
import {
  eventById, chooseOption, setRoller, playerRoll, gmRoll, checkResults, resolve, redraw, candidates, context,
  dcFor, skillLabel, DEGREE_LABEL
} from "../encounters.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const MODE_LABEL = { one: "one person", group: "the whole party (half must succeed)", each: "everyone, on their own" };

/** What the drawn encounter looks like on a card (shared by the GM card and the player alert). */
function storyContext(e, { gm }) {
  const story = e?.story; const ev = eventById(story?.id);
  if (!story || !ev) return null;
  const level = story.level;
  const results = checkResults(story);
  const opt = story.option !== null && story.option !== undefined ? ev.options[story.option] : null;
  const members = partyMembers();
  const rows = Object.keys(story.requests ?? {}).map(id => {
    const a = game.actors.get(id); const r = results[id];
    return { id, name: a?.name ?? "?", mine: !!a?.isOwner && !game.user.isGM, res: r ? { ...r, label: DEGREE_LABEL[r.degree], ok: r.degree >= 2 } : null };
  });
  return {
    id: ev.id, title: ev.title, text: ev.text, gmNote: gm ? ev.gm : null, tarlan: ev.tags?.includes("tarlan"),
    stage: story.stage, choosing: story.stage === "choose", rolling: story.stage === "rolling", resolved: story.stage === "resolved",
    options: ev.options.map((o, i) => ({
      i, label: o.label, combat: !!o.combat,
      check: o.check ? `${skillLabel(o.check.skill)} · DC ${dcFor(o.check.dc ?? "standard", level)} · ${MODE_LABEL[o.check.mode ?? "group"]}` : null,
      chosen: story.option === i
    })),
    chosen: opt ? { label: opt.label, check: opt.check ? `${skillLabel(opt.check.skill)} · DC ${dcFor(opt.check.dc ?? "standard", level)}` : null, one: opt.check?.mode === "one" } : null,
    rows, rolled: rows.filter(r => r.res).length, total: rows.length,
    roller: opt?.check?.mode === "one" ? Object.keys(story.requests)[0] : null,
    members: members.map(m => ({ id: m.id, name: m.name, selected: Object.keys(story.requests ?? {})[0] === m.id })),
    result: story.result ? { ...story.result, degreeLabel: story.result.degree !== null && story.result.degree !== undefined ? DEGREE_LABEL[story.result.degree] : null, paragraphs: (story.result.text ?? "").split("\n").filter(Boolean) } : null,
    myPending: rows.filter(r => r.mine && !r.res).length > 0
  };
}

/** GM card when the journey or the voyage stops: the encounter, the checks, initiative. */
export class EventCard extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "tarlan-sandbox-event",
    classes: ["tarlan-sandbox", "embermark"],
    window: { title: "Encounter", icon: "fa-solid fa-triangle-exclamation", resizable: true },
    position: { width: 460, height: "auto" },
    actions: {
      resume: EventCard.#onResume, end: EventCard.#onEnd,
      askOne: (_e, el) => requestInitiative([el.dataset.actor]),
      askAll: () => requestInitiative([]),
      gmRollInit: (_e, el) => gmRollInitiative(el.dataset.actor),
      applyCombat: () => applyToCombat(true),
      choose: (_e, el) => chooseOption(Number(el.dataset.option)),
      gmCheck: (_e, el) => gmRoll(el.dataset.actor),
      resolve: () => resolve(),
      redraw: () => redraw(),
      pick: function () { const id = this.element.querySelector("select[name=pick]")?.value; if (id) redraw(id); }
    }
  };
  static PARTS = { main: { template: `modules/${MODULE_ID}/templates/event-card.hbs`, scrollable: [".ts-body"] } };

  static #instance = null;
  static #seen = null;
  static check() {
    if (!game.user.isGM) return PlayerAlert.check();
    const a = store.activeEvent();
    if (!a) { this.#instance?.close(); return; }
    if (this.#seen !== a.e.at) { this.#seen = a.e.at; panToParty(); }
    this.#instance ??= new EventCard();
    this.#instance.render({ force: true });
  }
  static refresh() { if (this.#instance?.rendered) this.#instance.render(); }

  async _prepareContext() {
    const a = store.activeEvent();
    const e = a?.e ?? {};
    const sea = a?.src === "sea";
    const results = initiativeResults();
    const rows = (e.initiative ?? []).map(r => {
      const res = results[r.id];
      return { ...r, res, asked: !!e.requests?.[r.id] && !res, skills: Object.entries(INIT_SKILLS).map(([id, label]) => ({ id, label, selected: id === r.skill })) };
    });
    const order = rows.filter(r => r.res).sort((x, y) => y.res.total - x.res.total).map(r => `${r.name} ${r.res.total}`).join(" · ");
    const story = storyContext(e, { gm: true });
    const ctx = a ? context(a.src, { when: e.when === "night" ? "night" : "day", safety: e.safetyIdx }) : null;
    const choices = ctx ? candidates(ctx).map(c => ({ id: c.ev.id, title: c.ev.title, selected: c.ev.id === e.story?.id })) : [];
    const showInit = !story || story.result?.combat || story.options.some(o => o.chosen && o.combat) || rows.some(r => r.res || r.asked);
    return {
      e, sea, night: e.when === "night", story, choices, rows, showInit,
      anyPending: rows.some(r => !r.res && !r.asked), order, inCombat: !!game.combat,
      where: sea ? `At sea · ${e.weather ?? ""}` : `${e.terrain ?? ""}${e.when === "night" ? " · at camp" : ""}`
    };
  }

  _onRender() {
    this.element.querySelectorAll("select[data-init-skill]").forEach(sel =>
      sel.addEventListener("change", () => setInitSkill(sel.dataset.initSkill, sel.value)));
    this.element.querySelector("select[name=roller]")?.addEventListener("change", (ev) => setRoller(ev.target.value));
  }

  static async #onResume() {
    const a = store.activeEvent();
    if (a?.src === "sea") await resumeVoyage();
    else if (a?.e?.manual) await store.updateJourney({ status: a.e.prevStatus === "event" ? "idle" : (a.e.prevStatus ?? "idle"), event: null });
    else if (a?.e?.when === "night") await continueAtDawn({ skipRoll: true });
    else await resume();
    this.close();
  }
  static async #onEnd() {
    const a = store.activeEvent();
    if (a?.src === "sea") await abandonVoyage();
    else if (a?.e?.manual && a.e.prevStatus === "idle") await store.updateJourney({ status: "idle", event: null });
    else await endJourney();
    this.close();
  }
}

/** Put the encounter's initiative results on the combatants of the current combat. */
export async function applyToCombat(notify = false) {
  const combat = game.combat; if (!combat || !game.user.isGM) return;
  const results = initiativeResults();
  const updates = combat.combatants.filter(c => results[c.actorId]).map(c => ({ _id: c.id, initiative: results[c.actorId].total }));
  if (updates.length) await combat.updateEmbeddedDocuments("Combatant", updates);
  if (notify) ui.notifications.info(updates.length ? `Initiative set for ${updates.length} combatant(s).` : "No party members in the current combat yet.");
}

/** Centre everyone's view on the party token when something happens. */
function panToParty() {
  const o = getPartyToken()?.object;
  if (o) canvas.animatePan({ x: o.center.x, y: o.center.y, duration: 600 });
}

/**
 * What the players see: where it happened, the encounter text, the rolls the GM asked them for,
 * and what came of it — never the GM's secret rolls or notes.
 */
export class PlayerAlert extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "tarlan-sandbox-alert",
    classes: ["tarlan-sandbox", "embermark"],
    window: { title: "The journey stops", icon: "fa-solid fa-triangle-exclamation", resizable: true },
    position: { width: 420, height: "auto" },
    actions: {
      ok: function () { this.close(); },
      roll: async function (_e, el) { el.disabled = true; await playerRollInitiative(el.dataset.actor); },
      check: async function (_e, el) { el.disabled = true; await playerRoll(el.dataset.actor); }
    }
  };
  static PARTS = { main: { template: `modules/${MODULE_ID}/templates/player-alert.hbs`, scrollable: [".ts-body"] } };

  static #instance = null;
  static #seen = null;
  static #lastKey = null;
  static check() {
    const a = store.activeEvent();
    if (!a) { this.#instance?.close(); this.#instance = null; return; }
    const e = a.e;
    const key = `${e.at}:${e.story?.stage}:${e.story?.option}`;
    const pending = myPending().length > 0 || myCheckPending();
    if (this.#seen === e.at) {
      // same encounter: refresh; reopen when something new needs me (a roll, the outcome)
      if (this.#instance?.rendered) this.#instance.render();
      else if (pending || key !== this.#lastKey) { this.#instance ??= new PlayerAlert(); this.#instance.render({ force: true }); }
      this.#lastKey = key;
      return;
    }
    this.#seen = e.at; this.#lastKey = key;
    panToParty();
    foundry.audio.AudioHelper.play({ src: "sounds/notify.wav", volume: 0.6, autoplay: true, loop: false }, false);
    this.#instance ??= new PlayerAlert();
    this.#instance.render({ force: true });
  }
  static refresh() { this.check(); }

  async _prepareContext() {
    const a = store.activeEvent();
    const e = a?.e ?? {};
    const mine = (e.watchers ?? []).filter(w => game.actors.getName(w.name)?.isOwner).map(w => w.name);
    const results = initiativeResults();
    const rolls = (e.initiative ?? []).filter(r => game.actors.get(r.id)?.isOwner && (e.requests?.[r.id] || results[r.id]?.by === "player"))
      .map(r => ({ id: r.id, name: r.name, skill: INIT_SKILLS[e.requests?.[r.id] ?? r.skill], res: results[r.id]?.by === "player" ? results[r.id] : null }));
    return {
      e, sea: a?.src === "sea", night: e.when === "night", scouts: e.scouts ?? [], onWatch: mine, rolls,
      story: storyContext(e, { gm: false })
    };
  }
}

/** My characters the GM has asked to roll initiative and who haven't yet. */
function myPending() {
  const e = store.activeEvent()?.e; if (!e?.requests) return [];
  const res = initiativeResults();
  return Object.keys(e.requests).filter(id => game.actors.get(id)?.isOwner && !res[id]);
}
function myCheckPending() {
  const story = store.activeEvent()?.e?.story; if (story?.stage !== "rolling") return false;
  const res = checkResults(story);
  return Object.keys(story.requests ?? {}).some(id => game.actors.get(id)?.isOwner && !res[id]);
}
