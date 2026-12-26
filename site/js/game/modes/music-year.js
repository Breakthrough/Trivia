// Guess the Year. The host handles optional playback. All phases run on the game clock.
import { ALL_ANSWERED_MS, INTRO_SILENT_MS, allAnswered, scoresPhase } from "../phases.js";
import { shuffle } from "../random.js";
import { weighted } from "../scoring.js";

export const QUESTIONS = Object.freeze({ short: 5, full: 10 });
export const READING_MS = 4000;
export const INPUT_MS = 20000;
export const REVEAL_MS = 6000;
export const BASE_POINTS = 1000;
const LAST_YEAR = 2026;
const TITLE = "Guess the Year";

/** @typedef {import("../types.js").ModeContext} ModeContext */
/** @typedef {import("../types.js").ModeStep} ModeStep */
/** @typedef {Object<string, number>} BySeat */
/**
 * @typedef {Object} Data
 * @property {number[]} playlist Positions of valid songs in the host's ordered items.
 * @property {number} index
 * @property {string[]} options
 * @property {number} correct
 * @property {BySeat} answers
 * @property {BySeat} streaks
 * @property {{points: BySeat, streaks: BySeat} | null} result Pending until the scores phase.
 * @property {BySeat | null} changes
 */

/** @param {ModeContext} ctx @returns {ModeStep} */
function start(ctx) {
  const playlist = [];
  for (const [index, item] of ctx.items.entries()) {
    if (Number.isInteger(item.year) && item.year > 0 && item.year <= LAST_YEAR) playlist.push(index);
  }
  const data = { playlist, index: -1, options: [], correct: -1, answers: {}, streaks: {}, result: null, changes: null };
  if (!playlist.length) return { data, done: true };
  return { data, phase: { name: "intro", timerMs: INTRO_SILENT_MS } };
}

/** @param {Data} data @param {ModeContext} ctx */
function currentItem(data, ctx) {
  return ctx.items[data.playlist[data.index]] || null;
}

/** @param {Data} data @param {ModeContext} ctx @returns {ModeStep} */
function nextSong(data, ctx) {
  const index = data.index + 1;
  if (index >= data.playlist.length) return { data, done: true };
  const item = ctx.items[data.playlist[index]];
  const easy = item.difficulty === "easy";
  const target = easy ? Math.floor(item.year / 10) * 10 : item.year;
  const gap = easy ? 10 : 1;
  const radius = easy ? 3 : 5;
  const nearby = [];
  for (let offset = -radius; offset <= radius; offset++) {
    const year = target + offset * gap;
    if (offset !== 0 && year > 0 && year <= LAST_YEAR) nearby.push(year);
  }
  const alternatives = shuffle(nearby, ctx.random).slice(0, 3);
  const years = shuffle([target, ...alternatives], ctx.random);
  const options = years.map((year) => easy ? year + "s" : String(year));
  return {
    data: { ...data, index, options, correct: years.indexOf(target), answers: {}, result: null, changes: null },
    phase: { name: "reading", timerMs: READING_MS },
  };
}

/** @param {Data} data @param {ModeContext} ctx @returns {ModeStep} */
function reveal(data, ctx) {
  /** @type {BySeat} */
  const points = {};
  /** @type {BySeat} */
  const streaks = {};
  for (const { id } of ctx.seats) {
    const right = data.answers[id] === data.correct;
    if (right) points[id] = BASE_POINTS;
    streaks[id] = right ? (data.streaks[id] || 0) + 1 : 0;
  }
  return {
    data: { ...data, result: { points, streaks } },
    phase: { name: "reveal", timerMs: REVEAL_MS },
  };
}

/** @param {BySeat} points @param {number} weight */
function withWeight(points, weight) {
  return Object.fromEntries(Object.entries(points).map(([id, value]) => [id, weighted(value, weight)]));
}

/**
 * @param {Data} data
 * @param {import("../types.js").ModeEvent} event
 * @param {ModeContext} ctx
 * @returns {ModeStep}
 */
