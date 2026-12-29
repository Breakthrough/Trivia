// The start of the host page, which is the big screen.
//
// The page shows what the session gives it (see net/session-types.js) and sends the commands of
// the host to the session. It also does the effects of the engine: it loads the items of a show,
// it answers the "say" effects, and it keeps the list of flagged questions.
//
// With "demo=1" in the address, the page uses the fake session of dev/fake-session.js.
// A loopback host can point phones to its LAN address with "join=<address>".

import { keepAwake } from "../shared/wake.js";
import { hostDefaults, restoredPicks, saveDefaults } from "./preferences.js";
import { PackError, itemText, loadPack, loadShowItems, selectBluffs, selectTrivia } from "../game/content.js";
import { playableModes } from "../game/engine.js";
import { modes } from "../game/modes/index.js";
import { addSongChoices, eligibleSongs, mixes, mixFor, selectMix } from "../game/music-mixes.js";
import { minimumPlayers, selectedGames, turnsByGame, validLineup } from "../game/show-options.js";
import { drawSongs, recentSongs, rememberSongs, savePicks, songKey } from "./song-library.js";
import { phoneSite } from "../ui/format.js";
import { html, render, useEffect, useState } from "../ui/lib.js";
import { createAfterpartyStats } from "./afterparty-stats.js";
import { createAudioDirector } from "./audio-director.js";
import { createSoundPanel } from "./sound-panel.js";
import { createDjBridge } from "./dj-bridge.js";
import { addFlag, readFlags, saveFlagsFile } from "./flags.js";
import { Room } from "./room-view.js";
import { liePages } from "../game/modes/bluff.js";
import { lieIndex } from "./bluff-view.js";
import { catalogSelection, changeGuessMode, editSongs, songDefaults } from "./music-setup.js";
import { matchLibrary } from "./mix-library.js";
import { StartScreen, toneOf } from "./start-view.js";

/** @typedef {import("../game/types.js").Effect} Effect */
/** @typedef {import("../net/session-types.js").HostScreen} HostScreen */
/** @typedef {import("../net/session-types.js").HostSession} HostSession */
/** @typedef {import("./room-view.js").Notice} Notice */
/** @typedef {import("./start-view.js").RatingChoice} RatingChoice */

keepAwake();
const params = new URLSearchParams(location.search);
const DEMO = params.get("demo") === "1";

/** An info message goes away after this time. */
const NOTICE_MS = 4500;

/**
 * Loads the code of the session: the real session, or the fake session of the demo.
 * @returns {Promise<any>} The module. It has openHostRoom(), and it can have savedHostRoom().
 */
function loadSessionModule() {
  return DEMO ? import("../dev/fake-session.js") : import("../net/host-room.js");
}

const SITE = phoneSite(location.href);

/**
 * All that the page shows.
 * @type {{ view: "start" | "room", busy: boolean, error: string | null, rating: RatingChoice,
 *   saved: { room: string } | null, screen: HostScreen | null, selected: string, length: import("../game/types.js").Length, starting: boolean,
 *   notice: Notice | null, flagCount: number, reloaded: boolean, bluffLevel: "medium" | "hard",
 *   triviaLevel: "mixed" | "easy" | "medium" | "hard", songs: ReturnType<typeof songDefaults> }}
 */
const state = {
  view: "start",
  busy: false,
  error: null,
  // The 18+ mode is off each time the page loads. The page does not save it.
  rating: { adult: false, tone: "cheeky" },
  saved: null,
  screen: null,
  ...hostDefaults(),
  caption: "",
  songs: songDefaults(),
  starting: false,
  notice: null,
  flagCount: readFlags().length,
  reloaded: false,
};

let redraw = () => {};

/**
 * Changes what the page shows.
 * @param {Partial<typeof state>} patch
 */
function set(patch) {
  Object.assign(state, patch);
  saveDefaults(state, patch);
  redraw();
  publishSettings();
}

