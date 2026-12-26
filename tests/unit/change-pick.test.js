// Exercise changes through the real modes, including their private views and final awards.
import { assert, assertEqual, test } from "../harness.js";
import { join, scores } from "../helpers.js";
import { apply, big, ITEMS, mine, send, vote } from "../bluff-tools.js";
import { intent, makeItems, rightOption, tick, wrongOption } from "../rapid-fire-tools.js";
import { createGame, hostView } from "../../site/js/game/engine.js";
import { OP, packPoint } from "../../site/js/game/modes/draw.js";
import { modes } from "../../site/js/game/modes/index.js";

function start(mode, item, count = 3) {
  let state = createGame("BKTR", 12);
  for (let n = 1; n <= count; n++) state = apply(state, join(n));
  return apply(state, {
    type: "startShow", modes: [mode], length: "short", lastIsFull: false, answerGrace: true,
    items: { [mode]: [item] },
  });
}

function advance(state, ...phases) {
  for (const name of phases) {
    state = apply(state, tick(state.phase.remainingMs + (state.phase.graceMs ?? 0)));
    assertEqual(state.phase.name, name);
  }
  return state;
}

function choice(state, text) {
  return big(state).options.find((option) => option.text === text).id;
}

test("Rapid Fire times a changed answer at its new tap and a duplicate preserves the tie break", () => {
  let state = advance(start("rapid-fire", makeItems(1)[0]), "reading", "input");
  const right = rightOption(state);
  const wrong = wrongOption(state);
  state = send(state, 1, "answer", wrong);
  assertEqual([mine(state, 1).answer, mine(state, 1).canChange], [wrong, true]);
  state = apply(state, tick(3000));
  state = send(state, 2, "answer", right);
  state = send(state, 1, "answer", right);
  assertEqual([mine(state, 1).answer, big(state).picks, mine(state, 3).answer], [right, null, null]);
  state = apply(state, tick(3000));
  assert(send(state, 2, "answer", right) === state);
  assert(send(state, 1, "answer", right) === state);
  state = send(state, 3, "answer", right);
  state = send(state, 3, "answer", wrong);
  assertEqual(big(state).answered, ["s1", "s2", "s3"]);
  state = advance(state, "reveal");
  assertEqual(big(state).picks, { s1: right, s2: right, s3: wrong });
  assertEqual(big(state).points, { s1: 880, s2: 880 });
  assertEqual(big(state).streaks, { s1: 1, s2: 1, s3: 0 });
  assertEqual(big(state).spinnerId, "s2");
  assert(!mine(state, 1).canChange);
  state = advance(state, "wheel");
  const bonus = big(state).wheel.points;
  assertEqual(scores(advance(state, "scores")), {
    s1: 880 + (bonus.s1 || 0), s2: 880 + (bonus.s2 || 0), s3: bonus.s3 || 0,
  });
});

test("Fine Line uses the changed guess time once for both the guesser and artist", () => {
  const item = { id: "dr-1", tone: "family", words: ["igloo", "turtle", "dome", "tent", "beehive", "helmet"] };
  let state = advance(start("draw", item), "brief", "draw");
  const artist = Number(big(state).artistId.slice(1));
  const [a, b] = [1, 2, 3].filter((n) => n !== artist);
  const right = mine(state, artist).target;
  const wrong = (right + 1) % item.words.length;
  assert(send(state, a, "answer", right) === state);
  state = send(state, artist, "ink", { s: 0, o: [[OP.begin, packPoint(4, 4), packPoint(50, 90)]] });
  assert(!mine(state, artist).canChange);
  assert(send(state, artist, "answer", right) === state);
  state = send(state, a, "answer", wrong);
  assertEqual([mine(state, a).answer, mine(state, a).canChange], [wrong, true]);
  state = apply(state, tick(9000));
  state = send(state, a, "answer", right);
  state = apply(state, tick(9000));
  assert(send(state, a, "answer", right) === state);
  state = send(state, b, "answer", right);
  state = send(state, b, "answer", wrong);
  assertEqual([mine(state, a).answer, mine(state, b).answer, big(state).picks], [right, wrong, null]);
  state = advance(state, "reveal");
  assertEqual([big(state).right, big(state).asked], [1, 2]);
  assertEqual(big(state).picks, { ["s" + a]: right, ["s" + b]: wrong });
  // 9 seconds into 45 gives 1,125 rounded to 1,130. The artist shares the average.
  assertEqual(scores(advance(state, "scores")), { ["s" + a]: 1130, ["s" + b]: 0, ["s" + artist]: 570 });
});

