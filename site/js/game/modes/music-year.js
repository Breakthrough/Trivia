import { LAST_YEAR } from "../release-year.js";
// Guess the Year. The host handles optional playback. All phases run on the game clock.
import { ALL_ANSWERED_MS, INTRO_SILENT_MS, allAnswered, scoresPhase } from "../phases.js";
import { shuffle } from "../random.js";
import { weighted } from "../scoring.js";

export const QUESTIONS = Object.freeze({ short: 5, full: 10 });
export const TRACK_COUNTS = [5, 10, 15, 20];

// The show still uses short/full for every other mode and old saved rooms.
function trackLimit(length, queued) {
  const target = queued?.[0]?.targetCount;
  return length === "full" && TRACK_COUNTS.includes(target) ? target : QUESTIONS[length];
}
export const READING_MS = 4000;
export const CLIP_WAIT_MS = 45000;
export const LISTEN_MS = 2500;
export const IDENTIFY_MS = 14000;
export const INPUT_MS = 20000;
export const REVEAL_MS = 6000;
export const BASE_POINTS = 1000;
const TITLE = "Guess the Year";

/** @typedef {import("../types.js").ModeContext} ModeContext */
/** @typedef {import("../types.js").ModeStep} ModeStep */
/** @typedef {Object<string, number>} BySeat */
/**
 * @typedef {Object} Data
 * @property {number[]} playlist Positions of valid songs in the host's ordered items.
 * @property {number[]} reserves Unused replacements outside the advertised track count.
 * @property {string | null} mediaKey Unique to this playback attempt, stable across its phases.
 * @property {"waiting" | "ready" | "text" | null} media
 * @property {number} index
 * @property {string[]} options
 * @property {number} correct
 * @property {BySeat} answers
 * @property {BySeat | null} songAnswers
 * @property {BySeat} streaks
 * @property {{points: BySeat, streaks: BySeat} | null} result Pending until the scores phase.
 * @property {BySeat | null} changes
 */

function validYear(year) {
  return Number.isInteger(year) && year >= 1000 && year <= LAST_YEAR;
}

/** @param {ModeContext} ctx @returns {ModeStep} */
function start(ctx) {
  const playlist = [];
  for (const [index, item] of ctx.items.entries()) {
    if (item.titleOnly === true ? hasSongChoices(item) : validYear(item.year)) playlist.push(index);
  }
  const requested = ctx.items.find((item) => item.videoId && Number.isInteger(item.targetCount) && item.targetCount > 0)?.targetCount;
  const limit = ctx.cycles ?? trackLimit(ctx.length, ctx.items);
  const reserves = playlist.splice(Math.min(requested ?? limit, limit));
  const data = {
    playlist, reserves, mediaKey: null, media: null, index: -1, options: [], correct: -1,
    answers: {}, songAnswers: null, streaks: {}, result: null, changes: null,
  };
  if (!playlist.length) return { data, done: true };
  return { data, phase: { name: "intro", timerMs: INTRO_SILENT_MS } };
}

/** @param {Data} data @param {ModeContext} ctx */
function currentItem(data, ctx) {
  return ctx.items[data.playlist[data.index]] || null;
}

/** @param {any} item */
function hasSongChoices(item) {
  return Array.isArray(item.songOptions) && item.songOptions.length === 4
    && item.songOptions.every((label) => typeof label === "string" && label.trim())
    && Number.isInteger(item.songCorrect) && item.songCorrect >= 0 && item.songCorrect < 4;
}

/** @param {any} item */
function hasTwoPicks(item) {
  return item?.twoPicks && item.titleOnly !== true && hasSongChoices(item)
    && (!item.videoId || item.blind === true || item.allowTitle === true);
}

/** The ordinary input phase scores either a title or a date. Only Both adds an earlier vote.
 * @param {any} item @param {ModeContext} ctx */
function inputChoices(item, ctx) {
  if (item.titleOnly === true) return { options: item.songOptions, correct: item.songCorrect };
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
  return { options, correct: years.indexOf(target) };
}

/** @param {Data} data @param {ModeContext} ctx @returns {ModeStep} */
function nextSong(data, ctx, index = data.index + 1) {
  if (index >= data.playlist.length) return { data, done: true };
  const item = ctx.items[data.playlist[index]];
  const songAnswers = hasTwoPicks(item) ? {} : null;
  const mediaKey = item.videoId ? "clip-" + (ctx.phase.id + 1) : null;
  return {
    data: {
      ...data, index, ...inputChoices(item, ctx), answers: {}, songAnswers, result: null, changes: null,
      mediaKey, media: mediaKey ? "waiting" : null,
    },
    phase: { name: "reading", timerMs: mediaKey ? CLIP_WAIT_MS : READING_MS },
  };
}

