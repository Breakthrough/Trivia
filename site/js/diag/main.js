// The connection test page. It hosts or joins a test room, and it shows the state and the
// ping time of each link. The only messages are "ping" and "pong".
//
// The burst test sends many pings at the same moment through each open link. It shows if a
// link loses messages when the page sends faster than a public broker permits.
//
// Addresses of the page:
//   diag/                 The start: host or join.
//   diag/?host=CODE       Host the room. A reload keeps the room code.
//   diag/?join=CODE       Join the room.
// Add rtc=0 or relay=0 to test with one link only.

import { BUILD_ID, showBuild } from "../shared/build.js";
import { cleanRoomCode, isRoomCode, makeRoomCode } from "../shared/codes.js";
import { deriveRoomKeys } from "../shared/crypto.js";
import { makePeerName } from "../net/link.js";
import { createRelayHost, createRelayLink } from "../net/relay-link.js";
import { createRtcHost, createRtcLink } from "../net/rtc-link.js";

/** @typedef {import("../net/link.js").Link} Link */
/** @typedef {import("../net/link.js").LinkHost} LinkHost */
/** @typedef {import("../net/link.js").LinkKind} LinkKind */

/** The time between two pings on one link. */
const PING_MS = 3000;

/** A ping without an answer after this time counts as lost. */
const PING_LOST_MS = 10000;

/** The log keeps this number of lines. */
const LOG_LINES = 400;

/** The number of pings in one burst test. */
const BURST_COUNT = 50;

/**
 * A new room starts its relay after the WebRTC broker accepted the room, or after this time.
 * The broker refuses a room code that a different host uses. Thus a new host finds that
 * before it disturbs the phones of the other room on the relay.
 */
const RELAY_WAIT_MS = 3000;

/** The start of the storage key that holds the broker token of a hosted room. */
const TOKEN_KEY = "studio-live.diag.token.";

const KIND_NAMES = { rtc: "WebRTC", relay: "Relay" };
const STATE_NAMES = { open: "Open", connecting: "Connecting", closed: "Closed", off: "Off" };

const params = new URLSearchParams(location.search);
const useRtc = params.get("rtc") !== "0";
const useRelay = params.get("relay") !== "0";

/**
 * Finds an element of the page.
 * @param {string} id
 * @returns {HTMLElement}
 */
function byId(id) {
  const element = document.getElementById(id);
  if (!element) throw new Error("The page has no element with the id " + id + ".");
  return element;
}

// ---- The log -------------------------------------------------------------------------------

const logElement = byId("log");
/** @type {string[]} */
const logLines = [];

/**
 * Adds a line to the log on the page.
 * @param {string} source A short name of the part that writes: "page", "rtc" or "relay".
 * @param {string} text
 */
function log(source, text) {
  const seconds = (performance.now() / 1000).toFixed(3).padStart(9);
  logLines.push(seconds + " " + source.padEnd(5) + " " + text);
  if (logLines.length > LOG_LINES) logLines.shift();
  const atEnd = logElement.scrollTop + logElement.clientHeight >= logElement.scrollHeight - 4;
  logElement.textContent = logLines.join("\n");
  if (atEnd) logElement.scrollTop = logElement.scrollHeight;
}

/**
 * Shows a problem to the person who tests, or hides the last problem.
 * @param {string} text An empty text hides the problem.
 */
function showProblem(text) {
  const element = byId("problem");
  element.textContent = text;
  element.hidden = text === "";
  if (text) log("page", text);
}

window.addEventListener("error", (event) => log("page", "error: " + event.message));
window.addEventListener("unhandledrejection", (event) => log("page", "error: " + String(event.reason)));
document.addEventListener("securitypolicyviolation", (event) => {
  log("page", "the page policy blocked " + event.blockedURI + " (" + event.violatedDirective + ")");
});

byId("copy-log").addEventListener("click", () => {
  const result = byId("copy-result");
  const manual = () => (result.textContent = "Select the text of the log and copy it.");
  if (!navigator.clipboard) manual();
  else navigator.clipboard.writeText(logLines.join("\n")).then(() => (result.textContent = "Copied."), manual);
});

// ---- The rows of the list ------------------------------------------------------------------

