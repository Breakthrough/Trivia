import { assert, assertEqual, test } from "../harness.js";
import { apply, big, expire, ITEMS, mine, send, start, toWrite, vote } from "../bluff-tools.js";
import { join } from "../helpers.js";
import { createGame, hostView, loadState, playableModes, reduce, saveState, seatView } from "../../site/js/game/engine.js";
import { modes } from "../../site/js/game/modes/index.js";
import { cleanLie, liePages, mode } from "../../site/js/game/modes/bluff.js";
import { answersMatch } from "../../site/js/game/text-match.js";

test("bluff needs three people and uses the right title, length and rating", () => {
  assert(!playableModes(start(2), modes).includes(mode));
  assertEqual(start(2).stage, "lobby");
  assertEqual(mode.itemCount("short"), 2);
  assertEqual(mode.itemCount("full"), 4);
  assertEqual(hostView(start(), modes).mode.title, "Hogwash");
  assertEqual(hostView(start(3, ITEMS, 1, "cheeky"), modes).mode.title, "Bulls**t");
  assertEqual(start(3, [{ ...ITEMS[0], tone: "spicy" }]).stage, "final");
  assertEqual(start(3, []).stage, "final");
});

test("Medium offers six choices and hides each player's own lie", () => {
  let state = toWrite(3, ITEMS.map((item) => ({ ...item, difficulty: "medium" })));
  ["Paris", "London", "New York"].forEach((city, i) => { state = send(state, i + 1, "write", city); });
  state = expire(state);
  assertEqual(state.phase.name, "pick");
  assertEqual(big(state).options.length, 6);
  assertEqual(mine(state, 1).options.length, 5);
});

test("the narrator reads the prompt before writing and gives the answer only after the lies", () => {
  let state = start();
  assertEqual(state.phase.name, "intro");
  assertEqual(big(state).prompt, null);
  const next = reduce(state, { type: "narrationDone", phaseId: state.phase.id }, modes);
  state = next.state;
  assertEqual(next.effects[0].lines, ["bluff/bl-1/q"]);
  assertEqual(big(state).prompt, ITEMS[0].prompt);
  assertEqual(state.phase.name, "reading");
  assert(send(state, 1, "write", "Berlin") === state);
  state = apply(state, { type: "narrationDone", phaseId: state.phase.id });
  assertEqual([state.phase.name, state.phase.remainingMs], ["write", 40000]);
  state = expire(state);
  assertEqual([state.phase.name, state.phase.remainingMs], ["pick", 25000]);
  state = expire(state);
  assertEqual([state.phase.name, state.phase.remainingMs], ["lies", 5500]);
  assertEqual(big(state).reveal.length, 5);
  assert(big(state).reveal.every((row) => !row.truth));
  state = expire(state);
  assertEqual(state.phase.name, "reveal");
  assertEqual(state.phase.say.lines, ["bluff/bl-1/a", "bluff/bl-1/fact"]);
  assertEqual(mine(state, 1).truth, "Ottawa");
  state = apply(state, { type: "narrationDone", phaseId: state.phase.id });
  state = apply(state, { type: "tick", ms: 5499 });
  assertEqual(state.phase.name, "reveal");
  state = apply(state, { type: "tick", ms: 1 });
  assertEqual([state.phase.name, state.phase.remainingMs], ["scores", 4000]);
});

test("the game cleans text, limits a lie to 40 characters and locks a final answer", () => {
  const emoji = "\ud83d\udc23";
  assertEqual(cleanLie("  bad\n  data\u202e\t text  "), "bad data text");
  assertEqual(cleanLie("\ud800hi"), "hi");
  assertEqual(cleanLie(emoji.repeat(42)), emoji.repeat(40));
  assertEqual(cleanLie({}), "");
  let state = toWrite();
  for (const value of [null, undefined, true, 0, [], {}, " ", "\n\t"]) {
    assert(send(state, 1, "write", value) === state);
  }
  state = send(state, 1, "draft", "Bytown");
  assert(!mine(state, 1).matchedTruth && !mine(state, 1).submitted);
  assertEqual(big(state).answered, []);
  state = send(state, 1, "write", "New\n  York");
  assert(send(state, 1, "draft", "Berlin") === state);
  assert(send(state, 1, "write", "Ottawa") === state);
  assertEqual(mine(state, 1).draft, "New York");
  assertEqual(big(state).answered, ["s1"]);
  assert(!JSON.stringify(mine(state, 2)).includes("New York"));
  assert(!JSON.stringify(big(state)).includes("New York"));
});

