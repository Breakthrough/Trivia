// The host end of the session layer. It connects the links of the phones to the game engine.
//
// This file does not use the timers, the storage or the network of the browser directly. The
// caller gives the clock, the storage and the functions that make the links. host-room.js
// gives the real parts, and the unit tests give parts that they control.
//
// What the session does:
// - It selects the room code, and it selects a new code when the first code is in use.
// - It owns the state of the engine. All events go through reduce().
// - It gives seats to the phones. A seat has a secret token, so a phone gets its seat again.
// - It sends each phone the view of its own seat only.
// - It tells the engine when a seat is away and when it is back.
// - It saves the room, so a reload of the host page continues the game.
//
// What the session expects from a phone: nothing. A message that is not correct is dropped.
// protocol.js has the messages.

import { MAX_SEATS, canJoin, createGame, hostView, loadState, reduce, saveState, seatView } from "../game/engine.js";
import { isAvatarId } from "../shared/avatars.js";
import { isRoomCode } from "../shared/codes.js";
import { LIMITS, PROTOCOL_VERSION, checkPhoneMessage } from "../shared/protocol.js";
import { Handlers } from "./link.js";

/** @typedef {import("../game/types.js").Effect} Effect */
/** @typedef {import("../game/types.js").GameEvent} GameEvent */
/** @typedef {import("../game/types.js").GameState} GameState */
/** @typedef {import("../game/types.js").ModeModule} ModeModule */
/** @typedef {import("../game/types.js").SeatView} SeatView */
/** @typedef {import("../shared/protocol.js").PhoneMessage} PhoneMessage */
/** @typedef {import("./clock.js").Clock} Clock */
/** @typedef {import("./link.js").Link} Link */
/** @typedef {import("./link.js").LinkHost} LinkHost */
/** @typedef {import("./link.js").LinkState} LinkState */
/** @typedef {import("./session-types.js").HostCommand} HostCommand */
/** @typedef {import("./session-types.js").HostScreen} HostScreen */
/** @typedef {import("./session-types.js").HostSession} HostSession */

/** The key of the saved room in the storage. One browser has one room. */
export const ROOM_STORAGE_KEY = "studio-live:room:v1";

/** The version of the structure of the saved room. */
const SAVE_VERSION = 1;

/** The session does not load a room that is older than this. */
export const MAX_SAVED_AGE_MS = 12 * 60 * 60 * 1000;

/** The time between two ticks of the engine. */
export const TICK_MS = 100;

/** After a gap that is longer than this, the session does not play the time. It pauses the game. */
export const MAX_GAP_MS = 30000;

/** A seat is away when the host hears nothing from its phone for this time. */
export const AWAY_MS = 10000;

/** A phone gets at most one view in this time. */
export const VIEW_GAP_MS = 150;

/** A timer that differs by more than this from the timer on the phone makes a new view. */
export const TIMER_JUMP_MS = 250;

/** A view that a phone does not have after this time is lost. The host sends the view again. */
export const VIEW_LOST_MS = 1500;

/** The session saves the room at most one time in this time. */
export const SAVE_GAP_MS = 500;

/** A new room waits this long for the first kind of link, before it starts the other kinds. */
export const CODE_WAIT_MS = 3000;

/** The most times that a new room changes its code. */
const MAX_CODE_CHANGES = 8;

/** After close with "forget", the links stay open for this time, so the last message can leave. */
export const CLOSE_DELAY_MS = 300;

/** A phone page can send this number of messages at one moment, and this number in each second. */
export const RATE_BURST = 40;
export const RATE_PER_SECOND = 20;

/** The most phone pages that the session knows at one time. */
const MAX_PEERS = 64;

/** The events that only the session can give to the engine. */
const SESSION_EVENTS = new Set(["seatJoined", "seatLeft", "seatStatus", "intent", "tick"]);

/**
 * @typedef {Object} HostDeps
 * The parts that the session needs.
 * @property {ModeModule[]} modes The modes value that the functions of the engine take.
 * @property {boolean} [fresh] True: do not load the saved room.
 * @property {Storage} storage Where the session saves the room.
 * @property {Clock} clock
 * @property {string} build The build id of the host page.
 * @property {(code: string) => Promise<boolean>} [probe] Tells if a different host uses the
 *   room code now. The session asks before it starts the links of a new room.
 * @property {(options: { code: string, token: string, onIdTaken: () => void }) => Promise<LinkHost[]>} makeHosts
 *   Makes the host ends of the links of a room, in the order in which the session must start
 *   them. The function does not call open(). A host end calls onIdTaken when it finds that a
 *   different host has the code.
 * @property {() => string} makeCode Makes a room code.
 * @property {() => string} makeId Makes a random text of 8 to 40 letters and digits.
 * @property {() => number} seed Makes the first state of the random source of a game.
 */

