// Tests of the game engine. They use a small mode, so they do not need the rules of a real mode.
import { assert, assertEqual, assertThrows, test } from "../harness.js";
import { deepFreeze, join, ofType, run, scores } from "../helpers.js";
import {
  LEAD,
  MAX_NAME_LENGTH,
  NARRATION_CAP_MS,
  SCHEMA,
  canJoin,
  cleanName,
  createGame,
  currentPhaseId,
  hostView,
  loadState,
  modeTitle,
  playableModes,
  reduce,
  saveState,
  seatView,
} from "../../site/js/game/engine.js";
import { allAnswered } from "../../site/js/game/phases.js";

/**
 * Starts the question at this position, or ends the mode after the last question.
 */
function ask(data, index, ctx) {
  if (index >= ctx.items.length) return { data, done: true };
  return { data: { ...data, index, answers: {} }, phase: { name: "input", timerMs: 10000 } };
}

/**
 * A small mode. Its phases are: "intro" (waits for a clip, 4 seconds without a clip), and for each
 * item "input" (10 seconds), "reveal" (waits for a clip, at least 3 seconds, 5 seconds without a
 * clip) and "scores" (4 seconds). A correct answer gets the points of the item, and a wrong answer
 * gets the value "wrong" of the item. The mode gives the points when "scores" starts.
 */
const quiz = {
  id: "quiz",
  title: "Quiz",
  version: 3,
  minPlayers: 2,
  pack: "quiz-pack",
  itemCount: (length) => (length === "short" ? 2 : 3),
  start(ctx) {
    const data = { index: -1, answers: {}, log: [], first: ctx.random() };
    if (ctx.items.length === 0) return { data, done: true };
    return { data, phase: { name: "intro", say: { role: "announcer", lines: ["quiz/intro"] }, silentMs: 4000 } };
  },
  step(data, event, ctx) {
    const name = ctx.phase.name;
    if (event.type === "intent") {
      if (name !== "input" || event.kind !== "answer") return { data };
      const answers = { ...data.answers, [event.seatId]: event.value };
      const next = { ...data, answers };
      return allAnswered(ctx.seats, answers) ? { data: next, endPhaseInMs: 1000 } : { data: next };
    }
    if (event.type === "seatsChanged") {
      const next = { ...data, log: [...data.log, "seats"] };
      return name === "input" && allAnswered(ctx.seats, data.answers) ? { data: next, endPhaseInMs: 1000 } : { data: next };
    }

    const next = { ...data, log: [...data.log, name + ":" + event.reason] };
    if (name === "intro") return ask(next, 0, ctx);
    if (event.reason === "skip" && name !== "scores") return ask(next, data.index + 1, ctx);
    if (name === "input") {
      return { data: next, phase: { name: "reveal", say: { role: "narrator", lines: ["quiz/answer"] }, minMs: 3000, silentMs: 5000 } };
    }
    if (name === "reveal") {
      const item = ctx.items[data.index];
      const points = {};
      for (const seat of ctx.seats) {
        if (!(seat.id in data.answers)) continue;
        points[seat.id] = data.answers[seat.id] === item.a ? item.points : item.wrong || 0;
      }
      return { data: next, points, phase: { name: "scores", timerMs: 4000 }, effects: [{ type: "sfx", name: "scores" }] };
    }
    return ask(next, data.index + 1, ctx);
  },
  currentItem(data, ctx) {
    return data.index >= 0 ? ctx.items[data.index] || null : null;
  },
  hostView(data) {
    return { index: data.index, answered: Object.keys(data.answers) };
  },
  seatView(data, ctx, seat) {
    return { index: data.index, answer: seat.id in data.answers ? data.answers[seat.id] : null };
  },
};

/** The same mode with a different id. It needs 3 players. */
const trio = { ...quiz, id: "trio", title: "Trio", minPlayers: 3, pack: "trio-pack" };

/** A mode that starts no new phase when its first phase ends. */
const stuck = {
  ...quiz,
  id: "stuck",
  start: () => ({ data: {}, phase: { name: "wait", timerMs: 1000 } }),
  step: (data) => ({ data }),
  currentItem: () => null,
};

const MODES = [quiz, trio, stuck];

const ITEMS = [
  { id: "q1", tone: "family", a: 1, points: 100 },
  { id: "q2", tone: "family", a: 2, points: 200 },
  { id: "q3", tone: "family", a: 3, points: 300 },
];

// In these items, a wrong answer for the third item gets -1000.
const HARSH = [ITEMS[0], ITEMS[1], { id: "q3", tone: "family", a: 3, points: 300, wrong: -1000 }];

/** Makes a lobby with this many seats. */
function lobby(count = 3) {
  const joins = Array.from({ length: count }, (unused, index) => join(index + 1));
  return run(createGame("ABCD", 1), MODES, ...joins).state;
}

/** Makes the event that starts a show. */
function show(modes = ["quiz"], more = {}) {
  const items = Object.fromEntries(modes.map((id) => [id, ITEMS]));
  return { type: "startShow", modes, length: "full", lastIsFull: false, items, ...more };
}

/** Makes the event of an answer in the current phase. */
function answer(state, seatId, value) {
  return { type: "intent", seatId, phaseId: currentPhaseId(state), kind: "answer", value };
}

/** Starts a show with the mode "quiz" and gives the state in the "intro" phase. */
function inIntro(count = 3, modes = ["quiz"], more = {}) {
  return run(lobby(count), MODES, show(modes, more)).state;
}

/** Gives the state in the first "input" phase. */
function inInput(count = 3, modes = ["quiz"], more = {}) {
  const state = inIntro(count, modes, more);
  return run(state, MODES, { type: "narrationDone", phaseId: state.phase.id }).state;
}

/** Plays one question from the "input" phase to the next "input" phase, or to the end of the mode. */
function playQuestion(state, answers) {
  let current = state;
  for (const [seatId, value] of Object.entries(answers)) {
    current = run(current, MODES, answer(current, seatId, value)).state;
  }
  current = run(current, MODES, { type: "tick", ms: 10000 }).state;
  assertEqual(current.phase.name, "reveal");
  current = run(current, MODES, { type: "tick", ms: 3000 }, { type: "narrationDone", phaseId: current.phase.id }).state;
  assertEqual(current.phase.name, "scores");
  return run(current, MODES, { type: "tick", ms: 4000 }).state;
}

/** Plays all questions of the current mode with these answers for each question. */
function playMode(state, answers) {
  let current = state;
  if (current.phase.name === "intro") {
    current = run(current, MODES, { type: "narrationDone", phaseId: current.phase.id }).state;
  }
  while (current.stage === "playing") current = playQuestion(current, answers);
  return current;
}

// ---------------------------------------------------------------------------------------------

test("createGame gives a lobby with the tone for all ages", () => {
  const state = createGame("ABCD", 77);
  assertEqual(state, {
    schema: SCHEMA,
    room: "ABCD",
    tone: "family",
    stage: "lobby",
    seats: [],
    leadId: null,
    paused: false,
    held: false,
    seed: 77,
    show: null,
    mode: null,
    phase: null,
    phaseCount: 0,
    queue: {},
  });
});

test("reduce does not change its input", () => {
  // run() freezes each state and each event. A change of the input throws an error.
  const state = deepFreeze(inInput());
  const before = saveState(state);
  reduce(state, answer(state, "s1", 1), MODES);
  reduce(state, { type: "tick", ms: 10000 }, MODES);
  reduce(state, { type: "skipQuestion" }, MODES);
  reduce(state, { type: "seatLeft", seatId: "s1" }, MODES);
  assertEqual(saveState(state), before);
  assertThrows(() => {
    state.seats.push({});
  });
});

test("an event that is not possible gives the same state and no effects", () => {
  const state = inInput();
  const events = [
    { type: "unknown" },
    { type: "nextMode" },
    { type: "resume" },
    { type: "setTone", tone: "rated" },
    { type: "seatStatus", seatId: "nobody", connected: false },
    { type: "seatStatus", seatId: "s1", connected: true },
    { type: "seatLeft", seatId: "nobody" },
    { type: "setLead", seatId: "nobody" },
    { type: "tick", ms: -5 },
    { type: "tick", ms: NaN },
    { type: "narrationDone", phaseId: state.phase.id },
    show(),
    null,
  ];
  for (const event of events) {
    const result = reduce(state, event, MODES);
    assert(result.state === state, "the state changed after " + JSON.stringify(event));
    assertEqual(result.effects, []);
  }
});

// Seats ---------------------------------------------------------------------------------------

test("a seat joins in the lobby with 0 points", () => {
  const state = lobby(2);
  assertEqual(state.seats, [
    { id: "s1", name: "P1", avatar: "av1", score: 0, connected: true },
    { id: "s2", name: "P2", avatar: "av2", score: 0, connected: true },
  ]);
});

test("a game has 10 seats at most", () => {
  const state = lobby(10);
  assertEqual(state.seats.length, 10);
  assert(!canJoin(state));
  assert(run(state, MODES, join(11)).state === state);
});

test("no two seats have the same avatar", () => {
  const state = lobby(1);
  const same = { type: "seatJoined", seat: { id: "s2", name: "P2", avatar: "av1" } };
  assert(run(state, MODES, same).state === state);
});

test("a seat needs an id, a name and an avatar", () => {
  const state = lobby(1);
  const seats = [
    { id: "", name: "A", avatar: "x" },
    { id: "__proto__", name: "A", avatar: "x" },
    { id: "constructor", name: "A", avatar: "x" },
    { id: "toString", name: "A", avatar: "x" },
    { id: "a".repeat(65), name: "A", avatar: "x" },
    { id: 5, name: "A", avatar: "x" },
    { id: "ok", name: "   ", avatar: "x" },
    { id: "ok", name: "A", avatar: "" },
    { id: "ok", name: "A" },
    null,
  ];
  for (const seat of seats) {
    assert(run(state, MODES, { type: "seatJoined", seat }).state === state, JSON.stringify(seat));
  }
});

test("the engine cleans the name of a seat and cuts it to 16 characters", () => {
  assertEqual(MAX_NAME_LENGTH, 16);
  const cases = [
    ["Anna", "Anna"],
    ["  Bob\n\u0007  " + "x".repeat(200000), "Bob xxxxxxxxxxxx"],
    ["a\tb\r\nc   d\u00a0e", "a b c d e"],
    ["12345678901234567890", "1234567890123456"],
    ["123456789012345 7890", "123456789012345"],
    // A character that changes the direction of text, and a zero width space.
    ["\u202eevil\u202c \u200bname\ufeff", "evil name"],
    // An emoji is one character.
    ["\ud83d\ude00".repeat(20), "\ud83d\ude00".repeat(16)],
    ["Zo\u00eb", "Zo\u00eb"],
    ["Zoe\u0308", "Zo\u00eb"],
    ["Sam \u{1f469}\u200d\u{1f4bb}", "Sam \u{1f469}\u200d\u{1f4bb}"],
    ["Ada\u2060Lee", "Ada Lee"],
  ];
  for (const [given, name] of cases) {
    assertEqual(cleanName(given), name);
    const state = run(createGame("ABCD", 1), MODES, { type: "seatJoined", seat: { id: "s1", name: given, avatar: "av1" } }).state;
    assertEqual(state.seats[0].name, name);
    assertEqual(hostView(state, MODES).seats[0].name, name);
  }
  for (const given of ["", "   ", "\n\t", "\u0000\u0007", "\u200b\u202e", " ".repeat(300) + "late", null, undefined, 5, ["A"], { name: "A" }]) {
    assertEqual(cleanName(given), "");
    const state = createGame("ABCD", 1);
    assert(run(state, MODES, { type: "seatJoined", seat: { id: "s1", name: given, avatar: "av1" } }).state === state, JSON.stringify(given));
  }
});