test("the deadline adopts drafts including aliases, and ignores cleared drafts", () => {
  let state = send(toWrite(), 1, "draft", "The Bytown");
  state = send(state, 2, "draft", "Thunder Bay");
  state = send(state, 3, "draft", "Other");
  state = send(state, 3, "draft", "");
  state = expire(state);
  assert(mine(state, 1).matchedTruth);
  assert(mine(state, 2).submitted && !mine(state, 3).submitted);
  assert(!mine(state, 2).options.some((o) => o.text === "Thunder Bay"));
  assertEqual(big(state).options.length, 6);
  assert(big(state).options.some((o) => o.text === "Thunder Bay"));
  assert(!big(state).options.some((o) => o.text === "Other" || o.text === "The Bytown"));
  assert(!mine(state, 1).canPick);
  assert(mine(state, 3).canPick);
  assert(vote(state, 1, "Ottawa", true) === state);
  state = vote(state, 2, "Ottawa", true);
  state = vote(state, 3, "Thunder Bay");
  assertEqual(state.phase.remainingMs, 1000);
  state = expire(expire(expire(state)));
  assertEqual(state.seats.map((seat) => seat.score), [500, 2500, 0]);
});

test("a merged lie hides from all authors and shares its points", () => {
  let state = send(toWrite(4), 1, "write", "The Desert");
  state = send(state, 2, "write", "deserts");
  state = send(state, 3, "write", "Toronto");
  state = send(state, 4, "write", "ottowa");
  assert(mine(state, 4).matchedTruth);
  assertEqual(state.phase.remainingMs, 1000);
  state = expire(state);
  const options = big(state).options;
  assertEqual(options.length, 6);
  assertEqual(options.filter((o) => o.text === "Toronto").length, 1);
  assertEqual(options.filter((o) => answersMatch(o.text, "desert")).length, 1);
  assert(options.every((o) => Object.keys(o).sort().join(",") === "id,text"));
  for (const id of [1, 2]) {
    assert(!mine(state, id).options.some((o) => o.text === "The Desert"));
    assert(vote(state, id, "The Desert", true) === state);
  }
  assert(!mine(state, 3).options.some((o) => o.text === "Toronto"));
  state = vote(state, 1, "Toronto");
  state = vote(state, 2, "Toronto");
  state = vote(state, 3, "The Desert");
  state = expire(expire(state));
  const rows = big(state).reveal;
  assertEqual(rows.map((row) => row.pickers.length), [0, 0, 0, 1, 2, 0]);
  assertEqual(rows[3].writers, ["s1", "s2"]);
  assertEqual(rows[4].writers, ["s3"]);
  assertEqual(rows[3].bonus, 500);
  assertEqual(rows[4].bonus, 1000);
  assertEqual(mine(state, 1).reveal[3].bonus, 500);
  assert(!rows[0].bonus && !rows[5].bonus);
  assert(rows[5].truth);
  assertEqual(big(state).changes, { s1: 500, s2: 500, s3: 1000, s4: 500 });
});

test("identical symbol-only lies merge with player and house choices without merging different symbols", () => {
  const item = { ...ITEMS[0], lies: ["???", "!!!", "!!!", "London", "Toronto"] };
  let state = send(toWrite(4, [item]), 1, "write", "???");
  state = send(state, 2, "draft", " ??? ");
  state = expire(state);
  assertEqual(big(state).options.map((row) => row.text).sort(), ["!!!", "???", "London", "Ottawa", "Toronto"]);
  for (const id of [1, 2]) {
    assert(!mine(state, id).options.some((row) => row.text === "???"));
    assert(vote(state, id, "???") === state);
  }
  state = expire(expire(vote(vote(state, 3, "???"), 4, "???")));
  assertEqual(big(state).reveal.find((row) => row.text === "???").writers, ["s1", "s2"]);
  assertEqual(big(state).changes, { s1: 500, s2: 500, s3: 0, s4: 0 });
});

