// The tests of Fine Line: the mode, the picture protocol, the pen of the artist phone and the pack.
import { assert, assertEqual, test } from "../harness.js";
import { deepFreeze, join, ofType, scores } from "../helpers.js";
import { createGame, hostView, reduce, seatView } from "../../site/js/game/engine.js";
import {
  BRIEF_MS, CHOICES, DRAW_MS, GRID, MAX_CHUNK_OPS, MAX_CHUNK_POINTS, MAX_POINTS, MAX_STROKES, OP, REVEAL_MS,
  countPoints, mode, packPoint, paintInk,
} from "../../site/js/game/modes/draw.js";
import { fineLineMarks, fineLineProgress } from "../../site/js/host/draw-view.js";
import { MAX_MESSAGE_BYTES } from "../../site/js/net/link.js";
import { FLUSH_MS, Pen, RESEND_MS } from "../../site/js/player/draw.js";
import { LIMITS, checkPhoneMessage } from "../../site/js/shared/protocol.js";

// The second mode is a copy with a different id. A show with two modes gives the last mode its weight.
const MODES = [mode, { ...mode, id: "warmup" }];
const WORDS = ["igloo", "turtle", "dome", "tent", "beehive", "helmet"];
const ITEMS = Array.from({ length: 8 }, (_, index) => ({ id: "dr-" + (index + 1), tone: "family", words: WORDS }));

function apply(state, event) {
  return reduce(deepFreeze(state), deepFreeze(event), MODES).state;
}

function lobby(count, seed = 12) {
  let state = createGame("BKTR", seed);
  for (let index = 1; index <= count; index++) state = apply(state, join(index));
  return state;
}

function start(count = 3, items = ITEMS, seed = 12, length = "full") {
  return apply(lobby(count, seed), { type: "startShow", modes: ["draw"], length, lastIsFull: false, items: { draw: items } });
}

function expire(state) {
  return apply(state, { type: "tick", ms: state.phase.remainingMs });
}

function send(state, seatId, kind, value = null) {
  return apply(state, { type: "intent", phaseId: state.phase.id, seatId, kind, value });
}

function big(state) {
  return hostView(state, MODES).mode.view;
}

function mine(state, seatId) {
  return seatView(state, MODES, seatId).mode.view;
}

function artist(state) {
  return big(state).artistId;
}

function guessers(state) {
  return state.seats.map((seat) => seat.id).filter((id) => id !== artist(state));
}

function target(state) {
  return mine(state, artist(state)).target;
}

function wrong(state) {
  return (target(state) + 1) % CHOICES;
}

function toBrief(...args) {
  return expire(start(...args));
}

function toDraw(...args) {
  return expire(toBrief(...args));
}

/** From the brief of one round to the brief of the next round. */
function nextBrief(state) {
  return expire(expire(expire(expire(state))));
}

/** The artist draws one short line. */
function sketch(state) {
  const id = artist(state);
  return send(state, id, "ink", { s: mine(state, id).ack, o: [[OP.begin, packPoint(10, 10), packPoint(40, 40)]] });
}

function seatAfter(state, id) {
  const ids = state.seats.map((seat) => seat.id);
  return ids[(ids.indexOf(id) + 1) % ids.length];
}

function stubContext() {
  const calls = [];
  const context = { calls };
  for (const name of ["beginPath", "arc", "fill", "moveTo", "quadraticCurveTo", "lineTo", "stroke"]) {
    context[name] = (...args) => { calls.push([name, ...args]); };
  }
  return context;
}

test("Fine Line needs two players and has four or eight rounds", () => {
  assertEqual([mode.id, mode.title, mode.pack, mode.minPlayers], ["draw", "Fine Line", "draw", 2]);
  assertEqual([mode.itemCount("short"), mode.itemCount("full")], [4, 8]);
  assertEqual(start(1).stage, "lobby");
  assertEqual(start(2).stage, "playing");
  assertEqual(hostView(start(), MODES).mode.title, "Fine Line");
  assertEqual(big(start()).count, 8);
  assertEqual(big(start(3, ITEMS, 12, "short")).count, 4);
  assertEqual(start(3, []).stage, "final");
});

test("an item needs six different words", () => {
  const few = { id: "few", tone: "family", words: ["one", "two", "three"] };
  const same = { id: "same", tone: "family", words: ["cat", "Cat", " cat ", "dog", "owl", "fox", "bat"] };
  const odd = { id: "odd", tone: "family", words: ["Cat", "cat ", 7, "dog", "owl", "fox", "bat", "ant", "elk"] };
  assertEqual(start(3, [few, same, {}, { id: "none", tone: "family" }]).stage, "final");
  const state = toBrief(3, [few, odd, ITEMS[0]]);
  assertEqual(big(state).count, 2);
  assertEqual(big(state).choices.slice().sort(), ["Cat", "ant", "bat", "dog", "fox", "owl"]);
  const skip = reduce(state, { type: "skipQuestion" }, MODES);
  assertEqual(ofType(skip.effects, "flagItem")[0].itemId, "odd");
});

