// Tests of the mode "Rapid Fire".
import { assert, assertEqual, test } from "../harness.js";
import { deepFreeze, join, ofType, scores } from "../helpers.js";
import {
  MODES,
  clipEnded,
  finishQuestion,
  intent,
  makeItems,
  openInput,
  playInput,
  rightOption,
  send,
  startGame,
  tick,
  wrongOption,
} from "../rapid-fire-tools.js";
import { createGame, hostView, loadState, reduce, saveState, seatView } from "../../site/js/game/engine.js";
import { INPUT_MS, QUESTIONS, REVEAL_MIN_MS, WEDGES, WHEEL_MS, mode } from "../../site/js/game/modes/rapid-fire.js";
import { REVEAL_MAX_MS, readTimeMs } from "../../site/js/game/phases.js";
import { weighted } from "../../site/js/game/scoring.js";

/** Gives the positions of the wedges of one kind. */
function wedgesOf(kind) {
  return WEDGES.map((wedge, position) => (wedge.kind === kind ? position : -1)).filter((position) => position >= 0);
}

/** Makes a random function that gives these numbers one after the other. */
function sequence(numbers) {
  let position = 0;
  return () => {
    assert(position < numbers.length, "the mode asked for more random numbers than the test gave");
    return numbers[position++];
  };
}

/** Makes a seat for a direct call to the mode. */
function seat(id, score, connected = true) {
  return { id, name: id, avatar: "av-" + id, score, connected };
}

/**
 * Ends the reveal directly in the mode, then runs the automatic wheel through to scores.
 * @returns {{ wheel: any, points: Object<string, number>, changes: Object<string, number>, says: any[] }}
 */
function spinWheel({ wedge, seats, pending, spinnerId = "s1", weight = 1, random = [] }) {
  const data = deepFreeze({
    index: 0,
    options: ["Right 1", "Wrong 1 a", "Wrong 1 b", "Wrong 1 c"],
    correct: 0,
    answers: {},
    streaks: {},
    result: { points: pending, streaks: {}, spinnerId },
    wheel: null,
    changes: null,
  });
  const ctx = (name, numbers) =>
    deepFreeze({
      seats,
      tone: "family",
      length: "full",
      items: makeItems(10),
      phase: { id: 5, name, totalMs: 8000, remainingMs: 8000, minMs: 0, elapsedMs: 0, awaitsNarration: false, silentMs: null, narration: null, say: null },
      leadId: null,
      weight,
      random: sequence(numbers),
    });
  const spun = mode.step(data, { type: "phaseEnd", reason: "timer" }, ctx("reveal", [(wedge + 0.5) / WEDGES.length, ...random]));
  assertEqual(spun.phase, { name: "wheel", timerMs: WHEEL_MS });
  assertEqual(spun.points, undefined, "the players get no points before the scores phase");
  const given = mode.step(deepFreeze(spun.data), { type: "phaseEnd", reason: "timer" }, ctx("wheel", []));
  assertEqual(given.phase.name, "scores");
  return { wheel: spun.data.wheel, points: given.points, changes: given.data.changes, says: ofType(given.effects, "say") };
}

/** Plays one question from the "reading" phase and gives the state in the "reveal" phase. */
function toReveal(state, plan) {
  return playInput(openInput(state), plan);
}

// The numbers of the rules --------------------------------------------------------------------

test("the mode has the numbers of the rules", () => {
  assertEqual(mode.id, "rapid-fire");
  assertEqual(mode.title, "Rapid Fire");
  assertEqual(mode.minPlayers, 2);
  assertEqual(mode.pack, "trivia");
  assertEqual(mode.itemCount("full"), 10);
  assertEqual(mode.itemCount("short"), 6);
  assertEqual(QUESTIONS, { full: 10, short: 6 });
  assertEqual(INPUT_MS, 12000);
  assertEqual(WHEEL_MS, 6000);
});

test("the wheel has the 12 wedges of the rules", () => {
  assertEqual(WEDGES.length, 12);
  const plus = wedgesOf("plus").map((position) => WEDGES[position].value).sort((a, b) => a - b);
  assertEqual(plus, [100, 200, 200, 300, 400, 500]);
  assertEqual(wedgesOf("double").length, 1);
  assertEqual(wedgesOf("steal").map((position) => WEDGES[position].value), [200]);
  assertEqual(wedgesOf("share").map((position) => WEDGES[position].value), [100, 100]);
  assertEqual(wedgesOf("whiff").length, 2);
});

test("the list of modes has Rapid Fire", () => {
  assert(MODES.includes(mode));
});

// Phases --------------------------------------------------------------------------------------

test("the mode starts with the intro and then reads the first question", () => {
  let state = startGame(3);
  assertEqual(state.phase.name, "intro");
  assertEqual(state.phase.say, { role: "announcer", lines: ["rapid-fire/intro"] });
  assertEqual(state.phase.silentMs, 4000);
  assertEqual(mode.currentItem(state.mode.data, { items: state.mode.items }), null);
  const result = reduce(state, clipEnded(state), MODES);
  state = result.state;
  assertEqual(state.phase.name, "reading");
  assertEqual(result.effects, [{ type: "say", role: "narrator", lines: ["trivia/t1/q"], phaseId: state.phase.id }]);
  assertEqual(state.phase.silentMs, readTimeMs("What is the right answer of question 1?"));
  assertEqual(mode.currentItem(state.mode.data, { items: state.mode.items }).id, "t1");
});

