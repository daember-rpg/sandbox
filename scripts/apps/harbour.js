import { MODULE_ID } from "../constants.js";
import * as store from "../store.js";
import { getPartyToken, stepTo } from "../party.js";
import { parseKey } from "../hexmath.js";
import { endJourney } from "../journey.js";
import { EventCard } from "./event-card.js";
import { partyMembers, dateLabel } from "../journey.js";
import { formatDays, formatDistance } from "../pathfinding.js";
import {
  VESSELS, COMFORT, SAFETY, destinationPorts, quote, formatCoins, getPlan, setPlan, partyPort,
  setSail, pauseVoyage, resumeVoyage, abandonVoyage, renamePort, removePort, seaWeather, setPortSecret, regionOf
} from "../sea.js";
import { hexCenter } from "../hexmath.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** The harbour of one port: where to, on which ship, for how much — and the voyage under way. */
export class Harbour extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "tarlan-sandbox-harbour",
    classes: ["tarlan-sandbox", "embermark"],
    window: { title: "Harbour", icon: "fa-solid fa-sailboat", resizable: true },
    position: { width: 520, height: "auto" },
    actions: {
      pickVessel: Harbour.#onPickVessel,
      setSail: Harbour.#onSetSail,
      pause: () => pauseVoyage(),
      openEncounter: () => EventCard.check(),
      resume: () => resumeVoyage(),
      abandon: Harbour.#onAbandon,
      rename: Harbour.#onRename,
      remove: Harbour.#onRemove,
      moveParty: async function () {
        const doc = getPartyToken();
        if (!doc) return ui.notifications.warn("There's no party token on this map. Open the map where the party is.");
        await stepTo(doc, parseKey(this.port), { force: true });
      },
      endJourney: async () => { await endJourney(); },
      secret: async function () { const p = store.ports()[this.port]; await setPortSecret(this.port, !p?.secret); }
    }
  };
  static PARTS = { main: { template: `modules/${MODULE_ID}/templates/harbour.hbs`, scrollable: [".ts-vessels"] } };

  static #instance = null;
  static open(portKey) {
    // Players can only use the harbour of the port the party is at (or watch a voyage under way).
    if (!game.user.isGM && store.voyage().status === "idle") {
      const at = partyPort();
      if (!at) return ui.notifications.info("The party isn't at a port.");
      if (portKey && portKey !== at) return ui.notifications.info(`The party isn't in ${store.ports()[portKey]?.name ?? "that port"} — it's in ${store.ports()[at]?.name}.`);
      portKey = at;
    }
    this.#instance ??= new Harbour();
    this.#instance.port = portKey ?? this.#instance.port ?? partyPort() ?? store.voyage().from;
    this.#instance.render({ force: true });
  }
  static refresh() { if (this.#instance?.rendered) this.#instance.render(); }

  get title() {
    const v = store.voyage(), ports = store.ports();
    if (v.status !== "idle") return `Voyage — ${ports[v.from]?.name ?? "?"} to ${ports[v.to]?.name ?? "?"}`;
    return `Harbour — ${ports[this.port]?.name ?? "Port"}`;
  }

  async _prepareContext() {
    const ports = store.ports();
    const port = ports[this.port];
    const v = store.voyage();
    const tok = getPartyToken();
    const canEdit = !!tok?.isOwner && v.status === "idle";
    const here = partyPort() === this.port;
    const plan = getPlan();
    const mine = plan?.from === this.port ? plan : null;
    const n = partyMembers().length || 1;
    const units = store.units();

    const destinations = destinationPorts().filter(p => p.key !== this.port).map(p => {
      const q = quote(this.port, p.key, "cog", n);
      const region = regionOf(p.key, hexCenter)?.label;
      return { key: p.key, name: p.name, region, secret: p.secret, selected: mine?.to === p.key, blocked: !q || q.blocked, km: q?.km ? formatDistance(q.km, units) : "" };
    }).sort((a, b) => a.name.localeCompare(b.name));

    const to = mine?.to && ports[mine.to] ? mine.to : null;
    const vessels = Object.entries(VESSELS).map(([id, ves]) => {
      const q = to ? quote(this.port, to, id, n) : null;
      return {
        id, ...ves, selected: (mine?.vessel ?? "cog") === id,
        comfort: COMFORT[ves.comfort], safety: SAFETY[ves.safety],
        days: q && !q.blocked ? formatDays(q.days) : "—",
        fare: q && !q.blocked ? formatCoins(q.spEach) : `${formatCoins(ves.sp100)} / 100 km`,
        total: q && !q.blocked ? formatCoins(q.spTotal) : ""
      };
    });
    const wx = seaWeather();

    let voyage = null;
    if (v.status !== "idle") {
      const ves = VESSELS[v.vessel];
      voyage = {
        status: v.status, sailing: v.status === "sailing", paused: v.status === "paused", event: v.status === "event" ? v.event : null,
        to: ports[v.to]?.name ?? "?", vessel: ves?.label ?? "", pct: v.path?.length ? Math.round((v.idx / Math.max(1, v.path.length - 1)) * 100) : 0,
        log: game.user.isGM ? (v.log ?? []).slice(-8).reverse() : []
      };
    }
    return {
      port, isGM: game.user.isGM, canEdit, here, destinations, hasDest: !!to, vessels, passengers: n,
      weather: wx.factor !== 1 ? `${wx.label}: ships ${wx.factor > 1 ? "+" : "−"}${Math.round(Math.abs(wx.factor - 1) * 100)}% speed` : null,
      voyage, plannedBy: mine?.by, date: dateLabel(),
      checks: [
        { ok: !!tok, label: tok ? "Party token on this map" : "No party token on this map — open the map where the party is" },
        { ok: here, label: here ? `The party is in ${port?.name}` : `The party is not in ${port?.name ?? "this port"}`, fix: tok && !here && game.user.isGM ? "moveParty" : null, fixLabel: "Move the party here" },
        { ok: !!to, label: to ? `Destination: ${ports[to].name}` : "Choose a destination" },
        { ok: store.journey().status === "idle", label: store.journey().status === "idle" ? "No overland journey under way" : `An overland journey is still ${store.journey().status}`, fix: store.journey().status !== "idle" && game.user.isGM ? "endJourney" : null, fixLabel: "End it" }
      ],
      canSail: game.user.isGM && !!tok && here && !!to && v.status === "idle" && store.journey().status === "idle",
      secret: !!port?.secret
    };
  }

  _onRender() {
    const sel = this.element.querySelector("select[name=destination]");
    sel?.addEventListener("change", () => setPlan({ ...(getPlan() ?? {}), from: this.port, to: sel.value || null, vessel: getPlan()?.vessel ?? "cog" }));
  }

  static async #onPickVessel(_e, el) {
    const plan = getPlan();
    if (!getPartyToken()?.isOwner || store.voyage().status !== "idle") return;
    await setPlan({ ...(plan?.from === this.port ? plan : { from: this.port, to: null }), vessel: el.dataset.vessel });
  }
  static async #onSetSail() {
    const charge = this.element.querySelector("input[name=charge]")?.checked ?? true;
    await setSail({ charge });
  }
  static async #onAbandon() {
    const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: "Abandon the voyage" }, content: "<p>Stop the voyage here? The party stays where the ship is.</p>" });
    if (ok) await abandonVoyage();
  }
  static async #onRename() {
    const cur = store.ports()[this.port]?.name ?? "";
    const name = await foundry.applications.api.DialogV2.prompt({
      window: { title: "Rename port" },
      content: `<input type="text" name="name" value="${foundry.utils.escapeHTML(cur)}" autofocus>`,
      ok: { callback: (_e, b) => b.form.elements.name.value.trim() }
    }).catch(() => null);
    if (name) await renamePort(this.port, name);
  }
  static async #onRemove() {
    const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: "Remove port" }, content: "<p>Remove this port and its ship?</p>" });
    if (ok) { await removePort(this.port); this.close(); }
  }
}

