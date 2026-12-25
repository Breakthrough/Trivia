// A seeded random source.
// The state of the source is one number, the seed. nextRandom() is a pure function: it gets a seed
// and gives a number and the next seed. The game state saves the seed, so a game that continues
// from a saved state gets the same numbers.

/**
 * Gives the next number of the random source. The algorithm is "mulberry32".
 * @param {number} seed The state of the source: a whole number from 0 to 4294967295.
 * @returns {{ value: number, seed: number }} A number from 0 to 1, not including 1, and the next seed.
 */
export function nextRandom(seed) {
  const next = ((seed >>> 0) + 0x6d2b79f5) >>> 0;
  let mixed = next;
  mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
  mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
  return { value: ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296, seed: next };
}

/**
 * Makes a random function that keeps the seed for the caller.
 * The caller reads the seed after the last call and saves it.
 * @param {number} seed The first seed.
 * @returns {{ random: () => number, seed: () => number }}
 *   "random" gives a number from 0 to 1, not including 1. "seed" gives the current seed.
 */
export function randomSource(seed) {
  let current = seed >>> 0;
  return {
    random() {
      const step = nextRandom(current);
      current = step.seed;
      return step.value;
    },
    seed() {
      return current;
    },
  };
}

/**
 * Gives a whole number from 0 to count - 1.
 * @param {number} count The number of possible results. It must be 1 or more.
 * @param {() => number} random A function that gives a number from 0 to 1, not including 1.
 * @returns {number}
 */
export function randomInt(count, random) {
  return Math.min(count - 1, Math.floor(random() * count));
}

/**
 * Gives one item of the list.
 * @template T
 * @param {T[]} list A list with one item or more.
 * @param {() => number} random A function that gives a number from 0 to 1, not including 1.
 * @returns {T}
 */
export function pick(list, random) {
  return list[randomInt(list.length, random)];
}

/**
 * Gives a new list with the same items in a random order. It does not change the list.
 * @template T
 * @param {T[]} list
 * @param {() => number} random A function that gives a number from 0 to 1, not including 1.
 * @returns {T[]}
 */
export function shuffle(list, random) {
  const result = list.slice();
  for (let last = result.length - 1; last > 0; last--) {
    const other = randomInt(last + 1, random);
    const item = result[last];
    result[last] = result[other];
    result[other] = item;
  }
  return result;
}