test("each round has a brief, the drawing, the reveal and the scores, with sound cues and no voice", () => {
  let state = start();
  assertEqual([state.phase.name, state.phase.remainingMs, state.phase.say], ["intro", 4000, null]);
  assertEqual([big(state).artistId, big(state).choices, big(state).ink], [null, [], []]);
  assertEqual(mine(state, "s1").role, "guess");
  const cues = [];
  const next = () => {
    const result = reduce(state, { type: "tick", ms: state.phase.remainingMs }, MODES);
    state = result.state;
    assertEqual(ofType(result.effects, "say"), []);
    cues.push([state.phase.name, state.phase.remainingMs, ...ofType(result.effects, "sfx").map((effect) => effect.name)]);
  };
  for (let count = 0; count < 5; count++) next();
  assertEqual(cues, [
    ["brief", BRIEF_MS, "land"], ["draw", DRAW_MS, "go"], ["reveal", REVEAL_MS, "reveal"],
    ["scores", 4000, "scores"], ["brief", BRIEF_MS, "land"],
  ]);
  assertEqual([BRIEF_MS, DRAW_MS, REVEAL_MS], [7000, 45000, 6000]);
  assertEqual(big(state).number, 2);
  assertEqual(big(state).choices.slice().sort(), WORDS.slice().sort());
});

test("the mode ends after the last round", () => {
  let state = toBrief(2, ITEMS, 12, "short");
  for (let round = 1; round <= 4; round++) {
    assertEqual([state.stage, big(state).number], ["playing", round]);
    state = nextBrief(state);
  }
  assertEqual(state.stage, "final");
});

test("the artists rotate in seat order and pass over a seat that is away or gone", () => {
  let state = toBrief(3);
  const first = artist(state);
  const second = seatAfter(state, first);
  const third = seatAfter(state, second);
  state = nextBrief(state);
  assertEqual(artist(state), second);
  state = nextBrief(state);
  assertEqual(artist(state), third);
  state = nextBrief(state);
  assertEqual(artist(state), first);
  // The next seat is away. The seat after it draws.
  state = apply(state, { type: "seatStatus", seatId: second, connected: false });
  assertEqual(artist(state), first);
  state = nextBrief(state);
  assertEqual(artist(state), third);
  state = apply(state, { type: "seatStatus", seatId: second, connected: true });
  // The artist leaves the game during the scores. The turn goes on from its position.
  state = expire(expire(expire(state)));
  assertEqual(state.phase.name, "scores");
  state = apply(state, { type: "seatLeft", seatId: third });
  state = expire(state);
  assertEqual([state.phase.name, artist(state)], ["brief", first]);
  state = nextBrief(state);
  assertEqual(artist(state), second);
});

test("an artist who goes away during the brief hands the turn on with a new word", () => {
  let state = toBrief(3);
  const first = artist(state);
  const word = target(state);
  const choices = big(state).choices;
  const phaseId = state.phase.id;
  state = apply(state, { type: "tick", ms: 3000 });
  state = apply(state, { type: "seatStatus", seatId: first, connected: false });
  assertEqual(artist(state), seatAfter(state, first));
  assertEqual([state.phase.name, state.phase.remainingMs], ["brief", BRIEF_MS]);
  assert(state.phase.id !== phaseId);
  assert(target(state) !== word);
  assertEqual(big(state).choices, choices);
  assertEqual([mine(state, first).role, mine(state, first).target], ["guess", null]);
  // The first artist comes back. The turn stays with the new artist.
  const back = apply(state, { type: "seatStatus", seatId: first, connected: true });
  assertEqual([artist(back), back.phase.id], [artist(state), state.phase.id]);
  // An artist who leaves the game during the brief also hands the turn on.
  let gone = toBrief(3);
  const next = seatAfter(gone, artist(gone));
  gone = apply(gone, { type: "seatLeft", seatId: artist(gone) });
  assertEqual([gone.phase.name, artist(gone)], ["brief", next]);
});