test("without clips, the intro takes 4 seconds and the reading takes the read time", () => {
  let state = startGame(3);
  state = send(state, [{ type: "narrationDone", phaseId: state.phase.id, played: false }, tick(3999)]);
  assertEqual(state.phase.name, "intro");
  state = send(state, [tick(1)]);
  assertEqual(state.phase.name, "reading");
  const readMs = 2000 + 60 * "What is the right answer of question 1?".length;
  state = send(state, [{ type: "narrationDone", phaseId: state.phase.id, played: false }, tick(readMs - 1)]);
  assertEqual(state.phase.name, "reading");
  state = send(state, [tick(1)]);
  assertEqual(state.phase.name, "input");
  assertEqual([state.phase.totalMs, state.phase.remainingMs], [12000, 12000]);
});

test("the mode shuffles the four options with the saved random source", () => {
  const seen = new Set();
  for (let seed = 1; seed <= 40; seed++) {
    const state = openInput(startGame(2, { seed }));
    const item = state.mode.items[0];
    const data = state.mode.data;
    assertEqual(data.options.slice().sort(), [item.a, ...item.w].sort());
    assertEqual(data.options[data.correct], item.a);
    seen.add(data.correct);
    assertEqual(openInput(startGame(2, { seed })).mode.data.options, data.options);
  }
  assertEqual([...seen].sort(), [0, 1, 2, 3]);
});

test("the options have a new order for each question", () => {
  let state = startGame(2, { seed: 7 });
  const positions = [];
  while (state.stage === "playing") {
    state = toReveal(state, {});
    positions.push(rightOption(state));
    state = finishQuestion(state);
  }
  assertEqual(positions.length, 10);
  assert(new Set(positions).size > 1, "positions " + positions.join());
});

test("the reveal phase caps silent read time and long narration at 9 seconds", () => {
  const longFact = "This is a much longer fact about the answer. ".repeat(5).trim();
  const item = { ...makeItems(1)[0], fact: longFact };
  assert(readTimeMs(item.a + " " + item.fact) > REVEAL_MAX_MS);
  const started = send(createGame("ROOM", 1), [
    join(1),
    join(2),
    { type: "startShow", modes: ["rapid-fire"], length: "short", lastIsFull: false, items: { "rapid-fire": [item] } },
  ]);
  const reveal = toReveal(started, { s1: { atMs: 3000, right: true } });
  assertEqual(reveal.phase.name, "reveal");
  assertEqual(reveal.phase.totalMs, REVEAL_MAX_MS);
  assertEqual(reveal.phase.remainingMs, REVEAL_MAX_MS);
  assertEqual(reveal.phase.minMs, REVEAL_MIN_MS);
  assertEqual(reveal.phase.silentMs, REVEAL_MAX_MS);

  // Silent read time ends cleanly at REVEAL_MAX_MS without stopping voice.
  const silentWait = send(reveal, [{ type: "narrationDone", phaseId: reveal.phase.id, played: false }, tick(REVEAL_MAX_MS - 1)]);
  assertEqual(silentWait.phase.name, "reveal");
  const silentEnd = reduce(silentWait, tick(1), MODES);
  assertEqual(silentEnd.state.phase.name, "wheel");
  assertEqual(ofType(silentEnd.effects, "stopVoice"), []);

  // Unfinished narration times out at REVEAL_MAX_MS, stops voice and advances.
  const almost = send(reveal, [tick(REVEAL_MAX_MS - 1)]);
  assertEqual([almost.phase.name, almost.phase.remainingMs], ["reveal", 1]);
  const capped = reduce(almost, tick(1), MODES);
  assertEqual(capped.state.phase.name, "wheel");
  assertEqual(ofType(capped.effects, "stopVoice"), [{ type: "stopVoice" }]);
});

// Answers and points --------------------------------------------------------------------------

test("a correct answer gets speed points and a wrong answer gets 0", () => {
  let state = toReveal(startGame(4), {
    s1: { atMs: 3000, right: true },
    s2: { atMs: 9000, right: true },
    s3: { atMs: 1000, right: false },
  });
  assertEqual(state.phase.name, "reveal");
  // 1000 x (0.5 + 0.5 x 9000 / 12000) = 875, and 1000 x (0.5 + 0.5 x 3000 / 12000) = 625.
  assertEqual(state.mode.data.result.points, { s1: 880, s2: 630 });
  assertEqual(scores(state), { s1: 0, s2: 0, s3: 0, s4: 0 }, "the players get the points in the scores phase");
});

test("an answer at the start gets 1000 and an answer at the end gets 500", () => {
  const state = toReveal(startGame(2), { s1: { atMs: 0, right: true }, s2: { atMs: 11999, right: true } });
  assertEqual(state.mode.data.result.points, { s1: 1000, s2: 500 });
});

test("the first answer counts", () => {
  let state = openInput(startGame(3));
  state = send(state, [tick(2000), intent(state, "s1", "answer", wrongOption(state))]);
  const first = state.mode.data.answers.s1;
  const again = send(state, [tick(1000), intent(state, "s1", "answer", rightOption(state))]);
  assertEqual(again.mode.data.answers.s1, first);
  const same = reduce(state, intent(state, "s1", "answer", rightOption(state)), MODES);
  assert(same.state === state);
});

test("the mode ignores an answer that is not an option", () => {
  const state = openInput(startGame(3));
  for (const value of [-1, 4, 1.5, "0", null, undefined, [0], { option: 0 }, NaN]) {
    assert(reduce(state, intent(state, "s1", "answer", value), MODES).state === state, String(value));
  }
  assert(reduce(state, intent(state, "s1", "spin", null), MODES).state === state);
});