test("the last tapped bluff answer counts at timeout without locking or risking a penalty", () => {
  let state = expire(toWrite());
  const house = big(state).options.find((row) => row.text !== "Ottawa");
  const truth = big(state).options.find((row) => row.text === "Ottawa");
  const other = mine(state, 2);
  state = send(state, 1, "hold", { id: house.id, double: false });
  state = send(state, 1, "hold", { id: truth.id, double: true });
  assertEqual(mine(state, 1).selection, truth.id);
  assertEqual(mine(state, 1).pick, null);
  assertEqual(mine(state, 2), other);
  state = vote(state, 2, "Ottawa", true);
  state = vote(state, 3, "Ottawa");
  assert(send(state, 2, "hold", { id: house.id, double: false }) === state);
  assertEqual(big(state).answered, ["s2", "s3"]);
  assertEqual(state.phase.remainingMs, 25000);
  assertEqual(mine(expire(expire(state)), 1).pick.id, truth.id);
  assertEqual(big(expire(expire(state))).changes, { s1: 1000, s2: 1500, s3: 1000 });
  state = vote(state, 1, "Ottawa", true);
  assertEqual(state.phase.remainingMs, 1000);
  assertEqual(big(expire(expire(state))).changes.s1, 1500);
});

test("without answer changes, a locked pick and its Double Down stay private and final", () => {
  let state = expire(toWrite());
  const [house] = big(state).options.filter((row) => row.text !== "Ottawa");
  for (const value of [null, {}, { id: house.id }, { id: house.id, double: 1 }, { id: "missing", double: true }]) {
    assert(send(state, 1, "pick", value) === state);
  }
  const other = mine(state, 2);
  state = vote(state, 1, house.text, true);
  assertEqual(mine(state, 1).pick, { id: house.id, double: true });
  assertEqual(mine(state, 2), other);
  assertEqual(big(state).answered, ["s1"]);
  for (const view of [big(state), mine(state, 1), mine(state, 2)]) {
    assertEqual([view.truth, view.fact, view.reveal], [null, null, []]);
    assert(!JSON.stringify(view).includes("Bytown"));
  }
  assert(vote(state, 1, "Ottawa", true) === state);
  assert(vote(state, 1, house.text, false) === state);
  assert(!mine(state, 1).canChange);
  state = vote(state, 2, house.text, true);
  state = vote(state, 3, "Ottawa");
  state = expire(expire(state));
  assertEqual(big(state).changes, { s1: -500, s2: -500, s3: 1000 });
  assertEqual(mine(state, 2).change, -500);
  assertEqual(state.seats.map((seat) => seat.score), [0, 0, 0]);
  state = expire(state);
  assertEqual(state.seats.map((seat) => seat.score), [-500, -500, 1000]);
  assertEqual(loadState(saveState(state), modes).seats[1].score, -500);
  state = expire(expire(expire(state)));
  const wrong = big(state).options.find((o) => o.text !== "Ottawa");
  state = vote(state, 1, wrong.text, true);
  state = expire(expire(expire(state)));
  assertEqual(mine(state, 1).change, -500);
  assertEqual(state.seats.map((seat) => seat.score), [-1000, -500, 1000]);
});

test("a saved host review opens on a fresh vote with the existing ballot", () => {
  // Old hosts saved a prepared ballot before the vote, possibly with a removed draft.
  const saved = JSON.parse(saveState(expire(toWrite())));
  const options = saved.mode.data.options;
  saved.mode.data.drafts = { s1: "Berlin" };
  saved.mode.data.submitted = ["s1"];
  saved.mode.data.removed = ["s1"];
  saved.mode.data.nextId = 9;
  options.push({ id: "o8", text: "Calgary", writers: [], truth: false });
  Object.assign(saved.phase, { name: "review", totalMs: 8000, remainingMs: 100, elapsedMs: 7900 });
  const loaded = loadState(JSON.stringify(saved), modes);
  assert(loaded.paused && loaded.held);
  assertEqual([loaded.phase.name, loaded.phase.id, loaded.phase.remainingMs], ["pick", saved.phase.id + 1, 25000]);
  assertEqual(big(loaded).options.map((o) => o.text).sort(), options.map((o) => o.text).sort());
  assertEqual(big(loaded).options.map((o) => o.id), ["o1", "o2", "o3", "o4", "o5", "o6", "o7"]);
  let state = apply(loaded, { type: "resume" });
  assert(state.seats.every((seat) => !seat.connected));
  assertEqual([state.phase.name, state.phase.remainingMs], ["pick", 25000]);
  state = apply(state, { type: "tick", ms: 5000 });
  state = apply(state, { type: "seatStatus", seatId: "s1", connected: true });
  state = vote(state, 1, "Ottawa");
  assertEqual(state.phase.remainingMs, 1000);
  assertEqual(mine(expire(expire(state)), 1).change, 1000);
});

