import { browserStorage } from "../shared/storage.js";
// A session for development, for the tests and for screenshots.
//
// It has the interface of the real session (see net/session-types.js): openHostRoom() for the
// host page and joinRoom() for the phone page. It uses no network. The real game engine and bot
// players run in this page. A page uses this file when its address has the parameter "demo=1".
//
// More parameters of the address:
//   bots=N       The number of bot players: 0 to 10 on the host page (default 5), 0 to 9 on the
//                phone page (default 4).
//   names=long   The bots have names of 16 characters.
//   seed=N       The seed of the game and of the bots. A run with a seed is the same each time.
//   speed=N      The clock of the game runs N times faster.
//   lead=0       Phone page: the player of this page is not the lead.
//   mode=bluff   Phone page: choose a game id, or "mix" for a rotation.
//   lineup=bluff,music-year,rapid-fire&cycles=2   Phone page: Mix order and turns per game.
//   sim=X        Act out a state. Host page: "second-tab". Phone page: "noroom", "full",
//                "locked", "version", "name" or "avatar".
//
// A test can drive the fake through the object window.__demo.

import { loadShowItems } from "../game/content.js";
import { createGame, currentPhaseId, hostView, loadState, reduce, saveState, seatView, MAX_SEATS } from "../game/engine.js";
import { modes } from "../game/modes/index.js";
import { OP, packPoint } from "../game/modes/draw.js";
import { randomSource } from "../game/random.js";
import { cycles, defaultLineup, games, validLineup } from "../game/show-options.js";
import { AVATARS, isAvatarId } from "../shared/avatars.js";
import { CODE_LETTERS, CODE_LENGTH, makeRoomCode } from "../shared/codes.js";
import { LIMITS, cleanText } from "../shared/protocol.js";
import { syncAnchor } from "../ui/clock.js";

/** @typedef {import("../game/types.js").Effect} Effect */
/** @typedef {import("../game/types.js").GameEvent} GameEvent */
/** @typedef {import("../game/types.js").GameState} GameState */
/** @typedef {import("../net/session-types.js").HostCommand} HostCommand */
/** @typedef {import("../net/session-types.js").HostScreen} HostScreen */
/** @typedef {import("../net/session-types.js").HostSession} HostSession */
/** @typedef {import("../net/session-types.js").PlayerSession} PlayerSession */
/** @typedef {import("../net/session-types.js").PlayerStatus} PlayerStatus */

const HOST_KEY = "studio-live:demo:host-room:v1";

/** The time of one tick of the game clock. */
const TICK_MS = 100;

/** The seat id of the player of the phone page. */
const MY_SEAT = "demo-me";

const SHORT_NAMES = ["Maya", "Leo", "Sofia", "Jonas", "Aiko", "Omar", "Nina", "Tariq", "Elsa", "Ravi"];

/** Names of 16 characters, which is the longest name. Two of them use the widest letters. */
const LONG_NAMES = [
  "Captain Quizzard", "The Quizzly Bear", "WWWWWWWWWWWWWWWW", "Maximus Overkill", "Sir Answersalot!",
  "Princess Trivia!", "Quiz Khalifa III", "Les Quizerables!", "Alexandria Jones", "Bartholomew Wong",
];

/**
 * Reads the parameters of the address of the page.
 * @returns {{ bots: number | null, long: boolean, seed: number | null, speed: number, lead: boolean, sim: string }}
 */
function readParams() {
  const params = new URLSearchParams(location.search);
  /** @param {string} name */
  const number = (name) => {
    const value = Number(params.get(name));
    return params.has(name) && Number.isFinite(value) ? value : null;
  };
  return {
    bots: number("bots"),
    long: params.get("names") === "long",
    seed: number("seed"),
    speed: Math.min(60, Math.max(0, number("speed") === null ? 1 : /** @type {number} */ (number("speed")))),
    lead: params.get("lead") !== "0",
    sim: params.get("sim") || "",
  };
}

