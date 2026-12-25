// The pictures of the avatars: one simple symbol for each avatar, as inline SVG.
// Each symbol is one bold shape in the colour of the avatar, on a round badge. A detail is a dark
// line or a dark dot. The pictures use no text. Generated art replaces them later.

import { AVATARS } from "../shared/avatars.js";
import { html } from "./lib.js";

/** The colour of the details of a symbol: the dark colour of the stage. */
const INK = "#0b0f17";

/**
 * The symbol of each avatar, in a box of 48 x 48 units. The symbol uses about 30 units.
 * @type {Object<string, (color: string) => any>}
 */
const SYMBOLS = {
  crown: (color) => html`
    <path fill=${color} d="M11 31 9.5 16.5 17.5 23 24 12.5 30.5 23 38.5 16.5 37 31ZM11.5 33.5H36.5V37.5H11.5Z" />
  `,
  bolt: (color) => html`
    <path fill=${color} d="M27.5 8 12.5 27H22L19.5 40 35.5 20.5H26Z" />
  `,
  diamond: (color) => html`
    <path fill=${color} d="M16 11.5H32L39.5 21 24 38.5 8.5 21Z" />
    <path fill="none" stroke=${INK} stroke-width="1.8" stroke-linejoin="round" d="M9.5 21H38.5M19.5 12 16.5 21 24 37 31.5 21 28.5 12" />
  `,
  star: (color) => html`
    <path fill=${color} stroke=${color} stroke-width="2" stroke-linejoin="round"
      d="M24 10 27.8 19.7 38.3 20.4 30.2 27 32.8 37.1 24 31.5 15.2 37.1 17.8 27 9.7 20.4 20.2 19.7Z" />
  `,
  flame: (color) => html`
    <path fill=${color} d="M25 7.5C26 14 34 18 34 27.5 34 34.5 29.5 39.5 24 39.5S14 34.5 14 27.5C14 23 16 20 18 17.5 18.5 21 20 23 22 23.5 21 18 22 12 25 7.5Z" />
    <path fill=${INK} d="M24 36C21.2 36 19.5 33.8 19.5 31.2 19.5 28.6 22 27.5 24 24 26 27.5 28.5 28.6 28.5 31.2 28.5 33.8 26.8 36 24 36Z" />
  `,
  ace: (color) => html`
    <path fill=${color} d="M24 8C24 8 10.5 19 10.5 27 10.5 31.5 14 34.5 17.8 34.5 20 34.5 21.8 33.6 23 32 22.7 35 21.5 37.6 19 39.5H29C26.5 37.6 25.3 35 25 32 26.2 33.6 28 34.5 30.2 34.5 34 34.5 37.5 31.5 37.5 27 37.5 19 24 8 24 8Z" />
  `,
  target: (color) => html`
    <circle cx="24" cy="24" r="13.5" fill="none" stroke=${color} stroke-width="5" />
    <circle cx="24" cy="24" r="5.5" fill=${color} />
  `,
  vinyl: (color) => html`
    <circle cx="24" cy="24" r="15.5" fill=${color} />
    <circle cx="24" cy="24" r="10.5" fill="none" stroke=${INK} stroke-width="1.6" />
    <circle cx="24" cy="24" r="5.5" fill=${INK} />
    <circle cx="24" cy="24" r="1.7" fill=${color} />
  `,
  compass: (color) => html`
    <circle cx="24" cy="24" r="14.5" fill="none" stroke=${color} stroke-width="3.6" />
    <path fill=${color} d="M32.5 15.5 27 27 15.5 32.5 21 21Z" />
    <circle cx="24" cy="24" r="1.9" fill=${INK} />
  `,
  shield: (color) => html`
    <path fill=${color} d="M24 8 37.5 13V24C37.5 31.8 31.8 37.4 24 40.5 16.2 37.4 10.5 31.8 10.5 24V13Z" />
    <path fill="none" stroke=${INK} stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" d="M18 24.5 22.5 29 30.5 19.5" />
  `,
  rocket: (color) => html`
    <path fill=${color} d="M24 6.5C29.5 11 32 17.5 32 24.5V31.5H16V24.5C16 17.5 18.5 11 24 6.5ZM16 25 9.5 31.5V37L16 33.5ZM32 25 38.5 31.5V37L32 33.5ZM20 34H28L24 41.5Z" />
    <circle cx="24" cy="19.5" r="3.4" fill=${INK} />
  `,
  trophy: (color) => html`
    <path fill=${color} d="M15.5 9.5H32.5V19C32.5 24.5 28.7 28.5 24 28.5S15.5 24.5 15.5 19ZM21.8 28H26.2V33.5H21.8ZM16.5 33.5H31.5V38.5H16.5Z" />
    <path fill="none" stroke=${color} stroke-width="3" stroke-linecap="round" d="M15 13H10.8V16C10.8 19.8 13 22.3 16.2 23M33 13H37.2V16C37.2 19.8 35 22.3 31.8 23" />
  `,
};

/**
 * @param {string} id
 * @returns {import("../shared/avatars.js").Avatar | null} The avatar with this id, or null.
 */
export function findAvatar(id) {
  return AVATARS.find((avatar) => avatar.id === id) || null;
}

/**
 * The picture of an avatar. The size comes from the style sheet: the picture fills its box.
 * Without a label, the picture is decoration, because the name of the player is next to it.
 * @param {{ id: string, label?: string, class?: string }} props
 */
export function AvatarArt(props) {
  const avatar = findAvatar(props.id);
  const color = avatar ? avatar.color : "#a9b4c6";
  const symbol = avatar && SYMBOLS[avatar.id];
  const name = "avatar-art" + (props.class ? " " + props.class : "");
  return html`
    <svg class=${name} viewBox="0 0 48 48" role=${props.label ? "img" : null} aria-label=${props.label || null}
      aria-hidden=${props.label ? null : "true"} focusable="false">
      <circle cx="24" cy="24" r="22.5" fill=${color} fill-opacity="0.14" stroke=${color} stroke-opacity="0.85" stroke-width="2" />
      ${symbol ? symbol(color) : html`<circle cx="24" cy="24" r="7" fill=${color} />`}
    </svg>
  `;
}