/**
 * One row of the list: the host end of a kind of link, or one link.
 * @typedef {Object} Row
 * @property {HTMLLIElement} element
 * @property {Link | null} link The link of the row. Null for a host end and for a link that is off.
 * @property {string} note The last detail of the state.
 * @property {string} path The path of a WebRTC link.
 * @property {number} nextPing The number of the next ping.
 * @property {Map<number, number>} waiting The pings without an answer: number and time of sending.
 * @property {number} pongs The count of answers.
 * @property {number} lost The count of pings without an answer.
 * @property {number} rtt The last round-trip time in milliseconds, or -1.
 * @property {{ id: number, sent: number, got: number, startedAt: number, ms: number } | null} burst
 *   The last burst test: its number, the pings that the link accepted, the answers, the time
 *   of the start, and the time until the last answer.
 */

/** @type {Set<Row>} */
const rows = new Set();

/**
 * Adds a row to the list.
 * @param {"host" | "link"} type
 * @param {LinkKind} kind
 * @param {string} peer The name of the other end, or an empty text for a host end.
 * @param {string} label The text that the person sees.
 * @returns {Row}
 */
function addRow(type, kind, peer, label) {
  const element = document.createElement("li");
  element.dataset.row = type;
  element.dataset.kind = kind;
  element.dataset.peer = peer;
  for (const name of ["name", "state", "detail"]) {
    const part = document.createElement("span");
    part.className = name;
    element.append(part);
  }
  /** @type {HTMLElement} */ (element.children[0]).textContent = label;
  byId("links").append(element);
  /** @type {Row} */
  const row = { element, link: null, note: "", path: "", nextPing: 1, waiting: new Map(), pongs: 0, lost: 0, rtt: -1, burst: null };
  rows.add(row);
  showRow(row, "connecting");
  return row;
}

/**
 * Shows the state of a row.
 * @param {Row} row
 * @param {"open" | "connecting" | "closed" | "off"} state
 */
function showRow(row, state) {
  const element = row.element;
  element.dataset.state = state;
  element.dataset.rtt = row.rtt < 0 ? "" : String(row.rtt);
  element.dataset.pongs = String(row.pongs);
  element.dataset.burst = row.burst ? row.burst.got + "/" + row.burst.sent : "";
  /** @type {HTMLElement} */ (element.children[1]).textContent = STATE_NAMES[state];
  const parts = [];
  if (state === "open" && row.rtt >= 0) parts.push("Ping " + row.rtt + " ms");
  if (state === "open" && row.pongs + row.lost > 0) parts.push(row.pongs + " answers, " + row.lost + " lost");
  if (state === "open" && row.path) parts.push(row.path);
  if (row.burst) parts.push("Burst: " + row.burst.got + " of " + row.burst.sent + " in " + row.burst.ms + " ms");
  if (state !== "open" && row.note) parts.push(row.note);
  /** @type {HTMLElement} */ (element.children[2]).textContent = parts.join(" \u00b7 ");
}

/**
 * Connects a link to a row: shows its state, answers its pings and measures its ping time.
 * @param {Row} row
 * @param {Link} link
 */
function watchLink(row, link) {
  row.link = link;
  link.onState((state, detail) => {
    row.note = detail;
    row.waiting.clear();
    if (state === "open") notePath(row, link);
    showRow(row, state);
  });
  link.onMessage((message) => {
    if (typeof message !== "object" || message === null || typeof message.n !== "number") return;
    if (message.t === "ping") {
      // The answer carries the number of the burst test, if the ping has one.
      link.send(typeof message.b === "number" ? { t: "pong", n: message.n, b: message.b } : { t: "pong", n: message.n });
    } else if (message.t === "pong" && typeof message.b === "number") {
      const burst = row.burst;
      if (!burst || burst.id !== message.b) return;
      burst.got += 1;
      burst.ms = Math.round(performance.now() - burst.startedAt);
      if (burst.got === burst.sent) log(link.kind, "burst: all " + burst.sent + " answers in " + burst.ms + " ms");
      showRow(row, link.state);
    } else if (message.t === "pong") {
      const sentAt = row.waiting.get(message.n);
      if (sentAt === undefined) return;
      row.waiting.delete(message.n);
      row.rtt = Math.round(performance.now() - sentAt);
      row.pongs += 1;
      showRow(row, link.state);
    }
  });
  if (link.state === "open") notePath(row, link);
  showRow(row, link.state);
}

/**
 * Finds the path of a WebRTC link and shows it.
 * @param {Row} row
 * @param {Link} link
 */
function notePath(row, link) {
  const withPath = /** @type {Link & { path?: () => Promise<string> }} */ (link);
  if (!withPath.path) return;
  withPath.path().then((path) => {
    if (!path) return;
    row.path = "Path: " + path;
    log(link.kind, "path: " + path);
    showRow(row, link.state);
  });
}

