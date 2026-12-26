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
  const label = (song) => item.fileKey && song.artist ? song.title + " / " + song.artist : song.title;
  const choices = [label(item)];
  const titles = new Set([item.title.toLowerCase()]);
  for (const song of shuffle(pool, random)) {
    const key = song.title.toLowerCase();
    if (titles.has(key) || (!item.fileKey && song.artist === item.artist)) continue;
    choices.push(label(song));
    titles.add(key);
    if (choices.length === 4) break;
  }
  if (choices.length < 4) return item;
  const songOptions = shuffle(choices, random);
  return { ...item, twoPicks: true, songOptions, songCorrect: songOptions.indexOf(choices[0]) };
}

// Deal evenly from all three collections. Randomize which collection gets
// the extra song(s), then shuffle so the next era is never predictable.
export function selectMix(id, songs, options) {
  if (id !== "party") return selectItems(songs.filter(mixFor(id).accepts), options);
  const groups = shuffle(FEATURED, options.random);
  const items = [];
  let used = options.used;
  for (const [index, mix] of groups.entries()) {
    const count = Math.ceil((options.count - index) / groups.length);
    const pool = songs.filter(mixFor(mix).accepts);
    const selection = selectItems(pool, { ...options, count, used });
    items.push(...selection.items);
    used = selection.used;
  }
  return { items: shuffle(items, options.random), used };
}
