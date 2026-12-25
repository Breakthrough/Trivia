// Tools for the tests of the session layer: a clock, a storage and links that the test controls.
// Nothing here uses a real timer or the network.
import { ROOM_STORAGE_KEY, createHostSession } from "../site/js/net/session-host.js";
import { createPlayerSession } from "../site/js/net/session-player.js";
import { MODES, makeItems } from "./rapid-fire-tools.js";

/** A clock that moves only when the test says so. */
export class FakeClock {
  constructor() {
    this.time = 5000;
    /** The time of day at the start. The test can change it to move the time of day. */
    this.wallStart = 1700000000000;
    /** @type {{ at: number, every: number, action: () => void, order: number }[]} */
    this.timers = [];
    this.count = 0;
  }

  now() {
    return this.time;
  }

  wall() {
    return this.wallStart + this.time;
  }

  /**
   * @param {number} ms
   * @param {() => void} action
   * @returns {() => void}
   */
  every(ms, action) {
    return this._add(ms, ms, action);
  }

  /**
   * @param {number} ms
   * @param {() => void} action
   * @returns {() => void}
   */
  after(ms, action) {
    return this._add(ms, 0, action);
  }

  _add(ms, every, action) {
    const timer = { at: this.time + ms, every, action, order: (this.count += 1) };
    this.timers.push(timer);
    return () => {
      this.timers = this.timers.filter((other) => other !== timer);
    };
  }

  /**
   * Moves the time forward and runs each timer at its time, as a browser does for a page that
   * the player can see.
   * @param {number} ms
   */
  advance(ms) {
    const end = this.time + ms;
    for (;;) {
      const due = this.timers.filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at || a.order - b.order)[0];
      if (!due) break;
      this.time = Math.max(this.time, due.at);
      if (due.every) due.at += due.every;
      else this.timers = this.timers.filter((timer) => timer !== due);
      due.action();
    }
    this.time = end;
  }

  /**
   * Moves the time forward in one step. Each timer that is due runs one time at the end, as a
   * browser does for a page in the background or after the computer slept.
   * @param {number} ms
   */
  jump(ms) {
    this.time += ms;
    const due = this.timers.filter((timer) => timer.at <= this.time).sort((a, b) => a.at - b.at || a.order - b.order);
    for (const timer of due) {
      if (!this.timers.includes(timer)) continue;
      if (timer.every) timer.at = this.time + timer.every;
      else this.timers = this.timers.filter((other) => other !== timer);
      timer.action();
    }
  }
}

/** A storage in memory with the functions of the storage of a browser. */
export class FakeStorage {
  constructor() {
    /** @type {Map<string, string>} */
    this.items = new Map();
    /** True: each write fails, as in a browser that does not permit the storage. */
    this.broken = false;
    this.writes = 0;
  }

  getItem(key) {
    return this.items.has(key) ? this.items.get(key) : null;
  }

  setItem(key, value) {
    if (this.broken) throw new Error("The storage is not permitted.");
    this.writes += 1;
    this.items.set(key, String(value));
  }

  removeItem(key) {
    this.items.delete(key);
  }
}

/** One end of a fake link. */
class FakeEnd {
  constructor(net, kind, peer) {
    this.net = net;
    this.kind = kind;
    this.peer = peer;
    /** @type {"connecting" | "open" | "closed"} */
    this.state = "connecting";
    /** @type {FakeEnd | null} */
    this.other = null;
    /** True: the link takes each message and loses it. */
    this.lossy = false;
    /** All messages that this end sent and got. */
    this.sent = [];
    this.got = [];
    this.messageHandlers = [];
    this.stateHandlers = [];
  }

  onMessage(handler) {
    this.messageHandlers.push(handler);
    return () => {};
  }

  onState(handler) {
    this.stateHandlers.push(handler);
    return () => {};
  }

  setState(state) {
    if (state === this.state) return;
    this.state = state;
    for (const handler of this.stateHandlers.slice()) handler(state, "test");
  }

  /** Sends a message. It arrives when the test calls pump(). */
  send(message) {
    if (this.state !== "open" || !this.other) return false;
    const text = JSON.stringify(message);
    if (typeof text !== "string" || text.length > 16000) return false;
    this.sent.push(JSON.parse(text));
    const to = this.other;
    if (!this.lossy) this.net.queue.push(() => to.state === "open" && to.take(JSON.parse(text)));
    return true;
  }

