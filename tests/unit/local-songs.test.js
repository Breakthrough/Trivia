import { assert, assertEqual, test } from "../harness.js";
import { LAST_YEAR } from "../../site/js/game/release-year.js";
import { createCatalogMatcher, readLocalSong } from "../../site/js/host/local-songs.js";
import { matchLibrary, scanFolder, tracksForSource } from "../../site/js/host/mix-library.js";

const catalog = [
  { artist: "Sky Club", title: "Good Morning", year: 1978 },
  { artist: "North", title: "Outside", year: 2002 },
  { artist: "South", title: "Outside", year: 1994 },
];

// Synthetic metadata only. No audio or network access.
test("folder matching keeps only the first copy and no local file data reaches the game", async () => {
  const songs = catalog.map((row, i) => ({ ...row, id: "song-" + i }));
  const files = ["Sky Club - Good Morning.wav", "artwork.jpg", "Good Morning.wav", "Outside.wav", "South - Outside.flac"]
    .map((name) => new File(["placeholder"], name));
  const folder = await scanFolder(files, songs, new Map(), () => {}, () => false);
  assertEqual(folder.size, 2);
  assert(folder.get("song-0") === files[0]);
  const matches = matchLibrary(songs, folder, [], [
    { artist: "North", title: "Outside", videoId: "test1234567", startSeconds: 12 },
    { artist: "Unknown", title: "Good Morning", videoId: "noMatch1234" },
  ]);
  const local = tracksForSource(songs, "files", matches);
  assertEqual(local.map((item) => item.fileKey), ["mix-song-0", "mix-song-2"]);
  assert(local.every((item) => !("file" in item || "name" in item || "videoId" in item)));
  assertEqual(tracksForSource(songs, "videos", matches), [{ ...songs[1], videoId: "test1234567", startSeconds: 12 }]);
  assertEqual(tracksForSource(songs, "text", matches), songs);
});

function size(value, bits) {
  return [3, 2, 1, 0].map((n) => (value >>> (bits * n)) & ((1 << bits) - 1));
}

function taggedFile(version, frames, name = "untitled.mp3") {
  const encode = (text) => new TextEncoder().encode(text);
  const bytes = [];
  for (const [id, text] of frames) {
    const data = typeof text === "string" ? [3, ...encode(text)] : text;
    bytes.push(...encode(id), ...size(data.length, version === 4 ? 7 : 8), 0, 0, ...data);
  }
  return new File([new Uint8Array([...encode("ID3"), version, 0, 0, ...size(bytes.length, 7), ...bytes])], name);
}

test("local file names supply the year, artist and title while preserving hyphens", async () => {
  assertEqual(await readLocalSong(new File([], "1987 My-Band - My Song - Live.MP3")),
    { year: 1987, artist: "My-Band", title: "My Song - Live" });
  assertEqual(await readLocalSong(new File([], "2001 - My Band \u2013 My Song.wav")),
    { year: 2001, artist: "My Band", title: "My Song" });
  assertEqual(await readLocalSong(new File([], "Unlisted.flac")), { year: null, artist: "", title: "Unlisted" });
});

test("local matches need a unique title or an exact artist and title", async () => {
  const read = (name) => readLocalSong(new File([], name), catalog);
  assertEqual(await read("good morning!.m4a"), catalog[0]);
  assertEqual(await read("1999 NORTH - Outside.mp3"), catalog[1]);
  assertEqual((await read("Outside.mp3")).year, null);
  assertEqual((await read("Another Band - Good Morning.mp3")).year, null);
  assertEqual((await read(`${LAST_YEAR + 1} Sky Club - Good Morning Live.mp3`)).year, null);
});

test("ID3v2.3 text frames override generic names and the catalog beats reissue dates", async () => {
  const file = taggedFile(3, [
    ["APIC", new Uint8Array(200)], ["TIT2", "Good Morning"], ["TPE1", "Sky Club"], ["TYER", "2024"],
  ]);
  assertEqual(await readLocalSong(file), { ...catalog[0], year: 2024 });
  assertEqual(await readLocalSong(file, catalog), catalog[0]);
});

test("ID3v2.4 reads dates and UTF-16 text after a large unrelated frame", async () => {
  const file = taggedFile(4, [
    ["COMM", "x".repeat(250)], ["TIT2", [1, 0xfe, 0xff, 0, 65, 0, 66, 0, 0]],
    ["TPE1", [1, 0xff, 0xfe, 67, 0, 68, 0]], ["TDRC", "2020-03-01"], ["TDOR", "1993-02"],
  ]);
  assertEqual(await readLocalSong(file), { title: "AB", artist: "CD", year: 1993 });
});

test("a large picture can precede odd-padded UTF-16 credit tags without reading the whole file", async () => {
  for (const version of [3, 4]) {
    const n = 1024 * 1024;
    const picture = new Uint8Array([65, 80, 73, 67, ...size(n, version === 4 ? 7 : 8), 0, 0]);
    const fields = taggedFile(version, [
      ["TIT2", [1, 0xff, 0xfe, 65, 0, 66, 0, 0]],
      ["TPE1", [2, 0, 67, 0, 68, 0, 0, 0]], ["TYER", "1985"],
    ]).slice(10);
    const head = new Uint8Array([73, 68, 51, version, 0, 0, ...size(n + 10 + fields.size, 7)]);
    const file = new Blob([head, picture, new Uint8Array(n), fields]);
    let total = 0;
    const found = await readLocalSong({ name: "untitled.mp3", slice(from, to) {
      total += to - from;
      return file.slice(from, to);
    } });
    assertEqual(found, { title: "AB", artist: "CD", year: 1985 });
    assert(total < 32 * 1024);
  }
});

