import { assert, assertEqual, test } from "../harness.js";
import { gameTitle } from "../../site/js/ui/format.js";
import { createMotionTracker, stepMotionTracker } from "../../site/js/host/show-motion.js";
import { catalogSelection } from "../../site/js/host/music-setup.js";
import { createCatalogMatcher } from "../../site/js/host/local-songs.js";

test("logo plays once and motion never follows the show into answers", () => {
  const lobby = { room: "ABCD", stage: "lobby", phaseId: 0, seats: [] };
  const tracker = createMotionTracker(lobby);
  const play = { ...lobby, stage: "playing", mode: { id: "bluff" }, phase: { name: "intro" }, phaseId: 1 };
  const first = stepMotionTracker(tracker, play, false);
  assertEqual(first.cue.kind, "logo");
  assert(first.cue.durationMs <= 1000);
  assertEqual(stepMotionTracker(tracker, play, false).action, "keep");
  assertEqual(stepMotionTracker(tracker, { ...play, phaseId: 2, phase: { name: "pick" } }, false).action, "clear");
  stepMotionTracker(tracker, { ...lobby, phaseId: 3, stage: "final" }, false);
  assert(stepMotionTracker(tracker, { ...play, phaseId: 4 }, false).cue?.kind !== "logo");
  assertEqual(stepMotionTracker(createMotionTracker(lobby), play, true).action, "clear");
});

test("the shared index only recognizes a link the host provided", () => {
  const row = { id: "my-0004", title: "Dancing Queen", artist: "ABBA", year: 1976, mix: "hits" };
  const supplied = { title: "", artist: "", videoId: "xFrGuyw1V8s" };
  const match = createCatalogMatcher([row]);
  assertEqual(match(supplied), row);
  assertEqual(match({ ...supplied, title: "Another song" }), null);
  assertEqual(match({ ...supplied, videoId: "fixture0001" }), null);
  const empty = { mix: "all", folder: new Map(), files: [], library: [] };
  assertEqual(catalogSelection(empty, [row]).tracks, []);
  assertEqual(catalogSelection({ ...empty, library: [supplied] }, [row]).tracks,
    [{ ...row, videoId: supplied.videoId, startSeconds: 0 }]);
});

test("Music names agree across handoffs, the host and the controller", () => {
  const music = { id: "music-year", title: "Guess the Year" };
  assertEqual(gameTitle(music), "Music");
  assertEqual(gameTitle({ ...music, view: {} }), "Guess the Year");
  assertEqual(gameTitle({ ...music, view: { titleOnly: true } }), "Name the Song");
  assertEqual(gameTitle({ ...music, view: { twoPicks: true } }), "Song & Date");
  assertEqual(gameTitle({ id: "bluff", title: "Hogwash" }), "Hogwash");
});