test("the engine accepts only an avatar id with lower case letters, digits and hyphens", () => {
  const state = lobby(1);
  for (const avatar of ["a", "7", "av-12", "fox", "a".repeat(32)]) {
    const joined = run(state, MODES, { type: "seatJoined", seat: { id: "s2", name: "B", avatar } }).state;
    assertEqual(joined.seats[1].avatar, avatar);
  }
  const bad = ["", "Av1", "a b", "a_b", "a.b", "../show/final", "../../other/clip", "nick/av1", "av1\n", "\u00e9", "a".repeat(33), "x".repeat(200000), null, undefined, 5, ["av2"], { id: "av2" }];
  for (const avatar of bad) {
    assert(run(state, MODES, { type: "seatJoined", seat: { id: "s2", name: "B", avatar } }).state === state, JSON.stringify(String(avatar).slice(0, 40)));
  }
});

test("a seat that comes back with a bad name or a bad avatar keeps its name and its avatar", () => {
  const state = lobby(2);
  const back = run(state, MODES, { type: "seatJoined", seat: { id: "s2", name: "\u0007", avatar: "../x" } });
  assert(back.state === state);
  const renamed = run(state, MODES, { type: "seatJoined", seat: { id: "s2", name: "  New   name  ", avatar: "BAD" } }).state;
  assertEqual(renamed.seats[1], { id: "s2", name: "New name", avatar: "av2", score: 0, connected: true });
});

test("a clip id for the nickname of a player has only the avatar id of a seat", () => {
  let state = run(createGame("ABCD", 1), MODES, join(1), join(2), { type: "seatJoined", seat: { id: "s3", name: "C", avatar: "../show/final" } }).state;
  assertEqual(state.seats.length, 2);
  state = run(state, MODES, show(["quiz"]), { type: "narrationDone", phaseId: 1 }).state;
  const result = run(playQuestion(playQuestion(state, { s2: 1 }), {}), MODES, { type: "skipMode" });
  assertEqual(ofType(result.effects, "say")[0].lines, ["show/final", "show/winner", "nick/av2"]);
});

test("a new seat cannot join during a mode", () => {
  const state = inInput(3);
  assert(!canJoin(state));
  assert(run(state, MODES, join(4)).state === state);
});

test("a seat that the game has can change its name and avatar in the lobby", () => {
  const state = lobby(2);
  const changed = run(state, MODES, { type: "seatJoined", seat: { id: "s2", name: "New", avatar: "av9" } }).state;
  assertEqual(changed.seats[1], { id: "s2", name: "New", avatar: "av9", score: 0, connected: true });
  const taken = run(state, MODES, { type: "seatJoined", seat: { id: "s2", name: "P2", avatar: "av1" } }).state;
  assert(taken === state, "the avatar of a different seat must stay");
});

test("a seat goes away and comes back with its score", () => {
  let state = playQuestion(inInput(), { s1: 1, s2: 1, s3: 1 });
  assertEqual(scores(state), { s1: 100, s2: 100, s3: 100 });
  state = run(state, MODES, { type: "seatStatus", seatId: "s3", connected: false }).state;
  assertEqual(state.seats[2].connected, false);
  assertEqual(state.seats[2].score, 100);
  // During a mode, a seat that joins again keeps its name and its avatar.
  state = run(state, MODES, { type: "seatJoined", seat: { id: "s3", name: "Other", avatar: "av9" } }).state;
  assertEqual(state.seats[2], { id: "s3", name: "P3", avatar: "av3", score: 100, connected: true });
});

test("the engine ignores an intent from an away seat and from an unknown seat", () => {
  let state = inInput();
  state = run(state, MODES, { type: "seatStatus", seatId: "s3", connected: false }).state;
  assert(run(state, MODES, answer(state, "s3", 1)).state === state);
  assert(run(state, MODES, answer(state, "nobody", 1)).state === state);
  assert(run(state, MODES, answer(state, "s1", 1)).state !== state);
});

test("the game does not wait for an away seat", () => {
  let state = inInput();
  state = run(state, MODES, { type: "seatStatus", seatId: "s3", connected: false }).state;
  state = run(state, MODES, answer(state, "s1", 1), answer(state, "s2", 1)).state;
  assertEqual(state.phase.remainingMs, 1000);
});

test("the mode hears about a seat that goes away", () => {
  let state = inInput();
  state = run(state, MODES, answer(state, "s1", 1), answer(state, "s2", 1)).state;
  assertEqual(state.phase.remainingMs, 10000);
  state = run(state, MODES, { type: "seatStatus", seatId: "s3", connected: false }).state;
  assertEqual(state.mode.data.log, ["intro:narration", "seats"]);
  assertEqual(state.phase.remainingMs, 1000);
});

test("a seat that leaves is removed", () => {
  let state = inInput();
  state = run(state, MODES, answer(state, "s1", 1), answer(state, "s2", 1)).state;
  state = run(state, MODES, { type: "seatLeft", seatId: "s3" }).state;
  assertEqual(state.seats.map((seat) => seat.id), ["s1", "s2"]);
  assertEqual(state.phase.remainingMs, 1000);
});

// The lead and the tone -----------------------------------------------------------------------

test("the first seat is the lead until the host assigns a different seat", () => {
  let state = lobby(3);
  assertEqual(state.leadId, "s1");
  state = run(state, MODES, { type: "setLead", seatId: "s3" }).state;
  assertEqual(state.leadId, "s3");
  assert(run(state, MODES, { type: "setLead", seatId: "nobody" }).state === state);
});

test("when the lead leaves, a connected seat becomes the lead", () => {
  let state = lobby(3);
  state = run(state, MODES, { type: "seatStatus", seatId: "s2", connected: false }).state;
  state = run(state, MODES, { type: "seatLeft", seatId: "s1" }).state;
  assertEqual(state.leadId, "s3");
  state = run(state, MODES, { type: "seatLeft", seatId: "s3" }, { type: "seatLeft", seatId: "s2" }).state;
  assertEqual(state.leadId, null);
});

test("an away lead stays the lead", () => {
  const state = run(lobby(3), MODES, { type: "seatStatus", seatId: "s1", connected: false }).state;
  assertEqual(state.leadId, "s1");
});

test("the host selects one of three tones before the game", () => {
  let state = lobby(2);
  assertEqual(state.tone, "family");
  for (const tone of ["cheeky", "rated", "family"]) {
    state = run(state, MODES, { type: "setTone", tone }).state;
    assertEqual(state.tone, tone);
    assert(run(state, MODES, { type: "setTone", tone }).state === state, "the same tone changes nothing");
  }
  for (const tone of ["loud", "mild", "", null, undefined, 18]) {
    assert(run(state, MODES, { type: "setTone", tone }).state === state, String(tone));
  }
});

test("the tone cannot change during a show", () => {
  const playing = run(lobby(2), MODES, show()).state;
  assert(run(playing, MODES, { type: "setTone", tone: "cheeky" }).state === playing);
  const between = playMode(inIntro(3, ["quiz", "trio"]), {});
  assertEqual(between.stage, "between");
  assert(run(between, MODES, { type: "setTone", tone: "rated" }).state === between);
  const final = playMode(inIntro(3, ["quiz"]), {});
  assertEqual(run(final, MODES, { type: "setTone", tone: "rated" }).state.tone, "rated");
});

/** Starts a show in a game of this tone and gives the ids of the items that the mode got. */
function itemsFor(tone, list) {
  const state = run(lobby(2), MODES, { type: "setTone", tone }, show(["quiz"], { items: { quiz: list }, length: "full" })).state;
  return state.stage === "playing" ? state.mode.items.map((item) => item.id) : [];
}

test("the tone tag of an item is the lowest rating that can show the item", () => {
  const list = [
    { id: "s1", tone: "spicy" },
    { id: "f1", tone: "family" },
    { id: "m1", tone: "mild" },
    { id: "none" },
    { id: "other", tone: "FAMILY" },
    null,
    "text",
    { id: "f2", tone: "family" },
    { id: "m2", tone: "mild" },
    { id: "f3", tone: "family" },
  ];
  // The mode takes 3 items at most, in the order of the list.
  assertEqual(itemsFor("family", list), ["f1", "f2", "f3"]);
  assertEqual(itemsFor("cheeky", list), ["f1", "m1", "f2"]);
  assertEqual(itemsFor("rated", list), ["s1", "f1", "m1"]);
});

test("a game for all ages uses only the items with the tag family", () => {
  assertEqual(itemsFor("family", [{ id: "a", tone: "mild" }, { id: "b", tone: "spicy" }, { id: "c" }]), []);
  assertEqual(itemsFor("family", [{ id: "a", tone: "mild" }, { id: "b", tone: "family" }]), ["b"]);
  // The game of a new room is a game for all ages.
  const state = run(lobby(2), MODES, show(["quiz"], { items: { quiz: [{ id: "a", tone: "mild" }, { id: "b", tone: "family" }] } })).state;
  assertEqual(state.mode.items.map((item) => item.id), ["b"]);
});

test("a cheeky game uses the items with the tags family and mild", () => {
  assertEqual(itemsFor("cheeky", [{ id: "a", tone: "spicy" }, { id: "b", tone: "mild" }, { id: "c" }, { id: "d", tone: "family" }]), ["b", "d"]);
});

test("a rated game uses all items, also an item without a tag", () => {
  assertEqual(itemsFor("rated", [{ id: "a", tone: "spicy" }, { id: "b" }, { id: "c", tone: "mild" }]), ["a", "b", "c"]);
});

/** A mode with a second title for a game for all ages. */
const crude = { ...quiz, id: "crude", title: "Crude Name", familyTitle: "Polite Name" };

test("the views show the second title of a mode in a game for all ages", () => {
  const all = [quiz, crude];
  const start = { ...show(["quiz", "crude"]), items: { quiz: ITEMS, crude: ITEMS } };
  for (const [tone, title] of [["family", "Polite Name"], ["cheeky", "Crude Name"], ["rated", "Crude Name"]]) {
    let state = run(lobby(2), all, { type: "setTone", tone }, start).state;
    assertEqual(hostView(state, all).show.modes, [{ id: "quiz", title: "Quiz" }, { id: "crude", title }]);
    assertEqual(seatView(state, all, "s1").show.modes[1].title, title);
    state = run(state, all, { type: "skipMode" }).state;
    assertEqual(hostView(state, all).next.title, title);
    assertEqual(seatView(state, all, "s2").next.title, title);
    state = run(state, all, { type: "nextMode" }).state;
    assertEqual(hostView(state, all).mode.title, title);
    assertEqual(seatView(state, all, "s1").mode.title, title);
    assertEqual(hostView(state, all).mode.id, "crude");
  }
});

test("a mode without a second title has the same title in all games", () => {
  assertEqual(modeTitle(quiz, "family"), "Quiz");
  assertEqual(modeTitle(quiz, "rated"), "Quiz");
  assertEqual(modeTitle({ ...quiz, familyTitle: "" }, "family"), "Quiz");
  assertEqual(modeTitle(crude, "family"), "Polite Name");
  assertEqual(modeTitle(crude, "cheeky"), "Crude Name");
});

// The start of a show -------------------------------------------------------------------------

test("startShow starts the first mode and its first phase", () => {
  const result = run(lobby(3), MODES, show());
  const state = result.state;
  assertEqual(state.stage, "playing");
  assertEqual(state.show, { modes: ["quiz"], index: 0, length: "full", lastIsFull: false });
  assertEqual(state.mode.id, "quiz");
  assertEqual(state.mode.version, 3, "the state keeps the data version of the mode");
  assertEqual(state.mode.length, "full");
  assertEqual(state.mode.weight, 1);
  assertEqual(state.mode.items, ITEMS);
  assertEqual(state.queue, {});
  assertEqual(state.phaseCount, 1);
  assertEqual(state.phase, {
    id: 1,
    name: "intro",
    totalMs: NARRATION_CAP_MS,
    remainingMs: NARRATION_CAP_MS,
    minMs: 0,
    elapsedMs: 0,
    awaitsNarration: true,
    silentMs: 4000,
    narration: null,
    say: { role: "announcer", lines: ["quiz/intro"] },
  });
  assertEqual(ofType(result.effects, "say"), [{ type: "say", role: "announcer", lines: ["quiz/intro"], phaseId: 1 }]);
});

