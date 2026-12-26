import { assert, assertEqual, test } from "../harness.js";
import { apply, big, expire, ITEMS, mine, send, start, toWrite, vote } from "../bluff-tools.js";
import { join } from "../helpers.js";
import { createGame, hostView, loadState, playableModes, reduce, saveState, seatView } from "../../site/js/game/engine.js";
import { modes } from "../../site/js/game/modes/index.js";
import { cleanLie, mode } from "../../site/js/game/modes/bluff.js";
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
  assertEqual([state.phase.name, state.phase.remainingMs], ["review", 8000]);
  state = expire(state);
  assertEqual([state.phase.name, state.phase.remainingMs], ["pick", 25000]);
  state = expire(state);
  assertEqual([state.phase.name, state.phase.remainingMs], ["lies", 8000]);
  assertEqual(big(state).reveal.length, 4);
  assert(big(state).reveal.every((row) => !row.truth));
  state = expire(state);
  assertEqual(state.phase.name, "reveal");
  assertEqual(state.phase.say.lines, ["bluff/bl-1/a", "bluff/bl-1/fact"]);
  assertEqual(mine(state, 1).truth, "Ottawa");
  state = apply(state, { type: "narrationDone", phaseId: state.phase.id });
  state = apply(state, { type: "tick", ms: 3999 });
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
  assertEqual(mine(state, 2).options, []);
  assertEqual(big(state).options.length, 5);
  assert(big(state).options.some((o) => o.text === "Thunder Bay"));
  assert(!big(state).options.some((o) => o.text === "Other" || o.text === "The Bytown"));
  state = expire(state);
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
  state = expire(expire(state));
  const options = big(state).options;
  assertEqual(options.length, 5);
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
  assertEqual(rows.map((row) => row.pickers.length), [0, 0, 1, 2, 0]);
  assertEqual(rows[2].writers, ["s1", "s2"]);
  assertEqual(rows[3].writers, ["s3"]);
  assert(rows[4].truth);
  assertEqual(big(state).changes, { s1: 500, s2: 500, s3: 1000, s4: 500 });
});

test("the last tapped bluff answer counts at timeout without locking or risking a penalty", () => {
  let state = expire(expire(toWrite()));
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

test("picks stay private until the reveal and can change during the pick", () => {
  let state = expire(expire(toWrite()));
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
  state = vote(state, 1, "Ottawa", true);
  state = vote(state, 2, house.text, true);
  state = vote(state, 3, "Ottawa");
  state = expire(expire(state));
  assertEqual(big(state).changes, { s1: 1500, s2: 0, s3: 1000 });
  assertEqual(mine(state, 2).change, 0, "the score floor limits the loss");
  assertEqual(state.seats.map((seat) => seat.score), [0, 0, 0]);
  state = expire(state);
  assertEqual(state.seats.map((seat) => seat.score), [1500, 0, 1000]);
  state = expire(expire(expire(expire(state))));
  const wrong = big(state).options.find((o) => o.text !== "Ottawa");
  state = vote(state, 1, wrong.text, true);
  state = expire(expire(expire(state)));
  assertEqual(mine(state, 1).change, -500);
  assertEqual(state.seats.map((seat) => seat.score), [1000, 0, 1000]);
});

test("the host can remove a merged lie during a pause and only before picking", () => {
  let state = send(toWrite(), 1, "write", "Nonsense");
  state = send(state, 2, "write", "The nonsense");
  state = expire(state);
  const options = big(state).options;
  const answerId = options.find((o) => o.text === "Nonsense").id;
  const remove = { type: "removeAnswer", phaseId: state.phase.id, answerId };
  for (const other of options.filter((o) => o.id !== answerId)) {
    assert(apply(state, { ...remove, answerId: other.id }) === state);
  }
  assert(apply(state, { ...remove, phaseId: state.phase.id - 1 }) === state);
  state = apply(state, { type: "pause" });
  state = apply(state, remove);
  assert(state.paused && mine(state, 1).removed && mine(state, 2).removed);
  assertEqual(big(state).options.length, 5);
  assert(!big(state).options.some((o) => o.id === answerId || o.text === "Nonsense"));
  assert(apply(state, remove) === state);
  state = expire(apply(state, { type: "resume" }));
  assert(mine(state, 1).canPick);
  assert(apply(state, { ...remove, phaseId: state.phase.id }) === state);
  state = expire(expire(expire(state)));
  assertEqual(state.seats.map((seat) => seat.score), [0, 0, 0]);
});

test("after a reload in review the phones have the full pick time to return", () => {
  const saved = saveState(expire(toWrite()));
  let state = apply(loadState(saved, modes), { type: "resume" });
  assert(state.seats.every((seat) => !seat.connected));
  state = expire(state);
  assertEqual([state.phase.name, state.phase.remainingMs], ["pick", 25000]);
  state = apply(state, { type: "tick", ms: 5000 });
  state = apply(state, { type: "seatStatus", seatId: "s1", connected: true });
  state = vote(state, 1, "Ottawa");
  assertEqual(state.phase.remainingMs, 1000);
  assertEqual(mine(expire(expire(state)), 1).change, 1000);
});

test("moderation keeps review ids stable and shuffles replacements into the ballot", () => {
  const positions = new Set();
  for (let seed = 1; seed <= 10; seed++) {
    let state = send(toWrite(3, ITEMS, seed), 1, "write", "Berlin");
    state = expire(send(state, 2, "write", "Madrid"));
    const before = big(state).options;
    const answerId = before.find((o) => o.text === "Berlin").id;
    state = apply(state, { type: "removeAnswer", answerId });
    const review = big(state).options;
    const kept = before.filter((o) => o.id !== answerId);
    assertEqual(review.slice(0, kept.length), kept);
    const replacement = review[kept.length].text;
    state = expire(state);
    const ballot = big(state).options;
    assertEqual(ballot.map((o) => o.id), ["o1", "o2", "o3", "o4", "o5"]);
    assertEqual(ballot.map((o) => o.text).sort(), review.map((o) => o.text).sort());
    assertEqual(mine(state, 2).options, ballot.filter((o) => o.text !== "Madrid"));
    positions.add(ballot.findIndex((o) => o.text === replacement));
  }
  assert(positions.size > 1, "the replacement lies must not always be last");
});

test("all players who found the truth skip picking and a skip voids awards", () => {
  let state = toWrite();
  for (let i = 1; i <= 3; i++) state = send(state, i, "write", "Ottawa");
  state = expire(expire(state));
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
  state = expire(expire(state));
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
  state = expire(expire(state));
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
    assert(phases.length <= 8);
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
  assertEqual(phases, ["intro", "reading", "write", "review", "pick", "lies", "reveal", "scores"]);
  assertEqual(state.stage, "final");
});

test("the entire bluff pack produces at least five distinct options without any submissions", async () => {
  const items = await (await fetch("/site/content/packs/bluff.json")).json();
  assert(items.length >= 30);
  const positions = new Set();
  for (const item of items) {
    const state = expire(expire(toWrite(3, [item], positions.size + 5, "rated")));
    const options = big(state).options;
    assertEqual(options.length, 5, item.id);
    assertEqual(new Set(options.map((o) => o.id)).size, 5);
    for (const option of options) {
      assertEqual(options.filter((other) => answersMatch(option.text, other.text)).length, 1, item.id);
    }
    positions.add(options.findIndex((o) => o.text === item.truth));
  }
  assert(positions.size > 1);
});