/** A phone-only demo has no host page to choose the show. */
function phoneShow() {
  const params = new URLSearchParams(location.search);
  const mode = params.get("mode");
  if (mode !== "mix") return { modeIds: [games.includes(mode) ? mode : "rapid-fire"] };
  const lineup = params.get("lineup");
  const order = validLineup(lineup) && lineup.includes(",") ? lineup : defaultLineup;
  const count = Number(params.get("cycles"));
  return { modeIds: order.split(","), cycles: cycles.includes(count) ? count : 2 };
}

/**
 * @param {number | null} seed The seed from the address, or null.
 * @returns {number} The seed of the game.
 */
function makeSeed(seed) {
  return seed === null ? crypto.getRandomValues(new Uint32Array(1))[0] : seed >>> 0;
}

/**
 * @param {number | null} seed
 * @returns {string} A random room code, or a code that comes from the seed.
 */
function demoRoomCode(seed) {
  if (seed === null) return makeRoomCode();
  const random = randomSource(seed).random;
  let code = "";
  while (code.length < CODE_LENGTH) code += CODE_LETTERS[Math.floor(random() * CODE_LETTERS.length)];
  return code;
}

/**
 * The game of the fake session: the state of the engine, the clock and the bots.
 * @param {Object} options
 * @param {GameState} options.state     The first state.
 * @param {number} options.seed         The seed of the bots.
 * @param {number} options.speed        The speed of the clock.
 * @param {number} options.firstAnswerMs  A bot does not answer before this time of the timer.
 */