test("only the artist sees the word, and only the big screen gets the picture", () => {
  let state = toBrief(4);
  const id = artist(state);
  assertEqual(mine(state, id).role, "draw");
  assertEqual(big(state).choices[mine(state, id).target], mine(state, id).choices[target(state)]);
  assert(!("ack" in mine(state, id)));
  state = sketch(expire(state));
  assertEqual(state.phase.name, "draw");
  assertEqual([big(state).target, big(state).picks, big(state).changes], [null, null, null]);
  assertEqual(big(state).ink, [[packPoint(10, 10), packPoint(40, 40)]]);
  for (const other of guessers(state)) {
    const view = mine(state, other);
    assertEqual([view.role, view.target, view.open, view.right, view.change], ["guess", null, true, null, null]);
    assert(!("ink" in view) && !("ack" in view) && !("answered" in view) && !("picks" in view));
    assert(!JSON.stringify(view).includes(String(packPoint(40, 40))));
  }
  assertEqual([mine(state, id).ack, mine(state, id).answered], [1, 0]);
  assert(!("ink" in mine(state, id)));
  const word = target(state);
  state = expire(state);
  assertEqual(state.phase.name, "reveal");
  assertEqual(big(state).target, word);
  for (const seat of state.seats) {
    assertEqual(mine(state, seat.id).target, word);
    assert(!("ink" in mine(state, seat.id)) && !("ack" in mine(state, seat.id)));
  }
});

test("the host does the operations of the picture in order and one time only", () => {
  let state = toDraw();
  const id = artist(state);
  const p = packPoint;
  const first = { s: 0, o: [[OP.begin, p(1, 1), p(2, 2)], [OP.add, p(3, 3)]] };
  state = send(state, id, "ink", first);
  assertEqual(big(state).ink, [[p(1, 1), p(2, 2), p(3, 3)]]);
  assertEqual(mine(state, id).ack, 2);
  // A chunk after a gap and a chunk that the host has do nothing.
  assert(send(state, id, "ink", { s: 3, o: [[OP.begin, p(9, 9)]] }) === state);
  assert(send(state, id, "ink", first) === state);
  // A chunk that overlaps: the host does only the new operations.
  state = send(state, id, "ink", { s: 1, o: [[OP.add, p(3, 3)], [OP.begin, p(5, 5)], [OP.add, p(6, 6)]] });
  assertEqual(big(state).ink, [[p(1, 1), p(2, 2), p(3, 3)], [p(5, 5), p(6, 6)]]);
  assertEqual(mine(state, id).ack, 4);
  state = send(state, id, "ink", { s: 4, o: [[OP.undo]] });
  assertEqual([big(state).ink.length, mine(state, id).ack], [1, 5]);
  // After an undo, no stroke is open. The host confirms the operation and adds nothing.
  state = send(state, id, "ink", { s: 5, o: [[OP.add, p(7, 7)]] });
  assertEqual([big(state).ink, mine(state, id).ack], [[[p(1, 1), p(2, 2), p(3, 3)]], 6]);
  state = send(state, id, "ink", { s: 6, o: [[OP.clear], [OP.undo]] });
  assertEqual([big(state).ink, mine(state, id).ack], [[], 8]);
  assert(send(state, guessers(state)[0], "ink", { s: 8, o: [[OP.begin, p(1, 1)]] }) === state);
  // The picture is for one round only. Four phases later, the next artist has a blank paper.
  state = sketch(state);
  state = nextBrief(state);
  assertEqual([state.phase.name, big(state).ink], ["draw", []]);
  assertEqual(mine(state, artist(state)).ack, 0);
});

test("the host refuses a chunk that is not valid", () => {
  const state = toDraw();
  const id = artist(state);
  const bad = [
    null, 5, "x", [], {}, { s: 0 }, { o: [[OP.clear]] }, { s: 0, o: [] }, { s: 0, o: "x" },
    { s: -1, o: [[OP.clear]] }, { s: 0.5, o: [[OP.clear]] }, { s: "0", o: [[OP.clear]] },
    { s: 0, o: [[]] }, { s: 0, o: ["x"] }, { s: 0, o: [{ 0: 0, 1: 1 }] },
    { s: 0, o: [[OP.begin]] }, { s: 0, o: [[OP.add]] }, { s: 0, o: [[4, 1]] }, { s: 0, o: [["0", 1]] },
    { s: 0, o: [[OP.undo, 1]] }, { s: 0, o: [[OP.clear, 1]] },
    { s: 0, o: [[OP.begin, -1]] }, { s: 0, o: [[OP.begin, GRID * GRID]] }, { s: 0, o: [[OP.begin, 1.5]] },
    { s: 0, o: [[OP.begin, "1"]] }, { s: 0, o: [[OP.begin, 1], [OP.add, null]] },
    { s: 0, o: Array.from({ length: MAX_CHUNK_OPS + 1 }, () => [OP.clear]) },
    { s: 0, o: [[OP.begin, ...Array(MAX_CHUNK_POINTS + 1).fill(1)]] },
    { s: 0, o: [[OP.begin, ...Array(MAX_CHUNK_POINTS).fill(1)], [OP.add, 1]] },
  ];
  for (const value of bad) {
    assert(send(state, id, "ink", value) === state, "The host took " + String(JSON.stringify(value)).slice(0, 60));
  }
  assertEqual(big(state).open, false);
});

