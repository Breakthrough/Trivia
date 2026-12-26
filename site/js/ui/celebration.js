import { html } from "./lib.js";

// Paired side bursts leave the middle of the podium readable. Each strip
// has independent horizontal travel, gravity and rotation, all run by CSS.
const strips = Array.from({ length: 36 }, (_, i) => ({
  "--side": i % 2 ? -1 : 1,
  "--reach": (7 + (i * 13) % 32) + "cqw",
  "--height": (48 + (i * 17) % 43) + "cqh",
  "--delay": (50 + (i * 41) % 340) + "ms",
  "--flight": (1450 + (i * 83) % 850) + "ms",
  "--turn": (220 + (i * 37) % 320) + "ms",
}));

export function Celebration() {
  return html`
    <div class="confetti" aria-hidden="true">
      ${strips.map((style, index) => html`<i key=${index} style=${style}><b></b></i>`)}
    </div>`;
}
