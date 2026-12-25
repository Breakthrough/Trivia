// A minimal MQTT 3.1.1 client over a secure WebSocket.
//
// The client does only what the relay link needs:
// - CONNECT with a clean session, and CONNACK.
// - SUBSCRIBE at QoS 0 to a fixed list of topics, and SUBACK.
// - PUBLISH at QoS 0 in the two directions. The client never sets the retain flag, and it
//   ignores each message that has the retain flag.
// - PINGREQ and PINGRESP to keep the connection and to find a dead connection.
// - DISCONNECT.
// The client connects again by itself. It waits longer after each failure, and it goes to the
// next broker of its list after a failure.

import { Handlers, backoffMs } from "./link.js";

/** @typedef {import("./link.js").LinkState} LinkState */
/** @typedef {import("./link.js").StateHandler} StateHandler */
/** @typedef {import("./link.js").LogHandler} LogHandler */

/**
 * @typedef {Object} MqttOptions
 * @property {string[]} urls The brokers, as wss: addresses. The client uses one at a time.
 * @property {string[]} topics The topics to subscribe to. No wildcards are necessary.
 * @property {LogHandler} [log] Gets lines for a connection log.
 * @property {number} [keepAliveSeconds] The keep-alive time that the broker gets. Default 30.
 * @property {number} [connectTimeoutMs] The time limit for one try to connect. Default 8000.
 * @property {number} [maxPayloadBytes] The largest payload to publish. Default 65536.
 * @property {number} [maxPacketBytes] The largest packet to accept. Default 262144.
 */

/**
 * @callback PublishHandler
 * @param {string} topic The topic of the message.
 * @param {Uint8Array} payload The payload. The handler owns the bytes.
 * @returns {void}
 */

// Packet types with their fixed flags, as the first byte of a packet.
const CONNECT = 0x10;
const CONNACK = 0x20;
const PUBLISH = 0x30;
const SUBSCRIBE = 0x82;
const SUBACK = 0x90;
const PINGREQ = 0xc0;
const PINGRESP = 0xd0;
const DISCONNECT = 0xe0;

/** The largest value of the "remaining length" field of MQTT. */
const MAX_REMAINING_LENGTH = 268435455;

/** The time before the first new try. */
const RETRY_FIRST_MS = 300;

/** The longest time between two tries. */
const RETRY_MAX_MS = 8000;

/** A connection that stays open for this time counts as good. Then the failure count starts again. */
const STABLE_MS = 10000;

/** The time limit for the answer to a ping. */
const PING_ANSWER_MS = 4000;

/** The client refuses to publish while the socket holds more unsent bytes than this. */
const MAX_BUFFERED_BYTES = 1048576;

/** The packet identifier of the one SUBSCRIBE packet of a connection. */
const SUBSCRIBE_ID = 1;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Encodes the "remaining length" field: 7 bits in each byte, and the top bit tells that
 * one more byte follows.
 * @param {number} length
 * @returns {number[]} One to four bytes.
 */
export function encodeLength(length) {
  if (!Number.isInteger(length) || length < 0 || length > MAX_REMAINING_LENGTH) {
    throw new RangeError("The packet is too large for MQTT.");
  }
  const bytes = [];
  do {
    let byte = length % 128;
    length = Math.floor(length / 128);
    if (length > 0) byte |= 0x80;
    bytes.push(byte);
  } while (length > 0);
  return bytes;
}

/**
 * Encodes a text field: two bytes of length, then the UTF-8 text.
 * @param {string} text
 * @returns {Uint8Array}
 */
function encodeText(text) {
  const utf8 = encoder.encode(text);
  if (utf8.length > 65535) throw new RangeError("The text is too long for MQTT.");
  const out = new Uint8Array(2 + utf8.length);
  out[0] = utf8.length >> 8;
  out[1] = utf8.length & 0xff;
  out.set(utf8, 2);
  return out;
}

/**
 * Builds one packet from its first byte and the parts after the fixed header.
 * @param {number} head The first byte.
 * @param {Uint8Array[]} parts
 * @returns {Uint8Array}
 */