test("partial metadata keeps valid hints and skips malformed text and future years", async () => {
  const file = taggedFile(4, [["TIT2", [3, 0xff]], ["TPE1", "Edited"], ["TDRC", "2120"]], "1979 Band - Track.mp3");
  assertEqual(await readLocalSong(file), { title: "Track", artist: "Edited", year: 1979 });
  assertEqual((await readLocalSong(taggedFile(4, [["TDRC", "2004-01-31"]]))).year, 2004);
  assertEqual((await readLocalSong(taggedFile(3, [["TYER", "2004x"]]))).year, null);
});

test("truncated or unreadable tags fall back to the name and reads stay bounded", async () => {
  let total = 0;
  const file = {
    name: "North - Outside.mp3",
    slice(start, end) {
      total += end - start;
      return new Blob([new Uint8Array(start === 0 ? [73, 68, 51, 4, 0, 0, 127, 127, 127, 127] : [84, 73])]);
    },
  };
  assertEqual(await readLocalSong(file, catalog), catalog[1]);
  assert(total > 10 && total <= 10 + 256 * 1024);
  assertEqual(await readLocalSong({ ...file, slice() { throw new Error("Unavailable"); } }, catalog), catalog[1]);
});

const songs = [
  ...catalog,
  { artist: "The Comets featuring Guest", title: "Blue Sky", year: 1980 },
  { artist: "S\u00f6lo", title: "42 Stars", year: 1982 },
];
const match = createCatalogMatcher(songs);

test("mix matching handles media suffixes on existing video rows with abbreviated artist credits", () => {
  const song = { ...songs[3], id: "sky" };
  for (const suffix of ["(Official Video)", "(Official Music Video)", "[Official Audio]", "(Lyrics)", "(Lyric Video)"]) {
    const video = { artist: "Comets", title: "Blue Sky " + suffix, videoId: "abcDEF12345", startSeconds: 13 };
    const matches = matchLibrary([song], new Map(), [], [video]);
    assertEqual(matches.links.get(song.id), { videoId: video.videoId, startSeconds: 13 });
  }
  assertEqual(match({ title: "Blue Sky (Official Audio)", artist: "Cover Band" }), null);
});

async function matchName(name, directory = "") {
  const file = new File([], name);
  if (directory) Object.defineProperty(file, "webkitRelativePath", { value: directory + "/" + name });
  return match(await readLocalSong(file), file);
}

test("the catalog matcher accepts either filename order and track numbers without losing numeric titles", async () => {
  for (const name of ["01 - Sky Club - Good Morning.mp3", "Good Morning - Sky Club.m4a",
    "1996 Sky Club - Good Morning (Remastered 2011).wav", "02._Sky_Club_-_Good_Morning.flac",
    "1-04 Good Morning [2011 Remaster].ogg", "Sky Club - Good Morning - 2011 Remaster.mp3"]) {
    assert((await matchName(name)) === songs[0]);
  }
  assert((await matchName("42 Stars.mp3")) === songs[4]);
  assert((await matchName("42 Stars - Solo.flac")) === songs[4]);
  assert((await matchName("01 Solo - 42 Stars.wav")) === songs[4]);
});

test("the matcher respects artist tags, even if the filename implies another song", async () => {
  const credited = taggedFile(4, [["TIT2", "Blue Sky (feat. Guest)"], ["TPE1", "Comets"], ["TDRC", "2018"]]);
  assert(match(await readLocalSong(credited), credited) === songs[3]);
  assert((await matchName("The Comets ft. Guest - Blue Sky.m4a")) === songs[3]);
  const cover = taggedFile(3, [["TIT2", "Good Morning"], ["TPE1", "Different Band"]], "Sky Club - Good Morning.mp3");
  assertEqual(match(await readLocalSong(cover), cover), null);
});

test("artist and album folders disambiguate tracks and reject other performers", async () => {
  assert((await matchName("03 Outside.wav", "Music/North/Beginnings")) === songs[1]);
  assert((await matchName("01 - Outside.flac", "Library/South/First/Disc 1")) === songs[2]);
  assert((await matchName("02 Outside.mp3", "North")) === songs[1]);
  assertEqual(await matchName("07 Good Morning.wav", "Another Singer/Greatest Hits"), null);
});

test("the matcher never guesses from a year, an ambiguous title, a cover or a partial match", async () => {
  for (const name of ["Outside.mp3", "1978.mp3", "1978 Unknown - Different.aac", "Cover Band - Good Morning.wav",
    "Good Morning - Tribute Band.flac", "Good Morning (cover).m4a", "Good Morning Live.mp3", "Sky Club - Good.mp3"]) {
    assertEqual(await matchName(name), null);
  }
  assertEqual(createCatalogMatcher([...songs, songs[0]])(songs[0]), null);
});
