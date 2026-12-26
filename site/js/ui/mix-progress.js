import { html } from "./lib.js";
import { marquee } from "./marquee.js";

export function nextTitle(show) {
  return show.nextId === "music-year" ? "Music" : show.modes.find((entry) => entry.id === show.nextId)?.title;
}

// Every board follows the same show order, even when this is a game's last turn.
export function scoreNext(game, single) {
  const { show } = game;
  if (!show?.cycles) return html`<p class="scores-next">${single}</p>`;
  return html`<p class="scores-next mix-next" key=${show.nextId}>
    ${show.nextId ? html`${marquee(show.nextId)}Up next <strong>${nextTitle(show)}</strong>`
      : html`<strong>Final scores coming up</strong>`}
  </p>`;
}