test("the largest chunk fits in a phone message and the host takes it", () => {
  const points = Array(MAX_CHUNK_POINTS / MAX_CHUNK_OPS).fill(GRID * GRID - 1);
  const ops = Array.from({ length: MAX_CHUNK_OPS }, (_, index) => [index ? OP.add : OP.begin, ...points]);
  assertEqual(countPoints(ops) - ops.length, MAX_CHUNK_POINTS);
  const message = {
    type: "intent", k: "k".repeat(40), n: Number.MAX_SAFE_INTEGER, i: Number.MAX_SAFE_INTEGER,
    phaseId: 999999, kind: "ink", value: { s: 999999, o: ops },
  };
  assert(JSON.stringify(message).length <= LIMITS.messageChars, "The chunk has " + JSON.stringify(message).length + " characters.");
  assert(checkPhoneMessage(message) !== null);
  let state = toDraw();
  state = send(state, artist(state), "ink", { s: 0, o: ops });
  assertEqual([big(state).ink.length, big(state).ink[0].length], [1, MAX_CHUNK_POINTS]);
});

test("a picture has 1500 points and 150 strokes at most", () => {
  let state = toDraw();
  const id = artist(state);
  const row = Array.from({ length: 200 }, (_, index) => packPoint(index, 5));
  let seq = 0;
  for (let count = 0; count < 8; count++) {
    state = send(state, id, "ink", { s: seq, o: [[OP.begin, ...row]] });
    seq += 1;
  }
  // The last stroke lost the points that had no room.
  assertEqual([countPoints(big(state).ink), big(state).ink[7].length], [MAX_POINTS, 100]);
  // The paper is full. The host confirms the operations and adds nothing.
  state = send(state, id, "ink", { s: seq, o: [[OP.begin, 1], [OP.add, 2]] });
  seq += 2;
  assertEqual([big(state).ink.length, countPoints(big(state).ink), mine(state, id).ack], [8, MAX_POINTS, seq]);
  // An undo makes room.
  state = send(state, id, "ink", { s: seq, o: [[OP.undo], [OP.begin, 1]] });
  assertEqual(countPoints(big(state).ink), 1401);

  let dots = toDraw();
  for (let count = 0; count < 10; count++) {
    dots = send(dots, artist(dots), "ink", { s: count * MAX_CHUNK_OPS, o: Array.from({ length: MAX_CHUNK_OPS }, () => [OP.begin, 7]) });
  }
  assertEqual([big(dots).ink.length, mine(dots, artist(dots)).ack], [MAX_STROKES, 160]);
});

test("guessing opens with the first line, the first tap locks and fast correct taps score more", () => {
  let state = toDraw(4);
  const id = artist(state);
  const [g1, g2, g3] = guessers(state);
  const right = target(state);
  const miss = wrong(state);
  assertEqual([big(state).open, mine(state, g1).open], [false, false]);
  assert(send(state, g1, "answer", right) === state);
  state = sketch(state);
  assertEqual([big(state).open, mine(state, g1).open], [true, true]);
  for (const value of [null, -1, CHOICES, 1.5, "1", [0], {}]) assert(send(state, g1, "answer", value) === state);
  assert(send(state, id, "answer", right) === state);
  state = apply(state, { type: "tick", ms: 9000 });
  state = send(state, g1, "answer", right);
  assert(send(state, g1, "answer", miss) === state);
  assertEqual([mine(state, g1).answer, mine(state, g2).answer], [right, null]);
  assertEqual([big(state).answered, mine(state, id).answered], [[g1], 1]);
  assert(!JSON.stringify(mine(state, g2)).includes("answered"));
  state = send(state, g2, "answer", right);
  assertEqual(state.phase.remainingMs, 36000);
  state = send(state, g3, "answer", miss);
  assertEqual(state.phase.remainingMs, 1000);
  state = expire(state);
  assertEqual(state.phase.name, "reveal");
  assertEqual([big(state).right, big(state).asked, big(state).answered], [2, 3, []]);
  assertEqual(big(state).picks, { [g1]: right, [g2]: right, [g3]: miss });
  // 1250 x (0.5 + 0.5 x 36 / 45) = 1125, rounded up to 1130. The artist gets the average of three.
  const changes = { [id]: 750, [g1]: 1130, [g2]: 1130, [g3]: 0 };
  assertEqual(big(state).changes, changes);
  assertEqual([mine(state, g1).change, mine(state, g3).change, mine(state, id).change], [1130, 0, 750]);
  assertEqual(scores(state), { [id]: 0, [g1]: 0, [g2]: 0, [g3]: 0 });
  state = expire(state);
  assertEqual(state.phase.name, "scores");
  assertEqual(scores(state), changes);
  assertEqual(big(state).changes, changes);
});

