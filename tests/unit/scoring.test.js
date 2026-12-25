// Tests of the shared point formulas.
import { assertEqual, test } from "../harness.js";
import { LAST_MODE_WEIGHT, addPoints, modeWeight, ranks, roundTo, speedPoints, weighted } from "../../site/js/game/scoring.js";

test("roundTo rounds to the nearest step and the middle goes up", () => {
  assertEqual(roundTo(874, 10), 870);
  assertEqual(roundTo(875, 10), 880);
  assertEqual(roundTo(876, 10), 880);
  assertEqual(roundTo(0, 10), 0);
  assertEqual(roundTo(-14, 10), -10);
  assertEqual(roundTo(-16, 10), -20);
  assertEqual(roundTo(2.5, 1), 3);
});

test("speed points go from the full base to half of the base", () => {
  assertEqual(speedPoints(1000, 12000, 12000), 1000);
  assertEqual(speedPoints(1000, 0, 12000), 500);
  assertEqual(speedPoints(1000, 6000, 12000), 750);
  assertEqual(speedPoints(2000, 15000, 15000), 2000);
  assertEqual(speedPoints(2000, 0, 15000), 1000);
});

test("speed points are rounded to the nearest 10", () => {
  // 1000 x (0.5 + 0.5 x 9000 / 12000) = 875.
  assertEqual(speedPoints(1000, 9000, 12000), 880);
  // 1000 x (0.5 + 0.5 x 1000 / 12000) = 541.67.
  assertEqual(speedPoints(1000, 1000, 12000), 540);
  // 1000 x (0.5 + 0.5 x 11900 / 12000) = 995.83.
  assertEqual(speedPoints(1000, 11900, 12000), 1000);
  for (let leftMs = 0; leftMs <= 12000; leftMs += 37) {
    assertEqual(speedPoints(1000, leftMs, 12000) % 10, 0);
  }
});

test("speed points do not go out of the range", () => {
  assertEqual(speedPoints(1000, 20000, 12000), 1000);
  assertEqual(speedPoints(1000, -500, 12000), 500);
  assertEqual(speedPoints(1000, 100, 0), 500);
});

test("the last mode of a show with two or more modes has the weight 1.5", () => {
  assertEqual(LAST_MODE_WEIGHT, 1.5);
  assertEqual(modeWeight(0, 1), 1);
  assertEqual(modeWeight(0, 3), 1);
  assertEqual(modeWeight(1, 3), 1);
  assertEqual(modeWeight(2, 3), 1.5);
  assertEqual(modeWeight(4, 5), 1.5);
});

test("weighted points are whole numbers", () => {
  assertEqual(weighted(880, 1), 880);
  assertEqual(weighted(880, 1.5), 1320);
  assertEqual(weighted(333, 1.5), 500);
  assertEqual(weighted(-200, 1.5), -300);
  assertEqual(weighted(100 / 1.5, 1.5), 100);
  assertEqual(weighted(-100 / 1.5, 1.5), -100);
});

test("a score never goes below 0", () => {
  assertEqual(addPoints(300, 200), 500);
  assertEqual(addPoints(300, -200), 100);
  assertEqual(addPoints(300, -500), 0);
  assertEqual(addPoints(0, -1), 0);
});

test("seats with equal points share the rank", () => {
  const seats = [
    { id: "a", score: 500 },
    { id: "b", score: 900 },
    { id: "c", score: 500 },
    { id: "d", score: 100 },
  ];
  assertEqual(ranks(seats), { a: 2, b: 1, c: 2, d: 4 });
  assertEqual(ranks([]), {});
});
