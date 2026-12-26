import { assert, assertEqual, test } from "../harness.js";
import { gameTitle } from "../../site/js/ui/format.js";
import { createMotionTracker, stepMotionTracker } from "../../site/js/host/show-motion.js";
import { linkedSongs } from "../../site/js/host/linked-songs.js";
import { eligibleSongs, mixFor, selectMix } from "../../site/js/game/music-mixes.js";
import { catalogSelection, changeGuessMode } from "../../site/js/host/music-setup.js";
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
  assertEqual(catalogSelection(empty, [row]).tracks, linkedSongs);
  assert(!linkedSongs.some(track => track.videoId === supplied.videoId));
  const linked = catalogSelection({ ...empty, library: [supplied] }, [row]);
  assertEqual(linked.tracks.length, linkedSongs.length + 1);
  assertEqual(linked.tracks[0], { ...row, videoId: supplied.videoId, startSeconds: 0 });
});

test("the linked library starts a full show without syncing, duplicates or playlist data", () => {
  const song = { mix: "party", folder: new Map(), files: [], library: [], guessMode: "both" };
  const initial = catalogSelection(song, []);
  assertEqual(initial.source, "videos");
  assertEqual(initial.tracks.length, 75);
  assertEqual(new Set(initial.tracks.map(t => t.videoId)).size, 75);
  assertEqual(eligibleSongs(initial.tracks, "both").length, 75);
  for (const row of initial.tracks) {
    const url = new URL(row.playbackUrl);
    assertEqual(url.origin, "https://www.youtube.com");
    assertEqual([...url.searchParams.keys()], ["v", "t"]);
    assertEqual(url.searchParams.get("v"), row.videoId);
    assertEqual(url.searchParams.get("t"), row.startSeconds + "s");
    assert(/^[\w-]{11}$/.test(row.videoId));
    assert(mixFor("era-" + Math.floor(row.year / 10) * 10).accepts(row));
  }
  const draw = selectMix("party", initial.tracks, { count: 20, used: [], tone: "family", random: () => 0.33 });
  assertEqual(new Set(draw.items.map(row => row.videoId)).size, 20);
  const saved = linkedSongs.map(({ videoId, artist, title, year }) => ({ videoId, artist, title, year, startSeconds: 13 }));
  const again = catalogSelection({ ...song, library: saved }, []);
  assertEqual(again.tracks.length, 75);
  assert(again.tracks.every(row => row.startSeconds === 13));
  assertEqual(again.tracks.filter(mixFor("alternative").accepts).length,
    initial.tracks.filter(mixFor("alternative").accepts).length);
});

test("new private picks without dates only join the title pool", () => {
  const unknown = { title: "Radio Draft", artist: "Fixture", videoId: "fixture0001" };
  const selection = catalogSelection({ mix: "all", folder: new Map(), files: [], library: [unknown], guessMode: "both" }, []);
  assertEqual(selection.tracks.length, linkedSongs.length);
  const title = changeGuessMode(selection, "title");
  assertEqual(title.tracks.length, linkedSongs.length + 1);
  assertEqual(changeGuessMode(title, "year").tracks.length, linkedSongs.length);
});

test("Music names agree across handoffs, the host and the controller", () => {
  const music = { id: "music-year", title: "Guess the Year" };
  assertEqual(gameTitle(music), "Music");
  assertEqual(gameTitle({ ...music, view: {} }), "Guess the Year");
  assertEqual(gameTitle({ ...music, view: { titleOnly: true } }), "Name the Song");
  assertEqual(gameTitle({ ...music, view: { twoPicks: true } }), "Song & Date");
  assertEqual(gameTitle({ id: "bluff", title: "Hogwash" }), "Hogwash");
});