function createCore(options) {
  let state = options.state;
  let speed = options.speed;
  let stopped = false;
  const random = randomSource((options.seed ^ 0x9e3779b9) >>> 0).random;
  /** @type {Set<(effect: Effect) => void>} */
  const effectHandlers = new Set();
  /** @type {Set<() => void>} */
  const changeHandlers = new Set();
  /** The plan of each bot for the current question. @type {Map<string, { skill: number, phaseId: number, atMs: number, option: number | null }>} */
  const bots = new Map();

  /**
   * Does one event of the engine. Calls the handlers of the effects and of the change.
   * @param {GameEvent} event
   * @returns {boolean} True when the state changed.
   */
  function apply(event) {
    if (stopped) return false;
    const result = reduce(state, event.type === "startShow" ? { answerGrace: true, ...event } : event, modes);
    const changed = result.state !== state;
    state = result.state;
    for (const effect of result.effects) effectHandlers.forEach((handler) => handler(effect));
    if (changed) changeHandlers.forEach((handler) => handler());
    return changed;
  }

  /**
   * @param {string} seatId
   * @param {string} kind
   * @param {unknown} value
   * @returns {boolean}
   */
  function intent(seatId, kind, value) {
    return apply({ type: "intent", seatId, phaseId: currentPhaseId(state), kind, value });
  }

  /**
   * Adds a bot player to the game.
   * @param {number} index  The number of the bot, from 0.
   * @param {boolean} long  True for a name of 16 characters.
   * @returns {boolean} True when the game accepted the seat.
   */
  function addBot(index, long) {
    const free = AVATARS.filter((avatar) => !state.seats.some((seat) => seat.avatar === avatar.id));
    if (free.length === 0) return false;
    const id = "bot-" + index;
    const name = (long ? LONG_NAMES : SHORT_NAMES)[index % 10];
    const avatar = free[(index * 5) % free.length].id;
    const joined = apply({ type: "seatJoined", seat: { id, name, avatar } });
    if (joined) bots.set(id, { skill: 0.45 + 0.4 * random(), phaseId: -1, atMs: 0, option: null });
    return joined;
  }

  /** Lets the bots of a loaded game play again. */
  function adoptBots() {
    for (const seat of state.seats) {
      if (seat.id.startsWith("bot-")) bots.set(seat.id, { skill: 0.45 + 0.4 * random(), phaseId: -1, atMs: 0, option: null });
    }
  }

  /** Bots use their own ballots. Open Book replies come from the pack's examples. */
  function partyBots(phase) {
    if (!["write", "pick", "consent", "answers", "forge", "guess", "draw"].includes(phase.name)) return;
    for (const [index, seat] of state.seats.entries()) {
      const bot = bots.get(seat.id);
      if (!bot || !seat.connected || phase.elapsedMs < options.firstAnswerMs + index * 500) continue;
      const view = seatView(state, modes, seat.id).mode.view;
      if (phase.name === "write" && !view.submitted) {
        intent(seat.id, "write", "A secret plan involving " + (index + 1) + " ducks");
      } else if (view.canPick && !view.pick && view.options.length) {
        const answer = view.options[Math.floor(random() * view.options.length)];
        intent(seat.id, "pick", { id: answer.id, double: random() < 0.3 });
      } else if (phase.name === "consent" && view.consent === null) {
        intent(seat.id, "consent", true);
      } else if (phase.name === "answers" && view.consent && !view.submitted) {
        const { order, batchStart, batchEnd } = state.mode.data;
        const answers = order.slice(batchStart, batchEnd).map((i) => {
          const choices = state.mode.items[i].decoys;
          return choices[index % choices.length];
        });
        intent(seat.id, "submit", { answers });
      } else if (phase.name === "forge" && view.role === "guesser" && view.consent && !view.forged) {
        const choices = state.mode.items[state.mode.data.order[state.mode.data.index]].decoys;
        intent(seat.id, "forge", choices[index % choices.length]);
      } else if (view.canGuess && !view.locked && view.options.length) {
        intent(seat.id, "guess", { id: view.options[Math.floor(random() * view.options.length)].id });
      } else if (phase.name === "draw" && view.role === "draw" && !view.ack) {
        // A sample sketch gets the demo past the blank page and opens the guesses.
        const points = Array.from({ length: 61 }, (_, i) => {
          const angle = i * Math.PI / 30;
          const radius = 85 + 24 * Math.cos((3 + index % 4) * angle);
          return packPoint(150 + radius * Math.cos(angle), 150 + radius * Math.sin(angle));
        });
        intent(seat.id, "ink", { s: 0, o: [[OP.begin, ...points]] });
      } else if (phase.name === "draw" && view.role === "guess" && view.open && view.answer === null) {
        intent(seat.id, "answer", Math.floor(random() * view.choices.length));
      }
    }
  }

  /** Lets each bot answer at its time. */
  function runBots() {
    const phase = state.phase;
    if (state.stage !== "playing" || state.paused || !phase || !state.mode || phase.remainingMs === 0) return;
    if (state.mode.id !== "rapid-fire" && state.mode.id !== "music-year") return partyBots(phase);
    const data = state.mode.data;
    if (phase.name === "input" || phase.name === "identify") {
      const identifying = phase.name === "identify";
      const correct = identifying ? state.mode.items[data.playlist[data.index]].songCorrect : data.correct;
      for (const seat of state.seats) {
        const bot = bots.get(seat.id);
        if (!bot || !seat.connected || Object.prototype.hasOwnProperty.call(identifying ? data.songAnswers : data.answers, seat.id)) continue;
        if (bot.phaseId !== phase.id) {
          const wrong = (correct + 1 + Math.floor(random() * 3)) % 4;
          bot.phaseId = phase.id;
          bot.atMs = options.firstAnswerMs + random() * 6000;
          // A bot sometimes gives no answer.
          bot.option = random() < 0.06 ? null : random() < bot.skill ? correct : wrong;
        }
        if (bot.option !== null && phase.elapsedMs >= bot.atMs) intent(seat.id, "answer", bot.option);
      }
    }
  }

  let last = performance.now();
  let waiting = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    // A page that the browser stopped for a time does not run the lost time at once.
    waiting += Math.min(1000, now - last) * speed;
    last = now;
    for (let steps = 0; waiting >= TICK_MS && steps < 100; steps++) {
      waiting -= TICK_MS;
      apply({ type: "tick", ms: TICK_MS });
      runBots();
    }
    if (waiting >= TICK_MS) waiting = 0;
  }, 50);

  return {
    apply,
    intent,
    addBot,
    adoptBots,
    /** @returns {GameState} */
    state: () => state,
    /** @param {string} seatId */
    isBot: (seatId) => bots.has(seatId),
    /** @param {string} seatId */
    removeBot: (seatId) => bots.delete(seatId),
    /** @param {number} value */
    setSpeed: (value) => {
      speed = Math.min(60, Math.max(0, Number(value) || 0));
    },
    /** @param {(effect: Effect) => void} handler */
    onEffect: (handler) => {
      effectHandlers.add(handler);
      return () => effectHandlers.delete(handler);
    },
    /** @param {() => void} handler */
    onChange: (handler) => {
      changeHandlers.add(handler);
      return () => changeHandlers.delete(handler);
    },
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}

