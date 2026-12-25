// The score simulation for the mode "Rapid Fire". docs/rules.md, section 4, has the three checks.
// The simulation plays many full games through the reducer, with 3, 6 and 10 players of different
// skill. Each game has a different seed. The seeds are fixed, so each run gives the same numbers.
import { assert, test } from "../harness.js";
import { join } from "../helpers.js";
import { makeItems } from "../rapid-fire-tools.js";
import { createGame, reduce } from "../../site/js/game/engine.js";
import { modes } from "../../site/js/game/modes/index.js";
import { INPUT_MS } from "../../site/js/game/modes/rapid-fire.js";
import { randomSource } from "../../site/js/game/random.js";

/** The number of games for each group of players. */
const GAMES = 1000;

const ITEMS = makeItems(10);

/**
 * The skill of a simulated player.
 * "accuracy" is the chance of a correct answer. Null means that the player selects one of the four
 * options at random. "from" and "to" give the time of the answer as a part of the timer.
 * A perfect player is always correct and answers after one quarter of the timer.
 */
const PROFILES = {
  perfect: { accuracy: 1, from: 0.25, to: 0.25 },
  strong: { accuracy: 0.85, from: 0.3, to: 0.5 },
  average: { accuracy: 0.65, from: 0.4, to: 0.7 },
  weak: { accuracy: 0.45, from: 0.5, to: 0.9 },
  random: { accuracy: null, from: 0.1, to: 0.9 },
  // A player who selects an option at random immediately. This is the best way to play at random.
  hasty: { accuracy: null, from: 0.02, to: 0.05 },
};

/** The groups of players. The group of 3 players is a part of the larger groups. */
const GROUPS = {
  3: ["perfect", "average", "random"],
  6: ["perfect", "strong", "average", "average", "weak", "random"],
  10: ["perfect", "strong", "strong", "average", "average", "average", "weak", "weak", "random", "random"],
};

/** The same groups, but the players who answer at random answer immediately. */
const HASTY_GROUPS = Object.fromEntries(
  Object.entries(GROUPS).map(([size, names]) => [size, names.map((name) => (name === "random" ? "hasty" : name))]),
);

/** Does one event. The simulation does not freeze the state, because it plays many games. */
function next(state, event) {
  return reduce(state, event, modes).state;
}

/** Plays the "input" phase: each player answers at a time and with a skill from the profile. */
function playInput(state, names, random) {
  const correct = state.mode.data.correct;
  const plans = names.map((name, index) => {
    const profile = PROFILES[name];
    const atMs = Math.round((profile.from + (profile.to - profile.from) * random()) * INPUT_MS);
    let option;
    if (profile.accuracy === null) option = Math.floor(random() * 4);
    else option = random() < profile.accuracy ? correct : (correct + 1 + Math.floor(random() * 3)) % 4;
    // Answers with the same time come in a random order.
    return { seatId: "s" + (index + 1), atMs, option, order: random() };
  });
  plans.sort((a, b) => a.atMs - b.atMs || a.order - b.order);
  let current = state;
  let now = 0;
  for (const plan of plans) {
    if (plan.atMs > now) {
      current = next(current, { type: "tick", ms: plan.atMs - now });
      now = plan.atMs;
    }
    current = next(current, { type: "intent", seatId: plan.seatId, phaseId: current.phase.id, kind: "answer", value: plan.option });
  }
  return next(current, { type: "tick", ms: current.phase.remainingMs });
}

/**
 * Plays one full game and gives the points of each player.
 * @param {string[]} names The profile of each player.
 * @param {number} seed
 * @returns {number[]}
 */
