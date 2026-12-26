import { assert, assertEqual, test } from "../harness.js";
import { loadPack } from "../../site/js/game/content.js";
import { gameTitle } from "../../site/js/ui/format.js";
import { createMotionTracker, stepMotionTracker } from "../../site/js/host/show-motion.js";
import { catalogPlayableVideos, creditForVideo } from "../../site/js/host/catalog-credits.js";
import { linkedSongs } from "../../site/js/host/linked-songs.js";
import { eligibleSongs, mixes, mixFor, selectMix } from "../../site/js/game/music-mixes.js";
import { catalogSelection, changeGuessMode } from "../../site/js/host/music-setup.js";
import { createCatalogMatcher } from "../../site/js/host/local-songs.js";
import { songKey } from "../../site/js/host/song-library.js";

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

test("the shared index resolves catalog links and lets host start times override built-in tracks", () => {
  const row = { id: "my-0004", title: "Dancing Queen", artist: "ABBA", year: 1976, mix: "hits" };
  const supplied = { title: "", artist: "", videoId: "xFrGuyw1V8s", startSeconds: 13 };
  const match = createCatalogMatcher([row]);
  assertEqual(match(supplied), row);
  assertEqual(match({ ...supplied, title: "Another song" }), null);
  assertEqual(match({ ...supplied, videoId: "fixture0001" }), null);
  assertEqual(creditForVideo("xFrGuyw1V8s"), "my-0004");
  assertEqual(creditForVideo("hpSrLjc5SMs"), "my-0079");
  assertEqual(creditForVideo("21bm9uJYuRo"), "my-0119");
  assertEqual(creditForVideo("gvLJZKdrDZ4"), "my-0181");
  assertEqual(creditForVideo("dbt5mq6JeK0"), "my-0342");
  const empty = { mix: "all", folder: new Map(), files: [], library: [], guessMode: "both" };
  const catalogMerged = catalogSelection(empty, [row]);
  assertEqual(catalogMerged.catalogReady, true);
  assertEqual(catalogMerged.tracks.length, linkedSongs.length + 1);
  assertEqual(catalogMerged.tracks[0].videoId, "xFrGuyw1V8s");
  assertEqual(catalogMerged.tracks[0].startSeconds, 20);
  const linked = catalogSelection({ ...empty, library: [supplied] }, [row]);
  assertEqual(linked.tracks.length, linkedSongs.length + 1);
  assertEqual(linked.tracks[0].id, "my-0004");
  assertEqual(linked.tracks[0].videoId, supplied.videoId);
  assertEqual(linked.tracks[0].startSeconds, 13);
  assertEqual(linked.tracks[0].genres, ["pop"]);
  // Overriding one ID on a multi-ID catalog track keeps host startSeconds and verified fallbacks.
  const wonderwall = { id: "my-0079", title: "Wonderwall", artist: "Oasis", year: 1995, mix: "rock" };
  const customWonderwall = { title: "", artist: "", videoId: "hpSrLjc5SMs", startSeconds: 9 };
  const override = catalogSelection({ ...empty, library: [customWonderwall] }, [wonderwall]);
  const mergedWonderwall = override.tracks.find((track) => track.id === "my-0079");
  assertEqual(mergedWonderwall.videoId, "hpSrLjc5SMs");
  assertEqual(mergedWonderwall.startSeconds, 9);
  assertEqual(mergedWonderwall.fallbackVideoIds, ["bx1Bh8ZvH84"]);
});

test("the full merged catalog has 428 verified tracks with zero blocked IDs, zero duplicates and ordered fallbacks", async () => {
  const blocked = new Set([
    "8WYHDfJDPDc", "J7ATTjg7tpE", "Wnn6M1nNiKQ", "X7bHe--mp1g",
    "hkXHsK4AQPs", "pjrBPHjCiuI", "sy6CfanTLHU", "ukufnwluXHc", "w-rv2BQa2OU",
  ]);
  const catalog = await loadPack("music-year");
  const merged = catalogSelection({ mix: "all", folder: new Map(), files: [], library: [], guessMode: "both" }, catalog);
  assertEqual(merged.catalogReady, true);
  assertEqual(merged.source, "videos");
  assertEqual(merged.tracks.length, 428);
  assertEqual(merged.pool.length, 428);
  assertEqual(eligibleSongs(merged.tracks, "both").length, 428);
  assertEqual(new Set(merged.tracks.map((t) => t.videoId)).size, 428);
  assertEqual(new Set(merged.tracks.map(songKey)).size, 428);
  const multi = merged.tracks.filter((t) => t.fallbackVideoIds?.length);
  assertEqual(multi.length, 16);
  for (const row of merged.tracks) {
    assertEqual(row.startSeconds, 20);
    assert(/^[\w-]{11}$/.test(row.videoId));
    assert(!blocked.has(row.videoId), "Blocked primary ID " + row.videoId);
    for (const alt of row.fallbackVideoIds || []) {
      assert(/^[\w-]{11}$/.test(alt));
      assert(!blocked.has(alt), "Blocked fallback ID " + alt);
      assert(alt !== row.videoId);
    }
    const url = new URL(row.playbackUrl);
    assertEqual(url.origin, "https://www.youtube.com");
    assertEqual([...url.searchParams.keys()], ["v", "t"]);
    assertEqual(url.searchParams.get("v"), row.videoId);
    assertEqual(url.searchParams.get("t"), "20s");
  }
  const byId = new Map(merged.tracks.map((t) => [t.id, t]));
  assertEqual([byId.get("my-0079").videoId, byId.get("my-0079").fallbackVideoIds], ["bx1Bh8ZvH84", ["hpSrLjc5SMs"]]);
  assertEqual([byId.get("my-0119").videoId, byId.get("my-0119").fallbackVideoIds], ["kd9TlGDZGkI", ["21bm9uJYuRo"]]);
  assertEqual([byId.get("my-0342").videoId, byId.get("my-0342").fallbackVideoIds], ["dbt5mq6JeK0", ["U_JFLb1IItM"]]);
  assertEqual(byId.get("my-0867").fallbackVideoIds.length, 2);
  assertEqual(catalogPlayableVideos("my-0026"), null);
  assertEqual(creditForVideo("ukufnwluXHc"), "my-0026");
  // Every preset mix, genre and decade 1950s-2020s has playable tracks.
  for (const mix of mixes) {
    assert(merged.tracks.some(mix.accepts), "No playable songs in mix " + mix.id);
  }
  // Pasting an alternate link for Stay ("&" vs "and") replaces my-0395 without duplicating radio-39.
  const stayAlt = catalogSelection({
    mix: "all", folder: new Map(), files: [], guessMode: "both",
    library: [{ artist: "Maurice Williams & The Zodiacs", title: "Stay", year: 1960, videoId: "fixture0009", startSeconds: 14 }],
  }, catalog);
  assertEqual(stayAlt.tracks.length, 428);
  assertEqual(stayAlt.tracks.filter((t) => t.title === "Stay" && t.year === 1960).length, 1);
  // Preserving reggae before hydration resolves to 6 tracks once catalog loads.
  const pendingReggae = catalogSelection({ mix: "reggae", folder: new Map(), files: [], library: [], guessMode: "both" }, []);
  assertEqual(pendingReggae.mix, "reggae");
  const hydratedReggae = catalogSelection(pendingReggae, catalog);
  assertEqual(hydratedReggae.mix, "reggae");
  assertEqual(hydratedReggae.tracks.length, 6);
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
