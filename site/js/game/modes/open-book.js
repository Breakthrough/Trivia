// Open Book. Players who opt in answer light personal prompts in private. Each spotlight names one
// player and shows the real answer between fakes. The other players pick the real answer.
// Only locked replies may appear in the choices. Their authors remain anonymous
// until the reveal. The subject can close the book to cancel that reveal.
import { ALL_ANSWERED_MS, INTRO_SILENT_MS, readTimeMs, scoresPhase } from "../phases.js";
import { shuffle } from "../random.js";
import { roundTo, weighted } from "../scoring.js";
import { MAX_LIE_LENGTH, cleanLie, sameAnswer as same } from "./bluff.js";

/** @typedef {import("../types.js").ModeContext} ModeContext */
/** @typedef {import("../types.js").ModeEvent} ModeEvent */
/** @typedef {import("../types.js").ModeStep} ModeStep */
/** @typedef {import("../types.js").Seat} Seat */
/** @typedef {"blend" | "room" | "forge"} DecoyMode */
/**
 * @typedef {Object} Choice One answer on the ballot.
 * @property {string} id
 * @property {string} text
 * @property {boolean} truth    True for the real answer of the subject.
 * @property {string[]} writers The seats that wrote this fake in Forge.
 * @property {string[]} sources The seats whose real reply this is. No view shows this list.
 */
/** @typedef {{ id: string, text: string, truth: boolean, writers: string[], pickers: string[] }} Row */
/** @typedef {{ id: string, held?: boolean }} Pick */
/**
 * @typedef {Object} Spot The spotlight that runs now.
 * @property {string} subject
 * @property {number} [readingId]           Phase where the subject first saw the Withdraw button.
 * @property {string} truth                  The real answer of the subject.
 * @property {Object<string, string>} fakes  The Forge drafts by seat id.
 * @property {string[]} forged               The seats that locked a fake.
 * @property {string[]} matched              The seats whose fake is the real answer.
 * @property {Choice[]} choices
 * @property {Object<string, Pick>} picks
 * @property {Row[]} rows                    The public result. Empty before the reveal.
 * @property {{ right: number, of: number } | null} tally
 * @property {Object<string, number>} points The raw points before the mode weight.
 * @property {Object<string, number> | null} changes The actual score changes.
 */
/**
 * @typedef {Object} Data
 * @property {number[]} order       The positions of the usable prompts in the items.
 * @property {number} batchStart    First prompt on the current private sheet.
 * @property {number} batchEnd      Exclusive end of that sheet in the full order.
 * @property {DecoyMode} decoyMode  The decoy mode that the game uses.
 * @property {boolean} fallback     True when the game replaced the decoy mode of the host with Blend.
 * @property {Object<string, boolean>} consent True for an open book. False for guess only.
 * @property {Object<string, (string | null)[]>} sheets The answers by seat id. Null is a pass.
 * @property {string[]} submitted
 * @property {number} index         The position of the current prompt in the order.
 * @property {Object<string, number>} turns The number of spotlights of each seat.
 * @property {number} played        The number of spotlights that started.
 * @property {Spot | null} spot
 * @property {{ reason: string, subject: string | null } | null} closed
 */

export const CONSENT_MS = 25000;
// Keep the first prompt's reading time. Each extra reply adds less time.
export function writingMs(count) {
  return Math.round(30 + 20 * Math.sqrt(count)) * 1000;
}

// A short Mix needs just one sheet. Split longer ones roughly in half,
// balancing large sets across enough sheets to keep each at six or fewer.
function batchEnd(total, start, mix) {
  const left = total - start;
  const batches = Math.max(Math.ceil(left / 6), mix && !start && total > 4 ? 2 : 1);
  return start + Math.ceil(left / batches);
}
export const SPOTLIGHT_EXTRA_MS = 1500;
export const FORGE_MS = 40000;
export const GUESS_MS = 25000;
/** The subject always has this time in the guess phase to close the book. */
export const GUESS_MIN_MS = 5000;
export const REVEAL_MS = 8000;
export const CLOSED_MS = 4000;
export const MAX_ANSWER_LENGTH = MAX_LIE_LENGTH;
export const MAX_CHOICES = 6;
export const MIN_CHOICES = 3;
/** Blend shows at most this many real replies. House fakes fill the other places. */
export const BLEND_REAL_DECOYS = 3;
/** Room only needs this many different real replies of other players. */
export const ROOM_MIN_DECOYS = 3;
export const RIGHT_POINTS = 1500;
export const SUBJECT_POINTS = 1500;
export const FOOL_POINTS = 300;
export const POINT_STEP = 10;
export const DECOY_MODES = Object.freeze(["blend", "room", "forge"]);
/** The number of connected players that each decoy mode needs at the start. */
export const MIN_PLAYERS = Object.freeze({ blend: 3, room: 5, forge: 4 });

