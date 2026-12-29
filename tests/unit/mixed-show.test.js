// A Mix shares a score board but each game owns its own questions and private state.
import { assert, assertEqual, test } from "../harness.js";
import { join, ofType, run, scores } from "../helpers.js";
import { createGame, hostView, loadState, saveState, seatView } from "../../site/js/game/engine.js";
import { turnsByGame } from "../../site/js/game/show-options.js";
import { modes } from "../../site/js/game/modes/index.js";

const games = ["bluff", "music-year", "rapid-fire", "draw", "open-book"];
const tick = { type: "tick", ms: 120000 };
const skip = { type: "skipQuestion" };
const skipGame = { type: "skipMode" };
const replies = ["Almonds", "Roller skates", "Pineapple", "Vintage bicycles"];

function packs(length = 6) {
  const items = (make) => Array.from({ length }, (_, i) => ({ id: String(i), tone: "family", ...make(i) }));
  return {
    bluff: items((i) => ({ prompt: "Where is " + i + "?", truth: "Paris", lies: ["Lima", "Boston", "Tokyo", "Rome", "Berlin"] })),
    "music-year": items((i) => ({ title: "Song " + i, artist: "Band", year: 1980 + i })),
    "rapid-fire": items((i) => ({ q: "Name " + i, a: "Yes", w: ["No", "Maybe", "Never"] })),
    draw: items(() => ({ words: ["moon", "star", "earth", "sun", "cloud", "rain"] })),
    "open-book": items((i) => ({ prompt: "Favorite thing " + i, decoys: ["Cats", "Fishing", "Rowing", "Toast"] })),
  };
}

function send(state, ...events) {
  return run(state, modes, ...events).state;
}

function lobby(count = 3) {
  return send(createGame("MIXD", 234), ...Array.from({ length: count }, (_, i) => join(i + 1)));
}

function show(ids = games, cycles = 2, items = packs()) {
  return { type: "startShow", modes: ids, length: "short", lastIsFull: true, cycles, items };
}

function start(...args) {
  return send(lobby(), show(...args));
}

function intent(state, seatId, kind, value) {
  return send(state, { type: "intent", seatId, phaseId: state.phase.id, kind, value });
}

function until(state, name) {
  const id = state.mode.id;
  for (let i = 0; i < 12 && state.mode?.id === id && state.phase?.name !== name; i++) state = send(state, tick);
  assertEqual([state.mode?.id, state.phase?.name], [id, name]);
  return state;
}

function view(state) {
  return hostView(state, modes);
}

function phone(state, id = "s1") {
  return seatView(state, modes, id);
}

function submitSheet(state, answers) {
  state = until(state, "consent");
  for (const seat of state.seats) state = intent(state, seat.id, "consent", seat.id === "s1");
  state = send(state, tick);
  assertEqual(phone(state).mode.view.prompts.length, answers.length);
  return intent(state, "s1", "submit", { answers });
}

function answerCorrectly(state) {
  state = until(state, "input");
  return intent(state, "s1", "answer", state.mode.data.correct);
}

test("Mix accepts one to four cycles of two to five different playable games", () => {
  for (const cycles of [null, "2", true, 0, -1, 1.5, 5, NaN, Infinity]) assertEqual(start(games, cycles).stage, "lobby");
  for (const ids of [[], ["draw"], ["draw", "draw"], ["draw", "unknown"]]) assertEqual(start(ids).stage, "lobby");
  const extra = [...modes, { ...modes[0], id: "extra" }];
  assertEqual(run(lobby(), extra, show([...games, "extra"])).state.stage, "lobby");
  assertEqual(send(lobby(2), show(["rapid-fire", "bluff"])).stage, "lobby");
  const state = send(lobby(2), show(["draw", "rapid-fire"], 1));
  assertEqual(view(state).show.rounds, 2);
  assertEqual(view(state).show.lastIsFull, false);
  assertEqual(send(state, { type: "nextMode" }), state);
});