test("the state does not share the items with the event", () => {
  const event = show();
  const state = reduce(lobby(3), event, MODES).state;
  assert(state.mode.items[0] !== event.items.quiz[0]);
  assertEqual(state.mode.items[0], event.items.quiz[0]);
});

test("a mode gets the number of items for its length", () => {
  const short = run(lobby(3), MODES, show(["quiz"], { length: "short" })).state;
  assertEqual(short.mode.length, "short");
  assertEqual(short.mode.items.length, 2);
});

test("startShow needs 2 connected seats, known modes and the minimum of the first mode", () => {
  assert(run(lobby(1), MODES, show()).state.stage === "lobby");
  const oneAway = run(lobby(2), MODES, { type: "seatStatus", seatId: "s2", connected: false }).state;
  assert(run(oneAway, MODES, show()).state === oneAway);
  const two = lobby(2);
  assert(run(two, MODES, show(["nothing"])).state === two);
  assert(run(two, MODES, show([])).state === two);
  assert(run(two, MODES, show(["quiz", "quiz"])).state === two);
  assert(run(two, MODES, show(["quiz"], { length: "long" })).state === two);
  assert(run(two, MODES, show(["trio"])).state === two, "trio needs 3 players");
  assertEqual(run(two, MODES, show(["quiz"])).state.stage, "playing");
});

test("playableModes gives the modes that the connected seats can play", () => {
  assertEqual(playableModes(lobby(1), MODES).map((mode) => mode.id), []);
  assertEqual(playableModes(lobby(2), MODES).map((mode) => mode.id), ["quiz", "stuck"]);
  assertEqual(playableModes(lobby(3), MODES).map((mode) => mode.id), ["quiz", "trio", "stuck"]);
});

test("a mode without items ends immediately", () => {
  const state = run(lobby(2), MODES, show(["quiz"], { items: {} })).state;
  assertEqual(state.stage, "final");
});

test("the seed changes when a mode uses the random source", () => {
  const state = inIntro();
  assert(state.seed !== 1);
  assert(state.mode.data.first >= 0 && state.mode.data.first < 1);
});

test("the same seed and the same events give the same game", () => {
  const first = playMode(inIntro(), { s1: 1, s2: 2 });
  const second = playMode(inIntro(), { s1: 1, s2: 2 });
  assertEqual(first, second);
});

// Phases and timers ---------------------------------------------------------------------------

test("a phase that waits for a clip ends when the clip ends", () => {
  const intro = inIntro();
  const result = run(intro, MODES, { type: "narrationDone", phaseId: 1 });
  assertEqual(result.state.phase.name, "input");
  assertEqual(result.state.phase.id, 2);
  assertEqual(result.state.phaseCount, 2);
  assertEqual(result.state.mode.data.log, ["intro:narration"]);
  assertEqual(ofType(result.effects, "stopVoice"), []);
});

test("the engine ignores narrationDone with the id of a different phase", () => {
  const intro = inIntro();
  assert(run(intro, MODES, { type: "narrationDone", phaseId: 0 }).state === intro);
  assert(run(intro, MODES, { type: "narrationDone", phaseId: 2 }).state === intro);
  const input = inInput();
  assert(run(input, MODES, { type: "narrationDone", phaseId: 1 }).state === input);
});

test("without a clip, the phase stays for its silent time", () => {
  let state = run(inIntro(), MODES, { type: "narrationDone", phaseId: 1, played: false }).state;
  assertEqual(state.phase.name, "intro");
  assertEqual(state.phase.narration, "silent");
  state = run(state, MODES, { type: "tick", ms: 3999 }).state;
  assertEqual(state.phase.name, "intro");
  state = run(state, MODES, { type: "tick", ms: 1 }).state;
  assertEqual(state.phase.name, "input");
  assertEqual(state.mode.data.log, ["intro:silent"]);
});

test("without a clip, the silent time counts from the start of the phase", () => {
  let state = run(inIntro(), MODES, { type: "tick", ms: 4500 }).state;
  state = run(state, MODES, { type: "narrationDone", phaseId: 1, played: false }).state;
  assertEqual(state.phase.name, "input");
});

test("a phase waits at most 30 seconds for a clip", () => {
  let state = run(inIntro(), MODES, { type: "tick", ms: NARRATION_CAP_MS - 1 }).state;
  assertEqual(state.phase.name, "intro");
  const result = run(state, MODES, { type: "tick", ms: 1 });
  assertEqual(result.state.phase.name, "input");
  assertEqual(result.state.mode.data.log, ["intro:timer"]);
  assertEqual(ofType(result.effects, "stopVoice").length, 1);
});

test("the timer of a phase counts down with each tick", () => {
  let state = inInput();
  assertEqual([state.phase.totalMs, state.phase.remainingMs, state.phase.elapsedMs], [10000, 10000, 0]);
  state = run(state, MODES, { type: "tick", ms: 2500 }).state;
  assertEqual([state.phase.totalMs, state.phase.remainingMs, state.phase.elapsedMs], [10000, 7500, 2500]);
  state = run(state, MODES, { type: "tick", ms: 7499 }).state;
  assertEqual(state.phase.name, "input");
  state = run(state, MODES, { type: "tick", ms: 1 }).state;
  assertEqual(state.phase.name, "reveal");
  assertEqual(state.mode.data.log, ["intro:narration", "input:timer"]);
});

test("one tick ends one phase at most", () => {
  const state = run(inInput(), MODES, { type: "tick", ms: 999999 }).state;
  assertEqual(state.phase.name, "reveal");
  assertEqual(state.phase.elapsedMs, 0);
});

test("a phase does not end before its least time", () => {
  let state = run(inInput(), MODES, { type: "tick", ms: 10000 }).state;
  assertEqual(state.phase.minMs, 3000);
  state = run(state, MODES, { type: "tick", ms: 1000 }, { type: "narrationDone", phaseId: state.phase.id }).state;
  assertEqual(state.phase.name, "reveal");
  assertEqual(state.phase.narration, "played");
  state = run(state, MODES, { type: "tick", ms: 1999 }).state;
  assertEqual(state.phase.name, "reveal");
  state = run(state, MODES, { type: "tick", ms: 1 }).state;
  assertEqual(state.phase.name, "scores");
  assertEqual(state.mode.data.log, ["intro:narration", "input:timer", "reveal:narration"]);
});

test("a phase ends with the clip when its least time has passed", () => {
  let state = run(inInput(), MODES, { type: "tick", ms: 10000 }, { type: "tick", ms: 3000 }).state;
  assertEqual(state.phase.name, "reveal");
  state = run(state, MODES, { type: "narrationDone", phaseId: state.phase.id }).state;
  assertEqual(state.phase.name, "scores");
});

test("without a clip, a phase stays for the longer of its least time and its silent time", () => {
  let state = run(inInput(), MODES, { type: "tick", ms: 10000 }).state;
  state = run(state, MODES, { type: "narrationDone", phaseId: state.phase.id, played: false }).state;
  state = run(state, MODES, { type: "tick", ms: 4999 }).state;
  assertEqual(state.phase.name, "reveal");
  state = run(state, MODES, { type: "tick", ms: 1 }).state;
  assertEqual(state.phase.name, "scores");
  assertEqual(state.mode.data.log, ["intro:narration", "input:timer", "reveal:silent"]);
});

test("the engine takes narrationDone one time only for a phase", () => {
  let state = run(inInput(), MODES, { type: "tick", ms: 10000 }).state;
  state = run(state, MODES, { type: "narrationDone", phaseId: state.phase.id, played: false }).state;
  assert(run(state, MODES, { type: "narrationDone", phaseId: state.phase.id }).state === state);
});

test("when all connected seats have answered, the phase ends after 1 more second", () => {
  let state = inInput();
  state = run(state, MODES, { type: "tick", ms: 2000 }, answer(state, "s1", 1), answer(state, "s2", 1)).state;
  assertEqual(state.phase.remainingMs, 8000);
  state = run(state, MODES, answer(state, "s3", 1)).state;
  assertEqual(state.phase.remainingMs, 1000);
  assertEqual(state.phase.totalMs, 10000);
  state = run(state, MODES, { type: "tick", ms: 999 }).state;
  assertEqual(state.phase.name, "input");
  state = run(state, MODES, { type: "tick", ms: 1 }).state;
  assertEqual(state.phase.name, "reveal");
});

test("a mode cannot make the timer longer", () => {
  let state = run(inInput(), MODES, { type: "tick", ms: 9500 }).state;
  state = run(state, MODES, answer(state, "s1", 1), answer(state, "s2", 1), answer(state, "s3", 1)).state;
  assertEqual(state.phase.remainingMs, 500);
});

test("the engine ignores an intent with the id of an earlier phase", () => {
  const state = inInput();
  const stale = { type: "intent", seatId: "s1", phaseId: state.phase.id - 1, kind: "answer", value: 1 };
  assert(run(state, MODES, stale).state === state);
  const next = { type: "intent", seatId: "s1", phaseId: state.phase.id + 1, kind: "answer", value: 1 };
  assert(run(state, MODES, next).state === state);
  const none = { type: "intent", seatId: "s1", kind: "answer", value: 1 };
  assert(run(state, MODES, none).state === state);
  assertEqual(run(state, MODES, answer(state, "s1", 1)).state.mode.data.answers, { s1: 1 });
});

test("an intent that the mode does not use gives the same state", () => {
  const state = inInput();
  const other = { type: "intent", seatId: "s1", phaseId: state.phase.id, kind: "dance", value: 1 };
  assert(run(state, MODES, other).state === state);
});

test("a mode that starts no phase after the end of a phase ends", () => {
  let state = run(lobby(2), MODES, show(["stuck", "quiz"])).state;
  assertEqual(state.phase.name, "wait");
  state = run(state, MODES, { type: "tick", ms: 1000 }).state;
  assertEqual(state.stage, "between");
});

/**
 * A mode for the tests of the timer. Its "input" phase has a timer of 5 seconds, and the item gives
 * its least time. An intent makes the timer end in the time that is the value of the intent. Then the
 * "clip" phase waits for a clip. When the seats change in the "clip" phase, the mode makes the wait
 * end in 2 seconds.
 */
const timing = {
  ...quiz,
  id: "timing",
  start: (ctx) => ({ data: { log: [] }, phase: { name: "input", timerMs: 5000, minMs: ctx.items[0].minMs } }),
  step(data, event, ctx) {
    if (event.type === "intent") return { data, endPhaseInMs: event.value };
    if (event.type === "seatsChanged") return ctx.phase.name === "clip" ? { data, endPhaseInMs: 2000 } : { data };
    if (event.type !== "phaseEnd" || ctx.phase.name !== "input") return { data, done: true };
    return { data: { log: [...data.log, event.reason] }, phase: { name: "clip", say: { role: "narrator", lines: ["timing/clip"] } } };
  },
  currentItem: () => null,
  hostView: (data) => data,
  seatView: (data) => data,
};

/** Starts the mode "timing" and gives the state in its "input" phase. */
function inTiming(minMs = 0) {
  return run(lobby(2), [timing], show(["timing"], { items: { timing: [{ id: "x", tone: "family", minMs }] } })).state;
}

test("a timer value of a mode that is not a time does not change the timer", () => {
  const state = inTiming();
  for (const value of [NaN, -1, Infinity, -Infinity, "0", null, undefined, {}, [0], true]) {
    const next = run(state, [timing], answer(state, "s1", value)).state;
    assertEqual(next.phase.remainingMs, 5000, String(value));
    assertEqual(run(next, [timing], { type: "tick", ms: 5000 }).state.phase.name, "clip", String(value));
  }
  assertEqual(run(state, [timing], answer(state, "s1", 1500)).state.phase.remainingMs, 1500);
  assertEqual(run(state, [timing], answer(state, "s1", 9000)).state.phase.remainingMs, 5000);
});

