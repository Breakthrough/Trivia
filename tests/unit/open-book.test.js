// Open Book: the rules of the mode, the privacy of each answer, the points and the views.
// The tests give their own list of modes to the engine, so they do not need the mode in modes/index.js.
import { assert, assertEqual, test } from "../harness.js";
import { deepFreeze, join, ofType, scores } from "../helpers.js";
import { createGame, hostView, playableModes, reduce, seatView } from "../../site/js/game/engine.js";
import {
  writingMs, BLEND_REAL_DECOYS, CLOSED_MS, CONSENT_MS, FORGE_MS, GUESS_MIN_MS, GUESS_MS,
  MAX_ANSWER_LENGTH, MAX_CHOICES, REVEAL_MS, SPOTLIGHT_EXTRA_MS, cleanAnswer, mode,
} from "../../site/js/game/modes/open-book.js";
import { readTimeMs } from "../../site/js/game/phases.js";
import { randomInt, randomSource } from "../../site/js/game/random.js";
import { answersMatch } from "../../site/js/game/text-match.js";
import { LIMITS, checkPhoneMessage } from "../../site/js/shared/protocol.js";

// A second mode with no items. A show with two modes gives the last mode the weight 1.5.
const FILLER = { ...mode, id: "ob-filler" };
const MODES = [mode, FILLER];

// No two of these texts are the same answer for the game.
const DECOYS = ["Lemon", "Tiger", "Piano", "Rocket", "Castle", "Garden"];
const WORDS = ["Apple", "Banjo", "Cobra", "Dingo", "Eagle", "Falcon", "Gecko", "Heron", "Ibis", "Jackal"];
const TAGS = ["north", "south", "east", "west", "above", "below"];
const PROMPT = "Test prompt number 1?";

function range(count) {
  return Array.from({ length: count }, (unused, index) => index + 1);
}

function sorted(list) {
  return list.slice().sort();
}

function numberOf(id) {
  return Number(id.slice(1));
}

/** Makes test prompts. The host page adds decoyMode to each item in the same way. */
function items(decoyMode = "blend", count = 6) {
  return range(count).map((number) => ({
    id: "pe-" + String(number).padStart(4, "0"), tone: "family",
    prompt: "Test prompt number " + number + "?", decoys: DECOYS, decoyMode,
  }));
}

/** Gives the answer of a player to a prompt, for example "Apple north" for player 1 and prompt 0. */
function answerOf(number, position) {
  return WORDS[number - 1] + " " + TAGS[position];
}

function apply(state, event) {
  return reduce(deepFreeze(state), deepFreeze(event), MODES).state;
}

function lobby(count, seed = 12) {
  let state = createGame("BKTR", seed);
  for (const number of range(count)) state = apply(state, join(number));
  return state;
}

function begin(state, list = items(), length = "full") {
  return apply(state, { type: "startShow", modes: ["open-book"], length, lastIsFull: false, items: { "open-book": list } });
}

function start(count = 4, list = items(), length = "full", seed = 12) {
  return begin(lobby(count, seed), list, length);
}

function expire(state) {
  return apply(state, { type: "tick", ms: state.phase.remainingMs });
}

function send(state, number, kind, value) {
  return apply(state, { type: "intent", phaseId: state.phase.id, seatId: "s" + number, kind, value });
}

function big(state) {
  return hostView(state, MODES).mode.view;
}

function mine(state, number) {
  return seatView(state, MODES, "s" + number).mode.view;
}

/** Each seat sends its choice. The seats in the list open their books. */
function consentAll(state, open) {
  let next = state;
  for (const seat of state.seats) next = send(next, numberOf(seat.id), "consent", open.includes(numberOf(seat.id)));
  return next;
}

/** Runs the intro and the choice to join. Gives the state in the questionnaire. */
function toAnswers(count = 4, list = items(), open = null, length = "full", seed = 12) {
  return expire(consentAll(expire(start(count, list, length, seed)), open || range(count)));
}

/** Gives a full sheet for each of the players. */
function fullSheets(state, numbers) {
  const total = big(state).count;
  return Object.fromEntries(numbers.map((number) => [number, range(total).map((place) => answerOf(number, place - 1))]));
}

/** Locks one sheet for each player of the map. An answer that the map does not have is a pass. */
function fill(state, sheets) {
  const total = big(state).count;
  let next = state;
  for (const [number, answers] of Object.entries(sheets)) {
    next = send(next, Number(number), "submit", { answers: range(total).map((place) => answers[place - 1] ?? null) });
  }
  return next;
}

/** Gives the state in the phase "reading" of the first spotlight. Each open book has a full sheet. */
function toSpot(count = 4, list = items(), open = null, length = "full", seed = 12) {
  const state = toAnswers(count, list, open, length, seed);
  return expire(fill(state, fullSheets(state, open || range(count))));
}

function subjectOf(state) {
  return numberOf(big(state).subjectId);
}

/** Gives the players who are not the subject, in the order of the seats. */
function others(state) {
  const subject = subjectOf(state);
  return state.seats.map((seat) => numberOf(seat.id)).filter((number) => number !== subject);
}

function truthOf(state) {
  return state.mode.data.spot.truth;
}

function optionId(state, text) {
  return big(state).options.find((option) => option.text === text).id;
}

function guess(state, number, text) {
  return send(state, number, "guess", { id: optionId(state, text) });
}

function houseOption(state) {
  return big(state).options.find((option) => DECOYS.includes(option.text));
}

test("Open Book has the right id, pack, player count and length", () => {
  assertEqual([mode.id, mode.title, mode.pack, mode.minPlayers, mode.version], ["open-book", "Open Book", "personal", 3, 1]);
  assertEqual([mode.itemCount("short"), mode.itemCount("full")], [4, 6]);
  assert(!playableModes(lobby(2), MODES).includes(mode));
  assert(playableModes(lobby(3), MODES).includes(mode));
  assertEqual(start(2).stage, "lobby");
  assertEqual(start(3).stage, "playing");
  assertEqual(start(3, []).stage, "final");
  assertEqual(start(3, items().map((item) => ({ ...item, tone: "spicy" }))).stage, "final");
  assertEqual(hostView(start(3), MODES).mode.title, "Open Book");
  assertEqual(big(start(4, items(), "short")).count, 4);
  assertEqual(big(start(4, items("blend", 9))).count, 6);
});

test("the game text filter cleans each answer and limits it to 40 characters", () => {
  assertEqual(MAX_ANSWER_LENGTH, 40);
  assertEqual(cleanAnswer("  bad\n  data\u202e\t text  "), "bad data text");
  assertEqual(cleanAnswer("x".repeat(60)), "x".repeat(40));
  assertEqual([cleanAnswer({}), cleanAnswer(null), cleanAnswer(7)], ["", "", ""]);
});

test("each message of a phone fits the limits of the protocol", () => {
  const answers = range(6).map(() => "W".repeat(40));
  const values = [["consent", true], ["draft", { index: 5, text: answers[0] }], ["draft", { index: 0, text: null }],
    ["submit", { answers }], ["submit", { answers: answers.map(() => null) }], ["forge", answers[0]],
    ["hold", { id: "c6" }], ["guess", { id: "c6" }], ["withdraw", undefined]];
  for (const [kind, value] of values) {
    const message = { type: "intent", k: "k".repeat(40), n: 99999, i: 99999, phaseId: 9999, kind, value };
    assert(JSON.stringify(message).length < LIMITS.messageChars / 4, kind);
    assert(checkPhoneMessage(JSON.parse(JSON.stringify(message))) !== null, kind);
  }
});