/**
 * Reads the saved room of the fake host.
 * @param {Storage} storage
 * @returns {GameState | null}
 */
function loadSaved(storage) {
  try {
    const text = storage.getItem(HOST_KEY);
    return text ? loadState(text, modes) : null;
  } catch (error) {
    return null;
  }
}

/**
 * Tells if this browser has a saved room of the fake host, and does not open the room.
 * @param {Storage} [storage]
 * @returns {{ room: string } | null}
 */
export function savedHostRoom(storage = browserStorage()) {
  const saved = loadSaved(storage);
  return saved ? { room: saved.room } : null;
}

/**
 * Opens the room of the fake host: the saved room after a reload, or a new room with bots.
 * @param {import("../net/session-types.js").HostRoomOptions} [options]
 * @returns {Promise<HostSession>}
 */
export async function openHostRoom(options = /** @type {any} */ ({})) {
  const params = readParams();
  if (params.sim === "second-tab") {
    throw Object.assign(new Error("A different tab of this browser is the host already."), { code: "second-tab" });
  }
  const storage = options.storage || browserStorage();
  if (options.fresh) storage?.removeItem(HOST_KEY);
  const saved = options.fresh ? null : loadSaved(storage);
  const seed = makeSeed(params.seed);
  const core = createCore({
    state: saved || createGame(demoRoomCode(params.seed), seed),
    seed,
    speed: params.speed,
    firstAnswerMs: 1500,
  });
  const room = core.state().room;
  const resumed = saved !== null;
  const wanted = Math.min(MAX_SEATS, Math.max(0, params.bots === null ? 5 : Math.round(params.bots)));
  let locked = false;
  let closed = false;
  let botCount = 0;
  /** @type {Set<(screen: HostScreen) => void>} */
  const screenHandlers = new Set();

  /** @returns {HostScreen} */
  const makeScreen = () => {
    const state = core.state();
    return {
      room,
      resumed,
      locked,
      links: [{ kind: "rtc", state: "open" }, { kind: "relay", state: "open" }],
      // The bots with an odd number act as phones that use the relay.
      seats: state.seats.map((seat, index) => ({
        seatId: seat.id,
        rtc: !seat.connected ? "connecting" : index % 2 === 0 ? "open" : null,
        relay: !seat.connected ? "connecting" : index % 2 === 0 ? null : "open",
      })),
      game: hostView(state, modes),
    };
  };
  let screen = makeScreen();
  let saveTimer = 0;
  const save = () => {
    saveTimer = 0;
    if (!closed) storage?.setItem(HOST_KEY, saveState(core.state()));
  };
  const emit = () => {
    screen = makeScreen();
    // The storage gets the state at most two times each second.
    if (!saveTimer) saveTimer = window.setTimeout(save, 500);
    screenHandlers.forEach((handler) => handler(screen));
  };
  core.onChange(emit);
  save();

  /** @type {number[]} */
  const timers = [];
  if (resumed) {
    // The phones of a loaded game connect again one after the other.
    core.adoptBots();
    core.state().seats.forEach((seat, index) => {
      timers.push(window.setTimeout(() => core.apply({ type: "seatStatus", seatId: seat.id, connected: true }), 900 + 500 * index));
    });
  } else {
    // The bots join one after the other while the room is open.
    timers.push(window.setInterval(() => {
      if (botCount >= wanted || locked || core.state().stage !== "lobby") return;
      core.addBot(botCount, params.long);
      botCount++;
    }, 300));
  }

  /** @type {HostSession} */
  const session = {
    room,
    screen: () => screen,
    onScreen: (handler) => {
      screenHandlers.add(handler);
      return () => screenHandlers.delete(handler);
    },
    dispatch: (/** @type {HostCommand} */ command) => {
      if (closed || !command || typeof command !== "object") return;
      if (command.type === "kick") {
        core.removeBot(command.seatId);
        core.apply({ type: "seatLeft", seatId: command.seatId });
      } else if (command.type === "lock") {
        locked = Boolean(command.locked);
        emit();
      } else if (!["seatJoined", "seatLeft", "seatStatus", "intent", "tick"].includes(command.type)) {
        core.apply(command);
      }
    },
    onEffect: core.onEffect,
    close: (closeOptions) => {
      closed = true;
      timers.forEach((id) => {
        clearTimeout(id);
        clearInterval(id);
      });
      clearTimeout(saveTimer);
      core.stop();
      if (closeOptions && closeOptions.forget) storage?.removeItem(HOST_KEY);
      else storage?.setItem(HOST_KEY, saveState(core.state()));
    },
  };

  /** @type {any} */ (window).__demo = {
    state: core.state,
    setSpeed: core.setSpeed,
    /** Makes the seat of a bot away or connected. */
    setAway: (/** @type {number} */ index, /** @type {boolean} */ away) => {
      const seat = core.state().seats[index];
      if (seat) core.apply({ type: "seatStatus", seatId: seat.id, connected: !away });
    },
  };
  return session;
}