/** The phases of a spotlight. */
const SPOT_PHASES = ["reading", "forge", "guess", "reveal", "scores"];
/** The phases in which the subject can close the book. */
const OPEN_PHASES = ["reading", "forge", "guess"];

function own(map, key) {
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
}

/** Cleans a text that a player wrote. The game uses the text filter of Hogwash. */
export function cleanAnswer(value) {
  return cleanLie(value);
}

function promptOf(item) {
  return item && typeof item.prompt === "string" ? item.prompt.trim() : "";
}

function decoysOf(item) {
  return item && Array.isArray(item.decoys) ? item.decoys.filter((text) => typeof text === "string") : [];
}

function itemAt(data, ctx, position) {
  return ctx.items[data.order[position]] || null;
}

function hasSeat(ctx, id) {
  return ctx.seats.some((seat) => seat.id === id);
}

function isIn(data, id) {
  return own(data.consent, id) === true;
}

function sheetOf(data, id) {
  return own(data.sheets, id) || Array(data.batchEnd - data.batchStart).fill("");
}

/** Gives the answer of a seat to a prompt. It is empty for a pass and for no answer. */
function replyOf(data, id, position) {
  const sheet = own(data.sheets, id);
  const text = sheet ? sheet[position - data.batchStart] : "";
  return typeof text === "string" ? text : "";
}

function lockedPick(spot, id) {
  const vote = own(spot.picks, id);
  return vote && !vote.held ? vote : null;
}

/** A player never sees an own fake or an own reply on the phone. A fake that is the real answer
 * hides the real answer, so the phone gives no hint before the reveal. */
function hiddenFrom(spot, choice, id) {
  return choice.writers.includes(id) || choice.sources.includes(id) || (choice.truth && spot.matched.includes(id));
}

/** @param {ModeContext} ctx @returns {ModeStep} */
function start(ctx) {
  const order = [];
  ctx.items.forEach((item, index) => {
    if (promptOf(item)) order.push(index);
  });
  const first = ctx.items[order[0]];
  const wanted = first && DECOY_MODES.includes(first.decoyMode) ? first.decoyMode : "blend";
  const here = ctx.seats.filter((seat) => seat.connected).length;
  const decoyMode = here < MIN_PLAYERS[wanted] ? "blend" : wanted;
  /** @type {Data} */
  const data = {
    order, batchStart: 0, batchEnd: batchEnd(order.length, 0, ctx.cycles),
    decoyMode, fallback: decoyMode !== wanted, consent: {}, sheets: {}, submitted: [],
    index: -1, turns: {}, played: 0, spot: null, closed: null,
  };
  if (!order.length) return { data, done: true };
  return { data, phase: { name: "intro", timerMs: INTRO_SILENT_MS } };
}

/** The engine flags this item when the host skips. The questionnaire shows no single item. */
function currentItem(data, ctx) {
  const closed = ctx.phase?.name === "closed" && data.closed && data.closed.reason !== "empty";
  return data.spot || closed ? itemAt(data, ctx, data.index) : null;
}

/** Ends the spotlight without a reveal. The private answer leaves the data of the spotlight. */
function close(data, reason, subject) {
  return {
    data: { ...data, spot: null, closed: { reason, subject } },
    phase: { name: "closed", timerMs: CLOSED_MS },
    effects: [{ type: "sfx", name: "tick" }],
  };
}

function startConsent(data) {
  return { data, phase: { name: "consent", timerMs: CONSENT_MS }, effects: [{ type: "sfx", name: "go" }] };
}