test("the game asks each player first, and no choice means guess only", () => {
  let state = start(4);
  assertEqual([state.phase.name, state.phase.remainingMs], ["intro", 4000]);
  assertEqual([big(state).number, big(state).books, big(state).prompt], [0, null, null]);
  assert(send(state, 1, "consent", true) === state);
  const result = reduce(state, { type: "tick", ms: 4000 }, MODES);
  state = result.state;
  assertEqual([state.phase.name, state.phase.remainingMs], ["consent", CONSENT_MS]);
  assertEqual(ofType(result.effects, "sfx"), [{ type: "sfx", name: "go" }]);
  assertEqual(ofType(result.effects, "say"), []);
  for (const value of [null, undefined, 1, "yes", {}, []]) assert(send(state, 1, "consent", value) === state);
  state = send(state, 1, "consent", true);
  assert(send(state, 1, "consent", true) === state);
  assertEqual([mine(state, 1).consent, mine(state, 2).consent], [true, null]);
  assertEqual(big(state).answered, ["s1"]);
  // The count of the open books stays secret while the players choose.
  assertEqual(big(state).books, null);
  state = send(state, 1, "consent", false);
  state = send(state, 1, "consent", true);
  state = send(state, 2, "consent", false);
  assertEqual(state.phase.remainingMs, CONSENT_MS);
  state = expire(state);
  assertEqual([state.phase.name, state.phase.remainingMs], ["answers", writingMs(6)]);
  assertEqual(range(4).map((number) => mine(state, number).consent), [true, false, null, null]);
  assertEqual([big(state).books, big(state).pending], [1, ["s1"]]);
  assertEqual(mine(state, 1).prompts.length, 6);
  assertEqual([mine(state, 3).prompts, mine(state, 3).sheet], [[], []]);
  assert(send(state, 3, "draft", { index: 0, text: "Sneaky" }) === state);
  assert(send(state, 2, "submit", null) === state);
});

test("the choice ends one second after all connected players chose", () => {
  let state = expire(start(4));
  state = apply(state, { type: "seatStatus", seatId: "s4", connected: false });
  for (const number of [1, 2]) state = send(state, number, "consent", true);
  assertEqual(state.phase.remainingMs, CONSENT_MS);
  state = send(state, 3, "consent", false);
  assertEqual(state.phase.remainingMs, 1000);
  state = expire(state);
  assertEqual([state.phase.name, mine(state, 4).consent], ["answers", null]);
});

test("a table where nobody opens a book gets a short note and no points", () => {
  let state = expire(start(3));
  for (const number of [1, 2, 3]) state = send(state, number, "consent", false);
  const result = reduce(state, { type: "tick", ms: state.phase.remainingMs }, MODES);
  state = result.state;
  assertEqual([state.phase.name, state.phase.remainingMs], ["closed", CLOSED_MS]);
  assertEqual(ofType(result.effects, "sfx"), [{ type: "sfx", name: "tick" }]);
  assertEqual([big(state).closed, big(state).subjectId, big(state).books], ["empty", null, 0]);
  assertEqual(mine(state, 1).closed, "empty");
  assertEqual(ofType(reduce(state, { type: "skipQuestion" }, MODES).effects, "flagItem"), []);
  state = expire(state);
  assertEqual(state.stage, "final");
  assertEqual(state.seats.map((seat) => seat.score), [0, 0, 0]);
  // The same happens when no player chooses in time.
  assertEqual(big(expire(expire(start(3)))).closed, "empty");
});

test("the questionnaire keeps drafts, passes and the final sheet private", () => {
  let state = toAnswers(4, items(), [1, 2, 3]);
  assertEqual(mine(state, 1).sheet, ["", "", "", "", "", ""]);
  assertEqual(mine(state, 1).prompts[0], PROMPT);
  const wrong = [null, "text", {}, { index: -1, text: "x" }, { index: 6, text: "x" }, { index: 0.5, text: "x" },
    { index: 0, text: 5 }, { index: 0 }];
  for (const value of wrong) assert(send(state, 1, "draft", value) === state);
  const other = mine(state, 2);
  const screen = big(state);
  state = send(state, 1, "draft", { index: 0, text: "  Secret\n  pond \u202e " });
  assertEqual(mine(state, 1).sheet[0], "Secret pond");
  assert(send(state, 1, "draft", { index: 0, text: "Secret pond" }) === state);
  state = send(state, 1, "draft", { index: 1, text: null });
  assertEqual(mine(state, 1).sheet.slice(0, 2), ["Secret pond", null]);
  assert(!mine(state, 1).submitted);
  assertEqual(mine(state, 2), other);
  assertEqual(big(state), screen);
  const bad = [undefined, "x", {}, { answers: "x" }, { answers: ["a"] }, { answers: [1, 2, 3, 4, 5, 6] },
    { answers: ["a", "b", "c", "d", "e", "f", "g"] }];
  for (const value of bad) assert(send(state, 1, "submit", value) === state);
  state = send(state, 1, "submit", { answers: ["Secret pond", null, "", "  ", "Blue\tkite", "x".repeat(60)] });
  assertEqual(mine(state, 1).sheet, ["Secret pond", null, null, null, "Blue kite", "x".repeat(40)]);
  assert(mine(state, 1).submitted);
  assert(send(state, 1, "draft", { index: 2, text: "Late" }) === state);
  assert(send(state, 1, "submit", null) === state);
  assertEqual([big(state).answered, big(state).pending], [["s1"], ["s2", "s3"]]);
  for (const view of [big(state), mine(state, 2), mine(state, 4)]) {
    const text = JSON.stringify(view);
    assert(!text.includes("Secret pond") && !text.includes("Blue kite"));
  }
});

test("the deadline discards unlocked replies, and all locked books end the questionnaire early", () => {
  let state = toAnswers(4, items(), [1, 2, 3]);
  state = send(state, 1, "draft", { index: 0, text: "Apple north" });
  state = send(state, 2, "draft", { index: 0, text: "Banjo north" });
  state = send(state, 2, "submit", null);
  assertEqual(mine(state, 2).sheet, ["Banjo north", null, null, null, null, null]);
  assertEqual(state.phase.remainingMs, writingMs(6));
  state = expire(state);
  assertEqual([state.phase.name, state.phase.remainingMs], ["reading", readTimeMs(PROMPT) + SPOTLIGHT_EXTRA_MS]);
  assertEqual(big(state).subjectId, "s2");
  assertEqual(state.mode.data.sheets, { s2: ["Banjo north", null, null, null, null, null] });
  assert(!JSON.stringify(state.mode.data).includes("Apple north"));
  const ballot = expire(state);
  assertEqual(ballot.phase.name, "guess");
  assert(!big(ballot).options.some((option) => option.text === "Apple north"));

  let quick = toAnswers(4, items(), [1, 2]);
  quick = send(quick, 1, "submit", null);
  assertEqual(quick.phase.remainingMs, writingMs(6));
  quick = send(quick, 2, "submit", null);
  assertEqual(quick.phase.remainingMs, 1000);
  // Two open books that passed all questions give no spotlight.
  quick = expire(quick);
  assertEqual([quick.phase.name, big(quick).closed, big(quick).books], ["closed", "empty", 2]);
  assertEqual(expire(quick).stage, "final");
});

