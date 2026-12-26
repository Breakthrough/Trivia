// A catalog match only refers to material the host chose. Neither folder
// paths nor File objects belong in the question pack or on a phone.
import { createCatalogMatcher, readLocalSong } from "./local-songs.js";

const AUDIO = /\.(?:mp3|m4a|aac|wav|ogg|oga|opus|flac|webm)$/i;

export async function scanFolder(files, catalog, previous, progress, cancelled) {
  const match = createCatalogMatcher(catalog);
  const audio = files.filter((file) => AUDIO.test(file.name) && file.size > 0);
  const matches = new Map(previous);
  // A big collection can contain thousands of tracks. Limit concurrent tag
  // reads, keep the first copy per song and let the host cancel the scan.
  for (let i = 0; i < audio.length; i += 8) {
    if (cancelled() || matches.size === catalog.length) break;
    const batch = audio.slice(i, i + 8);
    const songs = await Promise.all(batch.map(async (file) => {
      try { return match(await readLocalSong(file), file); }
      catch { return null; }
    }));
    songs.forEach((song, index) => {
      if (song && !matches.has(song.id)) matches.set(song.id, batch[index]);
    });
    if (i % 64 === 0) {
      progress(i + batch.length, audio.length, matches.size);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  return matches;
}

export function matchLibrary(catalog, folder, files, videos) {
  const lookup = createCatalogMatcher(catalog);
  const local = new Map(folder);
  for (const row of files) {
    const song = lookup(row, row.file);
    if (song && !local.has(song.id)) local.set(song.id, row.file);
  }
  const links = new Map();
  for (const row of videos) {
    if (!row.videoId) continue;
    const song = lookup(row);
    if (song && !links.has(song.id)) links.set(song.id, { videoId: row.videoId, startSeconds: row.startSeconds || 0,
      ...(row.youtubeAccount ? { youtubeAccount: true } : {}) });
  }
  return { local, links };
}

export function tracksForSource(songs, source, matches) {
  if (source === "files") return songs.filter((song) => matches.local.has(song.id))
    .map((song) => ({ ...song, fileKey: "mix-" + song.id }));
  if (source === "videos") return songs.filter((song) => matches.links.has(song.id))
    .map((song) => ({ ...song, ...matches.links.get(song.id) }));
  return songs;
}
