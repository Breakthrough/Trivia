// Separate bluffing skill from guesswork. A larger room gives random guessers more
// answers, but the same fraction fooled should still give a writer the same reward.
import { assert, test } from "../harness.js";
import { ITEMS } from "../bluff-tools.js";
import { join } from "../helpers.js";
import { createGame, reduce, seatView } from "../../site/js/game/engine.js";
import { modes } from "../../site/js/game/modes/index.js";
import { randomSource, pick } from "../../site/js/game/random.js";

const GAMES = 80;
const SIZES = [3, 6, 10];

/** Test one writer against a panel with controlled pick rates. The best possible
 * writer always doubles on the truth and fools everyone. An ordinary writer knows
 * half the answers and fools a quarter of the panel on average. In a third set of
 * games everyone writes a different lie and picks uniformly among legal options. */
function play(size, skill, seed) {
  const { random } = randomSource(seed * 9173 + 47);
  let state = createGame("TEST", seed);
  function send(event) {
    state = reduce(state, event, modes).state;
  }
  for (let i = 1; i <= size; i++) send(join(i));
  send({ type: "startShow", modes: ["bluff"], length: "full", lastIsFull: false, items: { bluff: ITEMS } });
  let questions = 0;
  for (let step = 0; state.stage === "playing"; step++) {
    assert(step < 40, "the game must end");
    const phase = state.phase;
    if (phase.name === "write" || phase.name === "pick") {
      send({ type: "tick", ms: phase.totalMs / 4 });
      if (phase.name === "pick") questions++;
      for (const seat of state.seats) {
        const intent = { type: "intent", seatId: seat.id, phaseId: phase.id };
        if (phase.name === "write") {
          send({ ...intent, kind: "write", value: "Town " + seat.id.slice(1) });
          continue;
        }
        const choices = seatView(state, modes, seat.id).mode.view.options;
        let choice;
        let double = false;
        if (skill === "random") {
          choice = pick(choices, random);
        } else if (seat.id === "s1") {
          double = skill === "perfect";
          const correct = double || random() < 0.5;
          choice = choices.find((option) => option.text === (correct ? "Ottawa" : "Town 2"));
        } else {
          const fooled = skill === "perfect" || random() < 0.25;
          choice = choices.find((option) => option.text === (fooled ? "Town 1" : "Ottawa"));
        }
        send({ ...intent, kind: "pick", value: { id: choice.id, double } });
      }
    }
    send({ type: "tick", ms: state.phase.remainingMs });
  }
  assert(state.stage === "final" && questions === 4);
  if (skill === "random") return state.seats.reduce((sum, seat) => sum + seat.score, 0) / size;
  return state.seats[0].score;
}

test("bluff scores stay inside the budget at three, six and ten players", ({ note }) => {
  const groups = {};
  for (const size of SIZES) {
    const means = {};
    for (const skill of ["perfect", "ordinary", "random"]) {
      let total = 0;
      for (let i = 0; i < GAMES; i++) total += play(size, skill, 1000 * size + i);
      means[skill] = Math.round(total / GAMES);
    }
    groups[size] = means;
    note(size + " players, " + GAMES + " games per strategy: " + JSON.stringify(means));
    assert(means.perfect >= 8000 && means.perfect <= 12000, "perfect writer outside point budget");
    assert(means.random < means.perfect * 0.35, "a random pick is worth too much");
  }
  for (const skill of ["perfect", "ordinary"]) {
    const change = Math.abs(groups[10][skill] / groups[3][skill] - 1);
    assert(change < 0.15, skill + " changes by " + (change * 100).toFixed(1) + " percent");
  }
});