test("Blend mixes three anonymous replies with house fakes and hides a player's own reply", () => {
  let state = toSpot(6);
  const subject = subjectOf(state);
  const truth = answerOf(subject, 0);
  assertEqual([state.phase.name, big(state).number, big(state).count, big(state).prompt], ["reading", 1, 6, PROMPT]);
  assertEqual([big(state).decoyMode, big(state).fallback, big(state).options], ["blend", false, []]);
  assertEqual(mine(state, subject).role, "subject");
  for (const number of others(state)) assertEqual(mine(state, number).role, "guesser");
  for (const { id } of state.seats) assert(!JSON.stringify(seatView(state, MODES, id)).includes(truth));
  assert(!JSON.stringify(big(state)).includes(truth));
  state = expire(state);
  assertEqual([state.phase.name, state.phase.remainingMs], ["guess", GUESS_MS]);
  const options = big(state).options;
  assertEqual(options.map((option) => option.id), ["c1", "c2", "c3", "c4", "c5", "c6"]);
  assert(options.every((option) => Object.keys(option).sort().join(",") === "id,text"));
  const texts = options.map((option) => option.text);
  assertEqual(texts.filter((text) => text === truth).length, 1);
  assertEqual(texts.filter((text) => DECOYS.includes(text)).length, 2);
  const real = texts.filter((text) => text !== truth && !DECOYS.includes(text));
  assertEqual(real.length, BLEND_REAL_DECOYS);
  assert(real.every((text) => others(state).some((number) => answerOf(number, 0) === text)));
  for (const number of others(state)) {
    const view = mine(state, number);
    assert(view.canGuess && !view.options.some((option) => option.text === answerOf(number, 0)));
    assertEqual(view.options.length, texts.includes(answerOf(number, 0)) ? 5 : 6);
  }
  assertEqual([mine(state, subject).options, mine(state, subject).canGuess], [[], false]);
  // No view tells the real answer, or whose reply a fake is.
  for (const view of [big(state), ...range(6).map((number) => mine(state, number))]) {
    assertEqual([view.truth, view.reveal, view.tally], [null, [], null]);
    assert(!JSON.stringify(view).includes("sources"));
  }
});

test("equal replies become one answer, and a reply that equals the real answer is no fake", () => {
  for (const seed of [3, 4, 5, 6, 7, 8]) {
    let state = toAnswers(5, items(), null, "full", seed);
    state = expire(fill(state, { 1: ["Blue Whale"], 2: ["blue whales"], 3: ["The Blue Whale"], 4: ["Tiger"], 5: ["Zebra"] }));
    const subject = subjectOf(state);
    state = expire(state);
    assertEqual(state.phase.name, "guess");
    const options = big(state).options;
    assertEqual(options.length, 6);
    for (const text of ["Blue Whale", "Tiger", "Zebra"]) {
      assertEqual(options.filter((option) => answersMatch(option.text, text)).length, 1, text);
    }
    for (const option of options) {
      assertEqual(options.filter((other) => answersMatch(option.text, other.text)).length, 1, option.text);
    }
    // A player who gave the merged reply does not see it. The real answer stays on each ballot.
    const twins = [1, 2, 3];
    for (const number of twins.filter((twin) => twin !== subject)) {
      const seen = mine(state, number).options.filter((option) => answersMatch(option.text, "Blue Whale")).length;
      assertEqual(seen, twins.includes(subject) ? 1 : 0);
    }
  }
});

test("a short or broken house list never pads the ballot with copies", () => {
  const odd = items().map((item) => ({ ...item, decoys: ["Lemon", "lemons", 5, null, "   ", "Tiger", "Apple north"] }));
  const state = expire(expire(fill(toAnswers(3, odd), { 1: ["Apple north"] })));
  assertEqual([state.phase.name, big(state).subjectId, big(state).options.length], ["guess", "s1", 3]);
  for (const text of ["Apple north", "Lemon", "Tiger"]) {
    assertEqual(big(state).options.filter((option) => answersMatch(option.text, text)).length, 1, text);
  }
  // A ballot needs three answers. Two replies and no house fake give no spotlight.
  const bare = items().map((item) => ({ ...item, decoys: [] }));
  const none = expire(fill(toAnswers(3, bare), { 1: ["Apple north"], 2: ["Banjo north"] }));
  assertEqual([none.phase.name, big(none).closed], ["closed", "empty"]);
});

test("Room only shows real replies only, and skips a prompt with too few different replies", () => {
  let state = toAnswers(5, items("room"));
  assertEqual([big(state).decoyMode, big(state).fallback], ["room", false]);
  // The first prompt has two different replies. The second prompt has five.
  state = expire(fill(state, {
    1: ["Same thing", "Apple south"], 2: ["same things", "Banjo south"], 3: ["The same thing", "Cobra south"],
    4: ["Other", "Dingo south"], 5: [null, "Eagle south"],
  }));
  assertEqual([state.phase.name, big(state).number, big(state).prompt], ["reading", 2, "Test prompt number 2?"]);
  state = expire(state);
  const texts = big(state).options.map((option) => option.text);
  assertEqual(sorted(texts), range(5).map((number) => answerOf(number, 1)));
  for (const number of others(state)) assertEqual(mine(state, number).options.length, 4);

  const none = expire(fill(toAnswers(5, items("room")), { 1: ["Apple north"], 2: ["Banjo north"], 3: ["Cobra north"] }));
  assertEqual([none.phase.name, big(none).closed, big(none).books], ["closed", "empty", 5]);

  const wide = expire(toSpot(10, items("room")));
  const all = range(10).map((number) => answerOf(number, 0));
  assertEqual(big(wide).options.length, MAX_CHOICES);
  assert(big(wide).options.every((option) => all.includes(option.text)));
});

test("a small starting roster falls back to Blend, but too few consents close Room only", () => {
  const pair = (state) => [big(state).decoyMode, big(state).fallback];
  assertEqual(pair(start(4, items("room"))), ["blend", true]);
  assertEqual(pair(start(5, items("room"))), ["room", false]);
  assertEqual(pair(start(3, items("forge"))), ["blend", true]);
  assertEqual(pair(start(4, items("forge"))), ["forge", false]);
  assertEqual(pair(start(5, items("poker"))), ["blend", false]);
  assertEqual(pair(start(5, items().map(({ decoyMode, ...item }) => item))), ["blend", false]);
  // An away player does not count at the start.
  const away = apply(lobby(5), { type: "seatStatus", seatId: "s5", connected: false });
  assertEqual(pair(begin(away, items("room"))), ["blend", true]);
  // The mode everyone consented to cannot change after the choice.
  const few = toAnswers(5, items("room"), [1, 2, 3]);
  assertEqual([pair(few), few.phase.name, big(few).closed], [["room", false], "closed", "empty"]);
  assertEqual(expire(few).stage, "final");
  const enough = toAnswers(5, items("room"), [1, 2, 3, 4]);
  assertEqual([pair(enough), enough.phase.name], [["room", false], "answers"]);
  const ballot = expire(expire(fill(enough, fullSheets(enough, [1, 2, 3, 4]))));
  assertEqual(sorted(mine(ballot, 5).options.map((option) => option.text)), range(4).map((number) => answerOf(number, 0)));
});

test("Forge allows a pass and never asks or waits for guess-only players to write", () => {
  let state = expire(toSpot(4, items("forge"), [1, 2]));
  const writer = subjectOf(state) === 1 ? 2 : 1;
  assertEqual([state.phase.name, big(state).pending], ["forge", ["s" + writer]]);
  for (const kind of ["draft", "forge"]) assert(send(state, 3, kind, "Private fake") === state);
  assert(send(state, 4, "forge", "") === state);
  state = send(state, writer, "draft", "Changed my mind");
  state = send(state, writer, "forge", "");
  assertEqual([state.phase.remainingMs, big(state).pending, mine(state, writer).forged], [1000, [], true]);
  assert(send(state, writer, "forge", "Too late") === state);
  state = expire(state);
  assertEqual([state.phase.name, mine(state, 3).canGuess, mine(state, 4).canGuess], ["guess", true, true]);
  assert(!JSON.stringify(state.mode.data).includes("Changed my mind"));
  const alone = expire(toSpot(4, items("forge"), [1]));
  assertEqual([alone.phase.name, big(alone).pending], ["guess", ["s2", "s3", "s4"]]);
  assertEqual(big(alone).options.filter((option) => DECOYS.includes(option.text)).length, 5);
});