/** Sends a ping on each open link, and counts the pings that got no answer. */
function pingAll() {
  const now = performance.now();
  for (const row of rows) {
    const link = row.link;
    if (!link) continue;
    for (const [number, sentAt] of row.waiting) {
      if (now - sentAt > PING_LOST_MS) {
        row.waiting.delete(number);
        row.lost += 1;
        log(link.kind, "a ping got no answer");
      }
    }
    if (link.state !== "open") continue;
    const number = row.nextPing++;
    if (link.send({ t: "ping", n: number })) row.waiting.set(number, now);
    showRow(row, link.state);
  }
}

let burstNumber = 0;

/** Starts a burst test: sends BURST_COUNT pings at the same moment on each open link. */
function sendBurst() {
  burstNumber += 1;
  for (const row of rows) {
    const link = row.link;
    if (!link || link.state !== "open") continue;
    const burst = { id: burstNumber, sent: 0, got: 0, startedAt: performance.now(), ms: 0 };
    row.burst = burst;
    for (let number = 1; number <= BURST_COUNT; number += 1) {
      if (link.send({ t: "ping", n: number, b: burst.id })) burst.sent += 1;
    }
    log(link.kind, "burst: sent " + burst.sent + " pings to " + link.peer.slice(0, 6));
    showRow(row, link.state);
  }
}

byId("burst").addEventListener("click", sendBurst);

// ---- Addresses and storage -----------------------------------------------------------------

/**
 * Makes the address of this page for a room.
 * @param {"host" | "join"} mode
 * @param {string} code
 * @param {boolean} rtc
 * @param {boolean} relay
 * @returns {string}
 */
function roomUrl(mode, code, rtc, relay) {
  const url = new URL(location.href);
  url.hash = "";
  url.search = "?" + mode + "=" + code + (rtc ? "" : "&rtc=0") + (relay ? "" : "&relay=0");
  return url.href;
}

/**
 * Reads a value from the storage of the browser.
 * @param {string} key
 * @returns {string | null} Null when the value or the storage is not there.
 */
function readStored(key) {
  try {
    return localStorage.getItem(key);
  } catch (error) {
    return null;
  }
}

/**
 * Writes a value to the storage of the browser.
 * @param {string} key
 * @param {string} value
 */
function writeStored(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch (error) {
    // The browser gives no storage. A reload then gets a new token.
  }
}

// ---- The three modes of the page -----------------------------------------------------------

/** Shows the start: host or join. */
function showStart() {
  document.documentElement.dataset.mode = "start";
  byId("start").hidden = false;
  const rtcBox = /** @type {HTMLInputElement} */ (byId("use-rtc"));
  const relayBox = /** @type {HTMLInputElement} */ (byId("use-relay"));
  const codeBox = /** @type {HTMLInputElement} */ (byId("code"));
  rtcBox.checked = useRtc;
  relayBox.checked = useRelay;

  /** @returns {boolean} True when the person selected one link or two. */
  const linksSelected = () => {
    if (rtcBox.checked || relayBox.checked) return true;
    showProblem("Select one link or two.");
    return false;
  };
  byId("host").addEventListener("click", () => {
    if (linksSelected()) location.assign(roomUrl("host", makeRoomCode(), rtcBox.checked, relayBox.checked));
  });
  codeBox.addEventListener("input", () => {
    codeBox.value = cleanRoomCode(codeBox.value);
  });
  byId("join").addEventListener("submit", (event) => {
    event.preventDefault();
    const code = cleanRoomCode(codeBox.value);
    if (!isRoomCode(code)) {
      showProblem("Enter the 4 letters of the room code. A room code has no vowels.");
      codeBox.focus();
    } else if (linksSelected()) {
      location.assign(roomUrl("join", code, rtcBox.checked, relayBox.checked));
    }
  });
}

/**
 * Shows the room part of the page.
 * @param {string} title
 * @param {string} code
 * @param {string} help
 */
function showRoom(title, code, help) {
  byId("room").hidden = false;
  byId("room-title").textContent = title;
  byId("room-code").textContent = code;
  byId("room-help").textContent = help;
}

/**
 * Hosts a test room.
 * @param {string} code
 */