function step(data, event, ctx) {
  const name = ctx.phase?.name;
  if (event.type === "phaseEnd") {
    if (name === "intro" || name === "scores" || event.reason === "skip") return nextSong(data, ctx);
    if (name === "reading") return { data, phase: { name: "input", timerMs: INPUT_MS } };
    if (name === "input") return reveal(data, ctx);
    // A skip during the reveal discards the pending points and streaks.
    if (name === "reveal" && data.result) {
      const { points, streaks } = data.result;
      return { data: { ...data, streaks, changes: withWeight(points, ctx.weight) }, points, phase: scoresPhase() };
    }
  }
  if (name !== "input") return { data };
  if (event.type === "intent" && event.kind === "answer") {
    const { seatId, value } = event;
    if (!Number.isInteger(value) || value < 0 || value >= data.options.length) return { data };
    if (Object.hasOwn(data.answers, seatId)) return { data };
    data = { ...data, answers: { ...data.answers, [seatId]: value } };
  } else if (event.type !== "seatsChanged") {
    return { data };
  }
  return allAnswered(ctx.seats, data.answers) ? { data, endPhaseInMs: ALL_ANSWERED_MS } : { data };
}

/** @param {Data} data @param {ModeContext} ctx */
function commonView(data, ctx) {
  const item = currentItem(data, ctx);
  const blind = typeof item?.fileKey === "string" && !item.videoId;
  const hideCredits = blind && !data.result;
  const easy = item?.difficulty === "easy";
  const question = easy ? "Which decade was this song released in?" : "What year was this song released?";
  return {
    number: data.index + 1,
    count: data.playlist.length,
    topic: TITLE,
    question: item ? question : null,
    ...(blind ? { blind: true } : {}),
    title: hideCredits ? null : item?.title ?? null,
    artist: hideCredits ? null : item?.artist ?? null,
    difficulty: item?.difficulty ?? ctx.items[data.playlist[0]]?.difficulty ?? "hard",
    options: item && ctx.phase?.name !== "reading" ? data.options : null,
    correct: data.result ? data.correct : null,
    year: data.result ? item.year : null,
    fact: data.result ? item.title + (item.artist ? " by " + item.artist : "") + " (" + item.year + ")" : null,
    wheel: null,
  };
}

/** @param {Data} data @param {ModeContext} ctx */
function hostView(data, ctx) {
  const item = currentItem(data, ctx);
  const view = commonView(data, ctx);
  const playing = ["reading", "input", "reveal"].includes(ctx.phase?.name);
  return {
    ...view,
    prepareVideo: ctx.phase?.name === "intro" && Boolean(ctx.items[data.playlist[0]]?.videoId),
    ...(playing && item?.videoId ? { videoId: item.videoId, startSeconds: item.startSeconds ?? 0 } : {}),
    ...(playing && view.blind ? { fileKey: item.fileKey } : {}),
    answered: Object.keys(data.answers),
    picks: data.result ? data.answers : null,
    points: data.result ? withWeight(data.result.points, ctx.weight) : null,
    streaks: data.result?.streaks ?? data.streaks,
    spinnerId: null,
    changes: data.changes,
  };
}

/** @param {Data} data @param {ModeContext} ctx @param {import("../types.js").Seat} seat */
function seatView(data, ctx, seat) {
  return {
    ...commonView(data, ctx),
    answer: data.answers[seat.id] ?? null,
    points: data.result ? weighted(data.result.points[seat.id] || 0, ctx.weight) : null,
    streak: (data.result?.streaks ?? data.streaks)[seat.id] || 0,
    change: data.changes ? data.changes[seat.id] || 0 : null,
    canSpin: false,
    isSpinner: false,
  };
}

/** @type {import("../types.js").ModeModule} */
export const mode = {
  id: "music-year",
  title: TITLE,
  version: 1,
  minPlayers: 2,
  pack: "music-year",
  itemCount: (length) => QUESTIONS[length],
  start,
  step,
  currentItem,
  hostView,
  seatView,
};