/** A seat without a choice only guesses. Room only needs enough open books for one ballot. */
function startAnswers(data, ctx) {
  const books = ctx.seats.filter((seat) => seat.connected && isIn(data, seat.id)).length;
  const small = data.decoyMode === "room" && books < ROOM_MIN_DECOYS + 1;
  if (!books || small) return close(data, "empty", null);
  return {
    data,
    phase: { name: "answers", timerMs: writingMs(data.batchEnd - data.batchStart) },
    effects: [{ type: "sfx", name: "go" }],
  };
}

/** Only opted-in players who locked their sheets can contribute answers. A timeout discards drafts. */
function sealSheets(data, ctx) {
  /** @type {Object<string, (string | null)[]>} */
  const sheets = {};
  for (const { id } of ctx.seats) {
    if (isIn(data, id) && data.submitted.includes(id)) sheets[id] = sheetOf(data, id).map((text) => (typeof text === "string" && text ? text : null));
  }
  return { ...data, sheets };
}

/** Gives the different real replies of the other open books, without the real answer. */
function realReplies(data, ctx, position, spot) {
  const groups = [];
  for (const { id } of ctx.seats) {
    const text = id !== spot.subject && isIn(data, id) ? replyOf(data, id, position) : "";
    if (!text || same(text, spot.truth)) continue;
    const group = groups.find((row) => same(row.text, text));
    if (group) group.sources.push(id);
    else groups.push({ text, writers: [], sources: [id] });
  }
  return groups;
}

/** Adds house fakes of the pack until the ballot is full. A fake is never on the ballot twice. */
function topUp(choices, item, ctx) {
  const list = choices.slice();
  for (const raw of shuffle(decoysOf(item), ctx.random)) {
    if (list.length >= MAX_CHOICES) break;
    const text = cleanAnswer(raw);
    if (text && !list.some((row) => same(row.text, text))) list.push({ id: "", text, truth: false, writers: [], sources: [] });
  }
  return list;
}

/**
 * Makes the ballot of a spotlight. The ids come after the shuffle, so an id gives no hint.
 * @returns {Choice[]} The ballot. It is empty when the pool has too few different answers.
 */
function buildChoices(data, ctx, position, spot, fakes) {
  /** @type {Choice[]} */
  let choices = [{ id: "", text: spot.truth, truth: true, writers: [], sources: [] }];
  const room = data.decoyMode === "room";
  let pool = fakes;
  if (data.decoyMode !== "forge") {
    pool = realReplies(data, ctx, position, spot);
    if (room && pool.length < ROOM_MIN_DECOYS) return [];
  }
  const most = data.decoyMode === "blend" ? BLEND_REAL_DECOYS : MAX_CHOICES - 1;
  for (const row of shuffle(pool, ctx.random).slice(0, most)) {
    choices.push({ id: "", text: row.text, truth: false, writers: row.writers, sources: row.sources });
  }
  if (!room) choices = topUp(choices, itemAt(data, ctx, position), ctx);
  if (choices.length < MIN_CHOICES) return [];
  return shuffle(choices, ctx.random).map((choice, index) => ({ ...choice, id: "c" + (index + 1) }));
}

/** @returns {Spot | null} Null when this subject cannot have a ballot. */
function openSpot(data, ctx, position, subject) {
  /** @type {Spot} */
  const spot = {
    subject, truth: replyOf(data, subject, position), fakes: {}, forged: [], matched: [],
    choices: [], picks: {}, rows: [], tally: null, points: {}, changes: null,
  };
  if (data.decoyMode === "forge") return spot;
  const choices = buildChoices(data, ctx, position, spot, []);
  return choices.length ? { ...spot, choices } : null;
}

/** Only a connected open book with an answer can be a subject. A seat with fewer turns goes first. */
function candidates(data, ctx, position) {
  const list = ctx.seats.filter((seat) => seat.connected && isIn(data, seat.id) && replyOf(data, seat.id, position));
  return shuffle(list, ctx.random).sort((a, b) => (own(data.turns, a.id) || 0) - (own(data.turns, b.id) || 0));
}

