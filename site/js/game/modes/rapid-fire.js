// The mode "Rapid Fire": multiple choice, speed points, a streak and a bonus wheel.
// docs/rules.md has the rules. This file is the reference for the other modes.
//
// A pack item has the keys id, topic, level, tone, q, a, w, fact and src. "a" is the right answer
// and "w" holds three wrong answers.
//
// The phases of the mode are:
//   intro    The announcer starts the mode.
//   reading  The narrator reads the question. The options are not on the screen yet.
//   input    The phones accept one answer for each seat.
//   reveal   The screen shows the right answer.
//   spin     The fastest correct player starts the wheel from the phone.
//   wheel    The wheel turns and stops on a wedge.
//   scores   The players get the points of the question and of the wheel.
// A question goes from "reading" to "scores". Without a correct answer, there is no "spin" and no
// "wheel". The players get all points of a question when "scores" starts, so a skip before that
// gives no points.

import { ALL_ANSWERED_MS, allAnswered, introPhase, readingPhase, revealPhase, scoresPhase } from "../phases.js";
import { pick, randomInt, shuffle } from "../random.js";
import { speedPoints, weighted } from "../scoring.js";

/** @typedef {import("../types.js").Effect} Effect */
/** @typedef {import("../types.js").Length} Length */
/** @typedef {import("../types.js").ModeContext} ModeContext */
/** @typedef {import("../types.js").ModeEvent} ModeEvent */
/** @typedef {import("../types.js").ModeModule} ModeModule */
/** @typedef {import("../types.js").ModeStep} ModeStep */
/** @typedef {import("../types.js").Seat} Seat */

/**
 * @typedef {Object} Answer
 * @property {number} option The position of the option that the seat selected.
 * @property {number} leftMs The time that was left on the timer.
 * @property {number} order  The number of answers that came before this answer.
 */

/**
 * @typedef {Object} Result
 * The result of a question, from the "reveal" phase on. The players do not have these points yet.
 * @property {Object<string, number>} points   The points of each correct seat, before the weight.
 * @property {Object<string, number>} streaks  The new number of correct answers in a row of each seat.
 * @property {string | null} spinnerId         The fastest correct seat. Null when no seat is correct.
 */

/**
 * @typedef {Object} Spin
 * The result of the wheel, from the "wheel" phase on.
 * @property {string} spinnerId
 * @property {number} wedge                    The position of the wedge in WEDGES.
 * @property {string | null} victimId          The seat that loses points to the spinner, for "steal".
 * @property {Object<string, number>} points   The points of the wedge for each seat, before the weight.
 */

/**
 * @typedef {Object} Data
 * The private state of the mode.
 * @property {number} index                       The position of the current question. -1 in the intro.
 * @property {string[]} options                   The four options in the order that the players see.
 * @property {number} correct                     The position of the right answer in the options.
 * @property {Object<string, Answer>} answers     The answer of each seat for the current question.
 * @property {Object<string, number>} streaks     The correct answers in a row of each seat, without
 *                                                the current question.
 * @property {Result | null} result
 * @property {Spin | null} wheel
 * @property {Object<string, number> | null} changes  In the "scores" phase: the points that each seat
 *                                                got for the question and the wheel, with the weight.
 */

/** The number of questions for each length. */
export const QUESTIONS = Object.freeze({ full: 10, short: 6 });

/** The time of the timer for an answer. */
export const INPUT_MS = 12000;

/** A correct answer gets speed points with this base. */
export const BASE_POINTS = 1000;

/** From this number of correct answers in a row, each correct answer gets the streak points. */
export const STREAK_START = 3;
export const STREAK_POINTS = 100;

/** The least time of the "reveal" phase. */
export const REVEAL_MIN_MS = 3000;

/** The spinner has this time to start the wheel. Then the game starts it. */
export const SPIN_MS = 8000;

/** The wheel turns for this time. */
export const WHEEL_MS = 6000;

/**
 * The 12 wedges of the wheel, in their order on the wheel.
 * - "plus": the spinner gets the value.
 * - "double": the spinner gets the points of this question a second time.
 * - "steal": the spinner takes the value from the leader.
 * - "share": each other connected player gets the value.
 * - "whiff": nothing.
 */
export const WEDGES = Object.freeze([
  Object.freeze({ kind: "plus", value: 100 }),
  Object.freeze({ kind: "share", value: 100 }),
  Object.freeze({ kind: "plus", value: 300 }),
  Object.freeze({ kind: "whiff", value: 0 }),
  Object.freeze({ kind: "plus", value: 200 }),
  Object.freeze({ kind: "double", value: 0 }),
  Object.freeze({ kind: "plus", value: 500 }),
  Object.freeze({ kind: "share", value: 100 }),
  Object.freeze({ kind: "plus", value: 200 }),
  Object.freeze({ kind: "steal", value: 200 }),
  Object.freeze({ kind: "plus", value: 400 }),
  Object.freeze({ kind: "whiff", value: 0 }),
]);

