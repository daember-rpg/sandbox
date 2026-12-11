import * as store from "../store.js";

/** Parchment banner every user sees when the journey has news (no secret numbers). */
export function showDayBanner() {
  const d = store.lastDay();
  if (!d?.text || Date.now() - (d.at ?? 0) > 60000) return;
  document.getElementById("tarlan-sandbox-banner")?.remove();
  const el = document.createElement("div");
  el.id = "tarlan-sandbox-banner";
  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  el.innerHTML = `${d.date ? `<div class="tsb-date">${esc(d.date)}</div>` : ""}<div class="tsb-text">${esc(d.text)}</div>`;
  document.body.append(el);
  requestAnimationFrame(() => el.classList.add("on"));
  setTimeout(() => { el.classList.remove("on"); setTimeout(() => el.remove(), 800); }, 8000);
  el.addEventListener("click", () => el.remove());
}