/** Starts the next prompt that has a subject and a ballot. It skips a prompt that has none. */
function nextSpotlight(data, ctx) {
  const base = { ...data, spot: null, closed: null };
  for (let position = data.index + 1; position < data.batchEnd; position++) {
    if (ctx.seats.filter((seat) => seat.connected).length < 2) return close({ ...base, index: position }, "nobody", null);
    for (const { id } of candidates(base, ctx, position)) {
      const spot = openSpot(base, ctx, position, id);
      if (!spot) continue;
      return {
        data: {
          ...base, index: position, played: base.played + 1, spot,
          turns: { ...base.turns, [id]: (own(base.turns, id) || 0) + 1 },
        },
        phase: { name: "reading", timerMs: readTimeMs(promptOf(itemAt(base, ctx, position))) + SPOTLIGHT_EXTRA_MS },
        effects: [{ type: "sfx", name: "land" }],
      };
    }
  }
  if (data.batchEnd < data.order.length) {
    const batchStart = data.batchEnd;
    return startAnswers({
      ...base, batchStart, batchEnd: batchEnd(data.order.length, batchStart, ctx.cycles),
      index: batchStart - 1, sheets: {}, submitted: [],
    }, ctx);
  }
  const ended = { ...base, index: data.order.length };
  // A game without one spotlight tells the room why it ends.
  return base.played ? { data: ended, done: true } : close(ended, "empty", null);
}

function canContinue(spot, ctx) {
  return ctx.seats.some(({ id, connected }) => connected && id !== spot.subject);
}

function hasWriter(data, ctx) {
  return ctx.seats.some(({ id, connected }) => id !== data.spot.subject && connected && isIn(data, id));
}

function startForge(data, ctx) {
  if (!hasSeat(ctx, data.spot.subject)) return close(data, "left", data.spot.subject);
  if (!canContinue(data.spot, ctx)) return close(data, "nobody", data.spot.subject);
  if (!hasWriter(data, ctx)) return startGuess(sealFakes(data, ctx), ctx);
  return { data, phase: { name: "forge", timerMs: FORGE_MS }, effects: [{ type: "sfx", name: "go" }] };
}

/** Collects the fakes. Equal fakes become one fake. A fake that is the real answer is no fake. */
function sealFakes(data, ctx) {
  const spot = data.spot;
  const matched = [];
  const groups = [];
  for (const { id } of ctx.seats) {
    if (!isIn(data, id) || !spot.forged.includes(id)) continue;
    const text = id === spot.subject ? "" : own(spot.fakes, id) || "";
    if (!text) continue;
    if (same(text, spot.truth)) {
      matched.push(id);
      continue;
    }
    const group = groups.find((row) => same(row.text, text));
    if (group) group.writers.push(id);
    else groups.push({ text, writers: [id], sources: [] });
  }
  const sealed = { ...spot, matched };
  return { ...data, spot: { ...sealed, fakes: {}, choices: buildChoices(data, ctx, data.index, sealed, groups) } };
}

function startGuess(data, ctx) {
  const spot = data.spot;
  if (!hasSeat(ctx, spot.subject)) return close(data, "left", spot.subject);
  if (!canContinue(spot, ctx)) return close(data, "nobody", spot.subject);
  let choices = spot.choices;
  // The reply of a removed player leaves the ballot before the room sees it.
  const stale = choices.some((choice) => choice.sources.some((id) => !hasSeat(ctx, id)));
  if (stale) choices = buildChoices(data, ctx, data.index, spot, []);
  if (choices.length < MIN_CHOICES) return close(data, "few", spot.subject);
  return {
    data: { ...data, spot: { ...spot, choices } },
    phase: { name: "guess", timerMs: ctx.seats.every((seat) => !seat.connected || seat.id === spot.subject
      || spot.matched.includes(seat.id)) ? GUESS_MIN_MS : GUESS_MS },
    effects: [{ type: "sfx", name: "go" }],
  };
}

/**
 * Counts the guesses. A connected seat that could guess counts. An away seat counts only with a
 * guess. A removed seat does not count.
 * @returns {Spot | null} Null when no seat could guess.
 */