/** Never use a title as a fallback clue when the players need to guess it.
 * @param {Data} data @param {ModeContext} ctx @returns {ModeStep} */
function failedClip(data, ctx) {
  const playlist = data.playlist.slice();
  if (data.reserves?.length) {
    const [replacement, ...reserves] = data.reserves;
    playlist[data.index] = replacement;
    return nextSong({ ...data, playlist, reserves }, ctx, data.index);
  }
  const item = currentItem(data, ctx);
  if (item.blind !== true && item.titleOnly !== true && !data.songAnswers
    && (item.artist || (item.title && item.title !== "YouTube video"))) {
    return {
      data: { ...data, media: "text", mediaKey: null },
      phase: { name: "reading", timerMs: READING_MS },
      effects: [{ type: "clipUnavailable", reason: "text" }],
    };
  }
  playlist.splice(data.index, 1);
  const next = nextSong({ ...data, playlist }, ctx, data.index);
  return { ...next, effects: [{ type: "clipUnavailable", reason: next.done ? "exhausted" : "skipped" }] };
}

/** @param {Data} data @param {ModeContext} ctx @returns {ModeStep} */
function reveal(data, ctx) {
  const item = currentItem(data, ctx);
  /** @type {BySeat} */
  const points = {};
  /** @type {BySeat} */
  const streaks = {};
  for (const { id } of ctx.seats) {
    const inputRight = data.answers[id] === data.correct;
    const songRight = data.songAnswers && data.songAnswers[id] === item.songCorrect;
    const total = (inputRight ? BASE_POINTS : 0) + (songRight ? BASE_POINTS : 0);
    if (total) points[id] = total;
    // Each pick earns its own points. A streak counts complete tracks.
    const perfect = inputRight && (!data.songAnswers || songRight);
    streaks[id] = perfect ? (data.streaks[id] || 0) + 1 : 0;
  }
  return {
    data: { ...data, result: { points, streaks } },
    phase: { name: "reveal", timerMs: REVEAL_MS },
    effects: [{ type: "sfx", name: "reveal" }],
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
  if (event.type === "media") {
    if (!data.mediaKey) return { data };
    if (event.status === "failed") {
      const item = currentItem(data, ctx);
      const needsClip = data.songAnswers || item?.titleOnly === true || item?.blind === true;
      if (name === "reading" || (needsClip && (name === "identify" || name === "input"))) return failedClip(data, ctx);
    }
    if (name !== "reading" || data.media !== "waiting") return { data };
    // A fresh timer gives the full listening window even if playback started just before timeout.
    return { data: { ...data, media: "ready" }, phase: { name: "reading", timerMs: LISTEN_MS } };
  }
  if (event.type === "phaseEnd") {
    if (name === "intro" || name === "scores" || event.reason === "skip") return nextSong(data, ctx);
    if (name === "reading" && data.media === "waiting") return failedClip(data, ctx);
    if (name === "reading" && data.songAnswers) return { data, phase: { name: "identify", timerMs: IDENTIFY_MS } };
    if (name === "reading" || name === "identify") return { data, phase: { name: "input", timerMs: INPUT_MS } };
    if (name === "input") return reveal(data, ctx);
    // A skip during the reveal discards the pending points and streaks.
    if (name === "reveal" && data.result) {
      const { points, streaks } = data.result;
      return { data: { ...data, streaks, changes: withWeight(points, ctx.weight) }, points, phase: scoresPhase() };
    }
  }
  if (name !== "input" && name !== "identify") return { data };
  const field = name === "identify" ? "songAnswers" : "answers";
  let answers = data[field];
  if (!answers) return { data };
  if (event.type === "intent" && event.kind === "answer") {
    const { seatId, value } = event;
    if (!Number.isInteger(value) || value < 0 || value >= data.options.length) return { data };
    if (Object.hasOwn(answers, seatId) && (!ctx.answerGrace || answers[seatId] === value)) return { data };
    answers = { ...answers, [seatId]: value };
    data = { ...data, [field]: answers };
  } else if (event.type !== "seatsChanged") {
    return { data };
  }
  return allAnswered(ctx.seats, answers) ? { data, endPhaseInMs: ALL_ANSWERED_MS } : { data };
}

/** @param {Data} data @param {ModeContext} ctx */
function commonView(data, ctx) {
  const item = currentItem(data, ctx);
  const name = ctx.phase?.name;
  const titleOnly = (item ?? ctx.items[data.playlist[0]])?.titleOnly === true;
  const twoPicks = item ? Boolean(data.songAnswers) : hasTwoPicks(ctx.items[data.playlist[0]]);
  const askSong = (titleOnly && item) || (twoPicks && (name === "reading" || name === "identify"));
  const blind = item?.videoId ? item.blind === true : typeof item?.fileKey === "string";
  const hideCredits = !data.result && (blind || (item?.videoId && (titleOnly || twoPicks)));
  const year = data.result && validYear(item?.year) ? item.year : null;
  const easy = item?.difficulty === "easy";
  const question = easy ? "Which decade was this song released in?" : "What year was this song released?";
  return {
    number: data.index + 1,
    count: data.playlist.length,
    topic: TITLE,
    question: askSong ? "Which song is this?" : item ? question : null,
    ...(blind ? { blind: true } : {}),
    ...(titleOnly ? { titleOnly: true } : {}),
    ...(twoPicks ? { twoPicks: true } : {}),
    ...(twoPicks && item && name !== "reading" ? { songOptions: item.songOptions } : {}),
    ...(twoPicks && data.result ? { songCorrect: item.songCorrect } : {}),
    title: (blind || titleOnly || twoPicks) && !data.result ? null : item?.title ?? null,
    artist: hideCredits ? null : item?.artist ?? null,
    difficulty: item?.difficulty ?? ctx.items[data.playlist[0]]?.difficulty ?? "hard",
    options: name === "identify" ? item.songOptions : item && name !== "reading" ? data.options : null,
    correct: data.result ? data.correct : null,
    year,
    fact: data.result ? item.title + (item.artist ? " by " + item.artist : "") + (year ? " (" + year + ")" : "") : null,
    wheel: null,
  };
}

/** @param {Data} data @param {ModeContext} ctx */
function hostView(data, ctx) {
  const item = currentItem(data, ctx);
  const view = commonView(data, ctx);
  const playing = ["reading", "identify", "input", "reveal"].includes(ctx.phase?.name);
  // A video can fail and be replaced during either vote. Only advance
  // media history at reveal, and never for a failed clip's text backup.
  const counted = item?.videoId || item?.fileKey
    ? ctx.phase?.name === "reveal" && data.media !== "text"
    : ["identify", "input", "reveal"].includes(ctx.phase?.name);
  const answers = ctx.phase?.name === "identify" ? data.songAnswers : data.answers;
  return {
    ...view,
    ...(counted && item?.historyKey ? { historyKey: item.historyKey, ...(item.historyInTab ? { historyInTab: true } : {}) } : {}),
    // Playback ends on reveal. Only a later blind track still needs the DJ.
    usesDj: data.playlist.slice(Math.max(0, data.index + (data.result ? 1 : 0)))
      .some((i) => ctx.items[i]?.videoId && ctx.items[i].blind === true),
    prepareVideo: ctx.phase?.name === "intro" && Boolean(ctx.items[data.playlist[0]]?.videoId),
    nextHasMedia: Boolean(ctx.items[data.playlist[data.index + 1]]?.videoId || ctx.items[data.playlist[data.index + 1]]?.fileKey),
    ...(playing && item?.videoId && data.media !== "text" ? {
      videoId: item.videoId,
      ...(item.fallbackVideoIds?.length ? { fallbackVideoIds: item.fallbackVideoIds } : {}),
      startSeconds: item.startSeconds ?? 0, mediaKey: data.mediaKey ?? item.id,
      waitingForClip: data.media === "waiting",
    } : {}),
    ...(data.media === "text" ? { clipFallback: true } : {}),
    ...(playing && view.blind && !item.videoId ? { fileKey: item.fileKey } : {}),
    answered: Object.keys(answers || {}),
    ...(data.songAnswers && data.result ? { songPicks: data.songAnswers } : {}),
    picks: data.result ? data.answers : null,
    points: data.result ? withWeight(data.result.points, ctx.weight) : null,
    streaks: data.result?.streaks ?? data.streaks,
    spinnerId: null,
    changes: data.changes,
  };
}

/** @param {Data} data @param {ModeContext} ctx @param {import("../types.js").Seat} seat */
function seatView(data, ctx, seat) {
  const view = commonView(data, ctx);
  const songAnswer = data.songAnswers?.[seat.id] ?? null;
  const inputAnswer = data.answers[seat.id] ?? null;
  return {
    ...view,
    answer: ctx.phase?.name === "identify" ? songAnswer : inputAnswer,
    ...(ctx.answerGrace && ["identify", "input"].includes(ctx.phase?.name) ? { canChange: true } : {}),
    ...(view.twoPicks ? { songAnswer } : {}),
    ...(view.twoPicks && data.result ? {
      songPoints: songAnswer === view.songCorrect ? weighted(BASE_POINTS, ctx.weight) : 0,
      yearPoints: inputAnswer === view.correct ? weighted(BASE_POINTS, ctx.weight) : 0,
    } : {}),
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
  acceptsMedia: true,
  itemCount: (length, queued) => trackLimit(length, queued) * (queued?.some((item) => item.videoId) ? 3 : 1),
  start,
  step,
  currentItem,
  hostView,
  seatView,
};
