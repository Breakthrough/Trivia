// The relay link: encrypted messages through public MQTT brokers.
//
// This link works when a phone and the host cannot connect directly, for example when the
// phone uses mobile data. It does not use the WebRTC link.
//
// Topics. All topic names start with the opaque topic id of the room (see crypto.js):
//   <id>/h          Phones publish to the host.
//   <id>/p/<name>   The host publishes to the phone page with this name.
//   <id>/a          The host publishes to more than one phone.
// The payload of each publication is a JSON envelope that encryptJson made. The context of
// the encryption is the part of the topic after the id, so a publication cannot move to a
// different topic.
//
// Envelopes. One publication holds a batch of items:
//   From a phone:  { c: name, b: [item, ...] }
//   From the host: { a: [[to, item], ...] }     "to" is the name of a phone, or "*" for all.
// Items from a phone:  ["hi", nonce]         Are you there?
//                      ["m", message]        A message.
//                      ["bye"]               The phone closed the link.
// Items from the host: ["ok", nonce, run]    The answer to "hi".
//                      ["m", message]        A message.
//                      ["who"]               The host does not know this phone.
//                      ["up", run]           To all: the host is ready.
//                      ["bye"]               The host closed the link or the room.
// "run" is a random text that the host page makes when it starts. A new value tells the phone
// that the host page loaded again, and the phone opens its link again.
//
// Rate. The broker broker.emqx.io passes 10 publications in one second from one connection
// and discards the others without a warning (measured). Thus each connection publishes at
// most 8 times in one second. Items that wait go together into the next publication.
//
// Brokers. The host stays connected to all brokers of the list. A phone uses one broker at a
// time. Thus a phone finds the host through each broker that the two can reach. The phone
// goes to the next broker when a broker fails, and when the host does not answer through it.
//
// A broker has no connection between a phone and the host. Thus the phone sends "hi" at
// intervals, and each end calls the other end absent when it hears nothing for some time.

import { decryptJson, encryptJson } from "../shared/crypto.js";
import { Handlers, LINK_AWAY_MS, LINK_DROP_MS, MAX_LINKS, isPeerName, onWake, toWireText, wireBytes } from "./link.js";
import { MqttClient } from "./mqtt-client.js";

/** @typedef {import("./link.js").Link} Link */
/** @typedef {import("./link.js").LinkHost} LinkHost */
/** @typedef {import("./link.js").LinkState} LinkState */
/** @typedef {import("./link.js").StateHandler} StateHandler */
/** @typedef {import("./link.js").MessageHandler} MessageHandler */
/** @typedef {import("./link.js").LogHandler} LogHandler */
/** @typedef {import("../shared/crypto.js").RoomKeys} RoomKeys */

/**
 * The public brokers. Each address must also be in the connect-src list of each page that
 * uses the relay link.
 *
 * The second address is the public broker of HiveMQ. Its documented name is
 * broker.hivemq.com. That name also has IPv6 addresses that did not answer in the tests, and
 * Chromium then needed 4.5 seconds to connect. The name mqtt-dashboard.com is in the same
 * certificate, has only the IPv4 addresses of the same servers, and connected in 1 second.
 */
export const RELAY_BROKERS = ["wss://broker.emqx.io:8084/mqtt", "wss://mqtt-dashboard.com:8884/mqtt"];

/** The shortest time between two publications of one connection. See "Rate" above. */
const PUBLISH_GAP_MS = 125;

/** One publication holds items up to this size. One item that is larger goes alone. */
const BATCH_BYTES = 32000;

// Include the ["m", message] wrapper and separator in the queue's byte
// budget. Host messages also wrap that entry in [peer, entry]. Peer IDs
// are ASCII, while player names, guesses and drawings can contain Unicode.
const MESSAGE_OVERHEAD = 7;
const TARGET_OVERHEAD = 5;

/** An end refuses new messages while more than this size waits for publication. */
const MAX_WAITING_BYTES = 256000;

/** The time between two "hi" items while the link is open. */
const KEEPALIVE_MS = 5000;

/** The time between two "hi" items while the host does not answer. */
const HELLO_RETRY_MS = 1500;

/** The phone goes to the next broker after this number of "hi" items without an answer. */
const HELLOS_PER_BROKER = 3;

/** The shortest time between two "hi" items. */
const HELLO_MIN_MS = 300;

/** The interval of the timer that examines the link. */
const TICK_MS = 500;

/**
 * @typedef {Object} RelayOptions
 * @property {RoomKeys} keys The keys of the room.
 * @property {string[]} [brokers] The brokers. Default: RELAY_BROKERS.
 * @property {LogHandler} [log] Gets lines for a connection log.
 */

