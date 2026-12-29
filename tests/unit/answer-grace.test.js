// The phones lock at zero. The host gives a pick already on its way one second to arrive.
import { assert, assertEqual, test } from "../harness.js";
import { join, ofType, run, scores } from "../helpers.js";
import { intent, makeItems, tick } from "../rapid-fire-tools.js";
import { World } from "../session-tools.js";
import { createGame, hostView, loadState, saveState, seatView } from "../../site/js/game/engine.js";
import { modes } from "../../site/js/game/modes/index.js";

const longTick = tick(120000);
const item = { id: "first", tone: "family" };
const packs = {
  "rapid-fire": makeItems(2),
  "music-year": [{ ...item, year: 1993, title: "One", twoPicks: true, songOptions: ["One", "Two", "Three", "Four"], songCorrect: 0 }],
  draw: [{ ...item, words: ["cat", "star", "sun", "cloud", "tree", "rain"] }],
  bluff: [{ ...item, prompt: "City?", truth: "Paris", lies: ["Rome", "Berlin", "Boston", "Cairo", "Lima"] }],
  "open-book": [{ ...item, prompt: "A hobby?", decoys: ["Reading", "Drawing", "Writing"] }],
};

function show(id = "rapid-fire") {
  return { type: "startShow", modes: [id], length: "short", lastIsFull: false, answerGrace: true, items: packs };
}

function send(state, ...events) {
  return run(state, modes, ...events).state;
}

function start(event = show()) {
  return send(createGame("TIME", 916), join(1), join(2), join(3), event);
}

function toInput(event = show()) {
  const state = send(start(event), longTick, longTick);
  assertEqual(state.phase.name, "input");
  return state;
}

function host(state) {
  return hostView(state, modes);
}

function phone(state, seatId = "s1") {
  return seatView(state, modes, seatId);
}

function checkLock(state, phaseId) {
  for (const view of [host(state), phone(state), phone(state, "s2")]) {
    assertEqual([view.phase.id, view.phase.remainingMs, view.phase.locked], [phaseId, 0, true]);
    assert(!("graceMs" in view.phase));
  }
}

test("a late first answer counts at 999 ms past zero, with no early reveal and no repeated expiry", () => {
  let state = toInput();
  const id = state.phase.id;
  const right = state.mode.data.correct;
  state = send(state, tick(state.phase.remainingMs - 1));
  assertEqual([host(state).phase.remainingMs, phone(state).phase.locked], [1, undefined]);
  state = send(state, tick(1));
  checkLock(state, id);
  state = send(state, tick(0), tick(999), intent(state, "s1", "answer", right));
  checkLock(state, id);
  assertEqual([phone(state).mode.view.answer, phone(state, "s2").mode.view.answer], [right, null]);
  assertEqual([host(state).mode.view.correct, phone(state).mode.view.correct, scores(state).s1], [null, null, 0]);
  const stale = intent(state, "s2", "answer", right);
  const result = run(state, modes, tick(1), tick(0), stale);
  state = result.state;
  assertEqual([state.phase.id, state.phase.name, host(state).phase.locked], [id + 1, "reveal", undefined]);
  assertEqual(ofType(result.effects, "sfx"), [{ type: "sfx", name: "reveal" }]);
  assertEqual(host(state).mode.view.correct, right);
  assert(phone(state).mode.view.points > 0 && phone(state, "s2").mode.view.points === 0);
});

test("when all picks arrive, three visible seconds remain unless the current clock is shorter", () => {
  function finish(state) {
    return send(state, ...state.seats.map(({ id }) => intent(state, id, "answer", 1)));
  }
  let state = finish(toInput());
  const phaseId = state.phase.id;
  assertEqual([host(state).phase.remainingMs, phone(state).phase.remainingMs], [3000, 3000]);
  state = send(state, tick(2500), { type: "seatStatus", seatId: "s3", connected: false }, join(3));
  assertEqual(host(state).phase.remainingMs, 500);
  state = send(state, tick(500), tick(999));
  checkLock(state, phaseId);
  assertEqual(send(state, tick(1)).phase.name, "reveal");
  const before = toInput();
  assertEqual(finish(send(before, tick(before.phase.remainingMs - 321))).phase.remainingMs, 321);
  const late = finish(send(before, tick(before.phase.remainingMs + 999)));
  checkLock(late, before.phase.id);
  assertEqual(send(late, tick(1)).phase.name, "reveal");
});