let lastSettings = "";
let catalog = null;
let loadingCatalog = null;
function syncLocalFiles(songs, items, localMatches = null) {
  const files = new Map(songs.files.map((row, i) => ["audio-" + i, row.file]));
  const matches = localMatches ?? (items ? matchLibrary(items, songs.folder, songs.files, songs.library).local : songs.folder);
  for (const [id, file] of matches) files.set("mix-" + id, file);
  sound.setFiles(files);
}
function hydrateCatalog(items) {
  catalog = items;
  const current = state.songs;
  if (!current.catalogReady && !["custom", "audio"].includes(current.mix)) {
    const next = catalogSelection(current, items);
    if (next.files.length || next.folder.size) syncLocalFiles(next, items);
    set({ songs: next });
  }
}
function ensureCatalog() {
  const current = state.songs;
  if (current.catalogReady || ["custom", "audio"].includes(current.mix)) return;
  if (catalog) {
    if (!loadingCatalog) {
      loadingCatalog = Promise.resolve(catalog).then((items) => {
        loadingCatalog = null;
        hydrateCatalog(items);
        return items;
      });
    }
    return;
  }
  if (loadingCatalog) return;
  loadingCatalog = loadPack("music-year").then((items) => {
    loadingCatalog = null;
    hydrateCatalog(items);
    return items;
  }, () => {
    // The editor and Start expose the regular retry path if the pack is offline.
    loadingCatalog = null;
    return null;
  });
}
function catalogSizes(songs) {
  if (!songs.catalogReady && !["custom", "audio"].includes(songs.mix)) ensureCatalog();
  const pool = songs.pool && eligibleSongs(songs.pool, songs.guessMode);
  return pool ? mixes.map((mix) => pool.filter(mix.accepts).length).join(",") : null;
}
let scheduled = false;
function editingSongs() {
  return state.starting || Boolean(document.querySelector(".song-setup[open]"));
}

// Defer publication until the session finishes delivering the current screen.
// The lead only needs the available choices, never the host's playlist.
function publishSettings() {
  if (!session || state.view !== "room" || !["lobby", "final"].includes(state.screen?.game.stage)) {
    lastSettings = "";
    return;
  }
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(() => {
    scheduled = false;
    if (!session || !["lobby", "final"].includes(state.screen?.game.stage)) return;
    const settings = publicChoices();
    const key = JSON.stringify(settings);
    if (key === lastSettings) return;
    lastSettings = key;
    session.dispatch({ type: "setSettings", settings });
  });
}

function publicChoices() {
  const { selected, length, triviaLevel, bluffLevel, decoyMode, songs } = state;
  const { difficulty, targetCount, guessMode, tracks, mix } = songs;
  const custom = ["custom", "audio"].includes(mix);
  const mixCounts = custom ? null : catalogSizes(songs);
  const hasVideo = tracks.some((t) => t.videoId);
  const source = hasVideo ? songs.dj ? "dj" : "videos" : tracks.some((t) => t.fileKey) ? "files" : "text";
  const blocked = hasVideo && (songs.dj ? !dj.connected() : !sound.tvEnabled());
  return { selected, lineup: state.lineup, cycles: state.cycles, ...(state.mixTotal ? { mixTotal: state.mixTotal } : {}), length, triviaLevel, bluffLevel, decoyMode,
    difficulty: mix.startsWith("era-") ? "hard" : difficulty, targetCount, guessMode,
    ...(mixCounts ? { mixCounts } : {}),
    canTwoPicks: Boolean(changeGuessMode(songs, "title")),
    canDate: Boolean(changeGuessMode(songs, "year")),
    canBoth: Boolean(changeGuessMode(songs, "both")),
    trackCount: tracks.length, busy: editingSongs(), mix, source, ...(blocked ? { mediaBlocked: true } : {}) };
}

// Save explicit choices only. Resetting a room or disconnecting an account
// must not recreate the preferences that the host just cleared.
function chooseSongs(songs) {
  savePicks(songs);
  set({ songs });
}

