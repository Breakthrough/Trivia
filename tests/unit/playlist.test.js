import { assert, assertEqual, test } from "../harness.js";
import { LAST_YEAR } from "../../site/js/game/release-year.js";
import { editableSongLines, parseSongs } from "../../site/js/host/playlist.js";

test("large playlist pastes never parse oversized markup or partially import long text", () => {
  const text = "2000 North - South";
  const markup = '<a href="/watch?v=abcDEF12345">Blue</a>' + " ".repeat(3000000);
  assertEqual(editableSongLines(text, markup), text);
  assertEqual(parseSongs(text, markup).tracks[0].title, "South");
  assertEqual(parseSongs("x".repeat(3000001), ""), { tracks: [], skipped: 1, tooLong: true });
});

test("editable clipboard rows keep video ids through release year edits", () => {
  const markup = '<a href="/watch?v=abcDEF12345&amp;t=15">Blue</a><a href="/channel/UC22">Artist</a>';
  const line = editableSongLines("Blue", markup);
  const text = "2002 " + line + "\n1990 " + editableSongLines("https://youtu.be/12345678901", "");
  const { tracks } = parseSongs(text, "", []);
  assertEqual(tracks.map((s) => [s.title, s.videoId, s.startSeconds, s.year]),
    [["Blue", "abcDEF12345", 15, 2002], ["YouTube video", "12345678901", 0, 1990]]);
});

const catalog = [
  { title: "Sun & Moon", artist: "The Spaceports", year: 1998 },
  { title: "Lost", artist: "North", year: 1985 },
  { title: "Lost", artist: "South", year: 2015 },
];
const url = "https://music.youtube.com/watch?v=abcDEF12345&list=LL&t=1m24s";

test("typed lists accept year, video and artist fields with pipes or spaces", () => {
  const list = [
    "1987 " + url,
    "1992 https://youtu.be/12345678901 Artist - Title",
    "2001 | Artist Two - Midnight",
    "2002|https://youtu.be/abcdefghijk|A-B|Home",
    "2019 | A - Night - Remix",
  ];
  const { tracks, skipped } = parseSongs(list.join("\r\n"), "", catalog);
  assertEqual(skipped, 0);
  assertEqual(tracks.map(({ year, artist, title }) => [year, artist, title]), [
    [1987, "", "YouTube video"], [1992, "Artist", "Title"], [2001, "Artist Two", "Midnight"],
    [2002, "A-B", "Home"], [2019, "A", "Night - Remix"],
  ]);
  assertEqual([tracks[0].videoId, tracks[0].startSeconds], ["abcDEF12345", 84]);
  assert(!("videoId" in tracks[2]));
  assert(tracks.every((item) => item.tone === "family" && item.id));
  assertEqual(new Set(tracks.map((item) => item.id)).size, 5);
});

test("copied Liked Music rows keep edition labels and use Topic channels as artists", () => {
  const markup = '<a href="/watch?v=abcDEF12345&amp;list=LM">Blue - Radio Edit</a><a href="/channel/UC1">North - Topic</a>';
  const { tracks } = parseSongs(editableSongLines("Blue - Radio Edit", markup), "");
  assertEqual(tracks.map((row) => [row.videoId, row.artist, row.title]), [["abcDEF12345", "North", "Blue - Radio Edit"]]);
});

test("the catalog supplies missing release years and preserves the host's corrections", () => {
  const { tracks, skipped } = parseSongs("  NORTH \u2013 Lost\n2007 South - Lost\nName - Lost\n\n?!", "", catalog);
  assertEqual(tracks.map((item) => [item.artist, item.year]), [["North", 1985], ["South", 2007]]);
  assertEqual(skipped, 2);
});

test("video labels can omit guest credits without assigning years to covers or ambiguous titles", () => {
  const songs = [...catalog, { title: "Blue", artist: "The Stars & Stripes featuring North", year: 2001 }];
  const rows = ["Stars and Stripes - Blue (Official Music Video)", "The Stars & Stripes - Blue [Official Audio]",
    "Cover Group - Blue (Video)", "Lost (Lyrics)", "Stars and Stripes - Blue (Live)"];
  const { tracks } = parseSongs(rows.map((row) => url + " " + row).join("\n"), "", songs);
  assertEqual(tracks.map((track) => track.year), [2001, 2001, null, null, null]);
  assertEqual(tracks[0].artist, songs[3].artist);
});

test("bare video links wait for a year and unrelated or playlist-only links are skipped", () => {
  const { tracks, skipped } = parseSongs([url, "https://example.org/watch?v=abcDEF12345",
    "https://music.youtube.com/playlist?list=LL", `${LAST_YEAR + 1} Someone - Tomorrow`, url].join("\n"));
  assertEqual(skipped, 3);
  assertEqual(tracks.map((item) => [item.year, item.videoId]), [[null, "abcDEF12345"], [null, "abcDEF12345"]]);
});

test("copied music rows use inert anchors and ignore upload dates and unrelated links", () => {
  const html = `
    <a href="/watch?v=abcDEF12345"><img alt="Thumbnail"></a>
    <a href="/watch?v=abcDEF12345"><span>Sun &amp; Moon</span></a>
    <a href="/channel/UCabc">The Spaceports</a><a href="/browse/MPRE">Album</a>
    <a href="https://music.youtube.com/watch?v=12345678901&amp;t=31">Lost</a>
    <a href="https://music.youtube.com/browse/UCxyz">South</a>
    <a href="https://youtu.be/abcdefghijk">New Artist - Single</a>
    <span>Uploaded 2024</span>
    <a href="https://example.org/watch?v=12345678901">Other</a>
    <script>throw Error("clipboard script ran")</script>`;
  const { tracks, skipped } = parseSongs("3 songs\nSun & Moon\nLost\nNew Artist - Single\n2024", html, catalog);
  assertEqual(skipped, 0);
  assertEqual(tracks.map((item) => [item.videoId, item.startSeconds, item.artist, item.title, item.year]), [
    ["abcDEF12345", 0, "The Spaceports", "Sun & Moon", 1998],
    ["12345678901", 31, "South", "Lost", 2015],
    ["abcdefghijk", 0, "New Artist", "Single", null],
  ]);
});

test("missing artist hints require a unique title and conflicting credits never inherit a year", () => {
  const html = `
    <a href="/watch?v=abcDEF12345">Lost</a>
    <a href="/watch?v=12345678901">Sun &amp; Moon (Official Music Video)</a>
    <a href="/watch?v=abcdefghijk">Sun &amp; Moon</a><a href="/channel/UCcover">Cover Group</a>`;
  const { tracks } = parseSongs("", html, catalog);
  assertEqual(tracks.map((item) => item.year), [null, 1998, null]);
});

test("typed dates survive automatic HTML link formatting in copied notes", () => {
  const html = '<a href="' + url + '">' + url + "</a>";
  const { tracks } = parseSongs("2002 | " + url + " | A - B", html, catalog);
  assertEqual([tracks[0].year, tracks[0].artist, tracks[0].title], [2002, "A", "B"]);
  assertEqual(parseSongs("North - Lost", "<b>North - Lost</b>", catalog).tracks[0].year, 1985);
});
