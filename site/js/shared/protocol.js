// The messages between the host screen and a phone.
//
// A message is a plain JSON object with a "type". The links carry the messages. A link does
// not prove who sent a message, two links can deliver the same message two times, and a person
// who has the room code can send an old message again. Thus:
// - The receiver checks each message with the functions of this file before it uses the
//   message. The check functions make a new object with the known fields only.
// - Each message that a phone sends for its seat has the secret token of the seat ("k") and a
//   number that only goes up ("n"). The host drops a number that is not above the last number
//   of the seat. The id of a seat is public and proves nothing.

/** The version of the messages. The host refuses a phone that has a different version. */
export const PROTOCOL_VERSION = 2;

/** The limits that the host and the phone apply to all messages. */
export const LIMITS = Object.freeze({
  /** The most characters of one message of a phone as JSON text. */
  messageChars: 4096,
  /** The most characters of a player name. */
  name: 16,
  /** The most characters of a text that a player writes in a game. */
  text: 60,
  /** The most seats of a room. */
  seats: 10,
  /** The most levels of lists and objects in the value of an intent. */
  depth: 4,
});

/**
 * The reasons that a phone session gives with the states "refused" and "closed".
 * With "refused":
 * - "version": the phone page and the host page have different versions. Load the page again.
 * - "full": the room has all its seats.
 * - "locked": the host closed the room for new players.
 * - "playing": a mode runs. Ask again when the view has can.join.
 * - "name": the name is empty.
 * - "avatar": a different seat has the avatar, or the avatar is not known.
 * With "closed":
 * - "kicked": the host removed the seat.
 * - "closed": the host closed the room.
 * - "moved": a different page took the seat, for example a second tab of the same phone.
 * - "left": the page called leave().
 * - "failed": the page cannot make its links.
 */
export const REFUSAL_REASONS = Object.freeze([
  "version", "full", "locked", "playing", "name", "avatar", "kicked", "closed", "moved", "left", "failed",
]);

/**
 * @typedef {{ type: "hello", v: number, build: string, seatId?: string, k?: string, n?: number }
 *   | { type: "join", name: string, avatar: string }
 *   | { type: "intent", k: string, n: number, i: number, phaseId: number, kind: string, value: any }
 *   | { type: "ping", t: number, ve: number, vn: number, k?: string, n?: number }
 *   | { type: "bye", k: string, n: number }} PhoneMessage
 * What a phone sends to the host. "k" is the token of the seat. "n" is the number of the
 * message: each message of a seat has a higher number than the message before it, also after
 * a reload of the phone page.
 * - "hello": the first message on each link. With seatId, k and n, the phone takes its seat
 *   again, for example after a reload.
 * - "join": the phone asks for a new seat.
 * - "intent": an input of the player in the phase with this id. "i" is the id of the intent:
 *   the "n" of its first copy. The phone sends the intent again with a new "n" and the same
 *   "i" until the host confirms it, and the host does it one time.
 * - "ping": the host answers with "pong" and the same t. "ve" and "vn" are the numbers of the
 *   newest view that the phone has, so the host can send a view again that was lost. A phone
 *   without a seat sends no "k" and no "n".
 * - "bye": the phone gives up its seat.
 */

/**
 * @typedef {{ type: "welcome", v: number, build: string, room: string, seatId: string, token: string, n: number,
 *             e: number, vn: number, view: any }
 *   | { type: "refused", reason: string }
 *   | { type: "who", n: number }
 *   | { type: "view", e: number, n: number, view: any }
 *   | { type: "ack", i: number }
 *   | { type: "pong", t: number }
 *   | { type: "bye", reason: string }} HostMessage
 * What the host sends to a phone.
 * - "welcome": the phone has a seat. The phone keeps seatId and token for this room. "n" is
 *   the highest message number that the host has for the seat. The phone continues above it.
 *   The message also holds the current view of the seat with its numbers "e" and "vn", so the
 *   phone has the seat and its view at the same moment.
 * - "refused": the answer to a "hello" or a "join" that the host does not accept. The reason
 *   "seat" tells that the host does not have the seat of the "hello". See REFUSAL_REASONS.
 * - "who": the host does not know this phone page, or the number of its "hello" was too low.
 *   The phone sends "hello" again with a number above "n".
 * - "view": all that the phone must show now. "e" is the number of the run of the host page,
 *   and "n" is the number of the view in that run. The phone keeps only the newest view. A
 *   phone without a seat gets the view for a seat that the game does not have.
 * - "ack": the host has all intents of the seat up to the id "i".
 * - "bye": the host removed the seat or closed the room. The phone stops.
 */

const ID = /^[A-Za-z0-9_-]{1,40}$/;

/** The kind of an intent. The kinds of the lead seat have a colon, for example "lead:pause". */
const KIND = /^[A-Za-z0-9_:-]{1,40}$/;

/** Characters that have no place in a name: control characters, and marks that hide text or change its direction. */
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]+/g;

/**
 * Makes a player text safe to keep and to compare: no control characters, no line breaks, no
 * marks that hide text or change its direction, single spaces, no spaces at the ends, and not
 * longer than the limit. The page must still show the text as plain text.
 * @param {any} text
 * @param {number} max The most characters.
 * @returns {string} The clean text. Empty when the input is not a text.
 */
