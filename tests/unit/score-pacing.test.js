import { assert, assertEqual, test } from "../harness.js";
import { join, run, scores } from "../helpers.js";
import { intent, tick } from "../rapid-fire-tools.js";
import { createGame, hostView, loadState, saveState, seatView } from "../../site/js/game/engine.js";
import { modes } from "../../site/js/game/modes/index.js";

function play(state, ...events) {
  return run(state, modes, ...events).state;
}

function checkScores(state, total, left, reaction, points) {
  const host = hostView(state, modes);
  assertEqual([host.phase.name, host.phase.totalMs, host.phase.remainingMs], ["scores", total, left]);
  assertEqual(host.mode.reaction ?? null, reaction);
  assertEqual(scores(state), { s1: points, s2: 0 });
  for (const id of ["s1", "s2"]) {
    const phone = seatView(state, modes, id);
    assertEqual(phone.phase, host.phase);
    assertEqual(phone.seats, host.seats);
    assert(!("reaction" in phone.mode));
    assertEqual(phone.mode.view.change, id === "s1" ? 1000 : 0);
  }
}

test("both screens keep the score timer and awards through reload and a music handoff", () => {
  const songs = Array.from({ length: 5 }, (_, index) => ({
    id: "song" + index, tone: "family", title: "Song " + index, artist: "Test", year: 2000 + index,
  }));
  let state = play(createGame("BKTR", 1), join(1), join(2), {
    type: "startShow", modes: ["music-year"], items: { "music-year": songs }, length: "short", lastIsFull: false,
  }, tick(4000));
  // The same seat wins every track. Round two would repeat the first callout.
  const rounds = [[4000, "solo"], [4000, "next"], [4000, "streak"], [4000, "last"], [4000, null]];
  for (const [index, [total, reaction]] of rounds.entries()) {
    assertEqual(state.phase.name, "reading");
    assert(!("reaction" in hostView(state, modes).mode));
    state = play(state, tick(4000));
    const right = state.mode.data.correct;
    state = play(state, intent(state, "s1", "answer", right), intent(state, "s2", "answer", (right + 1) % 4), tick(1000));
    assertEqual(state.phase.name, "reveal");
    assertEqual(scores(state).s1, index * 1000);
    state = play(state, tick(6000));
    const points = (index + 1) * 1000;
    checkScores(state, total, total, reaction, points);
    if (index < 2) {
      state = loadState(saveState(play(state, tick(750))), modes);
      assert(state.held && state.paused);
      state = play(state, tick(5000), join(1), join(2), { type: "resume" });
      checkScores(state, total, total - 750, reaction, points);
    }
    state = play(state, tick(state.phase.remainingMs - 1));
    checkScores(state, total, 1, reaction, points);
    state = play(state, tick(1));
  }
  assertEqual(state.stage, "final");
  assertEqual(scores(state), { s1: 5000, s2: 0 });
});