/**
 * @typedef {Object} RelayLinkOptions
 * @property {RoomKeys} keys The keys of the room.
 * @property {string} name The name of this phone page, from makePeerName.
 * @property {string[]} [brokers] The brokers. Default: RELAY_BROKERS.
 * @property {LogHandler} [log] Gets lines for a connection log.
 */

/** @returns {string} A random text of 16 hex digits. */
function randomText() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Shows an error that the code did not expect, but lets the link continue.
 * @param {unknown} error
 */
function report(error) {
  setTimeout(() => {
    throw error;
  }, 0);
}

/**
 * Tells if a decrypted value is an item: a list that starts with the type of the item.
 * @param {unknown} value
 * @returns {value is [string, ...unknown[]]}
 */
function isItem(value) {
  return Array.isArray(value) && typeof value[0] === "string";
}

/**
 * Holds the items that wait for publication, and publishes them in batches.
 * @template T
 */
class Outbox {
  /** @param {(batch: T[]) => void} publish Publishes one batch. */
  constructor(publish) {
    this._publish = publish;
    /** @type {{ entry: T, size: number }[]} */
    this._waiting = [];
    this._waitingBytes = 0;
    this._lastAt = -PUBLISH_GAP_MS;
    /** @type {ReturnType<typeof setTimeout> | 0} */
    this._timer = 0;
  }

  /**
   * Adds an entry. The entry goes immediately when the last publication is old enough.
   * @param {T} entry
   * @param {number} size The approximate size of the entry in bytes.
   * @returns {boolean} False when too much waits already.
   */
  add(entry, size) {
    if (this._waitingBytes + size > MAX_WAITING_BYTES) return false;
    this._waiting.push({ entry, size });
    this._waitingBytes += size;
    this._flush();
    return true;
  }

  /** Discards all entries that wait. */
  clear() {
    this._waiting = [];
    this._waitingBytes = 0;
    clearTimeout(this._timer);
    this._timer = 0;
  }

  _flush() {
    if (this._timer || this._waiting.length === 0) return;
    const wait = this._lastAt + PUBLISH_GAP_MS - performance.now();
    if (wait > 0) {
      this._timer = setTimeout(() => {
        this._timer = 0;
        this._flush();
      }, wait);
      return;
    }
    const batch = [];
    let size = 0;
    while (this._waiting.length > 0 && (batch.length === 0 || size + this._waiting[0].size <= BATCH_BYTES)) {
      const next = /** @type {{ entry: T, size: number }} */ (this._waiting.shift());
      batch.push(next.entry);
      size += next.size;
    }
    this._waitingBytes -= size;
    this._lastAt = performance.now();
    this._publish(batch);
    // The entries that stay wait for the next publication.
    this._flush();
  }
}

/**
 * The relay link of a phone.
 * @implements {Link}
 */
class RelayLink {
  /** @param {RelayLinkOptions} options */
  constructor(options) {
    /** @type {"relay"} */
    this.kind = "relay";
    this.peer = "host";
    /** @type {LinkState} */
    this.state = "connecting";
    this._keys = options.keys;
    this._name = options.name;
    this._brokers = options.brokers || RELAY_BROKERS;
    this._log = options.log || (() => {});
    this._toHost = options.keys.topicId + "/h";
    this._toMe = options.keys.topicId + "/p/" + options.name;
    this._toAll = options.keys.topicId + "/a";
    /** @type {MqttClient | null} */
    this._client = null;
    /** @type {Outbox<unknown[]>} */
    this._outbox = new Outbox((items) => this._publish(items));
    /** The "run" text of the host page that answered last. */
    this._hostRun = "";
    /** The nonces of the last "hi" items, with the time of sending. @type {Map<string, number>} */
    this._nonces = new Map();
    this._lastHello = 0;
    this._lastHeard = 0;
    this._unanswered = 0;
    /** @type {ReturnType<typeof setInterval> | 0} */
    this._tick = 0;
    this._stopWake = () => {};
    /** Outgoing and incoming work, each in sequence. */
    this._tx = Promise.resolve();
    this._rx = Promise.resolve();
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
    if (this._client || this.state === "closed") return;
    const client = new MqttClient({ urls: this._brokers, topics: [this._toMe, this._toAll], log: this._log });
    this._client = client;
    client.onState((state, detail) => {
      if (state === "open") {
        this._unanswered = 0;
        this._hello();
        return;
      }
      // Items for a connection that is gone are of no use.
      this._outbox.clear();
      if (this.state === "open") this._setState("connecting", detail);
    });
    client.onMessage((topic, payload) => {
      this._rx = this._rx.then(() => this._receive(topic, payload)).catch(report);
    });
    client.open();
    this._tick = setInterval(() => this._examine(), TICK_MS);
    this._stopWake = onWake(() => {
      client.wake();
      if (this.state === "open") this._helloSoon();
    });
  }

