// Fine Line. One seat, the artist, draws a secret word on the phone. The other seats pick the
// word from six choices. The host keeps the target and the picture. Only the big screen and the
// artist get the picture. No other phone gets it.
import { ALL_ANSWERED_MS, INTRO_SILENT_MS, scoresPhase } from "../phases.js";
import { pick, randomInt, shuffle } from "../random.js";
import { SPEED_STEP, roundTo, speedPoints, weighted } from "../scoring.js";

/** @typedef {import("../types.js").ModeContext} ModeContext */
/** @typedef {import("../types.js").ModeEvent} ModeEvent */
/** @typedef {import("../types.js").ModeStep} ModeStep */
/**
 * @typedef {Object} Ink
 * The picture of the round. It is transient. A new round starts with a blank picture.
 * @property {number} seq The number of operations that the host has. The artist gets it as "ack".
 * @property {number[][]} strokes Each stroke is a list of packed points.
 * @property {number} points The number of points in all strokes.
 * @property {boolean} pen True while the last stroke can get more points.
 * @property {boolean} echo True while the artist phone asks for the full picture.
 */
/**
 * @typedef {Object} Data
 * @property {number[]} playlist The positions of the items that have six different words.
 * @property {number} round
 * @property {string | null} artistId
 * @property {number} turn The seat position of the artist. It keeps the place when the artist leaves.
 * @property {string[]} choices The six words in screen order.
 * @property {number} target The position of the secret word in the choices.
 * @property {Object<string, {choice: number, leftMs: number}>} answers
 * @property {boolean} inked True after the first line of the round. The guesses open then.
 * @property {Ink} ink
 * @property {{points: Object<string, number>, right: number, asked: number} | null} result
 * @property {Object<string, number> | null} changes The actual score changes.
 */

export const ROUNDS = { short: 4, full: 8 };
export const BRIEF_MS = 7000;
/** The artist can end the brief after this time. */
export const BRIEF_MIN_MS = 2000;
export const DRAW_MS = 45000;
export const REVEAL_MS = 6000;
export const BASE_POINTS = 1250;
export const CHOICES = 6;
/** The picture is a square grid with this many cells on each side. */
export const GRID = 300;
/** The most points of one picture. The full picture then fits in one host message. */
export const MAX_POINTS = 1500;
export const MAX_STROKES = 150;
/** The most operations and the most points of one "ink" intent. */
export const MAX_CHUNK_OPS = 16;
export const MAX_CHUNK_POINTS = 400;
/** The operation codes. An operation is a list: the code, then the packed points. */
export const OP = { begin: 0, add: 1, undo: 2, clear: 3 };
const MAX_WORD_LENGTH = 24;
/** The line width as a part of the side of the picture. */
const LINE_PART = 0.014;

function own(map, key) {
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
}

function cell(value) {
  const whole = Math.round(Number(value));
  return whole > 0 ? Math.min(GRID - 1, whole) : 0;
}

/** Packs one grid position into one whole number. A position outside the grid goes to the edge. */
export function packPoint(x, y) {
  return cell(y) * GRID + cell(x);
}

/** @param {number[][]} strokes */
export function countPoints(strokes) {
  let total = 0;
  for (const stroke of strokes) total += stroke.length;
  return total;
}

/**
 * Paints the strokes on a 2D canvas context. The phone and the big screen use the same painter.
 * @param {any} context A 2D canvas context.
 * @param {number[][]} strokes
 * @param {number} side The side of the square picture, in the units of the context.
 * @param {string} color
 * @param {number} [limit] Paint only this many points. The big screen uses it to follow the pen.
 */
export function paintInk(context, strokes, side, color, limit = Infinity) {
  const scale = side / GRID;
  const width = Math.max(1.5, side * LINE_PART);
  const x = (point) => (point % GRID + 0.5) * scale;
  const y = (point) => (Math.floor(point / GRID) + 0.5) * scale;
  context.lineWidth = width;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.strokeStyle = color;
  context.fillStyle = color;
  let left = limit;
  for (const stroke of strokes) {
    if (left <= 0) break;
    const count = Math.min(stroke.length, left);
    left -= count;
    if (count < 1) continue;
    context.beginPath();
    if (count === 1) {
      // One point is a dot.
      context.arc(x(stroke[0]), y(stroke[0]), width / 2, 0, Math.PI * 2);
      context.fill();
      continue;
    }
    context.moveTo(x(stroke[0]), y(stroke[0]));
    // The curve goes through the middle of each pair of points. This makes a smooth line.
    for (let index = 1; index < count - 1; index++) {
      const here = stroke[index];
      const next = stroke[index + 1];
      context.quadraticCurveTo(x(here), y(here), (x(here) + x(next)) / 2, (y(here) + y(next)) / 2);
    }
    context.lineTo(x(stroke[count - 1]), y(stroke[count - 1]));
    context.stroke();
  }
}

