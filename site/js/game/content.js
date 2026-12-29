import { browserStorage } from "../shared/storage.js";
// The content packs. The host page loads the items of a pack and gives them to the engine with
// the event "startShow". The engine stays pure: it does not load files and does not select items.
//
// A pack is the file content/packs/<pack>.json. The file holds a list of items, or an object
// with the list in "items". An item of the pack "trivia" has the keys id, topic, level, tone, q,
// a, w, fact and src. "a" is the right answer and "w" holds three wrong answers.
//
// docs/rules.md: the game does not use an item again until all items of that pack have been
// used on this host. This file keeps the ids of the used items in the storage of the browser.

import { withBuild } from "../shared/build.js";
import { shuffle } from "./random.js";
import { LAST_YEAR } from "./release-year.js";

/** @typedef {import("./types.js").Length} Length */
/** @typedef {import("./types.js").ModeModule} ModeModule */
/** @typedef {import("./types.js").Tone} Tone */

const STORAGE_KEY = "studio-live:used-items:v1";
const PACK_NAME = /^[a-z0-9-]{1,40}$/;

/**
 * The tone tags of the items that each tone of the game can show. A rated game is not in the
 * list: it shows all items. The engine has the same rule and applies it again.
 * @type {Object<string, string[]>}
 */
const ITEM_TONES = { family: ["family"], cheeky: ["family", "mild"] };

/**
 * The error of a pack that the host page cannot use. The message is a sentence for the host.
 * "code" is "missing" (the file did not load), "format" (the file is not a pack) or "empty"
 * (the pack has no item that the game can use).
 */
