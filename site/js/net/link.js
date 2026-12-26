// The interface that all links share, and small tools for the code of the links.
//
// A link carries JSON messages between the page of one phone and the page of the host.
// There are two kinds of link:
// - "rtc": a WebRTC data channel. See rtc-link.js.
// - "relay": encrypted messages through a public MQTT broker. See relay-link.js.
// The two kinds do not use each other. One phone can have a link of each kind at the same time.
//
// What a link does:
// - It connects by itself, and it connects again by itself after a failure.
// - It tells its state. A message can go through the link only while the state is "open".
// - It passes each message at most one time and in the sequence of sending.
//
// What a link does not do:
// - It does not repeat a message that was lost. A message can be lost when the state changes.
// - It does not prove who is at the other end. Each person who has the room code can connect.
// The session layer above the links must number its messages and must check each message.

/**
 * The kind of a link.
 * @typedef {"rtc" | "relay"} LinkKind
 */

/**
 * The state of a link.
 * - "connecting": the link is not ready. It tries to connect.
 * - "open": messages can go through the link.
 * - "closed": the link has stopped and does not connect again. Make a new link to continue.
 * @typedef {"connecting" | "open" | "closed"} LinkState
 */

/**
 * A function that gets each message from the other end.
 * @callback MessageHandler
 * @param {any} message The JSON value that the other end sent. Examine it before use.
 * @returns {void}
 */

/**
 * A function that gets each change of state.
 * @callback StateHandler
 * @param {LinkState} state The new state.
 * @param {string} detail A short text for a log. It tells why the state changed.
 * @returns {void}
 */

/**
 * A function that gets a line of text for a connection log.
 * @callback LogHandler
 * @param {string} text
 * @returns {void}
 */

/**
 * One link between this page and one other page.
 *
 * The phone makes its links with createRtcLink and createRelayLink.
 * The host gets its links from a LinkHost.
 *
 * @typedef {Object} Link
 * @property {LinkKind} kind The kind of the link.
 * @property {string} peer The name of the page at the other end. On the host, this is the
 *   name that the phone page made with makePeerName. The two links of one phone page have the
 *   same name. On the phone, this is "host".
 * @property {LinkState} state The current state.
 * @property {() => void} open Starts the link. Add the handlers first. A link from a LinkHost
 *   is started already.
 * @property {(message: unknown) => boolean} send Sends a JSON value. Returns false when the
 *   link did not accept the message: the state is not "open", the message is larger than
 *   MAX_MESSAGE_BYTES, or the link has too much unsent data. True does not prove that the
 *   message arrived.
 * @property {(handler: MessageHandler) => (() => void)} onMessage Adds a handler for messages.
 *   Returns a function that removes the handler.
 * @property {(handler: StateHandler) => (() => void)} onState Adds a handler for changes of
 *   state. Returns a function that removes the handler.
 * @property {() => void} close Stops the link. The state becomes "closed".
 */

/**
 * The host end of one kind of link. It accepts the links of all phones.
 *
 * The host has at most one link of each kind for each phone page. When the phone goes away,
 * the state of its link becomes "connecting". When the phone comes back, the state of the
 * same link becomes "open" again. After LINK_DROP_MS without the phone, the state becomes
 * "closed", and the phone gets a new link when it comes back.
 *
 * @typedef {Object} LinkHost
 * @property {LinkKind} kind The kind of the links.
 * @property {LinkState} state "open" while phones can find the host through this kind of link.
 * @property {() => void} open Starts to accept links. Add the handlers first.
 * @property {(handler: (link: Link) => void) => (() => void)} onLink Adds a handler for each
 *   new link. The link is open when the handler gets it. Add the handlers of the link in this
 *   handler, so that no message is lost.
 * @property {(handler: StateHandler) => (() => void)} onState Adds a handler for changes of
 *   state.
 * @property {() => void} close Stops all links of this kind.
 */