test("Forge collects fakes for the named player and merges equal fakes", () => {
  let state = toSpot(4, items("forge"));
  const subject = subjectOf(state);
  const [a, b, c] = others(state);
  const truth = answerOf(subject, 0);
  assertEqual([state.phase.name, big(state).options], ["reading", []]);
  state = expire(state);
  assertEqual([state.phase.name, state.phase.remainingMs], ["forge", FORGE_MS]);
  assert(send(state, subject, "forge", "My own fake") === state);
  assert(send(state, subject, "draft", "My own fake") === state);
  for (const value of [null, 5, {}, "   "]) assert(send(state, a, "forge", value) === state);
  state = send(state, a, "draft", "Moon cheese");
  assertEqual([mine(state, a).fake, mine(state, a).forged, big(state).answered], ["Moon cheese", false, []]);
  state = send(state, a, "forge", "  Moon\n cheese ");
  assert(mine(state, a).forged);
  assert(send(state, a, "draft", "Changed") === state);
  assert(send(state, a, "forge", "Changed") === state);
  state = send(state, b, "forge", "moon cheeses");
  assertEqual(state.phase.remainingMs, FORGE_MS);
  // The third player writes the real answer.
  state = send(state, c, "forge", truth.toUpperCase());
  assertEqual([state.phase.remainingMs, big(state).answered.length], [1000, 3]);
  for (const view of [big(state), mine(state, b), mine(state, subject)]) assert(!JSON.stringify(view).includes("Moon cheese"));

  state = expire(state);
  assertEqual(state.phase.name, "guess");
  const options = big(state).options;
  assertEqual(options.length, 6);
  assertEqual(options.filter((option) => answersMatch(option.text, "Moon cheese")).length, 1);
  assertEqual(options.filter((option) => DECOYS.includes(option.text)).length, 4);
  assertEqual(options.filter((option) => option.text === truth).length, 1);
  const fake = optionId(state, "Moon cheese");
  const real = optionId(state, truth);
  for (const number of [a, b]) {
    assertEqual(mine(state, number).options.length, 5);
    assert(!mine(state, number).options.some((option) => option.id === fake));
    assert(send(state, number, "guess", { id: fake }) === state);
  }
  // An exact match earns credit automatically. The phone never offers a second vote.
  const matched = mine(state, c);
  assertEqual([matched.options, matched.locked, matched.canGuess, matched.wrote, matched.truth], [[], true, false, false, null]);
  // The board cannot single out the automatic vote while the others decide.
  assertEqual([big(state).answered, big(state).pending], [[], ["s" + a, "s" + b, "s" + c]]);
  assert(send(state, c, "guess", { id: real }) === state);
  assert(send(state, c, "hold", { id: fake }) === state);
  state = send(state, a, "guess", { id: real });
  state = send(state, b, "guess", { id: houseOption(state).id });
  assert(send(state, c, "guess", { id: fake }) === state);
  assertEqual(state.phase.remainingMs, GUESS_MIN_MS);

  state = expire(state);
  assertEqual([state.phase.name, state.phase.remainingMs], ["reveal", REVEAL_MS]);
  assertEqual([big(state).truth, big(state).tally], [truth, { right: 2, of: 3 }]);
  const rows = big(state).reveal;
  assertEqual(sorted(rows.find((row) => row.truth).pickers), sorted(["s" + a, "s" + c]));
  const fakeRow = rows.find((row) => row.id === fake);
  // The writer of the real answer is right. The pick of that player fools nobody.
  assertEqual([fakeRow.writers, fakeRow.pickers], [["s" + a, "s" + b], []]);
  assertEqual(big(state).changes, { ["s" + subject]: 1000, ["s" + a]: 1500, ["s" + b]: 0, ["s" + c]: 1500 });
  assert(mine(state, c).wrote && mine(state, c).right);
  assertEqual([mine(state, a).right, mine(state, b).right, mine(state, b).change], [true, false, 0]);
  assertEqual(state.seats.map((seat) => seat.score), [0, 0, 0, 0]);
  state = expire(state);
  assertEqual(state.phase.name, "scores");
  assertEqual(scores(state), { ["s" + subject]: 1000, ["s" + a]: 1500, ["s" + b]: 0, ["s" + c]: 1500 });
});

test("a locked Forge fake can earn a bonus, and an unlocked draft is erased at the deadline", () => {
  let state = expire(toSpot(4, items("forge")));
  const subject = subjectOf(state);
  const [a, b, c] = others(state);
  const truth = answerOf(subject, 0);
  state = send(state, a, "forge", "Moon cheese");
  state = send(state, b, "forge", "Star soup");
  state = send(state, c, "draft", "Sun tea");
  assertEqual(mine(state, c).fake, "Sun tea");
  for (const view of [big(state), mine(state, a), mine(state, subject)]) assert(!JSON.stringify(view).includes("Sun tea"));
  state = expire(state);
  assertEqual([state.phase.name, big(state).options.length], ["guess", 6]);
  assert(!JSON.stringify(state.mode.data).includes("Sun tea"));
  assertEqual(big(state).options.filter((option) => DECOYS.includes(option.text)).length, 3);
  state = guess(state, a, "Star soup");
  state = guess(state, b, truth);
  state = guess(state, c, "Star soup");
  state = expire(expire(state));
  assertEqual(state.phase.name, "scores");
  assertEqual(scores(state), { ["s" + subject]: 500, ["s" + a]: 0, ["s" + b]: 1800, ["s" + c]: 0 });
  assertEqual([mine(state, b).fooled, mine(state, b).change, mine(state, a).fooled], [2, 1800, 0]);
  const row = big(state).reveal.find((entry) => entry.text === "Star soup");
  assertEqual([row.writers, row.pickers], [["s" + b], ["s" + a, "s" + c]]);
});

test("a Forge ballot with too few answers closes the spotlight", () => {
  const bare = items("forge").map((item) => ({ ...item, decoys: [] }));
  const state = expire(toSpot(4, bare));
  const [a, b] = others(state);
  assertEqual(state.phase.name, "forge");
  const few = expire(send(state, a, "forge", "Only fake"));
  assertEqual([few.phase.name, big(few).closed, big(few).subjectId], ["closed", "few", big(state).subjectId]);
  const enough = expire(send(send(state, a, "forge", "Only fake"), b, "forge", "Second fake"));
  assertEqual([enough.phase.name, big(enough).options.length], ["guess", 3]);
});

test("a tap counts at the deadline, a lock is final, and the subject always has time to close the book", () => {
  let state = expire(toSpot(4));
  const subject = subjectOf(state);
  const [a, b, c] = others(state);
  const real = optionId(state, answerOf(subject, 0));
  const wrong = houseOption(state);
  for (const value of [null, "c1", {}, { id: "missing" }, { id: 5 }]) {
    assert(send(state, a, "guess", value) === state);
    assert(send(state, a, "hold", value) === state);
  }
  assert(send(state, subject, "guess", { id: wrong.id }) === state);
  const quiet = mine(state, b);
  state = send(state, a, "hold", { id: wrong.id });
  assert(send(state, a, "hold", { id: wrong.id }) === state);
  assertEqual([mine(state, a).selection, mine(state, a).locked, big(state).answered], [wrong.id, false, []]);
  assertEqual(mine(state, b), quiet);
  state = send(state, a, "hold", { id: real });
  state = apply(state, { type: "tick", ms: 2000 });
  state = send(state, b, "guess", { id: real });
  assert(send(state, b, "hold", { id: wrong.id }) === state);
  assert(send(state, b, "guess", { id: wrong.id }) === state);
  assertEqual([mine(state, b).locked, big(state).answered], [true, ["s" + b]]);
  state = send(state, c, "guess", { id: wrong.id });
  assertEqual(state.phase.remainingMs, GUESS_MS - 2000);
  // The last lock ends the phase early, but not before five seconds of the phase.
  assertEqual(send(state, a, "guess", { id: real }).phase.remainingMs, GUESS_MIN_MS - 2000);
  assertEqual(send(apply(state, { type: "tick", ms: 4000 }), a, "guess", { id: real }).phase.remainingMs, 1000);
  state = expire(state);
  assertEqual([state.phase.name, big(state).tally], ["reveal", { right: 2, of: 3 }]);
  assertEqual(big(state).changes, { ["s" + subject]: 1000, ["s" + a]: 1500, ["s" + b]: 1500, ["s" + c]: 0 });
  assertEqual([mine(state, a).selection, mine(state, a).right], [real, true]);
});

