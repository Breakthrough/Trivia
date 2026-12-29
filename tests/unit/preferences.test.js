import { assert, assertEqual, test } from "../harness.js";
import { hostDefaults, restoredPicks, saveDefaults } from "../../site/js/host/preferences.js";
import { savedAvatar, savedNickname, saveNickname } from "../../site/js/shared/nickname.js";
import { matchLibrary, tracksForSource } from "../../site/js/host/mix-library.js";
import { selectMix } from "../../site/js/game/music-mixes.js";

// A fresh module models a new tab, including an empty in-memory history.
let instance = 0;
const newTab = () => import("../../site/js/host/song-library.js?test=" + ++instance);

function isolated(name, check) {
  test(name, async () => {
    const original = Object.getOwnPropertyDescriptor(window, "localStorage");
    const values = new Map();
    const storage = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value)),
      removeItem: (key) => values.delete(key),
    };
    Object.defineProperty(window, "localStorage", { configurable: true, value: storage });
    try {
      await check(values);
    } finally {
      if (original) Object.defineProperty(window, "localStorage", original);
      else delete window.localStorage;
    }
  });
}

isolated("host and phone profiles stay separate and only safe host settings persist", (values) => {
  const choices = { selected: "music-year", lineup: "bluff,music-year,draw", cycles: 3, mixTotal: 0, length: "short", triviaLevel: "easy", bluffLevel: "medium", decoyMode: "room" };
  const host = { name: "Sam", avatar: "bolt" };
  const state = { ...choices, host, rating: { adult: true }, room: "TEST", songs: { tracks: ["private"] } };
  saveDefaults(state, { rating: state.rating });
  assertEqual(values.size, 0);
  saveNickname("Lee", "star");
  saveDefaults(state, { host });
  assertEqual(JSON.parse(values.get("studio.host.v1")), { ...choices, ...host });
  assertEqual([savedNickname(), savedAvatar()], ["Lee", "star"]);
  saveNickname("Alex");
  assertEqual([savedNickname(), savedAvatar()], ["Alex", "star"]);
  saveNickname("", "");
  assertEqual([savedNickname(), savedAvatar()], ["", ""]);
  assertEqual(hostDefaults(), { ...choices, host });
});

isolated("corrupt profiles and invalid game settings fall back to safe defaults", (values) => {
  const defaults = hostDefaults();
  values.set("quick.profile", "{");
  values.set("studio.host.v1", JSON.stringify({ avatar: "unknown", name: 5, selected: "invalid", adult: true }));
  assertEqual([savedNickname(), savedAvatar()], ["", ""]);
  assertEqual(hostDefaults(), defaults);
  values.set("studio.host.v1", "{");
  assertEqual(hostDefaults(), defaults);
});

isolated("continuing a saved Mix restores its order and cycles without changing One game length", () => {
  const modes = [{ id: "music-year" }, { id: "bluff" }, { id: "rapid-fire" }];
  const patch = restoredPicks({ modes, index: 1, cycles: 3, length: "full" });
  assertEqual(patch, { selected: "mix", cycles: 3, mixTotal: 0, lineup: "music-year,bluff,rapid-fire" });
  const before = { ...hostDefaults(), length: "short" };
  saveDefaults({ ...before, ...patch }, patch);
  assertEqual(hostDefaults(), { ...before, ...patch });
  assertEqual(restoredPicks(null), {});
  assertEqual(restoredPicks({ modes: [modes[0]], length: "full" }), { selected: "music-year" });
  assertEqual(restoredPicks({ modes: [modes[1]], length: "full" }), { selected: "bluff", length: "full" });
});

const first = { title: "Water Line", artist: "North", year: 1998 };
const second = { title: "Under Glass", artist: "South", year: 2002 };
const account = { title: "Sky Map", artist: "East", year: 2018, videoId: "private0001", youtubeAccount: true };