test("Music Both keeps the final title and year picks independent and awards each once", () => {
  const song = {
    id: "song-1", tone: "family", title: "Moon Ferry", artist: "Test Band", year: 1998, difficulty: "hard",
    twoPicks: true, songOptions: ["Moon Ferry", "Jetty", "Horizon", "Star Port"], songCorrect: 0,
  };
  let state = advance(start("music-year", song), "reading", "identify");
  const lateTitle = intent(state, "s1", "answer", 2);
  state = apply(state, lateTitle);
  assert(mine(state, 1).canChange);
  state = send(state, 1, "answer", 0);
  state = send(state, 2, "answer", 0);
  state = send(state, 2, "answer", 3);
  state = send(state, 3, "answer", 0);
  assertEqual([mine(state, 1).answer, mine(state, 2).answer], [0, 3]);
  state = advance(state, "input");
  assert(apply(state, lateTitle) === state);
  assertEqual([mine(state, 1).songAnswer, mine(state, 1).answer, big(state).answered], [0, null, []]);
  const right = rightOption(state);
  const wrong = wrongOption(state);
  state = send(state, 1, "answer", wrong);
  assert(mine(state, 1).canChange);
  state = send(state, 1, "answer", right);
  state = send(state, 2, "answer", right);
  state = send(state, 3, "answer", right);
  state = send(state, 3, "answer", wrong);
  state = advance(state, "reveal");
  assertEqual(big(state).songPicks, { s1: 0, s2: 3, s3: 0 });
  assertEqual(big(state).picks, { s1: right, s2: right, s3: wrong });
  assertEqual([1, 2, 3].map((n) => [mine(state, n).songPoints, mine(state, n).yearPoints]),
    [[1000, 1000], [0, 1000], [1000, 0]]);
  assertEqual(scores(advance(state, "scores")), { s1: 2000, s2: 1000, s3: 1000 });
});

test("Hogwash changes the choice and Double Down independently, ignoring late holds", async () => {
  const { bluffMarks } = await import("../../site/js/host/bluff-view.js");
  let state = advance(start("bluff", ITEMS[0], 4), "reading", "write");
  state = send(state, 1, "write", "Berlin");
  state = send(state, 2, "write", "Paris");
  state = send(state, 3, "write", "Ottawa");
  state = advance(state, "pick");
  const house = big(state).options.find((option) => ITEMS[0].lies.includes(option.text));
  const truth = choice(state, "Ottawa");
  const fake = choice(state, "Paris");
  const marks = () => bluffMarks(hostView(state, modes));
  assert(mine(state, 3).matchedTruth && !mine(state, 3).canChange);
  assertEqual(big(state).answered, []);
  assertEqual(marks().s3, { kind: "wait", label: "waiting" });
  assertEqual(marks().s3, marks().s4);
  assert(vote(state, 3, "Ottawa", true) === state);
  state = vote(state, 1, "Paris", true);
  assert(mine(state, 1).canChange);
  assert(vote(state, 1, "Berlin") === state);
  state = vote(state, 1, "Ottawa");
  state = vote(state, 1, "Ottawa", true);
  assert(send(state, 1, "hold", { id: fake, double: false }) === state);
  assertEqual(mine(state, 1).pick, { id: truth, double: true });
  state = vote(state, 2, house.text, true);
  state = vote(state, 2, house.text, false);
  state = send(state, 4, "hold", { id: truth, double: false });
  assertEqual(big(state).answered, ["s1", "s2"]);
  assertEqual(marks().s3, marks().s4);
  const away = apply(state, { type: "seatStatus", seatId: "s4", connected: false });
  assertEqual(big(away).answered, ["s1", "s2", "s3"]);
  assertEqual(big(apply(away, join(4))).answered, ["s1", "s2"]);
  state = vote(state, 4, "Ottawa");
  state = vote(state, 4, "Paris", true);
  assertEqual(mine(state, 2).pick, { id: house.id, double: false });
  assertEqual(big(state).answered, ["s1", "s2", "s3", "s4"]);
  assertEqual(marks().s3, { kind: "done", label: "ready" });
  state = advance(state, "lies", "reveal");
  assertEqual(big(state).reveal.find((row) => row.id === fake).pickers, ["s4"]);
  // The final lie fooled one of two eligible players. The original vote earns no extra bonus.
  assertEqual(scores(advance(state, "scores")), { s1: 1500, s2: 500, s3: 500, s4: -500 });
});

