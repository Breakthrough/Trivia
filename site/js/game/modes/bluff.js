// Hogwash (Bulls**t for adults). The host keeps each draft, the answer key and
// the authors of the lies. Only the reveal shows who wrote and picked each lie.
import { ALL_ANSWERED_MS, introPhase, readingPhase, revealPhase, scoresPhase } from "../phases.js";
import { shuffle } from "../random.js";
import { weighted } from "../scoring.js";
import { answersMatch } from "../text-match.js";

/** @typedef {import("../types.js").ModeContext} ModeContext */
/** @typedef {import("../types.js").ModeEvent} ModeEvent */
/** @typedef {import("../types.js").ModeStep} ModeStep */
/** @typedef {import("../types.js").Seat} Seat */
/** @typedef {{ id: string, text: string, truth: boolean, writers: string[] }} Option */
/** @typedef {{ id: string, double: boolean, held?: boolean }} Pick */
/**
 * @typedef {Object} Data
 * @property {number} index
 * @property {Object<string, string>} drafts
 * @property {string[]} submitted
 * @property {string[]} matched
 * @property {Option[]} options
 * @property {Object<string, Pick>} picks
 * @property {(Option & {pickers: string[]})[]} rows
 * @property {Object<string, number>} points The raw points before the mode weight.
 * @property {Object<string, number> | null} changes The actual score changes.
 */

export const WRITE_MS = 40000;
export const PICK_MS = 25000;
export const LIE_PAGE_MS = 5500;
export const REVEAL_MIN_MS = 5500;

// Keep the phase clock authoritative across pauses and reconnects. A full
// table gets two balanced pages of writers, then any remaining house lies.
export function liePages(rows) {
  const lies = rows.filter(row => !row.truth);
  const players = lies.filter(row => row.writers.length);
  const house = lies.filter(row => !row.writers.length);
  const mid = Math.ceil(players.length / 2);
  const pages = players.length > 5 ? [players.slice(0, mid), players.slice(mid)] : [players];
  return [...pages, house].filter(page => page.length);
}
export const MAX_LIE_LENGTH = 40;
const TARGET_OPTIONS = 6;

function own(map, key) {
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
}

/** Sanitize the draft even when the phone did its own check. */
export function cleanLie(value) {
  if (typeof value !== "string") return "";
  const text = value.slice(0, 320).normalize("NFC")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ud800-\udfff\ufeff\ufff9-\ufffb]/gu, " ")
    .replace(/\s+/g, " ").trim();
  return Array.from(text).slice(0, MAX_LIE_LENGTH).join("").trim();
}

// The word matcher deliberately ignores punctuation. Identical answers
// made entirely of symbols still belong on a single ballot line.
export function sameAnswer(a, b) {
  return a.toLowerCase() === b.toLowerCase() || answersMatch(a, b);
}

/** @returns {Data} */
function empty(index) {
  return {
    index, drafts: {}, submitted: [], matched: [], options: [],
    picks: {}, rows: [], points: {}, changes: null,
  };
}

// A parked turn only needs its position and public score changes. This
// also strips drafts, ballot text and votes from a Mix recovery snapshot.
export function clearBluffTurn(data) {
  return { ...empty(data.index), changes: data.changes };
}

function currentItem(data, ctx) {
  return ctx.items[data.index] || null;
}

function start(ctx) {
  const data = empty(-1);
  if (!ctx.items.length) return { data, done: true };
  return { data, phase: introPhase(["bluff/intro"]) };
}

function nextPrompt(data, ctx) {
  const next = empty(data.index + 1);
  const item = currentItem(next, ctx);
  if (!item) return { data: next, done: true };
  return { data: next, phase: readingPhase(["bluff/" + item.id + "/q"], item.prompt) };
}

/** Check a final submission only. A draft must never act as a truth detector. */
function submit(data, seatId, ctx) {
  const item = currentItem(data, ctx);
  const text = own(data.drafts, seatId);
  if (!text || data.submitted.includes(seatId)) return data;
  const found = [item.truth, ...(item.aliases || [])].some((answer) => sameAnswer(text, answer));
  return {
    ...data,
    submitted: [...data.submitted, seatId],
    matched: found ? [...data.matched, seatId] : data.matched,
  };
}

function lockedPick(data, id) {
  const vote = own(data.picks, id);
  return vote && !vote.held ? vote : null;
}

/** The clock does not wait for an away seat or a player who found the truth. */
function allReady(data, ctx) {
  const writing = ctx.phase.name === "write";
  const connected = ctx.seats.filter((seat) => seat.connected);
  return connected.length > 0 && connected.every(({ id }) =>
    writing ? data.submitted.includes(id) : data.matched.includes(id) || lockedPick(data, id));
}

