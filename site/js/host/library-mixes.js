import { LAST_YEAR } from "../game/release-year.js";
import { genresById } from "../game/song-genres.js";
import { ARTIST_LIMIT, TITLE_LIMIT } from "./credit-limits.js";
import { createCatalogMatcher } from "./local-songs.js";
import { tracksForSource } from "./mix-library.js";
import { songKey } from "./song-library.js";

const GENRES = new Set(["classic-rock", "rock", "pop", "hip-hop", "alternative", "soul",
  "funk", "country", "folk", "latin", "reggae"]);
const ALIASES = new Map([
  ["hiphop", "hip-hop"], ["rap", "hip-hop"], ["r&b", "soul"],
  ["rnb", "soul"], ["rhythm-and-blues", "soul"],
]);

function tags(value) {
  const result = new Set();
  for (const label of Array.isArray(value) ? value : [value]) {
    if (typeof label !== "string") continue;
    for (const entry of label.split(/[,;/]/)) {
      const name = entry.trim().toLowerCase().replace(/\s+/g, "-");
      const genre = ALIASES.get(name) ?? name;
      if (GENRES.has(genre)) result.add(genre);
      if (genre === "classic-rock") result.add("rock");
    }
  }
  return [...result];
}

function artistKey(value) {
  return value?.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
}

// Only infer genres shared by every catalog entry for that entire artist credit.
function artistGenres(catalog) {
  const index = new Map();
  for (const song of catalog) {
    const key = artistKey(song.artist);
    if (!key) continue;
    const genres = tags(song.genres ?? song.genre ?? genresById[song.id] ?? (song.mix === "rock" ? "classic-rock" : null));
    const previous = index.get(key);
    index.set(key, previous ? previous.filter((genre) => genres.includes(genre)) : genres);
  }
  return index;
}

function credit(value, limit) {
  return typeof value === "string" ? value.replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, " ").trim().slice(0, limit) : "";
}

// Build one source at a time. Catalog credits win over edits to a matched
// import. Only the host keeps the File objects and the rest of the draft.
export function libraryPool(catalog, source, matches, files = [], library = []) {
  const local = source === "files";
  if (!local && source !== "videos") return [];
  const pool = [];
  const songs = new Set();
  const media = new Set();
  const ids = new Set(catalog.map((song) => song.id));
  const byArtist = artistGenres(catalog);
  const matched = local ? matches.local : matches.links;
  const lookup = matched.size ? createCatalogMatcher(catalog) : null;

  function add(track, asset, imported) {
    if (local && (!asset || typeof asset !== "object" || asset.size === 0)) return;
    if (!local && (typeof asset !== "string" || !/^[\w-]{11}$/.test(asset))) return;
    const key = songKey(track);
    if (songs.has(key) || media.has(asset)) return;
    // A second copy can have a different history key when its title includes
    // a remaster suffix or the catalog supplied a missing artist.
    if (imported && lookup && matched.has(lookup(track, local ? asset : undefined)?.id)) return;
    songs.add(key);
    media.add(asset);
    if (imported) {
      let id = "library-" + key;
      while (ids.has(id)) id += "-1";
      ids.add(id);
      track.id = id;
    }
    pool.push(track);
  }

  for (const track of tracksForSource(catalog, source, matches)) {
    add(track, local ? matches.local.get(track.id) : track.videoId, false);
  }
  const rows = local ? files : library;
  rows.forEach((row, index) => {
    const title = credit(row?.title, TITLE_LIMIT);
    if (!title || /^(?:YouTube video|Untitled track|Private video|Deleted video)$/i.test(title)) return;
    const artist = credit(row.artist, ARTIST_LIMIT);
    const year = Number(row.year);
    const label = row.genres ?? row.genre;
    const genres = label == null ? [...(byArtist.get(artistKey(artist)) ?? [])] : tags(label);
    const start = Number(row.startSeconds);
    const track = {
      title, artist, tone: "family", genres,
      year: Number.isInteger(year) && year >= 1000 && year <= LAST_YEAR ? year : null,
      ...(local ? { fileKey: "audio-" + index } : {
        videoId: row.videoId, startSeconds: Number.isFinite(start) && start >= 0 ? start : 0,
        ...(row.youtubeAccount ? { youtubeAccount: true } : {}),
      }),
    };
    add(track, local ? row.file : row.videoId, true);
  });
  return pool;
}