/**
 * @typedef {Object} SeatEntry
 * What the session keeps for a seat. The engine has the name, the avatar and the score.
 * @property {string} id
 * @property {string} token The secret of the seat. Only the phone of the seat has it.
 * @property {number} n The highest message number that the host got for the seat.
 * @property {number} i The id of the newest intent of the seat that the engine got.
 * @property {string | null} peer The name of the phone page that has the seat now.
 * @property {number} heardAt The time of the last message of the seat.
 */

/**
 * @typedef {Object} Peer
 * One phone page. A phone that loads its page again is a new peer.
 * @property {string} name The name of the page, from the links.
 * @property {Map<string, Link>} links The links of the page, by kind.
 * @property {boolean} greeted True after a "hello" with the correct version.
 * @property {string | null} seatId The seat of the page.
 * @property {string | null} gone The reason why the host sent "bye" to the page.
 * @property {number} budget The number of messages that the page can send now.
 * @property {number} budgetAt The time of the last change of the budget.
 * @property {boolean} stale True when the page must get the current view again.
 * @property {{ key: string | null, at: number, n: number, remainingMs: number | null }} sent
 *   The last view that the page got: its text without the timer, the time and the number of
 *   the message, and the timer.
 */

/**
 * Opens the room: the saved room, or a new room. The promise resolves when the room code is
 * final: immediately for a saved room, and after the checks of the code for a new room.
 * @param {HostDeps} deps
 * @returns {Promise<HostSession & { saveNow: () => void }>}
 */
export async function createHostSession(deps) {
  const core = new HostCore(deps);
  try {
    await core.startLinks();
  } catch (error) {
    core.close();
    throw error;
  }
  return {
    get room() {
      return core.room.code;
    },
    screen: () => core.screen(),
    onScreen: (handler) => core.screens.add(handler),
    dispatch: (command) => core.dispatch(command),
    onEffect: (handler) => core.effects.add(handler),
    close: (options) => core.close(options),
    saveNow: () => core.save(),
  };
}

/**
 * Reads the saved room from the storage.
 * @param {Storage} storage
 * @param {number} wallNow The time of day now.
 * @returns {{ code: string, token: string, run: number, locked: boolean,
 *   seats: { id: string, token: string, n: number, i: number }[], game: string } | null}
 */
function readRoom(storage, wallNow) {
  let data;
  try {
    data = JSON.parse(storage.getItem(ROOM_STORAGE_KEY) || "null");
  } catch (error) {
    return null;
  }
  if (!data || typeof data !== "object" || data.v !== SAVE_VERSION || data.confirmed === false) return null;
  if (!isRoomCode(data.code) || !isSecret(data.token) || !isCount(data.run) || typeof data.game !== "string") return null;
  if (!Number.isFinite(data.at) || wallNow - data.at > MAX_SAVED_AGE_MS) return null;
  const seats = (Array.isArray(data.seats) ? data.seats : [])
    .filter((/** @type {any} */ seat) => seat && isSecret(seat.id) && isSecret(seat.token) && isCount(seat.n) && isCount(seat.i))
    .map((/** @type {any} */ seat) => ({ id: seat.id, token: seat.token, n: seat.n, i: seat.i }));
  return { code: data.code, token: data.token, run: data.run, locked: data.locked === true, seats, game: data.game };
}

/** Reads the code for the host start screen without opening the room or changing its state.
 * @param {Storage} storage
 * @param {ModeModule[]} modes
 * @returns {{ room: string } | null}
 */
export function savedRoomInfo(storage, modes) {
  const saved = readRoom(storage, Date.now());
  if (!saved || loadState(saved.game, modes)?.room !== saved.code) return null;
  return { room: saved.code };
}

/**
 * @param {any} value
 * @returns {boolean} True for a text of 1 to 40 letters, digits, "_" and "-".
 */
function isSecret(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(value);
}

/**
 * @param {any} value
 * @returns {boolean} True for a whole number from 0 that JavaScript holds exactly.
 */
function isCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

/**
 * Makes the text that tells if two views are equal for a phone. The timer is not in the text,
 * because each tick changes it and the phone counts the time by itself.
 * @param {SeatView} view
 * @returns {string}
 */
function viewKey(view) {
  return JSON.stringify(view.phase ? { ...view, phase: { ...view.phase, remainingMs: null } } : view);
}