test("all five games rotate in order for twenty turns with a single board and no title repeats", () => {
  let state = start(games, 4);
  const artists = [];
  const total = scores(state);
  for (let turn = 0; turn < 20; turn++) {
    const index = turn % games.length;
    const id = games[index];
    const number = Math.floor(turn / games.length) + 1;
    const game = view(state);
    assertEqual([game.stage, game.mode.id, game.mode.weight, game.mode.view.count], ["playing", id, 1, 4]);
    assertEqual(game.phase.name === "intro", number === 1);
    assertEqual(game.actions.nextMode, false);
    assertEqual(game.show.modes.map((entry) => entry.id), games);
    assertEqual([game.show.index, game.show.cycles, game.show.round, game.show.rounds], [index, 4, turn + 1, 20]);
    assertEqual(game.show.nextId, turn === 19 ? null : games[(turn + 1) % games.length]);
    for (const { id } of state.seats) assertEqual(phone(state, id).show, game.show);

    if (id === "bluff") {
      state = until(state, "pick");
      const truth = state.mode.data.options.find((option) => option.truth);
      state = intent(state, "s1", "pick", { id: truth.id, double: false });
    } else if (id === "draw") {
      state = until(state, "brief");
      const { artistId, target } = state.mode.data;
      artists.push(artistId);
      const guesser = state.seats.find((seat) => seat.id !== artistId);
      assertEqual(phone(state, guesser.id).mode.view.target, null);
      state = intent(send(state, tick), artistId, "ink", { s: 0, o: [[0, 2002, 3003]] });
      state = intent(state, guesser.id, "answer", target);
    } else if (id === "open-book") {
      if (number === 1) state = submitSheet(state, replies);
      state = until(state, "reading");
      assertEqual(state.mode.data.spot.truth, replies[number - 1]);
      assert(!JSON.stringify(phone(state)).includes(replies[number - 1]));
      assertEqual(phone(state, "s2").mode.view.consent, false);
      const truth = state.mode.data.spot.choices.find((option) => option.truth);
      state = intent(send(state, tick), "s2", "guess", { id: truth.id });
    } else {
      state = answerCorrectly(state);
      if (id === "rapid-fire") state = until(state, "wheel");
    }
    assertEqual(scores(state), total);
    state = until(state, "scores");
    const result = view(state).mode.view;
    assertEqual(result.number, number);
    if (id === "rapid-fire" || id === "music-year") assertEqual(result.streaks.s1, number);
    if (id === "rapid-fire") assertEqual(result.points.s1, number >= 3 ? 1100 : 1000);
    if (id === "bluff" || id === "music-year") assertEqual(result.changes.s1, 1000);
    for (const [seatId, change] of Object.entries(result.changes)) total[seatId] += change;
    assertEqual(scores(state), total);
    const after = run(state, modes, tick);
    assertEqual(after.state.phaseCount, state.phaseCount + 1);
    assert(!JSON.stringify(after.effects).includes("show/between"));
    assert(!JSON.stringify(after.effects).includes("show/last-mode"));
    state = after.state;
  }
  assertEqual(new Set(artists.slice(0, 3)).size, 3);
  assertEqual(artists[3], artists[0]);
  assertEqual([state.stage, state.mode, state.phase, state.queue, state.parked], ["final", null, null, {}, undefined]);
  assertEqual(scores(state), total);
  assertEqual(view(state).show.nextId, null);
  const again = send(state, show(["music-year", "draw"], 1));
  assertEqual([again.mode.id, again.phase.name, view(again).show.round, scores(again)], ["music-year", "intro", 1, scores(lobby())]);
});

test("skip a question before and after scoring, ignoring stale controls and pending wheel points", () => {
  let state = send(start(["rapid-fire", "bluff"]), skip);
  assertEqual([state.mode.id, state.phase.name, view(state).show.round], ["rapid-fire", "reading", 1]);
  state = until(answerCorrectly(state), "wheel");
  const old = state.phase.id;
  const result = run(state, modes, { ...skip, phaseId: old });
  assertEqual(ofType(result.effects, "flagItem"), [{ type: "flagItem", reason: "skip", itemId: "0", modeId: "rapid-fire", pack: "trivia" }]);
  state = result.state;
  assertEqual([state.mode.id, view(state).show.round, scores(state)], ["bluff", 2, scores(lobby())]);
  assert(send(state, { ...skipGame, phaseId: old }, { type: "narrationDone", phaseId: old }) === state);
  state = until(state, "write");
  state = intent(state, "s1", "write", "Paris");
  state = until(state, "scores");
  assertEqual(scores(state).s1, 500);
  const after = run(state, modes, skip);
  assertEqual(ofType(after.effects, "flagItem"), []);
  state = after.state;
  assertEqual([state.mode.id, view(state).mode.view.number, phone(state).mode.view.streak], ["rapid-fire", 2, 0]);
  assertEqual([view(state).mode.view.question, scores(state).s1], ["Name 1", 500]);
  state = send(state, skip);
  assertEqual([state.mode.id, view(state).mode.view.prompt, phone(state).mode.view.draft], ["bluff", "Where is 1?", ""]);
  assertEqual(send(state, skip).stage, "final");
});