test("with two players, the artist and the guesser get the same points", () => {
  let state = sketch(toDraw(2));
  const id = artist(state);
  const [other] = guessers(state);
  state = apply(state, { type: "tick", ms: 22500 });
  state = send(state, other, "answer", target(state));
  assertEqual(state.phase.remainingMs, 1000);
  state = expire(expire(state));
  assertEqual(scores(state), { [id]: 940, [other]: 940 });

  let lost = sketch(toDraw(2));
  lost = send(lost, guessers(lost)[0], "answer", wrong(lost));
  lost = expire(lost);
  assertEqual([big(lost).right, big(lost).asked], [0, 1]);
  lost = expire(lost);
  assertEqual(lost.seats.map((seat) => seat.score), [0, 0]);
});

test("the clock does not wait for an away guesser, and an answer stays when its seat goes away", () => {
  let state = sketch(toDraw(4));
  const id = artist(state);
  const [g1, g2, g3] = guessers(state);
  state = send(state, g1, "answer", target(state));
  state = apply(state, { type: "seatStatus", seatId: g3, connected: false });
  state = apply(state, { type: "seatStatus", seatId: g1, connected: false });
  assertEqual(state.phase.remainingMs, DRAW_MS);
  state = send(state, g2, "answer", wrong(state));
  assertEqual(state.phase.remainingMs, 1000);
  state = expire(state);
  assertEqual([big(state).right, big(state).asked], [1, 2]);
  const changes = { [id]: 630, [g1]: 1250, [g2]: 0, [g3]: 0 };
  assertEqual(big(state).changes, changes);
  assertEqual(scores(expire(state)), changes);
});

test("an away artist with a blank picture ends the drawing early", () => {
  let blank = toDraw(3);
  blank = apply(blank, { type: "seatStatus", seatId: artist(blank), connected: false });
  assertEqual(blank.phase.remainingMs, 1000);
  blank = expire(blank);
  assertEqual([blank.phase.name, big(blank).right, big(blank).asked], ["reveal", 0, 2]);
  // With a line on the paper, the guessers keep their time.
  let drawn = sketch(toDraw(3));
  drawn = apply(drawn, { type: "seatStatus", seatId: artist(drawn), connected: false });
  assertEqual(drawn.phase.remainingMs, DRAW_MS);
});

test("the artist can end the brief after two seconds", () => {
  let state = toBrief(3);
  const id = artist(state);
  assert(send(state, guessers(state)[0], "ready") === state);
  state = apply(state, { type: "tick", ms: 500 });
  state = send(state, id, "ready");
  assertEqual([state.phase.name, state.phase.remainingMs], ["brief", 1500]);
  assert(send(state, id, "ready") === state);
  state = apply(state, { type: "tick", ms: 1500 });
  assertEqual([state.phase.name, state.phase.remainingMs], ["draw", DRAW_MS]);
  let late = apply(toBrief(3), { type: "tick", ms: 2500 });
  late = send(late, artist(late), "ready");
  assertEqual([late.phase.name, late.phase.remainingMs], ["draw", DRAW_MS]);
});

test("a skip gives no points and flags the item, but not in the scores", () => {
  let state = sketch(toDraw(3));
  state = send(state, guessers(state)[0], "answer", target(state));
  const skip = reduce(state, { type: "skipQuestion" }, MODES);
  assertEqual(ofType(skip.effects, "flagItem"), [{ type: "flagItem", modeId: "draw", pack: "draw", itemId: "dr-1", reason: "skip" }]);
  assertEqual([skip.state.phase.name, big(skip.state).number, big(skip.state).ink], ["brief", 2, []]);
  assertEqual(skip.state.seats.map((seat) => seat.score), [0, 0, 0]);

  state = expire(expire(state));
  assertEqual(state.phase.name, "scores");
  const total = scores(state);
  const after = reduce(state, { type: "skipQuestion" }, MODES);
  assertEqual(ofType(after.effects, "flagItem"), []);
  assertEqual([after.state.phase.name, big(after.state).number], ["brief", 2]);
  assertEqual(scores(after.state), total);

  const intro = reduce(start(), { type: "skipQuestion" }, MODES);
  assertEqual(ofType(intro.effects, "flagItem"), []);
  assertEqual([intro.state.phase.name, big(intro.state).number], ["brief", 1]);
  const last = reduce(toDraw(3, ITEMS.slice(0, 1)), { type: "skipQuestion" }, MODES);
  assertEqual(last.state.stage, "final");
});