test("the mode takes an answer only in the input phase", () => {
  let state = startGame(3);
  assert(reduce(state, intent(state, "s1", "answer", 0), MODES).state === state);
  state = send(state, [clipEnded(state)]);
  assertEqual(state.phase.name, "reading");
  assert(reduce(state, intent(state, "s1", "answer", 0), MODES).state === state);
  state = toReveal(state, {});
  assert(reduce(state, intent(state, "s1", "answer", 0), MODES).state === state);
});

test("when all connected seats have answered, the input phase ends after 1 more second", () => {
  let state = openInput(startGame(3));
  state = send(state, [tick(2000), intent(state, "s1", "answer", 0), intent(state, "s2", "answer", 1)]);
  assertEqual(state.phase.remainingMs, 10000);
  state = send(state, [intent(state, "s3", "answer", 2)]);
  assertEqual(state.phase.remainingMs, 1000);
  state = send(state, [tick(999)]);
  assertEqual(state.phase.name, "input");
  state = send(state, [tick(1)]);
  assertEqual(state.phase.name, "reveal");
});

test("the input phase does not wait for an away seat", () => {
  let state = openInput(startGame(3));
  state = send(state, [intent(state, "s1", "answer", 0), intent(state, "s2", "answer", 1)]);
  assertEqual(state.phase.remainingMs, 12000);
  state = send(state, [{ type: "seatStatus", seatId: "s3", connected: false }]);
  assertEqual(state.phase.remainingMs, 1000);
});

test("an away seat gets 0 points and its streak ends", () => {
  let state = startGame(2);
  for (let count = 0; count < 2; count++) {
    state = finishQuestion(toReveal(state, { s1: { atMs: 3000, right: true }, s2: { atMs: 3000, right: true } }));
  }
  assertEqual(state.mode.data.streaks, { s1: 2, s2: 2 });
  state = send(state, [{ type: "seatStatus", seatId: "s2", connected: false }]);
  state = toReveal(state, { s1: { atMs: 3000, right: true } });
  assertEqual(state.mode.data.result.points, { s1: 980 });
  assertEqual(state.mode.data.result.streaks, { s1: 3, s2: 0 });
});

test("the time of an answer comes from the full timer", () => {
  let state = openInput(startGame(3));
  state = send(state, [{ type: "seatStatus", seatId: "s3", connected: false }]);
  state = send(state, [tick(3000), intent(state, "s1", "answer", rightOption(state)), intent(state, "s2", "answer", rightOption(state))]);
  assertEqual(state.phase.remainingMs, 1000);
  // The away seat comes back and answers in the last second. Its time is 3.5 seconds, not 11.5.
  state = send(state, [tick(500), { type: "seatStatus", seatId: "s3", connected: true }]);
  state = send(state, [intent(state, "s3", "answer", rightOption(state))]);
  assertEqual(state.mode.data.answers.s3.leftMs, 8500);
});

// The streak ----------------------------------------------------------------------------------

test("from the third correct answer in a row, each correct answer gets 100 more", () => {
  let state = startGame(2);
  const s1 = [];
  const s2 = [];
  // The second seat is wrong in the third question, so its streak starts again.
  const rightOfSecond = [true, true, false, true, true, true];
  for (const right of rightOfSecond) {
    state = toReveal(state, { s1: { atMs: 3000, right: true }, s2: { atMs: 6000, right } });
    s1.push(state.mode.data.result.points.s1 || 0);
    s2.push(state.mode.data.result.points.s2 || 0);
    state = finishQuestion(state);
  }
  assertEqual(s1, [880, 880, 980, 980, 980, 980]);
  assertEqual(s2, [750, 750, 0, 750, 750, 850]);
  assertEqual(state.mode.data.streaks, { s1: 6, s2: 3 });
});

test("a question without an answer ends the streak", () => {
  let state = startGame(2);
  for (let count = 0; count < 2; count++) state = finishQuestion(toReveal(state, { s1: { atMs: 3000, right: true } }));
  state = finishQuestion(toReveal(state, {}));
  assertEqual(state.mode.data.streaks.s1, 0);
});

// The wheel -----------------------------------------------------------------------------------

test("the wheel starts automatically for the fastest correct player as the reveal ends", () => {
  let state = toReveal(startGame(3), {
    s1: { atMs: 5000, right: true },
    s2: { atMs: 4000, right: true },
    s3: { atMs: 1000, right: false },
  });
  assertEqual(state.mode.data.result.spinnerId, "s2");
  const result = reduce(send(state, [tick(REVEAL_MIN_MS)]), clipEnded(state), MODES);
  const nextId = state.phase.id + 1;
  state = result.state;
  assertEqual([state.phase.name, state.phase.id, state.phase.remainingMs, state.phase.totalMs], ["wheel", nextId, WHEEL_MS, WHEEL_MS]);
  assertEqual(state.mode.data.wheel.spinnerId, "s2");
  assertEqual(ofType(result.effects, "sfx"), [{ type: "sfx", name: "wheel" }]);
});

test("with equal times, the answer that the host got first is the fastest", () => {
  let state = openInput(startGame(3));
  state = send(state, [tick(4000)]);
  state = send(state, [
    intent(state, "s3", "answer", rightOption(state)),
    intent(state, "s1", "answer", rightOption(state)),
    intent(state, "s2", "answer", rightOption(state)),
  ]);
  state = send(state, [tick(1000)]);
  assertEqual(state.mode.data.result.spinnerId, "s3");
});