test("pause, remove a game and end early all keep the points already awarded", () => {
  let state = until(answerCorrectly(start(["music-year", "draw", "rapid-fire"], 3)), "scores");
  state = intent(state, "s1", "lead:pause");
  assert(state.paused && send(state, tick, skip, skipGame) === state);
  state = intent(state, "s1", "lead:resume");
  state = intent(state, "s1", "lead:skipMode");
  assertEqual([state.mode.id, view(state).show.round, view(state).show.rounds], ["draw", 2, 7]);
  state = send(state, skipGame);
  assertEqual([state.mode.id, view(state).show.round, view(state).show.rounds], ["rapid-fire", 2, 4]);
  state = send(until(state, "scores"), tick);
  assertEqual([state.mode.id, state.phase.name, view(state).mode.view.number], ["rapid-fire", "reading", 2]);
  const last = send(state, { type: "pause" }, { type: "endShow" });
  assertEqual([last.stage, last.paused, scores(last).s1, view(last).show.nextId], ["final", false, 1000, null]);
  const ordinary = show(["rapid-fire", "music-year"]);
  delete ordinary.cycles;
  state = send(last, ordinary);
  assert(!("cycles" in view(state).show));
  state = send(state, skipGame);
  assertEqual(state.stage, "between");
  assertEqual(send(state, { type: "nextMode" }).mode.weight, 1.5);
});

test("a short-handed game misses only its current turn, and the whole room can wait and reconnect", () => {
  const away = { type: "seatStatus", seatId: "s3", connected: false };
  const back = { ...away, connected: true };
  let state = send(until(start(["rapid-fire", "bluff", "music-year"]), "scores"), away);
  assertEqual(view(state).show.nextId, "music-year");
  state = send(state, tick, back);
  assertEqual([state.mode.id, view(state).show.rounds], ["music-year", 5]);
  state = send(until(state, "scores"), tick);
  assertEqual([state.mode.id, view(state).show.nextId], ["rapid-fire", "bluff"]);
  state = send(until(state, "scores"), tick);
  assertEqual([state.mode.id, state.phase.name], ["bluff", "intro"]);
  assertEqual(view(state).mode.view.count, 1);

  state = send(until(state, "scores"), away, { ...away, seatId: "s2" }, tick);
  assertEqual([state.stage, view(state).next.id, view(state).next.ready], ["between", "music-year", false]);
  assert(send(state, { type: "nextMode" }, tick) === state);
  const skipped = send(state, skipGame);
  assertEqual(skipped.stage, "final");
  state = send(state, back);
  assert(view(state).actions.nextMode);
  state = send(state, { type: "nextMode" });
  assertEqual([state.mode.id, view(state).mode.view.number, view(state).show.nextId], ["music-year", 2, null]);
  assertEqual(send(until(state, "scores"), tick).stage, "final");
});

test("waiting after the last game in the order still allows resume and skip", () => {
  let state = start(["rapid-fire", "music-year"]);
  state = send(until(state, "scores"), tick);
  state = send(until(state, "scores"), { type: "seatStatus", seatId: "s1", connected: false },
    { type: "seatStatus", seatId: "s3", connected: false }, tick);
  assertEqual([state.stage, view(state).next.id, view(state).show.index], ["between", "rapid-fire", 1]);
  let loaded = loadState(saveState(state), modes);
  assert(loaded.paused && loaded.held);
  loaded = send(loaded, { type: "resume" }, skipGame);
  assertEqual([loaded.stage, view(loaded).next.id], ["between", "music-year"]);
  loaded = send(loaded, join(1), join(2), { type: "nextMode" });
  assertEqual([loaded.mode.id, view(loaded).mode.view.number], ["music-year", 2]);
  assertEqual(send(loaded, skip).stage, "final");
});

function checkPrivate(state, text) {
  assert(!JSON.stringify(view(state)).includes(text));
  assert(!JSON.stringify(phone(state, "s2")).includes(text));
  const saved = saveState(state);
  assert(!saved.includes(text));
  const loaded = loadState(saved, modes);
  assertEqual([loaded.stage, loaded.show, loaded.mode, loaded.parked], ["lobby", null, null, undefined]);
  assertEqual(loaded.seats.map((seat) => [seat.id, seat.connected, seat.score]),
    state.seats.map((seat) => [seat.id, false, 0]));
}

