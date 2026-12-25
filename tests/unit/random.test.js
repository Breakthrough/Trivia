// Tests of the seeded random source.
import { assert, assertEqual, test } from "../harness.js";
import { nextRandom, pick, randomInt, randomSource, shuffle } from "../../site/js/game/random.js";

/** Gives the first numbers of a seed. */
function take(seed, count) {
  const source = randomSource(seed);
  return Array.from({ length: count }, () => source.random());
}

test("the same seed gives the same numbers", () => {
  assertEqual(take(12345, 50), take(12345, 50));
});

test("different seeds give different numbers", () => {
  assert(take(1, 5).join() !== take(2, 5).join());
});

test("nextRandom is pure and gives the next seed", () => {
  const first = nextRandom(42);
  assertEqual(nextRandom(42), first);
  const second = nextRandom(first.seed);
  assertEqual(take(42, 2), [first.value, second.value]);
});

test("the seed is a whole number from 0 to 4294967295", () => {
  let seed = 4294967295;
  for (let count = 0; count < 100; count++) {
    seed = nextRandom(seed).seed;
    assert(Number.isInteger(seed) && seed >= 0 && seed <= 4294967295, "seed " + seed);
  }
});

test("a saved seed continues the numbers", () => {
  const source = randomSource(99);
  source.random();
  source.random();
  const saved = source.seed();
  assertEqual(take(saved, 3), [source.random(), source.random(), source.random()]);
});

test("the numbers are from 0 to 1 and they are spread", () => {
  const numbers = take(7, 20000);
  assert(numbers.every((value) => value >= 0 && value < 1));
  const mean = numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
  assert(Math.abs(mean - 0.5) < 0.01, "mean " + mean);
  const parts = [0, 0, 0, 0];
  numbers.forEach((value) => parts[Math.floor(value * 4)]++);
  assert(parts.every((count) => Math.abs(count - 5000) < 300), "parts " + parts.join());
});

test("randomInt gives each whole number below the count", () => {
  const source = randomSource(3);
  const seen = new Set();
  for (let count = 0; count < 500; count++) seen.add(randomInt(12, source.random));
  assertEqual([...seen].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assertEqual(randomInt(12, () => 0.999999999), 11);
  assertEqual(randomInt(12, () => 0), 0);
});

test("pick gives an item of the list", () => {
  assertEqual(pick(["a", "b", "c"], () => 0), "a");
  assertEqual(pick(["a", "b", "c"], () => 0.5), "b");
  assertEqual(pick(["a", "b", "c"], () => 0.99), "c");
});

test("shuffle keeps the items and does not change the list", () => {
  const list = [1, 2, 3, 4, 5, 6, 7, 8];
  const result = shuffle(list, randomSource(5).random);
  assertEqual(list, [1, 2, 3, 4, 5, 6, 7, 8]);
  assertEqual(result.slice().sort((a, b) => a - b), list);
  assertEqual(shuffle(list, randomSource(5).random), result);
});

test("shuffle puts each item in each position", () => {
  const source = randomSource(11);
  const counts = [0, 0, 0, 0];
  for (let count = 0; count < 4000; count++) counts[shuffle([0, 1, 2, 3], source.random).indexOf(0)]++;
  assert(counts.every((count) => Math.abs(count - 1000) < 150), "counts " + counts.join());
});