test("a pause keeps the picture, and the mode hears about the seats after the pause", () => {
  let state = sketch(toDraw(3));
  const id = artist(state);
  const ink = big(state).ink;
  state = apply(state, { type: "pause" });
  assert(send(state, id, "ink", { s: 1, o: [[OP.clear]] }) === state);
  state = apply(state, { type: "resume" });
  assertEqual([big(state).ink, mine(state, id).ack, state.phase.remainingMs], [ink, 1, DRAW_MS]);

  let brief = toBrief(3);
  const first = artist(brief);
  brief = apply(brief, { type: "pause" });
  brief = apply(brief, { type: "seatStatus", seatId: first, connected: false });
  assertEqual(artist(brief), first);
  brief = apply(brief, { type: "resume" });
  assertEqual([brief.phase.name, artist(brief)], ["brief", seatAfter(brief, first)]);
});

test("the last mode of a show counts one and a half times", () => {
  let state = apply(lobby(2), {
    type: "startShow", modes: ["warmup", "draw"], length: "short", lastIsFull: false, items: { warmup: [], draw: ITEMS },
  });
  assertEqual(state.stage, "between");
  state = apply(state, { type: "nextMode" });
  assertEqual([state.stage, state.mode.id, state.mode.weight, state.phase.name], ["playing", "draw", 1.5, "intro"]);
  state = sketch(expire(expire(state)));
  const id = artist(state);
  const [other] = guessers(state);
  state = send(state, other, "answer", target(state));
  state = expire(state);
  assertEqual(big(state).changes, { [id]: 1875, [other]: 1875 });
  assertEqual(mine(state, other).change, 1875);
  assertEqual(scores(expire(state)), { [id]: 1875, [other]: 1875 });
});

test("the host gives the full picture back to the artist phone only on request, in one message", () => {
  // Ten seats with the longest names and avatar ids make the largest view.
  let state = createGame("BKTR", 7);
  for (let index = 1; index <= 10; index++) {
    const seat = { id: "s" + index, name: "\ud83d\udc23".repeat(16), avatar: ("avatar-" + index).padEnd(32, "x") };
    state = apply(state, { type: "seatJoined", seat });
  }
  assertEqual(state.seats.length, 10);
  state = apply(state, { type: "startShow", modes: ["draw"], length: "full", lastIsFull: false, items: { draw: ITEMS } });
  state = expire(expire(state));
  const id = artist(state);
  // The largest picture: all strokes, all points, and each point with five digits.
  const stroke = Array(MAX_POINTS / MAX_STROKES).fill(GRID * GRID - 1);
  let seq = 0;
  while (seq < MAX_STROKES) {
    const count = Math.min(MAX_CHUNK_OPS, MAX_STROKES - seq);
    state = send(state, id, "ink", { s: seq, o: Array.from({ length: count }, () => [OP.begin, ...stroke]) });
    seq += count;
  }
  assertEqual([big(state).ink.length, countPoints(big(state).ink), mine(state, id).ack], [MAX_STROKES, MAX_POINTS, MAX_STROKES]);
  assert(!("ink" in mine(state, id)));
  assert(send(state, guessers(state)[0], "sync", 1) === state);
  assert(send(state, id, "sync", 0) === state);
  state = send(state, id, "sync", 1);
  assert(send(state, id, "sync", 1) === state);
  assertEqual(mine(state, id).ink, big(state).ink);
  for (const other of guessers(state)) assert(!("ink" in mine(state, other)));
  const message = { type: "view", e: 1234567890123, n: 1234567, view: seatView(state, MODES, id) };
  const bytes = new TextEncoder().encode(JSON.stringify(message)).length;
  assert(bytes < MAX_MESSAGE_BYTES - 2000, "The view has " + bytes + " bytes.");
  // The phone stops the echo. A new chunk stops it too.
  const quiet = send(state, id, "sync", 0);
  assert(!("ink" in mine(quiet, id)));
  const drawn = send(state, id, "ink", { s: seq, o: [[OP.undo]] });
  assert(!("ink" in mine(drawn, id)));
  assertEqual(mine(drawn, id).ack, seq + 1);
});

test("the pen sends lost chunks again until the host has all operations", () => {
  let state = toDraw(3);
  const id = artist(state);
  const pen = new Pen(mine(state, id).ack);
  const sent = [];
  let lose = false;
  let now = 0;
  const post = (chunk) => {
    sent.push(chunk.s);
    if (!lose) state = send(state, id, "ink", chunk);
    return true;
  };
  const beat = () => {
    pen.flush(post, now);
    pen.heard(mine(state, id).ack, now);
    now += FLUSH_MS;
  };
  pen.down(10, 10);
  pen.move(60, 60);
  beat();
  lose = true;
  pen.move(120, 60);
  beat();
  lose = false;
  pen.move(120, 120);
  pen.up();
  beat();
  // The host has the first operation only. The third came after a gap.
  assertEqual(sent, [0, 1, 2]);
  assertEqual([mine(state, id).ack, big(state).ink], [1, [[packPoint(10, 10), packPoint(60, 60)]]]);
  for (let count = 0; count < 12 && pen.ops.length; count++) beat();
  assertEqual(sent, [0, 1, 2, 1]);
  assert(now - FLUSH_MS >= RESEND_MS);
  assertEqual([mine(state, id).ack, pen.ops.length, pen.stalled], [3, 0, false]);
  assertEqual(big(state).ink, pen.strokes);
  assertEqual(pen.strokes, [[packPoint(10, 10), packPoint(60, 60), packPoint(120, 60), packPoint(120, 120)]]);
});

