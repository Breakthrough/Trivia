import { selectItems } from "./content.js";
import { shuffle } from "./random.js";

const FEATURED = ["rock", "oldies", "modern"];

export const mixes = [
  { id: "party", label: "Party Mix", accepts: (song) => FEATURED.includes(song.mix) },
  { id: "rock", label: "Classic Rock", accepts: (song) => song.mix === "rock" },
  { id: "oldies", label: "Rare Oldies", accepts: (song) => song.mix === "oldies" },
  { id: "modern", label: "2000s & Newer", accepts: (song) => song.year >= 2000 },
  { id: "all", label: "All decades", accepts: () => true },
  { id: "classic", label: "60s & 70s", accepts: (song) => song.year >= 1960 && song.year < 1980 },
  { id: "retro", label: "80s & 90s", accepts: (song) => song.year >= 1980 && song.year < 2000 },
];

export function mixFor(id) {
  return mixes.find((mix) => mix.id === id) || mixes[0];
}

// Album art and filenames never reach the screens. Blind rounds pair the
// artist with each title. Text rounds give the artist as a clue instead.
export function addSongChoices(item, pool, random = Math.random) {
  const blind = item.blind || item.fileKey || item.videoId;
  const showArtist = blind && item.artist?.trim();
  const label = (song) => showArtist ? song.title + " / " + song.artist : song.title;
  const choices = [label(item)];
  const titles = new Set([item.title.trim().toLowerCase()]);
  for (const song of shuffle(pool, random)) {
    const key = song.title.trim().toLowerCase();
    if (titles.has(key) || song.title === "YouTube video" || (showArtist && !song.artist?.trim())
        || (!blind && song.artist === item.artist)) continue;
    choices.push(label(song));
    titles.add(key);
    if (choices.length === 4) break;
  }
  if (choices.length < 4) return item;
  const songOptions = shuffle(choices, random);
  return { ...item, twoPicks: true, songOptions, songCorrect: songOptions.indexOf(choices[0]) };
}

// A playlist can contain links without dates and links without song names.
// Keep the host's full draft intact when the lead changes what players guess.
export function eligibleSongs(rows, guessMode) {
  return rows.filter((row) => {
    const named = row.title?.trim() && row.title.trim() !== "YouTube video";
    const dated = Number.isInteger(+row.year) && +row.year >= 1000 && +row.year <= 2026;
    const clue = row.videoId || row.file || row.fileKey || row.artist?.trim();
    return guessMode === "year" ? dated && row.title?.trim()
      : named && clue && (guessMode === "title" || dated);
  });
}

// Deal evenly from all three collections. Randomize which collection gets
// the extra song(s), then shuffle so the next era is never predictable.
export function selectMix(id, songs, options) {
  if (id !== "party") return selectItems(songs.filter(mixFor(id).accepts), options);
  const groups = shuffle(FEATURED, options.random).map((mix) => ({
    pool: songs.filter(mixFor(mix).accepts),
    count: 0,
  }));
  // An imported collection may have just one of the three genres. Give
  // spare places to the other genres without repeating a song in a game.
  let remaining = Math.min(options.count, groups.reduce((sum, group) => sum + group.pool.length, 0));
  while (remaining > 0) {
    for (const group of groups) {
      if (!remaining || group.count === group.pool.length) continue;
      group.count++;
      remaining--;
    }
  }
  const items = [];
  let used = options.used;
  for (const { pool, count } of groups) {
    if (!count) continue;
    const selection = selectItems(pool, { ...options, count, used });
    items.push(...selection.items);
    used = selection.used;
  }
  return { items: shuffle(items, options.random), used };
}