  /** Gives a message to the handlers of this end, as if the other end sent it. */
  take(message) {
    this.got.push(message);
    for (const handler of this.messageHandlers.slice()) handler(message);
  }
}

/** The phone end of a fake link. */
class FakePhoneLink extends FakeEnd {
  constructor(net, kind, code, name) {
    super(net, kind, "host");
    this.code = code;
    this.name = name;
    this.wanted = false;
    /** True: the test cut the link. It does not connect until the test mends it. */
    this.isCut = false;
  }

  open() {
    if (this.wanted || this.state === "closed") return;
    this.wanted = true;
    this.net.phones.push(this);
    this.net.queue.push(() => this.connect());
  }

  /** Connects to the host end of the same kind and room, if it is open. */
  connect() {
    if (!this.wanted || this.isCut || this.state !== "connecting") return;
    const host = this.net.hosts.find((other) => other.kind === this.kind && other.code === this.code && other.state === "open");
    if (host) host.attach(this);
  }

  close() {
    if (this.state === "closed") return;
    this.wanted = false;
    const other = /** @type {FakeHostLink | null} */ (this.other);
    this.other = null;
    this.setState("closed");
    if (other) other.host.forget(other);
  }
}

/** The host end of the fake link of one phone page. */
class FakeHostLink extends FakeEnd {
  constructor(host, name) {
    super(host.net, host.kind, name);
    this.host = host;
  }

  open() {}

  close() {
    this.host.forget(this);
  }
}

/** A fake LinkHost. */
class FakeHost {
  constructor(net, kind, code, token, onIdTaken) {
    this.net = net;
    this.kind = kind;
    this.code = code;
    this.token = token;
    this.onIdTaken = onIdTaken;
    /** @type {"connecting" | "open" | "closed"} */
    this.state = "connecting";
    this.opened = false;
    /** @type {Map<string, FakeHostLink>} */
    this.links = new Map();
    this.linkHandlers = [];
    this.stateHandlers = [];
  }

  onLink(handler) {
    this.linkHandlers.push(handler);
    return () => {};
  }

  onState(handler) {
    this.stateHandlers.push(handler);
    return () => {};
  }

  open() {
    if (this.opened || this.state === "closed") return;
    this.opened = true;
    this.net.hosts.push(this);
    this.net.queue.push(() => this.answer());
  }

  /** The answer of the broker: the code is in use, or the host end is open. */
  answer() {
    if (this.state !== "connecting" || !this.opened) return;
    if (this.kind === "rtc" && this.net.taken.has(this.code)) {
      this.onIdTaken();
      return;
    }
    if (this.net.silent.has(this.kind)) return;
    this.setState("open");
    for (const phone of this.net.phones.slice()) phone.connect();
  }

  /** @param {FakePhoneLink} phone */
  attach(phone) {
    let link = this.links.get(phone.name);
    const isNew = !link;
    if (!link) {
      link = new FakeHostLink(this, phone.name);
      this.links.set(phone.name, link);
    }
    link.other = phone;
    phone.other = link;
    if (isNew) {
      // A new link is open before the handlers get it.
      link.state = "open";
      for (const handler of this.linkHandlers.slice()) handler(link);
    } else {
      link.setState("open");
    }
    phone.setState("open");
  }

  /** Closes the link of one phone page, as after 120 seconds without the phone. */
  forget(link) {
    if (this.links.get(link.peer) === link) this.links.delete(link.peer);
    const phone = link.other;
    link.other = null;
    link.setState("closed");
    if (phone && phone.state === "open") {
      phone.other = null;
      phone.setState("connecting");
    }
  }

  setState(state) {
    if (state === this.state) return;
    this.state = state;
    for (const handler of this.stateHandlers.slice()) handler(state, "test");
  }

  close() {
    if (this.state === "closed") return;
    for (const link of Array.from(this.links.values())) this.forget(link);
    this.net.hosts = this.net.hosts.filter((other) => other !== this);
    this.setState("closed");
  }
}

/** The fake network: all fake links, and the queue of what is on its way. */
export class FakeNet {
  constructor() {
    /** @type {(() => void)[]} */
    this.queue = [];
    /** @type {FakeHost[]} */
    this.hosts = [];
    /** @type {FakePhoneLink[]} */
    this.phones = [];
    /** The codes for which the "rtc" host end tells that a different host has the code. */
    this.taken = new Set();
    /** The codes for which the probe finds a different host. */
    this.busy = new Set();
    /** The kinds of host end that get no answer and stay "connecting". */
    this.silent = new Set();
    /** The codes of all calls to the probe and to makeHosts. */
    this.probed = [];
    this.made = [];
  }

