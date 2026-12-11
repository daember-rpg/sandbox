import { MODULE_ID, FLAGS } from "../constants.js";
import { isSandboxScene } from "../calibration.js";
import { setTool, tool } from "../input.js";

/**
 * Access points that don't depend on the Scenes tab (players can't see it) or on scene controls:
 * a draggable floating button on Sandbox maps, and a button on the party token's HUD.
 */
let openPanel = () => {};
export function setPanelOpener(fn) { openPanel = fn; }

export function registerLauncherSettings() {
  game.settings.register(MODULE_ID, "showLauncher", {
    name: "Show the Wayfarer button",
    hint: "A button on Sandbox maps that opens the Wayfarer panel. On by default for players, off for the GM (who has the Scenes tab button and Shift+W).",
    scope: "client", config: true, type: String,
    choices: { auto: "Players only (default)", always: "Always", never: "Never" }, default: "auto",
    onChange: () => { document.getElementById("tarlan-sandbox-launcher")?.remove(); refreshLauncher(); }
  });
}

/**
 * The button lives INSIDE Foundry's player list (as its first row), so it always sits right above
 * the players and moves with them when another module's tray pushes the list around.
 */
export function refreshLauncher() {
  document.getElementById("tarlan-sandbox-launcher")?.remove();
  const mode = game.settings.get(MODULE_ID, "showLauncher");
  const wanted = mode === "always" || (mode === "auto" && !game.user.isGM);
  if (!wanted || !canvas?.ready || !isSandboxScene(canvas.scene)) return;
  const players = document.getElementById("players");
  // A plain <div> styled inline: no Foundry button rules, no stale stylesheet can touch it.
  const el = document.createElement("div");
  el.id = "tarlan-sandbox-launcher";
  el.setAttribute("role", "button");
  el.tabIndex = 0;
  el.title = "Wayfarer — travel, route and journey";
  Object.assign(el.style, {
    boxSizing: "border-box", display: "flex", alignItems: "center", justifyContent: "center", gap: "8px",
    width: "100%", height: "34px", margin: "0 0 6px 0", padding: "0 12px",
    background: "rgba(30, 26, 22, 0.92)", color: "#e8d9b5",
    border: "1px solid rgba(156, 90, 60, 0.9)", borderRadius: "10px", boxShadow: "0 2px 8px rgba(0,0,0,0.35)",
    fontFamily: "Cinzel, serif", fontWeight: "700", fontSize: "13px", letterSpacing: "0.06em", lineHeight: "1",
    cursor: "pointer", pointerEvents: "auto", whiteSpace: "nowrap", userSelect: "none", position: "relative"
  });
  const icon = document.createElement("i");
  icon.className = "fa-solid fa-compass";
  Object.assign(icon.style, { position: "static", margin: "0", color: "#d9774f", fontSize: "15px", lineHeight: "1", width: "auto" });
  const label = document.createElement("span");
  label.textContent = "Wayfarer";
  Object.assign(label.style, { position: "static", margin: "0" });
  el.append(icon, label);
  el.addEventListener("mouseenter", () => { el.style.borderColor = "#d9774f"; el.style.boxShadow = "0 0 12px rgba(179,64,42,0.45)"; });
  el.addEventListener("mouseleave", () => { el.style.borderColor = "rgba(156, 90, 60, 0.9)"; el.style.boxShadow = "0 2px 8px rgba(0,0,0,0.35)"; });
  const open = (ev) => { ev.preventDefault(); ev.stopPropagation(); openPanel(); };
  el.addEventListener("click", open);
  el.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") open(ev); });
  if (players) {
    players.prepend(el);
    // match the width of the player box underneath
    const box = el.nextElementSibling;
    const w = box?.getBoundingClientRect?.().width;
    if (w > 60) el.style.width = `${Math.round(w)}px`;
  } else {
    Object.assign(el.style, { position: "fixed", left: "16px", bottom: "140px", width: "200px", zIndex: "70" });
    document.body.append(el);
  }
}

/** Party token HUD: a "Plan the route" button. */
export function onRenderTokenHUD(hud, html) {
  const doc = hud.object?.document;
  if (!doc?.getFlag(MODULE_ID, FLAGS.party) || !isSandboxScene(doc.parent)) return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  const col = root?.querySelector(".col.left") ?? root?.querySelector(".col");
  if (!col || col.querySelector(".tarlan-sandbox-hud")) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "control-icon tarlan-sandbox-hud";
  btn.dataset.tooltip = "Plan the party's route";
  btn.innerHTML = `<i class="fa-solid fa-map-location-dot"></i>`;
  btn.addEventListener("click", (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    openPanel(true);
    if (tool.name !== "planner") setTool("planner");
    hud.close?.();
  });
  col.append(btn);
}