  /**
   * @param {unknown} message
   * @returns {boolean}
   */
  send(message) {
    if (this.state !== "open") return false;
    const text = toWireText(message);
    return text !== null && this._outbox.add(["m", message], wireBytes(text) + MESSAGE_OVERHEAD);
  }

  close() {
    if (this.state === "closed") return;
    const client = this._client;
    const wasOpen = this.state === "open";
    clearInterval(this._tick);
    this._stopWake();
    this._outbox.clear();
    this._setState("closed", "stopped");
    if (!client) return;
    if (wasOpen) this._publish([["bye"]]);
    // The client stops after the last publication went to the socket.
    this._tx = this._tx.then(() => client.close());
  }

  /**
   * Encrypts a batch of items and publishes it to the host. The batches keep their sequence.
   * @param {unknown[][]} items
   */
  _publish(items) {
    const client = this._client;
    this._tx = this._tx
      .then(() => encryptJson(this._keys.key, { c: this._name, b: items }, "h"))
      .then((sealed) => {
        if (client) client.publish(this._toHost, sealed);
      })
      .catch(report);
  }

  /** Sends "hi". The host answers with the same nonce. */
  _hello() {
    const nonce = randomText();
    const now = performance.now();
    this._nonces.set(nonce, now);
    // Keep the newest nonces only.
    for (const old of this._nonces.keys()) {
      if (this._nonces.size <= 4) break;
      this._nonces.delete(old);
    }
    this._lastHello = now;
    this._unanswered += 1;
    this._outbox.add(["hi", nonce], 40);
  }

  /** Sends "hi" now, but not more frequently than HELLO_MIN_MS. */
  _helloSoon() {
    const client = this._client;
    if (!client || client.state !== "open" || this.state === "closed") return;
    if (performance.now() - this._lastHello >= HELLO_MIN_MS) this._hello();
  }

  /** Examines the link at intervals: sends "hi", and finds a host that does not answer. */
  _examine() {
    const client = this._client;
    if (!client || client.state !== "open") return;
    const now = performance.now();
    if (this.state === "open" && now - this._lastHeard > LINK_AWAY_MS) {
      this._setState("connecting", "the host does not answer");
    }
    if (now - this._lastHello < (this.state === "open" ? KEEPALIVE_MS : HELLO_RETRY_MS)) return;
    if (this.state !== "open" && this._unanswered >= HELLOS_PER_BROKER && this._brokers.length > 1) {
      this._unanswered = 0;
      client.nextBroker("the host does not answer through this broker");
      return;
    }
    this._hello();
  }

  /**
   * Decrypts and handles one publication from a broker.
   * @param {string} topic
   * @param {Uint8Array} payload
   */
  async _receive(topic, payload) {
    const context = topic === this._toMe ? "p/" + this._name : topic === this._toAll ? "a" : null;
    if (context === null) return;
    let envelope;
    try {
      envelope = /** @type {any} */ (await decryptJson(this._keys.key, payload, context));
    } catch (error) {
      // The publication is not from this room, or it was changed.
      return;
    }
    if (!envelope || !Array.isArray(envelope.a)) return;
    for (const entry of envelope.a) {
      if (this.state === "closed") return;
      if (!Array.isArray(entry) || !isItem(entry[1])) continue;
      if (entry[0] === this._name || entry[0] === "*") this._handle(entry[1]);
    }
  }