export function cleanText(text, max) {
  if (typeof text !== "string") return "";
  // A very long text is cut before the slow steps.
  const clean = text.slice(0, max * 8).normalize("NFC").replace(UNSAFE, " ").replace(/\s+/g, " ").trim();
  return Array.from(clean).filter(isWholeCharacter).slice(0, max).join("").trim();
}

/**
 * Checks a message that a phone sent.
 * @param {any} message The message after JSON.parse.
 * @returns {PhoneMessage | null} A new message with clean fields, or null when it is not valid.
 */
export function checkPhoneMessage(message) {
  if (!isSmallObject(message)) return null;
  const signed = isId(message.k) && isCount(message.n);
  switch (message.type) {
    case "hello": {
      if (!Number.isInteger(message.v) || typeof message.build !== "string") return null;
      /** @type {PhoneMessage} */
      const hello = { type: "hello", v: message.v, build: message.build.slice(0, 40) };
      if (message.seatId !== undefined || message.k !== undefined || message.n !== undefined) {
        if (!isId(message.seatId) || !signed) return null;
        hello.seatId = message.seatId;
        hello.k = message.k;
        hello.n = message.n;
      }
      return hello;
    }
    case "join":
      if (typeof message.name !== "string" || !isId(message.avatar)) return null;
      return { type: "join", name: cleanText(message.name, LIMITS.name), avatar: message.avatar };
    case "intent": {
      if (!signed || !isCount(message.i) || !Number.isInteger(message.phaseId) || !isKind(message.kind)) return null;
      const value = message.value === undefined ? null : message.value;
      if (!isShallow(value, LIMITS.depth)) return null;
      return { type: "intent", k: message.k, n: message.n, i: message.i, phaseId: message.phaseId, kind: message.kind, value };
    }
    case "ping": {
      if (!Number.isFinite(message.t)) return null;
      /** @type {PhoneMessage} */
      const ping = { type: "ping", t: message.t, ve: isCount(message.ve) ? message.ve : 0, vn: isCount(message.vn) ? message.vn : 0 };
      if (message.k !== undefined || message.n !== undefined) {
        if (!signed) return null;
        ping.k = message.k;
        ping.n = message.n;
      }
      return ping;
    }
    case "bye":
      return signed ? { type: "bye", k: message.k, n: message.n } : null;
    default:
      return null;
  }
}

/**
 * Checks a message that the host sent.
 * @param {any} message The message after JSON.parse.
 * @returns {HostMessage | null} A new message, or null when it is not valid.
 */
export function checkHostMessage(message) {
  if (!isObject(message)) return null;
  switch (message.type) {
    case "welcome":
      return Number.isInteger(message.v) && typeof message.build === "string" && typeof message.room === "string"
        && isId(message.seatId) && isId(message.token) && isCount(message.n)
        && isCount(message.e) && isCount(message.vn) && isObject(message.view)
        ? {
          type: "welcome", v: message.v, build: message.build, room: message.room,
          seatId: message.seatId, token: message.token, n: message.n,
          e: message.e, vn: message.vn, view: message.view,
        }
        : null;
    case "refused":
    case "bye":
      return typeof message.reason === "string" ? { type: message.type, reason: message.reason.slice(0, 20) } : null;
    case "who":
      return { type: "who", n: isCount(message.n) ? message.n : 0 };
    case "view":
      return isCount(message.e) && isCount(message.n) && isObject(message.view)
        ? { type: "view", e: message.e, n: message.n, view: message.view }
        : null;
    case "ack":
      return isCount(message.i) ? { type: "ack", i: message.i } : null;
    case "pong":
      return Number.isFinite(message.t) ? { type: "pong", t: message.t } : null;
    default:
      return null;
  }
}

/**
 * @param {any} value
 * @returns {boolean} True for a short id of letters, digits, "_" and "-".
 */
function isId(value) {
  return typeof value === "string" && ID.test(value);
}

/**
 * @param {any} value
 * @returns {boolean} True for the kind of an intent.
 */
function isKind(value) {
  return typeof value === "string" && KIND.test(value);
}

/**
 * @param {any} value
 * @returns {boolean} True for a whole number from 0 that JavaScript holds exactly.
 */
function isCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

/**
 * @param {string} character One character of a text, as Array.from gives it.
 * @returns {boolean} False for one half of a character that needs two halves.
 */
function isWholeCharacter(character) {
  const code = character.charCodeAt(0);
  return character.length > 1 || code < 0xd800 || code > 0xdfff;
}

/**
 * Tells if a JSON value has few levels of lists and objects, and no key that changes an object.
 * @param {any} value
 * @param {number} depth The most levels.
 * @returns {boolean}
 */
function isShallow(value, depth) {
  if (value === null || typeof value !== "object") return true;
  if (depth <= 0 || Object.prototype.hasOwnProperty.call(value, "__proto__")) return false;
  return Object.values(value).every((item) => isShallow(item, depth - 1));
}

/**
 * @param {any} value
 * @returns {boolean} True for an object that is not a list.
 */
function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * @param {any} message
 * @returns {boolean} True for a plain object that is not too large as JSON text.
 */
function isSmallObject(message) {
  if (!isObject(message)) return false;
  try {
    return JSON.stringify(message).length <= LIMITS.messageChars;
  } catch {
    return false;
  }
}