test("there is no spin when nobody is right", () => {
  let state = toReveal(startGame(3), { s1: { atMs: 1000, right: false }, s2: { atMs: 2000, right: false } });
  assertEqual(state.mode.data.result, { points: {}, streaks: { s1: 0, s2: 0, s3: 0 }, spinnerId: null });
  const result = reduce(send(state, [tick(3000)]), clipEnded(state), MODES);
  assertEqual([result.state.phase.id, result.state.seed], [state.phase.id + 1, state.seed]);
  assertEqual(ofType(result.effects, "sfx"), [{ type: "sfx", name: "scores" }]);
  state = result.state;
  assertEqual(state.phase.name, "scores");
  assertEqual(state.mode.data.wheel, null);
  assertEqual(scores(state), { s1: 0, s2: 0, s3: 0 });
  assertEqual(ofType(result.effects, "say"), [{ type: "say", role: "announcer", lines: ["rapid-fire/nobody"], phaseId: null }]);
  state = send(state, [tick(4000)]);
  assertEqual(state.phase.name, "reading");
  assertEqual(state.mode.data.index, 1);
});

test("stale and duplicate spin intents cannot start, reroll or score the automatic wheel", () => {
  const reveal = toReveal(startGame(3), { s1: { atMs: 3000, right: true }, s2: { atMs: 5000, right: true } });
  const wheel = send(reveal, [tick(REVEAL_MIN_MS), clipEnded(reveal), tick(1200)]);
  const scored = send(wheel, [tick(wheel.phase.remainingMs)]);
  assertEqual([reveal.phase.name, wheel.phase.name, scored.phase.name], ["reveal", "wheel", "scores"]);
  for (const state of [reveal, wheel, scored]) {
    for (const id of ["s1", "s2"]) {
      assertEqual(seatView(state, MODES, id).mode.view.canSpin, false);
      const current = intent(state, id, "spin", null);
      for (const event of [intent(reveal, id, "spin", null), current, current]) {
        const result = reduce(state, event, MODES);
        assert(result.state === state);
        assertEqual(result.effects, []);
      }
    }
  }
});

test("the wheel starts after the full reveal and scores after exactly six seconds", () => {
  let state = toReveal(startGame(2), { s1: { atMs: 3000, right: true } });
  state = send(state, [clipEnded(state), tick(REVEAL_MIN_MS - 1)]);
  assertEqual([state.phase.name, state.mode.data.wheel], ["reveal", null]);
  state = send(state, [tick(1), tick(WHEEL_MS - 1)]);
  assertEqual([state.phase.name, state.phase.remainingMs, scores(state)], ["wheel", 1, { s1: 0, s2: 0 }]);
  state = send(state, [tick(1)]);
  assertEqual(state.phase.name, "scores");
  assert(scores(state).s1 >= 880);
});

test("the game does not wait for a spinner who is away", () => {
  let state = toReveal(startGame(3), { s1: { atMs: 3000, right: true } });
  const away = send(state, [{ type: "seatStatus", seatId: "s1", connected: false }, tick(3000), clipEnded(state)]);
  assertEqual(away.phase.name, "wheel", "the spinner is away at the end of the reveal");
  state = send(state, [tick(3000), clipEnded(state)]);
  assertEqual(away.mode.data.wheel, state.mode.data.wheel);
  const lost = send(state, [tick(1200), { type: "seatStatus", seatId: "s1", connected: false }]);
  assertEqual([lost.phase.name, lost.phase.remainingMs, lost.mode.data.wheel], ["wheel", WHEEL_MS - 1200, state.mode.data.wheel]);
});

test("a spinner who leaves the game gets no wheel", () => {
  let state = toReveal(startGame(3), { s1: { atMs: 3000, right: true }, s2: { atMs: 6000, right: true } });
  const seed = state.seed;
  state = send(state, [{ type: "seatLeft", seatId: "s1" }]);
  assertEqual(state.phase.name, "reveal");
  state = send(state, [tick(REVEAL_MIN_MS), clipEnded(state)]);
  assertEqual([state.phase.name, state.seed], ["scores", seed]);
  assertEqual(state.mode.data.wheel, null);
  assertEqual(scores(state), { s2: 750, s3: 0 });
});

test("a reload mid-wheel keeps the wedge and remaining time and awards it only once", () => {
  const reveal = toReveal(startGame(3, { seed: 2 }), { s1: { atMs: 3000, right: true } });
  const live = send(reveal, [tick(REVEAL_MIN_MS), clipEnded(reveal), tick(2100)]);
  const saved = loadState(saveState(live), MODES);
  assertEqual([saved.paused, saved.held, saved.phase.name, saved.phase.remainingMs], [true, true, "wheel", WHEEL_MS - 2100]);
  assertEqual([saved.phase.id, saved.mode.data.wheel, saved.seed], [live.phase.id, live.mode.data.wheel, live.seed]);
  const resumed = send(saved, [tick(WHEEL_MS), { type: "resume" }, tick(saved.phase.remainingMs - 1)]);
  assertEqual([resumed.phase.name, resumed.phase.remainingMs, scores(resumed)], ["wheel", 1, { s1: 0, s2: 0, s3: 0 }]);
  const scored = send(resumed, [tick(1)]);
  assertEqual([scored.phase.name, scores(scored)], ["scores", scores(send(live, [tick(live.phase.remainingMs)]))]);
  const again = loadState(saveState(scored), MODES);
  const next = send(again, [{ type: "resume" }, tick(again.phase.remainingMs)]);
  assertEqual([next.phase.name, scores(next)], ["reading", scores(scored)]);
});

