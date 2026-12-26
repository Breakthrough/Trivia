// Exercise the host board alone, without opening a room or starting a clock.
import { assert, assertEqual, test } from "../harness.js";
import { ranks } from "../../site/js/game/scoring.js";
import { Board } from "../../site/js/host/board.js";
import { html, render } from "../../site/js/ui/lib.js";

function withBoard(check) {
  const root = document.createElement("div");
  document.body.append(root);
  const row = (id) => root.querySelector('[data-seat="' + id + '"]');
  function show(phase, scores, options = {}) {
    const seats = scores.map((score, i) => ({
      id: "s" + i, name: "Player " + i, avatar: "bolt", connected: true, score,
    }));
    const rank = ranks(seats);
    const game = {
      seats: seats.map((seat) => ({ ...seat, rank: rank[seat.id] })),
      stage: phase === "lobby" ? "lobby" : "playing",
      phase: { name: phase, id: phase === "scores" ? 7 : 6, remainingMs: options.remainingMs ?? 2000 },
      paused: Boolean(options.paused),
    };
    render(html`<${Board} game=${game} manage=${Boolean(options.manage)} />`, root);
  }
  try {
    check({ root, row, show });
  } finally {
    render(null, root);
    root.remove();
  }
}

test("an overtake keeps signed totals accessible and does not restart on ticks or resume", () =>
  withBoard(({ root, row, show }) => {
    show("reveal", [-400, 900, -300]);
    const climber = row("s0");
    const scores = [1200, -1000, -300];
    show("scores", scores);
    assert(root.querySelector("[data-seat]") === climber);
    assertEqual(climber.querySelector(".seat-gain .sr-only").textContent, "Up 2 places");
    assertEqual(climber.querySelector(".seat-score").textContent, "1,200 points");
    assertEqual(row("s1").querySelector(".seat-score").textContent, "\u22121,000 points");
    assert(!row("s2").querySelector(".score-roll"));
    const count = climber.querySelector(".score-roll");
    assertEqual(count.getAttribute("aria-hidden"), "true");
    const still = matchMedia("(prefers-reduced-motion: reduce), (forced-colors: active)").matches;
    assertEqual(count.dataset.value, still ? undefined : "\u2212400");
    const move = climber.getAnimations()[0];
    assertEqual(Boolean(move), !still);
    show("scores", scores, { remainingMs: 1800 });
    assert(climber.getAnimations()[0] === move);
    show("scores", scores, { paused: true });
    assertEqual(count.dataset.value, undefined);
    assertEqual(climber.getAnimations().length, 0);
    show("scores", scores);
    assert(!root.querySelector("[data-value]"));
    show("input", scores);
    assert(!root.querySelector(".seat-gain, .score-roll"));
  }));

test("a shared first place can be a gain even when the seat stays in the same row", () =>
  withBoard(({ root, row, show }) => {
    show("reveal", [1200, 600, 600]);
    show("scores", [1200, 1200, 600]);
    assertEqual(root.querySelectorAll(".is-first").length, 2);
    assertEqual(root.querySelectorAll(".seat-gain").length, 1);
    assertEqual(row("s1").querySelector(".seat-gain .sr-only").textContent, "Up 1 place");
    assertEqual(row("s1").getAnimations().length, 0);
    show("scores", [1200, 1200, 600], { manage: true });
    assert(!root.querySelector(".seat-gain, .score-roll"));
    assert(row("s1").querySelector(".seat-kick"));
  }));

test("restored standings and lobby joins have no count, climb or player entrance", () =>
  withBoard(({ root, row, show }) => {
    show("scores", [300, 100]);
    assert(!root.querySelector(".seat-gain, .score-roll"));
    show("lobby", [0], { manage: true });
    show("lobby", [0, 0], { manage: true });
    assertEqual(root.querySelectorAll(".seat").length, 10);
    assertEqual(row("s1").getAnimations().length, 0);
    assert(!root.querySelector(".seat-rank, .seat-gain, .seat-score"));
  }));

test("skipping a score phase clears unfinished movement and the next round starts from the posted total", () =>
  withBoard(({ root, row, show }) => {
    show("reveal", [0, 0]);
    show("scores", [0, 0]);
    assert(!root.querySelector(".is-first, .seat-gain, .score-roll"));
    show("input", [0, 0]);
    show("scores", [0, -500]);
    const roll = row("s1").querySelector(".score-roll");
    show("input", [0, -500]);
    assertEqual(roll.dataset.value, undefined);
    show("scores", [0, 300]);
    assertEqual(row("s1").querySelector(".score-roll").dataset.from, "\u2212500");
    show("input", [0, 300]);
    assertEqual(row("s1").getAnimations().length, 0);
  }));