test("a reload during writing gives away seats the full voting time", () => {
  let state = loadState(saveState(send(toWrite(), 1, "draft", "Madrid")), modes);
  state = expire(apply(state, { type: "resume" }));
  assertEqual([state.phase.name, state.phase.remainingMs], ["pick", 25000]);
  assert(big(state).options.some((row) => row.text === "Madrid"));
});

test("a losing Double Down can leave the whole table tied below zero", () => {
  let state = expire(toWrite(3, [ITEMS[0]]));
  const wrong = big(state).options.find((o) => o.text !== "Ottawa");
  for (let i = 1; i <= 3; i++) state = vote(state, i, wrong.text, true);
  state = expire(expire(expire(state)));
  assertEqual(state.seats.map((seat) => seat.score), [-500, -500, -500]);
  state = expire(state);
  assertEqual(state.stage, "final");
  const loaded = loadState(saveState(state), modes);
  assertEqual(hostView(loaded, modes).seats.map((seat) => seat.rank), [1, 1, 1]);
});

test("Hogwash leaves the individual lie cues to the display clock", () => {
  let state = start();
  for (const [phase, cue] of [["reading", null], ["write", "go"], ["pick", "go"], ["lies", null],
    ["reveal", "reveal"], ["scores", "scores"]]) {
    const result = reduce(state, { type: "tick", ms: state.phase.remainingMs }, modes);
    state = result.state;
    assertEqual(state.phase.name, phase);
    assertEqual(result.effects.filter((e) => e.type === "sfx"), cue ? [{ type: "sfx", name: cue }] : []);
    if (phase === "reveal") {
      const speech = result.effects.find((e) => e.type === "say");
      assertEqual(speech.lines, ["bluff/bl-1/a", "bluff/bl-1/fact"]);
      assertEqual(speech.phaseId, state.phase.id);
    }
  }
});

test("both difficulties add house lies only to reach six choices and keep every player lie", () => {
  for (const difficulty of ["medium", "hard"]) {
    for (let count = 0; count <= 10; count++) {
      let state = toWrite(10, [{ ...ITEMS[0], difficulty }]);
      for (let i = 1; i <= count; i++) state = send(state, i, "write", "Town " + i);
      const options = expire(state).mode.data.options;
      assertEqual(options.length, Math.max(6, count + 1));
      assertEqual(options.filter((o) => o.truth).length, 1);
      for (let i = 1; i <= count; i++) assert(options.some((o) => o.writers.includes("s" + i)));
      const house = options.filter((o) => !o.truth && !o.writers.length);
      assertEqual(house.length, Math.max(0, 5 - count));
    }
  }
});

test("a short house list never pads the ballot with duplicates or truth aliases", () => {
  const item = { ...ITEMS[0], lies: ["Ottawa", "Bytown", "London", "London", "Toronto"] };
  const state = expire(send(toWrite(3, [item]), 1, "write", "Toronto"));
  assertEqual(big(state).options.map((o) => o.text).sort(), ["London", "Ottawa", "Toronto"]);
  assertEqual(mine(state, 1).options.length, 2);
});

test("all players who found the truth skip picking and a skip voids awards", () => {
  let state = toWrite();
  for (let i = 1; i <= 3; i++) state = send(state, i, "write", "Ottawa");
  state = expire(state);
  assertEqual(state.phase.remainingMs, 1000);
  state = expire(expire(state));
  assertEqual(big(state).changes, { s1: 500, s2: 500, s3: 500 });
  const skipped = reduce(state, { type: "skipQuestion" }, modes);
  assertEqual(skipped.effects.find((e) => e.type === "flagItem"),
    { type: "flagItem", reason: "skip", pack: "bluff", modeId: "bluff", itemId: "bl-1" });
  assertEqual(skipped.state.seats.map((seat) => seat.score), [0, 0, 0]);
  assertEqual(big(skipped.state).number, 2);
});