function settle(spot, ctx) {
  const voters = ctx.seats.filter(({ id, connected }) => id !== spot.subject
    && (connected || Boolean(own(spot.picks, id)) || spot.matched.includes(id)));
  if (!voters.length) return null;
  const points = Object.fromEntries(ctx.seats.map(({ id }) => [id, 0]));
  /** @type {Row[]} */
  const rows = spot.choices.map((choice) => {
    const writers = choice.writers.filter((id) => hasSeat(ctx, id));
    const pickers = voters.filter(({ id }) => {
      // The writer of the real answer is right. The pick of that seat fools nobody.
      if (spot.matched.includes(id)) return choice.truth;
      const vote = own(spot.picks, id);
      return Boolean(vote) && vote.id === choice.id && !hiddenFrom(spot, choice, id);
    }).map(({ id }) => id);
    return { id: choice.id, text: choice.text, truth: choice.truth, writers, pickers };
  });
  let right = 0;
  for (const row of rows) {
    if (row.truth) {
      right = row.pickers.length;
      for (const id of row.pickers) points[id] += RIGHT_POINTS;
    } else if (row.writers.length && row.pickers.length) {
      const able = voters.filter(({ id }) => !row.writers.includes(id) && !spot.matched.includes(id)).length;
      for (const id of row.writers) points[id] += FOOL_POINTS * row.pickers.length / able / row.writers.length;
    }
  }
  points[spot.subject] += SUBJECT_POINTS * right / voters.length;
  for (const { id } of ctx.seats) points[id] = roundTo(points[id], POINT_STEP);
  const changes = Object.fromEntries(ctx.seats.map(({ id }) => [id, weighted(points[id], ctx.weight)]));
  return { ...spot, rows, tally: { right, of: voters.length }, points, changes };
}

/** The reveal needs the subject at the phone. An away subject cannot close the book. */
function reveal(data, ctx) {
  const spot = data.spot;
  const subject = ctx.seats.find((seat) => seat.id === spot.subject);
  if (!subject) return close(data, "left", spot.subject);
  if (!subject.connected) return close(data, "away", spot.subject);
  const settled = settle(spot, ctx);
  if (!settled) return close(data, "nobody", spot.subject);
  return {
    data: { ...data, spot: settled },
    phase: { name: "reveal", timerMs: REVEAL_MS },
    effects: [{ type: "sfx", name: "reveal" }],
  };
}

/** Gives the connected seats that the phase waits for. Null in a phase without input. */
function waitingFor(data, ctx) {
  const name = ctx.phase?.name;
  const spot = data.spot;
  const connected = ctx.seats.filter((seat) => seat.connected);
  if (name === "consent") return connected.filter(({ id }) => typeof own(data.consent, id) !== "boolean");
  if (name === "answers") return connected.filter(({ id }) => isIn(data, id) && !data.submitted.includes(id));
  if (name === "forge" && spot) return connected.filter(({ id }) => id !== spot.subject && isIn(data, id) && !spot.forged.includes(id));
  if (name === "guess" && spot) return connected.filter(({ id }) => id !== spot.subject && !spot.matched.includes(id) && !lockedPick(spot, id));
  return null;
}

/** The clock does not wait for an away seat. A game without phones does not hurry. */
function finished(data, ctx) {
  const waiting = waitingFor(data, ctx);
  if (!waiting || waiting.length || !ctx.seats.some((seat) => seat.connected)) return { data };
  const least = ctx.phase.name === "guess" ? GUESS_MIN_MS - ctx.phase.elapsedMs : 0;
  return { data, endPhaseInMs: Math.max(ALL_ANSWERED_MS, least) };
}

function setConsent(data, event, ctx) {
  const { seatId, value } = event;
  if (typeof value !== "boolean" || own(data.consent, seatId) === value) return { data };
  return finished({ ...data, consent: { ...data.consent, [seatId]: value } }, ctx);
}