test("Open Book allows a new confirmation but never a subject, automatic or self vote", async () => {
  const { openBookMarks } = await import("../../site/js/host/open-book-view.js");
  const item = {
    id: "pe-1", tone: "family", decoyMode: "forge", prompt: "Where would you go?",
    decoys: ["London", "Istanbul", "Melbourne", "Beijing", "Helsinki", "Toronto"],
  };
  let state = advance(start("open-book", item, 4), "consent");
  for (const n of [1, 2, 3, 4]) state = send(state, n, "consent", n !== 4);
  state = advance(state, "answers");
  state = send(state, 1, "submit", { answers: ["Berlin"] });
  for (const n of [2, 3]) state = send(state, n, "submit", null);
  state = advance(state, "reading", "forge");
  state = send(state, 2, "forge", "Berlin");
  state = send(state, 3, "forge", "Paris");
  state = advance(state, "guess");
  const truth = choice(state, "Berlin");
  const fake = choice(state, "Paris");
  const house = big(state).options.find((option) => item.decoys.includes(option.text));
  for (const n of [1, 2]) {
    assert(!mine(state, n).canChange && !mine(state, n).canGuess);
    assertEqual(mine(state, n).options, []);
    assert(send(state, n, "guess", { id: truth }) === state);
    assert(send(state, n, "hold", { id: fake }) === state);
  }
  assert(mine(state, 2).locked);
  const marks = () => openBookMarks(hostView(state, modes));
  assertEqual([big(state).answered, big(state).pending], [[], ["s2", "s3", "s4"]]);
  assertEqual(marks().s1, undefined);
  assertEqual(marks().s2, { kind: "wait", label: "waiting" });
  assertEqual(marks().s2, marks().s3);
  state = send(state, 3, "guess", { id: house.id });
  assert(mine(state, 3).locked && mine(state, 3).canChange);
  assert(send(state, 3, "guess", { id: fake }) === state);
  state = send(state, 3, "guess", { id: truth });
  assert(send(state, 3, "hold", { id: house.id }) === state);
  state = send(state, 4, "hold", { id: fake });
  assertEqual([big(state).answered, big(state).pending], [["s3"], ["s2", "s4"]]);
  assertEqual(marks().s2, marks().s4);
  const away = apply(state, { type: "seatStatus", seatId: "s4", connected: false });
  assertEqual([big(away).answered, big(away).pending], [["s2", "s3"], []]);
  assertEqual(big(apply(away, join(4))).pending, ["s2", "s4"]);
  state = send(state, 4, "guess", { id: truth });
  state = send(state, 4, "guess", { id: fake });
  assertEqual(big(state).answered, ["s2", "s3", "s4"]);
  assertEqual(marks().s2, { kind: "done", label: "ready" });
  assertEqual([mine(state, 3).selection, mine(state, 4).selection, big(state).pending], [truth, fake, []]);
  state = advance(state, "reveal");
  assertEqual(big(state).tally, { right: 2, of: 3 });
  assertEqual(big(state).reveal.find((row) => row.truth).pickers, ["s2", "s3"]);
  assertEqual(big(state).reveal.find((row) => row.id === fake).pickers, ["s4"]);
  assertEqual(scores(advance(state, "scores")), { s1: 1000, s2: 1500, s3: 1800, s4: 0 });
});

test("Open Book Blend cannot replace a confirmed guess with the player's own private reply", () => {
  const item = { id: "pe-2", tone: "family", prompt: "A favorite fruit?", decoys: ["Pear", "Orange", "Plum"] };
  let state = advance(start("open-book", item), "consent");
  for (const n of [1, 2, 3]) state = send(state, n, "consent", n !== 3);
  state = advance(state, "answers");
  state = send(state, 1, "submit", { answers: ["Apple"] });
  state = send(state, 2, "submit", { answers: ["Banana"] });
  state = advance(state, "reading", "guess");
  const first = big(state).subjectId === "s1";
  const voter = first ? 2 : 1;
  const own = choice(state, first ? "Banana" : "Apple");
  const truth = choice(state, first ? "Apple" : "Banana");
  assert(!mine(state, voter).options.some((option) => option.id === own));
  state = send(state, voter, "guess", { id: truth });
  assert(mine(state, voter).canChange);
  assert(send(state, voter, "guess", { id: own }) === state);
  state = advance(state, "reveal");
  assertEqual(big(state).tally, { right: 1, of: 2 });
  assertEqual(mine(state, voter).change, 1500);
});