/**
 * The largest message that a link accepts: the number of bytes of its JSON text in UTF-8.
 * All browsers pass a WebRTC data channel message of this size, and the public MQTT brokers
 * pass it in much less than one second.
 */
export const MAX_MESSAGE_BYTES = 16000;

/** The host makes the state of a link "connecting" after this time without the phone. */
export const LINK_AWAY_MS = 12000;

/** The host closes a link after this time without the phone. */
export const LINK_DROP_MS = 120000;

/** The host accepts this number of links of one kind. More links are refused. */
export const MAX_LINKS = 64;

const PEER_NAME = /^[0-9a-f]{20}$/;
const encoder = new TextEncoder();

/**
 * Makes the name of this page for its links. Make one name for each load of the phone page,
 * and give the same name to the two links.
 * @returns {string} 20 random hex digits.
 */
export function makePeerName() {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Tells if the value is a name from makePeerName.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isPeerName(value) {
  return typeof value === "string" && PEER_NAME.test(value);
}

/** Count UTF-8 bytes for both individual messages and queued batches. */
export function wireBytes(text) {
  return encoder.encode(text).byteLength;
}

/**
 * Makes the JSON text of a message, if a link can send the message.
 * @param {unknown} message
 * @returns {string | null} The JSON text, or null when the message is not JSON or is too large.
 */
export function toWireText(message) {
  let text;
  try {
    text = JSON.stringify(message);
  } catch (error) {
    return null;
  }
  if (typeof text !== "string") return null;
  // One UTF-16 unit is at most 3 bytes in UTF-8, so the first test is sufficient for short texts.
  if (text.length * 3 > MAX_MESSAGE_BYTES && wireBytes(text) > MAX_MESSAGE_BYTES) return null;
  return text;
}

/**
 * Calculates the time to wait before the next try.
 * The time becomes two times longer with each failure, up to a limit. A random part prevents
 * that many pages try at the same moment.
 * @param {number} failures The number of failures before this try. The first is 0.
 * @param {number} firstMs The time after the first failure.
 * @param {number} maxMs The limit.
 * @returns {number} The time in milliseconds.
 */
export function backoffMs(failures, firstMs, maxMs) {
  const base = Math.min(maxMs, firstMs * 2 ** Math.min(failures, 16));
  return Math.round(base * (0.75 + Math.random() * 0.5));
}

/**
 * A list of handlers for one type of event.
 * @template {(...args: any[]) => void} T
 */
export class Handlers {
  constructor() {
    /** @type {T[]} */
    this.list = [];
  }

  /**
   * Adds a handler.
   * @param {T} handler
   * @returns {() => void} A function that removes the handler.
   */
  add(handler) {
    this.list.push(handler);
    return () => {
      const index = this.list.indexOf(handler);
      if (index >= 0) this.list.splice(index, 1);
    };
  }

  /**
   * Calls all handlers. An error in one handler does not stop the other handlers or the link.
   * @param {Parameters<T>} args
   */
  emit(...args) {
    for (const handler of this.list.slice()) {
      try {
        handler(...args);
      } catch (error) {
        // Show the error in the console, but keep the link in operation.
        setTimeout(() => {
          throw error;
        }, 0);
      }
    }
  }
}

/**
 * Calls a function when the page becomes visible again or the network comes back.
 * A link uses this to try again immediately, because a phone stops the timers and the
 * connections of a page that the player cannot see.
 * @param {() => void} wake The function to call.
 * @returns {() => void} A function that stops the calls.
 */
export function onWake(wake) {
  const visible = () => {
    if (document.visibilityState === "visible") wake();
  };
  document.addEventListener("visibilitychange", visible);
  window.addEventListener("pageshow", wake);
  window.addEventListener("online", wake);
  return () => {
    document.removeEventListener("visibilitychange", visible);
    window.removeEventListener("pageshow", wake);
    window.removeEventListener("online", wake);
  };
}