test("a tick across zero, pause, restore and seat changes cannot grant extra delivery time", () => {
  let state = toInput();
  const id = state.phase.id;
  state = send(state, tick(state.phase.remainingMs + 623), { type: "pause" });
  const blocked = intent(state, "s1", "answer", 3);
  assert(send(state, longTick, blocked, { type: "skipQuestion" }) === state);
  state = loadState(saveState(state), modes);
  assert(state.paused && state.held);
  checkLock(state, id);
  state = send(state, join(1), join(2), join(3), { type: "resume" }, tick(376), blocked);
  checkLock(state, id);
  assertEqual(phone(state).mode.view.answer, 3);
  assertEqual(send(state, tick(1)).phase.name, "reveal");
  const before = toInput();
  const saved = JSON.parse(saveState(before));
  for (const value of [null, undefined, -1, 1234, 999, "1000"]) {
    saved.phase.graceMs = value;
    assertEqual(loadState(JSON.stringify(saved), modes), null);
  }
});

test("a delayed tick advances once and skipping at zero rotates without awarding pending points", () => {
  const event = { ...show(), modes: ["rapid-fire", "music-year"], cycles: 2 };
  let state = toInput(event);
  const after = send(state, longTick);
  assertEqual([after.phase.name, after.phase.elapsedMs], ["reveal", 0]);
  state = send(state, tick(state.phase.remainingMs), intent(state, "s1", "answer", state.mode.data.correct));
  const skip = { type: "skipQuestion", phaseId: state.phase.id };
  const result = run(state, modes, skip, skip);
  assertEqual(ofType(result.effects, "flagItem").length, 1);
  state = result.state;
  assertEqual([state.mode.id, state.phase.name, scores(state).s1], ["music-year", "intro", 0]);
  assert(!host(state).phase.locked && !("graceMs" in state.phase));
  const restored = loadState(saveState(state), modes);
  state = send(restored, join(1), join(2), { type: "resume" }, longTick, longTick, longTick, longTick, longTick, longTick);
  assertEqual([state.mode.id, state.phase.name, host(state).mode.view.number], ["rapid-fire", "reading", 2]);
  state = send(state, longTick);
  checkLock(send(state, tick(state.phase.remainingMs)), state.phase.id);
});

test("legacy rooms keep their timers and modern writing locks get the delivery window", () => {
  for (const answerGrace of [false, undefined, 1, "yes"]) {
    const state = toInput({ ...show(), answerGrace });
    assertEqual(send(state, tick(state.phase.remainingMs)).phase.name, "reveal");
  }
  let state = start(show("bluff"));
  state = send(state, longTick, longTick);
  assertEqual(state.phase.name, "write");
  const old = JSON.parse(saveState(state));
  delete old.phase.graceMs;
  assert(loadState(JSON.stringify(old), modes), "restore writing phases from before delivery grace");
  const lie = intent(state, "s1", "write", "Madrid");
  state = send(state, tick(state.phase.remainingMs + 999), lie);
  checkLock(state, lie.phaseId);
  assert(phone(state).mode.view.submitted);
  assertEqual(send(state, tick(1)).phase.name, "pick");
  state = send(start(show("open-book")), longTick);
  assertEqual(state.phase.name, "consent");
  state = send(state, intent(state, "s1", "consent", true), tick(state.phase.remainingMs));
  assertEqual(state.phase.name, "answers");
  const lock = intent(state, "s1", "submit", { answers: ["Skiing"] });
  state = send(state, tick(state.phase.remainingMs + 750), lock);
  checkLock(state, lock.phaseId);
  assert(phone(state).mode.view.submitted);
  assertEqual(send(state, tick(250)).phase.name, "reading");
  state = send(start(show("draw")), longTick, tick(2500));
  state = send(state, intent(state, state.mode.data.artistId, "ready", true));
  assertEqual([state.phase.name, state.phase.elapsedMs, host(state).phase.locked], ["draw", 0, undefined]);
});