/** Saves one draft, or locks the whole sheet. Only an open book has a sheet. */
function writeSheet(data, event, ctx) {
  const { seatId, value } = event;
  if (!isIn(data, seatId) || data.submitted.includes(seatId)) return { data };
  const count = data.batchEnd - data.batchStart;
  const sheet = sheetOf(data, seatId).slice();
  if (event.kind === "draft") {
    if (!value || typeof value !== "object" || !Number.isInteger(value.index)) return { data };
    if (value.index < 0 || value.index >= count) return { data };
    if (value.text !== null && typeof value.text !== "string") return { data };
    const text = value.text === null ? null : cleanAnswer(value.text);
    if (sheet[value.index] === text) return { data };
    sheet[value.index] = text;
    return { data: { ...data, sheets: { ...data.sheets, [seatId]: sheet } } };
  }
  let answers = sheet;
  if (value !== null) {
    if (typeof value !== "object" || !Array.isArray(value.answers) || value.answers.length !== count) return { data };
    if (!value.answers.every((entry) => entry === null || typeof entry === "string")) return { data };
    answers = value.answers.map((entry) => (entry === null ? null : cleanAnswer(entry)));
  }
  const sealed = answers.map((entry) => entry || null);
  return finished({
    ...data, sheets: { ...data.sheets, [seatId]: sealed }, submitted: [...data.submitted, seatId],
  }, ctx);
}

/** Saves the draft of a fake, or locks the fake. The subject writes no fake. */
function writeFake(data, event, ctx) {
  const spot = data.spot;
  const { seatId } = event;
  if (!isIn(data, seatId) || seatId === spot.subject || typeof event.value !== "string" || spot.forged.includes(seatId)) return { data };
  const text = cleanAnswer(event.value);
  const lock = event.kind === "forge";
  if (lock ? !text && event.value !== "" : own(spot.fakes, seatId) === text) return { data };
  const forged = lock ? [...spot.forged, seatId] : spot.forged;
  const next = { ...data, spot: { ...spot, fakes: { ...spot.fakes, [seatId]: text }, forged } };
  return lock ? finished(next, ctx) : { data: next };
}

/** Ignore tentative holds from older phones once a guess is saved. */
function pick(data, event, ctx) {
  const spot = data.spot;
  const { seatId, value } = event;
  if (seatId === spot.subject || spot.matched.includes(seatId) || !value || typeof value !== "object") return { data };
  const choice = spot.choices.find((row) => row.id === value.id);
  if (!choice || hiddenFrom(spot, choice, seatId)) return { data };
  const before = own(spot.picks, seatId);
  const held = event.kind === "hold";
  if (before && !before.held && (!ctx.answerGrace || held || before.id === choice.id)) return { data };
  if (held && before && before.id === choice.id) return { data };
  const vote = held ? { id: choice.id, held: true } : { id: choice.id };
  return finished({ ...data, spot: { ...spot, picks: { ...spot.picks, [seatId]: vote } } }, ctx);
}

/** The subject closes the book. The answer also leaves the sheet. */
function withdraw(data, seatId) {
  const sheet = own(data.sheets, seatId);
  const sheets = sheet
    ? { ...data.sheets, [seatId]: sheet.map((text, position) => (position + data.batchStart === data.index ? null : text)) }
    : data.sheets;
  return close({ ...data, sheets }, "withdrawn", seatId);
}