function changeSettings({ key, value }) {
  if (editingSongs() || !["lobby", "final"].includes(state.screen?.game.stage)) return;
  if (["selected", "length", "triviaLevel", "bluffLevel", "decoyMode", "mixTotal"].includes(key)) set({ [key]: value });
  if (key === "cycles") set({ cycles: value, mixTotal: 0 });
  if (key === "lineup" && validLineup(value)) set({ lineup: value });
  if (key === "mix" && mixFor(value).id === value && !["custom", "audio"].includes(state.songs.mix)) {
    const tracks = eligibleSongs(state.songs.pool || [], state.songs.guessMode).filter(mixFor(value).accepts);
    if (state.songs.tracks.length && !tracks.length) return;
    chooseSongs({ ...state.songs, mix: value, tracks });
  }
  if (key === "difficulty") chooseSongs({ ...state.songs, difficulty: value });
  if (key === "targetCount") chooseSongs({ ...state.songs, targetCount: value, length: value === 5 ? "short" : "full" });
  if (key === "guessMode") {
    const songs = changeGuessMode(state.songs, value);
    if (songs) chooseSongs(songs);
    else showNotice({ kind: "info", text: "Add release years in Songs & audio to play with dates." });
  }
}

/** The open session. @type {HostSession | null} */
let session = null;
/** A saved room that the session opened before the host selected "Continue" or "New room". @type {HostSession | null} */
let held = null;
/** @type {(() => void)[]} */
let listeners = [];
/** @type {Promise<any> | null} */
let sessionModule = null;
let noticeTimer = 0;

const audio = createAudioDirector((event) => {
  if (session) session.dispatch(event);
});
audio.setEventCaption((caption) => set({ caption }));
const dj = createDjBridge({
  onChange: (connected) => {
    const inRound = Boolean(session?.screen().game.mode?.view?.usesDj);
    if (!connected && inRound) session.dispatch({ type: "pause", hold: true, phaseId: session.screen().game.phaseId });
    sound.djChanged(connected, inRound);
    set({});
  },
  onAction: (action) => {
    const game = session?.screen().game;
    if (!game?.mode?.view?.videoId || !game.mode.view.blind) return;
    if (action === "restart") sound.restartClip();
    if (action === "skip") send("skipQuestion");
    if (action === "hold") {
      sound.holdClock();
      send("pause");
    }
    if (action === "resume") send("resume");
  },
});
const sound = createSoundPanel(audio, (text) => showNotice({ kind: "info", text }), {
  dj,
  onVoiceChange: () => redraw(),
  onPlayerChange: () => set({}),
  onMedia(type, phaseId, mediaKey) {
    // Player callbacks can be synchronous while the engine is sending a screen.
    const room = session;
    queueMicrotask(() => {
      const game = room?.screen().game;
      if (room && room === session && !game.paused && game.phaseId === phaseId
          && game.mode?.view?.mediaKey === mediaKey) room.dispatch({ type, phaseId });
    });
  },
});

/** @returns {Promise<any>} The module of the session. A failed load is tried again the next time. */
function getSessionModule() {
  if (!sessionModule) {
    sessionModule = loadSessionModule();
    sessionModule.catch(() => {
      sessionModule = null;
    });
  }
  return sessionModule;
}

/**
 * Shows a message to the host. An info message goes away by itself.
 * @param {Notice | null} notice
 */
function showNotice(notice) {
  clearTimeout(noticeTimer);
  set({ notice });
  if (notice && notice.kind === "info") noticeTimer = window.setTimeout(() => set({ notice: null }), NOTICE_MS);
}

/** Asks the session if this browser has a saved room, so the start screen can offer it. */
async function findSavedRoom() {
  try {
    const module = await getSessionModule();
    if (typeof module.savedHostRoom === "function" && state.view === "start") set({ saved: module.savedHostRoom() || null });
  } catch (error) {
    set({ error: "The code of the game did not load. Check the connection and load this page again." });
  }
}

