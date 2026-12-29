// Tests of the content packs: the checks of a pack file and the selection of the items of a show.
import { assert, assertEqual, assertThrows, test } from "../harness.js";
import { join, run } from "../helpers.js";
import { PackError, isBluffItem, isItemForTone, isMusicYearItem, isTriviaItem, itemText, loadPack, loadShowItems,
  packUrl, readPack, selectBluffs, selectItems, selectTrivia } from "../../site/js/game/content.js";
import { createGame } from "../../site/js/game/engine.js";
import { modes } from "../../site/js/game/modes/index.js";
import { randomSource } from "../../site/js/game/random.js";
import { addSongChoices, mixFor, selectMix, textClue } from "../../site/js/game/music-mixes.js";
import { TITLE_LIMIT, ARTIST_LIMIT } from "../../site/js/host/credit-limits.js";
import { drawSongs, songKey } from "../../site/js/host/song-library.js";
import { findMatch } from "../../site/js/game/text-match.js";

test("all seven house lies stay distinct under Hogwash typo and alias rules", async () => {
  for (const item of await loadPack("bluff")) {
    const seen = [item.truth, ...item.aliases];
    assertEqual(item.lies.length, 7);
    for (const lie of item.lies) {
      assert(findMatch(lie, seen) < 0, item.id + " duplicates an answer with " + lie);
      seen.push(lie);
    }
  }
});

test("Hogwash draws separate, age-appropriate games on each difficulty without early repeats", async () => {
  const pack = await loadPack("bluff");
  const random = randomSource(7).random;
  const played = new Set();
  let used = [];
  for (const level of ["medium", "hard", "medium", "hard"]) {
    const draw = selectBluffs(pack, { tone: "family", count: 4, used, random }, level);
    assertEqual(draw.items.length, 4);
    assert(Number(draw.items[0].id.slice(3)) >= 128);
    for (const item of draw.items) {
      assert(item.tone === "family" && item.difficulty === level && !played.has(item.id));
      assert(item.lies.length >= 7 && !["bl-0049", "bl-0058"].includes(item.id));
      played.add(item.id);
    }
    used = draw.used;
  }
});

test("Hogwash keeps the whole last ballot in history across a pack rollover", async () => {
  const pack = await loadPack("bluff");
  const pending = ["bl-0061", "bl-0062"];
  const used = pack.map((item) => item.id).filter((id) => !pending.includes(id));
  const options = { tone: "family", count: 4, used, random: randomSource(19).random };
  const last = selectBluffs(pack, options, "hard");
  assert(pending.every((id) => last.items.some((item) => item.id === id)));
  const next = selectBluffs(pack, { ...options, used: last.used }, "hard");
  assert(next.items.every((item) => !last.items.some((prior) => prior.id === item.id)));
  assert(next.used.includes("bl-0074"));
});

test("every catalog song fits both the saved library and the host editor", async () => {
  const keys = new Set();
  for (const song of await loadPack("music-year")) {
    assert(song.title.length <= TITLE_LIMIT && song.artist.length <= ARTIST_LIMIT, song.id);
    assert(!keys.has(songKey(song)), song.id + " already exists in the music history");
    keys.add(songKey(song));
  }
});

test("text clues avoid giving away a song or date and exclude collaborations from alternatives", () => {
  const same = { title: "B.S.", artist: "B S", year: 1966 };
  assert(!textClue(same, "both") && !textClue(same, "title") && textClue(same, "year"));
  const year = { ...same, artist: "Team \u201966" };
  assert(!textClue(year, "both") && !textClue(year, "year") && textClue(year, "title"));
  assert(textClue({ ...year, fileKey: "local" }, "both"));
  const item = { artist: "Jose", title: "Looking Up" };
  const tracks = ["Another", "Old", "New"].map(title => ({ title, artist: "North" }));
  for (const artist of ["JOS\u00c9", "Jos\u00e9 feat. Sam", "Sam and Jose", "Sam & Jose", "Jose featuring Sam"]) {
    const other = { title: "Also Correct", artist };
    const result = addSongChoices(item, [...tracks, other, { artist: "Coast", title: "LOOKING UP!" }], () => 0);
    assertEqual(result.songOptions.slice().sort(), ["Another", "Looking Up", "New", "Old"]);
    const reverse = addSongChoices(other, [...tracks, item], () => 0);
    assert(!reverse.songOptions.includes(item.title));
  }
});