test("loading the retired spin phase draws once and preserves Share eligibility from the saved room", () => {
  const reveal = toReveal(startGame(3, { seed: 5 }), { s1: { atMs: 3000, right: true } });
  const before = send(reveal, [{ type: "seatStatus", seatId: "s3", connected: false }]);
  const live = send(before, [tick(REVEAL_MIN_MS), clipEnded(before)]);
  assertEqual([WEDGES[live.mode.data.wheel.wedge].kind, live.mode.data.wheel.points], ["share", { s2: 100 }]);
  // Old rooms saved the wait for a phone tap after reveal, before choosing a wedge.
  const old = JSON.parse(saveState(before));
  old.phase = {
    id: ++old.phaseCount, name: "spin", totalMs: 8000, remainingMs: 6400, elapsedMs: 1600,
    minMs: 0, awaitsNarration: false, silentMs: null, narration: null, say: null,
  };
  const stale = intent(old, "s1", "spin", null);
  assert(send(old, [stale]) === old, "only a phase end can advance the retired phase");
  assertEqual(seatView(old, MODES, "s1").mode.view.canSpin, false);
  const migrated = loadState(JSON.stringify(old), MODES);
  assertEqual([migrated.paused, migrated.held, migrated.seats.every((seat) => !seat.connected)], [true, true, true]);
  assertEqual([migrated.phase.name, migrated.phase.id, migrated.phase.remainingMs], ["wheel", old.phase.id + 1, WHEEL_MS]);
  assertEqual([migrated.seed, migrated.mode.data.wheel], [live.seed, live.mode.data.wheel]);
  assertEqual([migrated.mode.data.index, migrated.mode.data.result], [before.mode.data.index, before.mode.data.result]);
  assertEqual(scores(migrated), { s1: 0, s2: 0, s3: 0 });
  const again = loadState(saveState(migrated), MODES);
  assertEqual([again.phase, again.seed, again.mode.data], [migrated.phase, migrated.seed, migrated.mode.data]);
  const resumed = send(again, [{ type: "seatStatus", seatId: "s1", connected: true }, { type: "resume" }]);
  assert(send(resumed, [stale, stale]) === resumed);
  const scored = send(resumed, [tick(WHEEL_MS)]);
  assertEqual([scored.phase.name, scores(scored)], ["scores", { s1: 880, s2: 100, s3: 0 }]);
});

test("the players get the points of the question and of the wheel in the scores phase", () => {
  let state = toReveal(startGame(3), { s1: { atMs: 3000, right: true }, s2: { atMs: 6000, right: true } });
  state = send(state, [tick(3000), clipEnded(state)]);
  assertEqual(scores(state), { s1: 0, s2: 0, s3: 0 });
  const wheel = state.mode.data.wheel;
  state = send(state, [tick(WHEEL_MS)]);
  assertEqual(state.phase.name, "scores");
  const expected = { s1: 880 + (wheel.points.s1 || 0), s2: 750 + (wheel.points.s2 || 0), s3: wheel.points.s3 || 0 };
  assertEqual(scores(state), expected);
  for (const id of ["s1", "s2", "s3"]) assertEqual(state.mode.data.changes[id] || 0, expected[id]);
});

test("each wedge of the wheel is possible and the saved random source selects it", () => {
  const seen = new Set();
  for (let seed = 1; seed <= 120 && seen.size < WEDGES.length; seed++) {
    let state = toReveal(startGame(2, { seed }), { s1: { atMs: 3000, right: true } });
    state = send(state, [tick(3000), clipEnded(state)]);
    seen.add(state.mode.data.wheel.wedge);
  }
  assertEqual(seen.size, WEDGES.length);
});

test("a plus wedge gives its points to the spinner", () => {
  const seats = [seat("s1", 1000), seat("s2", 2000), seat("s3", 500)];
  for (const position of wedgesOf("plus")) {
    const value = WEDGES[position].value;
    const result = spinWheel({ wedge: position, seats, pending: { s1: 880, s2: 630 } });
    assertEqual(result.wheel, { spinnerId: "s1", wedge: position, victimId: null, points: { s1: value } });
    assertEqual(result.points, { s1: 880 + value, s2: 630 });
    assertEqual(result.changes, { s1: 880 + value, s2: 630 });
    assertEqual(result.says, [{ type: "say", role: "announcer", lines: ["rapid-fire/wheel-plus"], phaseId: null }]);
  }
});

test("the double wedge gives the points of the question a second time", () => {
  const seats = [seat("s1", 1000), seat("s2", 2000)];
  const result = spinWheel({ wedge: wedgesOf("double")[0], seats, pending: { s1: 980, s2: 630 } });
  assertEqual(result.wheel.points, { s1: 980 });
  assertEqual(result.points, { s1: 1960, s2: 630 });
  assertEqual(result.says[0].lines, ["rapid-fire/wheel-double"]);
});

test("the steal wedge takes 200 from the leader", () => {
  const seats = [seat("s1", 1000), seat("s2", 3000), seat("s3", 500)];
  const result = spinWheel({ wedge: wedgesOf("steal")[0], seats, pending: { s1: 880, s3: 630 } });
  assertEqual(result.wheel.victimId, "s2");
  assertEqual(result.wheel.points, { s1: 200, s2: -200 });
  assertEqual(result.points, { s1: 1080, s3: 630, s2: -200 });
  assertEqual(result.says[0].lines, ["rapid-fire/wheel-steal"]);
});