test("a parked Open Book keeps consent and private replies through a reconnect and honors passes and withdrawal", () => {
  const last = "Private marmalade";
  let state = submitSheet(start(["open-book", "rapid-fire"], 3), ["Hiking", null, last]);
  assertEqual(phone(state).mode.view.sheet, ["Hiking", null, last]);
  checkPrivate(state, last);
  state = send(until(state, "scores"), tick);
  assertEqual(state.mode.id, "rapid-fire");
  checkPrivate(state, last);
  state = send(state, { type: "seatStatus", seatId: "s1", connected: false }, join(1));
  assert(!JSON.stringify(phone(state)).includes(last));
  state = send(until(state, "scores"), tick);
  assertEqual([state.phase.name, view(state).mode.view.number, view(state).show.rounds], ["reading", 3, 5]);
  assertEqual([phone(state).mode.view.consent, state.mode.data.spot.truth], [true, last]);
  assert(!JSON.stringify(phone(state)).includes(last));
  checkPrivate(state, last);
  state = intent(state, "s1", "withdraw");
  assertEqual(state.phase.name, "closed");
  assert(!JSON.stringify(state).includes(last));
  state = send(state, tick);
  assertEqual([state.mode.id, view(state).show.round, view(state).show.nextId], ["rapid-fire", 4, "rapid-fire"]);
  assert(!JSON.stringify(saveState(state)).includes(last));
  assertEqual(send(state, skip, skip).stage, "final");
});

test("no books, no usable replies and no remaining replies finish only Open Book", () => {
  const ids = ["open-book", "music-year"];
  for (const state of [start(ids), submitSheet(start(ids), [null, null])]) {
    const next = send(until(state, "closed"), tick);
    assertEqual([next.mode.id, view(next).show.round, view(next).show.rounds], ["music-year", 1, 2]);
    assertEqual(send(next, skip, skip, skip).stage, "final");
  }
  const last = until(submitSheet(start(ids), ["Reading", null]), "scores");
  assertEqual(view(last).show.rounds, 3);
  assertEqual([view(last).mode.reaction, last.phase.remainingMs], ["mixmusic", 4000]);
  const final = until(submitSheet(send(until(start(["music-year", "open-book"], 1), "scores"), tick), ["Reading"]), "scores");
  assertEqual([view(final).mode.reaction, view(final).show.nextId], [undefined, null]);
  const music = send(last, skip);
  assertEqual(view(music).show.nextId, "music-year");
  assert(!JSON.stringify(music).includes("Reading"));
});

test("an absent next artist is skipped and neither pictures nor the private target follow a game switch", () => {
  let state = until(start(["draw", "rapid-fire"]), "draw");
  const { artistId, turn } = state.mode.data;
  const away = state.seats[(turn + 1) % 3].id;
  const next = state.seats[(turn + 2) % 3].id;
  state = intent(state, artistId, "ink", { s: 0, o: [[0, 87003, 85007, 82678]] });
  state = send(until(state, "scores"), tick);
  checkPrivate(state, "87003,85007,82678");
  state = send(state, { type: "seatStatus", seatId: away, connected: false });
  state = send(until(state, "scores"), tick);
  assertEqual([state.phase.name, view(state).mode.view.artistId, view(state).mode.view.ink], ["brief", next, []]);
  assertEqual(phone(state, artistId).mode.view.target, null);
  assert(!JSON.stringify(state).includes("87003,85007,82678"));
});

test("private playlists stay out of the save before, during and between music turns", () => {
  const items = packs();
  const marker = "private-track-id";
  items["music-year"] = items["music-year"].map((item) => ({ ...item, privateSource: true, fileKey: marker }));
  let state = start(["rapid-fire", "music-year"], 2, items);
  checkPrivate(state, marker);
  state = send(until(state, "scores"), tick);
  checkPrivate(state, marker);
  state = send(until(state, "scores"), tick);
  checkPrivate(state, marker);
  const ended = send(state, { type: "endShow" });
  assert(!JSON.stringify(ended).includes(marker));
  assertEqual(loadState(saveState(ended), modes).stage, "final");
});