/** The clip ids of the announcer lines of the mode. */
export const LINES = Object.freeze({
  intro: "rapid-fire/intro",
  spin: "rapid-fire/spin",
  nobody: "rapid-fire/nobody",
  wheel: "rapid-fire/wheel-",
});

/**
 * @param {any} item A pack item.
 * @param {"q" | "a" | "fact"} part
 * @returns {string} The clip id of a part of the item.
 */
function clipOf(item, part) {
  return "trivia/" + item.id + "/" + part;
}

/**
 * @param {Object<string, any>} map
 * @param {string} key
 * @returns {any} The value of the key, or undefined when the map does not have the key.
 */
function own(map, key) {
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
}

/**
 * @param {ModeContext} ctx
 * @returns {string} The name of the current phase.
 */
function phaseName(ctx) {
  return ctx.phase ? ctx.phase.name : "intro";
}

/**
 * @param {ModeContext} ctx
 * @returns {ModeStep}
 */
function start(ctx) {
  /** @type {Data} */
  const data = { index: -1, options: [], correct: -1, answers: {}, streaks: {}, result: null, wheel: null, changes: null };
  if (ctx.items.length === 0) return { data, done: true };
  return { data, phase: introPhase([LINES.intro]) };
}

/**
 * @param {Data} data
 * @param {ModeEvent} event
 * @param {ModeContext} ctx
 * @returns {ModeStep}
 */
function step(data, event, ctx) {
  const name = phaseName(ctx);
  if (event.type === "phaseEnd") {
    const skipped = event.reason === "skip";
    if (name === "intro") return askQuestion(data, 0, ctx);
    if (name === "scores" || skipped) return askQuestion(data, data.index + 1, ctx);
    if (name === "reading") return { data, phase: { name: "input", timerMs: INPUT_MS }, effects: [{ type: "sfx", name: "go" }] };
    if (name === "input") return reveal(data, ctx);
    if (name === "reveal") return afterReveal(data, ctx);
    if (name === "spin") return spin(data, ctx);
    return giveScores(data, ctx);
  }
  if (event.type === "intent") {
    if (name === "input" && event.kind === "answer") return answer(data, event.seatId, event.value, ctx);
    if (name === "spin" && event.kind === "spin" && data.result && event.seatId === data.result.spinnerId) return spin(data, ctx);
    return { data };
  }
  if (event.type === "seatsChanged") {
    if (name === "input" && allAnswered(ctx.seats, data.answers)) return { data, endPhaseInMs: ALL_ANSWERED_MS };
    // The game does not wait for a spinner who is away.
    if (name === "spin" && !isConnected(ctx.seats, data.result && data.result.spinnerId)) return spin(data, ctx);
  }
  return { data };
}

/**
 * Starts the question at this position, or ends the mode after the last question.
 * @param {Data} data
 * @param {number} index
 * @param {ModeContext} ctx
 * @returns {ModeStep}
 */
function askQuestion(data, index, ctx) {
  const cleared = { ...data, answers: {}, result: null, wheel: null, changes: null };
  if (index >= ctx.items.length) return { data: cleared, done: true };
  const item = ctx.items[index];
  const texts = [item.a, ...(Array.isArray(item.w) ? item.w : [])];
  // The mode shuffles the positions, so equal texts cannot confuse the position of the right answer.
  const order = shuffle(texts.map((unused, position) => position), ctx.random);
  return {
    data: { ...cleared, index, options: order.map((position) => String(texts[position])), correct: order.indexOf(0) },
    phase: readingPhase([clipOf(item, "q")], item.q),
  };
}

/**
 * Records the answer of a seat. The first answer counts.
 * @param {Data} data
 * @param {string} seatId
 * @param {any} option The value from the phone.
 * @param {ModeContext} ctx
 * @returns {ModeStep}
 */
function answer(data, seatId, option, ctx) {
  if (!Number.isInteger(option) || option < 0 || option >= data.options.length) return { data };
  if (own(data.answers, seatId) !== undefined || !ctx.phase) return { data };
  // The time comes from the full timer. The timer of the phase can be shorter after all seats answered.
  const leftMs = Math.max(0, INPUT_MS - ctx.phase.elapsedMs);
  const answers = { ...data.answers, [seatId]: { option, leftMs, order: Object.keys(data.answers).length } };
  const next = { ...data, answers };
  return allAnswered(ctx.seats, answers) ? { data: next, endPhaseInMs: ALL_ANSWERED_MS } : { data: next };
}

/**
 * Finds the points and the streak of each seat, and the fastest correct seat. Starts the "reveal" phase.
 * @param {Data} data
 * @param {ModeContext} ctx
 * @returns {ModeStep}
 */