  /** Delivers all that is on its way, also what the deliveries send. */
  pump() {
    for (let count = 0; this.queue.length > 0; count += 1) {
      if (count > 100000) throw new Error("The fake network does not come to rest.");
      /** @type {() => void} */ (this.queue.shift())();
    }
  }

  /** @returns {(code: string) => Promise<boolean>} The probe for a host session. */
  probe() {
    return async (code) => {
      this.probed.push(code);
      return this.busy.has(code);
    };
  }

  /**
   * @param {string[]} kinds
   * @returns {(options: any) => Promise<FakeHost[]>} The makeHosts function for a host session.
   */
  hostMaker(kinds) {
    return async ({ code, token, onIdTaken }) => {
      this.made.push(code);
      return kinds.map((kind) => new FakeHost(this, kind, code, token, onIdTaken));
    };
  }

  /**
   * Makes the phone ends of the links of one phone page.
   * @param {string[]} kinds
   * @param {string} code
   * @param {string} name
   * @returns {FakePhoneLink[]}
   */
  phoneLinks(kinds, code, name) {
    return kinds.map((kind) => new FakePhoneLink(this, kind, code, name));
  }

  /**
   * @param {string} kind
   * @returns {FakeHost | undefined} The host end of this kind that is in use.
   */
  host(kind) {
    return this.hosts.find((other) => other.kind === kind);
  }

  /**
   * @param {string} kind
   * @param {string} name The name of the phone page.
   * @returns {FakeHostLink | undefined} The host end of the link of the page.
   */
  hostLink(kind, name) {
    const host = this.host(kind);
    return host ? host.links.get(name) : undefined;
  }

  /** Breaks a link. The two ends are "connecting" until the test mends the link. */
  cut(phoneLink) {
    phoneLink.isCut = true;
    const other = phoneLink.other;
    if (phoneLink.state === "open") phoneLink.setState("connecting");
    if (other && other.state === "open") other.setState("connecting");
  }

  /** Repairs a link that the test cut. */
  mend(phoneLink) {
    phoneLink.isCut = false;
    phoneLink.connect();
  }
}

/**
 * @typedef {Object} FakePhone
 * @property {string} name The name of the phone page.
 * @property {import("../site/js/net/session-types.js").PlayerSession} session
 * @property {FakeStorage} storage
 * @property {FakePhoneLink[]} links
 * @property {any[]} views All views that the session gave to the page.
 * @property {any[]} statuses All states that the session gave to the page.
 * @property {() => void} wake Tells the session that the page is visible again.
 * @property {() => string} state The current state of the session.
 */

/**
 * A room for a test: one host session and phone sessions, with one clock and one fake network.
 */
export class World {
  /** @param {{ kinds?: string[], codes?: string[] }} [options] */
  constructor(options = {}) {
    this.clock = new FakeClock();
    this.net = new FakeNet();
    this.storage = new FakeStorage();
    /** The kinds of link of the room, in the order in which the host starts them. */
    this.kinds = options.kinds || ["relay"];
    /** The room codes that the host gets, one after the other. */
    this.codes = options.codes || ["BCDF", "GHJK", "LMNP", "QRST"];
    this.ids = 0;
    /** @type {any} */
    this.host = null;
    /** @type {any[]} */
    this.effects = [];
    /** @type {any[]} */
    this.screens = [];
    /** @type {FakePhone[]} */
    this.phones = [];
  }

  /** @returns {string} An id that differs from all ids before it, also in its first characters. */
  makeId() {
    this.ids += 1;
    return this.ids.toString(16).padStart(8, "0") + "abcdef012345";
  }

  /** Lets the promises run and delivers all that is on its way. */
  async settle() {
    for (let round = 0; round < 30; round += 1) {
      await Promise.resolve();
      this.net.pump();
    }
  }

  /**
   * Moves the time forward in small steps, and delivers the messages after each step.
   * @param {number} ms
   * @param {number} [step]
   */
  async run(ms, step = 50) {
    for (let done = 0; done < ms; done += step) {
      this.clock.advance(Math.min(step, ms - done));
      this.net.pump();
      await Promise.resolve();
      this.net.pump();
    }
  }

