// The phone end of the session layer. It connects the links of one phone page to the host.
//
// This file does not use the timers, the storage or the network of the browser directly. The
// caller gives the clock, the storage and the function that makes the links. player-room.js
// gives the real parts, and the unit tests give parts that they control.
//
// What the session does:
// - It says "hello" on each link that opens, with the saved seat of this room if there is one.
// - It keeps the seat id and the token in the storage, so a reload gets the seat again.
// - It keeps the newest view of the host.
// - It numbers the messages of the seat, and it sends an intent again until the host confirms it.
// - It sends pings, so the host knows that the phone is there.
// protocol.js has the messages.

import { PROTOCOL_VERSION, checkHostMessage, checkPhoneMessage } from "../shared/protocol.js";
import { Handlers } from "./link.js";

/** @typedef {import("../game/types.js").SeatView} SeatView */
/** @typedef {import("./clock.js").Clock} Clock */
/** @typedef {import("./link.js").Link} Link */
/** @typedef {import("./link.js").LinkState} LinkState */
/** @typedef {import("./session-types.js").PlayerSession} PlayerSession */
/** @typedef {import("./session-types.js").PlayerStatus} PlayerStatus */

/** The key of the saved seats in the storage. The value holds one seat for each room code. */
export const SEATS_STORAGE_KEY = "studio-live:seats:v1";

/** The session forgets the seat of a room after this time. */
const MAX_SEAT_AGE_MS = 24 * 60 * 60 * 1000;

/** The interval of the timer of the session. */
export const BEAT_MS = 500;

/** The time between two pings. */
export const PING_MS = 3000;

/** The session sends "hello" or "join" again after this time without an answer. */
export const RETRY_MS = 2000;

/** The session sends an intent again after this time without a confirmation. */
export const RESEND_MS = 1200;

// A pick or draft can be lost just before zero. With a 500 ms beat the next
// attempt falls within 250-750 ms, inside the host's one-second grace.
const PICK_RETRY_MS = 250;
const PICKS = new Set(["answer", "pick", "guess", "hold"]);
const RECEIPTS = new Set([...PICKS, "draft", "consent"]);
const SUBMISSIONS = new Set(["write", "submit", "forge", "withdraw", "hold"]);

/** Only a withdrawal can cross a phase boundary, and only within the same spotlight.
 * @param {SeatView | null} before
 * @param {SeatView} next
 */
function sameSpotlight(before, next) {
  if (before?.mode?.id !== "open-book" || next.mode?.id !== "open-book") return false;
  const a = before.mode.view;
  const b = next.mode.view;
  if (!a.canWithdraw || !b.canWithdraw || !a.subjectId || a.subjectId !== b.subjectId
    || before.seat?.id !== a.subjectId || next.seat?.id !== a.subjectId
    || !Number.isInteger(a.number) || a.number !== b.number || a.prompt !== b.prompt) return false;
  const from = before.phase?.name;
  const to = next.phase?.name;
  const jump = next.phaseId - before.phaseId;
  if (jump === 0) return from === to;
  // A lost Forge view can make the phone jump directly from reading to guessing.
  if (from === "reading" && to === "guess") return jump === 1 || (jump === 2 && a.decoyMode === "forge");
  return jump === 1 && ((from === "reading" && to === "forge") || (from === "forge" && to === "guess"));
}

/** The host is away when the phone hears nothing from it for this time. */
export const HOST_AWAY_MS = 10000;

/** After leave(), the links stay open for this time, so the last message can leave. */
export const LEAVE_DELAY_MS = 300;

/** The most intents that wait for a confirmation. */
const MAX_PENDING = 8;

/**
 * @typedef {Object} PlayerDeps
 * The parts that the session needs.
 * @property {string} room The room code.
 * @property {Storage} storage Where the session keeps the seat.
 * @property {Clock} clock
 * @property {string} build The build id of the phone page.
 * @property {() => Promise<Link[]>} makeLinks Makes the links to the host. The function does
 *   not call open().
 * @property {(wake: () => void) => (() => void)} [onWake] Calls the function when the page
 *   becomes visible again or the network comes back. Returns a function that stops the calls.
 */

