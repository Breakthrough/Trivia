// Local to this host. Saved rows never include files, account imports, credentials or player state.
import { shuffle } from "../game/random.js";

const LIBRARY = "studio.song-library.v1";
const PICKS = "studio.song-picks.v1";
const HISTORY = "studio.song-history.v1";
const memory = new Map();

function read(key) {
  if (memory.has(key)) return memory.get(key);
  try {
    const rows = JSON.parse(localStorage.getItem(key));
    return Array.isArray(rows) ? rows : [];
  } catch { return []; }
}

function write(key, rows) {
  memory.set(key, rows);
  try {
    if (rows.length) localStorage.setItem(key, JSON.stringify(rows));
    else localStorage.removeItem(key);
    return true;
  } catch { return false; }
}

function clean(rows) {
  return rows.filter((row) => row && !row.youtubeAccount && !row.file &&
    typeof row.title === "string" && typeof row.artist === "string" &&
    (!row.videoId || /^[\w-]{11}$/.test(row.videoId))).slice(0, 500).map((row) => ({
    title: row.title.slice(0, 56), artist: row.artist.slice(0, 38),
    year: Number.isInteger(+row.year) && +row.year > 0 && +row.year <= 2026 ? +row.year : null,
    ...(row.videoId ? { videoId: row.videoId, startSeconds: Math.max(0, Number(row.startSeconds) || 0) } : {}),
  }));
}

export const savedLibrary = () => clean(read(LIBRARY));
export const saveLibrary = (rows) => {
  const library = clean(rows);
  if (!library.length) write(PICKS, []);
  return write(LIBRARY, library);
};

// Only restore a playlist the host explicitly chose to remember. A DJ
// window, file handles and account imports have to be reconnected.
export function savePicks({ mix, targetCount, guessMode, difficulty }) {
  if (!read(LIBRARY).length) return;
  write(PICKS, [{ custom: mix === "custom", targetCount, guessMode, difficulty }]);
}

export function savedPicks() {
  const [picks] = read(PICKS);
  if (!picks || !read(LIBRARY).length) return null;
  return {
    custom: picks.custom === true,
    targetCount: [5, 10, 15, 20].includes(picks.targetCount) ? picks.targetCount : 5,
    guessMode: ["year", "title", "both"].includes(picks.guessMode) ? picks.guessMode : "year",
    difficulty: picks.difficulty === "hard" ? "hard" : "easy",
  };
}

// A stable identity survives reordering and re-importing a playlist. Never use
// custom-1, custom-2, etc. They refer to different songs after every edit.
export function songKey(row) {
  const label = row.title && row.title !== "YouTube video"
    ? [row.artist || "", row.title].map((s) => s.normalize("NFKD").toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, "")).join("/")
    : row.videoId || row.id;
  // Keep a small numeric fingerprint in the play history, not library titles.
  let code = 0;
  for (const c of label) code = (Math.imul(code, 31) + c.codePointAt(0)) >>> 0;
  return code.toString(36);
}

export function recentSongs() {
  return new Map(read(HISTORY).map((key, index) => [key, index]));
}

export function rememberSongs(keys) {
  const queue = new Set(read(HISTORY));
  for (const key of keys) {
    queue.delete(key);
    queue.add(key);
  }
  write(HISTORY, [...queue].slice(-2000));
}

export function clearSongs() {
  write(HISTORY, []);
  write(PICKS, []);
  return write(LIBRARY, []);
}

// Only the tracks reaching the answer screen move to the end. A stopped game
// and a failed embed leave every unused question in its original priority.
export function drawSongs(rows, history = recentSongs(), random = Math.random) {
  const unique = new Map();
  for (const row of rows) {
    const key = songKey(row);
    if (!unique.has(key)) unique.set(key, row);
  }
  const order = shuffle([...unique.keys()], random);
  order.sort((a, b) => (history.get(a) ?? -1) - (history.get(b) ?? -1));
  return order.map((key) => unique.get(key));
}