function finished(data, ctx) {
  return allReady(data, ctx) ? { data, endPhaseInMs: ALL_ANSWERED_MS } : { data };
}

function write(data, event, ctx) {
  if (typeof event.value !== "string" || data.submitted.includes(event.seatId)) return { data };
  const text = cleanLie(event.value);
  if (event.kind === "write" && !text) return { data };
  const next = { ...data, drafts: { ...data.drafts, [event.seatId]: text } };
  return event.kind === "draft" ? { data: next } : finished(submit(next, event.seatId, ctx), ctx);
}

/** Fill out the ballot with distinct house lies from the pack. */
function fill(options, data, ctx) {
  // Both difficulties keep the truth and every distinct player lie, even past six.
  if (options.length >= TARGET_OPTIONS) return options;
  const item = currentItem(data, ctx);
  const house = shuffle(item.lies, ctx.random);
  const list = options.slice();
  for (const text of house) {
    if (list.length >= TARGET_OPTIONS) break;
    if (item.aliases?.some((alias) => sameAnswer(text, alias)) || list.some((option) => sameAnswer(text, option.text))) continue;
    list.push({ id: "", text, writers: [], truth: false });
  }
  return list;
}

/** Number the answers after the shuffle so the ids give no hint about their origin. */
function shuffledOptions(options, ctx) {
  return shuffle(options, ctx.random).map((option, index) => ({ ...option, id: "o" + (index + 1) }));
}

function ballot(data, ctx) {
  let next = data;
  const item = currentItem(data, ctx);
  const choices = [{ id: "", text: item.truth, writers: [], truth: true }];
  for (const { id } of ctx.seats) {
    next = submit(next, id, ctx);
    if (!next.submitted.includes(id) || next.matched.includes(id)) continue;
    const text = own(next.drafts, id);
    const match = choices.find((row) => sameAnswer(row.text, text));
    if (match) match.writers.push(id);
    else choices.push({ id: "", text, writers: [id], truth: false });
  }
  return { ...next, options: shuffledOptions(fill(choices, next, ctx), ctx) };
}

function startPick(data, ctx) {
  const connected = ctx.seats.filter((seat) => seat.connected);
  const allMatched = connected.length > 0 && connected.every((seat) => data.matched.includes(seat.id));
  return {
    data,
    phase: { name: "pick", timerMs: allMatched ? ALL_ANSWERED_MS : PICK_MS },
    effects: [{ type: "sfx", name: "go" }],
  };
}

function pick(data, event, ctx) {
  const { seatId, value } = event;
  if (data.matched.includes(seatId) || !value || typeof value.double !== "boolean") return { data };
  const option = data.options.find((row) => row.id === value.id);
  if (!option || option.writers.includes(seatId)) return { data };
  // Older phones can send a tentative hold. Only a pick carries a wager.
  const before = lockedPick(data, seatId);
  if (before && (!ctx.answerGrace || event.kind === "hold"
      || (before.id === option.id && before.double === value.double))) return { data };
  const vote = event.kind === "hold" ? { id: option.id, double: false, held: true } : { id: option.id, double: value.double };
  return finished({ ...data, picks: { ...data.picks, [seatId]: vote } }, ctx);
}

/** Count actual picks and connected seats that could have picked. Shared authors cannot
 * pick their own answer. A player who has gone away keeps credit for an input already sent. */
function showLies(data, ctx) {
  const voters = ctx.seats.filter(({ id, connected }) =>
    !data.matched.includes(id) && (connected || own(data.picks, id)));
  const points = Object.fromEntries(ctx.seats.map(({ id }) => [id, data.matched.includes(id) ? 500 : 0]));
  const rows = data.options.map((option) => {
    const writers = option.writers.filter((id) => ctx.seats.some((seat) => seat.id === id));
    const eligible = voters.filter(({ id }) => !writers.includes(id));
    const pickers = [];
    for (const { id } of eligible) {
      const vote = own(data.picks, id);
      if (vote?.id !== option.id) continue;
      pickers.push(id);
      if (option.truth) points[id] += vote.double ? 1500 : 1000;
      else if (vote.double) points[id] -= 500;
    }
    if (writers.length && pickers.length) {
      const share = 1000 * pickers.length / eligible.length / writers.length;
      for (const id of writers) points[id] += share;
      return { ...option, writers, pickers, bonus: weighted(share, ctx.weight) };
    }
    return { ...option, writers, pickers };
  });
  rows.sort((a, b) => Number(a.truth) - Number(b.truth) || a.pickers.length - b.pickers.length);
  const changes = Object.fromEntries(ctx.seats.map(({ id }) => [id, weighted(points[id], ctx.weight)]));
  return {
    data: { ...data, rows, points, changes },
    phase: { name: "lies", timerMs: liePages(rows).length * LIE_PAGE_MS },
  };
}