test("a mode ends the phase at once with the timer value 0", () => {
  const state = inTiming();
  const result = run(state, [timing], answer(state, "s1", 0));
  assertEqual(result.state.phase.name, "clip");
  assertEqual(result.state.mode.data.log, ["timer"]);
  assertEqual(ofType(result.effects, "say"), [{ type: "say", role: "narrator", lines: ["timing/clip"], phaseId: result.state.phase.id }]);
});

test("the timer value 0 does not end a phase before its least time", () => {
  let state = inTiming(3000);
  state = run(state, [timing], { type: "tick", ms: 1000 }, answer(state, "s1", 0)).state;
  assertEqual([state.phase.name, state.phase.remainingMs], ["input", 0]);
  state = run(state, [timing], { type: "tick", ms: 1999 }).state;
  assertEqual(state.phase.name, "input");
  state = run(state, [timing], { type: "tick", ms: 1 }).state;
  assertEqual(state.phase.name, "clip");
});

test("the timer value 0 ends a phase at once when its least time has passed", () => {
  let state = inTiming(3000);
  state = run(state, [timing], { type: "tick", ms: 3000 }, answer(state, "s1", 0)).state;
  assertEqual(state.phase.name, "clip");
});

// Pause and resume ----------------------------------------------------------------------------

test("pause stops the timer and the voice", () => {
  let state = run(inInput(), MODES, { type: "tick", ms: 4000 }).state;
  const result = run(state, MODES, { type: "pause" });
  state = result.state;
  assertEqual(state.paused, true);
  assertEqual(result.effects, [{ type: "stopVoice" }]);
  assert(run(state, MODES, { type: "tick", ms: 5000 }).state === state);
  assert(run(state, MODES, { type: "pause" }).state === state);
});

test("a paused game ignores intents, skips and the end of a clip", () => {
  const intro = run(inIntro(), MODES, { type: "pause" }).state;
  assert(run(intro, MODES, { type: "narrationDone", phaseId: 1 }).state === intro);
  assert(run(intro, MODES, { type: "skipQuestion" }).state === intro);
  assert(run(intro, MODES, { type: "skipMode" }).state === intro);
  const input = run(inInput(), MODES, { type: "pause" }).state;
  assert(run(input, MODES, answer(input, "s1", 1)).state === input);
});

test("resume starts the timer again with the time that was left", () => {
  let state = run(inInput(), MODES, { type: "tick", ms: 4000 }, { type: "pause" }, { type: "tick", ms: 60000 }).state;
  const result = run(state, MODES, { type: "resume" });
  state = result.state;
  assertEqual(state.paused, false);
  assertEqual(state.phase.remainingMs, 6000);
  assertEqual(state.phase.elapsedMs, 4000);
  assertEqual(ofType(result.effects, "say"), []);
  state = run(state, MODES, { type: "tick", ms: 6000 }).state;
  assertEqual(state.phase.name, "reveal");
});

test("resume starts the clip of the phase again", () => {
  let state = run(inIntro(), MODES, { type: "tick", ms: 20000 }, { type: "pause" }).state;
  const result = run(state, MODES, { type: "resume" });
  state = result.state;
  assertEqual(ofType(result.effects, "say"), [{ type: "say", role: "announcer", lines: ["quiz/intro"], phaseId: 1 }]);
  assertEqual(state.phase.remainingMs, NARRATION_CAP_MS);
  assertEqual(state.phase.id, 1);
  state = run(state, MODES, { type: "narrationDone", phaseId: 1 }).state;
  assertEqual(state.phase.name, "input");
});

test("resume does not start a clip again that has ended", () => {
  let state = run(inInput(), MODES, { type: "tick", ms: 10000 }).state;
  state = run(state, MODES, { type: "narrationDone", phaseId: state.phase.id }, { type: "pause" }).state;
  const result = run(state, MODES, { type: "resume" });
  assertEqual(ofType(result.effects, "say"), []);
  assertEqual(result.state.phase.name, "reveal");
});

test("resume keeps a timer that the mode makes shorter after the pause", () => {
  let state = inTiming();
  state = run(state, [timing], { type: "tick", ms: 5000 }, { type: "tick", ms: 20000 }).state;
  assertEqual([state.phase.name, state.phase.remainingMs], ["clip", NARRATION_CAP_MS - 20000]);
  state = run(state, [timing], { type: "pause" }, { type: "seatStatus", seatId: "s2", connected: false }).state;
  const result = run(state, [timing], { type: "resume" });
  // The wait for the clip starts again with 30 seconds. Then the mode makes it 2 seconds.
  assertEqual(result.state.phase.remainingMs, 2000);
  assertEqual(ofType(result.effects, "say"), [{ type: "say", role: "narrator", lines: ["timing/clip"], phaseId: state.phase.id }]);
  assertEqual(run(result.state, [timing], { type: "tick", ms: 2000 }).state.stage, "final");
});

test("a host event with the phase id null has no check of the id", () => {
  const state = inInput();
  assertEqual(run(state, MODES, { type: "pause", phaseId: null }).state.paused, true);
  assertEqual(run(state, MODES, { type: "skipQuestion", phaseId: null }).state.mode.data.index, 1);
  assertEqual(run(state, MODES, { type: "skipMode", phaseId: null }).state.stage, "final");
  assertEqual(run(state, MODES, { type: "flagItem", phaseId: null }).effects.length, 1);
  const paused = run(state, MODES, { type: "pause" }).state;
  assertEqual(run(paused, MODES, { type: "resume", phaseId: null }).state.paused, false);
  const between = playMode(inIntro(3, ["quiz", "trio"]), {});
  assertEqual(run(between, MODES, { type: "nextMode", phaseId: null }).state.stage, "playing");
  // A phone must send the id. An intent with the id null is not accepted.
  assert(run(state, MODES, { type: "intent", seatId: "s1", phaseId: null, kind: "answer", value: 1 }).state === state);
});

test("the mode hears after the pause about seats that changed during the pause", () => {
  let state = inInput();
  state = run(state, MODES, answer(state, "s1", 1), answer(state, "s2", 1), { type: "pause" }).state;
  state = run(state, MODES, { type: "seatStatus", seatId: "s3", connected: false }).state;
  assertEqual(state.seats[2].connected, false);
  assertEqual(state.phase.remainingMs, 10000);
  state = run(state, MODES, { type: "resume" }).state;
  assertEqual(state.phase.remainingMs, 1000);
});

// Skip and flag -------------------------------------------------------------------------------

test("skipQuestion ends the question with no points", () => {
  let state = inInput();
  state = run(state, MODES, answer(state, "s1", 1), answer(state, "s2", 1)).state;
  const result = run(state, MODES, { type: "skipQuestion" });
  assertEqual(result.state.phase.name, "input");
  assertEqual(result.state.mode.data.index, 1);
  assertEqual(scores(result.state), { s1: 0, s2: 0, s3: 0 });
  assertEqual(result.effects[0], { type: "stopVoice" });
});

test("a host event with the id of an earlier phase is ignored", () => {
  const state = inInput();
  const click = { type: "skipQuestion", phaseId: state.phase.id };
  const result = run(state, MODES, click, click, click);
  assertEqual(result.state.mode.data.index, 1, "three clicks skip one question");
  assertEqual(ofType(result.effects, "flagItem").length, 1);
  for (const type of ["pause", "skipQuestion", "skipMode", "flagItem"]) {
    const stale = run(state, MODES, { type, phaseId: state.phase.id - 1 });
    assert(stale.state === state, type);
    assertEqual(stale.effects, []);
  }
  const paused = run(state, MODES, { type: "pause", phaseId: state.phase.id }).state;
  assertEqual(paused.paused, true);
  assert(run(paused, MODES, { type: "resume", phaseId: 0 }).state === paused);
  assertEqual(run(paused, MODES, { type: "resume", phaseId: state.phase.id }).state.paused, false);
  const between = playMode(inIntro(3, ["quiz", "trio"]), {});
  const next = { type: "nextMode", phaseId: between.phaseCount };
  const started = run(between, MODES, next, next).state;
  assertEqual([started.mode.id, started.phase.name], ["trio", "intro"]);
  assert(run(between, MODES, { type: "nextMode", phaseId: between.phaseCount - 1 }).state === between);
});

test("skipQuestion in the reveal gives no points", () => {
  let state = inInput();
  state = run(state, MODES, answer(state, "s1", 1), { type: "tick", ms: 10000 }).state;
  assertEqual(state.phase.name, "reveal");
  state = run(state, MODES, { type: "skipQuestion" }).state;
  assertEqual(state.mode.data.index, 1);
  assertEqual(scores(state), { s1: 0, s2: 0, s3: 0 });
});

test("skipQuestion records the item as a flagged item", () => {
  const result = run(inInput(), MODES, { type: "skipQuestion" });
  assertEqual(ofType(result.effects, "flagItem"), [
    { type: "flagItem", modeId: "quiz", pack: "quiz-pack", itemId: "q1", reason: "skip" },
  ]);
  const second = run(result.state, MODES, { type: "skipQuestion" });
  assertEqual(ofType(second.effects, "flagItem")[0].itemId, "q2");
});

test("skipQuestion in the scores phase only ends the phase and records no item", () => {
  let state = inInput();
  state = run(state, MODES, answer(state, "s1", 1), { type: "tick", ms: 10000 }).state;
  state = run(state, MODES, { type: "tick", ms: 3000 }, { type: "narrationDone", phaseId: state.phase.id }).state;
  assertEqual(state.phase.name, "scores");
  assertEqual(scores(state), { s1: 100, s2: 0, s3: 0 });
  for (const skip of [{ type: "skipQuestion" }, lead(state, "s1", LEAD.skipQuestion)]) {
    const result = run(state, MODES, skip);
    assertEqual(ofType(result.effects, "flagItem"), []);
    assertEqual(result.state.phase.name, "input");
    assertEqual(result.state.mode.data.index, 1);
    assertEqual(scores(result.state), { s1: 100, s2: 0, s3: 0 });
  }
  // The host and the lead can flag the item of the question in the "scores" phase.
  const flag = { type: "flagItem", modeId: "quiz", pack: "quiz-pack", itemId: "q1", reason: "flag" };
  assertEqual(run(state, MODES, { type: "flagItem" }).effects, [flag]);
  assertEqual(run(state, MODES, lead(state, "s1", LEAD.flagItem)).effects, [flag]);
  assertEqual(hostView(state, MODES).actions.flagItem, true);
});

test("flagItem records the item and does not change the game", () => {
  const state = inInput();
  const result = run(state, MODES, { type: "flagItem" });
  assert(result.state === state);
  assertEqual(result.effects, [{ type: "flagItem", modeId: "quiz", pack: "quiz-pack", itemId: "q1", reason: "flag" }]);
  const paused = run(state, MODES, { type: "pause" }).state;
  assertEqual(ofType(run(paused, MODES, { type: "flagItem" }).effects, "flagItem").length, 1);
});

test("there is no flagged item when the mode shows no item", () => {
  const intro = inIntro();
  assertEqual(run(intro, MODES, { type: "flagItem" }).effects, []);
  const skipped = run(intro, MODES, { type: "skipQuestion" });
  assertEqual(skipped.state.phase.name, "input");
  assertEqual(ofType(skipped.effects, "flagItem"), []);
  assertEqual(run(lobby(2), MODES, { type: "flagItem" }).effects, []);
  const stuckMode = run(lobby(2), MODES, show(["stuck", "quiz"])).state;
  assertEqual(run(stuckMode, MODES, { type: "flagItem" }).effects, []);
});

test("skipMode does not record a flagged item", () => {
  const result = run(inInput(3, ["quiz", "trio"]), MODES, { type: "skipMode" });
  assertEqual(ofType(result.effects, "flagItem"), []);
});

test("skipMode ends the mode and keeps the points", () => {
  let state = playQuestion(inInput(3, ["quiz", "trio"]), { s1: 1, s2: 0 });
  assertEqual(scores(state), { s1: 100, s2: 0, s3: 0 });
  state = run(state, MODES, answer(state, "s1", 2), { type: "tick", ms: 10000 }).state;
  assertEqual(state.phase.name, "reveal");
  const result = run(state, MODES, { type: "skipMode" });
  assertEqual(result.state.stage, "between");
  assertEqual(result.state.mode, null);
  assertEqual(result.state.phase, null);
  assertEqual(scores(result.state), { s1: 100, s2: 0, s3: 0 });
  assertEqual(result.effects[0], { type: "stopVoice" });
});

