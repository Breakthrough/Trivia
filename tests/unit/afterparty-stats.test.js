import { assert, assertEqual, test } from "../harness.js";
import { deepFreeze, join, run } from "../helpers.js";
import { createGame, hostView, loadState, saveState, seatView } from "../../site/js/game/engine.js";
import { modes } from "../../site/js/game/modes/index.js";
import { createAfterpartyStats } from "../../site/js/host/afterparty-stats.js";

const tick = { type: "tick", ms: 120000 };
const skip = { type: "skipQuestion" };
const end = { type: "endShow" };
const items = {
  bluff: { prompt: "Where?", truth: "Paris", lies: ["Lima", "Boston", "Tokyo", "Rome", "Berlin"] },
  "music-year": { year: 2001, title: "Private title", artist: "Artist" },
  "rapid-fire": { q: "Ready?", a: "Yes", w: ["No", "Maybe", "Unsure"] },
  draw: { words: ["moon", "star", "earth", "sun", "cloud", "rain"] },
  "open-book": { prompt: "Favorite?", decoys: ["Cats", "Fishing", "Rowing", "Toast"] },
};

function start(ids, count = 1, song = {}) {
  const packs = {};
  for (const id of ids) {
    packs[id] = Array.from({ length: count }, (_, i) => ({
      id: String(i), tone: "family", ...items[id], ...(id === "music-year" ? song : {}),
    }));
  }
  return { type: "startShow", modes: ids, ...(ids.length > 1 ? { cycles: count } : {}),
    length: "short", answerGrace: true, lastIsFull: false, items: packs };
}

// Drive actual engine transitions and send only frozen host views to the tracker.
function room(players = 3) {
  let state = createGame("BKTR", 234);
  let tracker = createAfterpartyStats();
  function screen() {
    const game = deepFreeze(hostView(state, modes));
    const recap = tracker.sync(game);
    assertEqual(tracker.sync(game), recap);
    if (state.stage !== "final") assertEqual(recap, null);
    return recap;
  }
  function send(event) {
    state = run(state, modes, event).state;
    return screen();
  }
  function until(phase) {
    for (let i = 0; i < 12 && state.phase && state.phase.name !== phase; i++) send(tick);
    assertEqual(state.phase?.name, phase);
    return state.mode.data;
  }
  function tap(seatId, kind, value) {
    send({ type: "intent", phaseId: state.phase.id, seatId, kind, value });
  }
  function reload() {
    state = loadState(saveState(state), modes);
    tracker = createAfterpartyStats();
    return screen();
  }
  for (let i = 1; i <= players; i++) send(join(i));
  return { send, until, tap, reload, state: () => state, view: () => hostView(state, modes).mode.view };
}

function award(recap, id) {
  return recap.awards.find((entry) => entry.id === id);
}

test("a five-game Mix celebrates all seven results without retaining replies or song credits", () => {
  const { send, until, tap, state, view } = room();
  send(start(Object.keys(items), 1, { twoPicks: true, songOptions: ["First", "Second", "Third", "Last"], songCorrect: 0 }));
  until("write");
  tap("s1", "write", "Secret bluff");
  const ballot = until("pick").options;
  const lie = ballot.find((row) => row.writers.includes("s1"));
  const house = ballot.find((row) => !row.writers.length && !row.truth);
  tap("s1", "pick", { id: house.id, double: true });
  tap("s2", "hold", { id: lie.id, double: true });
  tap("s3", "pick", { id: lie.id, double: true });
  tap("s3", "pick", { id: ballot.find((row) => row.truth).id, double: true });
  until("reveal");
  assert(!("missedDoubles" in view()));
  until("scores");
  // The successful bluff covers the cost of the missed Double Down.
  assertEqual(view().changes, { s1: 0, s2: 0, s3: 1500 });
  assertEqual(view().missedDoubles, ["s1"]);
  assert(!("missedDoubles" in seatView(state(), modes, "s2").mode.view));
  assert(!saveState(state()).includes("missedDoubles"));

  until("identify");
  tap("s1", "answer", 0);
  tap("s2", "answer", 0);
  const year = until("input").correct;
  tap("s2", "answer", year);
  tap("s3", "answer", year);
  until("scores");
  assertEqual(view().changes, { s1: 1000, s2: 2000, s3: 1000 });
  tap("s2", "answer", until("input").correct);
  const { artistId, target } = until("draw");
  tap(artistId, "ink", { s: 0, o: [[0, 2002, 3003]] });
  for (const { id } of state().seats) if (id !== artistId) tap(id, "answer", target);
  until("consent");
  for (const { id } of state().seats) tap(id, "consent", id === "s1");
  until("answers");
  tap("s1", "submit", { answers: ["Private reply"] });
  const truth = until("guess").spot.choices.find((row) => row.truth);
  tap("s2", "guess", { id: truth.id });
  until("scores");
  const recap = send(tick);
  assertEqual(recap.awards.map(({ id, seatIds }) => [id, seatIds]), [
    ["bluff", ["s1"]], ["music", ["s2"]], ["speed", ["s2"]], ["artist", [artistId]],
    ["book", ["s2"]], ["comeback", ["s2"]], ["doubles", ["s1"]],
  ]);
  assertEqual(award(recap, "artist").detail, "Their art got 2 correct guesses");
  assertEqual(award(recap, "comeback").detail, "Climbed 1 place by the finish");
  for (const text of ["Private reply", "Secret bluff", "Private title", "2002", "P1"]) {
    assert(!JSON.stringify(recap).includes(text));
  }
});