function reveal(data, ctx) {
  /** @type {Object<string, number>} */
  const points = {};
  /** @type {Object<string, number>} */
  const streaks = {};
  /** @type {Answer | null} */
  let fastest = null;
  let spinnerId = null;
  for (const seat of ctx.seats) {
    /** @type {Answer | undefined} */
    const given = own(data.answers, seat.id);
    if (!given || given.option !== data.correct) {
      streaks[seat.id] = 0;
      continue;
    }
    const streak = (own(data.streaks, seat.id) || 0) + 1;
    streaks[seat.id] = streak;
    points[seat.id] = speedPoints(BASE_POINTS, given.leftMs, INPUT_MS) + (streak >= STREAK_START ? STREAK_POINTS : 0);
    // With equal times, the answer that the host got first is the fastest.
    if (!fastest || given.leftMs > fastest.leftMs || (given.leftMs === fastest.leftMs && given.order < fastest.order)) {
      fastest = given;
      spinnerId = seat.id;
    }
  }
  const item = ctx.items[data.index];
  const lines = item.fact ? [clipOf(item, "a"), clipOf(item, "fact")] : [clipOf(item, "a")];
  const text = item.fact ? item.a + " " + item.fact : String(item.a);
  return {
    data: { ...data, result: { points, streaks, spinnerId } },
    phase: revealPhase(lines, text, REVEAL_MIN_MS),
    effects: [{ type: "sfx", name: "reveal" }],
  };
}

/**
 * @param {Seat[]} seats
 * @param {string | null} seatId
 * @returns {boolean} True when the game has the seat and the seat is connected.
 */
function isConnected(seats, seatId) {
  return seats.some((seat) => seat.id === seatId && seat.connected);
}

/**
 * After the reveal, the fastest correct player gets the wheel. Without a correct player, there is no spin.
 * @param {Data} data
 * @param {ModeContext} ctx
 * @returns {ModeStep}
 */
function afterReveal(data, ctx) {
  const result = /** @type {Result} */ (data.result);
  const spinner = ctx.seats.find((seat) => seat.id === result.spinnerId);
  if (!spinner) return giveScores(data, ctx);
  if (!spinner.connected) return spin(data, ctx);
  return {
    data,
    phase: { name: "spin", timerMs: SPIN_MS },
    effects: [{ type: "say", role: "announcer", lines: ["nick/" + spinner.avatar, LINES.spin], phaseId: null }],
  };
}

/**
 * Selects a wedge at random and finds its points. Starts the "wheel" phase.
 * @param {Data} data
 * @param {ModeContext} ctx
 * @returns {ModeStep}
 */
function spin(data, ctx) {
  const result = /** @type {Result} */ (data.result);
  const spinner = ctx.seats.find((seat) => seat.id === result.spinnerId);
  // A spinner who left the game gets no wheel.
  if (!spinner) return giveScores(data, ctx);
  const position = randomInt(WEDGES.length, ctx.random);
  const wedge = WEDGES[position];
  /** @type {Object<string, number>} */
  const points = {};
  let victimId = null;
  if (wedge.kind === "plus") points[spinner.id] = wedge.value;
  if (wedge.kind === "double") points[spinner.id] = own(result.points, spinner.id) || 0;
  if (wedge.kind === "share") {
    for (const seat of ctx.seats) {
      if (seat.id !== spinner.id && seat.connected) points[seat.id] = wedge.value;
    }
  }
  if (wedge.kind === "steal") {
    // The leader is the seat with the most points after this question. The spinner does not count,
    // so a spinner who is the leader takes from second place.
    const total = (/** @type {Seat} */ seat) => seat.score + weighted(own(result.points, seat.id) || 0, ctx.weight);
    const others = ctx.seats.filter((seat) => seat.id !== spinner.id);
    const most = Math.max(...others.map(total));
    const leaders = others.filter((seat) => total(seat) === most);
    if (leaders.length > 0) {
      const victim = leaders.length === 1 ? leaders[0] : pick(leaders, ctx.random);
      // The spinner takes at most the points that the leader has.
      const taken = Math.min(wedge.value, total(victim) / ctx.weight);
      if (taken > 0) {
        points[spinner.id] = taken;
        points[victim.id] = -taken;
        victimId = victim.id;
      }
    }
  }
  return {
    data: { ...data, wheel: { spinnerId: spinner.id, wedge: position, victimId, points } },
    phase: { name: "wheel", timerMs: WHEEL_MS },
    effects: [{ type: "sfx", name: "wheel" }],
  };
}

/**
 * Gives the points of the question and of the wheel to the players. Starts the "scores" phase.
 * @param {Data} data
 * @param {ModeContext} ctx
 * @returns {ModeStep}
 */
