import { assertEqual, test } from "../harness.js";
import { WEDGES } from "../../site/js/game/modes/rapid-fire.js";
import { ranks } from "../../site/js/game/scoring.js";
import { RapidFireBody } from "../../site/js/host/rapid-fire-view.js";
import { h, render } from "../../site/js/ui/lib.js";

function scores(totals, mode = "rapid-fire", wheel = null) {
  const seats = totals.map((score, i) => ({ id: "s" + i, name: "Player " + i, avatar: "bolt", score }));
  const rank = ranks(seats);
  for (const seat of seats) seat.rank = rank[seat.id];
  const game = {
    seats, phase: { name: "scores" }, show: { cycles: 2, nextId: null, modes: [] },
    mode: { id: mode, view: { number: 1, count: 2, wheel, wedges: WEDGES } },
  };
  const root = document.createElement("div");
  try {
    render(h(RapidFireBody, { game }), root);
    const text = (selector) => root.querySelector(selector)?.textContent;
    return { leader: text(".leader-name"), score: text(".leader-score"), empty: text(".leader-none"), wheel: text(".scores-wheel") };
  } finally {
    render(null, root);
  }
}

test("Rapid Fire and Music show zero or negative Mix leaders unless everyone has zero", () => {
  for (const mode of ["rapid-fire", "music-year"]) {
    const zero = scores([-500, 0], mode);
    assertEqual([zero.leader, zero.score], ["Player 1", "0 points"]);
    const tie = scores([-500, -500, -1000], mode);
    assertEqual([tie.leader, tie.score], ["2 players", "\u2212500 points"]);
    assertEqual(scores([0, 0], mode).empty, "Nobody has points yet.");
  }
});

test("Steal reports just the transfer, including caps, no available points and a departed player", () => {
  const spin = (points, victimId = "s1") => scores([1120, 0], "rapid-fire", {
    spinnerId: "s0", wedge: WEDGES.findIndex((wedge) => wedge.kind === "steal"), points, victimId,
  }).wheel;
  assertEqual(spin({ s0: 120, s1: -120 }), "Player 0 spun Steal. 120 points from Player 1.");
  assertEqual(spin({ s0: 1, s1: -1 }), "Player 0 spun Steal. 1 point from Player 1.");
  assertEqual(spin({}, null), "Player 0 spun Steal. Nobody has points to take.");
  assertEqual(spin({ s0: 200, gone: -200 }, "gone"), "Player 0 spun Steal. 200 points.");
});