export class PackError extends Error {
  /**
   * @param {"missing" | "format" | "empty"} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = "PackError";
    this.code = code;
  }
}

/**
 * @param {any} value
 * @returns {boolean} True for a text that is not empty.
 */
function isText(value) {
  return typeof value === "string" && value.trim() !== "";
}

/**
 * Tells if the value is a complete item of the pack "trivia".
 * @param {any} item
 * @returns {boolean}
 */
export function isTriviaItem(item) {
  return Boolean(item) && typeof item === "object"
    && (isText(item.id) || Number.isFinite(item.id))
    && isText(item.q) && isText(item.a)
    && Array.isArray(item.w) && item.w.length === 3 && item.w.every(isText)
    && typeof item.tone === "string";
}

/** @param {any} item */
export function isBluffItem(item) {
  return isAnyItem(item) && isText(item.prompt) && item.prompt.includes("____")
    && isText(item.truth) && typeof item.tone === "string" && Array.isArray(item.aliases)
    && item.aliases.every(isText) && Array.isArray(item.lies) && item.lies.length >= 4 && item.lies.every(isText);
}

/** Checks a text question about a single's release year. @param {any} item */
export function isMusicYearItem(item) {
  return isAnyItem(item) && typeof item.id === "string" && /^my-[0-9]{4}$/.test(item.id)
    && isText(item.title) && isText(item.artist) && ["family", "mild", "spicy"].includes(item.tone)
    && Number.isInteger(item.year) && item.year >= 1950 && item.year <= LAST_YEAR
    && isText(item.src) && /^https:\/\/[^\s/]+\.[^\s/]+(?:\/\S*)?$/.test(item.src);
}

/**
 * Tells if the value can be an item of a pack that this file has no rule for.
 * @param {any} item
 * @returns {boolean}
 */
function isAnyItem(item) {
  return Boolean(item) && typeof item === "object" && (isText(item.id) || Number.isFinite(item.id));
}

/** The check of the items of each pack. @type {Object<string, (item: any) => boolean>} */
const ITEM_CHECKS = {
  trivia: isTriviaItem, bluff: isBluffItem, "music-year": isMusicYearItem,
  draw: (item) => isAnyItem(item) && item.tone === "family" && isChoiceSet(item.words),
  personal: (item) => isAnyItem(item) && item.tone === "family" && isText(item.prompt) && isChoiceSet(item.decoys),
};

function isChoiceSet(list) {
  return Array.isArray(list) && list.length >= 6 && list.every(isText)
    && new Set(list.map((s) => s.trim().toLowerCase())).size === list.length;
}

/**
 * Reads the items from the data of a pack file. It leaves out each item that is not complete
 * and each item whose id came before.
 * @param {string} pack  The name of the pack.
 * @param {any} data     The value of the JSON file.
 * @returns {any[]} The items that the game can use.
 */
export function readPack(pack, data) {
  const list = Array.isArray(data) ? data : data && typeof data === "object" ? data.items : null;
  if (!Array.isArray(list)) throw new PackError("format", "The file of the pack \"" + pack + "\" is not a correct pack.");
  const check = Object.prototype.hasOwnProperty.call(ITEM_CHECKS, pack) ? ITEM_CHECKS[pack] : isAnyItem;
  const seen = new Set();
  const items = list.filter((item) => {
    if (!check(item) || seen.has(String(item.id))) return false;
    seen.add(String(item.id));
    return true;
  });
  if (items.length === 0) throw new PackError("empty", "The pack \"" + pack + "\" has no questions that the game can use.");
  return items;
}

/**
 * @param {string} pack The name of the pack.
 * @returns {string} The address of the pack file, with the build id.
 */
export function packUrl(pack) {
  return withBuild(new URL("../../content/packs/" + pack + ".json", import.meta.url).href);
}

/** The packs that the page has loaded. @type {Map<string, Promise<any[]>>} */
const loaded = new Map();

/**
 * Loads the items of a pack. The page loads each pack one time.
 * The promise fails with a PackError when the file is missing or not correct.
 * @param {string} pack                 The name of the pack, for example "trivia".
 * @param {typeof fetch} [fetcher]      The function that gets the file. The tests give a different one.
 * @returns {Promise<any[]>}
 */
export function loadPack(pack, fetcher) {
  const known = loaded.get(pack);
  if (known && !fetcher) return known;
  const promise = fetchPack(pack, fetcher || fetch.bind(globalThis));
  if (!fetcher) {
    loaded.set(pack, promise);
    // A failure must not stay, so the host can try again.
    promise.catch(() => loaded.delete(pack));
  }
  return promise;
}

/**
 * @param {string} pack
 * @param {typeof fetch} fetcher
 * @returns {Promise<any[]>}
 */
async function fetchPack(pack, fetcher) {
  const missing = new PackError("missing", "The questions of the pack \"" + pack + "\" did not load. Check the connection and try again.");
  if (!PACK_NAME.test(pack)) throw missing;
  let response;
  try {
    response = await fetcher(packUrl(pack));
  } catch (error) {
    throw missing;
  }
  if (!response.ok) throw missing;
  let data;
  try {
    data = await response.json();
  } catch (error) {
    throw new PackError("format", "The file of the pack \"" + pack + "\" is not a correct pack.");
  }
  return readPack(pack, data);
}

/**
 * Tells if a game of this tone can show the item. The engine has the same rule.
 * @param {any} item
 * @param {Tone} tone
 * @returns {boolean}
 */
export function isItemForTone(item, tone) {
  if (tone === "rated") return true;
  const tags = Object.prototype.hasOwnProperty.call(ITEM_TONES, tone) ? ITEM_TONES[tone] : ITEM_TONES.family;
  return tags.includes(item.tone);
}

/**
 * Selects the items of one game of a mode: only the items for the tone, in random order, and the
 * items that this host has not used come first. When the pack has too few items that are not
 * used, a new round of the pack starts.
 * @param {any[]} items       The items of the pack.
 * @param {Object} options
 * @param {Tone} options.tone
 * @param {number} options.count      The number of items that the mode needs.
 * @param {string[]} options.used     The ids of the items that this host has used.
 * @param {() => number} options.random A number from 0 to 1, not including 1.
 * @returns {{ items: any[], used: string[] }} The selected items and the new list of used ids.
 *   The list can hold fewer items than the mode needs.
 */
export function selectItems(items, { tone, count, used, random }) {
  const usable = items.filter((item) => isItemForTone(item, tone));
  const usedIds = new Set(used);
  const fresh = shuffle(usable.filter((item) => !usedIds.has(String(item.id))), random);
  if (fresh.length >= count) {
    const picked = fresh.slice(0, count);
    return { items: picked, used: [...used, ...picked.map((item) => String(item.id))] };
  }
  // All items for this tone have been used. A new round starts with the items that fill the game.
  const order = new Map(used.map((id, index) => [id, index]));
  const old = usable.filter((item) => usedIds.has(String(item.id)))
    .sort((a, b) => order.get(String(a.id)) - order.get(String(b.id))).slice(0, count - fresh.length);
  const usableIds = new Set(usable.map((item) => String(item.id)));
  const kept = used.filter((id) => !usableIds.has(id));
  // Carry the entire game over the boundary. The last fresh items should
  // be just as recent as the fillers when the next game starts.
  const picked = [...fresh, ...old];
  return { items: picked, used: [...kept, ...picked.map((item) => String(item.id))] };
}

// Mix topics and feature one unheard card from the newest batch at its
// normal difficulty. An item used at one level also counts in Mixed.
export function selectTrivia(pack, options, level = "mixed") {
  const pool = pack.filter((item) => level === "mixed" || item.level === level);
  const eligible = pool.filter((item) => isItemForTone(item, options.tone));
  const seen = new Set(options.used);
  const fresh = shuffle(eligible.filter((item) => !seen.has(String(item.id))), options.random);
  const items = [];
  const levels = level === "mixed" ? ["easy", "medium", "hard"] : [level];
  // A one-question Mix should be able to draw more than just Easy.
  const order = level === "mixed" && options.count === 1 ? shuffle(levels, options.random) : levels;
  const numberOf = (item) => Number(String(item.id).replace(/^tr-/, ""));
  let featured = false;
  function deal(list) {
    const topics = new Set(items.map((item) => item.topic));
    while (items.length < options.count && list.length) {
      const desired = order[items.length % order.length];
      let index = -1;
      if (list === fresh && !featured) {
        const latest = (item) => item.level === desired && numberOf(item) >= 149;
        index = list.findIndex((item) => latest(item) && !topics.has(item.topic));
        if (index < 0) index = list.findIndex(latest);
        featured = index >= 0;
        if (!featured && items.length === 0) {
          index = list.findIndex((item) => item.level === desired && numberOf(item) >= 61);
        }
      }
      if (index < 0) index = list.findIndex((item) => item.level === desired && !topics.has(item.topic));
      if (index < 0) index = list.findIndex((item) => item.level === desired);
      if (index < 0) index = list.findIndex((item) => !topics.has(item.topic));
      const [item] = list.splice(Math.max(0, index), 1);
      topics.add(item.topic);
      items.push(item);
    }
  }
  deal(fresh);
  if (items.length < options.count) {
    // At a cycle boundary, refill from the oldest questions. Leave the
    // previous game out of the draw whenever the selected pool allows it.
    const old = new Map(eligible.map((item) => [String(item.id), item]));
    const ordered = [...seen].map((id) => old.get(id)).filter(Boolean);
    const take = Math.max(options.count - items.length, ordered.length - options.count);
    deal(shuffle(ordered.slice(0, take), options.random));
    for (const item of eligible) seen.delete(String(item.id));
  }
  for (const item of items) seen.add(String(item.id));
  return { items, used: [...seen] };
}

// Curated after reading the blanks and the answers together. A hard truth
// should sound like a player's invention even when someone knows the subject.
const HARD_BLUFFS = new Set([1, 5, 6, 7, 8, 9, 10, 16, 19, 22, 25, 28, 29, 31, 32, 34,
  37, 39, 41, 42, 43, 44, 46, 52, 53, 54, 56,
  61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 72, 75, 77, 78, 79, 80, 81, 82, 83, 84,
  90, 92, 93, 94, 96, 99, 100, 101, 105, 107, 108,
  110, 111, 112, 113, 114, 115, 116, 118, 119, 120, 121, 122, 123, 125, 126, 127,
  129, 130, 134, 136, 137, 141, 142, 143, 144, 145, 148, 150]);
// Hold out prompts that give away the answer or need a more precise premise.
const HELD_BLUFFS = new Set([3, 11, 13, 17, 20, 21, 23, 36, 38, 49, 58]);

export function selectBluffs(pack, options, level) {
  const numberOf = (item) => Number(String(item.id).replace(/^bl-/, ""));
  const pool = pack.filter((item) => {
    const number = numberOf(item);
    return !HELD_BLUFFS.has(number) && HARD_BLUFFS.has(number) === (level === "hard");
  });
  // Let returning hosts hear fresh material in the very next game. Reserve
  // one slot while the new batch has unseen prompts, respecting room ratings.
  const recent = pool.filter((item) => numberOf(item) >= 61
    && isItemForTone(item, options.tone) && !options.used.includes(String(item.id)));
  const newest = recent.filter((item) => numberOf(item) >= 128);
  const first = options.count > 0 && recent.length ? shuffle(newest.length ? newest : recent, options.random)[0] : null;
  const draw = first ? selectItems(pool.filter((item) => item !== first), {
    ...options, count: options.count - 1, used: [...options.used, String(first.id)],
  }) : selectItems(pool, options);
  if (first) draw.items.unshift(first);
  return { used: draw.used, items: draw.items.map((item) => ({ ...item, difficulty: level })) };
}

/**
 * Reads the ids of the used items of each pack.
 * @param {Storage} storage
 * @returns {Object<string, string[]>}
 */
function readUsed(storage) {
  try {
    const value = JSON.parse(storage.getItem(STORAGE_KEY) || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch (error) {
    return {};
  }
}

/**
 * Loads the packs of the modes of a show and selects the items of each mode.
 * The promise fails with a PackError when a pack is missing or wrong, or when a pack has no
 * item for the tone.
 * @param {Object} options
 * @param {string[]} options.modeIds     The ids of the modes of the show, in order.
 * @param {ModeModule[]} options.modes   The list of mode modules.
 * @param {Tone} options.tone
 * @param {Length} options.length        The length of each mode.
 * @param {boolean} [options.lastIsFull] True when the last mode has the full length.
 * @param {Record<string, number>} [options.counts] Turns by mode for a partial rotation.
 * @param {number} [options.cycles] In Mix, draw just this many questions per game.
 * @param {Record<string, typeof selectItems>} [options.selectors] Optional draws by game ID.
 * @param {typeof selectItems} [options.select] A custom draw from the pack, using the same play history.
 * @param {Storage} [options.storage]    Where the ids of the used items are. The default is localStorage.
 * @param {() => number} [options.random]
 * @param {typeof fetch} [options.fetcher]
 * @returns {Promise<Object<string, any[]>>} The items for the event "startShow", by mode id.
 */
export async function loadShowItems({ modeIds, modes, tone, length, cycles, counts, selectors, lastIsFull = false, storage = browserStorage(), random = Math.random, fetcher, select = selectItems }) {
  const used = readUsed(storage);
  /** @type {Object<string, any[]>} */
  const result = {};
  for (const [index, id] of modeIds.entries()) {
    const module = modes.find((entry) => entry.id === id);
    if (!module) throw new PackError("missing", "The game \"" + id + "\" does not exist.");
    const items = await loadPack(module.pack, fetcher);
    const isLast = index === modeIds.length - 1;
    const count = counts?.[id] ?? cycles ?? module.itemCount(lastIsFull && isLast ? "full" : length);
    const list = Array.isArray(used[module.pack]) ? used[module.pack].map(String) : [];
    const draw = selectors?.[id] || select;
    const selected = draw(items, { tone, count, used: list, random });
    if (selected.items.length === 0) {
      throw new PackError("empty", "The pack \"" + module.pack + "\" has no questions for this rating.");
    }
    // Music history is handled at playback time. Never save the proposed
    // list or its reserves here, especially for account imports.
    if (module.pack !== "music-year") used[module.pack] = selected.used;
    result[id] = selected.items;
  }
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(used));
  } catch (error) {
    // A full storage must not stop the game. The host then sees some questions again.
  }
  return result;
}

/**
 * Gives the text of an item for a person, for example for the list of flagged questions.
 * @param {string} pack
 * @param {string} itemId
 * @returns {Promise<string>} The text of the question. Empty when the pack or the item is not there.
 */
export async function itemText(pack, itemId) {
  try {
    const item = (await loadPack(pack)).find((entry) => String(entry.id) === itemId);
    if (item && pack === "music-year") return item.title + " by " + item.artist;
    if (item && pack === "draw") return item.words.join(", ");
    const text = item && (item.prompt || item.q);
    return typeof text === "string" ? text : "";
  } catch (error) {
    return "";
  }
}