/** Drops all that a removed seat gave. The data stays the same object when no seat left. */
function prune(data, ctx) {
  const here = new Set(ctx.seats.map((seat) => seat.id));
  const spot = data.spot;
  const maps = [data.consent, data.sheets, data.turns, ...(spot ? [spot.fakes, spot.picks] : [])];
  if (maps.every((map) => Object.keys(map).every((id) => here.has(id)))) return data;
  const keep = (map) => Object.fromEntries(Object.entries(map).filter(([id]) => here.has(id)));
  const list = (ids) => ids.filter((id) => here.has(id));
  return {
    ...data,
    consent: keep(data.consent),
    sheets: keep(data.sheets),
    turns: keep(data.turns),
    submitted: list(data.submitted),
    spot: spot && {
      ...spot, fakes: keep(spot.fakes), picks: keep(spot.picks), forged: list(spot.forged), matched: list(spot.matched),
    },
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
    // A skip in a phase without a spotlight only ends that phase.
    if (name === "intro") return startConsent(data);
    if (name === "consent") return startAnswers(data, ctx);
    if (name === "answers") return nextSpotlight(sealSheets(data, ctx), ctx);
    if (name === "closed" && (data.closed?.reason === "empty" ||
        ctx.seats.filter((seat) => seat.connected).length < 2)) return { data, done: true };
    // A skip in a spotlight drops the points and the reveal.
    if (name === "closed" || name === "scores" || event.reason === "skip" || !data.spot) return nextSpotlight(data, ctx);
    if (name === "reading") {
      // Forge is optional. Keep the actual start of the spotlight across either path.
      const next = { ...data, spot: { ...data.spot, readingId: ctx.phase.id } };
      return data.decoyMode === "forge" ? startForge(next, ctx) : startGuess(next, ctx);
    }
    if (name === "forge") return startGuess(sealFakes(data, ctx), ctx);
    if (name === "guess") return reveal(data, ctx);
    if (name === "reveal") {
      // A pass on every remaining prompt can end a show before the scheduled count.
      const lastScore = data.batchEnd === data.order.length && !ctx.seats.some(({ id }) =>
        sheetOf(data, id).slice(data.index + 1 - data.batchStart).some(Boolean));
      return { data, lastScore, phase: scoresPhase(), points: data.spot.points, effects: [{ type: "sfx", name: "scores" }] };
    }
    return { data };
  }
  if (event.type === "intent") {
    const { kind } = event;
    if (name === "consent" && kind === "consent") return setConsent(data, event, ctx);
    if (name === "answers" && (kind === "draft" || kind === "submit")) return writeSheet(data, event, ctx);
    if (!data.spot) return { data };
    if (name === "forge" && (kind === "draft" || kind === "forge")) return writeFake(data, event, ctx);
    if (name === "guess" && (kind === "hold" || kind === "guess")) return pick(data, event, ctx);
    if (kind === "withdraw" && OPEN_PHASES.includes(name) && data.spot.subject === event.seatId) {
      return withdraw(data, event.seatId);
    }
    return { data };
  }
  if (event.type === "seatsChanged") {
    const next = prune(data, ctx);
    if (next.spot && OPEN_PHASES.includes(name)) {
      const subject = ctx.seats.find((seat) => seat.id === next.spot.subject);
      if (!subject?.connected) return close(next, subject ? "away" : "left", next.spot.subject);
      if (!canContinue(next.spot, ctx)) return close(next, "nobody", subject.id);
      // Before voting, remove a departed writer's answer from memory immediately.
      if (name === "reading" && next.spot.choices.some((row) => row.sources.some((id) => !hasSeat(ctx, id)))) {
        const choices = buildChoices(next, ctx, next.index, next.spot, []);
        return { data: { ...next, spot: { ...next.spot, choices } } };
      }
      // A vote cannot be moved to a different choice after the room sees the ballot.
      // End this spotlight if a removed player contributed an answer on it.
      if (name === "guess" && next.spot.choices.some((row) =>
        [...row.sources, ...row.writers].some((id) => !hasSeat(ctx, id)))) {
        return close(next, "few", subject.id);
      }
    }
    return finished(next, ctx);
  }
  return { data };
}

function commonView(data, ctx) {
  const name = ctx.phase?.name;
  const spot = SPOT_PHASES.includes(name) ? data.spot : null;
  const revealed = Boolean(spot) && (name === "reveal" || name === "scores");
  const closed = name === "closed" ? data.closed : null;
  const item = spot ? itemAt(data, ctx, data.index) : null;
  return {
    decoyMode: data.decoyMode,
    fallback: data.fallback,
    count: data.order.length,
    ...(name === "answers" ? { batchCount: data.batchEnd - data.batchStart } : {}),
    number: Math.min(data.order.length, Math.max(0, data.index + 1)),
    prompt: item ? promptOf(item) : null,
    subjectId: spot ? spot.subject : closed ? closed.subject : null,
    closed: closed ? closed.reason : null,
    truth: revealed ? spot.truth : null,
    reveal: revealed ? spot.rows : [],
    tally: revealed ? spot.tally : null,
  };
}

