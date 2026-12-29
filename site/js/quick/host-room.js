// The logic of the host page of the quick game: the engine loop and the links to the phones.
// There is one place that calls reduce(). It keeps the state, runs the effects, saves the game
// and sends the views to the phones.

import { canJoin, createGame, currentPhaseId, hostView, loadState, reduce, saveState, seatView } from "../game/engine.js";
import { modes } from "../game/modes/index.js";
import { createRelayHost } from "../net/relay-link.js";
import { isAvatarId } from "../shared/avatars.js";
import { addFlag } from "../host/flags.js";
import { cleanName, INTENT_KINDS, isSecret, makeSecret } from "./protocol.js";

export const MODE_ID = "rapid-fire";

/** The mode of the game. */
export const MODE = /** @type {import("../game/types.js").ModeModule} */ (modes.find((module) => module.id === MODE_ID));

const SAVE_KEY = "quick.host";
const USED_KEY = "quick.used";

/** The time between two ticks of the engine. */
const TICK_MS = 250;
/** The host sends each view again after this time, to repair a lost message. */
const REPAIR_MS = 3000;
/** A seat is away when its link is not open for this time. */
const AWAY_GRACE_MS = 3000;
/** The seat id of a phone that has no seat. The engine never has a seat with this id. */
const GUEST_ID = "guest";

/** @returns {number} A random seed for the engine. */
function randomSeed() {
  return crypto.getRandomValues(new Uint32Array(1))[0];
}

/**
 * @param {string} key
 * @returns {any} The JSON value in the storage, or null.
 */
function readJson(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || "null");
  } catch (error) {
    return null;
  }
}

/**
 * @param {string} key
 * @param {any} value
 */
function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    // The browser gives no storage. The game continues without it.
  }
}

/**
 * @template T
 * @param {T[]} list
 * @returns {T[]} A new list in a random order.
 */