test("the game waits only for connected players and ignores a removed seat", () => {
  let state = send(toWrite(4), 1, "write", "Berlin");
  state = send(state, 2, "write", "Madrid");
  state = send(state, 3, "write", "Warsaw");
  state = apply(state, { type: "seatLeft", seatId: "s3" });
  state = apply(state, { type: "seatStatus", seatId: "s4", connected: false });
  assertEqual(state.phase.remainingMs, 1000);
  state = expire(state);
  assert(!big(state).options.some((o) => o.text === "Warsaw"));
  state = vote(state, 1, "Madrid");
  state = vote(state, 2, "Ottawa");
  assertEqual(state.phase.remainingMs, 1000);
  state = expire(expire(expire(state)));
  assertEqual(state.seats.map((seat) => seat.score), [0, 2000, 0]);
});

test("the last mode scales the real score changes as well as the board", () => {
  let state = createGame("BKTR", 1);
  for (let i = 1; i <= 3; i++) state = apply(state, join(i));
  state = apply(state, { type: "startShow", modes: ["rapid-fire", "bluff"], length: "short",
    lastIsFull: false, items: { "rapid-fire": [], bluff: ITEMS } });
  state = apply(state, { type: "nextMode" });
  assertEqual(state.mode.items.length, 2);
  assertEqual(state.mode.weight, 1.5);
  state = expire(expire(state));
  state = send(state, 1, "draft", "Berlin");
  state = expire(state);
  state = vote(state, 1, "Ottawa", true);
  state = vote(state, 2, "Berlin");
  state = expire(expire(expire(state)));
  assertEqual(big(state).changes, { s1: 3000, s2: 0, s3: 0 });
  assertEqual(state.seats[0].score, 3000);
});

test("a game of ten saves and restores in every phase without losing private input", () => {
  let state = start(10, ITEMS.slice(0, 1));
  const phases = [];
  while (state.stage === "playing") {
    assert(phases.length < 7);
    phases.push(state.phase.name);
    if (state.phase.name === "write") {
      for (let i = 1; i <= 10; i++) state = send(state, i, "write", "Town " + i);
    }
    if (state.phase.name === "pick") {
      assertEqual(big(state).options.length, 11);
      state = vote(state, 1, "Town 2");
    }
    const loaded = loadState(saveState(state), modes);
    assert(loaded && loaded.paused && loaded.held);
    for (let i = 1; i <= 10; i++) {
      assertEqual(seatView(loaded, modes, "s" + i).mode.view.draft, mine(state, i).draft);
    }
    assertEqual(big(loaded), big(state));
    state = expire(state);
  }
  assertEqual(phases, ["intro", "reading", "write", "pick", "lies", "reveal", "scores"]);
  assertEqual(state.stage, "final");
});

test("each pack item offers six distinct choices without player lies", async () => {
  const items = await (await fetch("/site/content/packs/bluff.json")).json();
  assert(items.length >= 30);
  const positions = new Set();
  for (const item of items) {
    const state = expire(toWrite(3, [item], positions.size + 5, "rated"));
    const options = big(state).options;
    assertEqual(options.length, 6, item.id);
    assertEqual(new Set(options.map((o) => o.id)).size, options.length);
    for (const option of options) {
      assertEqual(options.filter((other) => answersMatch(option.text, other.text)).length, 1, item.id);
    }
    positions.add(options.findIndex((o) => o.text === item.truth));
  }
  assert(positions.size > 1);
});

test("player lies come first, split crowded tables and never include the truth", () => {
  const house = { writers: [], pickers: [] };
  const players = Array.from({ length: 9 }, (_, i) => ({ writers: ["s" + i] }));
  const truth = { truth: true, writers: [] };
  assertEqual(liePages([house, players[0], truth]), [[players[0]], [house]]);
  assertEqual(liePages([...players, truth]), [players.slice(0, 5), players.slice(5)]);
  assertEqual(liePages([truth, house]), [[house]]);
});