test("the pen sends one probe at a time while the host does not answer", () => {
  const pen = new Pen();
  const sent = [];
  const post = (chunk) => {
    sent.push([chunk.s, chunk.o.length]);
    return true;
  };
  pen.down(10, 10);
  pen.up();
  pen.flush(post, 0);
  pen.down(50, 50);
  pen.up();
  for (let now = FLUSH_MS; now < RESEND_MS; now += FLUSH_MS) pen.flush(post, now);
  assertEqual(sent, [[0, 1], [1, 1]]);
  // The time is up: one chunk with all operations that the host did not confirm.
  pen.flush(post, RESEND_MS);
  assertEqual([sent.length, sent[2], pen.stalled], [3, [0, 2], true]);
  pen.down(90, 90);
  pen.up();
  for (let now = RESEND_MS + FLUSH_MS; now < 2 * RESEND_MS; now += FLUSH_MS) pen.flush(post, now);
  assertEqual(sent.length, 3);
  pen.flush(post, 2 * RESEND_MS);
  assertEqual([sent.length, sent[3]], [4, [0, 3]]);
  assert(pen.heard(3, 2 * RESEND_MS + 1));
  assertEqual([pen.ops.length, pen.base, pen.stalled], [0, 3, false]);
  // A chunk that did not go out stays with the pen.
  pen.down(20, 90);
  pen.up();
  assert(!pen.flush(() => false, 3 * RESEND_MS));
  assert(pen.flush(post, 3 * RESEND_MS + FLUSH_MS));
  assertEqual(sent[4], [3, 1]);
});

test("the pen keeps the picture, its undo and its clear in step with the host", () => {
  const p = packPoint;
  const pen = new Pen();
  assert(!pen.undo() && !pen.clear());
  assert(pen.down(10, 10));
  assert(!pen.move(11, 11));
  assert(pen.move(20, 10));
  pen.up();
  assert(!pen.move(40, 40));
  assertEqual(pen.strokes, [[p(10, 10), p(20, 10)]]);
  assert(pen.down(100, 100));
  pen.up();
  assert(pen.undo());
  assertEqual([pen.strokes.length, pen.points], [1, 2]);
  assert(pen.clear());
  assertEqual([pen.strokes.length, pen.points], [0, 0]);
  const chunks = [];
  pen.flush((chunk) => chunks.push(chunk) > 0, 0);
  assertEqual(chunks, [{ s: 0, o: [[OP.begin, p(10, 10), p(20, 10)], [OP.begin, p(100, 100)], [OP.undo], [OP.clear]] }]);

  // A full paper: the pen and the host stop at the same point.
  let state = toDraw(3);
  const id = artist(state);
  const full = new Pen();
  for (let row = 0; row < 25; row++) {
    full.down(0, row * 10);
    for (let step = 1; step < 75; step++) full.move(step * 4, row * 10);
    full.up();
  }
  assertEqual([full.points, full.strokes.length, full.full], [MAX_POINTS, 20, true]);
  assert(!full.down(5, 5));
  let now = 0;
  for (let count = 0; count < 40 && (full.ops.length || full.open); count++) {
    full.flush((chunk) => {
      assert(JSON.stringify(chunk).length < LIMITS.messageChars - 300);
      state = send(state, id, "ink", chunk);
      return true;
    }, now);
    full.heard(mine(state, id).ack, now);
    now += FLUSH_MS;
  }
  assertEqual(full.ops.length, 0);
  assertEqual(big(state).ink, full.strokes);
  assert(full.undo());
  assert(full.down(5, 5));
});

test("after a reload, the pen waits for the picture of the host", () => {
  const pen = new Pen(5);
  assert(!pen.synced && !pen.down(1, 1) && !pen.undo());
  assert(!pen.flush(() => true, 0));
  assert(pen.heard(7, 0));
  pen.adopt([[1, 2, 3], [4]], 7);
  assertEqual([pen.synced, pen.points, pen.base, pen.strokes], [true, 4, 7, [[1, 2, 3], [4]]]);
  assert(pen.down(9, 9));
  pen.up();
  const seen = [];
  pen.flush((chunk) => seen.push(chunk.s) > 0, 0);
  assertEqual(seen, [7]);
  assert(pen.heard(8, 10));
  assertEqual(pen.ops.length, 0);
  // The host has a number that the pen cannot explain. The pen asks for the picture again.
  assert(!pen.heard(11, 20));
  assert(!pen.synced && !pen.down(2, 2));
  const old = new Pen();
  old.adopt([], 4);
  assert(!old.heard(3, 0));
});