test("a folder with a single genre can fill a party mix without repeated tracks", async () => {
  const songs = (await loadPack("music-year")).filter(mixFor("rock").accepts).slice(0, 7);
  const random = randomSource(9).random;
  const draw = selectMix("party", songs, { tone: "family", count: 10, used: [], random });
  assertEqual(new Set(draw.items.map((song) => song.id)).size, 7);
  const blind = addSongChoices({ ...songs[0], artist: "", fileKey: "local" }, songs, random);
  assert(blind.songOptions.every((label) => !label.includes(" / ")));
});

test("the guest mixes fill two full games without repeats and balance the party mix", async () => {
  const songs = await loadPack("music-year");
  const random = randomSource(44).random;
  for (const id of ["rock", "oldies", "modern", "party", "all", "classic", "retro"]) {
    let used = [];
    for (let round = 0; round < 2; round++) {
      const draw = selectMix(id, songs, { tone: "family", count: 10, used, random });
      assertEqual(draw.items.length, 10);
      assert(draw.items.every((song) => mixFor(id).accepts(song) && !used.includes(song.id)));
      used = draw.used;
      if (id === "party") {
        for (const mix of ["rock", "oldies", "modern"]) {
          assert(draw.items.filter((s) => s.mix === mix).length >= 3);
        }
      }
      for (const item of draw.items) {
        const prepared = addSongChoices(item, songs, random);
        assertEqual(new Set(prepared.songOptions).size, 4);
        assertEqual(prepared.songOptions[prepared.songCorrect], item.title);
      }
    }
  }
});

const FIXTURE = new URL("../fixtures/trivia.json", import.meta.url).href;

test("music year questions need a title, artist, rating, release year and source", () => {
  const song = { id: "my-0001", tone: "family", title: "Example", artist: "Someone", year: 1999, src: "https://example.org/song" };
  assert(isMusicYearItem(song));
  const current = new Date().getUTCFullYear();
  assert(isMusicYearItem({ ...song, year: current }));
  for (const change of [{ title: " " }, { artist: null }, { tone: "clean" }, { year: 1999.5 }, { year: "1999" },
    { year: 1949 }, { year: current + 1 }, { src: "http://example.org/song" }, { id: "tr-0001" }]) {
    assert(!isMusicYearItem({ ...song, ...change }));
  }
  assertEqual(readPack("music-year", [{ ...song, artist: "" }, song, song]), [song]);
});

test("a flagged music year item identifies the song and the artist", async () => {
  const items = await loadPack("music-year");
  assert(items.filter((entry) => entry.tone === "family").length >= 12);
  const song = items[0];
  assertEqual(await itemText("music-year", song.id), song.title + " by " + song.artist);
});

test("bluff packs need a blank, a truth, aliases and at least four house lies", () => {
  const valid = { id: "b1", tone: "family", prompt: "A ____", truth: "bike", aliases: [], lies: ["car", "truck", "bus", "train"] };
  assert(isBluffItem(valid));
  assert(!isBluffItem({ ...valid, prompt: "No blank" }));
  assert(!isBluffItem({ ...valid, lies: ["one", "two", "three"] }));
  assertEqual(readPack("bluff", [{ ...valid, id: "bad", truth: "" }, valid]), [valid]);
});

/** Gets the data of the fixture pack. */
async function fixtureData() {
  return (await fetch(FIXTURE)).json();
}

/** Makes a function for "fetch" that gives this data for each address, and counts the calls. */
function fetcherOf(data, ok = true) {
  const fetcher = async (url) => {
    fetcher.urls.push(String(url));
    return { ok, json: async () => data };
  };
  fetcher.urls = [];
  return fetcher;
}

/** Makes a storage that keeps its values in memory. */
function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

/** Makes a complete item of the pack "trivia". */
function item(id, tone = "family") {
  return { id, topic: "T", level: "easy", tone, q: "Question " + id + "?", a: "Right", w: ["A", "B", "C"], fact: "", src: "" };
}

/** Gives the ids of items. */
function ids(items) {
  return items.map((entry) => entry.id);
}