async function startHost(code) {
  document.documentElement.dataset.mode = "host";
  showRoom("Host", code, "Open this page on a phone and join with this code, or open this link on the phone:");
  const link = /** @type {HTMLAnchorElement} */ (byId("join-link"));
  link.href = roomUrl("join", code, useRtc, useRelay);
  link.textContent = link.href;
  byId("join-link-line").hidden = false;

  // A saved token tells that this browser hosted the room before, for example before a reload.
  const savedToken = readStored(TOKEN_KEY + code);
  const token = savedToken || makePeerName();
  log("page", savedToken ? "continue the room " + code : "a new room " + code);

  // A confirmed room keeps its room code, because phones can know the code.
  let confirmed = Boolean(savedToken);
  const confirmRoom = () => {
    if (confirmed) return;
    confirmed = true;
    writeStored(TOKEN_KEY + code, token);
  };

  const startedAt = performance.now();
  const keys = await deriveRoomKeys(code);
  log("page", "room keys in " + Math.round(performance.now() - startedAt) + " ms");

  /**
   * Shows the host end of one kind of link, and a row for each phone.
   * @param {LinkHost} host
   */
  const watchHost = (host) => {
    const row = addRow("host", host.kind, "", KIND_NAMES[host.kind] + ": host end");
    host.onState((state, detail) => {
      row.note = detail;
      showRow(row, state);
    });
    host.onLink((phoneLink) => {
      const phoneRow = addRow("link", phoneLink.kind, phoneLink.peer, KIND_NAMES[phoneLink.kind] + ": phone " + phoneLink.peer.slice(0, 6));
      watchLink(phoneRow, phoneLink);
      phoneLink.onState((state) => {
        if (state !== "closed") return;
        phoneRow.element.remove();
        rows.delete(phoneRow);
      });
    });
    host.open();
  };

  let relayStarted = false;
  const startRelay = () => {
    confirmRoom();
    if (!useRelay || relayStarted) return;
    relayStarted = true;
    watchHost(createRelayHost({ keys, log: (text) => log("relay", text) }));
  };
  // A room that continues has its code already, so its relay starts immediately.
  if (!useRtc || confirmed) startRelay();

  if (useRtc) {
    const rtcHost = createRtcHost({
      peerId: keys.peerId,
      token,
      log: (text) => log("rtc", text),
      onIdTaken: () => {
        if (confirmed) {
          // The room code must stay. The host end tries again.
          showProblem("A different tab or browser has this room. This page tries again.");
          return;
        }
        // The room is new and nobody saw its code. A different room has the code: get a new one.
        location.replace(roomUrl("host", makeRoomCode(), useRtc, useRelay));
      },
    });
    rtcHost.onState((state) => {
      if (state !== "open") return;
      showProblem("");
      startRelay();
    });
    watchHost(rtcHost);
    setTimeout(startRelay, RELAY_WAIT_MS);
  }
}

/**
 * Joins a test room.
 * @param {string} code
 */
async function startJoin(code) {
  document.documentElement.dataset.mode = "join";
  showRoom("Phone", code, "This page is connected to the host when a link is open.");
  const name = makePeerName();
  log("page", "this page has the name " + name.slice(0, 6));

  const startedAt = performance.now();
  const keys = await deriveRoomKeys(code);
  log("page", "room keys in " + Math.round(performance.now() - startedAt) + " ms");

  const rtcRow = addRow("link", "rtc", "host", KIND_NAMES.rtc);
  const relayRow = addRow("link", "relay", "host", KIND_NAMES.relay);
  /** @type {[Row, Link | null][]} */
  const pairs = [
    [rtcRow, useRtc ? createRtcLink({ hostPeerId: keys.peerId, name, log: (text) => log("rtc", text) }) : null],
    [relayRow, useRelay ? createRelayLink({ keys, name, log: (text) => log("relay", text) }) : null],
  ];
  for (const [row, link] of pairs) {
    if (!link) {
      showRow(row, "off");
      continue;
    }
    watchLink(row, link);
    link.open();
  }
}

/** Starts the page in the mode that the address tells. */
async function start() {
  showBuild();
  log("page", "build " + BUILD_ID + ", " + navigator.userAgent);
  const hostCode = params.get("host");
  const joinCode = params.get("join");
  const code = cleanRoomCode(hostCode !== null ? hostCode : joinCode);
  if (hostCode === null && joinCode === null) {
    showStart();
    return;
  }
  if (!isRoomCode(code) || (!useRtc && !useRelay)) {
    showStart();
    showProblem(isRoomCode(code) ? "Select one link or two." : "The room code in the link is not correct.");
    return;
  }
  try {
    await (hostCode !== null ? startHost(code) : startJoin(code));
  } catch (error) {
    showProblem(error instanceof Error ? error.message : String(error));
    return;
  }
  setInterval(pingAll, PING_MS);
  document.documentElement.dataset.ready = "1";
}

start();