  /**
   * Handles one item from the host.
   * @param {[string, ...unknown[]]} item
   */
  _handle(item) {
    const type = item[0];
    const now = performance.now();
    if (type === "ok" && typeof item[1] === "string" && typeof item[2] === "string") {
      const sentAt = this._nonces.get(item[1]);
      if (sentAt === undefined) return;
      this._lastHeard = now;
      this._unanswered = 0;
      if (item[2] !== this._hostRun && this.state === "open") {
        this._setState("connecting", "the host page started again");
      }
      this._hostRun = item[2];
      if (this.state !== "open") this._setState("open", "the host answered in " + Math.round(now - sentAt) + " ms");
    } else if (type === "m" && this.state === "open") {
      this._lastHeard = now;
      this._messageHandlers.emit(item[1]);
    } else if (type === "up" && typeof item[1] === "string") {
      if (item[1] !== this._hostRun && this.state === "open") {
        this._setState("connecting", "the host page started again");
      }
      this._helloSoon();
    } else if (type === "who") {
      if (this.state === "open") this._setState("connecting", "the host page started again");
      this._helloSoon();
    } else if (type === "bye" && this.state === "open") {
      this._setState("connecting", "the host closed the link");
    }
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
 * The host end of the relay link of one phone.
 * @implements {Link}
 */
class RelayHostLink {
  /**
   * @param {RelayHost} host
   * @param {string} name The name of the phone page.
   */
  constructor(host, name) {
    /** @type {"relay"} */
    this.kind = "relay";
    this.peer = name;
    /** @type {LinkState} */
    this.state = "connecting";
    this._host = host;
    /** The index of the broker that carried the last publication of the phone. */
    this._via = -1;
    this._lastHeard = 0;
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
    if (this.state !== "open") return false;
    const text = toWireText(message);
    return text !== null && this._host._add(this._via, this.peer, ["m", message],
      wireBytes(text) + MESSAGE_OVERHEAD + this.peer.length + TARGET_OVERHEAD);
  }

  close() {
    if (this.state === "closed") return;
    if (this.state === "open") this._host._add(this._via, this.peer, ["bye"], 20);
    this._host._forget(this, "stopped");
  }

  /**
   * @param {LinkState} state
   * @param {string} detail
   */
  _setState(state, detail) {
    if (state === this.state) return;
    this.state = state;
    this._host._log("phone " + this.peer.slice(0, 6) + " " + state + ": " + detail);
    this._stateHandlers.emit(state, detail);
  }
}

/**
 * The host end of the relay.
 * @implements {LinkHost}
 */
class RelayHost {
  /** @param {RelayOptions} options */
  constructor(options) {
    /** @type {"relay"} */
    this.kind = "relay";
    /** @type {LinkState} */
    this.state = "connecting";
    this._keys = options.keys;
    this._brokers = options.brokers || RELAY_BROKERS;
    this._log = options.log || (() => {});
    this._toHost = options.keys.topicId + "/h";
    this._run = randomText();
    /** @type {MqttClient[]} */
    this._clients = [];
    /** One outbox for each broker. An entry is the name of a phone or "*", then the item. @type {Outbox<[string, unknown[]]>[]} */
    this._outboxes = [];
    /** @type {Map<string, RelayHostLink>} */
    this._links = new Map();
    /** @type {ReturnType<typeof setInterval> | 0} */
    this._tick = 0;
    this._stopWake = () => {};
    this._tx = Promise.resolve();
    this._rx = Promise.resolve();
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
    if (this._clients.length || this.state === "closed") return;
    this._clients = this._brokers.map((url, index) => {
      // One client for each broker, so the host listens on all brokers at the same time.
      const client = new MqttClient({ urls: [url], topics: [this._toHost], log: this._log });
      client.onState((state, detail) => this._onClient(index, state, detail));
      client.onMessage((_topic, payload) => {
        this._rx = this._rx.then(() => this._receive(index, payload)).catch(report);
      });
      return client;
    });
    this._outboxes = this._clients.map((_client, index) => new Outbox((batch) => this._publish(index, batch)));
    for (const client of this._clients) client.open();
    this._tick = setInterval(() => this._examine(), TICK_MS * 2);
    this._stopWake = onWake(() => {
      for (const client of this._clients) client.wake();
    });
  }

  close() {
    if (this.state === "closed") return;
    clearInterval(this._tick);
    this._stopWake();
    const clients = this._clients;
    for (const outbox of this._outboxes) outbox.clear();
    clients.forEach((client, index) => {
      if (client.state === "open") this._publish(index, [["*", ["bye"]]]);
    });
    for (const link of Array.from(this._links.values())) this._forget(link, "the host stopped");
    this._setState("closed", "stopped");
    // The clients stop after the last publications went to the sockets.
    this._tx = this._tx.then(() => clients.forEach((client) => client.close()));
  }

  /**
   * Adds an item to the outbox of one broker.
   * @param {number} index The index of the broker.
   * @param {string} to The name of the phone, or "*" for all phones.
   * @param {unknown[]} item
   * @param {number} size The approximate size of the item in bytes.
   * @returns {boolean} False when the host has no connection to the broker, or too much waits.
   */
  _add(index, to, item, size) {
    const client = this._clients[index];
    if (!client || client.state !== "open") return false;
    return this._outboxes[index].add([to, item], size);
  }

  /**
   * Encrypts a batch and publishes it through one broker. A batch for one phone goes to the
   * topic of that phone. All other batches go to the topic for all phones.
   * @param {number} index The index of the broker.
   * @param {[string, unknown[]][]} batch
   */
  _publish(index, batch) {
    const client = this._clients[index];
    const first = batch[0][0];
    const suffix = first !== "*" && batch.every((entry) => entry[0] === first) ? "p/" + first : "a";
    this._tx = this._tx
      .then(() => encryptJson(this._keys.key, { a: batch }, suffix))
      .then((sealed) => {
        client.publish(this._keys.topicId + "/" + suffix, sealed);
      })
      .catch(report);
  }

  /**
   * Handles a change of state of the connection to one broker.
   * @param {number} index
   * @param {LinkState} state
   * @param {string} detail
   */
  _onClient(index, state, detail) {
    if (this.state === "closed") return;
    if (state === "open") {
      // Tell the phones on this broker that the host is ready. They answer with "hi".
      this._add(index, "*", ["up", this._run], 40);
    } else {
      this._outboxes[index].clear();
      for (const link of this._links.values()) {
        if (link._via === index) link._setState("connecting", "the host lost the broker of the phone");
      }
    }
    const open = this._clients.filter((client) => client.state === "open").length;
    this._setState(open > 0 ? "open" : "connecting", open > 0 ? "connected to a broker" : detail);
  }

  /**
   * Decrypts and handles one publication from a phone.
   * @param {number} index The index of the broker that carried the publication.
   * @param {Uint8Array} payload
   */
  async _receive(index, payload) {
    let envelope;
    try {
      envelope = /** @type {any} */ (await decryptJson(this._keys.key, payload, "h"));
    } catch (error) {
      // The publication is not from this room, or it was changed.
      return;
    }
    if (!envelope || !isPeerName(envelope.c) || !Array.isArray(envelope.b)) return;
    for (const item of envelope.b) {
      if (this.state === "closed") return;
      if (isItem(item)) this._handle(index, envelope.c, item);
    }
  }

  /**
   * Handles one item from a phone.
   * @param {number} index The index of the broker that carried the item.
   * @param {string} name The name of the phone page.
   * @param {[string, ...unknown[]]} item
   */
  _handle(index, name, item) {
    const type = item[0];
    let link = this._links.get(name);

    if (type === "hi") {
      const nonce = item[1];
      if (typeof nonce !== "string" || nonce.length > 32) return;
      const isNew = !link;
      if (!link) {
        if (this._links.size >= MAX_LINKS) return;
        link = new RelayHostLink(this, name);
        this._links.set(name, link);
      }
      link._via = index;
      link._lastHeard = performance.now();
      this._add(index, name, ["ok", nonce, this._run], 60);
      if (isNew) {
        // The link is open before the handlers get it, so they see no change of state.
        link.state = "open";
        this._log("phone " + name.slice(0, 6) + " open: a new phone");
        this._linkHandlers.emit(link);
      } else {
        link._setState("open", "the phone is back");
      }
    } else if (type === "m") {
      if (!link) {
        this._add(index, name, ["who"], 20);
        return;
      }
      link._via = index;
      link._lastHeard = performance.now();
      link._setState("open", "the phone is back");
      link._messageHandlers.emit(item[1]);
    } else if (type === "bye" && link) {
      this._forget(link, "the phone closed the link");
    }
  }

  /** Finds the phones that do not answer. */
  _examine() {
    const now = performance.now();
    for (const link of Array.from(this._links.values())) {
      const silent = now - link._lastHeard;
      if (silent > LINK_DROP_MS) this._forget(link, "the phone stayed away");
      else if (silent > LINK_AWAY_MS) link._setState("connecting", "the phone does not answer");
    }
  }

  /**
   * Closes a link and removes it from the list.
   * @param {RelayHostLink} link
   * @param {string} detail
   */
  _forget(link, detail) {
    if (this._links.get(link.peer) === link) this._links.delete(link.peer);
    link._setState("closed", detail);
  }

  /**
   * @param {LinkState} state
   * @param {string} detail
   */
  _setState(state, detail) {
    if (state === this.state) return;
    this.state = state;
    this._log("relay " + state + ": " + detail);
    this._stateHandlers.emit(state, detail);
  }
}

/**
 * Makes the relay link of a phone. Call open() after the handlers are in place.
 * @param {RelayLinkOptions} options
 * @returns {Link}
 */
export function createRelayLink(options) {
  if (!isPeerName(options.name)) throw new Error("The name of the page is not correct.");
  return new RelayLink(options);
}

/**
 * Makes the host end of the relay. Call open() after the handlers are in place.
 * @param {RelayOptions} options
 * @returns {LinkHost}
 */
export function createRelayHost(options) {
  return new RelayHost(options);
}
