import { assert, assertEqual, test } from "../harness.js";
import { readLocalSong } from "../../site/js/host/local-songs.js";

const catalog = [
  { artist: "Sky Club", title: "Good Morning", year: 1978 },
  { artist: "North", title: "Outside", year: 2002 },
  { artist: "South", title: "Outside", year: 1994 },
];

// Synthetic metadata only. No audio or network access.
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
  assertEqual((await read("2027 Sky Club - Good Morning Live.mp3")).year, null);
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
