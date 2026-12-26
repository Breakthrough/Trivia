import { LAST_YEAR } from "./release-year.js";
import { isItemForTone, selectItems } from "./content.js";
import { shuffle } from "./random.js";
import { genresById } from "./song-genres.js";

const FEATURED = ["rock", "oldies", "modern"];
const genres = (song) => song.genres ?? genresById[song.id];

export const mixes = [
  { id: "party", label: "Party Mix", accepts: (song) => Boolean(song.videoId) || FEATURED.includes(song.mix) || !!genres(song)?.includes("classic-rock") },
  { id: "rock", label: "Classic Rock", accepts: (song) => genres(song)?.includes("classic-rock") ?? song.mix === "rock" },
  { id: "oldies", label: "Rare Oldies", accepts: (song) => song.mix === "oldies" },
  { id: "modern", label: "2000s & Newer", accepts: (song) => song.year >= 2000 },
  { id: "all", label: "All decades", accepts: () => true },
  ...[
    ["pop", "Pop"], ["all-rock", "Rock"], ["hip-hop", "Hip-hop & Rap"], ["alternative", "Alternative"],
    ["soul", "Soul and R&B"], ["funk", "Funk"], ["country", "Country"], ["folk", "Folk"],
    ["latin", "Latin"], ["reggae", "Reggae"],
  ].map(([id, label]) => ({ id, label, accepts: (song) => genres(song)?.includes(id === "all-rock" ? "rock" : id) })),
  ...[1950, 1960, 1970, 1980, 1990, 2000, 2010, 2020].map((year) => ({
    id: "era-" + year, label: year + "s", accepts: (song) => song.year >= year && song.year < year + 10,
  })),
  { id: "classic", label: "60s & 70s", accepts: (song) => song.year >= 1960 && song.year < 1980 },
  { id: "retro", label: "80s & 90s", accepts: (song) => song.year >= 1980 && song.year < 2000 },
];

export function mixFor(id) {
  return mixes.find((mix) => mix.id === id) || mixes[0];
}

function words(value) {
  return (value || "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/['\u2019]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function artists(credit) {
  const parts = (credit || "").split(/\s+(?:featuring|feat\.?|ft\.?|with|and|x|&)\s+|,\s+/i);
  return [credit, ...parts].map(words).filter(Boolean);
}

// A song named after its performer or a credit containing its release
// year can give the answer away. Blind listening can still use the track.
export function textClue(row, guessMode) {
  if (row.videoId || row.file || row.fileKey || row.blind) return true;
  if (guessMode !== "year" && words(row.artist) === words(row.title)) return false;
  if (guessMode !== "title" && row.year) {
    const clue = row.title + " " + row.artist;
    if (words(clue).split(" ").includes(String(row.year))) return false;
    for (const match of clue.matchAll(/['\u2019](\d\d)\b/g)) {
      if (match[1] === String(row.year).slice(-2)) return false;
    }
  }
  return true;
}

// Album art and filenames never reach the screens. Blind rounds pair the
// artist with each title. Text rounds give the artist as a clue instead.
export function addSongChoices(item, pool, random = Math.random) {
  const blind = item.blind || item.fileKey || item.videoId;
  const showArtist = blind && item.artist?.trim();
  const label = (song) => showArtist ? song.title + " / " + song.artist : song.title;
  const choices = [label(item)];
  const titles = new Set([words(item.title)]);
  const credited = new Set(artists(item.artist));
  for (const song of shuffle(pool, random)) {
    const key = words(song.title);
    if (titles.has(key) || song.title === "YouTube video" || (showArtist && !song.artist?.trim())
        || (!blind && artists(song.artist).some(name => credited.has(name)))) continue;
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
    const dated = Number.isInteger(+row.year) && +row.year >= 1000 && +row.year <= LAST_YEAR;
    const clue = row.videoId || row.file || row.fileKey || row.artist?.trim();
    return guessMode === "year" ? dated && row.title?.trim()
      : named && clue && (guessMode === "title" || dated);
  });
}

// Deal evenly from all three collections. Randomize which collection gets
// the extra song(s), then shuffle so the next era is never predictable.
export function selectMix(id, songs, options) {
  if (id !== "party") return selectItems(songs.filter(mixFor(id).accepts), options);
  const usable = songs.filter((song) => mixFor("party").accepts(song) && isItemForTone(song, options.tone));
  const order = new Set(options.used);
  const fresh = usable.filter((song) => !order.has(song.id));
  // Give linked songs outside the three featured sets a turn right away.
  const group = (song) => song.videoId && !FEATURED.includes(song.mix) ? "other" : song.mix;
  const sets = fresh.some(song => group(song) === "other") ? [...FEATURED, "other"] : FEATURED;
  const groups = shuffle(sets, options.random).map((mix) =>
    shuffle(fresh.filter((song) => group(song) === mix), options.random));
  const items = [];
  // Distribute the unseen songs first. A depleted genre must not force a repeat.
  while (items.length < options.count && groups.some((group) => group.length)) {
    for (const group of groups) {
      if (group.length && items.length < options.count) items.push(group.pop());
    }
  }
  const extras = fresh.filter((song) => !sets.includes(group(song)));
  items.push(...shuffle(extras, options.random).slice(0, options.count - items.length));
  const byId = new Map(usable.map((song) => [song.id, song]));
  for (const id of order) {
    if (items.length >= options.count) break;
    if (byId.has(id)) items.push(byId.get(id));
  }
  for (const item of items) {
    order.delete(item.id);
    order.add(item.id);
  }
  return { items: shuffle(items, options.random), used: [...order] };
}