/**
 * Reads the saved seats of all rooms.
 * @param {Storage} storage
 * @returns {Object<string, { seatId: string, token: string, at: number }>}
 */
function readSeats(storage) {
  try {
    const data = JSON.parse(storage.getItem(SEATS_STORAGE_KEY) || "{}");
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch (error) {
    return {};
  }
}

/**
 * Reads the saved seat of a room.
 * @param {Storage} storage
 * @param {string} room
 * @param {number} wallNow
 * @returns {{ seatId: string, token: string } | null}
 */
function readSeat(storage, room, wallNow) {
  const seats = readSeats(storage);
  const seat = Object.prototype.hasOwnProperty.call(seats, room) ? seats[room] : null;
  if (!seat || !Number.isFinite(seat.at) || wallNow - seat.at >= MAX_SEAT_AGE_MS) return null;
  const valid = (value) => typeof value === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(value);
  if (!valid(seat.seatId) || !valid(seat.token)) return null;
  return { seatId: seat.seatId, token: seat.token };
}

/**
 * Saves or removes the seat of a room. It also removes the seats of old rooms.
 * @param {Storage} storage
 * @param {string} room
 * @param {{ seatId: string, token: string } | null} seat Null removes the seat.
 * @param {number} wallNow The time of day now.
 */
function writeSeat(storage, room, seat, wallNow) {
  /** @type {Object<string, { seatId: string, token: string, at: number }>} */
  const kept = {};
  for (const [code, entry] of Object.entries(readSeats(storage))) {
    if (code !== room && entry && Number.isFinite(entry.at) && wallNow - entry.at < MAX_SEAT_AGE_MS) kept[code] = entry;
  }
  if (seat) kept[room] = { seatId: seat.seatId, token: seat.token, at: wallNow };
  try {
    storage.setItem(SEATS_STORAGE_KEY, JSON.stringify(kept));
  } catch (error) {
    // The storage is full or not permitted. The phone then loses its seat with a reload.
  }
}

/**
 * Starts to connect to a room.
 * @param {PlayerDeps} deps
 * @returns {PlayerSession}
 */
export function createPlayerSession(deps) {
  const core = new PlayerCore(deps);
  return {
    room: deps.room,
    status: () => core.status,
    onStatus: (handler) => core.statusHandlers.add(handler),
    view: () => core.view,
    onView: (handler) => core.viewHandlers.add(handler),
    join: (player) => core.join(player),
    intent: (kind, value) => core.intent(kind, value),
    pending: (phaseId, kind) => RECEIPTS.has(kind) && core._pending.some(item => item.phaseId === phaseId && item.kind === kind),
    leave: () => core.leave(),
  };
}

/** The session of one phone page. createPlayerSession makes the object that the page gets. */
class PlayerCore {
  /** @param {PlayerDeps} deps */
  constructor(deps) {
    this._deps = deps;
    this._room = deps.room;
    this._clock = deps.clock;
    this._storage = deps.storage;
    /** @type {Handlers<(status: PlayerStatus) => void>} */
    this.statusHandlers = new Handlers();
    /** @type {Handlers<(view: SeatView) => void>} */
    this.viewHandlers = new Handlers();
    /** @type {Link[]} */
    this._links = [];

    /** The seat of this phone in the room, from the storage or from the host. */
    this._seat = readSeat(this._storage, this._room, this._clock.wall());
    /** True when the host answered the "hello" of the current connection. */
    this._greeted = false;
    /** True when the host confirmed the seat in the current connection. */
    this._confirmed = false;
    /** True after the first time that the host answered. */
    this._everAlive = false;
    this._heardAt = -Infinity;
    this._helloAt = -Infinity;
    this._pingAt = -Infinity;
    /** The number of the last message of the seat. */
    this._lastN = 0;

    /** The newest view, and its numbers. @type {SeatView | null} */
    this.view = null;
    this._viewRun = 0;
    this._viewNumber = 0;

    /** The seat that the player asked for. @type {{ name: string, avatar: string, sentAt: number } | null} */
    this._wish = null;
    /** The reason why the host refused. @type {string | null} */
    this._refusal = null;
    /** The reason why the session stopped. @type {string | null} */
    this._closedReason = null;
    /** The intents that the host did not confirm.
     * @type {{ i: number, phaseId: number, kind: string, value: any, sentAt: number, renumber?: boolean }[]} */
    this._pending = [];

    /** @type {PlayerStatus} */
    this.status = this._makeStatus();
    this._stopBeat = this._clock.every(BEAT_MS, () => this._beat());
    this._stopWake = deps.onWake ? deps.onWake(() => this._wake()) : () => {};
    Promise.resolve()
      .then(() => deps.makeLinks())
      .then(
        (links) => this._addLinks(links),
        () => this._stop("failed", false),
      );
  }

  // ---------------------------------------------------------------------------------------------
  // What the page calls
  // ---------------------------------------------------------------------------------------------

  /**
   * Asks the host for a seat. The session sends the wish when the host is there, and again
   * until the host answers.
   * @param {{ name: string, avatar: string }} player
   */
  join(player) {
    if (this._stopped() || (this._seat && this._confirmed)) return;
    this._wish = { name: String(player && player.name), avatar: String(player && player.avatar), sentAt: -Infinity };
    this._refusal = null;
    this._sendWish();
    this._update();
  }

  /**
   * Sends an input of the player for the phase of the current view.
   * @param {string} kind
   * @param {unknown} value
   * @returns {boolean} False when the session could not send it.
   */
  intent(kind, value) {
    const view = this.view;
    if (this._stopped() || !this._seat || !this._confirmed || !view || !Number.isInteger(view.phaseId)) return false;
    if (kind === "withdraw" && !view.mode?.view?.canWithdraw) return false;
    const i = this._nextN();
    const item = { i, phaseId: view.phaseId, kind, value: value === undefined ? null : value, sentAt: this._clock.now() };
    const message = { type: "intent", k: this._seat.token, n: i, i, phaseId: item.phaseId, kind: item.kind, value: item.value };
    if (!checkPhoneMessage(message) || !this._sendAll(message)) return false;
    if (view.mode?.view?.canChange && PICKS.has(kind)) {
      // Only confirm the latest choice. Replaying an older lost choice first
      // would waste the last retry and could cause a stale vote at the buzzer.
      this._pending = this._pending.filter(old => old.kind !== kind && old.kind !== "hold");
    } else if (kind === "draft") {
      // Retain only the latest edit to each field. An Open Book sheet can
      // have multiple drafts, whereas Hogwash has just one text field.
      this._pending = this._pending.filter(old => old.kind !== "draft" || old.value?.index !== item.value?.index);
    } else if (kind === "lead:settings") {
      this._pending = this._pending.filter(old => old.kind !== kind || old.value?.key !== item.value?.key);
    } else if (kind === "hold" || kind === "withdraw" || kind === "consent") {
      this._pending = this._pending.filter(old => old.kind !== kind);
    } else if (kind === "write" || kind === "forge" || kind === "submit") {
      this._pending = this._pending.filter(old => old.kind !== "draft");
    }
    this._pending.push(item);
    if (this._pending.length > MAX_PENDING) this._pending.shift();
    if (kind.startsWith("lead:")) {
      // Acks cover every lower intent id. Preserve unconfirmed gameplay
      // across a lead control, especially Continue after a tap hit a pause.
      const ordered = this._pending.filter(input => input.kind.startsWith("lead:"));
      for (const input of this._pending) {
        if (input.kind.startsWith("lead:")) continue;
        input.i = this._nextN();
        ordered.push(input);
      }
      this._pending = ordered;
    }
    return true;
  }

  /** Give up the seat immediately, then let the page navigate once the links close. */
  leave() {
    if (this._stopped()) return Promise.resolve();
    const departing = this._confirmed && this._seat;
    if (departing) this._sendAll({ type: "bye", k: departing.token, n: this._nextN() });
    this._forgetSeat();
    return this._stop("left", Boolean(departing));
  }

  // ---------------------------------------------------------------------------------------------
  // Links
  // ---------------------------------------------------------------------------------------------

  /** @param {Link[]} links */
  _addLinks(links) {
    if (this._stopped() || links.length === 0) {
      for (const link of links) link.close();
      if (!this._stopped()) this._stop("failed", false);
      return;
    }
    this._links = links;
    for (const link of links) {
      link.onState(() => this._linkChanged(link));
      link.onMessage((message) => this._receive(link, message));
      link.open();
    }
    this._update();
  }

  /** @param {Link} link */
  _linkChanged(link) {
    if (this._stopped()) return;
    if (link.state === "open") this._hello(link);
    if (!this._links.some((other) => other.state === "open")) {
      // The host can load its page again while the phone has no link. The next "hello" tells.
      this._greeted = false;
      this._confirmed = false;
    }
    this._update();
  }

  /**
   * Sends "hello" through one link.
   * @param {Link} link
   */
  _hello(link) {
    /** @type {any} */
    const hello = { type: "hello", v: PROTOCOL_VERSION, build: this._deps.build };
    if (this._seat) {
      hello.seatId = this._seat.seatId;
      hello.k = this._seat.token;
      hello.n = this._nextN();
    }
    this._helloAt = this._clock.now();
    link.send(hello);
  }

  /**
   * Sends a message through all links that are open. The host drops the second copy.
   * @param {unknown} message
   * @returns {boolean} True when one link or more accepted the message.
   */
  _sendAll(message) {
    let sent = false;
    for (const link of this._links) {
      if (link.state === "open" && link.send(message)) sent = true;
    }
    return sent;
  }

  /**
   * @returns {number} The number for the next message of the seat. It is above all earlier
   *   numbers, also after a reload of the page, because it follows the time of day.
   */
  _nextN() {
    this._lastN = Math.max(this._lastN + 1, Math.floor(this._clock.wall()));
    return this._lastN;
  }

  // ---------------------------------------------------------------------------------------------
  // Messages of the host
  // ---------------------------------------------------------------------------------------------

  /**
   * @param {Link} link
   * @param {unknown} raw
   */
  _receive(link, raw) {
    const message = this._stopped() ? null : checkHostMessage(raw);
    if (!message) return;
    this._heardAt = this._clock.now();
    /** The new view of this message, if it has one. @type {SeatView | null} */
    let fresh = null;
    switch (message.type) {
      case "welcome":
        if (message.room !== this._room) return;
        this._seat = { seatId: message.seatId, token: message.token };
        writeSeat(this._storage, this._room, this._seat, this._clock.wall());
        this._lastN = Math.max(this._lastN, message.n);
        this._confirmed = true;
        this._wish = null;
        this._refusal = null;
        fresh = this._takeView(message.e, message.vn, message.view);
        break;
      case "refused":
        this._refused(message.reason);
        break;
      case "who":
        // The host does not know this page, or the number of the "hello" was too low.
        this._lastN = Math.max(this._lastN, message.n);
        if (message.n === 0) {
          this._greeted = false;
          this._confirmed = false;
        }
        this._hello(link);
        break;
      case "view":
        fresh = this._takeView(message.e, message.n, message.view);
        break;
      case "ack":
        this._pending = this._pending.filter((item) => {
          if (item.i > message.i) return true;
          // A later field can arrive first. Keep the earlier edit's number
          // until its retry so a delayed receipt can still confirm it.
          const field = item.kind === "lead:settings" || (item.kind === "draft" && Number.isInteger(item.value?.index));
          if (field && item.i < message.i) {
            item.renumber = true;
            return true;
          }
          // A -> B -> A can leave the host view unchanged. Refresh the phone
          // when the latest input is acknowledged, even without a new view.
          if (RECEIPTS.has(item.kind)) fresh = this.view;
          // An ack confirms delivery even if the host already left reading.
          // Wait for the new view before deciding that a withdrawal is done.
          if (item.kind !== "withdraw") return false;
          item.sentAt = Infinity;
          return true;
        });
        break;
      case "bye":
        if (message.reason !== "moved") this._forgetSeat();
        this._stop(["kicked", "moved"].includes(message.reason) ? message.reason : "closed", false);
        return;
      default:
        // A "pong" only shows that the host is there.
        break;
    }
    this._sendWish();
    // The status changes first, so a handler of the view finds the status of that view.
    this._update();
    if (fresh) this.viewHandlers.emit(fresh);
  }

  /** @param {string} reason */
  _refused(reason) {
    if (reason === "version") {
      this._refusal = "version";
      this._halt(false);
    } else if (reason === "seat") {
      // The host does not have the saved seat. The view for a phone without a seat follows,
      // and then the player can ask for a new seat.
      this._forgetSeat();
    } else if (this._wish) {
      this._refusal = reason;
      this._wish = null;
    }
  }

  /**
   * Keeps a view of the host, if it is newer than the view that the session has. Two links
   * can deliver the views in a different sequence.
   * @param {number} run The number of the run of the host page.
   * @param {number} number The number of the view in that run.
   * @param {SeatView} view
   * @returns {SeatView | null} The view when it is the newest, and null when it is old.
   */
  _takeView(run, number, view) {
    // Each view shows that the host knows this page: it is the answer to "hello".
    this._greeted = true;
    if (run < this._viewRun || (run === this._viewRun && number <= this._viewNumber)) return null;
    this._viewRun = run;
    this._viewNumber = number;
    const previous = this.view;
    const resumed = previous?.paused && !view.paused;
    let retargeted = false;
    this._pending = this._pending.filter((item) => {
      if (item.kind !== "withdraw") return item.phaseId === view.phaseId;
      if (!sameSpotlight(previous, view)) return false;
      if (item.phaseId === view.phaseId) return true;
      item.i = this._nextN();
      item.phaseId = view.phaseId;
      item.sentAt = -Infinity;
      retargeted = true;
      return true;
    });
    if (view.mode && this._pending.some(item => item.kind === "withdraw")) {
      view = { ...view, mode: { ...view.mode, view: { ...view.mode.view, withdrawing: true } } };
    }
    this.view = view;
    if (resumed) {
      for (const item of this._pending) {
        if (!item.kind.startsWith("lead:")) item.sentAt = -Infinity;
      }
    }
    if (resumed || retargeted) this._resend(this._clock.now());
    return view;
  }

  /** Removes the seat from the session and from the storage. */
  _forgetSeat() {
    this._seat = null;
    this._confirmed = false;
    this._pending = [];
    writeSeat(this._storage, this._room, null, this._clock.wall());
  }

  // ---------------------------------------------------------------------------------------------
  // The timer
  // ---------------------------------------------------------------------------------------------

  /** Sends what is due: "hello" without an answer, a ping, intents without a confirmation. */
  _beat() {
    if (this._stopped()) return;
    const now = this._clock.now();
    const open = this._links.filter((link) => link.state === "open");
    if (open.length > 0) {
      if (!this._greeted || (this._seat && !this._confirmed)) {
        if (now - this._helloAt >= RETRY_MS) open.forEach((link) => this._hello(link));
      } else {
        if (now - this._pingAt >= PING_MS) this._ping();
        this._resend(now);
        this._sendWish();
      }
    }
    this._update();
  }

  /** The page is visible again, or the network is back. The host must hear from the phone now. */
  _wake() {
    this._helloAt = -Infinity;
    this._pingAt = -Infinity;
    this._beat();
  }

  /** Sends a ping. It tells the host which view the phone has. */
  _ping() {
    /** @type {any} */
    const ping = { type: "ping", t: Math.round(this._clock.now()), ve: this._viewRun, vn: this._viewNumber };
    if (this._seat && this._confirmed) {
      ping.k = this._seat.token;
      ping.n = this._nextN();
    }
    this._pingAt = this._clock.now();
    this._sendAll(ping);
  }

  /**
   * Sends the intents again that the host did not confirm.
   * @param {number} now
   */
  _resend(now) {
    if (!this._seat || !this._confirmed) return;
    for (const item of this._pending) {
      if (this.view?.paused && !item.kind.startsWith("lead:")) continue;
      const urgent = SUBMISSIONS.has(item.kind) || (item.kind === "draft" && this.view?.mode?.id === "bluff")
        || (PICKS.has(item.kind) && this.view?.mode?.view?.canChange);
      if (now - item.sentAt < (urgent ? PICK_RETRY_MS : RESEND_MS)) continue;
      // The host ignores numbers below its latest one. Only independent
      // field assignments may retry as new edits, never one-shot actions.
      if (item.renumber) {
        item.i = this._nextN();
        item.renumber = false;
      }
      item.sentAt = now;
      this._sendAll({
        type: "intent", k: this._seat.token, n: this._nextN(), i: item.i,
        phaseId: item.phaseId, kind: item.kind, value: item.value,
      });
    }
  }

  /** Sends the wish for a seat, when the host is there and the last copy is old enough. */
  _sendWish() {
    const wish = this._wish;
    if (!wish || !this._greeted || this._seat || this._stopped()) return;
    const now = this._clock.now();
    if (now - wish.sentAt < RETRY_MS) return;
    wish.sentAt = now;
    this._sendAll({ type: "join", name: wish.name, avatar: wish.avatar });
  }

  // ---------------------------------------------------------------------------------------------
  // The status and the end
  // ---------------------------------------------------------------------------------------------

  /** @returns {boolean} True when the session has ended. */
  _stopped() {
    return this._closedReason !== null || this._refusal === "version";
  }

  /** @returns {PlayerStatus} */
  _makeStatus() {
    /**
     * @param {string} kind
     * @returns {LinkState | null}
     */
    const stateOf = (kind) => {
      const link = this._links.find((other) => other.kind === kind);
      return link ? link.state : null;
    };
    const links = { rtc: stateOf("rtc"), relay: stateOf("relay") };
    if (this._closedReason) return { state: "closed", reason: this._closedReason, links };
    if (this._refusal === "version") return { state: "refused", reason: "version", links };
    const heard = this._clock.now() - this._heardAt <= HOST_AWAY_MS;
    const alive = this._greeted && heard && this.view !== null && this._links.some((link) => link.state === "open");
    if (!alive || (this._seat && !this._confirmed)) return { state: this._everAlive ? "away" : "connecting", links };
    this._everAlive = true;
    if (this._seat) return { state: this.view?.seat?.connected === false ? "away" : "joined", links };
    if (this._refusal) return { state: "refused", reason: this._refusal, links };
    return { state: "ready", links };
  }

  /** Makes the status again and tells the handlers when it changed. */
  _update() {
    const status = this._makeStatus();
    if (JSON.stringify(status) === JSON.stringify(this.status)) return;
    this.status = status;
    this.statusHandlers.emit(status);
  }

  /**
   * Stops the session with the state "closed".
   * @param {string} reason
   * @param {boolean} wait True when a last message must leave before the links stop.
   */
  _stop(reason, wait) {
    this._closedReason = reason;
    const closed = this._halt(wait);
    this._update();
    return closed;
  }

  /**
   * Stops the timer and the links.
   * @param {boolean} wait
   */
  _halt(wait) {
    this._stopBeat();
    this._stopWake();
    this._wish = null;
    this._pending = [];
    const links = this._links;
    const close = () => {
      for (const link of links) link.close();
    };
    if (!wait) {
      close();
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this._clock.after(LEAVE_DELAY_MS, () => {
        close();
        this._update();
        resolve();
      });
    });
  }
}