test("right guesses score 1,500 and the subject scores in proportion to the right guesses", () => {
  let state = expire(toSpot(5));
  const subject = subjectOf(state);
  const [a, b, c, d] = others(state);
  const truth = answerOf(subject, 0);
  state = guess(state, a, truth);
  state = guess(state, b, truth);
  state = send(state, c, "guess", { id: houseOption(state).id });
  let result = reduce(state, { type: "tick", ms: state.phase.remainingMs }, MODES);
  state = result.state;
  assertEqual(state.phase.name, "reveal");
  assertEqual(ofType(result.effects, "sfx"), [{ type: "sfx", name: "reveal" }]);
  assertEqual(big(state).tally, { right: 2, of: 4 });
  const changes = { ["s" + subject]: 750, ["s" + a]: 1500, ["s" + b]: 1500, ["s" + c]: 0, ["s" + d]: 0 };
  assertEqual(big(state).changes, changes);
  // The players get the points when the phase "scores" starts.
  assertEqual(state.seats.map((seat) => seat.score), [0, 0, 0, 0, 0]);
  // The reveal is final. The subject cannot close the book now.
  assert(!mine(state, subject).canWithdraw);
  assert(send(state, subject, "withdraw") === state);
  assertEqual([mine(state, subject).truth, mine(state, d).truth], [truth, truth]);
  assertEqual([mine(state, d).right, mine(state, d).selection, mine(state, d).change], [false, "", 0]);
  const rows = big(state).reveal;
  assert(rows.every((row) => Object.keys(row).sort().join(",") === "id,pickers,text,truth,writers"));
  // Blend never tells whose reply a fake is.
  assert(rows.every((row) => row.writers.length === 0));
  result = reduce(state, { type: "tick", ms: state.phase.remainingMs }, MODES);
  assertEqual(result.state.phase.name, "scores");
  assertEqual(ofType(result.effects, "sfx"), [{ type: "sfx", name: "scores" }]);
  assertEqual(scores(result.state), changes);
});

test("the subject can close the book before the reveal, and the answer leaves the game", () => {
  for (const [decoys, steps, phase] of [["blend", 0, "reading"], ["blend", 1, "guess"], ["forge", 1, "forge"]]) {
    let state = toSpot(4, items(decoys));
    for (let step = 0; step < steps; step++) state = expire(state);
    assertEqual(state.phase.name, phase);
    const subject = subjectOf(state);
    const [a] = others(state);
    const truth = answerOf(subject, 0);
    assert(mine(state, subject).canWithdraw && !mine(state, a).canWithdraw);
    assert(send(state, a, "withdraw") === state);
    const result = reduce(state, { type: "intent", phaseId: state.phase.id, seatId: "s" + subject, kind: "withdraw", value: null }, MODES);
    state = result.state;
    assertEqual([state.phase.name, state.phase.remainingMs], ["closed", CLOSED_MS]);
    assertEqual(ofType(result.effects, "sfx"), [{ type: "sfx", name: "tick" }]);
    assertEqual([big(state).closed, big(state).subjectId, big(state).truth], ["withdrawn", "s" + subject, null]);
    assert(!JSON.stringify(state.mode.data).includes(truth));
    for (const view of [big(state), ...range(4).map((number) => mine(state, number))]) assert(!JSON.stringify(view).includes(truth));
    state = expire(state);
    assertEqual([state.phase.name, big(state).number], ["reading", 2]);
    // A player with fewer spotlights goes first.
    assert(subjectOf(state) !== subject);
    assertEqual(state.seats.map((seat) => seat.score), [0, 0, 0, 0]);
  }
});

// Use the actual controller key, two-tap confirmation and input guard, rather
// than dispatching a withdrawal straight to the reducer.
async function confirmWithdrawal(before, after) {
  const { html, render } = await import("../../site/js/ui/lib.js");
  const { Controller } = await import("../../site/js/player/controller.js");
  const box = document.createElement("div");
  const id = big(before).subjectId;
  let state = before;
  const session = {
    view: () => seatView(state, MODES, id),
    intent(kind, value) {
      state = send(state, numberOf(id), kind, value);
      return true;
    },
  };
  function button() {
    render(html`<${Controller} game=${session.view()} session=${session} away=${false} />`, box);
    const control = box.querySelector("#ob-withdraw:not(:disabled)");
    assert(control, "Withdrawal available in " + state.phase.name);
    return control;
  }
  try {
    button().click();
    await Promise.resolve();
    assert(state === before, "First tap only arms the button");
    state = after;
    const confirm = button();
    assert(confirm.textContent.includes("Tap again"), "Confirmation survives the phase change");
    confirm.click();
    assertEqual([state.phase.name, big(state).closed, big(state).truth], ["closed", "withdrawn", null]);
    assertEqual(state.seats.map((seat) => seat.score), [0, 0, 0, 0]);
  } finally {
    render(null, box);
  }
}

test("Withdraw stays armed across reading and guessing with or without a Forge phase", async () => {
  for (const open of [[1], [1, 2]]) {
    const reading = toSpot(4, items("forge"), open);
    assertEqual(big(reading).willForge, open.length > 1);
    const next = expire(reading);
    assertEqual(next.phase.name, open.length === 1 ? "guess" : "forge");
    const ballot = next.phase.name === "forge" ? expire(next) : next;
    // The subject may receive only the reading and guessing views.
    await confirmWithdrawal(reading, ballot);
  }
});

test("the subject can withdraw while Forge and guess inputs are locked for delivery", async () => {
  const finish = (state) => apply(state, { type: "tick", ms: state.phase.remainingMs + (state.phase.graceMs || 0) });
  let state = apply(lobby(4), { type: "startShow", modes: ["open-book"], length: "short", lastIsFull: false,
    answerGrace: true, items: { "open-book": items("forge") } });
  state = finish(consentAll(finish(state), [1, 2]));
  state = finish(fill(state, fullSheets(state, [1, 2])));
  for (const name of ["forge", "guess"]) {
    state = finish(state);
    const last = apply(state, { type: "tick", ms: state.phase.remainingMs + state.phase.graceMs - 1 });
    assertEqual([last.phase.name, last.phase.remainingMs, last.phase.graceMs], [name, 0, 1]);
    assert(seatView(last, MODES, big(last).subjectId).phase.locked);
    await confirmWithdrawal(last, last);
  }
  const reveal = finish(state);
  assertEqual([reveal.phase.name, mine(reveal, subjectOf(reveal)).canWithdraw], ["reveal", false]);
});

test("a spotlight closes immediately when its subject disconnects or leaves, even if they reconnect", () => {
  let state = expire(toSpot(4));
  const subject = subjectOf(state);
  const [a] = others(state);
  const truth = answerOf(subject, 0);
  state = guess(state, a, truth);
  const away = apply(state, { type: "seatStatus", seatId: "s" + subject, connected: false });
  assertEqual([away.phase.name, big(away).closed, big(away).subjectId], ["closed", "away", "s" + subject]);
  assertEqual(away.phase.remainingMs, CLOSED_MS);
  assert(!mine(away, subject).canWithdraw);
  for (const view of [big(away), ...range(4).map((number) => mine(away, number))]) assert(!JSON.stringify(view).includes(truth));
  assertEqual(away.seats.map((seat) => seat.score), [0, 0, 0, 0]);
  const back = apply(away, { type: "seatStatus", seatId: "s" + subject, connected: true });
  assertEqual([back.phase.name, big(back).closed, big(back).truth], ["closed", "away", null]);
  const next = expire(back);
  assertEqual([next.phase.name, big(next).number, next.seats.map((seat) => seat.score)], ["reading", 2, [0, 0, 0, 0]]);
  // The host removes the subject.
  for (const before of [toSpot(4), state]) {
    const id = big(before).subjectId;
    const gone = apply(before, { type: "seatLeft", seatId: id });
    assertEqual([gone.phase.name, big(gone).closed, big(gone).subjectId], ["closed", "left", id]);
    assert(!JSON.stringify(gone.mode.data).includes(WORDS[numberOf(id) - 1]));
    assertEqual(expire(gone).phase.name, "reading");
  }
});