// Points --------------------------------------------------------------------------------------

test("the players get the points when the mode gives them", () => {
  const state = playQuestion(inInput(), { s1: 1, s2: 5 });
  assertEqual(scores(state), { s1: 100, s2: 0, s3: 0 });
  assertEqual(state.mode.data.index, 1);
});

test("a score never goes below 0", () => {
  let state = playQuestion(inInput(3, ["quiz"], { items: { quiz: HARSH } }), { s1: 1, s2: 1 });
  state = playQuestion(state, { s1: 2, s2: 2 });
  assertEqual(scores(state), { s1: 300, s2: 300, s3: 0 });
  // A wrong answer for the third item gets -1000.
  state = playQuestion(state, { s1: 3, s2: 0, s3: 0 });
  assertEqual(scores(state), { s1: 600, s2: 0, s3: 0 });
});

// Between two modes and the end ---------------------------------------------------------------

test("after a mode, the stage is between and the next mode waits", () => {
  let state = inIntro(3, ["quiz", "trio"]);
  assertEqual(state.queue, { trio: ITEMS });
  state = run(state, MODES, { type: "narrationDone", phaseId: 1 }).state;
  state = playQuestion(state, { s1: 1 });
  state = playQuestion(state, { s1: 2 });
  state = run(state, MODES, answer(state, "s1", 3), { type: "tick", ms: 10000 }).state;
  state = run(state, MODES, { type: "tick", ms: 3000 }, { type: "narrationDone", phaseId: state.phase.id }).state;
  const result = run(state, MODES, { type: "tick", ms: 4000 });
  state = result.state;
  assertEqual(state.stage, "between");
  assertEqual(state.mode, null);
  assertEqual(state.phase, null);
  assertEqual(state.show.index, 0);
  assertEqual(scores(state), { s1: 600, s2: 0, s3: 0 });
  assertEqual(ofType(result.effects, "say"), [{ type: "say", role: "announcer", lines: ["show/between"], phaseId: null }]);
  assert(run(state, MODES, { type: "tick", ms: 1000 }).state === state);
});

test("a new seat can join between two modes and starts with 0 points", () => {
  let state = playMode(inIntro(3, ["quiz", "trio"]), { s1: 1 });
  assertEqual(state.stage, "between");
  state = run(state, MODES, join(4)).state;
  assertEqual(state.seats[3], { id: "s4", name: "P4", avatar: "av4", score: 0, connected: true });
});

test("nextMode starts the next mode with its items", () => {
  let state = playMode(inIntro(3, ["quiz", "trio"]), { s1: 1 });
  const before = state.phaseCount;
  const result = run(state, MODES, { type: "nextMode" });
  state = result.state;
  assertEqual(state.stage, "playing");
  assertEqual(state.show.index, 1);
  assertEqual(state.mode.id, "trio");
  assertEqual(state.mode.items, ITEMS);
  assertEqual(state.queue, {});
  assertEqual(state.phase.name, "intro");
  assertEqual(state.phase.id, before + 1);
  assertEqual(scores(state), { s1: 100, s2: 0, s3: 0 });
});

test("all points in the last mode of a show count 1.5 times", () => {
  let state = playMode(inIntro(3, ["quiz", "trio"], { items: { quiz: ITEMS, trio: HARSH } }), { s1: 1 });
  assertEqual(scores(state), { s1: 100, s2: 0, s3: 0 });
  const result = run(state, MODES, { type: "nextMode" });
  state = result.state;
  assertEqual(state.mode.weight, 1.5);
  // The announcer says that this is the last mode. The line is the first line of the intro.
  assertEqual(ofType(result.effects, "say"), [
    { type: "say", role: "announcer", lines: ["show/last-mode", "quiz/intro"], phaseId: state.phase.id },
  ]);
  state = run(state, MODES, { type: "narrationDone", phaseId: state.phase.id }).state;
  state = playQuestion(state, { s2: 1 });
  assertEqual(scores(state), { s1: 100, s2: 150, s3: 0 });
  state = playQuestion(state, { s2: 2 });
  assertEqual(scores(state), { s1: 100, s2: 450, s3: 0 });
  // A wrong answer for the third item gets -1000, which counts as -1500.
  state = playQuestion(state, { s1: 3, s2: 0 });
  assertEqual(scores(state), { s1: 550, s2: 0, s3: 0 });
  assertEqual(state.stage, "final");
});

test("a show with one mode has the weight 1", () => {
  const result = run(lobby(3), MODES, show(["quiz"]));
  assertEqual(result.state.mode.weight, 1);
  assertEqual(ofType(result.effects, "say"), [{ type: "say", role: "announcer", lines: ["quiz/intro"], phaseId: 1 }]);
});

test("the line for the last mode starts again after a pause in the intro", () => {
  let state = run(playMode(inIntro(3, ["quiz", "trio"]), {}), MODES, { type: "nextMode" }).state;
  assertEqual(state.phase.say, { role: "announcer", lines: ["show/last-mode", "quiz/intro"] });
  state = run(state, MODES, { type: "pause" }).state;
  const result = run(state, MODES, { type: "resume" });
  assertEqual(ofType(result.effects, "say"), [
    { type: "say", role: "announcer", lines: ["show/last-mode", "quiz/intro"], phaseId: state.phase.id },
  ]);
});

test("the announcer does not say the line for the last mode when that mode has no items", () => {
  const start = show(["quiz", "trio"], { items: { quiz: ITEMS, trio: [{ id: "x", tone: "spicy" }] } });
  const between = playMode(run(lobby(3), MODES, start).state, {});
  const result = run(between, MODES, { type: "nextMode" });
  // No item of the last mode has the tone of the game, so the mode ends at once.
  assertEqual(result.state.stage, "final");
  assertEqual(ofType(result.effects, "say"), [{ type: "say", role: "announcer", lines: ["show/final", "show/tie"], phaseId: null }]);
});

test("the line for the last mode is an effect of its own when the first phase has no announcer lines", () => {
  let state = playMode(inIntro(3, ["quiz", "stuck"]), {});
  const result = run(state, MODES, { type: "nextMode" });
  state = result.state;
  assertEqual([state.mode.id, state.mode.weight, state.phase.name, state.phase.say], ["stuck", 1.5, "wait", null]);
  assertEqual(ofType(result.effects, "say"), [{ type: "say", role: "announcer", lines: ["show/last-mode"], phaseId: null }]);
});

test("only the last mode of a show with three modes has the weight 1.5", () => {
  let state = inIntro(3, ["quiz", "trio", "stuck"]);
  assertEqual(state.mode.weight, 1);
  state = run(playMode(state, {}), MODES, { type: "nextMode" }).state;
  assertEqual(state.mode.weight, 1);
  state = run(playMode(state, {}), MODES, { type: "nextMode" }).state;
  assertEqual(state.mode.id, "stuck");
  assertEqual(state.mode.weight, 1.5);
});

test("the last mode of a show can have the full length", () => {
  let state = inIntro(3, ["quiz", "trio"], { length: "short", lastIsFull: true });
  assertEqual([state.mode.length, state.mode.items.length], ["short", 2]);
  state = run(playMode(state, {}), MODES, { type: "nextMode" }).state;
  assertEqual([state.mode.length, state.mode.items.length], ["full", 3]);
});

test("the game does not start a mode with fewer players than its minimum", () => {
  let state = playMode(inIntro(3, ["quiz", "trio"]), { s1: 1 });
  state = run(state, MODES, { type: "seatStatus", seatId: "s3", connected: false }).state;
  assert(run(state, MODES, { type: "nextMode" }).state === state);
  assertEqual(hostView(state, MODES).next, { id: "trio", title: "Trio", minPlayers: 3, ready: false });
  assertEqual(hostView(state, MODES).actions.nextMode, false);
  state = run(state, MODES, { type: "seatStatus", seatId: "s3", connected: true }).state;
  assertEqual(hostView(state, MODES).next.ready, true);
  assertEqual(run(state, MODES, { type: "nextMode" }).state.stage, "playing");
});

test("between two modes, skipMode removes the mode that comes next", () => {
  let state = playMode(inIntro(3, ["quiz", "trio", "stuck"]), { s1: 1 });
  state = run(state, MODES, { type: "skipMode" }).state;
  assertEqual(state.stage, "between");
  assertEqual(state.show.index, 1);
  assertEqual(Object.keys(state.queue), ["stuck"]);
  state = run(state, MODES, { type: "skipMode" }).state;
  assertEqual(state.stage, "final");
});

test("a second click on skipMode during a mode does not remove the next mode", () => {
  const state = inInput(3, ["quiz", "trio", "stuck"]);
  const click = { type: "skipMode", phaseId: currentPhaseId(state) };
  const result = run(state, MODES, click, click, click);
  assertEqual(result.state.stage, "between");
  assertEqual(result.state.show.index, 0);
  assertEqual(Object.keys(result.state.queue), ["trio", "stuck"]);
  assertEqual(hostView(result.state, MODES).next.id, "trio");
  assert(currentPhaseId(result.state) !== click.phaseId, "the end of a mode gives a new phase id");
});

test("a second tap of the lead on skipMode during a mode does not remove the next mode", () => {
  const state = inInput(3, ["quiz", "trio", "stuck"]);
  const tap = lead(state, "s1", LEAD.skipMode);
  const result = run(state, MODES, tap, tap, tap);
  assertEqual(result.state.stage, "between");
  assertEqual(Object.keys(result.state.queue), ["trio", "stuck"]);
});

test("between two modes, a second click on skipMode does not remove a second mode", () => {
  const between = playMode(inIntro(3, ["quiz", "trio", "stuck"]), {});
  const click = { type: "skipMode", phaseId: currentPhaseId(between) };
  const result = run(between, MODES, click, click);
  assertEqual(result.state.stage, "between");
  assertEqual(result.state.show.index, 1);
  assertEqual(Object.keys(result.state.queue), ["stuck"]);
  const tap = lead(between, "s1", LEAD.skipMode);
  assertEqual(run(between, MODES, tap, tap).state.stage, "between");
});

test("a second click on nextMode does not start the mode after a mode without items", () => {
  const start = show(["quiz", "trio", "stuck"], { items: { quiz: ITEMS, stuck: ITEMS } });
  const between = playMode(run(lobby(3), MODES, start).state, {});
  const click = { type: "nextMode", phaseId: currentPhaseId(between) };
  const result = run(between, MODES, click, click);
  // The mode "trio" has no items, so it ends immediately. The second click must not start "stuck".
  assertEqual(result.state.stage, "between");
  assertEqual(result.state.show.index, 1);
  assertEqual(result.state.mode, null);
});

test("the engine ignores a skipMode of the lead that comes after the mode ended", () => {
  let state = playQuestion(playQuestion(inInput(3, ["quiz", "trio"]), {}), {});
  state = run(state, MODES, { type: "tick", ms: 10000 }).state;
  state = run(state, MODES, { type: "tick", ms: 3000 }, { type: "narrationDone", phaseId: state.phase.id }).state;
  assertEqual(state.phase.name, "scores");
  // The lead taps during the last "scores" phase. The tap comes after the end of the mode.
  const late = lead(state, "s1", LEAD.skipMode);
  const between = run(state, MODES, { type: "tick", ms: 4000 }).state;
  assertEqual(between.stage, "between");
  const result = run(between, MODES, late);
  assert(result.state === between, "the late tap must not remove the next mode");
  assertEqual(result.effects, []);
});