/** Paint the background into the bitmap. Even on a dark page the ink
 * has opaque, light paper under it when the browser composites the canvas.
 * @param {HTMLCanvasElement} canvas
 * @param {number[][]} strokes
 * @param {number} [limit]
 */
export function paintPaper(canvas, strokes, limit = Infinity) {
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) return;
  context.fillStyle = "#fffdf5";
  context.fillRect(0, 0, canvas.width, canvas.height);
  paintInk(context, strokes, canvas.width, "#101b36", limit);
}

/** @returns {Ink} */
function blankInk() {
  return { seq: 0, strokes: [], points: 0, pen: false, echo: false };
}

/**
 * Checks the value of an "ink" intent. The value comes from a phone.
 * @returns {{s: number, o: number[][]} | null}
 */
function readChunk(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { s, o } = value;
  if (!Number.isSafeInteger(s) || s < 0) return null;
  if (!Array.isArray(o) || o.length < 1 || o.length > MAX_CHUNK_OPS) return null;
  let points = 0;
  for (const op of o) {
    if (!Array.isArray(op)) return null;
    const code = op[0];
    if (code === OP.undo || code === OP.clear) {
      if (op.length !== 1) return null;
      continue;
    }
    if ((code !== OP.begin && code !== OP.add) || op.length < 2) return null;
    points += op.length - 1;
    if (points > MAX_CHUNK_POINTS) return null;
    for (let index = 1; index < op.length; index++) {
      const point = op[index];
      if (!Number.isInteger(point) || point < 0 || point >= GRID * GRID) return null;
    }
  }
  return { s, o };
}

/**
 * Does one operation. The artist phone applies the same limits, so the two pictures stay equal.
 * @param {Ink} ink
 * @param {number[]} op
 * @returns {Ink}
 */
function applyOp(ink, op) {
  const code = op[0];
  if (code === OP.clear) return { ...ink, strokes: [], points: 0, pen: false };
  if (code === OP.undo) {
    const last = ink.strokes[ink.strokes.length - 1];
    if (!last) return { ...ink, pen: false };
    return { ...ink, strokes: ink.strokes.slice(0, -1), points: ink.points - last.length, pen: false };
  }
  const room = MAX_POINTS - ink.points;
  if (code === OP.begin) {
    if (room <= 0 || ink.strokes.length >= MAX_STROKES) return { ...ink, pen: false };
    const stroke = op.slice(1, 1 + room);
    return { ...ink, strokes: [...ink.strokes, stroke], points: ink.points + stroke.length, pen: true };
  }
  if (!ink.pen || room <= 0) return ink;
  const more = op.slice(1, 1 + room);
  const strokes = ink.strokes.slice();
  strokes[strokes.length - 1] = [...strokes[strokes.length - 1], ...more];
  return { ...ink, strokes, points: ink.points + more.length };
}

/**
 * Adds a chunk to the picture. Each operation has a number. The first operation of the chunk has
 * the number "s". The host does the operations in order and one time only. It ignores a chunk
 * that starts after a gap. The artist phone sees the gap in "ack" and sends the operations again.
 * @param {Ink} ink
 * @param {{s: number, o: number[][]}} chunk
 * @returns {Ink} The same picture when the chunk has no new operation.
 */
function takeInk(ink, chunk) {
  const done = ink.seq - chunk.s;
  if (done < 0 || done >= chunk.o.length) return ink;
  let next = ink;
  for (let index = done; index < chunk.o.length; index++) next = applyOp(next, chunk.o[index]);
  return { ...next, seq: ink.seq + chunk.o.length - done, echo: false };
}

/** Gives the six words of an item. An item with fewer different words is not usable. */
function wordsOf(item) {
  const list = Array.isArray(item?.words) ? item.words : [];
  const words = [];
  const seen = new Set();
  for (const value of list) {
    if (typeof value !== "string") continue;
    const word = value.replace(/\s+/g, " ").trim().slice(0, MAX_WORD_LENGTH).trim();
    const key = word.toLowerCase();
    if (!word || seen.has(key)) continue;
    seen.add(key);
    words.push(word);
    if (words.length === CHOICES) break;
  }
  return words;
}

function currentItem(data, ctx) {
  return ctx.items[data.playlist[data.round]] || null;
}