test("video reserves replace failures within one turn and stale playback cannot cross a rotation", () => {
  const items = packs();
  items["music-year"] = items["music-year"].map((item, i) => ({ ...item, videoId: "video" + i, targetCount: 10, blind: true }));
  let state = send(start(["music-year", "rapid-fire"], 2, items), tick);
  const failed = { type: "clipFailed", phaseId: state.phase.id };
  const first = view(state).mode.view;
  assertEqual([first.number, first.count, first.videoId], [1, 2, "video0"]);
  state = send(state, failed);
  const replacement = view(state).mode.view;
  assertEqual([replacement.number, replacement.count, replacement.videoId], [1, 2, "video2"]);
  assert(replacement.mediaKey !== first.mediaKey);
  state = send(state, { type: "clipReady", phaseId: state.phase.id });
  state = send(until(answerCorrectly(state), "scores"), tick);
  assertEqual([state.mode.id, scores(state).s1], ["rapid-fire", 1000]);
  assert(send(state, failed) === state);
  state = send(until(state, "scores"), tick);
  const second = view(state).mode.view;
  assertEqual([second.number, second.videoId, second.mediaKey], [2, "video1", "clip-" + state.phase.id]);
  assert(send(state, failed) === state);
  state = send(state, { type: "clipReady", phaseId: state.phase.id });
  state = send(until(answerCorrectly(state), "scores"), tick);
  assertEqual([scores(state).s1, view(state).show.nextId], [2000, null]);
  assertEqual(send(state, skip).stage, "final");
});

test("an unavailable pack or exhausted blind playlist leaves the other questions playable", () => {
  const items = packs();
  items.draw = [{ tone: "family", words: [] }];
  items["music-year"] = items["music-year"].slice(0, 2).map((item) => ({ ...item, videoId: item.id, blind: true }));
  let state = start(["draw", "music-year", "rapid-fire"], 2, items);
  assertEqual([state.mode.id, view(state).show.round, view(state).show.rounds], ["music-year", 1, 4]);
  state = send(state, tick, tick);
  assertEqual([view(state).mode.view.count, view(state).show.rounds], [1, 3]);
  const result = run(state, modes, tick);
  assertEqual(ofType(result.effects, "clipUnavailable"), [{ type: "clipUnavailable", reason: "exhausted" }]);
  state = result.state;
  assertEqual([state.mode.id, view(state).show.round, view(state).show.rounds], ["rapid-fire", 1, 2]);
  assertEqual(send(state, skip, skip, skip).stage, "final");
});

test("removing a seat while Open Book waits withdraws its future answers even if the id is reused", () => {
  const secret = "Removed player's reply";
  let state = submitSheet(start(["open-book", "rapid-fire"]), ["First reply", secret]);
  state = send(until(state, "scores"), tick);
  state = send(state, { type: "pause" }, { type: "seatLeft", seatId: "s1" });
  assert(!JSON.stringify(state).includes(secret));
  state = send(state, { type: "resume" }, { type: "seatStatus", seatId: "s2", connected: false });
  state = send(until(state, "scores"), tick);
  assertEqual(state.stage, "between");
  state = send(state, join(1), join(2), { type: "nextMode" });
  assertEqual(state.mode.id, "rapid-fire");
  assertEqual([view(state).show.round, view(state).show.rounds], [3, 3]);
  assertEqual(view(state).show.nextId, null);
  assert(!JSON.stringify(phone(state)).includes(secret));
});

test("a Mix discards a skipped Hogwash draft as soon as the room moves on", () => {
  const secret = "Do not show this draft";
  let state = until(start(["bluff", "rapid-fire"]), "write");
  state = intent(state, "s1", "draft", secret);
  assert(!saveState(state).includes(secret));
  state = send(state, skip);
  assertEqual(state.mode.id, "rapid-fire");
  assert(!JSON.stringify(state).includes(secret));
  const loaded = loadState(saveState(state), modes);
  assertEqual(loaded.stage, "playing");
  state = send(loaded, join(1), join(2), join(3), { type: "resume" });
  state = send(until(state, "scores"), tick);
  assertEqual([state.mode.id, phone(state).mode.view.draft], ["bluff", ""]);
});