/** The refusals that the fake phone session has acted out in this page. */
const acted = new Set();

/**
 * Starts the fake session of a phone. There is no host page: this page also does the work of
 * the host, with bots as the other players.
 * @param {{ room: string, storage?: Storage }} options
 * @returns {PlayerSession}
 */
export function joinRoom(options) {
  const params = readParams();
  const seed = makeSeed(params.seed);
  const core = createCore({ state: createGame(options.room, seed), seed, speed: params.speed, firstAnswerMs: 2600 });
  const wanted = Math.min(MAX_SEATS - 1, Math.max(0, params.bots === null ? 4 : Math.round(params.bots)));
  for (let index = 0; index < wanted; index++) core.addBot(index, params.long);

  /** @type {PlayerStatus} */
  let status = { state: "connecting", links: { rtc: "connecting", relay: "connecting" } };
  /** @type {import("../game/types.js").SeatView | null} */
  let view = null;
  let viewKey = "";
  let anchor = null;
  let left = false;
  /** @type {Set<(status: PlayerStatus) => void>} */
  const statusHandlers = new Set();
  /** @type {Set<(view: import("../game/types.js").SeatView) => void>} */
  const viewHandlers = new Set();

  /** @param {PlayerStatus} next */
  const setStatus = (next) => {
    if (left) return;
    status = next;
    statusHandlers.forEach((handler) => handler(status));
  };
  /** Send a timer correction when the vote window shortens or the demo clock runs faster. */
  const sendView = () => {
    if (left || status.state === "connecting" || status.state === "away" || status.state === "closed") return;
    const next = seatView(core.state(), modes, MY_SEAT);
    const key = JSON.stringify(next, (name, value) => (name === "remainingMs" ? undefined : value));
    const nextAnchor = syncAnchor(anchor, next.phase, next.paused, performance.now());
    if (key === viewKey && anchor === nextAnchor) return;
    anchor = nextAnchor;
    viewKey = key;
    view = next;
    viewHandlers.forEach((handler) => handler(next));
  };
  core.onChange(sendView);

  // The work of the host page: no voice clips, and the items of the show.
  core.onEffect((effect) => {
    if (effect.type === "say" && typeof effect.phaseId === "number") {
      const phaseId = effect.phaseId;
      queueMicrotask(() => core.apply({ type: "narrationDone", phaseId, played: false }));
    }
    if (effect.type === "request" && effect.name === "startShow") {
      const tone = core.state().tone;
      const { modeIds, cycles } = phoneShow();
      loadShowItems({ modeIds, modes, tone, length: "full", cycles, storage: options.storage }).then(
        (items) => core.apply({ type: "startShow", modes: modeIds, length: "full", lastIsFull: false, cycles, items }),
        (error) => console.warn("The demo could not start the game: " + error.message),
      );
    }
  });

  const open = { rtc: /** @type {const} */ ("open"), relay: null };
  if (params.sim !== "noroom") {
    window.setTimeout(() => {
      setStatus({ state: "ready", links: open });
      sendView();
    }, 500);
  }

  /** @type {any} */ (window).__demo = {
    state: core.state,
    setSpeed: core.setSpeed,
    /** Gives the position of the right answer. Only a test must know it. */
    rightOption: () => {
      const mode = core.state().mode;
      return mode ? mode.data.correct : null;
    },
    /** Acts out a phone that lost the host, or that found the host again. */
    setAway: (/** @type {boolean} */ away) => {
      core.apply({ type: "seatStatus", seatId: MY_SEAT, connected: !away });
      setStatus(away ? { state: "away", links: { rtc: "connecting", relay: "connecting" } } : { state: "joined", links: open });
      if (!away) sendView();
    },
    /** Acts out a host that removes the seat of this phone. */
    kick: () => {
      core.apply({ type: "seatLeft", seatId: MY_SEAT });
      setStatus({ state: "closed", reason: "kicked", links: { rtc: "closed", relay: null } });
    },
    /** Acts out a host that closes the room. */
    closeRoom: () => setStatus({ state: "closed", reason: "closed", links: { rtc: "closed", relay: null } }),
  };

  return {
    room: options.room,
    status: () => status,
    onStatus: (handler) => {
      statusHandlers.add(handler);
      return () => statusHandlers.delete(handler);
    },
    view: () => view,
    onView: (handler) => {
      viewHandlers.add(handler);
      return () => viewHandlers.delete(handler);
    },
    join: (player) => {
      if (left || (status.state !== "ready" && status.state !== "refused")) return;
      const state = core.state();
      const name = cleanText(player && player.name, LIMITS.name);
      /** @param {string} reason */
      const refuse = (reason) => setStatus({ state: "refused", reason, links: open });
      if (["full", "locked", "version"].includes(params.sim)) return refuse(params.sim);
      if (["name", "avatar"].includes(params.sim) && !acted.has(params.sim)) {
        acted.add(params.sim);
        return refuse(params.sim);
      }
      if (name === "") return refuse("name");
      if (!isAvatarId(player.avatar) || state.seats.some((seat) => seat.avatar === player.avatar)) return refuse("avatar");
      if (state.seats.length >= MAX_SEATS) return refuse("full");
      // During a game, the engine does not accept a new seat. The page asks again later.
      if (!core.apply({ type: "seatJoined", seat: { id: MY_SEAT, name, avatar: player.avatar } })) return;
      if (params.lead) core.apply({ type: "setLead", seatId: MY_SEAT });
      setStatus({ state: "joined", links: open });
      sendView();
    },
    intent: (kind, value) => {
      if (left || status.state !== "joined") return false;
      core.intent(MY_SEAT, kind, value);
      return true;
    },
    leave: async () => {
      left = true;
      core.stop();
    },
  };
}