/** The big screen never shows a private answer before its reveal, and never whose reply a fake is. */
function hostView(data, ctx) {
  const name = ctx.phase?.name;
  const spot = SPOT_PHASES.includes(name) ? data.spot : null;
  let waiting = waitingFor(data, ctx);
  let done = () => false;
  if (name === "consent") done = (id) => typeof own(data.consent, id) === "boolean";
  else if (name === "answers") done = (id) => isIn(data, id) && data.submitted.includes(id);
  else if (name === "forge" && spot) done = (id) => spot.forged.includes(id);
  else if (name === "guess" && spot) {
    // The clock skips automatic votes. The board groups them with the last
    // voters so neither the markers nor the waiting count give them away.
    const complete = waiting.length === 0;
    done = (id) => Boolean(lockedPick(spot, id)) || (complete && spot.matched.includes(id));
    if (!complete && spot.matched.length) {
      waiting = ctx.seats.filter(({ id, connected }) => connected && id !== spot.subject && !done(id));
    }
  }
  const revealed = Boolean(spot) && (name === "reveal" || name === "scores");
  return {
    ...commonView(data, ctx),
    ...(name === "reading" && spot && data.decoyMode === "forge" ? { willForge: hasWriter(data, ctx) } : {}),
    options: name === "guess" && spot ? spot.choices.map(({ id, text }) => ({ id, text })) : [],
    answered: ctx.seats.filter(({ id }) => done(id)).map(({ id }) => id),
    pending: waiting ? waiting.map(({ id }) => id) : [],
    // The count of the open books stays secret while the players choose.
    books: name === "intro" || name === "consent" ? null : ctx.seats.filter(({ id }) => isIn(data, id)).length,
    changes: revealed ? spot.changes : null,
  };
}

/** The phone gets the state of its own seat only. A phone that connects again shows it again. */
function seatView(data, ctx, seat) {
  const name = ctx.phase?.name;
  const spot = SPOT_PHASES.includes(name) ? data.spot : null;
  const revealed = Boolean(spot) && (name === "reveal" || name === "scores");
  const consent = own(data.consent, seat.id);
  const answering = name === "answers" && consent === true;
  const subject = Boolean(spot) && spot.subject === seat.id;
  const guesser = Boolean(spot) && !subject;
  const vote = guesser ? own(spot.picks, seat.id) : undefined;
  const automatic = guesser && name === "guess" && spot.matched.includes(seat.id);
  const guessing = guesser && name === "guess" && !automatic;
  const wrote = revealed && spot.matched.includes(seat.id);
  const truthRow = revealed ? spot.rows.find((row) => row.truth) : null;
  const fooled = revealed
    ? spot.rows.filter((row) => !row.truth && row.writers.includes(seat.id)).reduce((sum, row) => sum + row.pickers.length, 0)
    : 0;
  return {
    ...commonView(data, ctx),
    consent: typeof consent === "boolean" ? consent : null,
    prompts: answering ? data.order.slice(data.batchStart, data.batchEnd).map((index) => promptOf(ctx.items[index])) : [],
    sheet: answering ? sheetOf(data, seat.id) : [],
    submitted: data.submitted.includes(seat.id),
    role: subject ? "subject" : guesser ? "guesser" : null,
    canWithdraw: subject && seat.connected && OPEN_PHASES.includes(name),
    ...(subject && OPEN_PHASES.includes(name) ? { spotlightId: spot.readingId ?? ctx.phase.id } : {}),
    fake: guesser && name === "forge" ? own(spot.fakes, seat.id) || "" : "",
    forged: guesser && name === "forge" && spot.forged.includes(seat.id),
    options: guessing
      ? spot.choices.filter((choice) => !hiddenFrom(spot, choice, seat.id)).map(({ id, text }) => ({ id, text }))
      : [],
    canGuess: guessing && seat.connected,
    ...(ctx.answerGrace && guessing ? { canChange: true } : {}),
    selection: vote ? vote.id : "",
    locked: automatic || (Boolean(vote) && !vote.held),
    right: Boolean(truthRow) && truthRow.pickers.includes(seat.id),
    wrote,
    fooled,
    change: revealed ? own(spot.changes, seat.id) ?? 0 : null,
  };
}

/** @type {import("../types.js").ModeModule} */
export const mode = {
  id: "open-book",
  title: "Open Book",
  version: 1,
  minPlayers: 3,
  pack: "personal",
  itemCount: (length) => length === "short" ? 4 : length === "full" ? 6 : Number(length),
  start,
  step,
  betweenTurns: (data, seats) => prune({ ...data, spot: null }, { seats }),
  currentItem,
  hostView,
  seatView,
};