  /**
   * Starts the host session without a wait for its promise.
   * @param {Object} [extra] Values that replace parts of the session.
   * @returns {Promise<any>}
   */
  startHost(extra = {}) {
    return createHostSession({
      modes: MODES,
      storage: /** @type {any} */ (this.storage),
      clock: this.clock,
      build: "test",
      probe: this.net.probe(),
      makeHosts: this.net.hostMaker(this.kinds),
      makeCode: () => this.codes.shift() || "ZZZZ",
      makeId: () => this.makeId(),
      seed: () => 7,
      ...extra,
    }).then((host) => {
      this.host = host;
      this.effects = [];
      this.screens = [];
      host.onScreen((screen) => this.screens.push(screen));
      // The host page has no audio: it answers each "say" effect immediately.
      host.onEffect((effect) => {
        this.effects.push(effect);
        if (effect.type === "say" && effect.phaseId !== null) {
          host.dispatch({ type: "narrationDone", phaseId: effect.phaseId, played: false });
        }
      });
      return host;
    });
  }

  /**
   * Starts the host session and waits until it is open.
   * @param {Object} [extra]
   * @returns {Promise<any>}
   */
  async openHost(extra = {}) {
    const promise = this.startHost(extra);
    await this.settle();
    return promise;
  }

  /**
   * Starts a phone session.
   * @param {{ name?: string, storage?: FakeStorage, room?: string, kinds?: string[] }} [options]
   * @returns {FakePhone}
   */
  addPhone(options = {}) {
    const name = options.name || "phone" + (this.phones.length + 1);
    const storage = options.storage || new FakeStorage();
    const room = options.room || this.host.room;
    /** @type {any} */
    const phone = { name, storage, links: [], views: [], statuses: [], wake: () => {} };
    phone.session = createPlayerSession({
      room,
      storage: /** @type {any} */ (storage),
      clock: this.clock,
      build: "test",
      makeLinks: async () => {
        phone.links = this.net.phoneLinks(options.kinds || this.kinds, room, name);
        return phone.links;
      },
      onWake: (wake) => {
        phone.wake = wake;
        return () => {};
      },
    });
    phone.session.onView((view) => phone.views.push(view));
    phone.session.onStatus((status) => phone.statuses.push(status));
    phone.state = () => phone.session.status().state;
    this.phones.push(phone);
    return phone;
  }

  /**
   * Starts phone sessions and gives each a seat. Phone number 1 has the name "P1".
   * @param {number} count
   * @returns {Promise<FakePhone[]>}
   */
  async seat(count) {
    const avatars = ["crown", "bolt", "diamond", "star", "flame", "ace", "target", "vinyl", "compass", "shield", "rocket", "trophy"];
    const phones = [];
    for (let index = 0; index < count; index += 1) {
      const phone = this.addPhone();
      await this.settle();
      phone.session.join({ name: "P" + this.phones.length, avatar: avatars[this.phones.length - 1] });
      await this.settle();
      if (phone.state() !== "joined") throw new Error("Phone " + this.phones.length + " got no seat: " + phone.state());
      phones.push(phone);
    }
    return phones;
  }

  /**
   * Starts a show with only the mode "Rapid Fire".
   * @param {number} [questions]
   */
  startShow(questions = 6) {
    this.host.dispatch({
      type: "startShow", modes: ["rapid-fire"], length: "short", lastIsFull: false,
      items: { "rapid-fire": makeItems(questions) },
    });
  }

  /** @returns {any} The state of the engine as the host saved it. Only a test can read it. */
  savedGame() {
    this.host.saveNow();
    return JSON.parse(this.savedRoom().game);
  }

  /** @returns {any} The saved room. */
  savedRoom() {
    return JSON.parse(this.storage.getItem(ROOM_STORAGE_KEY) || "null");
  }

  /**
   * Moves the time forward until the phase of the game has this name.
   * @param {string} name
   * @param {number} [maxMs]
   */
  async runToPhase(name, maxMs = 60000) {
    for (let done = 0; done < maxMs; done += 50) {
      const phase = this.host.screen().game.phase;
      if (phase && phase.name === name) return;
      await this.run(50);
    }
    throw new Error("The game did not come to the phase " + name + ".");
  }
}
