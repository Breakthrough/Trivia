// The WebRTC link: a data channel between a phone and the host, through PeerJS.
//
// The public PeerJS broker carries only the messages that set up the data channel. The
// messages of the link go directly between the two browsers. This link does not use the
// relay link.
//
// Ids at the broker:
// - The host uses the peer id of the room (see crypto.js) and a token. The broker gives an id
//   that is in use to a new connection only when the token is the same (measured). Thus the
//   host page saves the token, and it gets the same id again after a reload.
// - A phone uses "slp" and the name of its page. The broker tells the host this id, so the
//   host knows the name of the phone.
//
// How the code loads PeerJS: the file in js/vendor/ is a script that sets the global
// "peerjs". It is not a module. This module loads the file with import() when the first link
// starts, and then reads the global. The file runs correctly as a module, because it is one
// function that uses no top-level "this". import() has these advantages:
// - No page needs a script tag, and the build adds its build id to the address.
// - A failure to load or to run the file stops only this link. The relay link continues.

import { Handlers, LINK_DROP_MS, MAX_LINKS, MAX_MESSAGE_BYTES, backoffMs, isPeerName, onWake, toWireText } from "./link.js";

/** @typedef {import("./link.js").Link} Link */
/** @typedef {import("./link.js").LinkHost} LinkHost */
/** @typedef {import("./link.js").LinkState} LinkState */
/** @typedef {import("./link.js").StateHandler} StateHandler */
/** @typedef {import("./link.js").MessageHandler} MessageHandler */
/** @typedef {import("./link.js").LogHandler} LogHandler */

/**
 * The public PeerJS broker. Each page that uses this link needs wss://0.peerjs.com in its
 * connect-src list.
 */
const BROKER = { host: "0.peerjs.com", port: 443, path: "/", secure: true, key: "peerjs" };

/**
 * The servers that help WebRTC to find a path: none.
 *
 * Without such servers, the data channel connects only when the phone and the host are on
 * the same local network. A phone on a different network uses the relay link. A STUN server
 * can connect some of those phones directly, but it is one more third party that sees the
 * addresses of the players. The TURN servers in the defaults of PeerJS 1.5.5 have no DNS
 * record (measured), so they are of no use.
 * @type {RTCIceServer[]}
 */
export const ICE_SERVERS = [];

/** The start of the id of a phone at the broker. */
const PHONE_PREFIX = "slp";

/** The time limit for the broker to accept an id. */
const REGISTER_TIMEOUT_MS = 8000;

/** The time limit for a data channel to open. */
const CONNECT_TIMEOUT_MS = 10000;

/** The time that a data channel gets to find its path again. */
const PATH_GRACE_MS = 5000;

/** The times before a new try: the first, and the longest. */
const RETRY_FIRST_MS = 400;
const RETRY_MAX_MS = 15000;

/** A registration that stays for this time counts as good. Then the failure count starts again. */
const STABLE_MS = 10000;

/** The link refuses new messages while the data channel holds more unsent bytes than this. */
const MAX_BUFFERED_BYTES = 1048576;

/**
 * @typedef {Object} RtcLinkOptions
 * @property {string} hostPeerId The peer id of the room: the "peerId" of the room keys.
 * @property {string} name The name of this phone page, from makePeerName.
 * @property {LogHandler} [log] Gets lines for a connection log.
 */

/**
 * @typedef {Object} RtcHostOptions
 * @property {string} peerId The peer id of the room: the "peerId" of the room keys.
 * @property {string} token The secret of this host for the broker. Make it with
 *   makePeerName when the room starts, save it, and give it again after a reload.
 * @property {() => void} [onIdTaken] The broker refused the id, because a different token
 *   holds it. For a new room, this tells that the room code is in use: select a new code.
 *   For a room that continues, wait: the host tries again by itself.
 * @property {LogHandler} [log] Gets lines for a connection log.
 */

/** @type {Promise<any> | null} */
let library = null;

/**
 * Loads PeerJS one time.
 * @returns {Promise<any>} The global of PeerJS, which has the properties "Peer" and "util".
 */
function loadPeerJs() {
  if (!library) {
    library = import("../vendor/peerjs.min.js").then(() => {
      const found = /** @type {any} */ (globalThis).peerjs;
      if (!found || typeof found.Peer !== "function") throw new Error("PeerJS did not set its global.");
      return found;
    });
  }
  return library;
}

