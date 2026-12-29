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
  if (mode.id === "rapid-fire" && view.wheel) {
    const { kind, victimId } = view.wheel;
    if (kind === "double") return "wheeldouble";
    if (kind === "steal" && victimId) return "wheelsteal";
    if (kind === "share") return "wheelshare";
    if (kind === "whiff") return "wheelwhiff";
  }
  if (seats.some(({ id }) => view.streaks?.[id] === 3)) return "streak";
  if (mode.id === "draw") {
    if (view.asked >= 1 && view.right === view.asked) return "drawing";
    if (view.asked >= 1 && view.right === 0) return "drawmiss";
    if (view.asked >= 2 && view.right === 1) return "drawsolo";
  }
  if (mode.id === "bluff") {
    if (view.missedDoubles?.length > 0) return "bust";
    if (view.reveal?.some((row) => !row.truth && row.writers.length && row.pickers.length >= 2)) return "lie";
    if (view.reveal?.some((row) => !row.truth && !row.writers.length && row.pickers.length >= 1)) return "housetrap";
    if (view.matchedCount > 0) return "wrote";
    if (view.reveal?.some((row) => row.truth && row.pickers.length >= 1)
        && view.reveal.every((row) => row.truth || row.pickers.length === 0)) return "spotted";
  }
  if (mode.id === "open-book") {
    const picked = view.reveal?.some((row) => row.pickers.length > 0);
    if (view.reveal?.some((row) => !row.truth && row.pickers.length > view.tally?.right
        && (view.tally?.right > 0 || row.pickers.length >= 2))) return "forgery";
    if (view.tally?.of >= 2 && view.tally.right === view.tally.of) return "booksweep";
    if (view.tally?.of >= 2 && view.tally.right === 0 && picked) return "bookmiss";
    if (view.tally?.of >= 2 && view.tally.right === 1) return "booksolo";
  }
  const runner = seats.find((seat) => seat.rank === 2);
  if (runner && leaders.length === 1 && leaders[0].score - runner.score <= 100 * mode.weight) return "photo";
  if (mode.id !== "music-year" && mode.id !== "rapid-fire") return null;
  if (view.correct == null || !view.picks) return null;
  const perfect = seats.filter(({ id }) => view.picks[id] === view.correct
    && (!view.twoPicks || view.songPicks?.[id] === view.songCorrect));
  if (perfect.length === seats.length && seats.length > 1) return "sweep";
  if (view.twoPicks && perfect.length) return "double";
  if (mode.id === "music-year" && view.twoPicks && view.songCorrect != null && view.songPicks) {
    const titles = seats.filter(({ id }) => view.songPicks[id] === view.songCorrect).length;
    const dates = seats.filter(({ id }) => view.picks[id] === view.correct).length;
    if (titles > dates) return "titlehits";
    if (dates > titles) return "datehits";
    if (titles && dates) return "split";
    if (Object.keys(view.picks).length >= 2 && Object.keys(view.songPicks).length >= 2) return "nobody";
  }
  if (!view.twoPicks && perfect.length === 1) return "solo";
  if (!view.twoPicks && !perfect.length && Object.keys(view.picks).length >= 2) return "nobody";
  if (mode.id === "music-year" && Object.keys(view.picks).length && runner && leaders.length === 1
      && leaders[0].score - runner.score <= 1000 * mode.weight * (view.twoPicks ? 2 : 1)) return "close";
  return null;
}

const switches = {
  "rapid-fire": "mixtrivia", bluff: "mixlies", "music-year": "mixmusic", draw: "mixdraw", "open-book": "mixbook",
};

const HIGH_DRAMA = new Set([
  "tie", "comeback", "lead",
  "wheeldouble", "wheelsteal", "wheelshare", "wheelwhiff",
  "bust", "lie", "housetrap", "forgery",
  "midgame", "finalround",
]);

export function scorePacing(game, before, lastReaction) {
  const { id, view } = game.mode;
  const { number, count } = view;
  const recent = lastReaction && number - lastReaction.number < 2;
  if (game.show?.cycles) {
    // In Mix, a game's last question need not be the show's last question.
    // Never call the last track, half way point or a new song at a switch.
    const handoff = switches[game.show.nextId];
    if (!handoff) return { ms: SCORES_MS, line: null };
    const event = highlight(game, before);
    const reaction = event && event !== "close" && !(recent && event === lastReaction.line);
    return { ms: SCORES_MS, line: reaction ? event : handoff };
  }
  if (number >= count) return { ms: SCORES_MS, line: null };
  if (id === "music-year") {
    // Each gap has room for one short line. Rotate in a handoff if the same
    // result would be called twice in a row. The final gets its own sign-off.
    const event = number === count - 1 ? "last" : count >= 6 && number * 2 === count ? "half" : highlight(game, before);
    const line = event && !(recent && event === lastReaction.line) ? event : "next";
    return { ms: SCORES_MS, line };
  }
  const raw = highlight(game, before);
  const pacing = count >= 3 && number === count - 1 ? "finalround" : count >= 4 && number * 2 === count ? "midgame" : null;
  const sameRecent = recent && raw && raw === lastReaction.line;
  const allowRaw = raw && !sameRecent && (!recent || HIGH_DRAMA.has(raw));
  const line = allowRaw ? raw : (pacing && !(recent && pacing === lastReaction.line) ? pacing : null);
  const leaders = game.seats.filter((seat) => seat.rank === 1);
  const changed = before.seats.some((seat) => seat.rank === 1 && seat.id !== leaders[0]?.id);
  const linger = number === 1 || leaders.length !== 1 || changed || line;
  return { ms: linger ? SCORES_MS : QUICK_SCORES_MS, line };
}