isolated("saving game choices alone never opts a host into saving tracks", async (values) => {
  const songs = await newTab();
  const picks = { mix: "custom", targetCount: 15, guessMode: "both", difficulty: "hard" };
  songs.savePicks({ ...picks, tracks: [first], dj: true, library: [first] });
  const next = await newTab();
  assertEqual(next.savedLibrary(), []);
  assertEqual(next.savedPicks(), { ...picks, custom: false });
  assert(![...values.values()].join("").includes(first.title));
  assert(next.saveLibrary([first, { ...second, file: {} }, account]));
  next.savePicks(picks);
  const restored = await newTab();
  assertEqual(restored.savedLibrary(), [first]);
  assertEqual(restored.savedPicks(), { ...picks, custom: true });
  assert(![...values.values()].join("").includes(account.videoId));
});

isolated("public imports expire on save and on reload without expiring pasted songs", async (values) => {
  const expired = { ...second, videoId: "expired0001", publicUntil: Date.now() - 1 };
  const current = { ...second, videoId: "current0001", publicUntil: Date.now() + 86400000, startSeconds: 8 };
  const songs = await newTab();
  assert(songs.saveLibrary([first, expired, current]));
  const key = "studio.song-library.v1";
  assertEqual(JSON.parse(values.get(key)), [first, current]);
  values.set(key, JSON.stringify([first, expired]));
  assertEqual((await newTab()).savedLibrary(), [first]);
  assertEqual(JSON.parse(values.get(key)), [first]);
});

isolated("signed-in matches retain their tab-only history until disconnect", async () => {
  const songs = await newTab();
  const catalog = [{ id: "my-0001", title: account.title, artist: account.artist, year: account.year }];
  const matches = matchLibrary(catalog, new Map(), [], [account]);
  const [row] = tracksForSource(catalog, "videos", matches);
  assert(row.youtubeAccount);
  const normal = songs.songKey(first);
  const privateKey = songs.songKey(row);
  songs.rememberSongs([normal]);
  songs.rememberSongs([privateKey], row.youtubeAccount);
  assert(songs.recentSongs().has(privateKey));
  assertEqual([...(await newTab()).recentSongs().keys()], [normal]);
  songs.forgetAccountSongs();
  assertEqual([...songs.recentSongs().keys()], [normal]);
});

isolated("mixed private and saved plays keep their actual order in this tab", async () => {
  const songs = await newTab();
  const [a, b, c] = [first, account, second].map(songs.songKey);
  songs.rememberSongs([a]);
  songs.rememberSongs([b], true);
  songs.rememberSongs([c]);
  const draw = () => songs.drawSongs([second, first, account], songs.recentSongs(), () => 0);
  assertEqual(draw(), [first, account, second]);
  songs.rememberSongs([a]);
  assertEqual(draw(), [account, second, first]);
  assertEqual([...(await newTab()).recentSongs().keys()], [c, a]);
});

isolated("reimporting a reordered list uses fresh tracks first, then oldest plays", async () => {
  const songs = await newTab();
  const [a, b] = [first, second].map(songs.songKey);
  songs.rememberSongs([a, b, a]);
  const duplicate = { ...first, id: "custom-3", artist: "NORTH", title: "Water-Line" };
  const cover = { ...first, artist: "West" };
  const fresh = await newTab();
  const rows = fresh.drawSongs([first, second, duplicate, cover], fresh.recentSongs(), () => 0);
  assertEqual(rows, [cover, second, first]);
  assert(!fresh.recentSongs().has(fresh.songKey(cover)));
  fresh.clearSongs();
  assertEqual((await newTab()).recentSongs().size, 0);
});

test("Party Mix fills an exhausted genre's places with fresh songs before repeats", () => {
  const tracks = ["rock", "modern", "modern", "oldies"].map((mix, i) => ({
    id: "track-" + i, mix, tone: "family", artist: "Band " + i, title: "Song " + i, year: 2000,
  }));
  const draw = selectMix("party", tracks, { tone: "family", count: 3, used: ["track-0"], random: () => 0 });
  assertEqual(draw.items.map((row) => row.id).sort(), ["track-1", "track-2", "track-3"]);
});