/**
 * Starts to show the screens of a session.
 * @param {HostSession} next
 */
function attach(next) {
  recap = createAfterpartyStats();
  session = next;
  listeners = [next.onScreen(showScreen), next.onEffect(doEffect)];
  showScreen(next.screen());
  ensureCatalog();
}

let recap;
let lastLie = "";
let lastSong = null;
/** @param {HostScreen} screen */
function showScreen(screen) {
  const game = screen.game;
  state.recap = recap.sync(game);
  const track = game.mode?.view;
  // A DJ can leave during a non-music turn. Hold on the first music screen
  // before starting the clip wait or consuming a replacement from the queue.
  const missing = track?.usesDj && !game.paused && !dj.connected();
  const audible = missing ? { ...game, paused: true } : game;
  sound.syncGame(audible);
  audio.syncEvents(audible.stage === "lobby" ? { ...audible, settings: { selected: state.selected } } : audible);
  if (missing) {
    const current = session;
    queueMicrotask(() => {
      if (!current || session !== current || current.screen().game.phaseId !== game.phaseId) return;
      if (dj.connected()) {
        sound.syncGame(current.screen().game);
        audio.syncEvents(current.screen().game);
        return;
      }
      current.dispatch({ type: "pause", hold: true, phaseId: game.phaseId });
      sound.djChanged(false, true);
    });
  }
  const song = track?.fileKey && !sound.playedFile(track.fileKey) ? null : track?.historyKey;
  if (song && song !== lastSong) rememberSongs([song], game.mode.view.historyInTab);
  lastSong = song;
  if (game.mode?.id === "bluff" && game.phase?.name === "lies") {
    const pages = liePages(game.mode.view.reveal);
    const index = lieIndex(game.phase, pages.length);
    const key = game.phaseId + "/" + index;
    if (!game.paused && lastLie !== key && pages[index]) {
      // A rising series of short knocks. A successful bluff has its own springy accent.
      audio.lieCue(index, pages.length, pages[index].some(row => row.bonus));
    }
    lastLie = key;
  } else lastLie = "";
  // After a reload, the screen shows "Continue the game" until the game runs again.
  set(state.reloaded && !screen.game.paused ? { screen, reloaded: false } : { screen });
}

/**
 * Opens the room of this browser. This click is also the action that permits sound later.
 * @param {"new" | "continue"} kind
 */
async function openRoom(kind) {
  if (state.busy) return;
  audio.unlock();
  sound.activate();
  set({ busy: true, error: null });
  try {
    const module = await getSessionModule();
    /** @type {HostSession} */
    let next;
    if (kind === "continue" && held) {
      next = held;
      held = null;
    } else {
      const forget = kind === "new" && (held !== null || state.saved !== null);
      if (held) {
        held.close({ forget: true });
        held = null;
      }
      next = await module.openHostRoom(forget ? { modes, fresh: true } : { modes });
    }
    const first = next.screen();
    if (first.resumed && kind === "new") {
      // The session opened a saved room that the page did not know. The host must select.
      held = next;
      set({ busy: false, saved: { room: next.room } });
      return;
    }
    attach(next);
    if (!first.resumed) next.dispatch({ type: "setTone", tone: toneOf(state.rating) });
    set({ view: "room", busy: false, saved: null, reloaded: first.resumed,
      host: { ...state.host, name: state.host.name.trim() }, ...restoredPicks(first.game.show) });
  } catch (error) {
    const code = error && /** @type {any} */ (error).code;
    set({
      busy: false,
      error: code === "second-tab"
        ? "A different tab of this browser is the host already. Close that tab, or use it."
        : "The room did not open. Check the connection and try again.",
    });
  }
}

/** Closes the room and forgets it. The page shows the start screen again. */
function closeRoom() {
  if (!session) return;
  sound.close();
  dj.close();
  audio.handle({ type: "stopVoice" });
  listeners.forEach((remove) => remove());
  listeners = [];
  session.close({ forget: true });
  session = null;
  clearTimeout(noticeTimer);
  set({ view: "start", screen: null, songs: songDefaults(), saved: null, notice: null, starting: false, reloaded: false, rating: { adult: false, tone: "cheeky" } });
}