function start(ctx) {
  const playlist = [];
  ctx.items.forEach((item, index) => {
    if (wordsOf(item).length === CHOICES) playlist.push(index);
  });
  /** @type {Data} */
  const data = {
    playlist, round: -1, artistId: null, turn: 0, choices: [], target: -1,
    answers: {}, inked: false, ink: blankInk(), result: null, changes: null,
  };
  if (!playlist.length) return { data, done: true };
  // A random seat draws first. After that, the seats draw in seat order.
  const turn = ctx.seats.length ? randomInt(ctx.seats.length, ctx.random) : 0;
  return { data: { ...data, turn }, phase: { name: "intro", timerMs: INTRO_SILENT_MS } };
}

/** Gives the next connected seat after the last artist, in seat order. */
function nextArtist(data, ctx) {
  const seats = ctx.seats;
  if (!seats.length) return { artistId: null, turn: 0 };
  const last = seats.findIndex((seat) => seat.id === data.artistId);
  // When the last artist left the game, the next seat has moved into its position.
  const from = last >= 0 ? last + 1 : data.turn;
  for (let offset = 0; offset < seats.length; offset++) {
    const index = (from + offset) % seats.length;
    if (seats[index].connected) return { artistId: seats[index].id, turn: index };
  }
  const index = from % seats.length;
  return { artistId: seats[index].id, turn: index };
}

function nextRound(data, ctx) {
  const round = data.round + 1;
  const base = {
    ...data, round, choices: [], target: -1,
    answers: {}, inked: false, ink: blankInk(), result: null, changes: null,
  };
  const item = ctx.items[data.playlist[round]];
  if (!item) return { data: base, done: true };
  const choices = shuffle(wordsOf(item), ctx.random);
  const target = randomInt(CHOICES, ctx.random);
  return {
    data: { ...base, ...nextArtist(data, ctx), choices, target },
    phase: { name: "brief", timerMs: BRIEF_MS },
    effects: [{ type: "sfx", name: "land" }],
  };
}

function artistSeat(data, ctx) {
  return ctx.seats.find((seat) => seat.id === data.artistId) || null;
}

/** The seats that guess: all seats but the artist. */
function guessers(data, ctx) {
  return ctx.seats.filter((seat) => seat.id !== data.artistId);
}

/**
 * An artist who goes away during the brief has seen the word. The next connected seat gets the
 * turn with a different word of the same six.
 */
function recast(data, ctx) {
  if (artistSeat(data, ctx)?.connected) return { data };
  if (!ctx.seats.some((seat) => seat.connected)) return { data };
  const others = data.choices.map((word, index) => index).filter((index) => index !== data.target);
  return {
    data: { ...data, ...nextArtist(data, ctx), target: pick(others, ctx.random) },
    phase: { name: "brief", timerMs: BRIEF_MS },
  };
}

/** The clock does not wait for an away seat. It does not wait for an artist who left a blank picture. */
function hurry(data, ctx) {
  const waiting = guessers(data, ctx).filter((seat) => seat.connected);
  const allIn = waiting.length > 0 && waiting.every((seat) => own(data.answers, seat.id));
  const noArtist = waiting.length > 0 && !data.inked && !artistSeat(data, ctx)?.connected;
  return allIn || noArtist ? { data, endPhaseInMs: ALL_ANSWERED_MS } : { data };
}

function ink(data, event, ctx) {
  const chunk = readChunk(event.value);
  if (!chunk) return { data };
  const next = takeInk(data.ink, chunk);
  if (next === data.ink) return { data };
  return { data: { ...data, ink: next, inked: data.inked || next.points > 0 } };
}

/** The artist phone asks for the full picture after a reload, and stops the echo when it has it. */
function sync(data, event) {
  const echo = event.value === 1 || event.value === true;
  if (data.ink.echo === echo) return { data };
  return { data: { ...data, ink: { ...data.ink, echo } } };
}

/** The first answer of a seat locks. */
function answer(data, event, ctx) {
  const choice = event.value;
  const previous = own(data.answers, event.seatId);
  if (!data.inked || (previous && (!ctx.answerGrace || previous.choice === choice))) return { data };
  if (!Number.isInteger(choice) || choice < 0 || choice >= data.choices.length) return { data };
  const leftMs = Math.max(0, DRAW_MS - ctx.phase.elapsedMs);
  return hurry({ ...data, answers: { ...data.answers, [event.seatId]: { choice, leftMs } } }, ctx);
}

/**
 * Counts the points. A correct guess gets speed points. The artist gets the average of all
 * guessers, so a wrong guess costs the artist too. With two players, both get the same points.
 * A guesser who went away keeps an answer that the host has. An away guesser without an answer
 * does not count.
 */