/** The session of the host. createHostSession makes the object that the host page gets. */
class HostCore {
  /** @param {HostDeps} deps */
  constructor(deps) {
    this._deps = deps;
    this._modes = deps.modes;
    this._clock = deps.clock;
    this._storage = deps.storage;
    /** @type {Handlers<(effect: Effect) => void>} */
    this.effects = new Handlers();
    /** @type {Handlers<(screen: HostScreen) => void>} */
    this.screens = new Handlers();
    /** @type {Map<string, SeatEntry>} */
    this._seats = new Map();
    /** @type {Map<string, Peer>} */
    this._peers = new Map();
    /** @type {LinkHost[]} */
    this._hosts = [];
    this._closed = false;

    /** The room: its code, the token of the host for the broker, the number of this run, the lock. */
    this.room = { code: "", token: "", run: 1, locked: false };
    /** @type {GameState} */
    this._state = createGame("", 0);
    this._resumed = false;
    /** True when the code is the code of this host: a link was open with it, or the room was saved. */
    this._confirmed = false;
    this._codeChanges = 0;
    /** Ends the wait for the first kind of link. @type {((outcome: string) => void) | null} */
    this._settle = null;

    /** The number of calls that work on the state now. The session publishes when it is 0 again. */
    this._depth = 0;
    this._flushing = false;
    this._flushAgain = false;
    this._tickedAt = this._clock.now();

    /** @type {HostScreen | null} */
    this._screen = null;
    /** @type {GameState | null} */
    this._screenState = null;
    this._screenDirty = true;

    this._viewCount = 0;
    /** @type {GameState | null} */
    this._viewState = null;
    this._viewsStale = false;

    /** @type {GameState | null} */
    this._savedState = null;
    this._roomDirty = true;
    this._savedAt = -Infinity;
    /** @type {(() => void) | null} */
    this._cancelSave = null;

    this._load();
    // The number of this run must be in the storage before the first view goes out.
    this.save();
    this._stopTick = this._clock.every(TICK_MS, () => this._tick());
  }

  // ---------------------------------------------------------------------------------------------
  // The room: load, save, code, links
  // ---------------------------------------------------------------------------------------------

  /** Loads the saved room, or makes a new room. */
  _load() {
    const deps = this._deps;
    const saved = deps.fresh ? null : readRoom(this._storage, this._clock.wall());
    let game = saved ? loadState(saved.game, this._modes) : null;
    if (!saved || !game || game.room !== saved.code) {
      this.room = { code: deps.makeCode(), token: deps.makeId(), run: 1, locked: false };
      this._state = createGame(this.room.code, deps.seed());
      return;
    }
    this.room = { code: saved.code, token: saved.token, run: saved.run + 1, locked: saved.locked };
    this._confirmed = true;
    for (const seat of saved.seats) {
      if (game.seats.some((other) => other.id === seat.id)) this._seats.set(seat.id, { ...seat, peer: null, heardAt: -Infinity });
    }
    // A seat without a token can never come back.
    for (const seat of game.seats) {
      if (!this._seats.has(seat.id)) game = reduce(game, { type: "seatLeft", seatId: seat.id }, this._modes).state;
    }
    if (game.stage === "lobby" && game.seats.length === 0) {
      // There is no game to continue. The room keeps its code.
      this.room.locked = false;
      this._state = createGame(saved.code, deps.seed());
      return;
    }
    this._state = game;
    this._resumed = true;
  }

  /** Saves the room now. */
  save() {
    if (this._closed) return;
    if (this._cancelSave) this._cancelSave();
    this._cancelSave = null;
    this._savedState = this._state;
    this._roomDirty = false;
    this._savedAt = this._clock.now();
    const seats = Array.from(this._seats.values(), (seat) => ({ id: seat.id, token: seat.token, n: seat.n, i: seat.i }));
    const data = {
      v: SAVE_VERSION,
      confirmed: this._confirmed,
      code: this.room.code,
      token: this.room.token,
      run: this.room.run,
      locked: this.room.locked,
      at: this._clock.wall(),
      seats,
      game: saveState(this._state),
    };
    try {
      this._storage.setItem(ROOM_STORAGE_KEY, JSON.stringify(data));
    } catch (error) {
      // The storage is full or not permitted. The game continues without a saved room.
    }
  }

  /** Saves the room soon, but not more frequently than SAVE_GAP_MS. */
  _saveSoon() {
    if (this._cancelSave || this._closed) return;
    const wait = this._savedAt + SAVE_GAP_MS - this._clock.now();
    if (wait <= 0) {
      this.save();
      return;
    }
    this._cancelSave = this._clock.after(wait, () => {
      this._cancelSave = null;
      this.save();
    });
  }