function giveScores(data, ctx) {
  const result = /** @type {Result} */ (data.result);
  const points = { ...result.points };
  if (data.wheel) {
    for (const [seatId, value] of Object.entries(data.wheel.points)) points[seatId] = (points[seatId] || 0) + value;
  }
  /** @type {Object<string, number>} */
  const changes = {};
  for (const [seatId, value] of Object.entries(points)) changes[seatId] = weighted(value, ctx.weight);
  /** @type {Effect[]} */
  const effects = [{ type: "sfx", name: "scores" }];
  const line = data.wheel ? LINES.wheel + WEDGES[data.wheel.wedge].kind : result.spinnerId === null ? LINES.nobody : null;
  if (line) effects.push({ type: "say", role: "announcer", lines: [line], phaseId: null });
  return {
    data: { ...data, streaks: { ...data.streaks, ...result.streaks }, changes },
    points,
    phase: scoresPhase(),
    effects,
  };
}

/**
 * @param {Data} data
 * @param {ModeContext} ctx
 * @returns {any} The pack item of the current question, or null in the intro.
 */
function currentItem(data, ctx) {
  return data.index >= 0 ? ctx.items[data.index] || null : null;
}

/**
 * @param {Object<string, number>} points Points before the weight.
 * @param {number} weight
 * @returns {Object<string, number>} The points with the weight.
 */
function withWeight(points, weight) {
  /** @type {Object<string, number>} */
  const result = {};
  for (const [seatId, value] of Object.entries(points)) result[seatId] = weighted(value, weight);
  return result;
}

/**
 * Gives the data for the big screen. The right answer is in it from the "reveal" phase on.
 * @param {Data} data
 * @param {ModeContext} ctx
 * @returns {any}
 */
function hostView(data, ctx) {
  const name = phaseName(ctx);
  const item = currentItem(data, ctx);
  const result = data.result;
  /** @type {Object<string, number>} */
  const picks = {};
  for (const [seatId, given] of Object.entries(data.answers)) picks[seatId] = given.option;
  return {
    number: data.index + 1,
    count: ctx.items.length,
    topic: item ? item.topic || null : null,
    level: item ? item.level || null : null,
    question: item ? item.q : null,
    options: item && name !== "reading" ? data.options : null,
    answered: Object.keys(data.answers),
    correct: result ? data.correct : null,
    fact: result && item ? item.fact || null : null,
    picks: result ? picks : null,
    points: result ? withWeight(result.points, ctx.weight) : null,
    streaks: result ? result.streaks : data.streaks,
    spinnerId: result ? result.spinnerId : null,
    wedges: WEDGES,
    wheel: data.wheel && {
      spinnerId: data.wheel.spinnerId,
      wedge: data.wheel.wedge,
      kind: WEDGES[data.wheel.wedge].kind,
      value: WEDGES[data.wheel.wedge].value,
      victimId: data.wheel.victimId,
      points: withWeight(data.wheel.points, ctx.weight),
    },
    changes: data.changes,
  };
}

/**
 * Gives the data for the phone of one seat. It has the answer of this seat only. The right answer
 * is in it from the "reveal" phase on, and the result of the wheel from the "scores" phase on.
 * @param {Data} data
 * @param {ModeContext} ctx
 * @param {Seat} seat
 * @returns {any}
 */
function seatView(data, ctx, seat) {
  const name = phaseName(ctx);
  const item = currentItem(data, ctx);
  const result = data.result;
  /** @type {Answer | undefined} */
  const given = own(data.answers, seat.id);
  const isSpinner = result !== null && result.spinnerId === seat.id;
  const wheel = data.changes ? data.wheel : null;
  return {
    number: data.index + 1,
    count: ctx.items.length,
    question: item ? item.q : null,
    options: item && name !== "reading" ? data.options : null,
    answer: given ? given.option : null,
    correct: result ? data.correct : null,
    points: result ? weighted(own(result.points, seat.id) || 0, ctx.weight) : null,
    streak: own(result ? result.streaks : data.streaks, seat.id) || 0,
    isSpinner,
    canSpin: isSpinner && name === "spin",
    wheel: wheel && {
      spinnerId: wheel.spinnerId,
      kind: WEDGES[wheel.wedge].kind,
      value: WEDGES[wheel.wedge].value,
      points: weighted(own(wheel.points, seat.id) || 0, ctx.weight),
    },
    change: data.changes ? own(data.changes, seat.id) || 0 : null,
  };
}

/** @type {ModeModule} */
export const mode = {
  id: "rapid-fire",
  title: "Rapid Fire",
  version: 1,
  minPlayers: 2,
  pack: "trivia",
  itemCount: (length) => QUESTIONS[length],
  start,
  step,
  currentItem,
  hostView,
  seatView,
};