/**
 * Sends an event of the host with the current phase id, so a second click does nothing.
 * @param {"pause" | "resume" | "skipQuestion" | "skipMode" | "nextMode" | "flagItem"} type
 */
function send(type) {
  if (type === "resume" && session?.screen().game.mode?.view?.usesDj && !dj.connected()) {
    sound.open();
    sound.djChanged(false, true);
    return;
  }
  if (type === "resume") audio.unlock();
  if (session) session.dispatch({ type, phaseId: session.screen().game.phaseId });
}

/** Loads the items of the selected game and starts the show. On a failure, the lobby stays. */
async function startShow() {
  if (!session || editingSongs()) return;
  const current = session;
  const game = current.screen().game;
  if (!game.actions.start) return;
  const playable = playableModes(/** @type {any} */ ({ seats: game.seats }), modes).map((module) => module.id);
  const modeId = state.selected;
  const rotation = modeId === "mix";
  const ids = selectedGames(state);
  const counts = rotation ? turnsByGame(ids, state.cycles, state.mixTotal) : undefined;
  const mixOptions = !rotation ? {} : state.mixTotal ? { mixTotal: state.mixTotal } : { cycles: state.cycles };
  if (rotation && ids.length < 2) {
    showNotice({ kind: "info", text: "Choose at least two games for a mix." });
    return;
  }
  const connected = game.seats.filter((s) => s.connected).length;
  const need = Math.max(...ids.map((id) => minimumPlayers(id, state.decoyMode)));
  if (connected < need || !ids.every((id) => playable.includes(id))) {
    showNotice({ kind: "info", text: "This selection needs " + need + " connected players." });
    return;
  }
  const music = ids.includes("music-year");
  if (music && !["custom", "audio"].includes(state.songs.mix) && !state.songs.catalogReady) {
    audio.unlock();
    set({ starting: true });
    try {
      const pack = catalog ?? await (loadingCatalog || loadPack("music-year"));
      if (session !== current) return;
      if (pack) hydrateCatalog(pack);
    } catch {
      if (session !== current) return;
    }
    set({ starting: false });
  }
  const length = rotation ? "full" : music ? state.songs.length : state.length;
  const videos = music && state.songs.tracks.some((song) => song.videoId);
  const limit = counts?.["music-year"] ?? state.songs.targetCount;
  if (music && !state.songs.tracks.length) {
    showNotice({ kind: "info", text: "Choose a library in Songs & audio first." });
    return;
  }
  if (rotation && music && state.songs.tracks.length < limit) {
    showNotice({ kind: "info", text: "Choose fewer rounds or add more songs." });
    return;
  }
  const blind = videos && state.songs.dj;
  if (!blind && videos && !sound.tvEnabled()) {
    sound.open();
    sound.showPlayerSize();
    showNotice({ kind: "info", text: "Raise Player size above 0% to play these videos, then start again." });
    return;
  }
  if (blind && !dj.connected()) {
    showNotice({ kind: "error", text: "Reconnect the DJ tab in Songs & audio or choose the TV player." });
    return;
  }
  audio.unlock();
  showNotice(null);
  set({ starting: true });
  try {
    const selectors = {
      "rapid-fire": (pack, options) => selectTrivia(pack, options, state.triviaLevel),
      bluff: (pack, options) => selectBluffs(pack, options, state.bluffLevel),
      "music-year": (songs, options) => {
        const pool = state.songs.tracks;
        const history = recentSongs();
        const ordered = drawSongs(pool, history);
        const used = ordered.filter((row) => history.has(songKey(row))).map((row) => row.id);
        const draw = selectMix(state.songs.mix, pool, { ...options, used, count: limit });
        if (videos) {
          const extras = ordered.filter((song) => !draw.items.includes(song) && mixFor(state.songs.mix).accepts(song));
          draw.items.push(...extras.slice(0, limit * 2));
        }
        return draw;
      },
    };
    const imported = music && ["custom", "audio"].includes(state.songs.mix);
    const packs = ids.filter((id) => id !== "music-year" || !imported);
    const items = await loadShowItems({ modeIds: packs, modes, tone: game.tone, length, counts, selectors });
    if (imported) items["music-year"] = drawSongs(state.songs.tracks).slice(0, videos ? limit * 3 : limit);
    if (items["open-book"]) {
      items["open-book"] = items["open-book"].map((row) => ({ ...row, decoyMode: state.decoyMode }));
    }
    if (music) {
      const { mix, tracks, guessMode } = state.songs;
      const difficulty = mix.startsWith("era-") ? "hard" : state.songs.difficulty;
      const askSong = guessMode !== "year";
      const pool = tracks;
      let fallback;
      for (const [index, row] of items["music-year"].entries()) {
        const { youtubeAccount, playbackUrl, genres, ...item } = row;
        item.targetCount = limit;
        // The library is the only opt-in copy of imports. A recovery
        // snapshot must not also store pasted rows, matched links or spares.
        if (tracks.length) item.privateSource = true;
        item.historyKey = songKey(item);
        if (youtubeAccount) item.historyInTab = true;
        if (item.videoId) item.blind = blind;
        const identify = askSong && item.title !== "YouTube video";
        let question = identify ? addSongChoices(item, pool) : item;
        if (identify && !question.songOptions) {
          fallback ??= [...tracks, ...await loadPack("music-year").catch(() => [])];
          question = addSongChoices(item, fallback);
        }
        if (identify && !question.songOptions) throw new Error("Not enough distinct titles");
        items["music-year"][index] = { ...question, difficulty, ...(identify ? {
          allowTitle: true, titleOnly: guessMode === "title", twoPicks: guessMode === "both",
        } : {}) };
      }
    }
    if (session !== current) return;
    if (blind && !dj.connected()) {
      showNotice({ kind: "error", text: "Reconnect the DJ tab or choose the TV player." });
    } else {
      current.dispatch({ type: "startShow", answerGrace: true, modes: ids, length, lastIsFull: false, items, ...mixOptions });
    }
  } catch (error) {
    if (session !== current) return;
    const text = error instanceof PackError ? error.message : "The game did not start. Try again.";
    showNotice({ kind: "error", text: text + " The room stays open." });
  }
  set({ starting: false });
}