test("the scoreboard marks show who guessed, who was right and the points", () => {
  let state = sketch(toDraw(4));
  const id = artist(state);
  const [g1, g2, g3] = guessers(state);
  state = send(state, g1, "answer", target(state));
  let marks = fineLineMarks(hostView(state, MODES));
  assertEqual(fineLineProgress({ mode: { view: { number: 0, count: 8 } } }), "8 rounds");
  assertEqual(fineLineProgress(hostView(state, MODES)), "Round 1 of 8");
  assertEqual([marks[id], marks[g1].kind, marks[g2].kind, marks[g3].kind], [undefined, "done", "wait", "wait"]);
  state = send(state, g2, "answer", wrong(state));
  state = expire(state);
  marks = fineLineMarks(hostView(state, MODES));
  assertEqual([marks[g1].kind, marks[g2].kind, marks[g3].kind], ["good", "bad", "none"]);
  assertEqual([marks[id].kind, marks[id].text], ["up", "+420"]);
  state = expire(state);
  marks = fineLineMarks(hostView(state, MODES));
  assertEqual([marks[g1].text, marks[g2], marks[g3], marks[id].text], ["+1,250", undefined, undefined, "+420"]);
});

test("the painter draws a dot for one point and a smooth line for more points", () => {
  const strokes = [[packPoint(0, 0)], [packPoint(0, 0), packPoint(10, 0), packPoint(20, 0), packPoint(30, 0)]];
  const context = stubContext();
  paintInk(context, strokes, GRID, "#123456");
  assertEqual(context.calls.map((call) => call[0]),
    ["beginPath", "arc", "fill", "beginPath", "moveTo", "quadraticCurveTo", "quadraticCurveTo", "lineTo", "stroke"]);
  assertEqual([context.strokeStyle, context.fillStyle, context.lineCap, context.lineJoin], ["#123456", "#123456", "round", "round"]);
  assert(context.lineWidth > 4 && context.lineWidth < 4.5);
  // With the side of the grid, one cell is one unit. A point is the centre of its cell.
  assertEqual(context.calls[4], ["moveTo", 0.5, 0.5]);
  assertEqual(context.calls[5], ["quadraticCurveTo", 10.5, 0.5, 15.5, 0.5]);
  assertEqual(context.calls[7], ["lineTo", 30.5, 0.5]);
  const part = stubContext();
  paintInk(part, strokes, GRID, "#000", 3);
  assertEqual(part.calls.map((call) => call[0]), ["beginPath", "arc", "fill", "beginPath", "moveTo", "lineTo", "stroke"]);
  assertEqual(part.calls[5], ["lineTo", 10.5, 0.5]);
  const none = stubContext();
  paintInk(none, strokes, GRID, "#000", 0);
  assertEqual(none.calls, []);
});

test("a point is one whole number, and a position outside the paper goes to the edge", () => {
  assertEqual(packPoint(0, 0), 0);
  assertEqual(packPoint(GRID - 1, GRID - 1), GRID * GRID - 1);
  assertEqual(packPoint(-5, 1000), (GRID - 1) * GRID);
  assertEqual(packPoint(1.4, 2.6), 3 * GRID + 1);
  assertEqual(packPoint(NaN, "x"), 0);
  assertEqual(countPoints([[1, 2], [3]]), 3);
  assert(String(GRID * GRID - 1).length <= 5);
});

test("the pack has forty or more family sets of six different short words", async () => {
  const pack = await (await fetch("/site/content/packs/draw.json")).json();
  assert(pack.length >= 40);
  const all = new Set();
  pack.forEach((item, index) => {
    assertEqual(item.id, "dr-" + String(index + 1).padStart(4, "0"));
    assertEqual(item.tone, "family");
    assertEqual(Object.keys(item), ["id", "tone", "words"]);
    assertEqual([item.words.length, new Set(item.words).size], [CHOICES, CHOICES]);
    for (const word of item.words) {
      assert(/^[a-z]+( [a-z]+){0,2}$/.test(word) && word.length <= 20, item.id + " has the word " + word);
      assert(!all.has(word), "Two sets have the word " + word);
      all.add(word);
    }
  });
  // The mode can play each set.
  for (let from = 0; from < pack.length; from += 8) {
    const items = pack.slice(from, from + 8);
    assertEqual(big(toBrief(3, items)).count, items.length);
  }
});