test("delivery time is independent for the two votes on the same song", () => {
  let state = send(start(show("music-year")), longTick, longTick);
  assertEqual(state.phase.name, "identify");
  const title = intent(state, "s1", "answer", 0);
  state = send(state, tick(state.phase.remainingMs + 750), title);
  checkLock(state, title.phaseId);
  assertEqual(phone(state).mode.view.songAnswer, 0);
  state = send(state, tick(250), title);
  assertEqual([state.phase.name, phone(state).mode.view.answer, host(state).phase.locked], ["input", null, undefined]);
  const date = intent(state, "s1", "answer", state.mode.data.correct);
  state = send(state, tick(state.phase.remainingMs + 999), date);
  checkLock(state, date.phaseId);
  assertEqual(host(state).mode.view.correct, null);
  state = send(state, tick(1));
  assertEqual([state.phase.name, phone(state).mode.view.points], ["reveal", 2000]);
});

test("a stale playback failure at zero cannot discard a title vote", () => {
  const event = show("music-year");
  event.items = { "music-year": [{ ...packs["music-year"][0], videoId: "fake-video", blind: true }] };
  let state = send(start(event), longTick);
  state = send(state, { type: "clipReady", phaseId: state.phase.id }, longTick);
  const id = state.phase.id;
  state = send(state, intent(state, "s1", "answer", 0), tick(state.phase.remainingMs));
  checkLock(state, id);
  assert(send(state, { type: "clipFailed", phaseId: id }) === state);
  state = send(state, tick(1000));
  assertEqual([state.phase.name, phone(state).mode.view.songAnswer], ["input", 0]);
});

test("a Hogwash pick, a drawing guess and an Open Book vote in flight each reach the right phase", () => {
  function vote(state, seatId, kind, value) {
    const event = intent(state, seatId, kind, value);
    state = send(state, tick(state.phase.remainingMs), tick(900), event, tick(99));
    checkLock(state, event.phaseId);
    assert(!host(state).mode.view.truth);
    return send(state, tick(1));
  }
  let state = send(start(show("bluff")), longTick, longTick, longTick);
  const truth = state.mode.data.options.find((row) => row.truth);
  state = vote(state, "s1", "pick", { id: truth.id, double: false });
  assertEqual([state.phase.name, state.mode.data.points.s1], ["reveal", 1000]);

  state = send(start(show("draw")), longTick, longTick);
  const { artistId, target } = state.mode.data;
  const other = state.seats.find((seat) => seat.id !== artistId);
  state = send(state, intent(state, artistId, "ink", { s: 0, o: [[0, 25, 36]] }));
  state = vote(state, other.id, "answer", target);
  assertEqual([state.phase.name, host(state).mode.view.right], ["reveal", 1]);

  state = send(start(show("open-book")), longTick);
  state = send(state, intent(state, "s1", "consent", true), longTick);
  state = send(state, intent(state, "s1", "submit", { answers: ["Knitting"] }), longTick, longTick);
  const row = state.mode.data.spot.choices.find((choice) => choice.truth);
  state = vote(state, "s2", "guess", { id: row.id });
  assertEqual([state.phase.name, phone(state, "s2").mode.view.right], ["reveal", true]);
});

test("the session publishes a lock at zero and counts an answer delayed by the link", async () => {
  const world = new World();
  await world.openHost();
  const [first, second] = await world.seat(2);
  world.host.dispatch(show());
  await world.runToPhase("input");
  const remaining = world.host.screen().game.phase.remainingMs;
  const right = world.savedGame().mode.data.correct;
  await world.run(remaining - 100);
  assert(first.session.intent("answer", right));
  const delayed = world.net.queue.splice(0);
  assert(delayed.length > 0);
  await world.run(400);
  for (const view of [world.host.screen().game, first.session.view(), second.session.view()]) {
    assertEqual([view.phase.name, view.phase.remainingMs, view.phase.locked, view.mode.view.correct], ["input", 0, true, null]);
  }
  assertEqual(world.host.screen().game.mode.view.answered, []);
  world.net.queue.push(...delayed);
  await world.run(400);
  assertEqual(first.session.view().mode.view.answer, right);
  assertEqual(second.session.view().mode.view.answer, null);
  assertEqual(world.host.screen().game.mode.view.correct, null);
  await world.run(600);
  assertEqual(first.session.view().phase.name, "reveal");
  assert(first.session.view().mode.view.points > 0);
  assertEqual(second.session.view().mode.view.points, 0);
  world.host.close();
});
