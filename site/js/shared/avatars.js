// The avatars that a player can select. Each seat of a room has a different avatar.
//
// The id is also part of the name of the voice clip with the nickname: "nick/<id>".

/**
 * @typedef {Object} Avatar
 * @property {string} id The id in messages, in the state and in clip names.
 * @property {string} name The name that the screens show and the announcer says.
 * @property {string} color The colour of the avatar on the dark stage.
 */

/** @type {readonly Avatar[]} */
export const AVATARS = Object.freeze([
  { id: "crown", name: "Crown", color: "#ffc145" },
  { id: "bolt", name: "Bolt", color: "#ffe866" },
  { id: "diamond", name: "Diamond", color: "#5cd6ff" },
  { id: "star", name: "Star", color: "#c4a1ff" },
  { id: "flame", name: "Flame", color: "#ff8a4c" },
  { id: "ace", name: "Ace", color: "#ff6f91" },
  { id: "target", name: "Target", color: "#ff5c5c" },
  { id: "vinyl", name: "Vinyl", color: "#b8c2d6" },
  { id: "compass", name: "Compass", color: "#4dd6a8" },
  { id: "shield", name: "Shield", color: "#6c9cff" },
  { id: "rocket", name: "Rocket", color: "#ff8ad8" },
  { id: "trophy", name: "Trophy", color: "#b6e04d" },
].map((avatar) => Object.freeze(avatar)));

/**
 * @param {unknown} value
 * @returns {boolean} True when the value is the id of an avatar.
 */
export function isAvatarId(value) {
  return AVATARS.some((avatar) => avatar.id === value);
}
