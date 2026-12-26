import { assert, assertEqual, test } from "../harness.js";
import { LAST_YEAR } from "../../site/js/game/release-year.js";
import { eligibleSongs, mixFor } from "../../site/js/game/music-mixes.js";
import { TITLE_LIMIT, ARTIST_LIMIT } from "../../site/js/host/credit-limits.js";
import { libraryPool } from "../../site/js/host/library-mixes.js";
import { matchLibrary } from "../../site/js/host/mix-library.js";
import { songKey } from "../../site/js/host/song-library.js";

const known = Object.freeze({
  id: "song-1", title: "High Windows", artist: "Sky Club", year: 1984, tone: "family", genres: ["rock", "pop"],
});
const catalog = [known, { ...known, id: "song-2", title: "South Pier", genres: ["pop"] }];
const empty = { local: new Map(), links: new Map() };
const video = (title, number, artist = "Sky Club") => ({ title, artist, videoId: "sample0000" + number });

test("mixes keep catalog credits and append only distinct videos the host provided", () => {
  const extra = Object.freeze({ ...video("Blue Monday Morning", 2), year: "1993", startSeconds: 12,
    youtubeAccount: true, id: "paste-50", fileKey: "ignore", src: "ignore", unrelated: "ignore" });
  const library = [
    { ...video("High Windows (Remastered)", 1), year: 2020, startSeconds: 7 },
    extra, video("Blue Monday Morning!", 3), video("Renamed", 2), video("Renamed again", 1),
    video("High Windows", 4, "Second Band"),
  ];
  const matches = matchLibrary(catalog, new Map(), [], library);
  const rows = libraryPool(catalog, "videos", matches, [], library);
  assertEqual(rows.length, 3);
  assertEqual(rows[0], { ...known, videoId: library[0].videoId, startSeconds: 7 });
  assertEqual(rows[1], {
    id: "library-" + songKey(extra), artist: extra.artist, title: extra.title, tone: "family", genres: ["pop"],
    year: 1993, videoId: extra.videoId, startSeconds: 12, youtubeAccount: true,
  });
  assertEqual(rows[2].artist, "Second Band");
  assertEqual(rows[2].year, null);
  assert(mixFor("era-1990").accepts(rows[1]));
  assertEqual(libraryPool(catalog, "text", matches, [], library), []);
  assertEqual(libraryPool(catalog, "files", matches, [], library), []);
});

test("local mixes preserve folder keys and the original index of unmatched files", () => {
  const first = { name: "metadata-only.wav", size: 1 };
  const other = { name: "other.wav", size: 2 };
  const files = [
    { title: "Other label", artist: "North", file: first },
    { title: "", file: { name: "blank.wav" } },
    { title: "New Track", artist: "North", file: other, year: "2002", genre: "Hip Hop", videoId: "sample00000" },
    { title: "Renamed", file: other },
    { title: "New track!", artist: "North", file: { name: "duplicate.wav" } },
  ];
  const matches = { local: new Map([[known.id, first]]), links: new Map() };
  const rows = libraryPool(catalog, "files", matches, files, [video("Wrong source", 1)]);
  assertEqual(rows[0], { ...known, fileKey: "mix-song-1" });
  assertEqual(rows[1], { id: "library-" + songKey(files[2]), title: "New Track", artist: "North",
    tone: "family", fileKey: "audio-2", year: 2002, genres: ["hip-hop"] });
  assertEqual(rows.length, 2);
  assert(!JSON.stringify(rows).includes(".wav"));
});

test("duplicate remasters and missing artist credits cannot re-enter as unmatched tracks", () => {
  const library = [video("High Windows", 1), video("High Windows (Remastered)", 2),
    video("High Windows", 3, ""), video("High Windows (Live)", 4)];
  const matches = matchLibrary(catalog, new Map(), [], library);
  const rows = libraryPool(catalog, "videos", matches, [], library);
  assertEqual(rows.map((row) => row.videoId), [library[0].videoId, library[3].videoId]);
});

test("unmatched tracks have stable, unique identities even after reordering and changing dates", () => {
  const list = [video("First", 1), video("Second", 2)];
  const collision = { ...known, id: "library-" + songKey(list[0]) };
  const matches = { ...empty, links: new Map([[collision.id, { videoId: "sample00003" }]]) };
  const pool = (rows) => libraryPool([collision], "videos", matches, [], rows);
  const before = pool(list);
  const after = pool([{ ...list[1], year: 1998 }, list[0]]);
  assertEqual(new Set(before.map((row) => row.id)).size, 3);
  assertEqual(after.map((row) => row.id), [collision.id, before[2].id, before[1].id]);
  assert(before.every((row) => /^[a-z0-9-]+$/.test(row.id)));
});

test("only meaningful playable credits enter the source pool, including undated titles", () => {
  const library = [video("  ", 1), video("YouTube video", 2), video("Private video", 3),
    { title: "No video" }, { title: "Broken", videoId: "short" },
    { ...video("  New\n track ", 4, ""), year: LAST_YEAR + 1, startSeconds: -12 },
    { ...video("X".repeat(100), 5, "Y".repeat(100)), year: "not a year" },
  ];
  const rows = libraryPool([], "videos", empty, [], library);
  assertEqual(rows.length, 2);
  assertEqual(rows[0].title, "New track");
  assertEqual(rows[0].startSeconds, 0);
  assertEqual(rows[1].title.length, TITLE_LIMIT);
  assertEqual(rows[1].artist.length, ARTIST_LIMIT);
  assert(rows.every((row) => row.year === null));
  assertEqual(eligibleSongs(rows, "title"), rows);
  assertEqual(eligibleSongs(rows, "both"), []);
  assertEqual(libraryPool([], "files", empty, [{ title: "Unlinked" }, { title: "Empty", file: { size: 0 } },
    { title: "Untitled track", file: { size: 1 } }], []), []);
});

test("explicit genre tags win and conflicting or partial artist evidence stays unclassified", () => {
  const mixed = [...catalog, { ...known, id: "s3", artist: "Crossroads", genres: ["funk"] },
    { ...known, id: "s4", artist: "Crossroads", genres: ["country"] }];
  const rows = libraryPool(mixed, "videos", empty, [], [
    { ...video("One", 1), genre: "R&B" },
    { ...video("Two", 2), genres: ["Classic Rock", "rock", "unrecognized"] },
    video("Three", 3, "  SKY CLUB "), video("Four", 4, "Crossroads"),
    video("Five", 5, "Sky Club featuring Other"), video("Rock and roll", 6, ""),
    { ...video("Seven", 7), genre: "Unknown" },
  ]);
  assertEqual(rows.map((row) => row.genres), [["soul"], ["classic-rock", "rock"], ["pop"], [], [], [], []]);
});