test("the current phase id changes each time the stage or the position in the show changes", () => {
  let state = lobby(3);
  const ids = [currentPhaseId(state)];
  state = run(state, MODES, show(["quiz", "trio", "stuck"])).state;
  ids.push(currentPhaseId(state));
  // The mode ends, the next mode is removed, and the show ends.
  for (const type of ["skipMode", "skipMode", "endShow"]) {
    state = run(state, MODES, { type }).state;
    ids.push(currentPhaseId(state));
  }
  assertEqual(state.stage, "final");
  assertEqual(ids, [0, 1, 2, 3, 4]);
  assertEqual(hostView(state, MODES).phaseId, 4);
  assertEqual(seatView(state, MODES, "s1").phaseId, 4);
  // The last "skipMode" between two modes ends the show.
  const last = run(playMode(inIntro(3, ["quiz", "trio"]), {}), MODES, { type: "skipMode" });
  assertEqual(last.state.stage, "final");
});

test("after the last mode, the stage is final and the announcer gives the winner", () => {
  let state = inInput(3, ["quiz"]);
  state = playQuestion(state, { s2: 1 });
  state = playQuestion(state, {});
  state = run(state, MODES, { type: "tick", ms: 10000 }).state;
  state = run(state, MODES, { type: "tick", ms: 3000 }, { type: "narrationDone", phaseId: state.phase.id }).state;
  const result = run(state, MODES, { type: "tick", ms: 4000 });
  assertEqual(result.state.stage, "final");
  assertEqual(result.state.mode, null);
  assertEqual(result.state.phase, null);
  assertEqual(ofType(result.effects, "say"), [
    { type: "say", role: "announcer", lines: ["show/final", "show/winner", "nick/av2"], phaseId: null },
  ]);
});

test("the announcer does not give one winner when the first place is shared", () => {
  const state = playMode(inIntro(3, ["quiz"]), {});
  assertEqual(state.stage, "final");
  const result = run(inInput(3, ["quiz"]), MODES, { type: "endShow" });
  assertEqual(ofType(result.effects, "say")[0].lines, ["show/final", "show/tie"]);
});

test("endShow ends the show during a mode and between two modes", () => {
  const result = run(inInput(3, ["quiz", "trio"]), MODES, { type: "pause" }, { type: "endShow" });
  assertEqual(result.state.stage, "final");
  assertEqual(result.state.paused, false);
  assertEqual(result.state.queue, {});
  const between = playMode(inIntro(3, ["quiz", "trio"]), {});
  assertEqual(run(between, MODES, { type: "endShow" }).state.stage, "final");
  const start = lobby(2);
  assert(run(start, MODES, { type: "endShow" }).state === start);
});

test("a new show after the last mode starts all scores at 0", () => {
  let state = playMode(inIntro(3, ["quiz"]), { s1: 1 });
  assertEqual(state.stage, "final");
  assertEqual(scores(state), { s1: 100, s2: 0, s3: 0 });
  state = run(state, MODES, join(4), { type: "setTone", tone: "rated" }, show(["quiz"])).state;
  assertEqual(state.stage, "playing");
  assertEqual(scores(state), { s1: 0, s2: 0, s3: 0, s4: 0 });
  assert(state.phase.id > 1, "the phase ids continue to grow");
});

// The lead on the phone -----------------------------------------------------------------------

/** Makes the event of a lead intent in the current phase. */
function lead(state, seatId, kind) {
  return { type: "intent", seatId, phaseId: currentPhaseId(state), kind };
}

test("the lead can pause, continue and skip from the phone", () => {
  let state = inInput();
  state = run(state, MODES, lead(state, "s1", LEAD.pause)).state;
  assertEqual(state.paused, true);
  state = run(state, MODES, lead(state, "s1", LEAD.resume)).state;
  assertEqual(state.paused, false);
  const flagged = run(state, MODES, lead(state, "s1", LEAD.flagItem));
  assertEqual(flagged.effects, [{ type: "flagItem", modeId: "quiz", pack: "quiz-pack", itemId: "q1", reason: "flag" }]);
  const skipped = run(state, MODES, lead(state, "s1", LEAD.skipQuestion));
  assertEqual(skipped.state.mode.data.index, 1);
  assertEqual(ofType(skipped.effects, "flagItem")[0].reason, "skip");
  assertEqual(run(state, MODES, lead(state, "s1", LEAD.skipMode)).state.stage, "final");
});

test("a second tap on skip does not skip a second question", () => {
  const state = inInput();
  const tap = lead(state, "s1", LEAD.skipQuestion);
  const result = run(state, MODES, tap, tap);
  assertEqual(result.state.mode.data.index, 1);
});

test("the lead can start the next mode from the phone", () => {
  let state = playMode(inIntro(3, ["quiz", "trio"]), {});
  assertEqual(state.phase, null);
  const tap = lead(state, "s1", LEAD.nextMode);
  assertEqual(tap.phaseId, state.phaseCount);
  state = run(state, MODES, tap, tap).state;
  assertEqual(state.stage, "playing");
  assertEqual(state.mode.id, "trio");
  assertEqual(state.phase.name, "intro");
});

test("the lead asks the host page to start the show", () => {
  const state = lobby(2);
  const result = run(state, MODES, lead(state, "s1", LEAD.start));
  assert(result.state === state);
  assertEqual(result.effects, [{ type: "request", name: "startShow" }]);
  const playing = inInput();
  assertEqual(run(playing, MODES, lead(playing, "s1", LEAD.start)).effects, []);
});

const SETTINGS = {
  decoyMode: "blend", mix: "party", canDate: true, canBoth: true, source: "text",
  selected: "rapid-fire", length: "full", triviaLevel: "mixed", bluffLevel: "hard",
  difficulty: "easy", targetCount: 10, guessMode: "year", canTwoPicks: true, trackCount: 0, busy: false,
};

function publish(patch = {}) {
  return { type: "setSettings", settings: { ...SETTINGS, ...patch } };
}

function change(state, value, seat = "s1") {
  return { ...lead(state, seat, LEAD.settings), value };
}

test("only the connected lead sees the host's public choices, even with just one player", () => {
  const one = run(lobby(1), MODES, publish({ tracks: ["private"], token: "private" })).state;
  assertEqual(seatView(one, MODES, "s1").settings, SETTINGS);
  assertEqual(seatView(one, MODES, "s1").can.start, false);
  assert(!("settings" in seatView(one, MODES, "")));
  assert(!("settings" in JSON.parse(saveState(one))));
  assert(!JSON.stringify(one).includes("private"));
  assert(run(one, MODES, publish()).state === one);
  const two = run(one, MODES, join(2), { type: "setLead", seatId: "s2" }).state;
  assert(!("settings" in seatView(two, MODES, "s1")));
  assertEqual(seatView(two, MODES, "s2").settings, SETTINGS);
  const away = run(two, MODES, { type: "seatStatus", seatId: "s2", connected: false }).state;
  assert(!("settings" in seatView(away, MODES, "s2")));
});

test("the lead asks for one change and the host publishes its decision", () => {
  const one = run(lobby(1), MODES, publish()).state;
  const choices = {
    selected: "music-year", length: "short", triviaLevel: "hard", bluffLevel: "medium",
    mix: "rock", decoyMode: "forge",
    difficulty: "hard", targetCount: 15, guessMode: "title",
  };
  for (const [key, value] of Object.entries(choices)) {
    const result = run(one, MODES, change(one, { key, value }));
    assert(result.state === one);
    assertEqual(result.effects, [{ type: "changeSettings", key, value }]);
  }
  // A matched folder can contain more than the 500-entry online import limit.
  for (const trackCount of [506, 9999]) {
    const updated = run(one, MODES, publish({ ...choices, trackCount })).state;
    assertEqual(seatView(updated, MODES, "s1").settings, { ...SETTINGS, ...choices, trackCount });
  }
});

test("lead sees player availability without receiving any video or account details", () => {
  const base = lobby(2);
  for (const source of ["videos", "dj"]) {
    const blocked = run(base, MODES, publish({ source, mediaBlocked: true })).state;
    assertEqual(seatView(blocked, MODES, "s1").settings, { ...SETTINGS, source, mediaBlocked: true });
    const ready = run(blocked, MODES, publish({ source })).state;
    assertEqual(seatView(ready, MODES, "s1").settings, { ...SETTINGS, source });
  }
});

test("invalid settings and requests to change host capabilities are ignored", () => {
  const state = run(lobby(2), MODES, publish()).state;
  for (const [key, value] of [
    ["selected", "unknown"], ["length", "standard"], ["triviaLevel", 1], ["bluffLevel", "easy"],
    ["difficulty", "medium"], ["targetCount", 12], ["targetCount", "5"], ["guessMode", 1],
    ["busy", 0], ["mediaBlocked", true], ["trackCount", -1], ["trackCount", 0.5], ["trackCount", 10000], ["canTwoPicks", null],
  ]) {
    assert(run(state, MODES, publish({ [key]: value })).state === state);
    assertEqual(run(state, MODES, change(state, { key, value })).effects, []);
  }
  for (const request of [
    null, [], { key: "busy", value: true }, { key: "trackCount", value: 20 }, { key: "canTwoPicks", value: false },
    { key: "__proto__", value: true }, { key: "length", value: "short", extra: true }, { key: "length" },
  ]) assertEqual(run(state, MODES, change(state, request)).effects, []);
  const limited = run(state, MODES, publish({ canTwoPicks: false })).state;
  const imported = run(state, MODES, publish({ mix: "custom", trackCount: 12, canDate: false, canBoth: false })).state;
  for (const [key, value] of [["guessMode", "year"], ["guessMode", "both"], ["mix", "custom"], ["mix", "party"]]) {
    assertEqual(run(imported, MODES, change(imported, { key, value })).effects, []);
  }
  for (const value of ["title", "both"]) {
    assertEqual(run(limited, MODES, change(limited, { key: "guessMode", value })).effects, []);
  }
});

test("settings requests need the current lead and phase in an available lobby or final", () => {
  const state = run(lobby(2), MODES, publish()).state;
  const value = { key: "length", value: "short" };
  const request = change(state, value);
  const away = run(state, MODES, { type: "seatStatus", seatId: "s1", connected: false }).state;
  const busy = run(state, MODES, publish({ busy: true })).state;
  assertEqual(run(state, MODES, change(state, value, "s2")).effects, []);
  for (const blocked of [away, busy, { ...state, paused: true }, lobby(2)]) {
    assertEqual(run(blocked, MODES, request).effects, []);
  }
  const playing = run(state, MODES, show(["quiz", "trio"])).state;
  const between = run(playing, MODES, { type: "skipMode" }).state;
  for (const blocked of [playing, between]) {
    assert(!("settings" in seatView(blocked, MODES, "s1")));
    assert(run(blocked, MODES, publish()).state === blocked);
    assertEqual(run(blocked, MODES, change(blocked, value)).effects, []);
  }
  const final = run(between, MODES, { type: "endShow" }, publish()).state;
  assertEqual(final.stage, "final");
  assertEqual(seatView(final, MODES, "s1").settings, SETTINGS);
  assertEqual(run(final, MODES, request).effects, [], "stale lobby request");
  assertEqual(run(final, MODES, change(final, value)).effects, [{ type: "changeSettings", ...value }]);
});

test("the start is not possible with fewer than 2 connected seats or without a playable mode", () => {
  const empty = createGame("ABCD", 1);
  assertEqual(hostView(empty, MODES).actions.start, false);
  const one = lobby(1);
  assertEqual(hostView(one, MODES).actions.start, false);
  assertEqual(seatView(one, MODES, "s1").can.start, false);
  const asked = run(one, MODES, lead(one, "s1", LEAD.start));
  assert(asked.state === one);
  assertEqual(asked.effects, [], "the lead cannot ask for a start that the engine refuses");
  // The second seat is away.
  const away = run(lobby(2), MODES, { type: "seatStatus", seatId: "s2", connected: false }).state;
  assertEqual(hostView(away, MODES).actions.start, false);
  assertEqual(run(away, MODES, lead(away, "s1", LEAD.start)).effects, []);
  // Two seats cannot play a mode that needs three.
  const two = lobby(2);
  assertEqual(hostView(two, [trio]).actions.start, false);
  assertEqual(run(two, [trio], lead(two, "s1", LEAD.start)).effects, []);
  assertEqual(hostView(two, []).actions.start, false);
  assertEqual(hostView(lobby(3), [trio]).actions.start, true);
  // The same rule applies after the last mode.
  let final = playMode(inIntro(2, ["quiz"]), {});
  assertEqual(hostView(final, MODES).actions.start, true);
  final = run(final, MODES, { type: "seatStatus", seatId: "s2", connected: false }).state;
  assertEqual(hostView(final, MODES).actions.start, false);
});

