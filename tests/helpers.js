// Tools that the test files share.
import { reduce } from "../site/js/game/engine.js";

/**
 * Freezes a value and all that it holds. A change of a frozen object throws an error in a module,
 * so the tests find code that changes its input.
 * @template T
 * @param {T} value
 * @returns {T}
 */
export function deepFreeze(value) {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

/**
 * Does events one after the other, with a frozen state and frozen events.
 * @param {import("../site/js/game/types.js").GameState} state
 * @param {import("../site/js/game/types.js").ModeModule[]} modes
 * @param {...import("../site/js/game/types.js").GameEvent} events
 * @returns {{ state: import("../site/js/game/types.js").GameState,
 *   effects: import("../site/js/game/types.js").Effect[] }} The last state and all effects.
 */
export function run(state, modes, ...events) {
  const effects = [];
  let current = state;
  for (const event of events) {
    const result = reduce(deepFreeze(current), deepFreeze(event), modes);
    current = result.state;
    effects.push(...result.effects);
  }
  return { state: current, effects };
}

/**
 * Makes the event of a seat that joins. Seat number 1 has the id "s1", the name "P1" and the avatar "av1".
 * @param {number} number
 * @returns {import("../site/js/game/types.js").GameEvent}
 */
export function join(number) {
  return { type: "seatJoined", seat: { id: "s" + number, name: "P" + number, avatar: "av" + number } };
}

/**
 * Gives the effects of one type.
 * @param {import("../site/js/game/types.js").Effect[]} effects
 * @param {string} type
 * @returns {any[]}
 */
export function ofType(effects, type) {
  return effects.filter((effect) => effect.type === type);
}

/**
 * Gives the score of each seat.
 * @param {import("../site/js/game/types.js").GameState} state
 * @returns {Object<string, number>}
 */
export function scores(state) {
  return Object.fromEntries(state.seats.map((seat) => [seat.id, seat.score]));
}
