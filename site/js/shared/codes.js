// Room codes. The host shows a room code, and each player types it on a phone.

/**
 * The letters of a room code. The set has no vowels, so a code cannot be a rude word.
 * The set has no Y, because Y can replace a vowel.
 */
export const CODE_LETTERS = "BCDFGHJKLMNPQRSTVWXZ";

/** The number of letters in a room code. There are 20^4 = 160 000 room codes. */
export const CODE_LENGTH = 4;

const CODE_PATTERN = new RegExp("^[" + CODE_LETTERS + "]{" + CODE_LENGTH + "}$");

/**
 * Makes a random room code. Each letter has the same probability.
 * @returns {string} A room code, for example "BKTR".
 */
export function makeRoomCode() {
  // A byte below this limit gives each letter the same probability.
  const limit = 256 - (256 % CODE_LETTERS.length);
  const bytes = new Uint8Array(1);
  let code = "";
  while (code.length < CODE_LENGTH) {
    crypto.getRandomValues(bytes);
    if (bytes[0] < limit) code += CODE_LETTERS[bytes[0] % CODE_LETTERS.length];
  }
  return code;
}

/**
 * Tells if the text is a room code.
 * @param {unknown} text The text to examine.
 * @returns {boolean} True when the text is a room code in capital letters.
 */
export function isRoomCode(text) {
  return typeof text === "string" && CODE_PATTERN.test(text);
}

/**
 * Cleans text that a player typed or that came from a link.
 * The function makes capital letters, removes each character that a room code cannot have,
 * and keeps the first letters. The result can be shorter than a room code.
 * @param {unknown} text The text to clean.
 * @returns {string} Zero to CODE_LENGTH letters of a room code.
 */
export function cleanRoomCode(text) {
  let code = "";
  for (const letter of String(text == null ? "" : text).toUpperCase()) {
    if (CODE_LETTERS.includes(letter) && code.length < CODE_LENGTH) code += letter;
  }
  return code;
}
