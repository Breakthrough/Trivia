import { createGame, hostView, reduce, seatView } from "../site/js/game/engine.js";
import { modes } from "../site/js/game/modes/index.js";
import { deepFreeze, join } from "./helpers.js";

export const ITEMS = Array.from({ length: 4 }, (_, index) => ({
  id: "bl-" + (index + 1), topic: "places", tone: "family",
  prompt: "The capital of Canada is ____.", truth: "Ottawa", aliases: ["Bytown"],
  lies: ["London", "Toronto", "Montreal", "Edmonton", "Victoria", "Regina", "Vancouver"],
  fact: "It is on the Ottawa River.", src: "https://example.com/",
}));

export function apply(state, event) {
  return reduce(deepFreeze(state), deepFreeze(event), modes).state;
}

export function start(count = 3, items = ITEMS, seed = 12, tone = "family") {
  let state = createGame("BKTR", seed);
  for (let index = 1; index <= count; index++) state = apply(state, join(index));
  state = apply(state, { type: "setTone", tone });
  return apply(state, { type: "startShow", modes: ["bluff"], length: "full", lastIsFull: false, items: { bluff: items } });
}

export function expire(state) {
  return apply(state, { type: "tick", ms: state.phase.remainingMs });
}

export function toWrite(...args) {
  return expire(expire(start(...args)));
}

export function send(state, number, kind, value) {
  return apply(state, { type: "intent", phaseId: state.phase.id, seatId: "s" + number, kind, value });
}

export function big(state) {
  return hostView(state, modes).mode.view;
}

export function mine(state, number) {
  return seatView(state, modes, "s" + number).mode.view;
}

export function vote(state, number, text, double = false) {
  const { id } = big(state).options.find((option) => option.text === text);
  return send(state, number, "pick", { id, double });
}