test("a Mix host reload restarts private Hogwash writing without losing the prior board or accepting stale answers", () => {
  for (const answerGrace of [false, true]) {
    let state = send(lobby(), { ...show(["music-year", "bluff"]), answerGrace });
    state = until(send(until(answerCorrectly(state), "scores"), tick), "write");
    const draft = "Private Madrid";
    const written = "Submitted Vienna";
    state = intent(state, "s1", "draft", draft);
    state = intent(state, "s2", "write", written);
    state = intent(state, "s3", "write", "Paris");
    state = send(state, { type: "seatStatus", seatId: "s1", connected: false }, join(1));
    assertEqual(phone(state).mode.view.draft, draft);
    assert(!JSON.stringify(phone(state, "s2")).includes(draft));
    assert(!JSON.stringify(view(state)).includes(written));
    state = send(state, { type: "tick", ms: state.phase.remainingMs + (answerGrace ? 500 : -1) });
    const old = state.phase.id;
    const saved = saveState(state);
    assert(!saved.includes(draft) && !saved.includes(written));
    assertEqual(phone(state).mode.view.draft, draft);
    let loaded = loadState(saved, modes);
    assert(loaded.held && loaded.paused && loaded.seats.every((seat) => !seat.connected));
    assertEqual([loaded.phase.name, loaded.phase.id, loaded.phase.remainingMs, loaded.phase.elapsedMs], ["write", old + 1, 40000, 0]);
    assertEqual(loaded.phase.graceMs, answerGrace ? 1000 : undefined);
    assertEqual([scores(loaded).s1, view(loaded).show, loaded.parked], [1000, view(state).show, state.parked]);
    assertEqual([view(loaded).mode.view.answered, loaded.mode.data.drafts, loaded.mode.data.matched], [[], {}, []]);
    assertEqual(loadState(saveState(loaded), modes), loaded);
    loaded = send(loaded, join(1), join(2), join(3), { type: "resume" });
    assert(send(loaded, { type: "intent", phaseId: old, seatId: "s2", kind: "write", value: written }) === loaded);
    loaded = until(intent(loaded, "s3", "write", "Paris"), "scores");
    assertEqual(scores(loaded), { s1: 1000, s2: 0, s3: 500 });
    loaded = send(loaded, skip);
    assertEqual([loaded.mode.id, view(loaded).mode.view.number, scores(loaded).s3], ["music-year", 2, 500]);
  }
});

test("a Mix reload after the ballot drops unfinished votes and keeps a closed verdict exactly once", () => {
  for (const cycles of [1, 2]) {
    let state = send(lobby(), { ...show(["music-year", "bluff"], cycles), answerGrace: true });
    state = until(send(until(answerCorrectly(state), "scores"), tick), "write");
    const lie = "Never persist this";
    state = intent(state, "s1", "write", lie);
    state = until(intent(state, "s3", "write", "Paris"), "pick");
    const truth = state.mode.data.options.find((option) => option.truth);
    const fake = state.mode.data.options.find((option) => option.text === lie);
    state = intent(state, "s1", "pick", { id: truth.id, double: false });
    state = intent(state, "s2", "pick", { id: fake.id, double: true });
    const board = { s1: 3000, s2: -500, s3: 500 };
    for (const phase of ["pick", "lies", "reveal", "scores"]) {
      assertEqual(state.phase.name, phase);
      const saved = saveState(state);
      assert(!saved.includes(lie));
      const expected = phase === "pick" ? { s1: 1000, s2: 0, s3: 0 } : board;
      let loaded = loadState(saved, modes);
      assert(loaded.held && loaded.paused);
      assertEqual([loaded.stage, scores(loaded), loaded.phaseCount], [cycles === 1 ? "final" : "between", expected, state.phase.id + 1]);
      assertEqual(loadState(saveState(loaded), modes), loaded);
      loaded = send(loaded, join(1), join(2), join(3), { type: "resume" });
      if (cycles === 2) {
        assertEqual([loaded.parked.bluff.mode.data.options, loaded.parked.bluff.mode.data.picks], [[], {}]);
        loaded = send(loaded, { type: "nextMode" });
        assertEqual([loaded.mode.id, view(loaded).mode.view.number, view(loaded).show.round], ["music-year", 2, 3]);
        loaded = send(loaded, skip);
        assertEqual([loaded.mode.id, view(loaded).mode.view.number, phone(loaded).mode.view.draft], ["bluff", 2, ""]);
        loaded = send(loaded, skip);
      }
      assertEqual([loaded.stage, scores(loaded)], ["final", expected]);
      state = send(state, tick);
    }
    assertEqual(scores(state), board);
  }
});

test("a clean older Mix ballot still reloads in place and other private modes retain the lobby safeguard", () => {
  const state = until(start(["bluff", "music-year"]), "pick");
  const legacy = loadState(JSON.stringify(state), modes);
  assert(legacy.paused && legacy.held);
  assertEqual([legacy.phase, legacy.mode, legacy.show], [state.phase, state.mode, state.show]);
  const secret = "Do not store this";
  const mixed = send(until(start(["draw", "bluff"]), "scores"), tick);
  const writing = intent(until(mixed, "write"), "s1", "draft", secret);
  checkPrivate(writing, secret);
});