  /**
   * Starts the links of the room. A saved room starts all kinds of link immediately. A new
   * room first makes sure that no other host uses the code:
   * 1. It asks the probe. When a different host answers, the room gets a new code.
   * 2. It starts the first kind of link. When more kinds follow, it waits until the first kind
   *    is open, tells that the code is in use, or CODE_WAIT_MS have passed. Thus the other
   *    kinds do not disturb a room that has the code already.
   * @returns {Promise<void>}
   */
  async startLinks() {
    while (!this._closed) {
      const code = this.room.code;
      if (!this._confirmed && this._deps.probe) {
        const taken = await this._deps.probe(code);
        if (this._closed || code !== this.room.code) return;
        if (taken) {
          if (this._codeChanges >= MAX_CODE_CHANGES) throw new Error("No free room code.");
          this._changeCode();
          continue;
        }
      }
      const made = await this._deps.makeHosts({ code, token: this.room.token, onIdTaken: () => this._idTaken(code) });
      if (this._closed || code !== this.room.code) {
        for (const host of made) host.close();
        return;
      }
      this._hosts = made;
      for (const host of made) this._watchHost(host);
      this._screenDirty = true;
      if (made.length > 0) made[0].open();
      if (!this._confirmed && made.length > 1) {
        const outcome = await this._waitForFirst(made[0]);
        if (this._closed || code !== this.room.code) return;
        if (outcome === "taken") {
          if (this._codeChanges >= MAX_CODE_CHANGES) throw new Error("No free room code.");
          this._changeCode();
          continue;
        }
      }
      for (const host of made.slice(1)) host.open();
      this._run(() => {});
      return;
    }
  }

  /**
   * Waits until the first kind of link tells if the code is free.
   * @param {LinkHost} first
   * @returns {Promise<string>} "open": the code is free. "taken": the code is in use. "timeout":
   *   there was no answer in time.
   */
  _waitForFirst(first) {
    return new Promise((resolve) => {
      let cancel = () => {};
      let off = () => {};
      /** @param {string} outcome */
      const done = (outcome) => {
        if (this._settle !== done) return;
        this._settle = null;
        cancel();
        off();
        resolve(outcome);
      };
      this._settle = done;
      cancel = this._clock.after(CODE_WAIT_MS, () => done("timeout"));
      off = first.onState((state) => {
        if (state !== "connecting") done(state === "open" ? "open" : "timeout");
      });
      if (first.state === "open") done("open");
    });
  }

  /**
   * A link tells that a different host has the code.
   * @param {string} code The code that the link used.
   */
  _idTaken(code) {
    // A room that had its code before waits. The link tries again by itself.
    if (this._closed || this._confirmed || code !== this.room.code) return;
    if (this._settle) {
      this._settle("taken");
      return;
    }
    // The session does not wait now. The code can still change while no player has a seat.
    if (this._state.seats.length > 0 || this._codeChanges >= MAX_CODE_CHANGES) return;
    this._changeCode();
    this.startLinks().catch(() => {});
  }

  /** Stops the links and gives the room a new code. Only a room without seats can do this. */
  _changeCode() {
    this._codeChanges += 1;
    this._closeHosts();
    this.room.code = this._deps.makeCode();
    this._state = { ...this._state, room: this.room.code };
    this._roomDirty = true;
    this._screenDirty = true;
    this._run(() => {});
  }

  /** Stops all links and forgets the phone pages. */
  _closeHosts() {
    const hosts = this._hosts;
    this._hosts = [];
    this._peers.clear();
    for (const seat of this._seats.values()) seat.peer = null;
    for (const host of hosts) host.close();
  }

