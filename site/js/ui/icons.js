// Small line icons for the buttons and the marks of the screens, as inline SVG.
// An icon is decoration: the text or the label of its button says what it means.

import { html } from "./lib.js";

/** The path of each icon, in a box of 24 x 24 units. @type {Object<string, string>} */
const PATHS = {
  qr: "M3 3H9V9H3ZM15 3H21V9H15ZM3 15H9V21H3ZM14 14H17V17H21M14 20V21M21 21H20M21 13V13.01",
  check: "M5 12.5 10 17.5 19.5 7",
  cross: "M6.5 6.5 17.5 17.5M17.5 6.5 6.5 17.5",
  minus: "M6.5 12H17.5",
  dots: "M6 12H6.01M12 12H12.01M18 12H18.01",
  pause: "M8.5 5.5V18.5M15.5 5.5V18.5",
  play: "M8 5.5 18.5 12 8 18.5Z",
  skip: "M5.5 5.5 14 12 5.5 18.5ZM18 5.5V18.5",
  flag: "M6 21V4M6 5H17.5L15 9 17.5 13H6",
  lock: "M7 11V8A5 5 0 0 1 17 8V11M5.5 11H18.5V20H5.5Z",
  unlock: "M7 11V8A5 5 0 0 1 16.6 6.2M5.5 11H18.5V20H5.5Z",
  away: "M3 9.5A13.5 13.5 0 0 1 8 6.6M21 9.5A13.5 13.5 0 0 0 12.5 6M6.5 13.5A8 8 0 0 1 10.5 11.4M17.5 13.5A8 8 0 0 0 15.2 11.9M12 18H12.01M4 4 20 20",
  save: "M12 4V15M7.5 10.5 12 15 16.5 10.5M5 19.5H19",
  stop: "M6.5 6.5H17.5V17.5H6.5Z",
  lead: "M12 3.5 14.6 9 20.5 9.7 16.1 13.8 17.3 19.7 12 16.8 6.7 19.7 7.9 13.8 3.5 9.7 9.4 9Z",
  players: "M9 11.5A3.5 3.5 0 1 0 9 4.5 3.5 3.5 0 0 0 9 11.5ZM2.5 19.5C2.5 16 5.4 14 9 14S15.5 16 15.5 19.5M16 11.5A3.2 3.2 0 0 0 16 5M18 14.3C20 15 21.5 16.8 21.5 19.5",
  menu: "M5 7H19M5 12H19M5 17H19",
  next: "M5 12H18M12.5 6 18.5 12 12.5 18",
  clock: "M12 21A9 9 0 1 0 12 3 9 9 0 0 0 12 21ZM12 7.5V12L15 14",
  door: "M14 4H6.5V20H14M10 12H20M16.5 8.5 20 12 16.5 15.5",
};

/**
 * A line icon. It takes the colour of the text around it and the size of its style class.
 * @param {{ name: string, class?: string }} props
 */
export function Icon(props) {
  const name = "icon" + (props.class ? " " + props.class : "");
  return html`
    <svg class=${name} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d=${PATHS[props.name] || PATHS.dots} fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"
        stroke-linejoin="round" />
    </svg>
  `;
}