export function buildPacket(head, parts) {
  let size = 0;
  for (const part of parts) size += part.length;
  const length = encodeLength(size);
  const out = new Uint8Array(1 + length.length + size);
  out[0] = head;
  out.set(length, 1);
  let offset = 1 + length.length;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/**
 * Cuts a stream of bytes into MQTT packets. One WebSocket frame can hold a part of a packet,
 * one packet or many packets.
 */
export class PacketReader {
  /** @param {number} maxPacketBytes The largest "remaining length" to accept. */
  constructor(maxPacketBytes) {
    this._max = maxPacketBytes;
    this._buffer = new Uint8Array(1024);
    this._used = 0;
  }

  /**
   * Adds bytes and returns the packets that are complete.
   * @param {Uint8Array} chunk
   * @returns {{ head: number, body: Uint8Array }[]} For each packet: the first byte, and a
   *   copy of the bytes after the fixed header.
   * @throws {Error} When the stream is not correct MQTT, or a packet is too large.
   */
  push(chunk) {
    if (this._used + chunk.length > this._buffer.length) {
      const larger = new Uint8Array(Math.max(this._buffer.length * 2, this._used + chunk.length));
      larger.set(this._buffer.subarray(0, this._used));
      this._buffer = larger;
    }
    this._buffer.set(chunk, this._used);
    this._used += chunk.length;

    const packets = [];
    let start = 0;
    for (;;) {
      // Read the "remaining length" field, which starts at the second byte.
      let length = 0;
      let factor = 1;
      let offset = start + 1;
      let complete = false;
      while (offset < this._used) {
        const byte = this._buffer[offset++];
        length += (byte & 0x7f) * factor;
        factor *= 128;
        if ((byte & 0x80) === 0) {
          complete = true;
          break;
        }
        if (offset - start > 4) throw new Error("The length field of a packet is not correct.");
      }
      if (!complete) break;
      if (length > this._max) throw new Error("A packet from the broker is too large.");
      if (offset + length > this._used) break;
      packets.push({ head: this._buffer[start], body: this._buffer.slice(offset, offset + length) });
      start = offset + length;
    }
    // Move the bytes of an incomplete packet to the start of the buffer.
    this._buffer.copyWithin(0, start, this._used);
    this._used -= start;
    return packets;
  }
}

/**
 * Makes a client identifier that all brokers accept: at most 23 letters and digits.
 * @returns {string}
 */
function makeClientId() {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return "sl" + Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Returns the host name of a broker address, for the log.
 * @param {string} url
 * @returns {string}
 */
function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch (error) {
    return url;
  }
}

/** The data of one try to connect. Events of an old try are ignored. */
class Attempt {
  /**
   * @param {WebSocket} socket
   * @param {string} url
   * @param {number} maxPacketBytes
   */
  constructor(socket, url, maxPacketBytes) {
    this.socket = socket;
    this.url = url;
    this.reader = new PacketReader(maxPacketBytes);
    this.startedAt = performance.now();
    this.openedAt = 0;
    /** The time of the ping that has no answer yet, or 0. */
    this.pingSentAt = 0;
    /** @type {ReturnType<typeof setTimeout> | 0} */
    this.timer = 0;
    /** @type {ReturnType<typeof setInterval> | 0} */
    this.pingTimer = 0;
  }
}

export class MqttClient {
  /** @param {MqttOptions} options */
  constructor(options) {
    if (!options.urls.length) throw new Error("The client needs one broker or more.");
    this._urls = options.urls.slice();
    this._topics = options.topics.slice();
    this._log = options.log || (() => {});
    this._keepAliveSeconds = options.keepAliveSeconds || 30;
    this._connectTimeoutMs = options.connectTimeoutMs || 8000;
    this._maxPayloadBytes = options.maxPayloadBytes || 65536;
    this._maxPacketBytes = options.maxPacketBytes || 262144;
    this._clientId = makeClientId();

    /** @type {LinkState} */
    this.state = "connecting";
    this._started = false;
    this._index = 0;
    this._failures = 0;
    /** @type {Attempt | null} */
    this._attempt = null;
    /** @type {ReturnType<typeof setTimeout> | 0} */
    this._retryTimer = 0;
    /** @type {Handlers<StateHandler>} */
    this._stateHandlers = new Handlers();
    /** @type {Handlers<PublishHandler>} */
    this._messageHandlers = new Handlers();
  }

  /** The address of the broker that the client uses or tries now. */
  get url() {
    return this._urls[this._index];
  }

  /**
   * Adds a handler for changes of state. The state is "open" after the broker accepted the
   * connection and all topics.
   * @param {StateHandler} handler
   * @returns {() => void} A function that removes the handler.
   */
  onState(handler) {
    return this._stateHandlers.add(handler);
  }

  /**
   * Adds a handler for the messages of the topics.
   * @param {PublishHandler} handler
   * @returns {() => void} A function that removes the handler.
   */
  onMessage(handler) {
    return this._messageHandlers.add(handler);
  }

  /** Starts the client. */
  open() {
    if (this._started || this.state === "closed") return;
    this._started = true;
    this._connect();
  }

  /**
   * Publishes a message at QoS 0 without the retain flag.
   * @param {string} topic
   * @param {Uint8Array} payload
   * @returns {boolean} False when the client is not open, the payload is too large, or the
   *   socket holds too much unsent data.
   */
  publish(topic, payload) {
    const attempt = this._attempt;
    if (this.state !== "open" || !attempt) return false;
    if (payload.length > this._maxPayloadBytes) return false;
    if (attempt.socket.bufferedAmount > MAX_BUFFERED_BYTES) return false;
    return this._send(attempt, buildPacket(PUBLISH, [encodeText(topic), payload]));
  }

  /**
   * Goes to the next broker of the list immediately. The relay link calls this when the
   * broker works but the other end does not answer through it. A list of one broker stays
   * as it is.
   * @param {string} reason A text for the log.
   */
  nextBroker(reason) {
    if (!this._started || this.state === "closed" || this._urls.length < 2) return;
    this._release();
    clearTimeout(this._retryTimer);
    this._retryTimer = 0;
    this._index = (this._index + 1) % this._urls.length;
    this._setState("connecting", reason);
    this._connect();
  }

  /**
   * Tells the client that the page is visible again or that the network is back.
   * The client tries to connect immediately, or it examines an open connection with a ping.
   */
  wake() {
    if (!this._started || this.state === "closed") return;
    if (this._retryTimer) {
      clearTimeout(this._retryTimer);
      this._retryTimer = 0;
      this._connect();
      return;
    }
    const attempt = this._attempt;
    if (this.state === "open" && attempt) this._ping(attempt);
  }

  /**
   * Sends a ping, if no ping waits for its answer. The connection fails when the broker
   * sends nothing before the time limit. The browser gives a frame only when the frame is
   * complete. Thus a very large frame on a slow line can exceed the time limit. The relay
   * link keeps its publishes small, so this does not occur there.
   * @param {Attempt} attempt
   */
  _ping(attempt) {
    if (attempt.pingSentAt) return;
    attempt.pingSentAt = performance.now();
    this._send(attempt, buildPacket(PINGREQ, []));
    clearTimeout(attempt.timer);
    attempt.timer = setTimeout(() => {
      if (attempt.pingSentAt) this._fail(attempt, "no answer to a ping");
    }, PING_ANSWER_MS);
  }

  /** Stops the client. The state becomes "closed". */
  close() {
    if (this.state === "closed") return;
    const attempt = this._attempt;
    if (attempt && this.state === "open") this._send(attempt, buildPacket(DISCONNECT, []));
    this._release();
    clearTimeout(this._retryTimer);
    this._retryTimer = 0;
    this._setState("closed", "stopped");
  }

  /** Starts one try to connect to the current broker. */
  _connect() {
    const url = this.url;
    let socket;
    try {
      socket = new WebSocket(url, "mqtt");
    } catch (error) {
      this._log(hostOf(url) + ": cannot start a connection: " + String(error));
      this._retryLater("cannot start a connection", false);
      return;
    }
    socket.binaryType = "arraybuffer";
    const attempt = new Attempt(socket, url, this._maxPacketBytes);
    this._attempt = attempt;
    attempt.timer = setTimeout(() => this._fail(attempt, "no answer in time"), this._connectTimeoutMs);

    socket.onopen = () => {
      if (attempt !== this._attempt) return;
      // Flags 0x02: a clean session, no will, no user name and no password.
      const keepAlive = new Uint8Array([this._keepAliveSeconds >> 8, this._keepAliveSeconds & 0xff]);
      const parts = [encodeText("MQTT"), new Uint8Array([4, 0x02]), keepAlive, encodeText(this._clientId)];
      this._send(attempt, buildPacket(CONNECT, parts));
    };
    socket.onmessage = (event) => {
      if (attempt !== this._attempt) return;
      if (!(event.data instanceof ArrayBuffer)) {
        this._fail(attempt, "the broker sent text");
        return;
      }
      // Each frame shows that the connection is alive, also a part of a large packet.
      attempt.pingSentAt = 0;
      let packets;
      try {
        packets = attempt.reader.push(new Uint8Array(event.data));
      } catch (error) {
        this._fail(attempt, error instanceof Error ? error.message : String(error));
        return;
      }
      for (const packet of packets) {
        if (attempt !== this._attempt) return;
        this._onPacket(attempt, packet.head, packet.body);
      }
    };
    socket.onclose = (event) => {
      this._fail(attempt, "the connection closed (" + event.code + ")");
    };
    // An error event has no details. A close event follows it.
    socket.onerror = () => {};
  }

  /**
   * Handles one packet from the broker.
   * @param {Attempt} attempt
   * @param {number} head
   * @param {Uint8Array} body
   */
  _onPacket(attempt, head, body) {
    const type = head & 0xf0;

    if (type === CONNACK) {
      if (body.length !== 2 || body[1] !== 0) {
        this._fail(attempt, "the broker refused the connection (" + body[1] + ")");
      } else if (this._topics.length === 0) {
        this._opened(attempt);
      } else {
        // The byte 0 after each topic asks for QoS 0.
        const parts = [new Uint8Array([SUBSCRIBE_ID >> 8, SUBSCRIBE_ID & 0xff])];
        for (const topic of this._topics) parts.push(encodeText(topic), new Uint8Array([0]));
        this._send(attempt, buildPacket(SUBSCRIBE, parts));
      }
      return;
    }
    if (type === SUBACK) {
      const id = (body[0] << 8) | body[1];
      const codes = Array.from(body.subarray(2));
      // The code 0x80 tells that the broker refused the topic.
      if (id !== SUBSCRIBE_ID || codes.length !== this._topics.length || codes.some((code) => code > 2)) {
        this._fail(attempt, "the broker refused a topic");
      } else if (!attempt.openedAt) {
        this._opened(attempt);
      }
      return;
    }
    if (!attempt.openedAt) {
      this._fail(attempt, "the broker sent an unexpected packet");
      return;
    }
    if (type === PUBLISH) {
      const retain = (head & 0x01) !== 0;
      const qos = (head >> 1) & 0x03;
      if (body.length < 2) return;
      const topicEnd = 2 + ((body[0] << 8) | body[1]);
      // A packet above QoS 0 has a packet identifier of two bytes after the topic.
      const payloadStart = topicEnd + (qos > 0 ? 2 : 0);
      if (payloadStart > body.length) return;
      // A retained message is old. This application never makes one.
      if (retain) return;
      const topic = decoder.decode(body.subarray(2, topicEnd));
      this._messageHandlers.emit(topic, body.subarray(payloadStart));
    }
    // PINGRESP needs no more work. The client ignores all other packet types.
  }

  /**
   * The broker accepted the connection and the topics.
   * @param {Attempt} attempt
   */
  _opened(attempt) {
    clearTimeout(attempt.timer);
    attempt.openedAt = performance.now();
    // Half of the keep-alive time between pings keeps the broker satisfied when one ping is late.
    attempt.pingTimer = setInterval(() => this._ping(attempt), this._keepAliveSeconds * 500);
    const ms = Math.round(attempt.openedAt - attempt.startedAt);
    this._setState("open", hostOf(attempt.url) + ": connected in " + ms + " ms");
  }

  /**
   * Sends one packet as one binary WebSocket message.
   * @param {Attempt} attempt
   * @param {Uint8Array} packet
   * @returns {boolean} False when the socket did not accept the packet.
   */
  _send(attempt, packet) {
    if (attempt.socket.readyState !== WebSocket.OPEN) return false;
    try {
      attempt.socket.send(packet);
      return true;
    } catch (error) {
      return false;
    }
  }

  /**
   * Ends a try or a connection that failed, and plans the next try.
   * @param {Attempt} attempt
   * @param {string} reason
   */
  _fail(attempt, reason) {
    if (attempt !== this._attempt) return;
    const wasStable = attempt.openedAt > 0 && performance.now() - attempt.openedAt >= STABLE_MS;
    this._release();
    this._retryLater(hostOf(attempt.url) + ": " + reason, wasStable);
  }

  /** Lets go of the current socket and its timers. */
  _release() {
    const attempt = this._attempt;
    if (!attempt) return;
    this._attempt = null;
    clearTimeout(attempt.timer);
    clearInterval(attempt.pingTimer);
    const socket = attempt.socket;
    socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
    try {
      socket.close();
    } catch (error) {
      // The socket is closed already.
    }
  }

  /**
   * Plans the next try.
   * @param {string} reason A text for the log.
   * @param {boolean} wasStable True when a good connection was lost. Then the client tries
   *   the same broker one time before it goes to the next broker.
   */
  _retryLater(reason, wasStable) {
    if (this.state === "closed") return;
    if (wasStable) {
      this._failures = 0;
    } else {
      this._failures += 1;
      this._index = (this._index + 1) % this._urls.length;
    }
    // All brokers of the list get one try before the time becomes longer.
    const rounds = Math.floor(this._failures / this._urls.length);
    const wait = backoffMs(rounds, RETRY_FIRST_MS, RETRY_MAX_MS);
    this._setState("connecting", reason + ", next try in " + (wait / 1000).toFixed(1) + " s");
    clearTimeout(this._retryTimer);
    this._retryTimer = setTimeout(() => {
      this._retryTimer = 0;
      this._connect();
    }, wait);
  }

  /**
   * @param {LinkState} state
   * @param {string} detail
   */
  _setState(state, detail) {
    const changed = state !== this.state;
    this.state = state;
    this._log(detail);
    if (changed) this._stateHandlers.emit(state, detail);
  }
}
