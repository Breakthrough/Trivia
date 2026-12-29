// The phases that all modes share. docs/rules.md, section "Phases", has the rules.
// A mode uses these functions to make the PhaseSpec of a phase.

/** @typedef {import("./types.js").PhaseSpec} PhaseSpec */
/** @typedef {import("./types.js").Seat} Seat */

/** The time of the "intro" phase without a clip. */
export const INTRO_SILENT_MS = 4000;

/** The longest time of the "reveal" phase, for both voice playback and silent read time. */
export const REVEAL_MAX_MS = 9000;

/**
 * The name of the phase that shows the score changes. The players get the points of a question when
 * this phase starts. A mode must use this name, because a skip in this phase flags no item.
 */
export const SCORES_PHASE = "scores";

/** The time of the "scores" phase. */
export const SCORES_MS = 4000;
export const QUICK_SCORES_MS = 2000;

/** When all connected seats have answered, the "input" phase ends after this time. */
export const ALL_ANSWERED_MS = 1000;

/**
 * Gives the read time of a text without a clip: 2 seconds plus 0.06 seconds for each character.
 * @param {string} text
 * @returns {number} The time in milliseconds.
 */
export function readTimeMs(text) {
  return 2000 + 60 * String(text).length;
}

/**
 * Makes the "intro" phase: the announcer starts the mode or the round.
 * @param {string[]} lines The clip ids of the announcer.
 * @returns {PhaseSpec}
 */
export function introPhase(lines) {
  return { name: "intro", say: { role: "announcer", lines }, silentMs: INTRO_SILENT_MS };
}

/**
 * Makes the "reading" phase: the narrator reads the question.
 * @param {string[]} lines The clip ids of the narrator.
 * @param {string} text    The text that the narrator reads. It gives the read time without a clip.
 * @returns {PhaseSpec}
 */
export function readingPhase(lines, text) {
  return { name: "reading", say: { role: "narrator", lines }, silentMs: readTimeMs(text) };
}

/**
 * Makes the "reveal" phase: the narrator gives the answer. The phase lasts at most REVEAL_MAX_MS
 * for both voice playback and silent read time.
 * @param {string[]} lines The clip ids of the narrator.
 * @param {string} text    The text that the narrator reads. It gives the read time without a clip.
 * @param {number} minMs   The least time of the phase.
 * @returns {PhaseSpec}
 */
export function revealPhase(lines, text, minMs) {
  return {
    name: "reveal",
    say: { role: "narrator", lines },
    timerMs: REVEAL_MAX_MS,
    minMs,
    silentMs: Math.min(readTimeMs(text), REVEAL_MAX_MS),
  };
}

/**
 * Makes the "scores" phase: the screen shows the score changes.
 * @returns {PhaseSpec}
 */
export function scoresPhase() {
  return { name: SCORES_PHASE, timerMs: SCORES_MS };
}

/**
 * Tells if all connected seats have an entry in the answers. It is false when no seat is connected,
 * so a game without phones does not hurry.
 * @param {Seat[]} seats
 * @param {Object<string, any>} answers The answers by seat id.
 * @returns {boolean}
 */
export function allAnswered(seats, answers) {
  const connected = seats.filter((seat) => seat.connected);
  return connected.length > 0 && connected.every((seat) => Object.prototype.hasOwnProperty.call(answers, seat.id));
}
