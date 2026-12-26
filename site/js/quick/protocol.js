// The messages between a phone and the host of the quick game.
//
//   Phone to host: { t: "join", seat, name, avatar, reclaim }  automatic reclaims require a known seat
//                  { t: "leave", seat }                        forget this seat
//                  { t: "intent", seat, phaseId, kind, value }
//   Host to phone: { t: "view", view }
//                  { t: "refused", reason }                   "avatar", "name", "playing", "full" or "removed"
//
// "seat" is a secret text that the phone keeps. The host gives each secret a seat id of the engine.
// Thus a view never shows the secret of a different phone, and a phone cannot act for that seat.

/** The longest name of a player, in characters. */
export const NAME_MAX = 16;

/** The kinds of intent that the host accepts from a phone. */
export const INTENT_KINDS = ["answer", "spin", "lead:start"];

/** @returns {string} A random secret of 32 hex digits. */
export function makeSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * @param {unknown} value
 * @returns {value is string}
 */
export function isSecret(value) {
  return typeof value === "string" && /^[0-9a-f]{32}$/.test(value);
}

/**
 * Removes control characters and extra spaces, and keeps the first characters.
 * @param {unknown} value
 * @returns {string} An empty text when the value is not a name.
 */
export function cleanName(value) {
  if (typeof value !== "string") return "";
  const text = value
    .slice(0, 200)
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return Array.from(text).slice(0, NAME_MAX).join("").trim();
}