function reveal(data, ctx) {
  const item = currentItem(data, ctx);
  const base = "bluff/" + item.id + "/";
  const lines = [base + "a"];
  if (item.fact) lines.push(base + "fact");
  const text = [item.truth, item.fact].filter(Boolean).join(" ");
  return { data, phase: revealPhase(lines, text, REVEAL_MIN_MS), effects: [{ type: "sfx", name: "reveal" }] };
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
    if (event.reason === "skip" || name === "intro" || name === "scores") return nextPrompt(data, ctx);
    if (name === "reading") return { data, phase: { name: "write", timerMs: WRITE_MS }, effects: [{ type: "sfx", name: "go" }] };
    if (name === "write") return startPick(ballot(data, ctx), ctx);
    if (name === "review") {
      // Older saves already have a complete ballot. Keep any removals and hide replacement ids.
      return startPick({ ...data, options: shuffledOptions(data.options, ctx) }, ctx);
    }
    if (name === "pick") return showLies(data, ctx);
    if (name === "lies") return reveal(data, ctx);
    if (name === "reveal") return { data, phase: scoresPhase(), points: data.points, effects: [{ type: "sfx", name: "scores" }] };
  }
  if (event.type === "intent") {
    if (name === "write" && (event.kind === "draft" || event.kind === "write")) return write(data, event, ctx);
    if (name === "pick" && (event.kind === "pick" || event.kind === "hold")) return pick(data, event, ctx);
  }
  if (event.type === "seatsChanged" && (name === "write" || name === "pick")) return finished(data, ctx);
  return { data };
}

function commonView(data, ctx, seat) {
  const item = currentItem(data, ctx);
  const name = ctx.phase?.name;
  const revealed = name === "reveal" || name === "scores";
  const options = name === "pick" ? data.options
    .filter((option) => !seat || !option.writers.includes(seat.id))
    .map(({ id, text }) => ({ id, text })) : [];
  return {
    number: data.index + 1,
    count: ctx.items.length,
    prompt: item?.prompt || null,
    options,
    truth: revealed ? item.truth : null,
    fact: revealed ? item.fact || null : null,
    reveal: revealed ? data.rows : name === "lies" ? data.rows.filter((row) => !row.truth) : [],
  };
}

function hostView(data, ctx) {
  const name = ctx.phase?.name;
  // A ready marker at the start of voting would identify who wrote the truth.
  // Fold automatic votes into the final group in seat order.
  const complete = name === "pick" && allReady(data, ctx);
  const answered = name === "write" ? data.submitted : name === "pick"
    ? ctx.seats.filter(({ id }) => lockedPick(data, id) || (complete && data.matched.includes(id))).map(({ id }) => id) : [];
  return {
    ...commonView(data, ctx, null),
    answered,
    changes: name === "reveal" || name === "scores" ? data.changes : null,
    // A successful lie can offset a missed Double Down. Report the actual
    // misses to the host at scores, without adding votes to the phone views.
    ...(name === "scores" ? { missedDoubles: data.rows.filter((row) => !row.truth)
      .flatMap((row) => row.pickers.filter((id) => lockedPick(data, id)?.double)) } : {}),
  };
}

function seatView(data, ctx, seat) {
  const name = ctx.phase?.name;
  const matchedTruth = data.matched.includes(seat.id);
  return {
    ...commonView(data, ctx, seat),
    draft: own(data.drafts, seat.id) || "",
    submitted: data.submitted.includes(seat.id),
    matchedTruth,
    canPick: name === "pick" && seat.connected && !matchedTruth,
    ...(ctx.answerGrace && name === "pick" && !matchedTruth ? { canChange: true } : {}),
    pick: name === "pick" ? lockedPick(data, seat.id) : own(data.picks, seat.id) || null,
    selection: own(data.picks, seat.id)?.id || "",
    change: name === "reveal" || name === "scores" ? own(data.changes, seat.id) ?? 0 : null,
  };
}

/** @type {import("../types.js").ModeModule} */
export const mode = {
  id: "bluff",
  title: "Bulls**t",
  familyTitle: "Hogwash",
  version: 1,
  retiredPhases: ["review"],
  minPlayers: 3,
  pack: "bluff",
  itemCount: (length) => length === "short" ? 2 : length === "full" ? 4 : Number(length),
  start,
  step,
  betweenTurns: clearBluffTurn,
  currentItem,
  hostView,
  seatView,
};
