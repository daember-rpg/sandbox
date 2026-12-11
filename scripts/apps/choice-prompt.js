import { MODULE_ID } from "../constants.js";
import * as store from "../store.js";
import { ACTIVITIES, CAMP_ACTIVITIES, MAX_PLAN_DAYS, partyMembers, planOf, readyFor, daysToPlan, currentDay, estimate } from "../journey.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * One pop-up when the party sets out: each player plans, day by day, what their character(s)
 * do on the road and at camp for the whole journey. Can be reopened from the Wayfarer panel
 * to change the days that haven't happened yet.
 */
export class ChoicePrompt extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "tarlan-sandbox-choice",
    classes: ["tarlan-sandbox", "embermark"],
    window: { title: "Journey plan", icon: "fa-solid fa-route", resizable: true },
    position: { width: 560, height: "auto" },
    actions: { confirm: ChoicePrompt.#onConfirm, later: ChoicePrompt.#onLater, fillDown: ChoicePrompt.#onFillDown, pickActor: ChoicePrompt.#onPickActor }
  };
  static PARTS = { main: { template: `modules/${MODULE_ID}/templates/choice-prompt.hbs`, scrollable: [".ts-days"] } };

  static #open = null;
  /** Show the prompt if this user has characters that still need to plan before setting out. */
  static check() {
    const j = store.journey();
    if (j.status !== "preparing") { if (this.#open && !this.#open.manual) { this.#open.close(); this.#open = null; } return; }
    const mine = this.myMembers();
    if (!mine.length || mine.every(a => readyFor(a) === j.phase)) return;
    if (this.#open?.rendered && this.#open.phase === j.phase) return;
    this.#open?.close();
    this.#open = new ChoicePrompt(j.phase, false);
    this.#open.render({ force: true });
  }
  /** Open by hand (Wayfarer panel) to review or change the plan. */
  static openManual() {
    if (!this.myMembers().length) return ui.notifications.info("You have no characters in the party.");
    this.#open?.close();
    this.#open = new ChoicePrompt(store.journey().phase, true);
    this.#open.render({ force: true });
  }
  static myMembers() {
    return partyMembers().filter(a => game.user.isGM ? !a.hasPlayerOwner : a.isOwner);
  }

  constructor(phase, manual) {
    super();
    this.phase = phase;
    this.manual = manual;
    this.actorId = null;
    this.drafts = new Map(); // actor id → plan being edited (kept when switching characters)
  }

  #days() { return daysToPlan(); }
  #draft(a, n) {
    let d = this.drafts.get(a.id);
    if (!d) { d = planOf(a, n); this.drafts.set(a.id, d); }
    while (d.length < n) d.push({ ...d.at(-1) });
    return d.slice(0, n);
  }
  /** Read the visible rows back into the draft before re-rendering or saving. */
  #collect() {
    const a = game.actors.get(this.actorId);
    if (!a || !this.element) return;
    const d = this.drafts.get(a.id);
    if (!d) return;
    for (const row of this.element.querySelectorAll("[data-day]")) {
      const i = Number(row.dataset.day) - 1;
      if (!d[i]) continue;
      const r = row.querySelector("[name=road]"), c = row.querySelector("[name=camp]");
      if (r && !r.disabled) d[i].road = r.value;
      if (c && !c.disabled) d[i].camp = c.value;
    }
  }

  async _prepareContext() {
    const mine = ChoicePrompt.myMembers();
    if (!mine.some(a => a.id === this.actorId)) this.actorId = mine[0]?.id ?? null;
    const actor = game.actors.get(this.actorId);
    const n = this.#days();
    const j = store.journey();
    const today = ["idle", "preparing"].includes(j.status) ? 1 : currentDay();
    const est = estimate();
    const lastDay = est ? Math.ceil(est.days) + (today - 1) : n;
    const opts = (list, cur) => Object.entries(list).map(([id, v]) => ({ id, label: v.label, hint: v.hint, selected: cur === id }));
    const plan = actor ? this.#draft(actor, n) : [];
    return {
      intro: this.manual && j.status !== "preparing"
        ? "Change what your character does on the days still ahead. Days already travelled are locked."
        : "Plan the whole journey now, day by day: what your character does while marching and at camp that night. Talk it over as a group.",
      tooMany: n >= MAX_PLAN_DAYS,
      maxDays: MAX_PLAN_DAYS,
      members: mine.map(a => ({ id: a.id, name: a.name, img: a.img, active: a.id === this.actorId, ready: readyFor(a) === this.phase })),
      many: mine.length > 1,
      actor: actor ? { name: actor.name, img: actor.img } : null,
      days: plan.map((p, i) => {
        const day = i + 1;
        return {
          day, past: day < today, today: day === today && !["idle", "preparing"].includes(j.status),
          arrival: day === lastDay && day === n,
          road: opts(ACTIVITIES, p.road),
          camp: opts(CAMP_ACTIVITIES, p.camp)
        };
      })
    };
  }

  _onRender() {
    // keep edits in the draft as the user goes, so switching characters never loses them
    this.element.querySelectorAll("[data-day] select").forEach(s => s.addEventListener("change", () => this.#collect()));
  }

  static #onPickActor(_e, el) {
    this.#collect();
    this.actorId = el.dataset.actor;
    this.render();
  }

  /** Copy one day's choices to every later day. */
  static #onFillDown(_e, el) {
    this.#collect();
    const d = this.drafts.get(this.actorId);
    const from = Number(el.dataset.day) - 1;
    if (!d?.[from]) return;
    for (let i = from + 1; i < d.length; i++) d[i] = { ...d[from] };
    this.render();
  }

  static async #onConfirm() {
    this.#collect();
    const n = this.#days();
    const j = store.journey();
    for (const a of ChoicePrompt.myMembers()) {
      if (!a.isOwner) continue;
      const plan = this.#draft(a, n);
      const update = { [`flags.${MODULE_ID}.plan`]: plan };
      if (j.status === "preparing") update[`flags.${MODULE_ID}.ready`] = j.phase;
      await a.update(update);
    }
    this.close();
  }
  static #onLater() { this.close(); }
}
