// Host only. Keep counts and scoreboards in this tab, never the screens
// themselves. They can contain drawings, written answers and song details.
import { SCORES_PHASE } from "../game/phases.js";
import { ranks } from "../game/scoring.js";
import { plural } from "../ui/format.js";

/** @typedef {{ id: string, title: string, detail: string, seatIds: string[] }} Award */
/** @typedef {{ awards: Award[] }} Recap */

/** @type {[string, string, (n: number) => string][]} */
const categories = [
  ["bluff", "Poker Face", (n) => plural(n, "successful bluff", "successful bluffs")],
  ["music", "Pitch Perfect", (n) => plural(n, "perfect track", "perfect tracks")],
  ["speed", "Quick Draw", (n) => "Fastest correct on " + plural(n, "Rapid Fire question", "Rapid Fire questions")],
  ["artist", "Art Director", (n) => "Their art got " + plural(n, "correct guess", "correct guesses")],
  ["book", "Mind Reader", (n) => "Matched " + plural(n, "Open Book answer", "Open Book answers")],
  ["comeback", "The Comeback", (n) => "Climbed " + plural(n, "place", "places") + " by the finish"],
  ["doubles", "Big Swing", (n) => plural(n, "Double Down", "Double Downs") + " fell short"],
];

function record(show, { mode, seats }) {
  const { view } = mode;
  show.boards.push(seats.map(({ id, score }) => ({ id, score })));
  for (const { id } of seats) {
    if (!show.stats.has(id)) {
      show.stats.set(id, { bluff: 0, music: 0, speed: 0, artist: 0, book: 0, comeback: 0, doubles: 0 });
    }
    const stats = show.stats.get(id);
    if (mode.id === "bluff") {
      // One hit per bluff, even with multiple votes. Each coauthor gets credit.
      if (view.reveal.some((row) => !row.truth && row.writers.includes(id) && row.pickers.length)) stats.bluff++;
      if (view.missedDoubles.includes(id)) stats.doubles++;
    } else if (mode.id === "music-year") {
      // A positive streak means every required pick on this track was right.
      if (view.streaks[id] > 0) stats.music++;
    } else if (mode.id === "rapid-fire") {
      // The engine already breaks speed ties using the order of final picks.
      if (view.spinnerId === id) stats.speed++;
    } else if (mode.id === "draw") {
      if (view.artistId === id) stats.artist += view.right;
    } else if (mode.id === "open-book") {
      if (view.reveal.some((row) => row.truth && row.pickers.includes(id))) stats.book++;
    }
  }
}

function finish(show, seats) {
  // Compare the lowest scored position to the finish. Removed seats
  // have already left these boards, so a kick cannot earn a comeback.
  for (const board of show.boards) {
    const then = ranks(board);
    for (const { id, score } of board) {
      const seat = seats.find((player) => player.id === id);
      const stats = show.stats.get(id);
      if (seat.score > score) stats.comeback = Math.max(stats.comeback, then[id] - seat.rank);
    }
  }

  const awards = [];
  for (const [id, title, describe] of categories) {
    const best = Math.max(0, ...Array.from(show.stats.values(), (stats) => stats[id]));
    if (!best) continue;
    const seatIds = seats.filter((seat) => show.stats.get(seat.id)?.[id] === best).map((seat) => seat.id);
    awards.push({ id, title, detail: describe(best), seatIds });
  }
  return { awards };
}

function removeSeat(show, id) {
  show.stats.delete(id);
  show.boards = show.boards.map((board) => board.filter((seat) => seat.id !== id));
  if (show.recap) {
    const awards = show.recap.awards.map((award) => ({
      ...award, seatIds: award.seatIds.filter((seatId) => seatId !== id),
    })).filter((award) => award.seatIds.length);
    show.recap = { awards };
  }
}

export function createAfterpartyStats() {
  let show = null;

  /**
   * Call on each host screen. Count the phase where points are posted once,
   * even if a timer, pause or reconnect delivers the same board many times.
   * @param {import("../game/types.js").HostView | null} game
   * @returns {Recap | null}
   */
  function sync(game) {
    if (!game || game.stage === "lobby") {
      show = null;
      return null;
    }
    if (!show || game.room !== show.room || (show.recap && (game.stage !== "final" || game.phaseId !== show.finalId))) {
      // A recovered game can have points from rounds we never saw. Wait
      // for the next show instead of handing out partial leaderboards.
      const complete = game.stage === "playing" && !game.held && game.show?.index === 0
        && (game.show.round ?? 1) === 1 && game.mode?.view.number <= 1;
      show = { room: game.room, complete, stats: new Map(), boards: [], lastScore: -1, recap: null };
    }
    // A temporary disconnect keeps the seat. A removed seat loses its stats.
    for (const id of show.stats.keys()) {
      if (!game.seats.some((seat) => seat.id === id)) removeSeat(show, id);
    }
    if (game.stage === "final") {
      show.finalId = game.phaseId;
      if (!show.recap) show.recap = finish(show, game.seats);
      return show.recap;
    }
    if (show.complete && game.phase?.name === SCORES_PHASE && game.phaseId > show.lastScore) {
      record(show, game);
      show.lastScore = game.phaseId;
    }
    return null;
  }

  return { sync };
}