test("the fixture pack has 17 correct items, and 14 of them are for all ages", async () => {
  const items = readPack("trivia", await fixtureData());
  assertEqual(items.length, 17);
  assertEqual(items.filter((entry) => entry.tone === "family").length, 14);
  assertEqual(items.filter((entry) => entry.tone === "mild").length, 2);
  assertEqual(items.filter((entry) => entry.tone === "spicy").length, 1);
});

test("a pack file can be a list of items or an object with the list", () => {
  assertEqual(ids(readPack("trivia", [item("a"), item("b")])), ["a", "b"]);
  assertEqual(ids(readPack("trivia", { pack: "trivia", items: [item("a")] })), ["a"]);
});

test("an item of the trivia pack must be complete", () => {
  assert(isTriviaItem(item("a")));
  assert(isTriviaItem({ ...item("a"), id: 7 }));
  assert(!isTriviaItem(null));
  assert(!isTriviaItem({ ...item("a"), id: "" }));
  assert(!isTriviaItem({ ...item("a"), q: " " }));
  assert(!isTriviaItem({ ...item("a"), a: 5 }));
  assert(!isTriviaItem({ ...item("a"), w: ["A", "B"] }));
  assert(!isTriviaItem({ ...item("a"), w: ["A", "B", ""] }));
  assert(!isTriviaItem({ ...item("a"), tone: undefined }));
});

test("the reader leaves out an item that is not complete and an item with a used id", () => {
  const list = [item("a"), { id: "bad" }, item("a"), "text", item("b")];
  assertEqual(ids(readPack("trivia", list)), ["a", "b"]);
});

test("a file that is not a pack gives an error, and a pack without a correct item also", () => {
  for (const data of [null, 5, "text", {}, { items: "no" }]) {
    let code = "";
    try {
      readPack("trivia", data);
    } catch (error) {
      assert(error instanceof PackError);
      code = error.code;
    }
    assertEqual(code, "format");
  }
  assertThrows(() => readPack("trivia", []));
  assertThrows(() => readPack("trivia", [{ id: "bad" }]));
});

test("a pack that this file has no rule for needs only an id for each item", () => {
  assertEqual(ids(readPack("years", [{ id: "y1", year: 1969 }, { year: 1970 }])), ["y1"]);
});

test("the address of a pack file is in the site folder and has the build id", () => {
  const url = packUrl("trivia");
  assert(url.endsWith("/content/packs/trivia.json?v=dev"), url);
  assert(!url.includes("/js/"), url);
});

test("the tone rule is the same as the rule of the engine", async () => {
  const items = readPack("trivia", await fixtureData());
  for (const tone of ["family", "cheeky", "rated"]) {
    const start = { type: "startShow", modes: ["rapid-fire"], length: "full", lastIsFull: false, items: { "rapid-fire": items } };
    const { state } = run(createGame("ROOM", 1), modes, join(1), join(2), { type: "setTone", tone }, start);
    const expected = items.filter((entry) => isItemForTone(entry, tone)).slice(0, 10);
    assertEqual(ids(state.mode.items), ids(expected), "the tone " + tone);
  }
});

test("an item without a known tone tag is only for a rated game", () => {
  assert(!isItemForTone({ tone: "strange" }, "family"));
  assert(!isItemForTone({ tone: "strange" }, "cheeky"));
  assert(isItemForTone({ tone: "strange" }, "rated"));
  assert(isItemForTone({ tone: "family" }, "unknown tone"), "a tone that is not known gets the items for all ages");
  assert(!isItemForTone({ tone: "mild" }, "unknown tone"));
});

test("Rapid Fire deals distinct family questions at each chosen level across rematches", async () => {
  const pack = await loadPack("trivia");
  for (const level of ["mixed", "easy", "medium", "hard"]) {
    const options = { tone: "family", count: 6, used: [], random: randomSource(7).random };
    const first = selectTrivia(pack, options, level);
    const second = selectTrivia(pack, { ...options, used: first.used }, level);
    const items = [...first.items, ...second.items];
    assertEqual(new Set(ids(items)).size, 12);
    assert(items.every((item) => item.tone === "family" && (level === "mixed" || item.level === level)));
    assert(Number(items[0].id.slice(3)) >= 61);
    if (level !== "easy") {
      for (const deal of [first, second]) {
        assert(Number(deal.items[level === "mixed" ? 1 : 0].id.slice(3)) >= 149);
      }
    }
    if (level === "mixed") {
      assertEqual(first.items.map((item) => item.level), ["easy", "medium", "hard", "easy", "medium", "hard"]);
    }
    assertEqual(selectTrivia(pack, { ...options, count: 10 }, level).items.length, 10);
    let last = { used: [], items: [] };
    for (let round = 0; round < 6; round++) {
      const next = selectTrivia(pack, { ...options, count: 10, used: last.used }, level);
      assertEqual(next.items.length, 10);
      assert(next.items.every((item) => !last.items.includes(item)));
      last = next;
    }
  }
});