test("a spinner who is the leader takes from second place", () => {
  const seats = [seat("s1", 9000), seat("s2", 3000), seat("s3", 500)];
  const result = spinWheel({ wedge: wedgesOf("steal")[0], seats, pending: { s1: 880 } });
  assertEqual(result.wheel.victimId, "s2");
  assertEqual(result.points, { s1: 1080, s2: -200 });
});

test("the leader is the player with the most points after this question", () => {
  const seats = [seat("s1", 0), seat("s2", 1000), seat("s3", 500)];
  const result = spinWheel({ wedge: wedgesOf("steal")[0], seats, pending: { s1: 1000, s3: 880 } });
  assertEqual(result.wheel.victimId, "s3");
  assertEqual(result.points, { s1: 1200, s3: 680 });
});

test("the steal wedge takes at most the points that the leader has", () => {
  const few = spinWheel({ wedge: wedgesOf("steal")[0], seats: [seat("s1", 0), seat("s2", 120), seat("s3", 50)], pending: { s1: 880 } });
  assertEqual(few.wheel.points, { s1: 120, s2: -120 });
  const none = spinWheel({ wedge: wedgesOf("steal")[0], seats: [seat("s1", 0), seat("s2", 0)], pending: { s1: 880 } });
  assertEqual(none.wheel, { spinnerId: "s1", wedge: wedgesOf("steal")[0], victimId: null, points: {} });
  assertEqual(none.points, { s1: 880 });
  const alone = spinWheel({ wedge: wedgesOf("steal")[0], seats: [seat("s1", 0)], pending: { s1: 880 } });
  assertEqual(alone.points, { s1: 880 });
});

test("when two players tie for the lead, the steal wedge selects one of them at random", () => {
  const seats = [seat("s1", 0), seat("s2", 1000), seat("s3", 1000), seat("s4", 10)];
  const first = spinWheel({ wedge: wedgesOf("steal")[0], seats, pending: { s1: 880 }, random: [0.1] });
  assertEqual(first.wheel.victimId, "s2");
  const second = spinWheel({ wedge: wedgesOf("steal")[0], seats, pending: { s1: 880 }, random: [0.9] });
  assertEqual(second.wheel.victimId, "s3");
});

test("a share wedge gives 100 to each other connected player", () => {
  const seats = [seat("s1", 0), seat("s2", 0), seat("s3", 0, false), seat("s4", 700)];
  for (const position of wedgesOf("share")) {
    const result = spinWheel({ wedge: position, seats, pending: { s1: 880, s2: 630 } });
    assertEqual(result.wheel.points, { s2: 100, s4: 100 });
    assertEqual(result.points, { s1: 880, s2: 730, s4: 100 });
    assertEqual(result.says[0].lines, ["rapid-fire/wheel-share"]);
  }
});

test("a whiff wedge gives nothing", () => {
  const seats = [seat("s1", 0), seat("s2", 0)];
  for (const position of wedgesOf("whiff")) {
    const result = spinWheel({ wedge: position, seats, pending: { s1: 880, s2: 630 } });
    assertEqual(result.wheel.points, {});
    assertEqual(result.points, { s1: 880, s2: 630 });
    assertEqual(result.says[0].lines, ["rapid-fire/wheel-whiff"]);
  }
});

test("the wheel uses the weight of the mode", () => {
  const seats = [seat("s1", 0), seat("s2", 150), seat("s3", 0)];
  const steal = spinWheel({ wedge: wedgesOf("steal")[0], seats, pending: { s1: 880 }, weight: 1.5 });
  // The leader has 150 points. That is 100 points before the weight.
  assertEqual(steal.changes, { s1: 1470, s2: -150 });
  const plus = spinWheel({ wedge: 0, seats, pending: { s1: 880, s3: 630 }, weight: 1.5 });
  assertEqual(plus.changes, { s1: 1470, s3: 945 });
});

// Skip ----------------------------------------------------------------------------------------

test("a skip in the intro starts the first question", () => {
  const result = reduce(startGame(2), { type: "skipQuestion" }, MODES);
  assertEqual(result.state.phase.name, "reading");
  assertEqual(result.state.mode.data.index, 0);
  assertEqual(ofType(result.effects, "flagItem"), []);
});

test("a skip before the scores phase gives no points and does not change a streak", () => {
  const plan = { s1: { atMs: 3000, right: true }, s2: { atMs: 6000, right: true } };
  let start = startGame(2);
  for (let count = 0; count < 2; count++) start = finishQuestion(toReveal(start, plan));
  const before = scores(start);
  assertEqual(start.mode.data.streaks, { s1: 2, s2: 2 });

  const reading = start;
  const input = openInput(start);
  const reveal = toReveal(start, plan);
  const wheel = send(reveal, [tick(REVEAL_MIN_MS), clipEnded(reveal)]);
  const phases = [reading, input, reveal, wheel];
  assertEqual(phases.map((state) => state.phase.name), ["reading", "input", "reveal", "wheel"]);

  for (const state of phases) {
    const result = reduce(state, { type: "skipQuestion" }, MODES);
    const next = result.state;
    assertEqual(next.phase.name, "reading", "after a skip in " + state.phase.name);
    assertEqual(next.mode.data.index, 3);
    assertEqual(scores(next), before);
    assert(!ofType(result.effects, "sfx").some((effect) => effect.name === "wheel"));
    assertEqual(next.mode.data.streaks, { s1: 2, s2: 2 });
    assertEqual([next.mode.data.result, next.mode.data.wheel, next.mode.data.changes], [null, null, null]);
    assertEqual(ofType(result.effects, "flagItem"), [
      { type: "flagItem", modeId: "rapid-fire", pack: "trivia", itemId: "t3", reason: "skip" },
    ]);
    // The next correct answer is the third in a row.
    assertEqual(toReveal(next, plan).mode.data.result.points.s1, 980);
  }
});