function shuffled(list) {
  const result = list.slice();
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/**
 * Reads the game that this browser saved for the room.
 * @param {string} code The room code.
 * @returns {{ state: any, seats: [string, string][], answerAcks: [string, any][], settings: any } | null}
 */
export function readSavedRoom(code) {
  const saved = readJson(SAVE_KEY);
  if (!saved || saved.code !== code || typeof saved.state !== "string") return null;
  const state = loadState(saved.state, modes);
  if (!state || state.room !== code) return null;
  const answerAcks = Array.isArray(saved.answerAcks) ? saved.answerAcks.filter((pair) =>
    Array.isArray(pair) && typeof pair[0] === "string" && pair[1]?.phaseId === currentPhaseId(state)
      && Number.isSafeInteger(pair[1].i) && pair[1].i > 0) : [];
  return { state, seats: Array.isArray(saved.seats) ? saved.seats : [], settings: saved.settings, answerAcks };
}

export class HostRoom {
  /**
   * @param {Object} options
   * @param {import("../shared/crypto.js").RoomKeys} options.keys
   * @param {any[]} options.items The items of the trivia pack.
   * @param {ReturnType<typeof import("../host/audio-director.js").createAudioDirector>} options.audio
   * @param {{ tone: string, length: import("../game/types.js").Length }} options.settings
   * @param {ReturnType<typeof readSavedRoom>} [options.saved] A saved game of the room.
   * @param {() => void} options.onChange The screen must show the new state.
   * @param {() => void} options.onFlag A question went into the list of flagged questions.
   */
  constructor({ keys, items, settings, saved, audio, onChange, onFlag }) {
    this.audio = audio;
    this.code = keys.code;
    this.settings = settings;
    this.items = items;
    this.onChange = onChange;
    this.onFlag = onFlag;
    this.state = saved ? saved.state : createGame(keys.code, randomSeed());
    /** The secret of each phone and its seat id. @type {Map<string, string>} */
    this.seatIds = new Map(saved ? saved.seats : []);
    /** One entry for each link of a phone. @type {Set<any>} */
    this.peers = new Set();
    /** The link entry that owns each seat. @type {Map<string, any>} */
    this.owners = new Map();
    // Keep the newest tap across a phone's link reconnects, scoped to a seat and phase.
    this.answerAcks = new Map(saved?.answerAcks);
    this.relayOpen = false;
    this.lastTick = performance.now();
    if (!saved) this.apply({ type: "setTone", tone: settings.tone });

    // A loaded game is paused. Only a game in play waits for the button "Continue".
    if (this.state.paused && this.state.stage !== "playing") this.apply({ type: "resume" });

    this.relay = createRelayHost({ keys, log: (text) => console.debug(text) });
    this.relay.onState((state) => {
      this.relayOpen = state === "open";
      this.onChange();
    });
    this.relay.onLink((link) => this.addLink(link));
    this.relay.open();

    this.timer = setInterval(() => this.afterEvents(this.advance()), TICK_MS);
    this.repair = setInterval(() => this.sendViews(true), REPAIR_MS);
    this.save();
  }

  /** @returns {import("../game/types.js").HostView} */
  view() {
    return hostView(this.state, modes);
  }

  /** @returns {number} The number of connected seats. */
  connectedCount() {
    return this.state.seats.filter((seat) => seat.connected).length;
  }

  // ---- The engine loop ---------------------------------------------------------------------

  /**
   * Gives the time that passed to the engine.
   * @returns {any[]} The effects.
   */
  advance() {
    const now = performance.now();
    const ms = now - this.lastTick;
    this.lastTick = now;
    return this.apply({ type: "tick", ms });
  }

  /**
   * @param {any} event
   * @returns {any[]} The effects.
   */
  apply(event) {
    const result = reduce(this.state, event, modes);
    this.state = result.state;
    return result.effects;
  }

  /**
   * Does one event. The engine gets the time first.
   * @param {any} event
   */
  dispatch(event) {
    if (this.closed) return;
    this.afterEvents([...this.advance(), ...this.apply(event)]);
  }

  /** @param {any[]} effects */
  afterEvents(effects) {
    for (const effect of effects) this.runEffect(effect);
    this.save();
    this.onChange();
    this.sendViews(false);
  }

  /** @param {any} effect */
  runEffect(effect) {
    this.audio.handle(effect);
    if (effect.type === "flagItem") {
      this.flag(effect);
    } else if (effect.type === "request" && effect.name === "startShow") {
      queueMicrotask(() => this.startGame());
    }
  }

  /** @param {any} effect */
  flag(effect) {
    const item = this.items.find((other) => other.id === effect.itemId);
    try {
      addFlag({
        pack: effect.pack,
        itemId: effect.itemId,
        modeId: effect.modeId,
        reason: effect.reason,
        at: new Date().toISOString(),
        tone: this.state.tone,
        text: item ? item.q : "",
      });
    } catch (error) {
      console.warn("The list of flagged questions cannot be saved.", error);
    }
    this.onFlag();
  }

  save() {
    if (this.closed) return;
    writeJson(SAVE_KEY, {
      code: this.code,
      settings: this.settings,
      seats: Array.from(this.seatIds),
      answerAcks: Array.from(this.answerAcks).filter(([, ack]) => ack.phaseId === currentPhaseId(this.state)),
      state: saveState(this.state),
    });
  }

  // ---- The commands of the host ------------------------------------------------------------

  /** Starts the game with the settings of the host. It works in the lobby and after a game. */
  startGame() {
    const used = readJson(USED_KEY) || [];
    // The engine takes the first items that fit the tone. Items that were not used come first.
    const items = shuffled(this.items).sort((a, b) => used.indexOf(a.id) - used.indexOf(b.id));
    this.dispatch({ type: "setTone", tone: this.settings.tone });
    this.dispatch({ type: "startShow", answerGrace: true, modes: [MODE_ID], length: this.settings.length, lastIsFull: false, items: { [MODE_ID]: items } });
    if (!this.state.mode) return;
    const taken = this.state.mode.items.map((item) => item.id);
    writeJson(USED_KEY, [...used.filter((id) => !taken.includes(id)), ...taken]);
  }

  pause() {
    this.dispatch({ type: "pause", phaseId: currentPhaseId(this.state) });
  }

  resume() {
    this.audio.unlock();
    this.dispatch({ type: "resume", phaseId: currentPhaseId(this.state) });
  }

  /** @param {string} seatId */
  removeSeat(seatId) {
    const owner = this.owners.get(seatId);
    if (owner) {
      clearTimeout(owner.awayTimer);
      owner.seatId = owner.secret = owner.lastKey = null;
    }
    this.owners.delete(seatId);
    this.answerAcks.delete(seatId);
    // A saved seat can be removed before its phone has reconnected.
    for (const [secret, id] of this.seatIds) {
      if (id === seatId) this.seatIds.delete(secret);
    }
    this.dispatch({ type: "seatLeft", seatId });
    if (owner?.link.state === "open") owner.link.send({ t: "refused", reason: "removed" });
  }

  /** Goes back to the lobby with the same players. */
  newGame() {
    const old = this.state;
    // The phase count continues, so an old message of a phone cannot fit a new phase.
    let next = { ...createGame(old.room, randomSeed()), tone: old.tone, phaseCount: old.phaseCount + 1 };
    for (const seat of old.seats) {
      next = reduce(next, { type: "seatJoined", seat: { id: seat.id, name: seat.name, avatar: seat.avatar } }, modes).state;
      if (!seat.connected) next = reduce(next, { type: "seatStatus", seatId: seat.id, connected: false }, modes).state;
    }
    if (old.leadId) next = reduce(next, { type: "setLead", seatId: old.leadId }, modes).state;
    this.state = next;
    this.lastTick = performance.now();
    this.afterEvents([{ type: "stopVoice" }]);
  }

  // ---- The links to the phones -------------------------------------------------------------

  /** @param {import("../net/link.js").Link} link */
  addLink(link) {
    const peer = { link, secret: null, seatId: null, lastKey: null, awayTimer: 0 };
    this.peers.add(peer);
    link.onMessage((message) => this.receive(peer, message));
    link.onState((state) => this.linkState(peer, state));
    // The phone needs the players of the room before it joins, to show the free avatars.
    this.sendView(peer, true);
  }

  /** @returns {boolean} True when this link holds its seat. */
  owns(peer) {
    return peer.seatId !== null && this.owners.get(peer.seatId) === peer;
  }

  linkState(peer, state) {
    clearTimeout(peer.awayTimer);
    if (state === "open") {
      if (this.owns(peer)) this.setConnected(peer.seatId, true);
      this.sendView(peer, true);
      return;
    }
    if (state === "closed") this.peers.delete(peer);
    if (!this.owns(peer)) return;
    peer.awayTimer = setTimeout(() => {
      if (this.owns(peer) && peer.link.state !== "open") this.setConnected(peer.seatId, false);
    }, AWAY_GRACE_MS);
  }

  setConnected(seatId, connected) {
    const seat = this.state.seats.find((other) => other.id === seatId);
    if (seat && seat.connected !== connected) this.dispatch({ type: "seatStatus", seatId, connected });
  }

  /** Examines each message of a phone before it uses it. */
  receive(peer, message) {
    if (this.closed || !message || typeof message !== "object") return;
    if (message.t === "join") this.join(peer, message);
    else if (message.t === "intent") this.intent(peer, message);
    else if (message.t === "leave" && this.owns(peer) && message.seat === peer.secret) this.removeSeat(peer.seatId);
  }

  join(peer, message) {
    const name = cleanName(message.name);
    if (!isSecret(message.seat) || !isAvatarId(message.avatar)) return;
    if (!name) {
      peer.link.send({ t: "refused", reason: "name" });
      return;
    }
    const saved = this.seatIds.get(message.seat);
    if (message.reclaim && (!saved || !this.state.seats.some(seat => seat.id === saved))) {
      peer.link.send({ t: "refused", reason: "removed" });
      return;
    }
    const seatId = saved || "p" + makeSecret().slice(0, 12);

    // The link holds the seat before the event, so the view that the event sends is for this seat.
    if (peer.seatId && peer.seatId !== seatId && this.owns(peer)) {
      const left = peer.seatId;
      this.owners.delete(left);
      this.setConnected(left, false);
    }
    const before = this.owners.get(seatId);
    if (before && before !== peer) {
      clearTimeout(before.awayTimer);
      before.seatId = before.secret = before.lastKey = null;
    }
    peer.secret = message.seat;
    peer.seatId = seatId;
    this.owners.set(seatId, peer);

    this.dispatch({ type: "seatJoined", seat: { id: seatId, name, avatar: message.avatar } });

    if (!this.state.seats.some((seat) => seat.id === seatId)) {
      this.owners.delete(seatId);
      peer.secret = peer.seatId = peer.lastKey = null;
      peer.link.send({ t: "refused", reason: this.refusal(message.avatar) });
      this.sendView(peer, true);
      return;
    }
    this.seatIds.set(message.seat, seatId);
    this.save();
    this.sendView(peer, true);
  }

  /** @returns {string} The reason why the engine did not add a seat. */
  refusal(avatar) {
    if (this.state.stage === "playing") return "playing";
    if (!canJoin(this.state)) return "full";
    return this.state.seats.some((seat) => seat.avatar === avatar) ? "avatar" : "name";
  }

  intent(peer, message) {
    if (!this.owns(peer) || message.seat !== peer.secret) return;
    if (!Number.isInteger(message.phaseId) || !INTENT_KINDS.includes(message.kind)) return;
    let value = null;
    if (message.kind === "answer") {
      if (!Number.isInteger(message.value) || message.value < 0 || message.value > 3) return;
      const ack = this.answerAcks.get(peer.seatId);
      const last = ack?.phaseId === message.phaseId ? ack.i : 0;
      if (message.i !== undefined && (!Number.isSafeInteger(message.i) || message.i <= 0)) return;
      if (last && (!message.i || message.i <= last)) {
        this.sendView(peer, true);
        return;
      }
      if (message.i && message.phaseId === currentPhaseId(this.state)
          && !this.state.paused && this.state.phase?.name === "input") {
        this.answerAcks.set(peer.seatId, { phaseId: message.phaseId, i: message.i });
      }
      value = message.value;
    }
    this.setConnected(peer.seatId, true);
    const before = peer.lastKey;
    this.dispatch({ type: "intent", seatId: peer.seatId, phaseId: message.phaseId, kind: message.kind, value });
    // A phone that sends an input again did not get the view. Send the view again.
    if (peer.lastKey === before) this.sendView(peer, true);
  }

  // ---- The views ---------------------------------------------------------------------------

  /**
   * Sends the view to one phone, when it changed or when "force" is true. The time that is left
   * changes with each tick, so it does not count as a change.
   */
  sendView(peer, force) {
    if (peer.link.state !== "open") return;
    const view = seatView(this.state, modes, this.owns(peer) ? peer.seatId : GUEST_ID);
    const ack = this.answerAcks.get(peer.seatId);
    const answerAck = ack?.phaseId === view.phaseId ? ack.i : 0;
    // A shortened clock after the last first pick matters even on phones that
    // already answered. Publish the cut once without sending every timer tick.
    const key = JSON.stringify({ view, answerAck }, (name, value) =>
      name === "remainingMs" ? value !== null && value <= 3000 : value);
    if (!force && key === peer.lastKey) return;
    if (peer.link.send({ t: "view", view, answerAck })) peer.lastKey = key;
  }

  /** @param {boolean} force */
  sendViews(force) {
    // The links batch the messages of one step into few publications.
    for (const peer of this.peers) this.sendView(peer, force);
  }

  close() {
    this.closed = true;
    this.audio.handle({ type: "stopVoice" });
    clearInterval(this.timer);
    clearInterval(this.repair);
    this.relay.close();
  }
}