test("a single Mixed question can use any difficulty and respects history and tone", async () => {
  const pack = await loadPack("trivia");
  const random = randomSource(8).random;
  const levels = new Set();
  let used = [];
  for (let i = 0; i < 25; i++) {
    const draw = selectTrivia(pack, { tone: "family", count: 1, used, random });
    const [item] = draw.items;
    assertEqual(item.tone, "family");
    assert(!used.includes(item.id));
    levels.add(item.level);
    used = draw.used;
  }
  assertEqual([...levels].sort(), ["easy", "hard", "medium"]);
});

test("custom songs return oldest first after all unplayed songs, independent of input order", () => {
  const tracks = Array.from({ length: 30 }, (_, i) => ({ id: "custom-" + i, title: "Tune " + i, artist: "Everybody" }));
  const first = drawSongs(tracks, new Map(), randomSource(3).random).slice(0, 20);
  const used = new Map(first.map((song, i) => [songKey(song), i]));
  const next = drawSongs([...tracks.reverse(), first[0]], used, randomSource(8).random);
  assertEqual(next.length, 30);
  assert(next.slice(0, 10).every((item) => !used.has(songKey(item))));
  assertEqual(next.slice(10), first);
});

test("the selection has only items for the tone, and each item one time", () => {
  const items = [item("f1"), item("m1", "mild"), item("f2"), item("s1", "spicy"), item("f3"), item("m2", "mild")];
  const random = randomSource(5).random;
  const family = selectItems(items, { tone: "family", count: 10, used: [], random });
  assertEqual(ids(family.items).sort(), ["f1", "f2", "f3"]);
  const cheeky = selectItems(items, { tone: "cheeky", count: 10, used: [], random });
  assertEqual(ids(cheeky.items).sort(), ["f1", "f2", "f3", "m1", "m2"]);
  const rated = selectItems(items, { tone: "rated", count: 4, used: [], random });
  assertEqual(rated.items.length, 4);
  assertEqual(new Set(ids(rated.items)).size, 4);
});

test("the selection uses the items that the host has not used", () => {
  const items = ["a", "b", "c", "d", "e", "f"].map((id) => item(id));
  const random = randomSource(9).random;
  const first = selectItems(items, { tone: "family", count: 2, used: ["a", "b", "c"], random });
  assert(ids(first.items).every((id) => ["d", "e", "f"].includes(id)));
  assertEqual(first.used.slice(0, 3), ["a", "b", "c"]);
  assertEqual(first.used.slice(3).sort(), ids(first.items).sort());
});

test("a new round of the pack starts when too few items are not used", () => {
  const items = ["a", "b", "c", "d", "e"].map((id) => item(id));
  const random = randomSource(3).random;
  const result = selectItems(items, { tone: "family", count: 3, used: ["a", "b", "c", "d", "other"], random });
  assertEqual(result.items.length, 3);
  assertEqual(result.items[0].id, "e", "the item that is not used comes first");
  const again = ids(result.items.slice(1));
  assert(again.every((id) => ["a", "b", "c", "d"].includes(id)));
  // Keep both the fresh and repeated picks plus the id from another tone.
  assertEqual(result.used, ["other", "e", ...again]);
  const next = selectItems(items, { tone: "family", count: 2, used: result.used, random });
  assert(ids(next.items).every((id) => !ids(result.items).includes(id)));
});

test("no immediate repeat at wraparound for Fine Line or Open Book when alternatives exist", async () => {
  const random = randomSource(221).random;
  for (const [name, count] of [["draw",8], ["personal",6]]) {
    const pack = await loadPack(name);
    let used = [], last = [];
    for (let turn = 0; turn < 50; turn++) {
      const result = selectItems(pack, { tone: "family", count, used, random });
      assertEqual(result.items.length, count);
      assert(ids(result.items).every(id => !last.includes(id)));
      assertEqual(new Set(result.used).size, result.used.length);
      used = result.used;
      last = ids(result.items);
    }
  }
});

