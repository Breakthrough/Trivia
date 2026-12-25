// The point formulas that all modes share. docs/rules.md, section "Points", has the rules.

/** All points in the last mode of a show count this many times. */
export const LAST_MODE_WEIGHT = 1.5;

/** Speed points are rounded to this step. */
export const SPEED_STEP = 10;

// A very small number that corrects the error of floating point numbers before rounding.
const EPSILON = 1e-9;

/**
 * Rounds a value to the nearest multiple of the step. A value in the middle goes up.
 * @param {number} value
 * @param {number} step
 * @returns {number}
 */
export function roundTo(value, step) {
  return Math.floor(value / step + 0.5 + EPSILON) * step;
}

/**
 * Gives the speed points of a correct answer: base x (0.5 + 0.5 x time left / total time),
 * rounded to the nearest 10.
 * @param {number} base    The points of an answer at the start of the timer.
 * @param {number} leftMs  The time that was left when the answer came.
 * @param {number} totalMs The full time of the timer.
 * @returns {number}
 */
export function speedPoints(base, leftMs, totalMs) {
  const part = totalMs > 0 ? Math.min(1, Math.max(0, leftMs / totalMs)) : 0;
  return roundTo(base * (0.5 + 0.5 * part), SPEED_STEP);
}

/**
 * Gives the weight of a mode in a show. The last mode of a show with two or more modes counts 1.5 times.
 * @param {number} index The position of the mode in the show, from 0.
 * @param {number} count The number of modes in the show.
 * @returns {number}
 */
export function modeWeight(index, count) {
  return count > 1 && index === count - 1 ? LAST_MODE_WEIGHT : 1;
}

/**
 * Multiplies points by the weight of the mode. The result is a whole number.
 * @param {number} points
 * @param {number} weight
 * @returns {number}
 */
export function weighted(points, weight) {
  return roundTo(points * weight, 1);
}

/**
 * Adds points to a score. The result is a whole number and it is never below 0.
 * @param {number} score
 * @param {number} points The points to add. The value can be negative.
 * @returns {number}
 */
export function addPoints(score, points) {
  return Math.max(0, roundTo(score + points, 1));
}

/**
 * Gives the rank of each seat. The seat with the most points has the rank 1.
 * Seats with equal points share the rank, and the next rank is then left out.
 * @param {{ id: string, score: number }[]} seats
 * @returns {Object<string, number>} The rank for each seat id.
 */
export function ranks(seats) {
  /** @type {Object<string, number>} */
  const result = {};
  for (const seat of seats) {
    result[seat.id] = 1 + seats.filter((other) => other.score > seat.score).length;
  }
  return result;
}