function playGame(names, seed) {
  // The players have a random source of their own, so the game does not see their numbers.
  const players = randomSource(seed * 7919 + 17);
  let state = createGame("SIM", seed);
  names.forEach((unused, index) => {
    state = next(state, join(index + 1));
  });
  state = next(state, { type: "startShow", modes: ["rapid-fire"], length: "full", lastIsFull: false, items: { "rapid-fire": ITEMS } });
  for (let steps = 0; state.stage === "playing"; steps++) {
    assert(steps < 1000, "the game does not end");
    const phase = state.phase;
    if (phase.name === "input") {
      state = playInput(state, names, players.random);
    } else if (phase.name === "spin") {
      state = next(state, { type: "intent", seatId: state.mode.data.result.spinnerId, phaseId: phase.id, kind: "spin", value: null });
    } else if (phase.awaitsNarration) {
      state = next(state, { type: "narrationDone", phaseId: phase.id });
      if (state.phase && state.phase.id === phase.id) state = next(state, { type: "tick", ms: phase.minMs });
    } else {
      state = next(state, { type: "tick", ms: phase.remainingMs });
    }
  }
  assert(state.stage === "final", "the game ends in the final stage");
  return state.seats.map((seat) => seat.score);
}

/**
 * Plays many games with each group and gives the mean points of each profile.
 * @param {Object<string, string[]>} groups
 * @returns {Object<string, Object<string, number>>} For each group size: the mean for each profile.
 */
function simulate(groups) {
  /** @type {Object<string, Object<string, number>>} */
  const means = {};
  for (const [size, names] of Object.entries(groups)) {
    /** @type {Object<string, { sum: number, count: number }>} */
    const totals = {};
    for (let game = 0; game < GAMES; game++) {
      const points = playGame(names, 1000 * Number(size) + game);
      names.forEach((name, index) => {
        totals[name] = totals[name] || { sum: 0, count: 0 };
        totals[name].sum += points[index];
        totals[name].count += 1;
      });
    }
    means[size] = Object.fromEntries(Object.entries(totals).map(([name, total]) => [name, total.sum / total.count]));
  }
  return means;
}

/** Writes the means as one line of text for each group. */
function describe(means) {
  return Object.entries(means)
    .map(([size, profiles]) => {
      const parts = Object.entries(profiles).map(([name, mean]) => name + " " + Math.round(mean));
      return size + " players: " + parts.join(", ");
    })
    .join("\n");
}

let results = null;

/** Runs the simulation one time for all tests of this file. */
function getResults() {
  if (!results) results = { normal: simulate(GROUPS), hasty: simulate(HASTY_GROUPS) };
  return results;
}

test("simulation: a perfect player gets between 8,000 and 12,000 points on average", (tools) => {
  const means = getResults().normal;
  tools.note("Mean points in " + GAMES + " games for each group:\n" + describe(means));
  for (const [size, profiles] of Object.entries(means)) {
    assert(profiles.perfect >= 8000 && profiles.perfect <= 12000, size + " players: a perfect player gets " + Math.round(profiles.perfect));
  }
});

test("simulation: the points of a player change by less than 15 percent between 3 and 10 players", (tools) => {
  const means = getResults().normal;
  const lines = [];
  for (const name of Object.keys(means[3])) {
    const change = (means[10][name] - means[3][name]) / means[3][name];
    lines.push(name + ": " + (100 * change).toFixed(1) + " percent");
    assert(Math.abs(change) < 0.15, name + " changes by " + (100 * change).toFixed(1) + " percent");
  }
  tools.note("Change of the mean points from 3 to 10 players:\n" + lines.join("\n"));
});

test("simulation: a player who answers at random gets less than 35 percent of a perfect player", (tools) => {
  const { normal, hasty } = getResults();
  const lines = [];
  for (const size of Object.keys(normal)) {
    const part = normal[size].random / normal[size].perfect;
    const hastyPart = hasty[size].hasty / hasty[size].perfect;
    lines.push(size + " players: " + (100 * part).toFixed(1) + " percent, and " + (100 * hastyPart).toFixed(1) + " percent with an immediate answer");
    assert(part < 0.35, size + " players: a random player gets " + (100 * part).toFixed(1) + " percent");
    assert(hastyPart < 0.35, size + " players: a random player who answers immediately gets " + (100 * hastyPart).toFixed(1) + " percent");
  }
  tools.note("Points of a random player as a part of the points of a perfect player:\n" + lines.join("\n"));
  tools.note("Mean points when the random players answer immediately:\n" + describe(hasty));
});
