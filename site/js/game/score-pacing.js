// Decide the length and host cue together so the room clock does not depend
// on the browser loading or playing a sound.
import { SCORES_MS, QUICK_SCORES_MS } from "./phases.js";

// Only call a lead change when the standings actually changed on this score screen.
export function highlight(game, before) {
  const { seats, mode } = game;
  const { view } = mode;
  const leaders = seats.filter((seat) => seat.rank === 1);
  const old = before.seats.filter((seat) => seat.rank === 1);
  const changed = old.length !== leaders.length || leaders.some((seat) => !old.some((was) => was.id === seat.id));
  if (changed && leaders.length > 1) return "tie";
  if (changed && leaders.length === 1 && old.length < before.seats.length) {
    const prior = before.seats.find((seat) => seat.id === leaders[0].id);
    if (prior && prior.rank > 1 && seats.length >= 3 && prior.rank === Math.max(...before.seats.map((s) => s.rank))) return "comeback";
    if (prior?.rank > 1) return "lead";
  }
  if (seats.some(({ id }) => view.streaks?.[id] === 3)) return "streak";
  if (mode.id === "draw" && view.asked >= 1 && view.right === view.asked) return "drawing";
  if (mode.id === "bluff" && view.reveal.some((row) => !row.truth && row.writers.length && row.pickers.length >= 2)) return "lie";
  if (mode.id === "open-book" && view.reveal.some((row) => !row.truth && row.pickers.length > view.tally?.right)) return "forgery";
  const runner = seats.find((seat) => seat.rank === 2);
  if (runner && leaders.length === 1 && leaders[0].score - runner.score <= 100 * mode.weight) return "photo";
  if (mode.id !== "music-year" && mode.id !== "rapid-fire") return null;
  if (view.correct == null || !view.picks) return null;
  const perfect = seats.filter(({ id }) => view.picks[id] === view.correct
    && (!view.twoPicks || view.songPicks?.[id] === view.songCorrect));
  if (perfect.length === seats.length && seats.length > 1) return "sweep";
  if (view.twoPicks && perfect.length) return "double";
  if (!view.twoPicks && perfect.length === 1) return "solo";
  if (!view.twoPicks && !perfect.length && Object.keys(view.picks).length >= 2) return "nobody";
  if (mode.id === "music-year") {
    if (runner && leaders.length === 1 && leaders[0].score - runner.score < 1000 * mode.weight * (view.twoPicks ? 2 : 1)) return "close";
    if (view.count >= 6 && view.number * 2 === view.count) return "half";
  }
  return null;
}

export function scorePacing(game, before, lastReaction) {
  const { id, view } = game.mode;
  const { number, count } = view;
  if (number >= count) return { ms: SCORES_MS, line: null };
  const lastTrack = id === "music-year" && number === count - 1;
  const quiet = lastReaction && number - lastReaction.number < 2;
  const line = lastTrack ? "last" : quiet ? null : highlight(game, before);
  const leaders = game.seats.filter((seat) => seat.rank === 1);
  const changed = before.seats.some((seat) => seat.rank === 1 && seat.id !== leaders[0]?.id);
  const linger = number === 1 || leaders.length !== 1 || changed || line;
  return { ms: linger ? SCORES_MS : QUICK_SCORES_MS, line };
}