test("an away player is never in the spotlight, and each open book gets the same number of turns", () => {
  let state = toAnswers(4);
  state = fill(state, fullSheets(state, range(4)));
  state = apply(state, { type: "seatStatus", seatId: "s1", connected: false });
  const subjects = [];
  while (state.stage === "playing") {
    assert(subjects.length < 7);
    if (state.phase.name === "reading") subjects.push(big(state).subjectId);
    state = expire(state);
  }
  assertEqual(["s1", "s2", "s3", "s4"].map((id) => subjects.filter((subject) => subject === id).length), [0, 2, 2, 2]);
  assertEqual(state.seats.map((seat) => seat.score), [0, 0, 0, 0]);
});

test("the last guesser disconnecting closes the spotlight without a reveal or another empty turn", () => {
  const reading = toSpot(4, items("forge"));
  const forge = expire(reading);
  const ballot = expire(forge);
  for (let state of [reading, forge, guess(ballot, others(ballot)[0], truthOf(ballot))]) {
    for (const number of others(state)) state = apply(state, { type: "seatStatus", seatId: "s" + number, connected: false });
    assertEqual([state.phase.name, state.phase.remainingMs, big(state).closed, big(state).truth], ["closed", CLOSED_MS, "nobody", null]);
    const end = expire(state);
    assertEqual([end.stage, end.seats.map((seat) => seat.score)], ["final", [0, 0, 0, 0]]);
  }
});

test("a nobody closure between spotlights identifies the upcoming prompt, never the previous one", () => {
  const answers = toAnswers(4);
  const sealed = fill(answers, fullSheets(answers, range(4)));
  const scores = expire(expire(expire(expire(sealed))));
  assertEqual(scores.phase.name, "scores");
  for (const [before, number] of [[sealed, 1], [scores, 2]]) {
    let state = before;
    for (const seatId of ["s2", "s3", "s4"]) state = apply(state, { type: "seatStatus", seatId, connected: false });
    state = expire(state);
    assertEqual([big(state).closed, big(state).subjectId, big(state).number], ["nobody", null, number]);
    for (const type of ["flagItem", "skipQuestion"]) {
      const flags = ofType(reduce(state, { type }, MODES).effects, "flagItem");
      assertEqual(flags.map((flag) => flag.itemId), ["pe-000" + number]);
    }
    assertEqual(expire(state).stage, "final");
  }
});

test("an away player's locked guess still counts when another player remains to guess", () => {
  let state = expire(toSpot(3));
  const subject = subjectOf(state);
  const [a, b] = others(state);
  state = guess(state, a, answerOf(subject, 0));
  state = apply(state, { type: "seatStatus", seatId: "s" + a, connected: false });
  assertEqual(big(state).pending, ["s" + b]);
  state = expire(state);
  assertEqual([state.phase.name, big(state).tally], ["reveal", { right: 1, of: 2 }]);
  assertEqual(big(state).changes, { ["s" + subject]: 750, ["s" + a]: 1500, ["s" + b]: 0 });
});

test("the last playable Open Book spotlight has a full scoreboard when the rest are passes", () => {
  let state = toAnswers(3, items("blend"), [1], "short");
  state = expire(fill(state, { 1: ["Tangerine", "Fireside", null, null] }));
  for (let i = 0; i < 2; i++) {
    state = expire(state);
    state = guess(state, 2, truthOf(state));
    state = send(state, 3, "guess", { id: houseOption(state).id });
    state = expire(expire(state));
    assertEqual([state.phase.name, state.phase.totalMs], ["scores", 4000]);
    state = expire(state);
  }
  assertEqual(state.stage, "final");
});

test("the reply, the guess and the fake of a removed player leave the game", () => {
  let state = toSpot(4);
  const subject = subjectOf(state);
  const [a, b, c] = others(state);
  assert(state.mode.data.spot.choices.some((choice) => choice.text === answerOf(a, 0)));
  state = apply(state, { type: "seatLeft", seatId: "s" + a });
  assertEqual(state.phase.name, "reading");
  assert(!JSON.stringify(state.mode.data).includes(WORDS[a - 1]));
  state = expire(state);
  assertEqual(state.phase.name, "guess");
  const texts = big(state).options.map((option) => option.text);
  assertEqual([texts.length, texts.includes(answerOf(a, 0))], [6, false]);
  assertEqual(texts.filter((text) => DECOYS.includes(text)).length, 3);
  assert(!JSON.stringify(state.mode.data).includes(WORDS[a - 1]));
  state = guess(state, b, answerOf(subject, 0));
  state = send(state, c, "guess", { id: houseOption(state).id });
  state = apply(state, { type: "seatLeft", seatId: "s" + c });
  // This player supplied one of the visible choices. Nobody's vote can be reassigned.
  assertEqual([state.phase.name, big(state).closed, big(state).options, big(state).tally], ["closed", "few", [], null]);
  assert(!JSON.stringify(state.mode.data).includes(WORDS[c - 1]));
  assertEqual(expire(state).seats.map((seat) => seat.score), [0, 0]);

  let forge = expire(toSpot(4, items("forge")));
  const [x, y] = others(forge);
  forge = send(forge, x, "forge", "Moon cheese");
  forge = apply(forge, { type: "seatLeft", seatId: "s" + x });
  forge = expire(send(forge, y, "forge", "Star soup"));
  const fakes = big(forge).options.map((option) => option.text);
  assertEqual([forge.phase.name, fakes.includes("Star soup"), fakes.includes("Moon cheese")], ["guess", true, false]);
  forge = apply(forge, { type: "seatLeft", seatId: "s" + y });
  assertEqual([forge.phase.name, big(forge).closed, big(forge).truth], ["closed", "few", null]);
  assert(!JSON.stringify(forge.mode.data).includes("Star soup"));
});

test("removing a guess-only voter drops their vote without changing the choices", () => {
  let state = expire(toSpot(3, items(), [1]));
  const choices = big(state).options;
  state = guess(state, 2, truthOf(state));
  state = send(state, 3, "guess", { id: houseOption(state).id });
  state = apply(state, { type: "seatLeft", seatId: "s3" });
  assertEqual([state.phase.name, big(state).options, big(state).answered], ["guess", choices, ["s2"]]);
  state = expire(state);
  assertEqual([state.phase.name, big(state).tally], ["reveal", { right: 1, of: 1 }]);
  assertEqual(big(state).changes, { s1: 1500, s2: 1500 });
});

test("a guess-only player never answers and is never the subject, but guesses for points", () => {
  let state = toSpot(4, items(), [1, 2, 3]);
  const subjects = [];
  while (state.stage === "playing") {
    assert(subjects.length < 7);
    if (state.phase.name === "guess") {
      subjects.push(big(state).subjectId);
      assertEqual([mine(state, 4).role, mine(state, 4).canGuess, mine(state, 4).options.length], ["guesser", true, 6]);
      state = guess(state, 4, truthOf(state));
    }
    state = expire(state);
  }
  assertEqual(["s1", "s2", "s3", "s4"].map((id) => subjects.filter((subject) => subject === id).length), [2, 2, 2, 0]);
  assertEqual(state.seats.map((seat) => seat.score), [1000, 1000, 1000, 9000]);
});