/**
 * Adds a question to the list of flagged questions.
 * @param {Extract<Effect, { type: "flagItem" }>} effect
 */
async function recordFlag(effect) {
  const tone = session ? session.screen().game.tone : "family";
  const at = new Date().toISOString();
  const text = await itemText(effect.pack, effect.itemId);
  try {
    addFlag({ pack: effect.pack, itemId: effect.itemId, modeId: effect.modeId, reason: effect.reason, at, tone, text });
  } catch (error) {
    showNotice({ kind: "error", text: "The browser did not save the flagged question." });
    return;
  }
  set({ flagCount: readFlags().length });
  showNotice({ kind: "info", text: effect.reason === "skip" ? "The question is skipped and flagged." : "The question is flagged." });
}

/**
 * Does an effect of the engine.
 * @param {Effect} effect
 */
function doEffect(effect) {
  audio.handle(effect);
  if (effect.type === "changeSettings") changeSettings(effect);
  if (effect.type === "clipUnavailable") {
    const text = effect.reason === "text" ? "Video unavailable. Use the title clue."
      : effect.reason === "skipped" ? "Skipped an unavailable clip." : "No playable tracks left. Check your videos in Songs & audio.";
    showNotice({ kind: "info", text });
  }
  if (effect.type === "request" && effect.name === "startShow") startShow();
  if (effect.type === "flagItem") recordFlag(effect);
}

