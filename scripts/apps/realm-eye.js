/** One button, for everyone, right above the players' list: the kingdoms off this screen, and back. Shift+K does the same. */
import { MODULE_ID } from "../constants.js";
import { homeScene } from "../chronicle.js";
import { visibleRealms, realmsShown, showRealms } from "../realms.js";

let el = null;
export function realmsButton() {
  const here = canvas?.ready && canvas.scene && homeScene() && visibleRealms(homeScene()).length; if (!here) { el?.remove(); el = null; return; } const on = realmsShown(), host = document.getElementById("players");
  if (!el) { el = document.createElement("button"); el.type = "button"; el.id = "tarlan-sandbox-realms-eye"; el.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); showRealms(); }); }
  el.setAttribute("aria-pressed", String(on)); el.classList.toggle("off", !on); el.title = `${on ? "Hide" : "Show"} the kingdoms on your screen (Shift+K)`; el.innerHTML = `<i class="fa-solid fa-flag"></i><span>Kingdoms</span><i class="fa-solid ${on ? "fa-eye" : "fa-eye-slash"}"></i>`;
  el.classList.toggle("floating", !host); if (host) { if (el.parentElement !== host) host.prepend(el); } else if (el.parentElement !== document.body) document.body.append(el);
}
Hooks.on("updateScene", (_s, ch) => { if (ch.flags?.[MODULE_ID]?.realms) realmsButton(); }); for (const h of ["tarlanSandbox.drawn", "renderPlayers", "renderPlayerList"]) Hooks.on(h, () => setTimeout(realmsButton, 0)); Hooks.on("clientSettingChanged", (k) => { if (k === `${MODULE_ID}.borders`) realmsButton(); });