test("the next mode needs 2 connected seats, also when its minimum is lower", () => {
  const solo = { ...quiz, id: "solo", minPlayers: 1 };
  const all = [quiz, solo];
  let state = run(lobby(2), all, show(["quiz", "solo"]), { type: "skipMode" }).state;
  assertEqual(hostView(state, all).next, { id: "solo", title: "Quiz", minPlayers: 2, ready: true });
  state = run(state, all, { type: "seatStatus", seatId: "s2", connected: false }).state;
  assertEqual(hostView(state, all).next, { id: "solo", title: "Quiz", minPlayers: 2, ready: false });
  assertEqual(hostView(state, all).actions.nextMode, false);
  assert(run(state, all, { type: "nextMode" }).state === state);
  assertEqual(playableModes(state, all), []);
});

test("the engine ignores a lead intent from a seat that is not the lead", () => {
  const state = inInput();
  for (const kind of Object.values(LEAD)) {
    const result = run(state, MODES, lead(state, "s2", kind));
    assert(result.state === state, kind);
    assertEqual(result.effects, []);
  }
  const unknown = run(state, MODES, lead(state, "s1", "lead:dance"));
  assert(unknown.state === state);
});

test("the engine ignores a lead intent from an away lead", () => {
  let state = inInput();
  state = run(state, MODES, { type: "seatStatus", seatId: "s1", connected: false }).state;
  assert(run(state, MODES, lead(state, "s1", LEAD.pause)).state === state);
});

// Views ---------------------------------------------------------------------------------------

test("the host view has the common parts and the view of the mode", () => {
  let state = inInput();
  state = run(state, MODES, { type: "tick", ms: 1500 }, answer(state, "s2", 1)).state;
  const view = hostView(state, MODES);
  assertEqual(view, {
    stage: "playing",
    room: "ABCD",
    tone: "family",
    paused: false,
    held: false,
    phaseId: 2,
    phase: { id: 2, name: "input", totalMs: 10000, remainingMs: 8500 },
    seats: [
      { id: "s1", name: "P1", avatar: "av1", score: 0, connected: true, rank: 1 },
      { id: "s2", name: "P2", avatar: "av2", score: 0, connected: true, rank: 1 },
      { id: "s3", name: "P3", avatar: "av3", score: 0, connected: true, rank: 1 },
    ],
    leadId: "s1",
    show: { modes: [{ id: "quiz", title: "Quiz" }], index: 0, length: "full", lastIsFull: false },
    next: null,
    mode: { id: "quiz", title: "Quiz", length: "full", weight: 1, view: { index: 0, answered: ["s2"] } },
    actions: { start: false, pause: true, resume: false, skipQuestion: true, skipMode: true, nextMode: false, flagItem: true },
  });
});

test("the seat view has the seat, what the seat may do and the view of the mode for that seat", () => {
  let state = inInput();
  state = run(state, MODES, answer(state, "s2", 7)).state;
  const leadView = seatView(state, MODES, "s1");
  assertEqual(leadView.seat, { id: "s1", name: "P1", avatar: "av1", score: 0, connected: true, rank: 1 });
  assertEqual(leadView.can, {
    start: false, pause: true, resume: false, skipQuestion: true, skipMode: true, nextMode: false, flagItem: true, join: false,
  });
  assertEqual(leadView.mode.view, { index: 0, answer: null });
  assertEqual(leadView.phaseId, 2);
  const otherView = seatView(state, MODES, "s2");
  assertEqual(otherView.can, {
    start: false, pause: false, resume: false, skipQuestion: false, skipMode: false, nextMode: false, flagItem: false, join: false,
  });
  assertEqual(otherView.mode.view, { index: 0, answer: 7 });
  assert(!("actions" in otherView));
});

test("the seat view of a seat that the game does not have says if the seat can join", () => {
  const playing = seatView(inInput(), MODES, "new");
  assertEqual(playing.seat, null);
  assertEqual(playing.mode, null);
  assertEqual(playing.can.join, false);
  assertEqual(seatView(lobby(2), MODES, "new").can.join, true);
  assertEqual(seatView(lobby(10), MODES, "new").can.join, false);
});

test("the views show the stage, the ranks and the actions in each stage", () => {
  const start = lobby(2);
  assertEqual(hostView(start, MODES).stage, "lobby");
  assertEqual(hostView(start, MODES).phase, null);
  assertEqual(hostView(start, MODES).phaseId, 0);
  assertEqual(hostView(start, MODES).mode, null);
  assertEqual(hostView(start, MODES).actions.start, true);
  assertEqual(seatView(start, MODES, "s1").can.start, true);
  assertEqual(seatView(start, MODES, "s2").can.start, false);

  const between = playMode(inIntro(3, ["quiz", "trio"]), { s2: 1, s3: 1 });
  const view = hostView(between, MODES);
  assertEqual(view.stage, "between");
  assertEqual(view.seats.map((seat) => seat.rank), [3, 1, 1]);
  assertEqual(view.next, { id: "trio", title: "Trio", minPlayers: 3, ready: true });
  assertEqual(view.phaseId, between.phaseCount);
  assertEqual(view.actions, {
    start: false, pause: false, resume: false, skipQuestion: false, skipMode: true, nextMode: true, flagItem: false,
  });

  const paused = run(inInput(), MODES, { type: "pause" }).state;
  assertEqual(hostView(paused, MODES).paused, true);
  assertEqual(hostView(paused, MODES).actions, {
    start: false, pause: false, resume: true, skipQuestion: false, skipMode: false, nextMode: false, flagItem: true,
  });
});

test("a view does not show the timer of a phase that waits for a clip", () => {
  const view = hostView(inIntro(), MODES);
  assertEqual(view.phase, { id: 1, name: "intro", totalMs: null, remainingMs: null });
});

test("a view function cannot use the random source", () => {
  const greedy = { ...quiz, id: "greedy", hostView: (data, ctx) => ({ value: ctx.random() }) };
  const state = run(lobby(2), [greedy], show(["greedy"])).state;
  assertThrows(() => hostView(state, [greedy]));
});

// Save and load -------------------------------------------------------------------------------

/** Connects all seats of a loaded game again. */
function reconnect(state, modes = MODES) {
  return run(state, modes, ...state.seats.map((seat) => ({ type: "seatStatus", seatId: seat.id, connected: true }))).state;
}

test("a saved state loads as a paused and held state with all seats away", () => {
  let state = inInput();
  state = run(state, MODES, { type: "tick", ms: 2500 }, answer(state, "s1", 1)).state;
  const text = saveState(state);
  assertEqual(typeof text, "string");
  const loaded = loadState(text, MODES);
  assertEqual(loaded, {
    ...state,
    paused: true,
    held: true,
    seats: state.seats.map((seat) => ({ ...seat, connected: false })),
  });
});

test("a state of each stage loads again", () => {
  const between = playMode(inIntro(3, ["quiz", "trio"]), { s1: 1 });
  const states = [
    createGame("ABCD", 4294967295),
    lobby(3),
    inIntro(),
    inInput(),
    run(inInput(), MODES, { type: "pause" }).state,
    run(inInput(), MODES, { type: "tick", ms: 10000 }).state,
    between,
    run(between, MODES, { type: "nextMode" }).state,
    playMode(inIntro(3, ["quiz"]), { s2: 2 }),
    inTiming(),
  ];
  for (const state of states) {
    const loaded = loadState(saveState(state), [...MODES, timing]);
    assert(loaded !== null, "the stage " + state.stage + " with the phase " + (state.phase && state.phase.name));
    assertEqual(loaded, { ...state, paused: true, held: true, seats: state.seats.map((seat) => ({ ...seat, connected: false })) });
  }
});

test("a loaded game continues after resume with the time that was left", () => {
  let state = inInput();
  state = run(state, MODES, { type: "tick", ms: 2500 }, answer(state, "s1", 1)).state;
  let loaded = loadState(saveState(state), MODES);
  assert(run(loaded, MODES, { type: "tick", ms: 5000 }).state === loaded);
  loaded = run(reconnect(loaded), MODES, { type: "resume" }).state;
  assertEqual(loaded.mode.data.log, ["intro:narration", "seats"], "the mode hears about the seats after the pause");
  const withoutLog = (value) => ({ ...value, mode: { ...value.mode, data: { ...value.mode.data, log: [] } } });
  assertEqual(withoutLog(loaded), withoutLog(state), "the game is the same as before the reload");
  assertEqual(loaded.phase.remainingMs, 7500);
  loaded = run(loaded, MODES, answer(loaded, "s2", 1), answer(loaded, "s3", 1)).state;
  assertEqual(loaded.phase.remainingMs, 1000);
});

test("a game that loads in a phase with a clip starts the clip again after resume", () => {
  const loaded = loadState(saveState(inIntro()), MODES);
  const result = run(loaded, MODES, { type: "resume" });
  assertEqual(ofType(result.effects, "say"), [{ type: "say", role: "announcer", lines: ["quiz/intro"], phaseId: 1 }]);
});

test("a loaded lobby is paused until the host continues", () => {
  let loaded = loadState(saveState(lobby(2)), MODES);
  assertEqual(loaded.paused, true);
  loaded = reconnect(loaded);
  assertEqual(hostView(loaded, MODES).actions.start, false);
  assert(run(loaded, MODES, show()).state === loaded);
  loaded = run(loaded, MODES, { type: "resume" }, show()).state;
  assertEqual(loaded.stage, "playing");
});

test("on losing the DJ the host can hold a running or paused round against phone resume", () => {
  const game = inInput();
  for (const state of [game, run(game, MODES, { type: "pause" }).state]) {
    const lock = { type: "pause", hold: true, phaseId: currentPhaseId(state) };
    const held = run(state, MODES, lock).state;
    assertEqual([held.held, held.paused, seatView(held, MODES, "s1").can.resume], [true, true, false]);
    assert(run(held, MODES, lead(held, "s1", LEAD.resume)).state === held);
    const resumed = run(held, MODES, { type: "resume" }).state;
    assertEqual([resumed.paused, resumed.held, resumed.phase.remainingMs], [false, false, game.phase.remainingMs]);
  }
});

test("after a load, only the host can continue the game", () => {
  const loaded = reconnect(loadState(saveState(inInput()), MODES));
  assertEqual([loaded.paused, loaded.held], [true, true]);
  // The views say that the game is held. The host can continue, and the lead cannot.
  const host = hostView(loaded, MODES);
  assertEqual([host.paused, host.held, host.actions.resume], [true, true, true]);
  const leadView = seatView(loaded, MODES, "s1");
  assertEqual([leadView.paused, leadView.held, leadView.can.resume], [true, true, false]);
  assertEqual(seatView(loaded, MODES, "s2").can.resume, false);
  const tap = run(loaded, MODES, lead(loaded, "s1", LEAD.resume));
  assert(tap.state === loaded, "the engine ignores the resume of the lead in a held game");
  assertEqual(tap.effects, []);
  // The lead can flag the item, as in each paused game.
  assertEqual(run(loaded, MODES, lead(loaded, "s1", LEAD.flagItem)).effects.length, 1);

  const resumed = run(loaded, MODES, { type: "resume", phaseId: currentPhaseId(loaded) }).state;
  assertEqual([resumed.paused, resumed.held], [false, false]);
  assertEqual(hostView(resumed, MODES).held, false);
  // After that, the lead can pause and continue the game as before.
  const paused = run(resumed, MODES, lead(resumed, "s1", LEAD.pause)).state;
  assertEqual([paused.paused, paused.held], [true, false]);
  assertEqual(seatView(paused, MODES, "s1").can.resume, true);
  assertEqual(run(paused, MODES, lead(paused, "s1", LEAD.resume)).state.paused, false);
});

