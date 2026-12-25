// Tools for the tests of the mode "Rapid Fire". They play the mode through the reducer.
import { createGame, currentPhaseId, reduce } from "../site/js/game/engine.js";
import { modes } from "../site/js/game/modes/index.js";
import { INPUT_MS, REVEAL_MIN_MS, WHEEL_MS } from "../site/js/game/modes/rapid-fire.js";
import { SCORES_MS } from "../site/js/game/phases.js";
import { deepFreeze, join } from "./helpers.js";

export const MODES = modes;

/**
 * Makes pack items for the pack "trivia". Item number 1 has the id "t1".
 * @param {number} count
 * @returns {any[]}
 */
export function makeItems(count) {
  return Array.from({ length: count }, (unused, index) => {
    const number = index + 1;
    return {
      id: "t" + number,
      topic: "Topic " + (number % 3),
      level: 1 + (number % 3),
      tone: "family",
      q: "What is the right answer of question " + number + "?",
      a: "Right " + number,
      w: ["Wrong " + number + " a", "Wrong " + number + " b", "Wrong " + number + " c"],
      fact: number % 2 === 1 ? "This is a fact about answer " + number + "." : "",
      src: "https://example.com/" + number,
    };
  });
}

/**
 * Does events one after the other and gives the last state. With "frozen", a change of the input
 * throws an error.
 * @param {any} state
 * @param {any[]} events
 * @param {boolean} [frozen]
 * @returns {any}
 */
export function send(state, events, frozen = true) {
  let current = state;
  for (const event of events) {
    current = reduce(frozen ? deepFreeze(current) : current, event, MODES).state;
  }
  return current;
}

/**
 * Starts a show with only the mode "Rapid Fire". The state is in the "intro" phase.
 * @param {number} players The number of seats: "s1", "s2" and so on.
 * @param {{ seed?: number, length?: "short" | "full", questions?: number }} [options]
 * @returns {any}
 */
export function startGame(players, options = {}) {
  const joins = Array.from({ length: players }, (unused, index) => join(index + 1));
  const start = {
    type: "startShow",
    modes: ["rapid-fire"],
    length: options.length || "full",
    lastIsFull: false,
    items: { "rapid-fire": makeItems(options.questions === undefined ? 10 : options.questions) },
  };
  return send(createGame("ROOM", options.seed === undefined ? 1 : options.seed), [...joins, start]);
}

/** Makes the event of a tick. */
export function tick(ms) {
  return { type: "tick", ms };
}

/** Makes the event that says that the clip of the current phase ended. */
export function clipEnded(state) {
  return { type: "narrationDone", phaseId: state.phase.id };
}

/** Makes the event of an intent in the current phase. */
export function intent(state, seatId, kind, value) {
  return { type: "intent", seatId, phaseId: currentPhaseId(state), kind, value };
}

/** Gives the position of the right answer of the current question. Only a test can know it. */
export function rightOption(state) {
  return state.mode.data.correct;
}

/** Gives the position of a wrong answer of the current question. */
export function wrongOption(state) {
  return (state.mode.data.correct + 1) % 4;
}

/**
 * Goes from the "intro" phase or the "reading" phase to the "input" phase.
 * @param {any} state
 * @returns {any}
 */
export function openInput(state) {
  let current = state;
  if (current.phase.name === "intro") current = send(current, [clipEnded(current)]);
  if (current.phase.name === "reading") current = send(current, [clipEnded(current)]);
  return current;
}

/**
 * Plays the "input" phase. Each seat of the plan answers at its time. Then the phase ends.
 * @param {any} state A state in the "input" phase.
 * @param {Object<string, { atMs: number, right: boolean }>} plan The answer of each seat that answers.
 * @returns {any} The state in the "reveal" phase.
 */
export function playInput(state, plan) {
  let current = state;
  let now = 0;
  const order = Object.entries(plan).sort((a, b) => a[1].atMs - b[1].atMs);
  for (const [seatId, entry] of order) {
    if (entry.atMs > now) current = send(current, [tick(entry.atMs - now)]);
    now = entry.atMs;
    const option = entry.right ? rightOption(current) : wrongOption(current);
    current = send(current, [intent(current, seatId, "answer", option)]);
  }
  return send(current, [tick(INPUT_MS)]);
}

/**
 * Goes from the "reveal" phase to the phase after the question: the "reading" phase of the next
 * question, or the end of the mode. The spinner starts the wheel immediately.
 * @param {any} state A state in the "reveal" phase.
 * @param {(state: any) => void} [watch] The function gets the state of each phase on the way.
 * @returns {any}
 */
export function finishQuestion(state, watch) {
  let current = send(state, [tick(REVEAL_MIN_MS), clipEnded(state)]);
  if (watch) watch(current);
  if (current.phase.name === "spin") {
    current = send(current, [intent(current, current.mode.data.result.spinnerId, "spin", null)]);
    if (watch) watch(current);
  }
  if (current.phase.name === "wheel") {
    current = send(current, [tick(WHEEL_MS)]);
    if (watch) watch(current);
  }
  return send(current, [tick(SCORES_MS)]);
}
