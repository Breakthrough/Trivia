// The game engine. It is a pure reducer: reduce(state, event, modes) gives a new state and a list
// of effects, and it never changes its input. It does not read the clock, does not use Math.random
// and does not touch the page or the network. types.js has the contract. docs/rules.md has the rules.

import { cleanText } from "../shared/plain-text.js";
import { scorePacing } from "./score-pacing.js";
import { SCORES_PHASE } from "./phases.js";
import { mixes } from "./music-mixes.js";
import { WRITE_MS, clearBluffTurn } from "./modes/bluff.js";
import { games, cycles, longLengths, mixTotals, trackCounts, validLineup } from "./show-options.js";
import { randomSource } from "./random.js";
import { addPoints, modeWeight, ranks, weighted } from "./scoring.js";

/** @typedef {import("./types.js").Actions} Actions */
/** @typedef {import("./types.js").Effect} Effect */
/** @typedef {import("./types.js").GameEvent} GameEvent */
/** @typedef {import("./types.js").GameState} GameState */
/** @typedef {import("./types.js").HostView} HostView */
/** @typedef {import("./types.js").ModeContext} ModeContext */
/** @typedef {import("./types.js").ModeEvent} ModeEvent */
/** @typedef {import("./types.js").ModeModule} ModeModule */
/** @typedef {import("./types.js").ModeStep} ModeStep */
/** @typedef {import("./types.js").Phase} Phase */
/** @typedef {import("./types.js").PhaseSpec} PhaseSpec */
/** @typedef {import("./types.js").Seat} Seat */
/** @typedef {import("./types.js").SeatInfo} SeatInfo */
/** @typedef {import("./types.js").SeatView} SeatView */
/** @typedef {import("./types.js").Tone} Tone */

/** The version of the structure of the game state. */
export const SCHEMA = 2;

/** A game has 2 to 10 players. */
export const MIN_SEATS = 2;
export const MAX_SEATS = 10;

/** The longest id of a seat. */
export const MAX_SEAT_ID_LENGTH = 64;

/** The longest name of a player, in characters. The messages of the phones have the same limit. */
export const MAX_NAME_LENGTH = 16;

/** An avatar id is a part of a clip id, so it has only lower case letters, digits and "-". */
const AVATAR_ID = /^[a-z0-9-]{1,32}$/;

/** A phase waits no longer than this time for a voice clip. */
export const NARRATION_CAP_MS = 30000;

// The host keeps a vote open briefly after phones lock at zero. This time
// never changes the countdown that a player sees.
export const ANSWER_GRACE_MS = 1000;
const LAST_PICK_MS = 3000;
const PICK_PHASES = new Set(["input", "identify", "draw", "pick", "guess"]);
// Text submissions have the same delivery window. They are private locks,
// not editable picks, so do not lengthen the all-submitted countdown.
const WRITING_PHASES = new Set(["write", "answers", "forge"]);
const DELIVERY_PHASES = new Set([...PICK_PHASES, ...WRITING_PHASES]);

/** The kinds of intent that only the lead seat can send. */
export const LEAD = Object.freeze({
  start: "lead:start",
  settings: "lead:settings",
  pause: "lead:pause",
  resume: "lead:resume",
  skipQuestion: "lead:skipQuestion",
  skipMode: "lead:skipMode",
  nextMode: "lead:nextMode",
  flagItem: "lead:flagItem",
});

/** The clip ids of the announcer lines that the engine starts. */
export const SHOW_LINES = Object.freeze({
  lastMode: "show/last-mode",
  between: "show/between",
  final: "show/final",
  winner: "show/winner",
  tie: "show/tie",
});

/**
 * The tone tags of the items that each tone of the game can show. The tag of an item is the lowest
 * rating that can show the item. A rated game is not in the list: it shows all items.
 * @type {Map<string, string[]>}
 */
const ITEM_TONES = new Map([
  ["family", ["family"]],
  ["cheeky", ["family", "mild"]],
]);

/** The events of the host that can carry a phase id. See the type GameEvent. */
const GUARDED_EVENTS = new Set(["pause", "resume", "skipQuestion", "skipMode", "nextMode", "flagItem"]);

/** The event that the engine does for each kind of lead intent. */
const LEAD_EVENTS = new Map([
  [LEAD.pause, "pause"],
  [LEAD.resume, "resume"],
  [LEAD.skipQuestion, "skipQuestion"],
  [LEAD.skipMode, "skipMode"],
  [LEAD.nextMode, "nextMode"],
  [LEAD.flagItem, "flagItem"],
]);

/**
 * Makes the first state of a game. The stage is "lobby" and the tone is "family" (All ages).
 * @param {string} room The room code.
 * @param {number} seed The first state of the random source. The host page gets it from the browser.
 * @returns {GameState}
 */
export function createGame(room, seed) {
  return {
    schema: SCHEMA,
    room: String(room),
    tone: "family",
    stage: "lobby",
    seats: [],
    leadId: null,
    paused: false,
    held: false,
    seed: Number(seed) >>> 0,
    show: null,
    mode: null,
    phase: null,
    phaseCount: 0,
    queue: {},
  };
}

/**
 * Does one event. It gives the new state and the effects for the host page.
 * When the event is not possible in this state, it gives the same state object and no effects.
 * @param {GameState} state
 * @param {GameEvent} event
 * @param {ModeModule[]} modes The list of mode modules, from modes/index.js.
 * @returns {{ state: GameState, effects: Effect[] }}
 */
export function reduce(state, event, modes) {
  /** @type {Effect[]} */
  const effects = [];
  const next = handle(state, event, modes, effects);
  return { state: next || state, effects };
}

/**
 * Sends the event to its handler. A handler gives null when it ignores the event.
 * @param {GameState} state
 * @param {GameEvent} event
 * @param {ModeModule[]} modes
 * @param {Effect[]} effects The handler adds its effects to this list.
 * @returns {GameState | null}
 */
