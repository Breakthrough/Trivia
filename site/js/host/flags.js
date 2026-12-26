import { browserStorage } from "../shared/storage.js";
// The list of flagged questions on the host computer.
//
// The game adds a question to the list when the host or the lead skips or flags it.
// The host can save the list as a JSON file. scripts/show_flags.py reads that file, so the
// owners of the packs can remove or revise the questions.

/**
 * @typedef {Object} FlagEntry
 * @property {string} pack    The name of the content pack, for example "trivia".
 * @property {string} itemId  The id of the pack item.
 * @property {string} modeId  The id of the mode that showed the item.
 * @property {"skip" | "flag"} reason  "skip": the question was skipped. "flag": it was only flagged.
 * @property {string} at      The time of the flag, as an ISO 8601 text.
 * @property {string} tone    The tone of the game at that time.
 * @property {string} text    The text of the question, so the file is easy to read.
 */

const STORAGE_KEY = "studio-live:flags:v1";
const FILE_FORMAT = "studio-live-flags";
const FILE_VERSION = 1;
// The list keeps only the newest entries, so the storage of the browser does not fill up.
const MAX_ENTRIES = 500;

/**
 * Reads the list of flagged questions.
 * @param {Storage} [storage] The storage to read. The default is the local storage of the browser.
 * @returns {FlagEntry[]} The entries, the oldest first. Empty when there is no valid list.
 */
export function readFlags(storage = browserStorage()) {
  try {
    const entries = JSON.parse(storage.getItem(STORAGE_KEY) || "[]");
    return Array.isArray(entries) ? entries.filter(isFlagEntry) : [];
  } catch {
    return [];
  }
}

/**
 * Adds one entry to the list of flagged questions.
 * @param {FlagEntry} entry
 * @param {Storage} [storage]
 * @returns {FlagEntry[]} The new list.
 */
export function addFlag(entry, storage = browserStorage()) {
  if (!isFlagEntry(entry)) throw new TypeError("The flag entry is not complete.");
  const entries = [...readFlags(storage), entry].slice(-MAX_ENTRIES);
  storage.setItem(STORAGE_KEY, JSON.stringify(entries));
  return entries;
}

/**
 * Removes all entries from the list of flagged questions.
 * @param {Storage} [storage]
 */
export function clearFlags(storage = browserStorage()) {
  storage.removeItem(STORAGE_KEY);
}

/**
 * Makes the name and the text of the file that holds the flagged questions.
 * @param {FlagEntry[]} entries
 * @param {Date} [now] The time of the save.
 * @returns {{ name: string, text: string }}
 */
export function flagsFile(entries, now = new Date()) {
  const saved = now.toISOString();
  const file = { format: FILE_FORMAT, version: FILE_VERSION, saved, items: entries };
  return {
    name: "flagged-questions-" + saved.slice(0, 19).replace(/[T:]/g, "-") + ".json",
    text: JSON.stringify(file, null, 2) + "\n",
  };
}

/**
 * Lets the browser save the flagged questions as a JSON file on the host computer.
 * @param {FlagEntry[]} [entries] The default is the stored list.
 * @returns {string} The name of the file.
 */
export function saveFlagsFile(entries = readFlags()) {
  const { name, text } = flagsFile(entries);
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  // Let WebKit start the download before releasing the in-memory file.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return name;
}

/**
 * @param {any} entry
 * @returns {boolean} True when the entry has all fields of a FlagEntry.
 */
function isFlagEntry(entry) {
  return Boolean(entry) && typeof entry === "object"
    && ["pack", "itemId", "modeId", "at", "tone", "text"].every((key) => typeof entry[key] === "string")
    && (entry.reason === "skip" || entry.reason === "flag");
}