/** Lets the browser save the list of flagged questions as a file. */
function saveFlags() {
  const name = saveFlagsFile();
  showNotice({ kind: "info", text: "Saved as " + name + "." });
}

/** @type {import("./room-view.js").RoomActions} */
const actions = {
  sound: sound.open,
  voiceEnabled: audio.isEnabled,
  toggleVoice: () => {
    sound.toggleVoice();
    redraw();
  },
  start: startShow,
  pause: () => send("pause"),
  resume: () => send("resume"),
  skipQuestion: () => send("skipQuestion"),
  flagItem: () => send("flagItem"),
  skipMode: () => send("skipMode"),
  nextMode: () => send("nextMode"),
  endShow: () => {
    if (session) session.dispatch({ type: "endShow" });
  },
  setLead: (seatId) => {
    if (session) session.dispatch({ type: "setLead", seatId });
  },
  kick: (seatId) => {
    if (session) session.dispatch({ type: "kick", seatId });
  },
  lock: (locked) => {
    if (session) session.dispatch({ type: "lock", locked });
  },
  saveFlags,
  closeRoom,
  changeSettings,
  dismissNotice: () => showNotice(null),
  useCatalog: async () => {
    const current = state.songs;
    if (editingSongs()) return;
    try {
      catalog ??= await loadPack("music-year");
      if (current !== state.songs || editingSongs()) return;
      const source = current.folder.size || current.mix === "audio" ? "files" : "videos";
      const next = catalogSelection({ ...current, source, mix: "all" }, catalog);
      if (next.tracks.length) {
        if (next.files.length || next.folder.size) syncLocalFiles(next, catalog);
        chooseSongs(next);
      }
      else showNotice({ kind: "info", text: "No catalog matches yet. Check artist and title in Songs & audio." });
    } catch { showNotice({ kind: "error", text: "Could not load the music catalog. Try again." }); }
  },
  toggleDj: (enabled) => {
    if (editingSongs() || !state.songs.tracks.some((t) => t.videoId)) return;
    if (!enabled) {
      set({ songs: { ...state.songs, dj: false } });
      return;
    }
    if (!dj.open()) {
      showNotice({ kind: "info", text: "Allow pop-ups on this site to open the DJ tab." });
      set({ songs: { ...state.songs, dj: false } });
      return;
    }
    set({ songs: { ...state.songs, dj: true } });
    if (!dj.connected()) {
      showNotice({ kind: "info", text: "Click Connect to host in the DJ tab and drag it to your second screen." });
    }
  },
  editSongs: () => editSongs(state.songs, (songs, matches) => {
    syncLocalFiles(songs, null, matches);
    set({ songs });
  }, { dj, preview: sound.preview, onChange: publishSettings }),
};

/** The page: the start screen, or the screen of the open room. */
function App() {
  const [, setCount] = useState(0);
  useEffect(() => {
    redraw = () => setCount((count) => count + 1);
    findSavedRoom();
    return () => {
      redraw = () => {};
    };
  }, []);
  if (state.view === "room" && state.screen) {
    return html`<${Room} screen=${state.screen} recap=${state.recap} site=${SITE} selected=${state.selected} length=${state.length} songs=${state.songs} starting=${state.starting}
      setup=${["lobby", "final"].includes(state.screen.game.stage) ? publicChoices() : null} host=${state.host} caption=${state.caption}
      triviaLevel=${state.triviaLevel} bluffLevel=${state.bluffLevel} reloaded=${state.reloaded}
      notice=${state.notice} flagCount=${state.flagCount} actions=${actions} />`;
  }
  return html`<${StartScreen} host=${state.host} onHost=${(host) => set({ host })}
    rating=${state.rating} onRating=${(/** @type {RatingChoice} */ rating) => set({ rating })}
    saved=${state.saved} busy=${state.busy} error=${state.error} onOpen=${() => openRoom("new")}
    onContinue=${() => openRoom("continue")} />`;
}

const root = document.getElementById("app");
if (root) {
  root.textContent = "";
  render(html`<${App} />`, root);
}