test("a final Hogwash turn keeps the next game and an older parked turn loses all text on the next save", () => {
  const secret = "Private reply in an old turn";
  for (const cycles of [1, 2]) {
    const writing = until(start(["bluff", "music-year"], cycles), "write");
    const ballot = until(intent(writing, "s1", "write", secret), "pick");
    let loaded = loadState(saveState(ballot), modes);
    assertEqual([loaded.stage, Boolean(loaded.parked.bluff)], ["between", cycles === 2]);
    loaded = send(loaded, join(1), join(2), { type: "resume" }, { type: "nextMode" }, tick);
    assertEqual([loaded.mode.id, view(loaded).mode.view.number], ["music-year", 1]);
    if (cycles === 1) {
      assertEqual(send(loaded, skip).stage, "final");
      continue;
    }
    // A prior snapshot can carry a skipped ballot in a sleeping game.
    const older = JSON.parse(JSON.stringify(loaded));
    older.parked.bluff.mode.data = ballot.mode.data;
    const previous = loadState(JSON.stringify(older), modes);
    assert(previous && !JSON.stringify(phone(previous)).includes(secret));
    const clean = saveState(previous);
    assert(!clean.includes(secret));
    const restored = send(loadState(clean, modes), join(1), join(2), join(3), { type: "resume" }, skip);
    assertEqual([restored.mode.id, view(restored).mode.view.number, phone(restored).mode.view.draft], ["bluff", 2, ""]);
  }
});

test("ordinary mixed games reload held, preserving a negative Hogwash score and every game position", () => {
  let state = start(["rapid-fire", "bluff"]);
  state = send(until(state, "scores"), tick);
  state = until(state, "pick");
  const fake = state.mode.data.options.find((row) => !row.truth);
  state = intent(state, "s1", "pick", { id: fake.id, double: true });
  state = send(until(state, "scores"), tick);
  assertEqual([state.mode.id, state.show.index, scores(state).s1], ["rapid-fire", 0, -500]);
  let restored = loadState(saveState(state), modes);
  assert(restored.paused && restored.held && restored.seats.every((seat) => !seat.connected));
  restored = send(restored, join(1), join(2), join(3));
  assert(intent(restored, "s1", "lead:resume") === restored);
  restored = send(restored, { type: "resume" });
  assertEqual(view(restored), view(state));
  for (let i = 0; i < 16 && state.stage === "playing"; i++) {
    const original = run(state, modes, tick);
    const resumed = run(restored, modes, tick);
    assertEqual(resumed, original);
    state = original.state;
    restored = resumed.state;
  }
  assertEqual([restored.stage, scores(restored).s1], ["final", -500]);
  assertEqual(loadState(saveState(restored), modes).stage, "final");
});

test("a broken schedule or incompatible parked game cannot be restored", () => {
  const state = send(until(start(["music-year", "rapid-fire"]), "scores"), tick);
  const text = saveState(state);
  assert(loadState(text, modes));
  for (const damage of [
    (save) => { save.show.cycles = 5; },
    (save) => { delete save.show.cycles; },
    (save) => { save.show.round = 0; },
    (save) => { save.show.pending = [0, 9999]; },
    (save) => { save.show.pending = [0, 0, 0]; },
    (save) => { save.show.pending = [1, 0]; },
    (save) => { delete save.parked; },
    (save) => { save.parked["music-year"].mode.weight = 1.5; },
    (save) => { save.parked["music-year"].phase.id = save.phase.id; },
    (save) => { save.parked["music-year"].mode.data = null; },
    (save) => { save.parked["music-year"].reason = "wrong"; },
  ]) {
    const saved = JSON.parse(text);
    damage(saved);
    assertEqual(loadState(JSON.stringify(saved), modes), null);
  }
  const updated = modes.map((mode) => mode.id === "music-year" ? { ...mode, version: mode.version + 1 } : mode);
  assertEqual(loadState(text, updated), null);
});

function longShow(ids, total) {
  const items = packs(30);
  const mix = ids.length > 1;
  const counts = mix ? turnsByGame(ids, 2, total) : { [ids[0]]: total };
  for (const row of items["music-year"]) row.targetCount = counts["music-year"];
  return { type: "startShow", modes: ids, items, answerGrace: true, lastIsFull: false,
    length: mix || ids[0] === "music-year" ? "full" : String(total), ...(mix ? { mixTotal: total } : {}) };
}