/** @returns {string} A random text of 20 hex digits. */
function randomText() {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Parses the text of a data channel message.
 * @param {unknown} data
 * @returns {{ message: any } | null} Null when the data is not a JSON text of a permitted size.
 */
function parseWire(data) {
  if (typeof data !== "string" || data.length > MAX_MESSAGE_BYTES) return null;
  try {
    return { message: JSON.parse(data) };
  } catch (error) {
    return null;
  }
}

/**
 * Sends a message through a PeerJS data connection.
 * @param {any} conn The data connection, or null.
 * @param {unknown} message
 * @returns {boolean} False when the connection did not accept the message.
 */
function sendWire(conn, message) {
  const text = toWireText(message);
  if (!conn || !conn.open || text === null) return false;
  const channel = conn.dataChannel;
  if (channel && channel.bufferedAmount > MAX_BUFFERED_BYTES) return false;
  try {
    conn.send(text);
    return true;
  } catch (error) {
    return false;
  }
}

/**
 * Describes the path of a data connection, for a log.
 * @param {any} conn The data connection, or null.
 * @returns {Promise<string>} For example "host udp to host udp". Empty when unknown.
 */
async function describePath(conn) {
  const pc = conn && conn.peerConnection;
  if (!pc) return "";
  try {
    const stats = await pc.getStats();
    let pair = null;
    stats.forEach((/** @type {any} */ report) => {
      if (report.type === "transport" && report.selectedCandidatePairId) pair = stats.get(report.selectedCandidatePairId);
    });
    stats.forEach((/** @type {any} */ report) => {
      if (!pair && report.type === "candidate-pair" && report.nominated && report.state === "succeeded") pair = report;
    });
    if (!pair) return "";
    const local = stats.get(/** @type {any} */ (pair).localCandidateId);
    const remote = stats.get(/** @type {any} */ (pair).remoteCandidateId);
    if (!local || !remote) return "";
    return local.candidateType + " " + local.protocol + " to " + remote.candidateType + " " + remote.protocol;
  } catch (error) {
    return "";
  }
}

/**
 * Keeps one id at the PeerJS broker. It connects again by itself.
 */
class Registration {
  /**
   * @param {Object} options
   * @param {string} options.id The id to keep.
   * @param {string} options.token The token for the id.
   * @param {LogHandler} options.log
   * @param {(detail: string) => void} options.onUp The broker accepted the id.
   * @param {(detail: string) => void} options.onDown The connection to the broker is lost.
   *   Data channels that are open stay open.
   * @param {(conn: any) => void} options.onConnection A different peer started a data channel.
   * @param {() => void} options.onPeerMissing The broker does not know the peer that this
   *   page tried to connect to.
   * @param {() => void} options.onIdTaken The broker refused the id.
   * @param {(detail: string) => void} options.onFatal This browser cannot use the link.
   */
  constructor(options) {
    this._options = options;
    /** True while the broker has the id. */
    this.up = false;
    /** The PeerJS object, or null. @type {any} */
    this.peer = null;
    /** The class Peer of PeerJS. @type {any} */
    this._Peer = null;
    this._stopped = false;
    this._failures = 0;
    /** The time when the current try to get the id started. */
    this._tryAt = 0;
    /** The time when the broker accepted the id. */
    this._upAt = 0;
    /** @type {ReturnType<typeof setTimeout> | 0} */
    this._retryTimer = 0;
    /** @type {ReturnType<typeof setTimeout> | 0} */
    this._watchdog = 0;
  }

  start() {
    loadPeerJs().then(
      (found) => {
        if (this._stopped) return;
        if (!found.util.supports.data) {
          this._options.onFatal("this browser has no WebRTC data channel");
          return;
        }
        this._Peer = found.Peer;
        this._create();
      },
      () => {
        if (!this._stopped) this._options.onFatal("the WebRTC code did not load");
      },
    );
  }

  /** Tries again immediately, if a new try waits. */
  wake() {
    if (!this._retryTimer) return;
    clearTimeout(this._retryTimer);
    this._retryTimer = 0;
    this._failures = 0;
    this._again();
  }

  stop() {
    this._stopped = true;
    this.up = false;
    clearTimeout(this._retryTimer);
    clearTimeout(this._watchdog);
    const peer = this.peer;
    this.peer = null;
    if (peer && !peer.destroyed) peer.destroy();
  }

  /** Makes a new PeerJS object, which connects to the broker. */
  _create() {
    const options = this._options;
    this._tryAt = performance.now();
    let peer;
    try {
      peer = new this._Peer(options.id, { ...BROKER, token: options.token, debug: 0, config: { iceServers: ICE_SERVERS } });
    } catch (error) {
      this.stop();
      options.onFatal("PeerJS cannot start: " + String(error));
      return;
    }
    this.peer = peer;
    peer.on("open", () => {
      if (peer !== this.peer) return;
      clearTimeout(this._watchdog);
      this.up = true;
      this._upAt = performance.now();
      options.onUp("the broker accepted the id in " + Math.round(this._upAt - this._tryAt) + " ms");
    });
    peer.on("connection", (/** @type {any} */ conn) => {
      if (peer === this.peer) options.onConnection(conn);
      else conn.close();
    });
    peer.on("disconnected", () => this._lost(peer, "the connection to the broker is lost"));
    peer.on("close", () => this._lost(peer, "the connection to the broker is closed"));
    peer.on("error", (/** @type {any} */ error) => {
      if (peer !== this.peer) return;
      const type = error && error.type;
      if (type === "peer-unavailable") {
        options.onPeerMissing();
      } else if (type === "unavailable-id") {
        options.log("the broker refused the id, because a different token holds it");
        options.onIdTaken();
      } else if (type === "browser-incompatible" || type === "invalid-id" || type === "invalid-key" || type === "ssl-unavailable") {
        this.stop();
        options.onFatal(String(error.message || type));
      } else {
        // The events "disconnected" and "close" start the new try.
        options.log("broker error: " + type);
      }
    });
    this._watch(peer);
  }

  /**
   * Handles the loss of the connection to the broker.
   * @param {any} peer
   * @param {string} detail
   */
  _lost(peer, detail) {
    if (peer !== this.peer || this._stopped) return;
    clearTimeout(this._watchdog);
    if (this.up) {
      this.up = false;
      if (performance.now() - this._upAt >= STABLE_MS) this._failures = 0;
      this._options.onDown(detail);
    }
    if (this._retryTimer) return;
    const wait = backoffMs(this._failures, RETRY_FIRST_MS, RETRY_MAX_MS);
    this._failures += 1;
    this._options.log(detail + ", next try in " + (wait / 1000).toFixed(1) + " s");
    this._retryTimer = setTimeout(() => {
      this._retryTimer = 0;
      this._again();
    }, wait);
  }

  /** Connects to the broker again. Open data channels stay open when the PeerJS object stays. */
  _again() {
    if (this._stopped) return;
    const peer = this.peer;
    if (peer && !peer.destroyed && peer.disconnected) {
      try {
        this._tryAt = performance.now();
        peer.reconnect();
        this._watch(peer);
        return;
      } catch (error) {
        // Make a new PeerJS object below.
      }
    }
    this.peer = null;
    if (peer && !peer.destroyed) peer.destroy();
    this._create();
  }

  /**
   * Starts the time limit for the answer of the broker.
   * @param {any} peer
   */
  _watch(peer) {
    clearTimeout(this._watchdog);
    this._watchdog = setTimeout(() => {
      if (peer !== this.peer || this.up || this._stopped) return;
      this._options.log("the broker did not answer in time");
      // disconnect() makes the event "disconnected", which starts the new try.
      if (!peer.destroyed && !peer.disconnected) peer.disconnect();
      else this._lost(peer, "the connection to the broker is lost");
    }, REGISTER_TIMEOUT_MS);
  }
}

/**
 * The WebRTC link of a phone.
 * @implements {Link}
 */
class RtcLink {
  /** @param {RtcLinkOptions} options */
  constructor(options) {
    /** @type {"rtc"} */
    this.kind = "rtc";
    this.peer = "host";
    /** @type {LinkState} */
    this.state = "connecting";
    this._hostPeerId = options.hostPeerId;
    this._name = options.name;
    this._log = options.log || (() => {});
    /** @type {Registration | null} */
    this._registration = null;
    /** The PeerJS data connection of the current try, or null. @type {any} */
    this._conn = null;
    this._failures = 0;
    /** @type {ReturnType<typeof setTimeout> | 0} */
    this._retryTimer = 0;
    /** @type {ReturnType<typeof setTimeout> | 0} */
    this._connTimer = 0;
    /** @type {ReturnType<typeof setTimeout> | 0} */
    this._pathTimer = 0;
    this._stopWake = () => {};
    /** @type {Handlers<StateHandler>} */
    this._stateHandlers = new Handlers();
    /** @type {Handlers<MessageHandler>} */
    this._messageHandlers = new Handlers();
  }

  /** @param {MessageHandler} handler */
  onMessage(handler) {
    return this._messageHandlers.add(handler);
  }

  /** @param {StateHandler} handler */
  onState(handler) {
    return this._stateHandlers.add(handler);
  }

  open() {
    if (this._registration || this.state === "closed") return;
    const registration = new Registration({
      id: PHONE_PREFIX + this._name,
      token: randomText(),
      log: this._log,
      onUp: (detail) => {
        this._log(detail);
        this._connect();
      },
      // A data channel that is open does not need the broker.
      onDown: () => {},
      // A phone accepts no data channels.
      onConnection: (conn) => conn.close(),
      onPeerMissing: () => this._drop(this._conn, "the host is not at the broker"),
      onIdTaken: () => {},
      onFatal: (detail) => this._stop(detail),
    });
    this._registration = registration;
    registration.start();
    this._stopWake = onWake(() => {
      registration.wake();
      if (this._retryTimer) {
        clearTimeout(this._retryTimer);
        this._retryTimer = 0;
        this._failures = 0;
        this._connect();
      }
    });
  }

  /**
   * @param {unknown} message
   * @returns {boolean}
   */
  send(message) {
    return this.state === "open" && sendWire(this._conn, message);
  }

  close() {
    this._stop("stopped");
  }

  /**
   * Describes the path of the data channel, for a log. This is not a part of the Link interface.
   * @returns {Promise<string>}
   */
  path() {
    return describePath(this._conn);
  }

  /** Starts one try to open a data channel to the host. */
  _connect() {
    const registration = this._registration;
    if (this._conn || this.state === "closed" || !registration || !registration.up) return;
    clearTimeout(this._retryTimer);
    this._retryTimer = 0;
    const startedAt = performance.now();
    let conn = null;
    try {
      // "raw" sends each text as it is. "reliable" keeps the sequence of the messages.
      conn = registration.peer.connect(this._hostPeerId, { reliable: true, serialization: "raw" });
    } catch (error) {
      this._log("cannot start a data channel: " + String(error));
    }
    if (!conn) {
      this._retry();
      return;
    }
    this._conn = conn;
    this._connTimer = setTimeout(() => this._drop(conn, "the data channel did not open in time"), CONNECT_TIMEOUT_MS);
    conn.on("open", () => {
      if (conn !== this._conn) return;
      clearTimeout(this._connTimer);
      this._failures = 0;
      this._setState("open", "the data channel opened in " + Math.round(performance.now() - startedAt) + " ms");
    });
    conn.on("data", (/** @type {unknown} */ data) => {
      const parsed = conn === this._conn ? parseWire(data) : null;
      if (parsed) this._messageHandlers.emit(parsed.message);
    });
    conn.on("close", () => this._drop(conn, "the data channel closed"));
    conn.on("error", (/** @type {any} */ error) => this._drop(conn, "data channel error: " + (error && error.type)));
    conn.on("iceStateChanged", (/** @type {string} */ ice) => {
      if (conn !== this._conn) return;
      if (ice === "disconnected" && this.state === "open") {
        this._setState("connecting", "the path to the host is lost");
        this._pathTimer = setTimeout(() => this._drop(conn, "the path did not come back"), PATH_GRACE_MS);
      } else if ((ice === "connected" || ice === "completed") && conn.open && this.state === "connecting") {
        clearTimeout(this._pathTimer);
        this._setState("open", "the path to the host is back");
      }
    });
  }

  /**
   * Ends a try or a data channel, and plans the next try.
   * @param {any} conn The data connection to end. The call does nothing when it is not the current one.
   * @param {string} detail
   */
  _drop(conn, detail) {
    if (!conn || conn !== this._conn) return;
    this._conn = null;
    clearTimeout(this._connTimer);
    clearTimeout(this._pathTimer);
    try {
      conn.close();
    } catch (error) {
      // The connection is closed already.
    }
    if (this.state === "closed") return;
    if (this.state === "open") this._setState("connecting", detail);
    else this._log(detail);
    this._retry();
  }

  /** Plans the next try. */
  _retry() {
    if (this._retryTimer || this.state === "closed") return;
    const wait = backoffMs(this._failures, RETRY_FIRST_MS, RETRY_MAX_MS);
    this._failures += 1;
    this._retryTimer = setTimeout(() => {
      this._retryTimer = 0;
      this._connect();
    }, wait);
  }

  /**
   * Stops the link.
   * @param {string} detail
   */
  _stop(detail) {
    if (this.state === "closed") return;
    this._setState("closed", detail);
    clearTimeout(this._retryTimer);
    clearTimeout(this._connTimer);
    clearTimeout(this._pathTimer);
    this._stopWake();
    this._conn = null;
    if (this._registration) this._registration.stop();
  }

  /**
   * @param {LinkState} state
   * @param {string} detail
   */
  _setState(state, detail) {
    if (state === this.state) return;
    this.state = state;
    this._log("link " + state + ": " + detail);
    this._stateHandlers.emit(state, detail);
  }
}

/**
 * The host end of the WebRTC link of one phone.
 * @implements {Link}
 */
class RtcHostLink {
  /**
   * @param {RtcHost} host
   * @param {string} name The name of the phone page.
   */
  constructor(host, name) {
    /** @type {"rtc"} */
    this.kind = "rtc";
    this.peer = name;
    /** @type {LinkState} */
    this.state = "connecting";
    this._host = host;
    /** The PeerJS data connection, or null. @type {any} */
    this._conn = null;
    /** True after the handlers of the host got this link. */
    this._announced = false;
    this._awaySince = performance.now();
    /** @type {ReturnType<typeof setTimeout> | 0} */
    this._connTimer = 0;
    /** @type {Handlers<StateHandler>} */
    this._stateHandlers = new Handlers();
    /** @type {Handlers<MessageHandler>} */
    this._messageHandlers = new Handlers();
  }

  /** @param {MessageHandler} handler */
  onMessage(handler) {
    return this._messageHandlers.add(handler);
  }

  /** @param {StateHandler} handler */
  onState(handler) {
    return this._stateHandlers.add(handler);
  }

  /** The host started the link already. */
  open() {}

  /**
   * @param {unknown} message
   * @returns {boolean}
   */
  send(message) {
    return this.state === "open" && sendWire(this._conn, message);
  }

  close() {
    this._host._forget(this, "stopped");
  }

  /**
   * Describes the path of the data channel, for a log. This is not a part of the Link interface.
   * @returns {Promise<string>}
   */
  path() {
    return describePath(this._conn);
  }

  /**
   * Uses a new data connection from the phone. It replaces the old one.
   * @param {any} conn
   */
  _attach(conn) {
    const old = this._conn;
    this._conn = conn;
    if (old) {
      // The phone connects again while the host has the old data channel.
      this._setState("connecting", "the phone connects again");
      try {
        old.close();
      } catch (error) {
        // The connection is closed already.
      }
    }
    clearTimeout(this._connTimer);
    this._connTimer = setTimeout(() => this._detach(conn, "the data channel did not open in time"), CONNECT_TIMEOUT_MS);
    conn.on("open", () => {
      if (conn !== this._conn) return;
      clearTimeout(this._connTimer);
      if (this._announced) {
        this._setState("open", "the phone is back");
        return;
      }
      // The link is open before the handlers get it, so they see no change of state.
      this._announced = true;
      this.state = "open";
      this._host._log("phone " + this.peer.slice(0, 6) + " open: a new phone");
      this._host._linkHandlers.emit(this);
    });
    conn.on("data", (/** @type {unknown} */ data) => {
      const parsed = conn === this._conn ? parseWire(data) : null;
      if (parsed) this._messageHandlers.emit(parsed.message);
    });
    conn.on("close", () => this._detach(conn, "the data channel closed"));
    conn.on("error", (/** @type {any} */ error) => this._detach(conn, "data channel error: " + (error && error.type)));
    conn.on("iceStateChanged", (/** @type {string} */ ice) => {
      if (conn !== this._conn) return;
      if (ice === "disconnected") this._setState("connecting", "the path to the phone is lost");
      else if ((ice === "connected" || ice === "completed") && conn.open && this._announced) {
        this._setState("open", "the path to the phone is back");
      }
    });
  }

  /**
   * Lets go of a data connection that ended. The link waits for the phone to connect again.
   * @param {any} conn
   * @param {string} detail
   */
  _detach(conn, detail) {
    if (conn !== this._conn) return;
    this._conn = null;
    clearTimeout(this._connTimer);
    this._awaySince = performance.now();
    try {
      conn.close();
    } catch (error) {
      // The connection is closed already.
    }
    if (!this._announced) this._host._forget(this, detail);
    else this._setState("connecting", detail);
  }

  /**
   * @param {LinkState} state
   * @param {string} detail
   */
  _setState(state, detail) {
    if (state === this.state) return;
    this.state = state;
    this._host._log("phone " + this.peer.slice(0, 6) + " " + state + ": " + detail);
    if (this._announced) this._stateHandlers.emit(state, detail);
  }
}

/**
 * The host end of the WebRTC links.
 * @implements {LinkHost}
 */
class RtcHost {
  /** @param {RtcHostOptions} options */
  constructor(options) {
    /** @type {"rtc"} */
    this.kind = "rtc";
    /** @type {LinkState} */
    this.state = "connecting";
    this._options = options;
    this._log = options.log || (() => {});
    /** @type {Registration | null} */
    this._registration = null;
    /** @type {Map<string, RtcHostLink>} */
    this._links = new Map();
    /** @type {ReturnType<typeof setInterval> | 0} */
    this._tick = 0;
    this._stopWake = () => {};
    /** @type {Handlers<StateHandler>} */
    this._stateHandlers = new Handlers();
    /** @type {Handlers<(link: Link) => void>} */
    this._linkHandlers = new Handlers();
  }

  /** @param {(link: Link) => void} handler */
  onLink(handler) {
    return this._linkHandlers.add(handler);
  }

  /** @param {StateHandler} handler */
  onState(handler) {
    return this._stateHandlers.add(handler);
  }

  open() {
    if (this._registration || this.state === "closed") return;
    const options = this._options;
    const registration = new Registration({
      id: options.peerId,
      token: options.token,
      log: this._log,
      onUp: (detail) => this._setState("open", detail),
      onDown: (detail) => this._setState("connecting", detail),
      onConnection: (conn) => this._accept(conn),
      onPeerMissing: () => {},
      onIdTaken: () => {
        if (options.onIdTaken) options.onIdTaken();
      },
      onFatal: (detail) => this._stop(detail),
    });
    this._registration = registration;
    registration.start();
    this._tick = setInterval(() => this._examine(), 5000);
    this._stopWake = onWake(() => registration.wake());
  }

  close() {
    this._stop("stopped");
  }

  /**
   * Accepts or refuses a data connection that a phone started.
   * @param {any} conn
   */
  _accept(conn) {
    const id = String(conn.peer);
    const name = id.startsWith(PHONE_PREFIX) ? id.slice(PHONE_PREFIX.length) : "";
    let link = this._links.get(name);
    if (!isPeerName(name) || conn.serialization !== "raw" || (!link && this._links.size >= MAX_LINKS)) {
      conn.close();
      return;
    }
    if (!link) {
      link = new RtcHostLink(this, name);
      this._links.set(name, link);
    }
    link._attach(conn);
  }

  /** Closes the links of the phones that stayed away. */
  _examine() {
    const now = performance.now();
    for (const link of Array.from(this._links.values())) {
      if (link.state !== "open" && !link._conn && now - link._awaySince > LINK_DROP_MS) {
        this._forget(link, "the phone stayed away");
      }
    }
  }

  /**
   * Closes a link and removes it from the list.
   * @param {RtcHostLink} link
   * @param {string} detail
   */
  _forget(link, detail) {
    if (this._links.get(link.peer) === link) this._links.delete(link.peer);
    const conn = link._conn;
    link._conn = null;
    clearTimeout(link._connTimer);
    link._setState("closed", detail);
    if (conn) {
      try {
        conn.close();
      } catch (error) {
        // The connection is closed already.
      }
    }
  }

  /**
   * Stops the host end and all its links.
   * @param {string} detail
   */
  _stop(detail) {
    if (this.state === "closed") return;
    clearInterval(this._tick);
    this._stopWake();
    for (const link of Array.from(this._links.values())) this._forget(link, "the host stopped");
    this._setState("closed", detail);
    if (this._registration) this._registration.stop();
  }

  /**
   * @param {LinkState} state
   * @param {string} detail
   */
  _setState(state, detail) {
    if (state === this.state) return;
    this.state = state;
    this._log("WebRTC " + state + ": " + detail);
    this._stateHandlers.emit(state, detail);
  }
}

/**
 * Makes the WebRTC link of a phone. Call open() after the handlers are in place.
 * @param {RtcLinkOptions} options
 * @returns {Link & { path: () => Promise<string> }}
 */
export function createRtcLink(options) {
  if (!isPeerName(options.name)) throw new Error("The name of the page is not correct.");
  return new RtcLink(options);
}

/**
 * Makes the host end of the WebRTC links. Call open() after the handlers are in place.
 * @param {RtcHostOptions} options
 * @returns {LinkHost}
 */
export function createRtcHost(options) {
  return new RtcHost(options);
}