test("a skip drops the spotlight without points and records the prompt", () => {
  let state = expire(toSpot(4));
  for (const number of others(state)) state = guess(state, number, truthOf(state));
  const skipped = reduce(state, { type: "skipQuestion" }, MODES);
  assertEqual(ofType(skipped.effects, "flagItem"),
    [{ type: "flagItem", modeId: "open-book", pack: "personal", itemId: "pe-0001", reason: "skip" }]);
  assertEqual([skipped.state.phase.name, big(skipped.state).number], ["reading", 2]);
  assertEqual(skipped.state.seats.map((seat) => seat.score), [0, 0, 0, 0]);
  state = expire(state);
  const late = reduce(state, { type: "skipQuestion" }, MODES).state;
  assertEqual([state.phase.name, late.phase.name, late.seats.map((seat) => seat.score)], ["reveal", "reading", [0, 0, 0, 0]]);
  // In the phase "scores" the players have their points. A skip then only ends the phase.
  state = expire(state);
  const done = reduce(state, { type: "skipQuestion" }, MODES);
  assertEqual(ofType(done.effects, "flagItem"), []);
  assertEqual([done.state.phase.name, done.state.seats.map((seat) => seat.score)], ["reading", [1500, 1500, 1500, 1500]]);
});

test("skipping the questionnaire uses locked replies only and never flags a prompt", () => {
  let step = reduce(start(4), { type: "skipQuestion" }, MODES);
  assertEqual([step.state.phase.name, ofType(step.effects, "flagItem")], ["consent", []]);
  step = reduce(send(step.state, 1, "consent", true), { type: "skipQuestion" }, MODES);
  assertEqual([step.state.phase.name, ofType(step.effects, "flagItem")], ["answers", []]);
  const draft = send(step.state, 1, "draft", { index: 0, text: "Apple north" });
  const skipped = reduce(draft, { type: "skipQuestion" }, MODES);
  assertEqual([skipped.state.phase.name, big(skipped.state).closed, ofType(skipped.effects, "flagItem")], ["closed", "empty", []]);
  assert(!JSON.stringify(skipped.state.mode.data).includes("Apple north"));
  step = reduce(send(draft, 1, "submit", null), { type: "skipQuestion" }, MODES);
  assertEqual([step.state.phase.name, big(step.state).subjectId, ofType(step.effects, "flagItem")], ["reading", "s1", []]);
});

test("a pause holds the game, and a phone that connects again gets its own state", () => {
  let state = toAnswers(4);
  state = send(state, 1, "draft", { index: 0, text: "Apple north" });
  const sheet = mine(state, 1);
  let paused = apply(state, { type: "pause" });
  assert(send(paused, 1, "draft", { index: 0, text: "Changed" }) === paused);
  assert(apply(paused, { type: "tick", ms: 5000 }) === paused);
  paused = apply(paused, { type: "seatStatus", seatId: "s1", connected: false });
  paused = apply(paused, { type: "seatStatus", seatId: "s1", connected: true });
  const resumed = apply(paused, { type: "resume" });
  assertEqual([resumed.paused, resumed.phase.remainingMs], [false, state.phase.remainingMs]);
  assertEqual(mine(resumed, 1), sheet);
  assert(!JSON.stringify(mine(resumed, 2)).includes("Apple north"));

  state = expire(toSpot(4));
  const [a] = others(state);
  state = send(state, a, "hold", { id: houseOption(state).id });
  const ballot = mine(state, a);
  state = apply(state, { type: "seatStatus", seatId: "s" + a, connected: false });
  assert(!mine(state, a).canGuess);
  state = apply(state, { type: "seatStatus", seatId: "s" + a, connected: true });
  assertEqual(mine(state, a), ballot);
});

test("each phase has one sound cue and the mode has no voice lines", () => {
  let state = start(4, items("forge"));
  const seen = [];
  const next = () => {
    const result = reduce(deepFreeze(state), { type: "tick", ms: state.phase.remainingMs }, MODES);
    state = result.state;
    seen.push(state.phase.name + ":" + ofType(result.effects, "sfx").map((effect) => effect.name).join("+"));
    assertEqual([ofType(result.effects, "say"), state.phase.say, state.phase.awaitsNarration], [[], null, false]);
  };
  next();
  state = consentAll(state, range(4));
  next();
  state = fill(state, fullSheets(state, range(4)));
  for (let count = 0; count < 5; count++) next();
  assertEqual(seen, ["consent:go", "answers:go", "reading:land", "forge:go", "guess:go", "reveal:reveal", "scores:scores"]);
});

test("the last mode of a show scales the points of Open Book", () => {
  let state = apply(lobby(4), {
    type: "startShow", modes: ["ob-filler", "open-book"], length: "short", lastIsFull: false,
    items: { "ob-filler": [], "open-book": items() },
  });
  assertEqual(state.stage, "between");
  state = apply(state, { type: "nextMode" });
  assertEqual([state.mode.id, state.mode.weight, state.mode.items.length], ["open-book", 1.5, 4]);
  state = expire(consentAll(expire(state), range(4)));
  state = expire(expire(fill(state, fullSheets(state, range(4)))));
  assertEqual(state.phase.name, "guess");
  for (const number of others(state)) state = guess(state, number, truthOf(state));
  state = expire(state);
  assertEqual(Object.values(big(state).changes), [2250, 2250, 2250, 2250]);
  assertEqual(mine(state, 1).change, 2250);
  state = expire(state);
  assertEqual(state.seats.map((seat) => seat.score), [2250, 2250, 2250, 2250]);
});

test("a perfect table gets 9,000 points each in a full show", () => {
  for (const count of [3, 6, 10]) {
    let state = toSpot(count);
    let spotlights = 0;
    while (state.stage === "playing") {
      assert(spotlights < 7);
      if (state.phase.name === "guess") {
        spotlights += 1;
        for (const number of others(state)) state = guess(state, number, truthOf(state));
      }
      state = expire(state);
    }
    assertEqual(spotlights, 6);
    assertEqual(state.seats.map((seat) => seat.score), range(count).map(() => 9000));
  }
});

test("a table that guesses at random stays far below a perfect table", ({ note }) => {
  let total = 0;
  let seats = 0;
  for (const seed of [1, 2, 3, 4, 5]) {
    const source = randomSource(seed * 7919);
    let state = toSpot(6, items(), null, "full", seed);
    while (state.stage === "playing") {
      if (state.phase.name === "guess") {
        for (const number of others(state)) {
          const options = mine(state, number).options;
          state = send(state, number, "guess", { id: options[randomInt(options.length, source.random)].id });
        }
      }
      state = expire(state);
    }
    total += state.seats.reduce((sum, seat) => sum + seat.score, 0);
    seats += state.seats.length;
  }
  const mean = total / seats;
  note("The mean score of a random table is " + Math.round(mean) + " points.");
  assert(mean > 0 && mean < 4500);
});

test("a game of ten walks all phases, and each phone view stays small", () => {
  const long = (text) => (text + " " + "z".repeat(40)).slice(0, 40);
  let state = start(10, items("forge"));
  const phases = [];
  let steps = 0;
  let largest = 0;
  while (state.stage === "playing") {
    assert(++steps < 60);
    const name = state.phase.name;
    if (!phases.includes(name)) phases.push(name);
    if (name === "consent") state = consentAll(state, range(10));
    if (name === "answers") {
      state = fill(state, Object.fromEntries(range(10).map((number) => [number, range(6).map((place) => long(answerOf(number, place - 1)))])));
    }
    if (name === "forge") {
      for (const number of others(state)) state = send(state, number, "forge", long("Fake " + WORDS[number - 1]));
    }
    if (name === "guess") {
      assertEqual(big(state).options.length, MAX_CHOICES);
      for (const number of others(state)) state = send(state, number, "guess", { id: mine(state, number).options[0].id });
    }
    for (const seat of state.seats) largest = Math.max(largest, JSON.stringify(seatView(state, MODES, seat.id)).length);
    state = expire(state);
  }
  assertEqual(phases, ["intro", "consent", "answers", "reading", "forge", "guess", "reveal", "scores"]);
  assertEqual(state.stage, "final");
  // A message of the host has 16,000 bytes at most. Long seat ids and names need the rest.
  assert(largest < 8000, "The largest view has " + largest + " characters.");
});