  /** @param {LinkHost} host */
  _watchHost(host) {
    host.onState((state) => {
      if (!this._hosts.includes(host)) return;
      if (state === "open" && !this._confirmed) {
        this._confirmed = true;
        this._roomDirty = true;
      }
      this._screenDirty = true;
      this._run(() => {});
    });
    host.onLink((link) => {
      if (this._hosts.includes(host) && !this._closed) this._adopt(link);
      else link.close();
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Phone pages and their links
  // ---------------------------------------------------------------------------------------------

  /**
   * Takes a new link of a phone page.
   * @param {Link} link
   */
  _adopt(link) {
    let peer = this._peers.get(link.peer);
    if (!peer) {
      if (this._peers.size >= MAX_PEERS) {
        link.close();
        return;
      }
      peer = {
        name: link.peer,
        links: new Map(),
        greeted: false,
        seatId: null,
        gone: null,
        budget: RATE_BURST,
        budgetAt: this._clock.now(),
        stale: true,
        sent: { key: null, at: -Infinity, n: 0, remainingMs: null },
      };
      this._peers.set(peer.name, peer);
    }
    const known = peer;
    known.links.set(link.kind, link);
    link.onMessage((message) => this._receive(known, link, message));
    link.onState((state) => this._linkChanged(known, link, state));
    this._linkChanged(known, link, link.state);
  }

  /**
   * @param {Peer} peer
   * @param {Link} link
   * @param {LinkState} state
   */
  _linkChanged(peer, link, state) {
    if (this._peers.get(peer.name) !== peer || peer.links.get(link.kind) !== link) return;
    if (state === "closed") {
      peer.links.delete(link.kind);
      if (peer.links.size === 0) {
        this._peers.delete(peer.name);
        const seat = peer.seatId ? this._seats.get(peer.seatId) : null;
        if (seat && seat.peer === peer.name) seat.peer = null;
      }
    } else if (state === "open") {
      // The phone can miss the views that the host sent while the link was not open.
      peer.stale = true;
      this._viewsStale = true;
    }
    this._screenDirty = true;
    this._run(() => {});
  }

  /**
   * Sends a message to a phone page through its best link: the direct link, then the relay.
   * @param {Peer} peer
   * @param {unknown} message
   * @returns {boolean} False when no link accepted the message.
   */
  _send(peer, message) {
    const links = Array.from(peer.links.values()).sort((a, b) => Number(a.kind !== "rtc") - Number(b.kind !== "rtc"));
    return links.some((link) => link.state === "open" && link.send(message));
  }

  /**
   * Counts a message of a phone page against its limit.
   * @param {Peer} peer
   * @returns {boolean} False when the page sends too fast.
   */
  _allow(peer) {
    const now = this._clock.now();
    peer.budget = Math.min(RATE_BURST, peer.budget + ((now - peer.budgetAt) * RATE_PER_SECOND) / 1000);
    peer.budgetAt = now;
    if (peer.budget < 1) return false;
    peer.budget -= 1;
    return true;
  }

  // ---------------------------------------------------------------------------------------------
  // Messages of the phones
  // ---------------------------------------------------------------------------------------------

  /**
   * Handles a message of a phone page.
   * @param {Peer} peer
   * @param {Link} link The link that carried the message. An answer goes back through it.
   * @param {unknown} raw
   */
  _receive(peer, link, raw) {
    if (this._closed || this._peers.get(peer.name) !== peer || !this._allow(peer)) return;
    const message = checkPhoneMessage(raw);
    if (message) this._run(() => this._handle(peer, link, message));
  }

  /**
   * @param {Peer} peer
   * @param {Link} link
   * @param {PhoneMessage} message
   */
  _handle(peer, link, message) {
    if (peer.gone) {
      // The "bye" can be lost. The page gets it again for each message.
      link.send({ type: "bye", reason: peer.gone });
      return;
    }
    if (message.type === "hello") {
      this._hello(peer, link, message);
      return;
    }
    if (!peer.greeted) {
      link.send({ type: "who", n: 0 });
      return;
    }
    if (message.type === "join") {
      this._join(peer, link, message);
      return;
    }
    const seat = peer.seatId ? this._seats.get(peer.seatId) || null : null;
    if (message.k === undefined) {
      // Only the ping of a phone without a seat has no token.
      if (!seat && message.type === "ping") this._ping(peer, link, message);
      return;
    }
    if (!seat) {
      // The phone thinks that it has a seat. The answer to its "hello" tells it the truth.
      link.send({ type: "who", n: 0 });
      return;
    }
    // The token proves the seat. The number stops the second copy from the other link, and an
    // old message that someone sends again.
    if (message.k !== seat.token || /** @type {number} */ (message.n) <= seat.n) return;
    seat.n = /** @type {number} */ (message.n);
    this._roomDirty = true;
    this._heard(seat);
    if (message.type === "ping") {
      this._ping(peer, link, message);
    } else if (message.type === "intent") {
      if (message.i > seat.i) {
        this._advance();
        // A tap can be in transit when the host pauses. Leave it unconfirmed
        // so the phone can send it again if this phase resumes.
        if (this._state.paused && !message.kind.startsWith("lead:")) return;
        seat.i = message.i;
        this._apply({ type: "intent", seatId: seat.id, phaseId: message.phaseId, kind: message.kind, value: message.value });
      }
      link.send({ type: "ack", i: seat.i });
    } else if (message.type === "bye") {
      this._removeSeat(seat);
    }
  }

  /**
   * @param {Peer} peer
   * @param {Link} link
   * @param {Extract<PhoneMessage, { type: "hello" }>} message
   */
  _hello(peer, link, message) {
    if (message.v !== PROTOCOL_VERSION) {
      peer.greeted = false;
      link.send({ type: "refused", reason: "version" });
      return;
    }
    if (message.seatId !== undefined) {
      const seat = this._seats.get(message.seatId);
      const n = /** @type {number} */ (message.n);
      if (!seat || seat.token !== message.k) {
        // The host does not have this seat. The page is a phone without a seat now.
        this._unbind(peer);
        this._greet(peer);
        link.send({ type: "refused", reason: "seat" });
        return;
      }
      if (n <= seat.n) {
        // An old "hello" that someone sends again must not take the seat. A phone whose clock
        // went back gets the number, and its next "hello" is above it.
        link.send({ type: "who", n: seat.n });
        return;
      }
      seat.n = n;
      this._roomDirty = true;
      this._bind(seat, peer);
      this._heard(seat);
    }
    this._greet(peer);
    if (peer.seatId) link.send(this._welcome(peer));
  }

  /**
   * Marks a page as known. It gets the current view.
   * @param {Peer} peer
   */
  _greet(peer) {
    peer.greeted = true;
    peer.stale = true;
    this._viewsStale = true;
  }

  /**
   * Makes the "welcome" message for a page that has a seat. The message holds the current view
   * of the seat, so the page gets the seat and its view at the same moment.
   * @param {Peer} peer
   * @returns {unknown}
   */
  _welcome(peer) {
    const seat = /** @type {SeatEntry} */ (this._seats.get(/** @type {string} */ (peer.seatId)));
    const view = seatView(this._state, this._modes, seat.id);
    const timer = view.phase ? view.phase.remainingMs : null;
    this._viewCount += 1;
    peer.sent = { key: viewKey(view), at: this._clock.now(), n: this._viewCount, remainingMs: timer };
    peer.stale = false;
    return {
      type: "welcome", v: PROTOCOL_VERSION, build: this._deps.build, room: this.room.code,
      seatId: seat.id, token: seat.token, n: seat.n, e: this.room.run, vn: this._viewCount, view,
    };
  }

  /**
   * Gives a seat to a page. The page that had the seat before must stop.
   * @param {SeatEntry} seat
   * @param {Peer} peer
   */
  _bind(seat, peer) {
    if (seat.peer === peer.name) return;
    const old = seat.peer ? this._peers.get(seat.peer) : null;
    if (old) {
      old.seatId = null;
      old.gone = "moved";
      this._send(old, { type: "bye", reason: "moved" });
    }
    this._unbind(peer);
    seat.peer = peer.name;
    peer.seatId = seat.id;
    this._screenDirty = true;
  }

  /**
   * Takes the seat away from a page. The seat stays in the game.
   * @param {Peer} peer
   */
  _unbind(peer) {
    const seat = peer.seatId ? this._seats.get(peer.seatId) : null;
    if (seat && seat.peer === peer.name) seat.peer = null;
    peer.seatId = null;
    this._screenDirty = true;
  }

  /**
   * A page asks for a new seat.
   * @param {Peer} peer
   * @param {Link} link
   * @param {Extract<PhoneMessage, { type: "join" }>} message
   */
  _join(peer, link, message) {
    if (peer.seatId) {
      // A second copy of the message, or the "welcome" was lost.
      link.send(this._welcome(peer));
      return;
    }
    const state = this._state;
    let reason = "";
    if (this.room.locked) reason = "locked";
    else if (state.seats.length >= MAX_SEATS) reason = "full";
    else if (!canJoin(state)) reason = "playing";
    else if (message.name === "") reason = "name";
    else if (!isAvatarId(message.avatar) || state.seats.some((seat) => seat.avatar === message.avatar)) reason = "avatar";
    let id = "";
    if (!reason) {
      do id = "s" + this._deps.makeId().slice(0, 8);
      while (this._seats.has(id));
      this._advance();
      this._apply({ type: "seatJoined", seat: { id, name: this._freeName(message.name), avatar: message.avatar } });
      if (!this._state.seats.some((seat) => seat.id === id)) reason = "full";
    }
    if (reason) {
      link.send({ type: "refused", reason });
      return;
    }
    /** @type {SeatEntry} */
    const seat = { id, token: this._deps.makeId(), n: 0, i: 0, peer: null, heardAt: this._clock.now() };
    this._seats.set(id, seat);
    this._roomDirty = true;
    this._bind(seat, peer);
    this._greet(peer);
    link.send(this._welcome(peer));
  }

  /**
   * Makes a name different from the names of all seats. A name that a seat has already gets
   * a number at its end.
   * @param {string} name
   * @returns {string}
   */
  _freeName(name) {
    const taken = new Set(this._state.seats.map((seat) => seat.name.toLowerCase()));
    let free = name;
    for (let number = 2; taken.has(free.toLowerCase()); number += 1) {
      const end = " " + number;
      free = Array.from(name).slice(0, LIMITS.name - end.length).join("").trim() + end;
    }
    return free;
  }

  /**
   * Records that the phone of a seat is there.
   * @param {SeatEntry} seat
   */
  _heard(seat) {
    seat.heardAt = this._clock.now();
    const known = this._state.seats.find((other) => other.id === seat.id);
    if (known && !known.connected) {
      this._advance();
      this._apply({ type: "seatStatus", seatId: seat.id, connected: true });
    }
  }

  /**
   * Answers a ping. The ping tells which view the phone has.
   * @param {Peer} peer
   * @param {Link} link
   * @param {Extract<PhoneMessage, { type: "ping" }>} message
   */
  _ping(peer, link, message) {
    link.send({ type: "pong", t: message.t });
    const has = message.ve === this.room.run && message.vn === peer.sent.n;
    if (!has && this._clock.now() - peer.sent.at > VIEW_LOST_MS) {
      // The phone does not have the last view, and the view had the time to arrive. A link
      // can lose a message.
      peer.stale = true;
      this._viewsStale = true;
    }
  }

  /**
   * Removes a seat from the game.
   * @param {SeatEntry} seat
   * @returns {Peer | null} The page that had the seat.
   */
  _removeSeat(seat) {
    const peer = seat.peer ? this._peers.get(seat.peer) || null : null;
    this._advance();
    this._apply({ type: "seatLeft", seatId: seat.id });
    this._seats.delete(seat.id);
    this._roomDirty = true;
    this._screenDirty = true;
    if (peer) {
      peer.seatId = null;
      this._greet(peer);
    }
    return peer;
  }

  // ---------------------------------------------------------------------------------------------
  // The engine
  // ---------------------------------------------------------------------------------------------

  /**
   * Does a command of the host page.
   * @param {HostCommand} command
   */
  dispatch(command) {
    if (this._closed || !command || typeof command !== "object") return;
    this._run(() => {
      if (command.type === "kick") {
        const seat = this._seats.get(command.seatId);
        const peer = seat ? this._removeSeat(seat) : null;
        if (peer) {
          peer.gone = "kicked";
          this._send(peer, { type: "bye", reason: "kicked" });
        }
      } else if (command.type === "lock") {
        const locked = command.locked === true;
        if (locked !== this.room.locked) {
          this.room.locked = locked;
          this._roomDirty = true;
          this._screenDirty = true;
        }
      } else if (!SESSION_EVENTS.has(command.type)) {
        this._advance();
        this._apply(command);
      }
    });
  }

  /**
   * Gives one event to the engine and passes the effects on. An effect handler can call
   * dispatch() immediately. The engine then has the new state already.
   * @param {GameEvent} event
   */
  _apply(event) {
    const result = reduce(this._state, event, this._modes);
    this._state = result.state;
    for (const effect of result.effects) this.effects.emit(effect);
  }

  /**
   * Gives the engine the time that passed from the last call. The session calls this before
   * each event, so the engine has the correct time also when the browser slows the timers.
   * One tick ends one phase at most, so a long time goes to the engine in small ticks.
   */
  _advance() {
    const now = this._clock.now();
    let left = now - this._tickedAt;
    this._tickedAt = now;
    if (this._state.stage !== "playing" || this._state.paused) return;
    if (left > MAX_GAP_MS) {
      // The computer slept, or the browser stopped the page. Nobody saw that time.
      this._apply({ type: "pause" });
      return;
    }
    while (left > 0 && this._state.stage === "playing" && !this._state.paused) {
      const ms = Math.min(TICK_MS, left);
      left -= ms;
      this._apply({ type: "tick", ms });
    }
  }

  /** The timer of the session: the time for the engine, and the seats that are away. */
  _tick() {
    if (this._closed) return;
    this._run(() => {
      this._advance();
      const now = this._clock.now();
      for (const seat of this._state.seats) {
        const entry = this._seats.get(seat.id);
        if (seat.connected && (!entry || now - entry.heardAt > AWAY_MS)) {
          this._apply({ type: "seatStatus", seatId: seat.id, connected: false });
        }
      }
    });
  }

  /**
   * Runs code that can change the state. When the outermost call ends, the session publishes
   * the changes: the screen, the views and the saved room.
   * @param {() => void} action
   */
  _run(action) {
    this._depth += 1;
    try {
      action();
    } finally {
      this._depth -= 1;
      if (this._depth === 0) this._flush();
    }
  }

  /** Publishes the changes. A handler can change the state again. Then the loop runs again. */
  _flush() {
    if (this._flushing) {
      this._flushAgain = true;
      return;
    }
    this._flushing = true;
    try {
      do {
        this._flushAgain = false;
        if (this._closed) return;
        if (this._resumed && !this._state.paused) {
          this._resumed = false;
          this._screenDirty = true;
        }
        if (this._state !== this._screenState || this._screenDirty) {
          this._screen = this._makeScreen();
          this.screens.emit(this._screen);
        }
        this._sendViews();
        if (this._state !== this._savedState || this._roomDirty) this._saveSoon();
      } while (this._flushAgain);
    } finally {
      this._flushing = false;
    }
  }

  // ---------------------------------------------------------------------------------------------
  // The screen of the host and the views of the phones
  // ---------------------------------------------------------------------------------------------

  /** @returns {HostScreen} The current screen. */
  screen() {
    return this._screen || (this._screen = this._makeScreen());
  }

  /** @returns {HostScreen} */
  _makeScreen() {
    this._screenState = this._state;
    this._screenDirty = false;
    /**
     * @param {Peer | null} peer
     * @param {string} kind
     * @returns {LinkState | null}
     */
    const stateOf = (peer, kind) => {
      const link = peer ? peer.links.get(kind) : null;
      return link ? link.state : null;
    };
    return {
      room: this.room.code,
      resumed: this._resumed,
      locked: this.room.locked,
      links: this._hosts.map((host) => ({ kind: host.kind, state: host.state })),
      seats: this._state.seats.map((seat) => {
        const entry = this._seats.get(seat.id);
        const peer = entry && entry.peer ? this._peers.get(entry.peer) || null : null;
        return { seatId: seat.id, rtc: stateOf(peer, "rtc"), relay: stateOf(peer, "relay") };
      }),
      game: hostView(this._state, this._modes),
    };
  }

  /**
   * Sends each phone page the view of its seat, when the view changed. A page without a seat
   * gets the view for a seat that the game does not have. All pages get their views in the
   * same round, so a link can put them into one batch. A page gets at most one view in
   * VIEW_GAP_MS. The view that waits is made again later, so the newest state wins.
   */
  _sendViews() {
    if (this._state === this._viewState && !this._viewsStale) return;
    this._viewState = this._state;
    this._viewsStale = false;
    const now = this._clock.now();
    /** @type {SeatView | null} */
    let noSeat = null;
    for (const peer of this._peers.values()) {
      if (!peer.greeted || peer.gone) continue;
      const view = peer.seatId
        ? seatView(this._state, this._modes, peer.seatId)
        : noSeat || (noSeat = seatView(this._state, this._modes, ""));
      const key = viewKey(view);
      const timer = view.phase ? view.phase.remainingMs : null;
      if (!peer.stale && key === peer.sent.key && !this._timerJumped(peer, view, timer, now)) continue;
      if (now - peer.sent.at < VIEW_GAP_MS) {
        // Too soon. The next tick tries again.
        peer.stale = true;
        this._viewsStale = true;
        continue;
      }
      this._viewCount += 1;
      if (this._send(peer, { type: "view", e: this.room.run, n: this._viewCount, view })) {
        peer.sent = { key, at: now, n: this._viewCount, remainingMs: timer };
        peer.stale = false;
      } else {
          // An open link can be busy. Retry even if the lobby has not changed.
        peer.stale = true;
          if (Array.from(peer.links.values()).some((link) => link.state === "open")) this._viewsStale = true;
      }
    }
  }

  /**
   * Tells if the timer of the phase is not the timer that the phone shows. The phone counts
   * down from the last view. The timer jumps when all players have answered.
   * @param {Peer} peer
   * @param {SeatView} view
   * @param {number | null} timer The time that is left in the view.
   * @param {number} now
   * @returns {boolean}
   */
  _timerJumped(peer, view, timer, now) {
    if (timer === null || peer.sent.remainingMs === null) return false;
    const shown = view.paused ? peer.sent.remainingMs : Math.max(0, peer.sent.remainingMs - (now - peer.sent.at));
    return Math.abs(timer - shown) > TIMER_JUMP_MS;
  }

  // ---------------------------------------------------------------------------------------------
  // The end
  // ---------------------------------------------------------------------------------------------

  /**
   * Stops the session and the links.
   * @param {{ forget?: boolean }} [options] With "forget", the phones get "bye", and the saved
   *   room is removed.
   */
  close(options = {}) {
    if (this._closed) return;
    const forget = options.forget === true;
    if (forget) {
      for (const peer of this._peers.values()) {
        if (peer.greeted && !peer.gone) this._send(peer, { type: "bye", reason: "closed" });
      }
    } else {
      this.save();
    }
    this._closed = true;
    this._stopTick();
    if (this._cancelSave) this._cancelSave();
    if (this._settle) this._settle("timeout");
    if (forget) {
      try {
        this._storage.removeItem(ROOM_STORAGE_KEY);
      } catch (error) {
        // The storage is not permitted. There is no saved room then.
      }
    }
    const hosts = this._hosts;
    this._hosts = [];
    const stop = () => {
      for (const host of hosts) host.close();
    };
    // The last messages need a moment to leave.
    if (forget) this._clock.after(CLOSE_DELAY_MS, stop);
    else stop();
  }
}