function reveal(data, ctx) {
  const points = {};
  let sum = 0;
  let right = 0;
  let asked = 0;
  for (const seat of guessers(data, ctx)) {
    const given = own(data.answers, seat.id);
    if (!given && !seat.connected) continue;
    asked += 1;
    if (!given || given.choice !== data.target) continue;
    const gain = speedPoints(BASE_POINTS, given.leftMs, DRAW_MS);
    points[seat.id] = gain;
    sum += gain;
    right += 1;
  }
  if (sum > 0 && artistSeat(data, ctx)) points[data.artistId] = roundTo(sum / asked, SPEED_STEP);
  const changes = Object.fromEntries(ctx.seats.map(({ id }) => [id, weighted(own(points, id) || 0, ctx.weight)]));
  return {
    data: { ...data, result: { points, right, asked }, changes },
    phase: { name: "reveal", timerMs: REVEAL_MS },
    effects: [{ type: "sfx", name: "reveal" }],
  };
}

/**
 * @param {Data} data
 * @param {ModeEvent} event
 * @param {ModeContext} ctx
 * @returns {ModeStep}
 */
function step(data, event, ctx) {
  const name = ctx.phase?.name;
  if (event.type === "phaseEnd") {
    if (event.reason === "skip" || name === "intro" || name === "scores") return nextRound(data, ctx);
    if (name === "brief") return { data, phase: { name: "draw", timerMs: DRAW_MS }, effects: [{ type: "sfx", name: "go" }] };
    if (name === "draw") return reveal(data, ctx);
    if (name === "reveal") {
      return { data, phase: scoresPhase(), points: data.result?.points || {}, effects: [{ type: "sfx", name: "scores" }] };
    }
  }
  if (event.type === "intent") {
    const isArtist = event.seatId === data.artistId;
    if (name === "brief" && event.kind === "ready" && isArtist) {
      return { data, endPhaseInMs: Math.max(0, BRIEF_MIN_MS - ctx.phase.elapsedMs) };
    }
    if (name === "draw" && isArtist) {
      if (event.kind === "ink") return ink(data, event, ctx);
      if (event.kind === "sync") return sync(data, event);
    }
    if (name === "draw" && !isArtist && event.kind === "answer") return answer(data, event, ctx);
  }
  if (event.type === "seatsChanged") {
    if (name === "brief") return recast(data, ctx);
    if (name === "draw") return hurry(data, ctx);
  }
  return { data };
}

function commonView(data, ctx) {
  const name = ctx.phase?.name;
  const playing = data.round >= 0;
  const revealed = name === "reveal" || name === "scores";
  return {
    number: data.round + 1,
    count: data.playlist.length,
    artistId: playing ? data.artistId : null,
    choices: playing ? data.choices : [],
    open: name === "draw" && data.inked,
    target: revealed ? data.target : null,
    right: revealed ? data.result?.right ?? 0 : null,
    asked: revealed ? data.result?.asked ?? 0 : null,
  };
}

function hostView(data, ctx) {
  const name = ctx.phase?.name;
  const revealed = name === "reveal" || name === "scores";
  const picks = {};
  if (revealed) for (const id of Object.keys(data.answers)) picks[id] = data.answers[id].choice;
  return {
    ...commonView(data, ctx),
    answered: name === "draw" ? Object.keys(data.answers) : [],
    ink: data.ink.strokes,
    picks: revealed ? picks : null,
    changes: revealed ? data.changes : null,
  };
}

function seatView(data, ctx, seat) {
  const name = ctx.phase?.name;
  const revealed = name === "reveal" || name === "scores";
  const isArtist = data.round >= 0 && seat.id === data.artistId;
  const view = {
    ...commonView(data, ctx),
    role: isArtist ? "draw" : "guess",
    ...(ctx.answerGrace && !isArtist && name === "draw" ? { canChange: true } : {}),
    answer: own(data.answers, seat.id)?.choice ?? null,
    change: revealed ? own(data.changes || {}, seat.id) ?? 0 : null,
  };
  if (!isArtist) return view;
  // Only the artist gets the target before the reveal.
  view.target = data.target;
  if (name !== "draw") return view;
  // "ack" confirms each operation. The session confirms only the newest intent of a seat.
  view.ack = data.ink.seq;
  view.answered = Object.keys(data.answers).length;
  // The full picture goes to the artist phone only on request, after a reload of its page.
  if (data.ink.echo) view.ink = data.ink.strokes;
  return view;
}

/** @type {import("../types.js").ModeModule} */
export const mode = {
  id: "draw",
  title: "Fine Line",
  version: 1,
  minPlayers: 2,
  pack: "draw",
  itemCount: (length) => length === "short" ? ROUNDS.short : ROUNDS.full,
  start,
  step,
  betweenTurns: (data) => ({ ...data, ink: blankInk() }),
  currentItem,
  hostView,
  seatView,
};