test("the pack has 40 or more family prompts with six clean, different example answers", async () => {
  const pack = await (await fetch("/site/content/packs/personal.json")).json();
  assert(pack.length >= 40);
  const ids = new Set();
  const prompts = new Set();
  for (const item of pack) {
    assertEqual(Object.keys(item).sort(), ["decoys", "id", "prompt", "tone"], item.id);
    assert(/^pe-\d{4}$/.test(item.id) && !ids.has(item.id), item.id);
    ids.add(item.id);
    assertEqual(item.tone, "family", item.id);
    assert(typeof item.prompt === "string" && item.prompt.length >= 10 && item.prompt.length <= 90, item.id);
    assert(/^[\x20-\x7e]+$/.test(item.prompt) && !/[<>]/.test(item.prompt) && !prompts.has(item.prompt), item.id);
    prompts.add(item.prompt);
    assertEqual(item.decoys.length, 6, item.id);
    for (const text of item.decoys) {
      assert(typeof text === "string" && text !== "" && cleanAnswer(text) === text, item.id + ": " + text);
      assert(/^[\x20-\x7e]+$/.test(text) && !/[<>]/.test(text), item.id + ": " + text);
      assertEqual(item.decoys.filter((other) => answersMatch(text, other)).length, 1, item.id + ": " + text);
    }
  }
});

test("each pack prompt gives a full ballot with house fakes only", async () => {
  const pack = await (await fetch("/site/content/packs/personal.json")).json();
  for (const item of pack) {
    let state = toAnswers(3, [{ ...item, decoyMode: "blend" }]);
    assertEqual(big(state).count, 1, item.id);
    state = expire(expire(fill(state, { 1: ["Zzyzx Quux"] })));
    assertEqual([state.phase.name, big(state).prompt], ["guess", item.prompt], item.id);
    const options = big(state).options;
    assertEqual(options.length, 6, item.id);
    for (const option of options) {
      assertEqual(options.filter((other) => answersMatch(option.text, other.text)).length, 1, item.id + ": " + option.text);
    }
  }
});

test("the board marks who is ready, and the head counts the spotlights", async () => {
  const { openBookMarks, openBookProgress } = await import("../../site/js/host/open-book-view.js");
  let state = start(4);
  assertEqual(openBookProgress(hostView(state, MODES)), "6 prompts");
  assertEqual(openBookMarks(hostView(state, MODES)), {});
  state = send(expire(state), 1, "consent", true);
  let marks = openBookMarks(hostView(state, MODES));
  assertEqual([marks.s1.kind, marks.s2.kind], ["done", "wait"]);
  state = expire(toSpot(4));
  assertEqual(openBookProgress(hostView(state, MODES)), "Spotlight 1 of 6");
  const subject = subjectOf(state);
  const [a, b] = others(state);
  state = guess(state, a, answerOf(subject, 0));
  marks = openBookMarks(hostView(state, MODES));
  assertEqual([marks["s" + a].kind, marks["s" + b].kind, marks["s" + subject]], ["done", "wait", undefined]);
  state = expire(state);
  marks = openBookMarks(hostView(state, MODES));
  assertEqual([marks["s" + a].kind, marks["s" + a].text, marks["s" + subject].text, marks["s" + b]], ["up", "+1,500", "+500", undefined]);
  const shut = send(toSpot(4), subjectOf(toSpot(4)), "withdraw");
  assertEqual([shut.phase.name, openBookProgress(hostView(shut, MODES))], ["closed", "Spotlight 1 of 6"]);
});

test("the big screen and the phone draw each phase and show the text of a player as plain text", async () => {
  const { html, render } = await import("../../site/js/ui/lib.js");
  const { OpenBookBody } = await import("../../site/js/host/open-book-view.js");
  const { OpenBook } = await import("../../site/js/player/open-book.js");
  const { PrivatePlay } = await import("../../site/js/player/private-play.js");
  const box = document.createElement("div");
  const answer = (number, place) => "<i>" + WORDS[number - 1] + "</i> " + TAGS[place];

  /** Draws the big screen and each phone. Gives the text that each page shows. */
  function draw(state, label) {
    render(html`<${OpenBookBody} game=${hostView(state, MODES)} />`, box);
    const screen = box.textContent;
    assert(screen.length > 0 && !box.querySelector("i, b, img, script"), label + ": the big screen");
    render(null, box);
    const phones = state.seats.map((seat) => {
      const game = seatView(state, MODES, seat.id);
      render(html`<${PrivatePlay} screen=${OpenBook} game=${game} send=${() => true} away=${false} />`, box);
      const text = box.textContent;
      assert(text.length > 0 && !box.querySelector("i, b, img, script"), label + ": the phone of " + seat.id);
      if (game.mode.view.canWithdraw) {
        assert(box.querySelector("#ob-withdraw:not(:disabled)"), label + ": keep withdrawal available");
        assert(!("mine" in game.mode.view) && !JSON.stringify(game).includes(state.mode.data.spot.truth));
        assert(text.includes("Answer saved") && !text.includes(state.mode.data.spot.truth), label + ": private spotlight");
      }
      render(null, box);
      return text;
    });
    return { screen, phones };
  }

  let state = start(4, items("forge"), "short");
  const phases = [];
  let steps = 0;
  while (state.stage === "playing") {
    assert(++steps < 40);
    const name = state.phase.name;
    if (!phases.includes(name)) phases.push(name);
    const shown = draw(state, name);
    // The big screen shows the text of a player only on the ballot and after the reveal.
    if (!["guess", "reveal", "scores"].includes(name)) assert(!shown.screen.includes("<i>") && !shown.screen.includes("<b>"), name);
    const spot = state.mode.data.spot;
    if (spot && (name === "reading" || name === "forge")) {
      // A submitted personal answer stays off every phone until the anonymous ballot.
      assert(shown.phones.every(text => !text.includes(spot.truth)), name);
    }
    if (name === "consent") state = consentAll(state, [1, 2, 3]);
    if (name === "answers") {
      state = fill(state, Object.fromEntries([1, 2, 3].map((number) => [number, range(4).map((place) => answer(number, place - 1))])));
    }
    if (name === "forge") {
      for (const number of others(state)) state = send(state, number, "forge", "<b>Fake</b> " + WORDS[number - 1]);
    }
    if (name === "guess") {
      assert(shown.screen.includes("<i>") && shown.screen.includes("<b>"));
      for (const number of others(state)) state = send(state, number, "guess", { id: mine(state, number).options[0].id });
    }
    // A reconnect has no local preview. Even the submitting phone hides the saved text.
    const after = draw(state, name + " after the input");
    if (["answers", "forge", "guess"].includes(name)) {
      assert(after.phones.every(text => !text.includes("<i>") && !text.includes("<b>")), name);
    }
    state = expire(state);
  }
  assertEqual(phases, ["intro", "consent", "answers", "reading", "forge", "guess", "reveal", "scores"]);

  let shut = expire(toSpot(4));
  const truth = truthOf(shut);
  shut = send(shut, subjectOf(shut), "withdraw");
  const closed = draw(shut, "closed");
  assert(closed.screen.includes("withdrew this answer") && !closed.screen.includes(truth));
  assert(closed.phones.every((text) => !text.includes(truth)));
  const empty = draw(expire(expire(start(3))), "empty");
  assert(empty.screen.includes("No spotlight this time"));
});

test("writing time tapers as the private sheet grows", () => {
  const times = [1, 2, 3, 4, 5, 6].map(writingMs);
  assertEqual(times, [50000, 58000, 65000, 70000, 75000, 79000]);
});