async function defaultsInFreshTab(saved) {
  const frame = document.createElement("iframe");
  const loaded = new Promise((resolve) => { frame.onload = resolve; });
  const module = new URL("../../site/js/host/music-setup.js", import.meta.url);
  frame.srcdoc = '<script type="module">import { songDefaults } from "' + module + '"; window.runDefaults = songDefaults;</script>';
  frame.hidden = true;
  document.body.append(frame);
  try {
    await loaded;
    const win = frame.contentWindow;
    const map = new Map(Object.entries(saved));
    Object.defineProperty(win, "localStorage", {
      value: {
        getItem: (key) => map.get(key) ?? null,
        setItem: (key, value) => map.set(key, String(value)),
        removeItem: (key) => map.delete(key),
      },
    });
    return JSON.parse(JSON.stringify(win.runDefaults()));
  } finally {
    frame.remove();
  }
}

test("songDefaults initializes built-in defaults on a fresh device and preserves custom-only reload isolation", async () => {
  const fresh = await defaultsInFreshTab({});
  assertEqual([fresh.mix, fresh.guessMode, fresh.difficulty, fresh.targetCount, fresh.source, fresh.catalogReady],
    ["party", "both", "easy", 5, "videos", false]);
  assertEqual(fresh.tracks.length, 75);
  assertEqual(fresh.pool.length, 75);

  const customLibrary = [
    { title: "Water Line", artist: "North", year: 1998, videoId: "customvid01", startSeconds: 12 },
    { title: "Under Glass", artist: "South", year: 2002, videoId: "customvid02", startSeconds: 5 },
  ];
  for (const savedPick of [
    { custom: true, mix: "custom", targetCount: 10, guessMode: "title", difficulty: "hard" },
    { custom: false, mix: "custom", targetCount: 5, guessMode: "both", difficulty: "easy" },
  ]) {
    const restored = await defaultsInFreshTab({
      "studio.song-library.v1": JSON.stringify(customLibrary),
      "studio.song-picks.v1": JSON.stringify([savedPick]),
    });
    assertEqual([restored.mix, restored.source, restored.pool, restored.catalogReady], ["custom", "videos", null, false]);
    assertEqual(restored.tracks.map((t) => t.videoId), ["customvid01", "customvid02"]);
  }

  // Remembered extra links with a built-in mix remain immediately playable while the full catalog hydrates.
  const builtInWithExtra = await defaultsInFreshTab({
    "studio.song-library.v1": JSON.stringify(customLibrary),
    "studio.song-picks.v1": JSON.stringify([{ custom: false, mix: "all", targetCount: 5, guessMode: "both", difficulty: "easy" }]),
  });
  assertEqual([builtInWithExtra.mix, builtInWithExtra.source, builtInWithExtra.catalogReady], ["all", "videos", false]);
  assertEqual(builtInWithExtra.tracks.length, 77);

  // Remembered reggae mix (0 in starter 75, 6 in full 428) survives until the full catalog hydrates.
  const reggaePending = await defaultsInFreshTab({
    "studio.song-picks.v1": JSON.stringify([{ custom: false, mix: "reggae", targetCount: 5, guessMode: "both", difficulty: "easy" }]),
  });
  assertEqual([reggaePending.mix, reggaePending.catalogReady], ["reggae", false]);
});

isolated("long games, track counts and fixed Mix totals survive a tab reload independently", async () => {
  const settings = { ...hostDefaults(), length: "30", selected: "mix", cycles: 2, mixTotal: 25 };
  saveDefaults(settings, settings);
  assertEqual(hostDefaults(), settings);
  const restored = restoredPicks({ modes: [{ id: "rapid-fire" }, { id: "draw" }], cycles: 13, mixTotal: 25 });
  assertEqual(restored, { selected: "mix", mixTotal: 25, lineup: "rapid-fire,draw" });
  const songs = await newTab();
  for (const targetCount of [25, 30]) {
    songs.savePicks({ targetCount, mix: "party", guessMode: "title", difficulty: "easy" });
    assertEqual((await newTab()).savedPicks().targetCount, targetCount);
  }
});