function finishLongShow(ids, total) {
  const mix = ids.length > 1;
  let state = send(lobby(), longShow(ids, total));
  const sheets = [];
  const boards = [];
  const prompts = new Set();
  let consent = 0;
  for (let i = 0; i < total * 12 && state.stage === "playing"; i++) {
    const game = view(state);
    const { id, view: screen } = game.mode;
    const name = game.phase.name;
    if (mix) assertEqual([game.show.rounds, game.show.round], [total, boards.length + 1]);
    if (name === "consent") {
      consent++;
      for (const seat of state.seats) state = intent(state, seat.id, "consent", seat.id !== "s3");
    } else if (name === "answers") {
      const sheet = phone(state).mode.view;
      assertEqual(sheet.prompts.length, screen.batchCount);
      assertEqual(sheet.sheet, Array(screen.batchCount).fill(""));
      assert(!sheet.submitted && sheet.consent);
      assertEqual(phone(state, "s3").mode.view.prompts, []);
      sheets.push(sheet.prompts.length);
      for (const prompt of sheet.prompts) {
        assert(!prompts.has(prompt));
        prompts.add(prompt);
      }
      for (const seat of ["s1", "s2"]) {
        state = intent(state, seat, "submit", { answers: sheet.prompts.map(prompt => seat + " " + prompt) });
      }
    } else if (name === "scores") {
      assertEqual(id, ids[boards.length % ids.length]);
      assertEqual(screen.number, Math.floor(boards.length / ids.length) + 1);
      if (id === "open-book") {
        const { spot, turns } = state.mode.data;
        assertEqual(spot.truth, spot.subject + " " + screen.prompt);
        assert(Math.abs((turns.s1 || 0) - (turns.s2 || 0)) <= 1);
      }
      boards.push(id);
    }
    state = send(state, tick);
  }
  assertEqual([state.stage, boards.length], ["final", total]);
  assertEqual(consent, ids.includes("open-book") ? 1 : 0);
  return sheets;
}

test("25 and 30 questions play to completion in each standalone game", () => {
  for (const id of games) {
    for (const total of [25, 30]) {
      const batches = finishLongShow([id], total);
      if (id === "open-book") assertEqual(batches, Array(5).fill(total / 5));
    }
  }
});

test("fixed totals rotate in lineup order including the partial last turn, with balanced Open Book sheets", () => {
  for (const n of [2, 3, 4, 5]) {
    const ids = games.slice(-n);
    for (const total of [25, 30]) {
      const batches = finishLongShow(ids, total);
      assertEqual(batches.reduce((a, b) => a + b), Math.floor(total / n));
      assert(Math.max(...batches) <= 6);
      if (n === 5) assertEqual(batches, total === 25 ? [3, 2] : [3, 3]);
    }
  }
});

test("partial Mix schedules round-trip without allowing extra turns or conflicting lengths", () => {
  const event = longShow(["rapid-fire", "music-year", "bluff"], 25);
  for (const mixTotal of [null, 20, "25", 26, 31]) assertEqual(send(lobby(), { ...event, mixTotal }).stage, "lobby");
  assertEqual(send(lobby(), { ...event, cycles: 2 }).stage, "lobby");
  const state = send(until(send(lobby(), event), "scores"), tick);
  const saved = saveState(state);
  const restored = loadState(saved, modes);
  assertEqual([restored.show.mixTotal, restored.show.round, restored.show.pending.length], [25, 2, 23]);
  const damaged = JSON.parse(saved);
  damaged.show.pending.push(1);
  assertEqual(loadState(JSON.stringify(damaged), modes), null);
});

test("later Open Book sheets forget past replies, discard drafts and withdraw only the current answer", () => {
  let state = until(send(lobby(), longShow(["open-book"], 25)), "consent");
  for (const seat of state.seats) state = intent(state, seat.id, "consent", true);
  state = send(state, tick);
  const firstPhase = state.phase.id;
  state = intent(state, "s1", "submit", { answers: ["Oranges", null, null, null, null] });
  state = send(until(state, "scores"), tick);
  assertEqual([state.phase.name, state.mode.data.batchStart], ["answers", 5]);
  assert(!JSON.stringify(state.mode.data).includes("Oranges"));
  const stale = { type: "intent", phaseId: firstPhase, seatId: "s2", kind: "draft", value: { index: 0, text: "Past" } };
  assertEqual(send(state, stale), state);
  state = intent(state, "s1", "submit", { answers: ["River", "Ocean", null, null, null] });
  state = intent(state, "s2", "draft", { index: 0, text: "Secret" });
  state = send(state, tick);
  assert(!JSON.stringify(state.mode.data).includes("Secret"));
  assertEqual(state.mode.data.spot.truth, "River");
  state = intent(state, "s1", "withdraw", null);
  assert(!JSON.stringify(state.mode.data).includes("River"));
  state = send(state, tick);
  assertEqual(state.mode.data.spot.truth, "Ocean");
});