function handle(state, event, modes, effects) {
  if (event && GUARDED_EVENTS.has(event.type)) {
    // A second click on a button of the host screen comes with the id of the phase that has ended.
    // An event without the id, or with the id null, has no such check.
    const phaseId = /** @type {{ phaseId?: number | null }} */ (event).phaseId;
    if (phaseId !== undefined && phaseId !== null && phaseId !== currentPhaseId(state)) return null;
  }
  switch (event && event.type) {
    case "seatJoined":
      return seatJoined(state, event, modes, effects);
    case "seatLeft":
      return seatLeft(state, event, modes, effects);
    case "seatStatus":
      return seatStatus(state, event, modes, effects);
    case "setLead":
      return setLead(state, event);
    case "setTone":
      return setTone(state, event);
    case "setSettings":
      return setSettings(state, event.settings);
    case "startShow":
      return startShow(state, event, modes, effects);
    case "nextMode":
      return nextMode(state, modes, effects);
    case "intent":
      return intent(state, event, modes, effects);
    case "tick":
      return tick(state, event, modes, effects);
    case "narrationDone":
      return narrationDone(state, event, modes, effects);
    case "clipReady":
    case "clipFailed": {
      // Playback callbacks are asynchronous. A phase id is mandatory, even on the host.
      if (state.paused || !state.mode || !state.phase || event.phaseId !== state.phase.id) return null;
      // A late player callback cannot discard votes after the phones have locked.
      if (picksLocked(state.phase)) return null;
      if (!findMode(modes, state.mode.id)?.acceptsMedia) return null;
      const status = event.type === "clipReady" ? "ready" : "failed";
      return callMode(state, modes, { type: "media", status }, effects);
    }
    case "pause":
      return pause(state, effects, event.hold === true);
    case "resume":
      return resume(state, modes, effects);
    case "skipQuestion":
      return skipQuestion(state, modes, effects);
    case "skipMode":
      return skipMode(state, modes, effects);
    case "flagItem":
      return flagItem(state, modes, effects);
    case "endShow":
      return endShow(state, effects);
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Seats, the lead and the tone
// ---------------------------------------------------------------------------------------------

/**
 * Tells if the text can be the id of a seat. Modes use the id as a key of plain objects, so the id
 * must not be the name of a property that all objects have.
 * @param {any} id
 * @returns {boolean}
 */
function isSeatId(id) {
  return typeof id === "string" && id.length > 0 && id.length <= MAX_SEAT_ID_LENGTH && !(id in Object.prototype);
}

/**
 * Cleans the name of a player. It removes control characters and the characters that change the
 * direction of text, makes each group of spaces one space, and cuts the name to 16 characters.
 * @param {any} name
 * @returns {string} The clean name. It is empty when the name is not text or has nothing to show.
 */
export function cleanName(name) {
  return cleanText(name, MAX_NAME_LENGTH);
}

/**
 * @param {any} avatar
 * @returns {boolean} True when the value can be the id of an avatar.
 */
function isAvatarId(avatar) {
  return typeof avatar === "string" && AVATAR_ID.test(avatar);
}

/**
 * @param {GameState} state
 * @param {any} id
 * @returns {Seat | null}
 */
function findSeat(state, id) {
  return state.seats.find((seat) => seat.id === id) || null;
}

/**
 * @param {GameState} state
 * @returns {number} The number of connected seats.
 */
function countConnected(state) {
  return state.seats.filter((seat) => seat.connected).length;
}

/**
 * Tells if the game accepts a new seat now: not during a mode, and not with 10 seats.
 * @param {GameState} state
 * @returns {boolean}
 */
export function canJoin(state) {
  return state.stage !== "playing" && state.seats.length < MAX_SEATS;
}

/**
 * Tells the mode that the seats changed. While the game is paused, the mode gets this after the pause.
 * @param {GameState} state
 * @param {ModeModule[]} modes
 * @param {Effect[]} effects
 * @returns {GameState}
 */
function notifySeats(state, modes, effects) {
  if (state.stage !== "playing" || state.paused || !state.mode) return state;
  return callMode(state, modes, { type: "seatsChanged" }, effects);
}

/**
 * @param {GameState} state
 * @param {Extract<GameEvent, { type: "seatJoined" }>} event
 * @param {ModeModule[]} modes
 * @param {Effect[]} effects
 * @returns {GameState | null}
 */
function seatJoined(state, event, modes, effects) {
  const joined = event.seat;
  if (!joined || !isSeatId(joined.id)) return null;
  // The name and the avatar come from a phone. The big screen shows the name, and the avatar is a
  // part of a clip id.
  const cleaned = cleanName(joined.name);
  const hasName = cleaned !== "";
  const avatarIsFree = isAvatarId(joined.avatar) && !state.seats.some((seat) => seat.id !== joined.id && seat.avatar === joined.avatar);
  const open = state.stage !== "playing";
  const known = findSeat(state, joined.id);

  if (!known) {
    if (!canJoin(state) || !hasName || !avatarIsFree) return null;
    const seat = { id: joined.id, name: cleaned, avatar: joined.avatar, score: 0, connected: true };
    return { ...state, seats: [...state.seats, seat], leadId: state.leadId === null ? seat.id : state.leadId };
  }

  // A seat that the game has comes back. It can change its name and its avatar when no mode runs.
  const name = open && hasName ? cleaned : known.name;
  const avatar = open && avatarIsFree ? joined.avatar : known.avatar;
  if (known.connected && name === known.name && avatar === known.avatar) return null;
  const seats = state.seats.map((seat) => (seat === known ? { ...seat, name, avatar, connected: true } : seat));
  return notifySeats({ ...state, seats }, modes, effects);
}

/**
 * @param {GameState} state
 * @param {Extract<GameEvent, { type: "seatLeft" }>} event
 * @param {ModeModule[]} modes
 * @param {Effect[]} effects
 * @returns {GameState | null}
 */
function seatLeft(state, event, modes, effects) {
  if (!findSeat(state, event.seatId)) return null;
  const seats = state.seats.filter((seat) => seat.id !== event.seatId);
  let leadId = state.leadId;
  if (leadId === event.seatId) {
    const other = seats.find((seat) => seat.connected) || seats[0];
    leadId = other ? other.id : null;
  }
  const next = { ...state, seats, leadId };
  if (state.parked) {
    // Permanent removal also withdraws a player's future private replies.
    // An ordinary connection loss keeps them for that player's return.
    next.parked = { ...state.parked };
    for (const [id, held] of Object.entries(state.parked)) {
      next.parked[id] = { ...held, mode: betweenTurns(held.mode, modes, seats) };
    }
  }
  return notifySeats(next, modes, effects);
}

/**
 * @param {GameState} state
 * @param {Extract<GameEvent, { type: "seatStatus" }>} event
 * @param {ModeModule[]} modes
 * @param {Effect[]} effects
 * @returns {GameState | null}
 */
function seatStatus(state, event, modes, effects) {
  const known = findSeat(state, event.seatId);
  if (!known || typeof event.connected !== "boolean" || known.connected === event.connected) return null;
  const seats = state.seats.map((seat) => (seat === known ? { ...seat, connected: event.connected } : seat));
  return notifySeats({ ...state, seats }, modes, effects);
}

/**
 * @param {GameState} state
 * @param {Extract<GameEvent, { type: "setLead" }>} event
 * @returns {GameState | null}
 */
function setLead(state, event) {
  if (!findSeat(state, event.seatId) || state.leadId === event.seatId) return null;
  return { ...state, leadId: event.seatId };
}

/**
 * The host selects the tone before the game.
 * @param {GameState} state
 * @param {Extract<GameEvent, { type: "setTone" }>} event
 * @returns {GameState | null}
 */
function setTone(state, event) {
  if (state.stage !== "lobby" && state.stage !== "final") return null;
  if (!["family", "cheeky", "rated"].includes(event.tone) || event.tone === state.tone) return null;
  return { ...state, tone: event.tone };
}

// These are the only settings a phone may ask to change. The other three
// fields in a snapshot describe the host's current capabilities.
/** @type {Record<string, (string | number | boolean)[]>} */
const LEAD_CHOICES = {
  selected: [...games, "mix"],
  cycles,
  mixTotal: mixTotals,
  decoyMode: ["blend", "room", "forge"],
  mix: [...mixes.map((mix) => mix.id), "custom", "audio"],
  length: ["short", "full", ...longLengths],
  triviaLevel: ["mixed", "easy", "medium", "hard"],
  bluffLevel: ["medium", "hard"],
  difficulty: ["easy", "hard"],
  targetCount: trackCounts,
  guessMode: ["title", "year", "both"],
};

/**
 * Accept a complete snapshot, copying only public values. An identical
 * snapshot must not trigger another screen update when the host republishes.
 * @param {GameState} state
 * @param {any} input
 * @returns {GameState | null}
 */
function setSettings(state, input) {
  if ((state.stage !== "lobby" && state.stage !== "final") || !isRecord(input)) return null;
  const { canTwoPicks, trackCount, busy } = input;
  if (typeof canTwoPicks !== "boolean" || typeof busy !== "boolean" || !isCount(trackCount) || trackCount > 9999) return null;
  const { canDate, canBoth, source } = input;
  if (typeof canDate !== "boolean" || typeof canBoth !== "boolean"
      || !["text", "videos", "files", "dj"].includes(source)) return null;
  const settings = { canTwoPicks, canDate, canBoth, source, trackCount, busy };
  if (input.mediaBlocked !== undefined) {
    if (typeof input.mediaBlocked !== "boolean" || !["dj", "videos"].includes(source)) return null;
    settings.mediaBlocked = input.mediaBlocked;
  }
  if (input.lineup !== undefined || input.cycles !== undefined || input.selected === "mix") {
    if (!validLineup(input.lineup) || !cycles.includes(input.cycles)) return null;
    settings.lineup = input.lineup;
  }
  // Send aggregate counts only. Never send track or playlist data in settings.
  if (input.mixCounts !== undefined) {
    if (typeof input.mixCounts !== "string" || input.mixCounts.length > 125) return null;
    const counts = input.mixCounts.split(",");
    if (counts.length !== mixes.length || !counts.every((n) => /^(0|[1-9][0-9]{0,3})$/.test(n))) return null;
    settings.mixCounts = input.mixCounts;
  }
  for (const [key, choices] of Object.entries(LEAD_CHOICES)) {
    if ((key === "cycles" || key === "mixTotal") && input[key] === undefined) continue;
    const value = input[key];
    if (!choices.includes(value)) return null;
    settings[key] = value;
  }
  if (state.settings && Object.keys(state.settings).length === Object.keys(settings).length && Object.entries(settings).every(([key, value]) => state.settings?.[key] === value)) return null;
  return { ...state, settings: /** @type {import("./types.js").LeadSettings} */ (settings) };
}

// ---------------------------------------------------------------------------------------------
// Shows and modes
// ---------------------------------------------------------------------------------------------

/**
 * @param {ModeModule[]} modes
 * @param {any} id
 * @returns {ModeModule | null}
 */
function findMode(modes, id) {
  return modes.find((module) => module.id === id) || null;
}

/**
 * Tells if a game of this tone can show the pack item.
 * @param {any} item
 * @param {Tone} tone
 * @returns {boolean}
 */
function isItemForTone(item, tone) {
  if (!item || typeof item !== "object") return false;
  if (tone === "rated") return true;
  // A tone that the engine does not know gets the items of an All ages game.
  const tags = ITEM_TONES.get(tone) || /** @type {string[]} */ (ITEM_TONES.get("family"));
  return tags.includes(item.tone);
}

/**
 * @param {ModeModule} module
 * @returns {number} The version of the data of the mode. A mode without a version has the version 0.
 */
function modeVersion(module) {
  return Number.isInteger(module.version) ? module.version : 0;
}

/**
 * Gives the title of a mode for a game of this tone. A mode can have a second title for an
 * All ages game.
 * @param {ModeModule} module
 * @param {Tone} tone
 * @returns {string}
 */
export function modeTitle(module, tone) {
  return tone === "family" && typeof module.familyTitle === "string" && module.familyTitle !== "" ? module.familyTitle : module.title;
}

/**
 * Gives the number of connected seats that a mode needs. A game needs 2 seats for each mode.
 * @param {ModeModule} module
 * @returns {number}
 */
function seatsNeeded(module) {
  return Math.max(MIN_SEATS, module.minPlayers);
}

/**
 * Gives the modes that the connected seats can play now.
 * @param {GameState} state
 * @param {ModeModule[]} modes
 * @returns {ModeModule[]}
 */
export function playableModes(state, modes) {
  const connected = countConnected(state);
  return modes.filter((module) => connected >= seatsNeeded(module));
}

/** @param {number} turns @param {number} count @param {number} [total] */
function validMix(turns, count, total) {
  if (count < 2 || count > games.length) return false;
  return total === undefined ? cycles.includes(turns) : mixTotals.includes(total) && turns === Math.ceil(total / count);
}

/**
 * @param {GameState} state
 * @param {Extract<GameEvent, { type: "startShow" }>} event
 * @param {ModeModule[]} modes
 * @param {Effect[]} effects
 * @returns {GameState | null}
 */
function startShow(state, event, modes, effects) {
  if ((state.stage !== "lobby" && state.stage !== "final") || state.paused) return null;
  const ids = event.modes;
  if (!Array.isArray(ids) || ids.length === 0 || new Set(ids).size !== ids.length) return null;
  if (!isLength(event.length)) return null;
  const first = findMode(modes, ids[0]);
  if (!first || !ids.every((id) => findMode(modes, id))) return null;
  if (countConnected(state) < seatsNeeded(first)) return null;
  const { mixTotal } = event;
  if (mixTotal !== undefined && (event.cycles !== undefined || !mixTotals.includes(mixTotal))) return null;
  const cycles = mixTotal === undefined ? event.cycles : Math.ceil(mixTotal / ids.length);
  if (cycles !== undefined) {
    const playable = playableModes(state, modes);
    if (!validMix(cycles, ids.length, mixTotal) || !ids.every((id) => findMode(playable, id))) return null;
  }

  const given = event.items && typeof event.items === "object" ? event.items : {};
  /** @type {Object<string, any[]>} */
  const queue = {};
  for (const id of ids) {
    const list = Array.isArray(given[id]) ? given[id] : [];
    const usable = list.filter((item) => isItemForTone(item, state.tone));
    // The copy makes sure that the state holds plain data and shares nothing with the event.
    queue[id] = JSON.parse(JSON.stringify(usable));
  }
  const next = {
    ...state,
    seats: state.seats.map((seat) => ({ ...seat, score: 0 })),
    show: {
      modes: ids.slice(), index: 0, length: event.length, lastIsFull: !cycles && Boolean(event.lastIsFull),
      ...(event.answerGrace === true ? { answerGrace: true } : {}),
      ...(mixTotal ? { mixTotal } : {}),
      ...(cycles ? { cycles, round: 1,
        pending: Array.from({ length: (mixTotal ?? cycles * ids.length) - 1 }, (_, i) => (i + 1) % ids.length) } : {}),
    },
    queue,
    mode: null,
    phase: null,
  };
  // The host will publish a fresh snapshot after the show.
  delete next.settings;
  effects.push({ type: "sfx", name: "showStart" });
  return startMode(next, modes, 0, effects);
}

/**
 * Starts the mode at this position of the show.
 * @param {GameState} state A state with a show.
 * @param {ModeModule[]} modes
 * @param {number} index
 * @param {Effect[]} effects
 * @returns {GameState}
 */
function startMode(state, modes, index, effects) {
  const show = { .../** @type {NonNullable<GameState["show"]>} */ (state.show), index };
  const id = show.modes[index];
  const module = findMode(modes, id);
  const isLast = index === show.modes.length - 1;
  const length = show.lastIsFull && isLast ? "full" : show.length;
  const weight = show.cycles ? 1 : modeWeight(index, show.modes.length);
  const queue = { ...state.queue };
  delete queue[id];
  /** @type {GameState} */
  const next = { ...state, stage: "playing", show, queue, phase: null, mode: null };
  if (!module) return finishMode(next, modes, effects);

  const saved = state.parked?.[id];
  if (saved) {
    next.parked = { ...state.parked };
    delete next.parked[id];
    next.mode = saved.mode;
    // Finish the previous turn with today's seats and clock. The next question gets a
    // fresh phase id (also used to identify a particular music playback attempt).
    next.phase = { ...saved.phase, id: state.phaseCount };
    return callMode(next, modes, { type: "phaseEnd", reason: saved.reason }, effects);
  }

  const queued = state.queue[id] || [];
  // A game that missed a turn for lack of players needs fewer prompts.
  // Only a video playlist needs extra items for replacements.
  const turns = show.pending ? 1 + show.pending.filter((entry) => entry === index).length : 0;
  const reserves = module.acceptsMedia && queued.some((item) => item.videoId);
  const count = turns ? turns * (reserves ? 3 : 1) : module.itemCount(length, queued);
  const items = queued.slice(0, count);
  next.mode = { id, version: modeVersion(module), length, weight, items, data: null };
  const source = randomSource(next.seed);
  const context = makeContext(next, source.random);
  if (turns) context.cycles = turns;
  const step = module.start(context);
  return applyStep(next, modes, source.seed(), weight === 1 ? step : sayLastMode(step, effects), effects, true);
}

/**
 * Adds the line of the announcer for the last mode of a show. When the announcer speaks the lines
 * of the first phase, the line goes before them: the phase then waits for it, and it starts again
 * after a pause. A mode that ends at once gets no line.
 * @param {ModeStep | undefined} step What the mode gives back at its start.
 * @param {Effect[]} effects
 * @returns {ModeStep | undefined}
 */
function sayLastMode(step, effects) {
  const phase = step && !step.done ? step.phase : undefined;
  if (!step || !phase) return step;
  const say = phase.say;
  if (say && say.role === "announcer") {
    return { ...step, phase: { ...phase, say: { role: say.role, lines: [SHOW_LINES.lastMode, ...say.lines] } } };
  }
  effects.push({ type: "say", role: "announcer", lines: [SHOW_LINES.lastMode], phaseId: null });
  return step;
}

/**
 * Find the first turn the room can play now. Keep later turns for a game that
 * is short on players, so it can return when a phone reconnects.
 * @param {GameState} state
 * @param {ModeModule[]} modes
 * @returns {number}
 */
function readyTurn(state, modes) {
  const show = state.show;
  if (!show?.pending) return -1;
  const playable = playableModes(state, modes);
  return show.pending.findIndex((index) => findMode(playable, show.modes[index]));
}

/**
 * @param {NonNullable<GameState["mode"]>} mode
 * @param {ModeModule[]} modes
 * @param {Seat[]} seats
 */
function betweenTurns(mode, modes, seats) {
  const keep = findMode(modes, mode.id)?.betweenTurns;
  return keep ? { ...mode, data: keep(mode.data, seats) } : mode;
}

/**
 * Move to the next playable question. Use the regular waiting screen only if
 * no remaining game has enough players. Release games with no turns left.
 * @param {GameState} state
 * @param {ModeModule[]} modes
 * @param {Effect[]} effects
 * @returns {GameState}
 */
function continueMix(state, modes, effects) {
  const show = state.show;
  if (!show?.pending?.length) return toFinal(state, effects);
  const position = readyTurn(state, modes);
  const pending = show.pending.slice(Math.max(0, position));
  const queue = { ...state.queue };
  const parked = { ...state.parked };
  show.modes.forEach((id, index) => {
    if (!pending.includes(index)) {
      delete queue[id];
      delete parked[id];
    }
  });
  const next = { ...state, queue, parked };
  if (position < 0) return { ...withoutPhase(next), stage: "between" };
  return startMode({ ...next, show: { ...show, round: show.round + 1, pending: pending.slice(1) } }, modes, pending[0], effects);
}

/**
 * End a mode, including any later turns in a Mix. A mode with no playable
 * questions hands its turn to the next game without counting a phantom round.
 * @param {GameState} state
 * @param {ModeModule[]} modes
 * @param {Effect[]} effects
 * @param {boolean} [scored] True when the host skips the mode after its current score was awarded.
 * @returns {GameState}
 */
function finishMode(state, modes, effects, scored = false) {
  const show = state.show;
  if (show?.pending) {
    const pending = show.pending.filter((index) => index !== show.index);
    const round = scored ? show.round : Math.max(0, show.round - 1);
    return continueMix({ ...state, show: { ...show, pending, round } }, modes, effects);
  }
  if (!show || show.index >= show.modes.length - 1) return toFinal(state, effects);
  effects.push({ type: "sfx", name: "modeEnd" });
  effects.push({ type: "say", role: "announcer", lines: [SHOW_LINES.between], phaseId: null });
  return { ...withoutPhase(state), stage: "between", paused: false, held: false };
}

/**
 * Gives the state with no mode, no phase and a new current phase id. The engine uses it each time
 * the stage or the position in the show changes without a new phase. An event that carries the old
 * id then does nothing, for example a second click on "Skip mode".
 * @param {GameState} state
 * @returns {GameState}
 */
function withoutPhase(state) {
  return { ...state, mode: null, phase: null, phaseCount: state.phaseCount + 1 };
}

/**
 * Ends the show. The announcer gives the winner.
 * @param {GameState} state
 * @param {Effect[]} effects
 * @returns {GameState}
 */
function toFinal(state, effects) {
  const rank = ranks(state.seats);
  const winners = state.seats.filter((seat) => rank[seat.id] === 1);
  const lines = [SHOW_LINES.final];
  if (winners.length === 1) lines.push(SHOW_LINES.winner, "nick/" + winners[0].avatar);
  if (winners.length > 1) lines.push(SHOW_LINES.tie);
  effects.push({ type: "sfx", name: "final" });
  effects.push({ type: "say", role: "announcer", lines, phaseId: null });
  const next = withoutPhase(state);
  delete next.parked;
  if (next.show?.pending) next.show = { ...next.show, pending: [] };
  return { ...next, stage: "final", paused: false, held: false, queue: {} };
}

/**
 * Gives the mode that comes next in the stage "between", or null.
 * @param {GameState} state
 * @param {ModeModule[]} modes
 * @returns {{ id: string, title: string, minPlayers: number, ready: boolean } | null}
 */
function findNextMode(state, modes) {
  if (state.stage !== "between" || !state.show) return null;
  const show = state.show;
  const position = show.pending ? Math.max(0, readyTurn(state, modes)) : 0;
  const id = show.modes[show.pending ? show.pending[position] : show.index + 1];
  const module = findMode(modes, id);
  if (!module) return null;
  const minPlayers = seatsNeeded(module);
  return { id, title: modeTitle(module, state.tone), minPlayers, ready: countConnected(state) >= minPlayers };
}

/**
 * @param {GameState} state
 * @param {ModeModule[]} modes
 * @param {Effect[]} effects
 * @returns {GameState | null}
 */
function nextMode(state, modes, effects) {
  if (state.stage !== "between" || state.paused || !state.show) return null;
  const next = findNextMode(state, modes);
  // The game does not start a mode while fewer players than its minimum are connected.
  if (next && !next.ready) return null;
  if (state.show.cycles) return continueMix(state, modes, effects);
  return startMode(state, modes, state.show.index + 1, effects);
}

/**
 * During a mode, "skipMode" ends the mode and keeps the points that the seats have.
 * Between two modes, it removes the mode that comes next.
 * @param {GameState} state
 * @param {ModeModule[]} modes
 * @param {Effect[]} effects
 * @returns {GameState | null}
 */
function skipMode(state, modes, effects) {
  if (state.paused) return null;
  if (state.stage === "playing") {
    pushStopVoice(effects);
    return finishMode(state, modes, effects, state.phase?.name === SCORES_PHASE);
  }
  if (state.stage !== "between" || !state.show) return null;
  if (state.show.pending) {
    const id = findNextMode(state, modes)?.id;
    const show = state.show;
    const pending = show.pending.filter((index) => show.modes[index] !== id);
    return continueMix({ ...state, show: { ...show, pending } }, modes, effects);
  }
  const index = state.show.index + 1;
  const queue = { ...state.queue };
  delete queue[state.show.modes[index]];
  const next = { ...state, show: { ...state.show, index }, queue };
  return index >= state.show.modes.length - 1 ? toFinal(next, effects) : withoutPhase(next);
}

/**
 * @param {GameState} state
 * @param {Effect[]} effects
 * @returns {GameState | null}
 */
function endShow(state, effects) {
  if (state.stage !== "playing" && state.stage !== "between") return null;
  pushStopVoice(effects);
  return toFinal(state, effects);
}

// ---------------------------------------------------------------------------------------------
// Calls to the mode
// ---------------------------------------------------------------------------------------------

/** The random function of a view. A view must give the same data each time. */
function noRandom() {
  throw new Error("A view function must not use the random source.");
}

/**
 * Makes the context that a mode gets with each call.
 * @param {GameState} state A state with a mode.
 * @param {() => number} random
 * @returns {ModeContext}
 */
function makeContext(state, random) {
  const mode = /** @type {NonNullable<GameState["mode"]>} */ (state.mode);
  return {
    seats: state.seats,
    tone: state.tone,
    length: mode.length,
    answerGrace: state.show?.answerGrace === true,
    ...(state.show?.cycles ? { cycles: state.show.cycles } : {}),
    items: mode.items,
    phase: state.phase,
    leadId: state.leadId,
    weight: mode.weight,
    random,
  };
}

/**
 * Gives an event to the current mode and does what the mode gives back.
 * @param {GameState} state A state with a mode.
 * @param {ModeModule[]} modes
 * @param {ModeEvent} event
 * @param {Effect[]} effects
 * @returns {GameState}
 */
function callMode(state, modes, event, effects) {
  const mode = /** @type {NonNullable<GameState["mode"]>} */ (state.mode);
  const module = findMode(modes, mode.id);
  if (!module) return finishMode(state, modes, effects);
  const source = randomSource(state.seed);
  const step = module.step(mode.data, event, makeContext(state, source.random));
  const next = applyStep(state, modes, source.seed(), step, effects, event.type === "phaseEnd");
  // Evaluate a score beat once, after applying the awards. Both screens
  // receive the same timer even when the host has narration turned off.
  if (next.phase?.name === SCORES_PHASE && state.phase?.id !== next.phase.id && next.mode?.id === mode.id) {
    const board = makeModeView(next, modes, null);
    // A game's last playable prompt can still hand off to another game in a Mix.
    if ((!step?.lastScore || next.show?.pending?.length)
        && Number.isInteger(board?.view?.number) && Number.isInteger(board?.view?.count)) {
      const position = readyTurn(next, modes);
      const show = next.show?.pending && { cycles: next.show.cycles, nextId: next.show.modes[next.show.pending[position]] };
      const { ms, line } = scorePacing({ mode: board, seats: listSeats(next), show }, { seats: listSeats(state) }, mode.lastReaction);
      const lastReaction = line ? { number: board?.view.number, line } : null;
      return { ...next, phase: { ...next.phase, totalMs: ms, remainingMs: ms },
        mode: lastReaction ? { ...next.mode, lastReaction } : next.mode };
    }
  }
  // When the mode made the timer of the phase shorter, the phase can be at its end: a mode ends a
  // phase at once with the time 0. A paused game waits for the first tick after the pause.
  const old = state.phase;
  const cut = old !== null && next.phase !== null && next.phase.id === old.id && next.phase.remainingMs !== old.remainingMs;
  return cut && !next.paused ? endPhaseIfDue(next, modes, effects) : next;
}

/**
 * Does what a mode gives back: new data, points, effects, a new phase, a shorter timer, the end.
 * @param {GameState} state        A state with a mode.
 * @param {ModeModule[]} modes
 * @param {number} seed            The state of the random source after the call to the mode.
 * @param {ModeStep | undefined} step
 * @param {Effect[]} effects
 * @param {boolean} mustAdvance    True after "phaseEnd" and after the start: the mode must start a
 *                                 phase. If it does not, the mode ends, so the game does not stop.
 * @returns {GameState}
 */
function applyStep(state, modes, seed, step, effects, mustAdvance) {
  const result = step || /** @type {ModeStep} */ ({ data: undefined });
  const mode = /** @type {NonNullable<GameState["mode"]>} */ (state.mode);
  const data = result.data === undefined ? mode.data : result.data;
  const starts = Boolean(result.phase);
  const ends = Boolean(result.done) || (mustAdvance && !starts);
  // The mode can make the timer shorter, not longer. A value that is not a time does nothing.
  let cutMs = timeOrNull(result.endPhaseInMs);
  if (cutMs && state.phase?.graceMs !== undefined && PICK_PHASES.has(state.phase.name)) cutMs = Math.max(cutMs, LAST_PICK_MS);
  const timer = state.phase ? state.phase.remainingMs : null;
  const cuts = cutMs !== null && state.phase !== null && !starts && !ends && (timer === null || cutMs < timer);
  const hasPoints = Boolean(result.points) && Object.keys(/** @type {object} */ (result.points)).length > 0;
  const hasEffects = Array.isArray(result.effects) && result.effects.length > 0;
  if (data === mode.data && seed === state.seed && !starts && !ends && !cuts && !hasPoints && !hasEffects) return state;

  /** @type {GameState} */
  let next = { ...state, seed, mode: { ...mode, data } };
  if (hasPoints) next.seats = givePoints(next.seats, /** @type {Object<string, number>} */ (result.points), mode.weight, mode.id === "bluff");
  if ((starts || ends) && isNarrationPending(state.phase)) pushStopVoice(effects);
  if (hasEffects) {
    const list = /** @type {Effect[]} */ (result.effects);
    // A paused game has no voice. A line that no phase waits for is then lost (see the type Effect).
    effects.push(...(state.paused ? list.filter((effect) => effect.type !== "say") : list));
  }
  if (ends) return finishMode(next, modes, effects);
  if (starts) {
    next = startPhase(next, /** @type {PhaseSpec} */ (result.phase), effects);
    const show = next.show;
    if (show?.pending?.includes(show.index)) {
      // A failed clip, a passed prompt or a short pack can reduce the number
      // of playable questions. Never schedule an extra turn for a reserve.
      const view = makeModeView(next, modes, null)?.view;
      let left = result.lastScore ? 0 : view?.count - Math.max(1, view?.number);
      if (Number.isInteger(left)) {
        const pending = show.pending.filter((index) => index !== show.index || left-- > 0);
        if (pending.length !== show.pending.length) next.show = { ...show, pending };
      }
    }
    return next;
  }
  if (cuts) next = { ...next, phase: { .../** @type {Phase} */ (next.phase), remainingMs: cutMs } };
  return next;
}

/**
 * Adds the points of a mode to the seats. The points get the weight of the mode.
 * An unsuccessful Double Down can take a player below zero in Hogwash.
 * @param {Seat[]} seats
 * @param {Object<string, number>} points The points for each seat id, before the weight.
 * @param {number} weight
 * @param {boolean} allowDebt
 * @returns {Seat[]}
 */
function givePoints(seats, points, weight, allowDebt) {
  return seats.map((seat) => {
    const value = Object.prototype.hasOwnProperty.call(points, seat.id) ? points[seat.id] : 0;
    if (typeof value !== "number" || !Number.isFinite(value) || value === 0) return seat;
    const delta = weighted(value, weight);
    const score = allowDebt || seat.score < 0 ? seat.score + delta : addPoints(seat.score, delta);
    return { ...seat, score };
  });
}

// ---------------------------------------------------------------------------------------------
// Phases, timers and the voice
// ---------------------------------------------------------------------------------------------

/**
 * Gives the current phase id: the id of the phase or, without a phase, the phase count of the state.
 * The id changes with each new phase, and each time the stage or the position in the show changes.
 * A phone sends this id with each intent.
 * @param {GameState} state
 * @returns {number}
 */
export function currentPhaseId(state) {
  return state.phase ? state.phase.id : state.phaseCount;
}

/**
 * @param {Phase | null} phase
 * @returns {boolean} True when the phase waits for a voice clip that has not ended.
 */
function isNarrationPending(phase) {
  return phase !== null && phase.awaitsNarration && phase.narration === null;
}

/**
 * Adds "stopVoice" to the effects, one time only.
 * @param {Effect[]} effects
 */
function pushStopVoice(effects) {
  if (!effects.some((effect) => effect.type === "stopVoice")) effects.push({ type: "stopVoice" });
}

/**
 * @param {any} value
 * @returns {number | null} The value when it is a time of 0 or more, and null if not.
 */
function timeOrNull(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * Starts a new phase from what the mode asks for.
 * @param {GameState} state
 * @param {PhaseSpec} spec
 * @param {Effect[]} effects
 * @returns {GameState}
 */
function startPhase(state, spec, effects) {
  const id = state.phaseCount + 1;
  const say = spec.say ? { role: spec.say.role, lines: spec.say.lines.slice() } : null;
  const awaitsNarration = Boolean(spec.awaitsNarration) || say !== null;
  let timerMs = timeOrNull(spec.timerMs);
  // A phase that waits for a clip always has a timer, so a clip that never ends cannot stop the game.
  if (awaitsNarration && timerMs === null) timerMs = NARRATION_CAP_MS;
  /** @type {Phase} */
  const phase = {
    id,
    name: String(spec.name),
    totalMs: timerMs,
    remainingMs: timerMs,
    ...(state.show?.answerGrace && DELIVERY_PHASES.has(spec.name) && !awaitsNarration && timerMs !== null
      ? { graceMs: ANSWER_GRACE_MS } : {}),
    minMs: timeOrNull(spec.minMs) || 0,
    elapsedMs: 0,
    awaitsNarration,
    silentMs: timeOrNull(spec.silentMs),
    narration: null,
    say,
  };
  // A paused game has no voice. The lines of the phase start when the game continues.
  if (say && !state.paused) effects.push({ type: "say", role: say.role, lines: say.lines.slice(), phaseId: id });
  return { ...state, phase, phaseCount: id };
}

/** @param {Phase} phase */
function picksLocked(phase) {
  return phase.graceMs !== undefined && phase.remainingMs === 0;
}

/**
 * Gives the reason why the phase must end now, or null when the phase continues.
 * @param {Phase} phase
 * @returns {"timer" | "narration" | "silent" | null}
 */
function findEndReason(phase) {
  if (phase.elapsedMs < phase.minMs) return null;
  if (phase.narration === "played") return "narration";
  if (phase.narration === "silent") return "silent";
  if (phase.remainingMs !== null && phase.remainingMs <= 0 && !phase.graceMs) return "timer";
  return null;
}

/**
 * Tells the mode that the phase ended, when it is time.
 * @param {GameState} state A state with a phase.
 * @param {ModeModule[]} modes
 * @param {Effect[]} effects
 * @returns {GameState}
 */
function endPhaseIfDue(state, modes, effects) {
  const reason = findEndReason(/** @type {Phase} */ (state.phase));
  return reason ? endPhase(state, modes, reason, effects) : state;
}

/**
 * A Mix holds each game's progress until its next question is due. Skipping
 * an intro or an Open Book questionnaire still advances just that phase.
 * @param {GameState} state
 * @param {ModeModule[]} modes
 * @param {"timer" | "narration" | "silent" | "skip"} reason
 * @param {Effect[]} effects
 * @returns {GameState}
 */
function endPhase(state, modes, reason, effects) {
  const { show, mode, phase } = state;
  if (show?.pending && mode && phase) {
    const question = phase.name === SCORES_PHASE || ((reason === "skip" || phase.name === "closed")
      && findMode(modes, mode.id)?.currentItem(mode.data, makeContext(state, noRandom)));
    if (question) {
      const parked = { ...state.parked, [mode.id]: { mode: betweenTurns(mode, modes, state.seats), phase, reason } };
      return continueMix({ ...state, parked }, modes, effects);
    }
  }
  return callMode(state, modes, { type: "phaseEnd", reason }, effects);
}

/**
 * @param {GameState} state
 * @param {Extract<GameEvent, { type: "tick" }>} event
 * @param {ModeModule[]} modes
 * @param {Effect[]} effects
 * @returns {GameState | null}
 */
function tick(state, event, modes, effects) {
  if (state.stage !== "playing" || state.paused || !state.phase || !state.mode) return null;
  const ms = timeOrNull(event.ms);
  if (ms === null) return null;
  const old = state.phase;
  const phase = {
    ...old,
    elapsedMs: old.elapsedMs + ms,
    remainingMs: old.remainingMs === null ? null : Math.max(0, old.remainingMs - ms),
  };
  // A single tick can straddle zero. Charge only its excess to the grace
  // period, including when the host clock catches up after a delayed frame.
  if (old.graceMs !== undefined && old.remainingMs !== null && ms > old.remainingMs) {
    phase.graceMs = Math.max(0, old.graceMs - (ms - old.remainingMs));
  }
  return endPhaseIfDue({ ...state, phase }, modes, effects);
}

/**
 * The voice clip of the phase ended, or it could not play.
 * @param {GameState} state
 * @param {Extract<GameEvent, { type: "narrationDone" }>} event
 * @param {ModeModule[]} modes
 * @param {Effect[]} effects
 * @returns {GameState | null}
 */
function narrationDone(state, event, modes, effects) {
  const old = state.phase;
  if (state.stage !== "playing" || state.paused || !old || !state.mode) return null;
  if (event.phaseId !== old.id || !isNarrationPending(old)) return null;
  const silent = event.played === false;
  const phase = {
    ...old,
    narration: /** @type {"played" | "silent"} */ (silent ? "silent" : "played"),
    // Without a clip, the phase stays for the silent time, for example the read time of the text.
    minMs: silent && old.silentMs !== null ? Math.max(old.minMs, old.silentMs) : old.minMs,
  };
  return endPhaseIfDue({ ...state, phase }, modes, effects);
}

/**
 * @param {GameState} state
 * @param {Effect[]} effects
 * @returns {GameState | null}
 */
function pause(state, effects, hold = false) {
  if (state.stage !== "playing") return null;
  if (state.paused) return hold && !state.held ? { ...state, held: true } : null;
  pushStopVoice(effects);
  return { ...state, paused: true, held: hold };
}

/**
 * Continues the game. The timer starts again with the time that was left. This event of the host
 * also ends the hold of a game that the host page loaded.
 * @param {GameState} state
 * @param {ModeModule[]} modes
 * @param {Effect[]} effects
 * @returns {GameState | null}
 */
function resume(state, modes, effects) {
  if (!state.paused) return null;
  /** @type {GameState} */
  let next = { ...state, paused: false, held: false };
  const old = next.phase;
  if (next.stage !== "playing" || !next.mode || !old) return next;
  // The pause stopped the clip. The wait for the clip starts again with its full time.
  const waits = isNarrationPending(old);
  if (waits) next = { ...next, phase: { ...old, remainingMs: old.totalMs } };
  // The mode did not hear about seats that changed during the pause. The mode can now make the
  // timer shorter or start a new phase, so this call comes after the new start of the wait.
  next = callMode(next, modes, { type: "seatsChanged" }, effects);
  // The clip starts again when the game is in the same phase.
  if (waits && old.say && next.phase !== null && next.phase.id === old.id) {
    effects.push({ type: "say", role: old.say.role, lines: old.say.lines.slice(), phaseId: old.id });
  }
  return next;
}

/**
 * Ends the question with no points for all players. The mode decides what comes next.
 * In the "scores" phase, the players have the points of the question. A skip then only ends the
 * phase, and the engine does not record the item.
 * @param {GameState} state
 * @param {ModeModule[]} modes
 * @param {Effect[]} effects
 * @returns {GameState | null}
 */
function skipQuestion(state, modes, effects) {
  if (state.stage !== "playing" || state.paused || !state.mode || !state.phase) return null;
  pushStopVoice(effects);
  const flag = state.phase.name === SCORES_PHASE ? null : makeFlag(state, modes, "skip");
  if (flag) effects.push(flag);
  return endPhase(state, modes, "skip", effects);
}

/**
 * Makes the effect that records the current pack item, or null when the mode shows no item now.
 * @param {GameState} state
 * @param {ModeModule[]} modes
 * @param {"skip" | "flag"} reason
 * @returns {Extract<Effect, { type: "flagItem" }> | null}
 */
function makeFlag(state, modes, reason) {
  if (state.stage !== "playing" || !state.mode) return null;
  const module = findMode(modes, state.mode.id);
  if (!module || typeof module.currentItem !== "function") return null;
  const item = module.currentItem(state.mode.data, makeContext(state, noRandom));
  if (!item || item.privateSource || (typeof item.id !== "string" && typeof item.id !== "number")) return null;
  return { type: "flagItem", modeId: module.id, pack: module.pack, itemId: String(item.id), reason };
}

/**
 * Records the current pack item for a later review. The game continues, and a paused game stays paused.
 * @param {GameState} state
 * @param {ModeModule[]} modes
 * @param {Effect[]} effects
 * @returns {null} The state does not change. The host page keeps the list of flagged items.
 */
function flagItem(state, modes, effects) {
  const flag = makeFlag(state, modes, "flag");
  if (flag) effects.push(flag);
  return null;
}

/**
 * An input from a phone.
 * @param {GameState} state
 * @param {Extract<GameEvent, { type: "intent" }>} event
 * @param {ModeModule[]} modes
 * @param {Effect[]} effects
 * @returns {GameState | null}
 */
function intent(state, event, modes, effects) {
  const seat = findSeat(state, event.seatId);
  if (!seat || !seat.connected || typeof event.kind !== "string") return null;
  if (event.phaseId !== currentPhaseId(state)) return null;

  if (event.kind.startsWith("lead:")) {
    if (seat.id !== state.leadId) return null;
    if (event.kind === LEAD.start) {
      if (!state.settings?.busy && findActions(state, modes).start) effects.push({ type: "request", name: "startShow" });
      return null;
    }
    if (event.kind === LEAD.settings) {
      if (state.paused || (state.stage !== "lobby" && state.stage !== "final")) return null;
      if (!state.settings || state.settings.busy || !isRecord(event.value) || Object.keys(event.value).length !== 2) return null;
      const { key, value } = event.value;
      if (key === "lineup") {
        if (state.settings.selected !== "mix" || !validLineup(value)) return null;
      } else if (typeof key !== "string" || !Object.hasOwn(LEAD_CHOICES, key) || !LEAD_CHOICES[key].includes(value)) return null;
      if (key === "guessMode" && value !== "year" && !state.settings.canTwoPicks) return null;
      if (key === "guessMode" && (value === "year" && !state.settings.canDate || value === "both" && !state.settings.canBoth)) return null;
      if (key === "mix") {
        if (["custom", "audio"].includes(value) || ["custom", "audio"].includes(state.settings.mix)) return null;
        const count = state.settings.mixCounts?.split(",")[mixes.findIndex((mix) => mix.id === value)];
        if (state.settings.trackCount && !Number(count)) return null;
      }
      effects.push({ type: "changeSettings", key, value });
      return null;
    }
    // A reload or lost DJ connection requires the host to continue.
    if (event.kind === LEAD.resume && state.held) return null;
    const type = LEAD_EVENTS.get(event.kind);
    return type ? handle(state, /** @type {GameEvent} */ ({ type }), modes, effects) : null;
  }

  if (state.stage !== "playing" || state.paused || !state.mode) return null;
  const next = callMode(state, modes, { type: "intent", seatId: seat.id, kind: event.kind, value: event.value }, effects);
  return next === state ? null : next;
}

// ---------------------------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------------------------

/**
 * Gives what the host or the lead can do now.
 * @param {GameState} state
 * @param {ModeModule[]} modes
 * @returns {Actions}
 */
function findActions(state, modes) {
  const playing = state.stage === "playing";
  const next = findNextMode(state, modes);
  return {
    // "startShow" needs a mode that the connected seats can play.
    start: (state.stage === "lobby" || state.stage === "final") && !state.paused && playableModes(state, modes).length > 0,
    pause: playing && !state.paused,
    resume: state.paused,
    skipQuestion: playing && !state.paused,
    skipMode: (playing || state.stage === "between") && !state.paused,
    nextMode: state.stage === "between" && !state.paused && (next === null || next.ready),
    flagItem: makeFlag(state, modes, "flag") !== null,
  };
}

/**
 * @param {GameState} state
 * @returns {SeatInfo[]} The seats with their ranks.
 */
function listSeats(state) {
  const rank = ranks(state.seats);
  return state.seats.map((seat) => ({
    id: seat.id,
    name: seat.name,
    avatar: seat.avatar,
    score: seat.score,
    connected: seat.connected,
    rank: rank[seat.id],
  }));
}

/**
 * Makes the view of the current mode for the big screen, or for one seat.
 * @param {GameState} state
 * @param {ModeModule[]} modes
 * @param {Seat | null} seat Null for the big screen.
 * @returns {{ id: string, title: string, length: import("./types.js").Length, weight: number, view: any, reaction?: string } | null}
 */
function makeModeView(state, modes, seat) {
  if (state.stage !== "playing" || !state.mode) return null;
  const module = findMode(modes, state.mode.id);
  if (!module) return null;
  const ctx = makeContext(state, noRandom);
  const view = seat ? module.seatView(state.mode.data, ctx, seat) : module.hostView(state.mode.data, ctx);
  const cue = state.mode.lastReaction;
  const reaction = !seat && state.phase?.name === SCORES_PHASE && cue && cue.number === view.number ? cue.line : null;
  return { id: module.id, title: modeTitle(module, state.tone), length: state.mode.length, weight: state.mode.weight,
    view, ...(reaction ? { reaction } : {}) };
}

/**
 * Makes the part of a view that is the same for the big screen and for all phones.
 * @param {GameState} state
 * @param {ModeModule[]} modes
 * @returns {Omit<import("./types.js").CommonView, "mode">}
 */
function makeCommonView(state, modes) {
  const phase = state.phase;
  // A timer that only limits the wait for a clip is not a timer that the players must see.
  const isTimed = phase !== null && phase.totalMs !== null && !phase.awaitsNarration;
  const show = state.show;
  return {
    stage: state.stage,
    room: state.room,
    tone: state.tone,
    paused: state.paused,
    held: state.held,
    phaseId: currentPhaseId(state),
    phase: phase && {
      id: phase.id,
      name: phase.name,
      totalMs: isTimed ? phase.totalMs : null,
      remainingMs: isTimed ? phase.remainingMs : null,
      // View deduplication ignores remainingMs. A distinct lock flag ensures
      // that even a phone whose local timer is behind hears about zero.
      ...(picksLocked(phase) ? { locked: true } : {}),
    },
    seats: listSeats(state),
    leadId: state.leadId,
    show: show && {
      modes: show.modes.map((id) => {
        const module = findMode(modes, id);
        return { id, title: module ? modeTitle(module, state.tone) : id };
      }),
      index: show.index,
      length: show.length,
      lastIsFull: show.lastIsFull,
      ...(show.pending ? {
        cycles: show.cycles,
        ...(show.mixTotal ? { mixTotal: show.mixTotal } : {}),
        round: Math.max(1, show.round),
        rounds: Math.max(1, show.round + show.pending.length),
        nextId: show.modes[show.pending[Math.max(0, readyTurn(state, modes))]] ?? null,
      } : {}),
    },
    next: findNextMode(state, modes),
  };
}

/**
 * Gives the plain data that the big screen shows.
 * @param {GameState} state
 * @param {ModeModule[]} modes
 * @returns {HostView}
 */
export function hostView(state, modes) {
  return { ...makeCommonView(state, modes), mode: makeModeView(state, modes, null), actions: findActions(state, modes) };
}

/**
 * Gives the plain data that the phone of one seat shows. It holds no secret of a different seat.
 * @param {GameState} state
 * @param {ModeModule[]} modes
 * @param {string} seatId The id of the seat. The game does not need to have the seat.
 * @returns {SeatView}
 */
export function seatView(state, modes, seatId) {
  const common = makeCommonView(state, modes);
  const seat = findSeat(state, seatId);
  const info = common.seats.find((other) => other.id === seatId) || null;
  const isLead = seat !== null && seat.connected && seat.id === state.leadId;
  const actions = findActions(state, modes);
  /** @type {Actions} */
  const none = { start: false, pause: false, resume: false, skipQuestion: false, skipMode: false, nextMode: false, flagItem: false };
  // After a load, only the host screen can continue the game.
  const mine = isLead ? { ...actions, resume: actions.resume && !state.held } : none;
  return {
    ...common,
    ...(isLead && state.settings ? { settings: { ...state.settings } } : {}),
    mode: seat ? makeModeView(state, modes, seat) : null,
    seat: info,
    can: { ...mine, join: seat === null && canJoin(state) },
  };
}

// ---------------------------------------------------------------------------------------------
// Save and load
// ---------------------------------------------------------------------------------------------

/**
 * Recover a Mix without saving any Hogwash text. Once a ballot has been
 * shown, replaying it would give some players the answer. Hold at the
 * standings instead, keeping the verdict if voting already finished.
 * @param {GameState} state
 * @returns {GameState}
 */
function saveMixedBluff(state) {
  const { show, mode, phase } = state;
  if (!show?.pending) return state;
  // Older snapshots may have parked a turn before the mode cleared its data.
  const held = state.parked?.bluff;
  if (held) {
    const clean = { ...held.mode, data: clearBluffTurn(held.mode.data) };
    return { ...state, parked: { ...state.parked, bluff: { ...held, mode: clean } } };
  }
  if (!phase || mode?.id !== "bluff" || !Object.values(mode.data?.drafts || {}).some(Boolean)) return state;
  const clean = { ...mode, data: clearBluffTurn(mode.data) };
  if (phase.name === "write") {
    // A fresh phase also invalidates unacknowledged submissions from the old clock.
    return startPhase({ ...state, mode: clean }, { name: "write", timerMs: WRITE_MS }, []);
  }
  // The mode computes points at the end of voting but normally posts them at scores.
  const seats = phase.name === "lies" || phase.name === "reveal"
    ? givePoints(state.seats, mode.data.points, mode.weight, true) : state.seats;
  if (!show.pending.length) return toFinal({ ...state, seats }, []);
  const parked = { ...state.parked };
  if (show.pending.includes(show.index)) parked.bluff = { mode: clean, phase, reason: "skip" };
  return { ...withoutPhase(state), stage: "between", seats, parked };
}

/**
 * Turns the state into text. The host page saves the text.
 * @param {GameState} state
 * @returns {string}
 */
export function saveState(state) {
  const { settings, ...saved } = state;
  // The room can be recovered after a host reload without ever writing
  // personal answers, sketches or a signed-in playlist to disk.
  const started = [state.mode, ...Object.values(state.parked || {}).map((entry) => entry.mode)];
  if (started.some((mode) => mode && (["open-book", "draw"].includes(mode.id)
      || mode.items?.some((item) => item.privateSource)))
      || state.queue?.["music-year"]?.some((item) => item.privateSource)) {
    return JSON.stringify({ ...createGame(state.room, state.seed), tone: state.tone,
      leadId: state.leadId, seats: state.seats.map((seat) => ({ ...seat, score: 0 })), phaseCount: state.phaseCount + 1 });
  }
  return JSON.stringify(saveMixedBluff(saved));
}

/** @type {GameState["stage"][]} */
const STAGES = ["lobby", "playing", "between", "final"];

/** @type {Tone[]} */
const TONES = ["family", "cheeky", "rated"];

/**
 * @param {any} value
 * @returns {boolean} True when the value is an object that is not a list.
 */
function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * @param {any} value
 * @returns {boolean} True when the value is a whole number of 0 or more.
 */
function isCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

/**
 * @param {any} value
 * @returns {boolean} True when the value is null or a time of 0 or more.
 */
function isTimeOrNull(value) {
  return value === null || timeOrNull(value) !== null;
}

/**
 * @param {any} value
 * @returns {boolean} True when the value is a length of a mode.
 */
function isLength(value) {
  return LEAD_CHOICES.length.includes(value);
}

/**
 * Reads the seats of a saved state. All seats of a loaded state are away.
 * @param {any} list
 * @returns {Seat[] | null} Null when the list is not a list of correct seats.
 */
function readSeats(list) {
  if (!Array.isArray(list) || list.length > MAX_SEATS) return null;
  /** @type {Seat[]} */
  const seats = [];
  for (const seat of list) {
    if (!isRecord(seat) || !isSeatId(seat.id) || !isAvatarId(seat.avatar) || !Number.isSafeInteger(seat.score)) return null;
    if (seat.name === "" || cleanName(seat.name) !== seat.name) return null;
    if (seats.some((other) => other.id === seat.id || other.avatar === seat.avatar)) return null;
    seats.push({ id: seat.id, name: seat.name, avatar: seat.avatar, score: seat.score, connected: false });
  }
  return seats;
}

/**
 * Reads the show of a saved state.
 * @param {any} show
 * @returns {GameState["show"]} Null when the value is not a correct show.
 */
function readShow(show) {
  if (!isRecord(show) || !Array.isArray(show.modes) || show.modes.length === 0) return null;
  if (!show.modes.every((/** @type {any} */ id) => typeof id === "string")) return null;
  if (new Set(show.modes).size !== show.modes.length) return null;
  if (!isCount(show.index) || show.index >= show.modes.length) return null;
  if (!isLength(show.length) || typeof show.lastIsFull !== "boolean") return null;
  if (show.answerGrace !== undefined && typeof show.answerGrace !== "boolean") return null;
  const base = { modes: show.modes.slice(), index: show.index, length: show.length, lastIsFull: show.lastIsFull,
    ...(show.answerGrace ? { answerGrace: true } : {}) };
  if (show.cycles === undefined) return show.mixTotal === undefined && show.round === undefined && show.pending === undefined ? base : null;
  const { cycles, round, pending, mixTotal } = show;
  const count = show.modes.length;
  if (!validMix(cycles, count, mixTotal) || show.lastIsFull || !isCount(round) || !Array.isArray(pending)) return null;
  const limit = mixTotal ?? count * cycles;
  if (round + pending.length > limit) return null;
  // Skips may remove any number of turns, but never add a cycle or reorder it.
  let slot = show.index;
  while (slot < round - 1) slot += count;
  for (const index of pending) {
    if (!isCount(index) || index >= count) return null;
    do slot++; while (slot % count !== index);
  }
  if (slot >= limit) return null;
  return { ...base, cycles, ...(mixTotal ? { mixTotal } : {}), round, pending: pending.slice() };
}

/**
 * Reads the phase of a saved state.
 * @param {any} phase
 * @param {GameState["show"]} show
 * @returns {Phase | null} Null when the value is not a correct phase.
 */
function readPhase(phase, show) {
  if (!isRecord(phase) || !isCount(phase.id) || typeof phase.name !== "string") return null;
  if (!isTimeOrNull(phase.totalMs) || !isTimeOrNull(phase.remainingMs) || !isTimeOrNull(phase.silentMs)) return null;
  if (timeOrNull(phase.minMs) === null || timeOrNull(phase.elapsedMs) === null) return null;
  if (typeof phase.awaitsNarration !== "boolean" || ![null, "played", "silent"].includes(phase.narration)) return null;
  // A phase that waits for a clip always has a timer.
  if (phase.awaitsNarration && phase.totalMs === null) return null;
  // A saved writing phase created before text delivery grace has no graceMs.
  // Finish it on its old clock and apply grace to subsequent rounds.
  const grace = show?.answerGrace && DELIVERY_PHASES.has(phase.name) && !phase.awaitsNarration && phase.totalMs !== null
    && (PICK_PHASES.has(phase.name) || phase.graceMs !== undefined);
  if (grace) {
    if (timeOrNull(phase.graceMs) === null || phase.graceMs > ANSWER_GRACE_MS || phase.remainingMs === null) return null;
    if (phase.remainingMs && phase.graceMs !== ANSWER_GRACE_MS) return null;
  } else if (phase.graceMs !== undefined) return null;
  const say = phase.say;
  if (say !== null) {
    if (!isRecord(say) || (say.role !== "announcer" && say.role !== "narrator") || !Array.isArray(say.lines)) return null;
    if (!say.lines.every((/** @type {any} */ line) => typeof line === "string")) return null;
  }
  return {
    id: phase.id,
    name: phase.name,
    totalMs: phase.totalMs,
    remainingMs: phase.remainingMs,
    ...(grace ? { graceMs: phase.graceMs } : {}),
    minMs: phase.minMs,
    elapsedMs: phase.elapsedMs,
    awaitsNarration: phase.awaitsNarration,
    silentMs: phase.silentMs,
    narration: phase.narration,
    say: say === null ? null : { role: say.role, lines: say.lines.slice() },
  };
}

/**
 * Reads the current mode of a saved state. The mode must be the mode at the position of the show,
 * with the data version of its module.
 * @param {any} mode
 * @param {NonNullable<GameState["show"]>} show
 * @param {ModeModule[]} modes
 * @returns {GameState["mode"]} Null when the value is not a correct mode.
 */
function readMode(mode, show, modes) {
  if (!isRecord(mode) || mode.id !== show.modes[show.index]) return null;
  const module = findMode(modes, mode.id);
  // The data of a different version of the mode is not safe to use.
  if (!module || mode.version !== modeVersion(module)) return null;
  const isLast = show.index === show.modes.length - 1;
  if (mode.length !== (show.lastIsFull && isLast ? "full" : show.length)) return null;
  if (mode.weight !== (show.cycles ? 1 : modeWeight(show.index, show.modes.length))) return null;
  if (!Array.isArray(mode.items) || !mode.items.every(isRecord) || mode.data === undefined) return null;
  const cue = mode.lastReaction;
  const valid = cue && isCount(cue.number) && typeof cue.line === "string" && /^[a-z]{1,16}$/.test(cue.line);
  return { id: mode.id, version: mode.version, length: mode.length, weight: mode.weight, items: mode.items, data: mode.data,
    ...(valid ? { lastReaction: { number: cue.number, line: cue.line } } : {}) };
}

/**
 * Reads a saved state. It checks the type of each field that the engine reads, and it does not
 * copy a field that the engine does not know.
 * @param {any} saved
 * @param {ModeModule[]} modes
 * @returns {GameState | null} Null when the value is not a correct state of this schema version.
 */
function readState(saved, modes) {
  if (!isRecord(saved) || saved.schema !== SCHEMA) return null;
  if (typeof saved.room !== "string" || !STAGES.includes(saved.stage)) return null;
  if (!Number.isInteger(saved.seed) || saved.seed < 0 || saved.seed > 0xffffffff || !isCount(saved.phaseCount)) return null;
  const seats = readSeats(saved.seats);
  if (!seats) return null;
  if (saved.leadId !== null && !seats.some((seat) => seat.id === saved.leadId)) return null;
  const queue = saved.queue;
  if (!isRecord(queue) || !Object.values(queue).every((list) => Array.isArray(list) && list.every(isRecord))) return null;

  const show = saved.show === null ? null : readShow(saved.show);
  if (saved.show !== null && !show) return null;
  if (saved.parked !== undefined && !show?.pending) return null;
  if (seats.some((seat) => seat.score < 0) && !show?.modes.slice(0, show.cycles ? undefined : show.index + 1).includes("bluff")) return null;
  const playing = saved.stage === "playing";
  // The state has a mode and a phase during a mode, and only then.
  if (playing !== (saved.mode !== null) || playing !== (saved.phase !== null)) return null;
  if ((playing || saved.stage === "between") && !show) return null;
  if (saved.stage === "between" && show && (show.pending ? !show.pending.length : show.index >= show.modes.length - 1)) return null;
  const mode = playing && show ? readMode(saved.mode, show, modes) : null;
  const phase = playing ? readPhase(saved.phase, show) : null;
  if (playing && (!mode || !phase || phase.id !== saved.phaseCount)) return null;

  /** @type {GameState["parked"]} */
  let parked;
  if (show?.pending) {
    if ((playing && !show.round) || saved.stage === "lobby" || (saved.stage === "final" && show.pending.length)) return null;
    if (!show.modes.every((id) => findMode(modes, id))) return null;
    if (saved.parked !== undefined) {
      if (!isRecord(saved.parked)) return null;
      parked = {};
      for (const [id, entry] of Object.entries(saved.parked)) {
        const index = show.modes.indexOf(id);
        if (!isRecord(entry) || !show.pending.includes(index) || id === mode?.id || Object.hasOwn(queue, id)) return null;
        const heldMode = readMode(entry.mode, { ...show, index }, modes);
        const heldPhase = readPhase(entry.phase, show);
        if (!heldMode || !heldPhase || heldPhase.id >= saved.phaseCount) return null;
        if (!["timer", "narration", "silent", "skip"].includes(entry.reason)) return null;
        if (entry.reason !== "skip" && ![SCORES_PHASE, "closed"].includes(heldPhase.name)) return null;
        parked[id] = { mode: heldMode, phase: heldPhase, reason: entry.reason };
      }
    }
    for (const index of show.pending) {
      const id = show.modes[index];
      if (id !== mode?.id && !parked?.[id] && !Object.hasOwn(queue, id)) return null;
    }
  }

  return {
    schema: SCHEMA,
    room: saved.room,
    // A tone that the engine does not know becomes the tone for all ages.
    tone: TONES.includes(saved.tone) ? saved.tone : "family",
    stage: saved.stage,
    seats,
    leadId: saved.leadId,
    paused: true,
    held: true,
    seed: saved.seed,
    show,
    mode,
    ...(parked ? { parked } : {}),
    phase,
    phaseCount: saved.phaseCount,
    queue: { ...queue },
  };
}

/**
 * Turns saved text back into a state. A loaded state is paused and held, and all its seats are away,
 * because the phones must connect again after a reload of the host page. The game continues with
 * the host event "resume".
 * The function gives null for text that is not a correct state: a different schema version, a
 * field of the wrong type, a mode that the list does not have, or mode data of a different
 * version. It also makes the host view and one seat view, and gives null when one of them throws.
 * @param {string} text
 * @param {ModeModule[]} modes The list of mode modules, from modes/index.js.
 * @returns {GameState | null}
 */
export function loadState(text, modes) {
  if (!Array.isArray(modes)) throw new TypeError("loadState needs the list of mode modules.");
  try {
    const saved = JSON.parse(text);
    let state = readState(saved, modes);
    if (!state) return null;
    // A saved phase with no screen any more must advance before anyone sees the held game.
    // Use its normal timer transition so it keeps the current question and gets a fresh phase id.
    if (state.mode && state.phase && findMode(modes, state.mode.id)?.retiredPhases?.includes(state.phase.name)) {
      // Resolve the old pending action with the players who were present at save
      // time (e.g. a Share wedge). A restored room still waits for every phone.
      const seats = state.seats.map((seat, i) => ({ ...seat, connected: saved.seats[i].connected === true }));
      state = callMode({ ...state, seats }, modes, { type: "phaseEnd", reason: "timer" }, []);
      state.seats = state.seats.map((seat) => ({ ...seat, connected: false }));
    }
    const first = state.seats[0]?.id || "";
    hostView(state, modes);
    seatView(state, modes, first);
    for (const { mode, phase } of Object.values(state.parked || {})) {
      const held = { ...state, stage: /** @type {"playing"} */ ("playing"), mode, phase };
      makeModeView(held, modes, null);
      if (first) makeModeView(held, modes, state.seats[0]);
    }
    return state;
  } catch (error) {
    return null;
  }
}
