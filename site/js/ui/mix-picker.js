// Shared by the TV, lead controller and host's media editor.
import { html, useState } from "./lib.js";
import { mixes } from "../game/music-mixes.js";

const groups = [
  ["Party picks", mixes.slice(0, 5)],
  ["Genres", mixes.slice(5, 15)],
  ["Decades", mixes.slice(15)],
];

export function MixPicker({ mix, counts, disabled, choose }) {
  const [group, setGroup] = useState(() => Math.max(0, groups.findIndex(([, list]) => list.some((m) => m.id === mix))));
  const [label, entries] = groups[group];
  return html`<div class="music-browse">
    <div class="music-filters" role="group" aria-label="Browse songs by">
      ${groups.map(([name], i) => html`<button key=${name} class="btn" type="button"
        data-group=${i} aria-pressed=${String(group === i)} onClick=${() => setGroup(i)}>${name}</button>`)}
    </div>
    <div class="music-categories" role="group" aria-label=${label} key=${label}>
      ${entries.map((item) => {
        const n = counts?.[mixes.indexOf(item)];
        return html`<button type="button" key=${item.id} class="btn" name="mix" value=${item.id}
          data-category=${item.id} aria-pressed=${String(item.id === mix)}
          onClick=${() => choose(item.id)} disabled=${disabled || n === 0}>
          <span>${item.label}</span>
          ${n != null && html`<small>${n}<span class="sr-only"> ${n === 1 ? "song" : "songs"}</span></small>`}
        </button>`;
      })}
    </div>
    ${counts && entries.every((m) => !counts[mixes.indexOf(m)]) && html`
      <p role="status">No matches here. Try Party picks or change the audio source.</p>`}
  </div>`;
}