test("a skip in the scores phase keeps the points and records no item", () => {
  let state = toReveal(startGame(2), { s1: { atMs: 3000, right: true } });
  state = send(state, [tick(3000), clipEnded(state)]);
  state = send(state, [tick(WHEEL_MS)]);
  assertEqual(state.phase.name, "scores");
  const before = scores(state);
  assert(before.s1 >= 880);
  // The host can flag the question in the "scores" phase.
  const flagged = reduce(state, { type: "flagItem" }, MODES);
  assertEqual(flagged.effects, [{ type: "flagItem", modeId: "rapid-fire", pack: "trivia", itemId: "t1", reason: "flag" }]);
  const result = reduce(state, { type: "skipQuestion" }, MODES);
  assertEqual(ofType(result.effects, "flagItem"), [], "the question is complete, so the skip is not a flag");
  state = result.state;
  assertEqual(state.phase.name, "reading");
  assertEqual(state.mode.data.index, 1);
  assertEqual(scores(state), before);
});

test("a skip of the last question ends the mode", () => {
  let state = startGame(2, { questions: 1 });
  state = send(openInput(state), [{ type: "skipQuestion" }]);
  assertEqual(state.stage, "final");
});

test("the host can flag the question without a skip", () => {
  const state = openInput(startGame(2));
  const result = reduce(state, { type: "flagItem" }, MODES);
  assert(result.state === state);
  assertEqual(result.effects, [{ type: "flagItem", modeId: "rapid-fire", pack: "trivia", itemId: "t1", reason: "flag" }]);
});

// Views ---------------------------------------------------------------------------------------

test("the views show the question in the reading phase and the options from the input phase", () => {
  let state = send(startGame(3), []);
  assertEqual(hostView(state, MODES).mode.view.question, null);
  state = send(state, [clipEnded(state)]);
  const reading = hostView(state, MODES).mode.view;
  assertEqual([reading.number, reading.count], [1, 10]);
  assertEqual(reading.question, "What is the right answer of question 1?");
  assertEqual(reading.options, null);
  assertEqual(seatView(state, MODES, "s1").mode.view.options, null);
  state = openInput(state);
  assertEqual(hostView(state, MODES).mode.view.options, state.mode.data.options);
  assertEqual(seatView(state, MODES, "s1").mode.view.options, state.mode.data.options);
});

test("no view shows the right answer before the reveal", () => {
  let state = openInput(startGame(3));
  state = send(state, [tick(1000), intent(state, "s2", "answer", rightOption(state))]);
  const host = hostView(state, MODES).mode.view;
  assertEqual([host.correct, host.picks, host.points, host.fact, host.spinnerId, host.wheel, host.changes], [null, null, null, null, null, null, null]);
  assertEqual(host.answered, ["s2"]);
  for (const id of ["s1", "s2", "s3"]) {
    const view = seatView(state, MODES, id).mode.view;
    assertEqual([view.correct, view.points, view.wheel, view.change], [null, null, null, null]);
    assertEqual(view.isSpinner, false);
  }
  // The text of a view has the position of the right answer in no form.
  const item = state.mode.items[0];
  const text = JSON.stringify(seatView(state, MODES, "s1").mode.view).replace(JSON.stringify(state.mode.data.options), "");
  assert(!text.includes(item.a), "the right answer is in the view a second time");
  assert(!text.includes(item.fact), "the fact is in the view before the reveal");
});

test("a seat view does not show the answer of a different seat", () => {
  const state = openInput(startGame(3));
  const first = send(state, [intent(state, "s2", "answer", 0)]);
  const second = send(state, [intent(state, "s2", "answer", 3)]);
  assertEqual(seatView(first, MODES, "s1"), seatView(second, MODES, "s1"));
  assertEqual(seatView(first, MODES, "s3"), seatView(second, MODES, "s3"));
  assertEqual(seatView(first, MODES, "s2").mode.view.answer, 0);
  assertEqual(seatView(second, MODES, "s2").mode.view.answer, 3);
  assertEqual(seatView(first, MODES, "s1").mode.view.answer, null);
});

test("the views show the result from the reveal phase", () => {
  let state = toReveal(startGame(3), { s1: { atMs: 3000, right: true }, s2: { atMs: 6000, right: false } });
  const correct = rightOption(state);
  const host = hostView(state, MODES).mode.view;
  assertEqual(host.correct, correct);
  assertEqual(host.picks, { s1: correct, s2: wrongOption(state) });
  assertEqual(host.points, { s1: 880 });
  assertEqual(host.streaks, { s1: 1, s2: 0, s3: 0 });
  assertEqual(host.spinnerId, "s1");
  assertEqual(host.fact, "This is a fact about answer 1.");
  assertEqual(host.wheel, null);
  const mine = seatView(state, MODES, "s1").mode.view;
  assertEqual([mine.correct, mine.answer, mine.points, mine.streak, mine.isSpinner, mine.canSpin], [correct, correct, 880, 1, true, false]);
  const other = seatView(state, MODES, "s2").mode.view;
  assertEqual([other.correct, other.answer, other.points, other.streak, other.isSpinner], [correct, wrongOption(state), 0, 0, false]);
});