test("tied speed leaders share a card and only scored wheels count through pauses and skips", () => {
  const { send, until, tap } = room();
  send(start(["rapid-fire"], 3));
  for (const first of ["s2", "s1", "s3"]) {
    const { correct } = until("input");
    tap(first, "answer", correct);
    tap(first === "s1" ? "s2" : "s1", "answer", correct);
    until("wheel");
    if (first === "s3") break;
    until("scores");
    send({ type: "pause" });
    send({ type: "resume" });
    send(skip);
  }
  send({ type: "seatStatus", seatId: "s2", connected: false });
  const recap = send(skip);
  assertEqual(award(recap, "speed").seatIds, ["s1", "s2"]);
  assertEqual(award(recap, "speed").detail, "Fastest correct on 1 Rapid Fire question");
  assertEqual(send(join(4)), recap);
  assertEqual(award(send({ type: "seatLeft", seatId: "s1" }), "speed").seatIds, ["s2"]);
  send(start(["rapid-fire"]));
  assertEqual(send(end), { awards: [] });
});

test("multiple votes for one shared bluff credit each writer once and never credit the house", () => {
  const { send, until, tap } = room(4);
  send(start(["bluff"]));
  until("write");
  for (const id of ["s1", "s2"]) tap(id, "write", "Venice");
  const shared = until("pick").options.find((row) => row.writers.length);
  for (const id of ["s3", "s4"]) tap(id, "pick", { id: shared.id, double: false });
  until("scores");
  assertEqual(send(tick).awards, [{ id: "bluff", title: "Poker Face", detail: "1 successful bluff", seatIds: ["s1", "s2"] }]);
});

test("a Mix accumulates perfect tracks across turns and skips unrewarded reveals", () => {
  const { send, until, tap } = room();
  send(start(["music-year", "rapid-fire"], 3));
  for (let i = 0; i < 3; i++) {
    tap("s1", "answer", until("input").correct);
    if (i === 2) break;
    until("scores");
    send(tick);
    until("reading");
    send(skip);
  }
  until("reveal");
  send(skip);
  assertEqual(send(end).awards, [{ id: "music", title: "Pitch Perfect", detail: "2 perfect tracks", seatIds: ["s1"] }]);
});

test("a removed leader cannot give someone a comeback and a blank game has no awards", () => {
  const { send, until, tap } = room();
  send(start(["music-year"], 2));
  tap("s1", "answer", until("input").correct);
  until("scores");
  send({ type: "seatLeft", seatId: "s1" });
  tap("s2", "answer", until("input").correct);
  until("scores");
  assertEqual(send(tick).awards.map(({ id }) => id), ["music"]);
  send(start(["music-year"]));
  until("scores");
  assertEqual(send(tick), { awards: [] });
});

test("a suspended Mix keeps past results but a withdrawn Open Book turn never counts", () => {
  const { send, until, tap, state } = room();
  send(start(["music-year", "open-book"]));
  tap("s1", "answer", until("input").correct);
  until("scores");
  send({ type: "seatStatus", seatId: "s3", connected: false });
  send(tick);
  assertEqual(state().stage, "between");
  send(join(3));
  send({ type: "nextMode" });
  until("consent");
  tap("s1", "consent", true);
  until("answers");
  tap("s1", "submit", { answers: ["Withdrawn"] });
  const truth = until("guess").spot.choices.find((row) => row.truth);
  tap("s3", "guess", { id: truth.id });
  tap("s1", "withdraw");
  assertEqual(state().phase.name, "closed");
  assertEqual(send(tick).awards.map(({ id }) => id), ["music"]);
});

test("restoring mid-show or at final never presents a partial history as a whole show", () => {
  const { send, until, tap, reload } = room();
  send(start(["music-year"], 2));
  tap("s1", "answer", until("input").correct);
  until("scores");
  reload();
  send(join(1));
  send(join(2));
  send({ type: "resume" });
  tap("s2", "answer", until("input").correct);
  until("scores");
  assertEqual(send(tick), { awards: [] });
  send(start(["music-year"]));
  tap("s2", "answer", until("input").correct);
  until("scores");
  assertEqual(award(send(tick), "music").seatIds, ["s2"]);
  assertEqual(reload(), { awards: [] });
});