test("the items of a show come from the pack of each mode, and the storage keeps the used ids", async () => {
  const data = await fixtureData();
  const fetcher = fetcherOf(data);
  const storage = memoryStorage();
  const options = { modeIds: ["rapid-fire"], modes, tone: "family", length: "full", storage, random: randomSource(1).random, fetcher };
  const first = await loadShowItems(options);
  assertEqual(Object.keys(first), ["rapid-fire"]);
  assertEqual(first["rapid-fire"].length, 10);
  assert(first["rapid-fire"].every((entry) => entry.tone === "family"));
  assert(fetcher.urls[0].includes("/content/packs/trivia.json"), fetcher.urls[0]);

  // The pack has 14 items for all ages. The second game starts with the 4 items that are left.
  const second = await loadShowItems(options);
  const firstIds = new Set(ids(first["rapid-fire"]));
  assertEqual(second["rapid-fire"].length, 10);
  assert(second["rapid-fire"].slice(0, 4).every((entry) => !firstIds.has(entry.id)));
  assert(second["rapid-fire"].slice(4).every((entry) => firstIds.has(entry.id)));
});

test("a short game gets the number of items of the short length", async () => {
  const fetcher = fetcherOf(await fixtureData());
  const result = await loadShowItems({ modeIds: ["rapid-fire"], modes, tone: "rated", length: "short", storage: memoryStorage(), fetcher });
  assertEqual(result["rapid-fire"].length, 6);
});

test("a pack that is missing or wrong gives an error with a code", async () => {
  /** Gives the code of the error of a load. */
  async function codeOf(fetcher, tone = "family") {
    try {
      await loadShowItems({ modeIds: ["rapid-fire"], modes, tone, length: "full", storage: memoryStorage(), fetcher });
    } catch (error) {
      assert(error instanceof PackError, String(error));
      assert(error.message.length > 10);
      return error.code;
    }
    return "no error";
  }
  assertEqual(await codeOf(fetcherOf({}, false)), "missing");
  assertEqual(await codeOf(async () => { throw new TypeError("no network"); }), "missing");
  assertEqual(await codeOf(async () => ({ ok: true, json: async () => { throw new SyntaxError("bad"); } })), "format");
  assertEqual(await codeOf(fetcherOf({ items: 5 })), "format");
  assertEqual(await codeOf(fetcherOf([])), "empty");
  assertEqual(await codeOf(fetcherOf([item("m1", "mild"), item("s1", "spicy")])), "empty", "no item for all ages");
  assertEqual(await codeOf(fetcherOf([item("m1", "mild")]), "cheeky"), "no error");
});

test("a mode that does not exist gives an error", async () => {
  let code = "";
  try {
    await loadShowItems({ modeIds: ["no-such-mode"], modes, tone: "family", length: "full", storage: memoryStorage(), fetcher: fetcherOf([]) });
  } catch (error) {
    code = error.code;
  }
  assertEqual(code, "missing");
});

test("the family packs supply 30 distinct questions at every difficulty and deal exact partial Mix counts", async () => {
  const storage = memoryStorage();
  const modeIds = ["rapid-fire", "bluff", "draw", "open-book"];
  for (const [trivia, bluff] of [["easy", "hard"], ["medium", "medium"], ["hard", "hard"], ["mixed", "medium"]]) {
    const items = await loadShowItems({ modeIds, modes, length: "30", tone: "family", storage, selectors: {
      "rapid-fire": (pack, options) => selectTrivia(pack, options, trivia),
      bluff: (pack, options) => selectBluffs(pack, options, bluff),
    } });
    for (const id of modeIds) assertEqual(new Set(ids(items[id])).size, 30, id + "/" + trivia + "/" + bluff);
  }
  const counts = { "rapid-fire": 7, bluff: 6, draw: 6, "open-book": 6 };
  const items = await loadShowItems({ modeIds, modes, length: "full", counts, tone: "family", storage });
  for (const id of modeIds) assertEqual(items[id].length, counts[id]);
});