test("the big screen shows the wedge in the wheel phase and the phones show it in the scores phase", () => {
  let state = toReveal(startGame(3), { s1: { atMs: 3000, right: true } });
  state = send(state, [tick(3000), clipEnded(state)]);
  const wheel = state.mode.data.wheel;
  const host = hostView(state, MODES).mode.view;
  assertEqual(host.wedges, WEDGES);
  assertEqual(host.wheel.wedge, wheel.wedge);
  assertEqual(host.wheel.kind, WEDGES[wheel.wedge].kind);
  assertEqual(host.changes, null);
  assertEqual(seatView(state, MODES, "s1").mode.view.wheel, null);
  state = send(state, [tick(WHEEL_MS)]);
  const mine = seatView(state, MODES, "s1").mode.view;
  assertEqual(mine.wheel, { spinnerId: "s1", kind: WEDGES[wheel.wedge].kind, value: WEDGES[wheel.wedge].value, points: wheel.points.s1 || 0 });
  assertEqual(mine.change, 880 + (wheel.points.s1 || 0));
  assertEqual(hostView(state, MODES).mode.view.changes, state.mode.data.changes);
});

// Full games ----------------------------------------------------------------------------------

test("a full game of 10 questions goes through all phases to the final stage", () => {
  let state = startGame(3, { seed: 2024 });
  const earned = { s1: 0, s2: 0, s3: 0 };
  const names = [];
  let lastPhaseId = state.phase.id;
  const watch = (current) => {
    names.push(current.phase.name);
    assertEqual(current.phase.id, lastPhaseId + 1, "each new phase has the next id");
    lastPhaseId = current.phase.id;
    if (current.phase.name === "scores") {
      for (const id of Object.keys(earned)) earned[id] += current.mode.data.changes[id] || 0;
      assertEqual(scores(current), earned);
    }
    assert(current.seats.every((one) => one.score >= 0 && Number.isInteger(one.score)));
  };
  for (let question = 0; question < 10; question++) {
    assertEqual(state.mode.data.index, question - 1 + (state.phase.name === "intro" ? 0 : 1));
    if (state.phase.name === "intro") {
      state = send(state, [clipEnded(state)]);
      watch(state);
    }
    state = send(state, [clipEnded(state)]);
    watch(state);
    // The first seat is always right. The second seat is right in each second question.
    // The third seat is always wrong.
    state = playInput(state, {
      s1: { atMs: 3000, right: true },
      s2: { atMs: 2000 + 500 * question, right: question % 2 === 0 },
      s3: { atMs: 1000, right: false },
    });
    watch(state);
    state = finishQuestion(state, watch);
    if (state.stage === "playing") watch(state);
  }
  assertEqual(state.stage, "final");
  assertEqual(state.mode, null);
  assertEqual(scores(state), earned);
  assert(earned.s1 > earned.s2 && earned.s2 > earned.s3, JSON.stringify(earned));
  assertEqual(names.filter((name) => name === "reading").length, 10);
  assertEqual(names.filter((name) => name === "input").length, 10);
  assertEqual(names.filter((name) => name === "scores").length, 10);
  assertEqual(names.filter((name) => name === "wheel").length, 10);
});

test("a short game has 6 questions", () => {
  let state = startGame(2, { length: "short" });
  assertEqual(state.mode.items.length, 6);
  let count = 0;
  while (state.stage === "playing") {
    state = finishQuestion(toReveal(state, {}));
    count += 1;
  }
  assertEqual(count, 6);
  assertEqual(state.stage, "final");
});

test("a game without items ends immediately", () => {
  assertEqual(startGame(2, { questions: 0 }).stage, "final");
});

test("the same seed gives the same game", () => {
  const play = (seed) => {
    let state = startGame(3, { seed });
    while (state.stage === "playing") {
      state = finishQuestion(toReveal(state, { s1: { atMs: 3000, right: true }, s2: { atMs: 5000, right: true } }));
    }
    return state;
  };
  assertEqual(play(5), play(5));
  assert(JSON.stringify(play(5)) !== JSON.stringify(play(6)));
});

test("in the last mode of a show, the points of Rapid Fire count 1.5 times", () => {
  const warmUp = { ...mode, id: "warm-up" };
  const both = [warmUp, mode];
  let state = send(createGame("ROOM", 3), [join(1), join(2)]);
  const start = {
    type: "startShow",
    modes: ["warm-up", "rapid-fire"],
    length: "short",
    lastIsFull: true,
    items: { "warm-up": makeItems(6), "rapid-fire": makeItems(10) },
  };
  state = reduce(state, start, both).state;
  state = reduce(state, { type: "skipMode" }, both).state;
  const last = reduce(state, { type: "nextMode" }, both);
  state = last.state;
  assertEqual([state.mode.id, state.mode.weight, state.mode.length, state.mode.items.length], ["rapid-fire", 1.5, "full", 10]);
  assertEqual(ofType(last.effects, "say"), [
    { type: "say", role: "announcer", lines: ["show/last-mode", "rapid-fire/intro"], phaseId: state.phase.id },
  ]);
  state = toReveal(state, { s1: { atMs: 3000, right: true } });
  assertEqual(state.mode.data.result.points, { s1: 880 });
  assertEqual(hostView(state, both).mode.view.points, { s1: 1320 });
  assertEqual(seatView(state, both, "s1").mode.view.points, 1320);
  state = send(state, [tick(3000), clipEnded(state)]);
  const wheel = state.mode.data.wheel.points;
  state = send(state, [tick(WHEEL_MS)]);
  assertEqual(scores(state), { s1: weighted(880 + (wheel.s1 || 0), 1.5), s2: weighted(wheel.s2 || 0, 1.5) });
});