test("the hold ends when the show ends or the mode ends", () => {
  const loaded = reconnect(loadState(saveState(inInput(3, ["quiz", "trio"])), MODES));
  const final = run(loaded, MODES, { type: "endShow" }).state;
  assertEqual([final.stage, final.paused, final.held], ["final", false, false]);
  const between = run(loaded, MODES, { type: "resume" }, { type: "skipMode" }).state;
  assertEqual([between.stage, between.paused, between.held], ["between", false, false]);
});

test("a state that is not held shows that in the views", () => {
  for (const state of [lobby(2), inInput(), run(inInput(), MODES, { type: "pause" }).state]) {
    assertEqual(state.held, false);
    assertEqual(hostView(state, MODES).held, false);
    assertEqual(seatView(state, MODES, "s1").held, false);
  }
});

test("loadState refuses a different schema version and text that is not a state", () => {
  const state = inInput();
  assertEqual(SCHEMA, 2);
  assertEqual(loadState(saveState({ ...state, schema: SCHEMA + 1 }), MODES), null);
  assertEqual(loadState(saveState({ ...state, schema: SCHEMA - 1 }), MODES), null);
  assertEqual(loadState(saveState({ ...state, schema: undefined }), MODES), null);
  for (const text of ["not json", "", "null", "[]", "5", "\"text\"", "{}", "{\"schema\":2}", undefined, null]) {
    assertEqual(loadState(text, MODES), null, String(text));
  }
  assert(loadState(saveState(state), MODES) !== null);
});

test("loadState needs the list of modes", () => {
  const text = saveState(lobby(2));
  assertThrows(() => loadState(text));
  assertThrows(() => loadState(text, null));
  assert(loadState(text, []) !== null, "a lobby needs no mode");
});

test("loadState refuses the states that the reviews found", () => {
  // A state with the schema version only, and a state with values of the wrong type.
  assertEqual(loadState("{\"schema\":2,\"room\":\"ABCD\",\"stage\":\"lobby\",\"seats\":[]}", MODES), null);
  assertEqual(loadState("{\"schema\":2,\"room\":\"ABCD\",\"stage\":\"playing\",\"seats\":[null],\"mode\":1,\"phase\":1,\"show\":1}", MODES), null);
  const start = saveState(lobby(2));
  for (const id of ["__proto__", "constructor", "toString", ""]) {
    assertEqual(loadState(start.replace("\"id\":\"s2\"", "\"id\":\"" + id + "\""), MODES), null, id);
  }
});

/** Gives a copy of the state with a different value at the path, for example "phase.minMs". */
function withValue(state, path, value) {
  const copy = JSON.parse(JSON.stringify(state));
  const keys = path.split(".");
  let target = copy;
  for (const key of keys.slice(0, -1)) target = target[key];
  const last = keys[keys.length - 1];
  if (value === undefined) delete target[last];
  else target[last] = value;
  return copy;
}

test("loadState checks the type of each field of the state", () => {
  const playing = run(inInput(3, ["quiz", "trio"]), MODES, { type: "tick", ms: 1000 }).state;
  const between = playMode(inIntro(3, ["quiz", "trio", "stuck"]), { s1: 1 });
  assert(loadState(saveState(playing), MODES) !== null);
  assert(loadState(saveState(between), MODES) !== null);
  const seat = { id: "s9", name: "P9", avatar: "av9", score: 0, connected: true };
  /** @type {[any, string, any][]} */
  const cases = [
    [playing, "room", 5],
    [playing, "room", undefined],
    [playing, "stage", "party"],
    [playing, "stage", "lobby"],
    [playing, "stage", "between"],
    [playing, "stage", "final"],
    [playing, "seed", -1],
    [playing, "seed", 1.5],
    [playing, "seed", 4294967296],
    [playing, "seed", "1"],
    [playing, "seed", undefined],
    [playing, "phaseCount", undefined],
    [playing, "phaseCount", -1],
    [playing, "phaseCount", 0.5],
    [playing, "phaseCount", "2"],
    [playing, "phaseCount", playing.phaseCount + 1],
    [playing, "leadId", "nobody"],
    [playing, "leadId", 5],
    [playing, "leadId", undefined],
    [playing, "queue", undefined],
    [playing, "queue", null],
    [playing, "queue", []],
    [playing, "queue", { trio: "items" }],
    [playing, "queue", { trio: [null] }],
    [playing, "queue", { trio: ["text"] }],
    [playing, "seats", "none"],
    [playing, "seats", undefined],
    [playing, "seats", [null]],
    [playing, "seats", ["s1"]],
    [playing, "seats", Array.from({ length: 11 }, (unused, index) => ({ ...seat, id: "x" + index, avatar: "a" + index }))],
    [playing, "seats.0.id", 5],
    [playing, "seats.0.id", "a".repeat(65)],
    [playing, "seats.0.id", "s2"],
    [playing, "seats.0.name", undefined],
    [playing, "seats.0.name", ""],
    [playing, "seats.0.name", 5],
    [playing, "seats.0.name", " P1"],
    [playing, "seats.0.name", "P1\n"],
    [playing, "seats.0.name", "a".repeat(17)],
    [playing, "seats.0.avatar", "../show/final"],
    [playing, "seats.0.avatar", "av2"],
    [playing, "seats.0.avatar", undefined],
    [playing, "seats.0.score", -1],
    [playing, "seats.0.score", 1.5],
    [playing, "seats.0.score", "100"],
    [playing, "seats.0.score", null],
    [playing, "show", null],
    [playing, "show", {}],
    [playing, "show", 1],
    [playing, "show", []],
    [playing, "show.modes", "quiz"],
    [playing, "show.modes", []],
    [playing, "show.modes", ["quiz", 5]],
    [playing, "show.modes", ["quiz", "quiz"]],
    [playing, "show.modes", ["trio", "quiz"]],
    [playing, "show.index", 1],
    [playing, "show.index", 2],
    [playing, "show.index", -1],
    [playing, "show.index", "0"],
    [playing, "show.length", "long"],
    [playing, "show.length", "short"],
    [playing, "show.lastIsFull", "no"],
    [playing, "show.lastIsFull", undefined],
    [playing, "mode", null],
    [playing, "mode", undefined],
    [playing, "mode", "quiz"],
    [playing, "mode", 1],
    [playing, "mode", []],
    [playing, "mode.id", "trio"],
    [playing, "mode.id", "nothing"],
    [playing, "mode.id", 5],
    [playing, "mode.version", 2],
    [playing, "mode.version", undefined],
    [playing, "mode.version", "3"],
    [playing, "mode.length", "short"],
    [playing, "mode.length", undefined],
    [playing, "mode.weight", 1.5],
    [playing, "mode.weight", 1000],
    [playing, "mode.weight", "1"],
    [playing, "mode.items", undefined],
    [playing, "mode.items", "none"],
    [playing, "mode.items", [null]],
    [playing, "mode.data", undefined],
    [playing, "mode.data", {}],
    [playing, "mode.data", null],
    [playing, "mode.data.answers", null],
    [playing, "phase", null],
    [playing, "phase", undefined],
    [playing, "phase", 5],
    [playing, "phase", []],
    [playing, "phase.id", playing.phase.id - 1],
    [playing, "phase.id", "2"],
    [playing, "phase.name", 5],
    [playing, "phase.name", undefined],
    [playing, "phase.totalMs", "10000"],
    [playing, "phase.totalMs", -1],
    [playing, "phase.remainingMs", -1],
    [playing, "phase.remainingMs", "9000"],
    [playing, "phase.remainingMs", undefined],
    [playing, "phase.minMs", null],
    [playing, "phase.minMs", -1],
    [playing, "phase.elapsedMs", null],
    [playing, "phase.elapsedMs", "1000"],
    [playing, "phase.awaitsNarration", 1],
    [playing, "phase.awaitsNarration", undefined],
    [playing, "phase.silentMs", "none"],
    [playing, "phase.silentMs", undefined],
    [playing, "phase.narration", "loud"],
    [playing, "phase.narration", undefined],
    [playing, "phase.say", undefined],
    [playing, "phase.say", "quiz/intro"],
    [playing, "phase.say", { role: "singer", lines: [] }],
    [playing, "phase.say", { role: "narrator", lines: "quiz/intro" }],
    [playing, "phase.say", { role: "narrator", lines: [5] }],
    [between, "show", null],
    [between, "show.index", 2],
    [between, "mode", {}],
    [between, "phase", {}],
    [between, "mode", undefined],
    [between, "stage", "playing"],
  ];
  for (const [state, path, value] of cases) {
    const text = JSON.stringify(withValue(state, path, value));
    assertEqual(loadState(text, MODES), null, path + " = " + JSON.stringify(value));
  }
  // A phase that waits for a clip always has a timer.
  const endless = withValue(withValue(inIntro(), "phase.totalMs", null), "phase.remainingMs", null);
  assertEqual(loadState(JSON.stringify(endless), MODES), null);
});

test("loadState gives null when a view of the mode throws", () => {
  // The engine cannot check the data of a mode. The views of the mode read the data.
  const fragile = { ...quiz, id: "fragile", hostView: (data) => ({ count: data.answers.length }) };
  const state = run(lobby(2), [fragile], show(["fragile"])).state;
  assert(loadState(saveState(state), [fragile]) !== null);
  assertEqual(loadState(JSON.stringify(withValue(state, "mode.data", { index: 0 })), [fragile]), null);
  const shy = { ...quiz, id: "shy", seatView: (data, ctx, seat) => ({ mine: data.answers[seat.id].length }) };
  const other = run(lobby(2), [shy], show(["shy"])).state;
  assertEqual(loadState(saveState(other), [shy]), null, "the seat view of the first seat throws");
});

test("loadState refuses mode data of a different version and a mode that the list does not have", () => {
  const text = saveState(inInput());
  assert(loadState(text, MODES) !== null);
  assertEqual(loadState(text, [{ ...quiz, version: 4 }, trio, stuck]), null);
  assertEqual(loadState(text, [{ ...quiz, version: undefined }, trio, stuck]), null);
  assertEqual(loadState(text, [trio, stuck]), null);
  assertEqual(loadState(text, []), null);
  // A mode without a version has the version 0.
  const plain = { ...quiz, id: "plain", version: undefined };
  const state = run(lobby(2), [plain], show(["plain"])).state;
  assertEqual(state.mode.version, 0);
  assert(loadState(saveState(state), [plain]) !== null);
  // Between two modes, the state has no mode data. The version of the next mode can be different.
  const between = saveState(playMode(inIntro(3, ["quiz", "trio"]), {}));
  assert(loadState(between, [{ ...quiz, version: 9 }, { ...trio, version: 9 }]) !== null);
});

test("loadState makes a tone that the engine does not know the tone for all ages", () => {
  for (const tone of ["adult", "", 5, null, undefined, "FAMILY"]) {
    const loaded = loadState(JSON.stringify(withValue(inInput(), "tone", tone)), MODES);
    assertEqual(loaded.tone, "family", String(tone));
  }
  for (const tone of ["family", "cheeky", "rated"]) {
    assertEqual(loadState(JSON.stringify(withValue(lobby(2), "tone", tone)), MODES).tone, tone);
  }
  // The views then show the title of a mode for all ages.
  const all = [quiz, crude];
  const state = run(lobby(2), all, { type: "setTone", tone: "rated" }, show(["crude"])).state;
  const loaded = loadState(JSON.stringify(withValue(state, "tone", "adult")), all);
  assertEqual(hostView(loaded, all).mode.title, "Polite Name");
});

test("loadState does not copy a field that the engine does not know", () => {
  const state = inInput();
  const extra = JSON.parse(saveState(state));
  extra.other = "x";
  extra.seats[0].other = "x";
  extra.show.other = "x";
  extra.phase.other = "x";
  extra.mode.other = "x";
  extra.connected = true;
  const loaded = loadState(JSON.stringify(extra), MODES);
  assertEqual(loaded, loadState(saveState(state), MODES));
});
