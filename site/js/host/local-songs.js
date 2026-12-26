import { creditForVideo } from "./catalog-credits.js";
import { LAST_YEAR } from "../game/release-year.js";
// Read only the text metadata of a local song. Leave missing dates for the host.
const MAX_TAG = 256 * 1024;
const MAX_TEXT = 2048;
const FIELDS = new Set(["TIT2", "TPE1", "TDOR", "TORY", "TDRL", "TDRC", "TYER"]);

function clean(text) {
  return text.replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, " ").trim();
}

function key(text) {
  return text.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function yearOf(text) {
  const date = /^(\d{4})(?:$|[-/T ])/.exec(text || "");
  const year = date && Number(date[1]);
  return year >= 1000 && year <= LAST_YEAR ? year : null;
}

function filenameInfo(name) {
  const stem = clean(name.replace(/\.[a-z0-9]{1,8}$/i, ""));
  const dated = /^(\d{4}) (?:[-\u2013\u2014] )?(.+)$/.exec(stem);
  const label = dated ? dated[2] : stem;
  const parts = /^(.+?) [-\u2013\u2014] (.+)$/.exec(label);
  return {
    title: parts ? parts[2] : label,
    artist: parts ? parts[1] : "",
    year: dated ? yearOf(dated[1]) : null,
  };
}

function withoutRemaster(text) {
  return text.replace(/\s*(?:[([]|[-\u2013\u2014]\s+)(?:\d{4} )?(?:digitally )?remaster(?:ed)?(?: version)?(?: \d{4})?[)\]]?$/i, "").trim();
}

function mainCredit(text) {
  return text.replace(/\s+[(\[]?(?:feat(?:uring)?|ft)\.?\s+.+$/i, "");
}

function artistKey(artist) {
  return key(mainCredit(artist).replace(/^the\s+/i, "").replaceAll("&", " and "));
}

function withoutNumber(text) {
  return text.replace(/^(?:\[\d{1,3}\]\s*|(?:\d{1,2}-)?\d{1,3}(?:\s*[-.)]\s*|\s+))(?=.)/, "");
}

/**
 * Index the catalog once per folder import. The returned function needs no file reads.
 * A year alone cannot identify a song, and a named cover cannot borrow the original credit.
 * @template {{title: string, artist: string}} T
 * @param {T[]} catalog
 * @returns {(metadata: {title: string, artist: string}, file?: File) => T | null}
 */
export function createCatalogMatcher(catalog) {
  const songs = new Map();
  const byId = new Map(catalog.map(song => [song.id, song]));
  const artists = new Set();
  for (const item of catalog) {
    const title = key(item.title);
    const artist = artistKey(item.artist);
    if (!title || !artist) continue;
    if (!songs.has(title)) songs.set(title, []);
    songs.get(title).push({ artist, item });
    artists.add(artist);
  }

  function lookup(title, artist) {
    const label = title.replace(/\s*[(\[](?:official\s+)?(?:music video|video|audio|lyrics?|lyric video)[)\]]$/i, "");
    const name = mainCredit(withoutRemaster(label));
    // Keep a real numeric title intact before trying a track number.
    const rows = songs.get(key(name)) || songs.get(key(withoutNumber(name)));
    if (!rows) return null;
    const singer = artistKey(artist);
    const matches = artist ? rows.filter((row) => row.artist === singer) : rows;
    return matches.length === 1 ? matches[0].item : null;
  }

  function folderArtist(path) {
    const parts = path.split(/[\\/]/).slice(0, -1);
    if (/^(?:disc|disk|cd)\s*\d+$/i.test(parts.at(-1))) parts.pop();
    // A conventional library ends in Artist/Album/track. Ignore a generic library root.
    const artist = parts.at(-2) || "";
    if (artists.has(artistKey(artist))) return artist;
    const parent = parts.at(-1) || "";
    if (artists.has(artistKey(parent))) return parent;
    return /^(?:music|my music|various artists|compilations)$/i.test(artist) ? "" : artist;
  }

  return (metadata, file) => {
    const { title, artist } = metadata;
    if (!file?.name) {
      const credit = metadata.videoId && creditForVideo(metadata.videoId);
      const known = credit && byId.get(credit);
      // Preserve explicit host corrections, including different recordings.
      if (known && (!title || title === "YouTube video") && !artist) return known;
      return lookup(title, artist);
    }
    const hint = filenameInfo(file.name);
    const directory = () => folderArtist(file?.webkitRelativePath || "");
    // Explicit tags win over a misleading filename. Only reverse the order for filenames.
    if (title !== hint.title || artist !== hint.artist) return lookup(title, artist || directory());
    const stem = clean(file.name.replace(/\.[a-z0-9]{1,8}$/i, "").replaceAll("_", " "));
    const label = withoutRemaster(stem.replace(/^\d{4} (?:[-\u2013\u2014] )?/, ""));
    const first = label.split(/ [-\u2013\u2014] /, 1)[0];
    const track = songs.has(key(first)) || artists.has(artistKey(first)) ? label : withoutNumber(label);
    const split = /^(.+?) [-\u2013\u2014] (.+)$/.exec(track);
    if (!split) return lookup(track, directory());
    const forward = lookup(split[2], split[1]);
    const reverse = lookup(split[1], split[2]);
    return forward && reverse && forward !== reverse ? null : forward || reverse;
  };
}

// ID3v2.4 uses seven bits per byte for frame sizes. All versions do so for the tag size.
function sizeAt(bytes, offset, syncSafe) {
  let size = 0;
  for (let i = offset; i < offset + 4; i++) {
    if (syncSafe && bytes[i] >= 128) return -1;
    size = size * (syncSafe ? 128 : 256) + bytes[i];
  }
  return size;
}

function textFrame(data) {
  const encoding = ["windows-1252", "utf-16le", "utf-16be", "utf-8"][data[0]];
  if (!encoding) return "";
  const bigEndian = data[0] === 1 && data[1] === 0xfe && data[2] === 0xff;
  try {
    const decoder = new TextDecoder(bigEndian ? "utf-16be" : encoding, { fatal: true });
    // A few tag writers pad a UTF-16 frame with one extra zero byte.
    const padded = (data[0] === 1 || data[0] === 2) && data.length % 2 === 0 && data[data.length - 1] === 0;
    return clean(decoder.decode(data.subarray(1, padded ? -1 : undefined)).split("\0", 1)[0]);
  } catch {
    return "";
  }
}

async function mp3Tags(file) {
  const header = new Uint8Array(await file.slice(0, 10).arrayBuffer());
  const version = header[3];
  if (header.length < 10 || String.fromCharCode(...header.subarray(0, 3)) !== "ID3"
      || (version !== 3 && version !== 4) || (header[5] & 0x80)) return {};
  const size = sizeAt(header, 6, true);
  if (size < 10) return {};
  // Read small windows and jump over artwork. A large cover near the front
  // of the tag should not hide the following title, artist and release date.
  let start = 0;
  let bytes = new Uint8Array();
  let budget = MAX_TAG;
  async function read(at, length) {
    if (at < start || at + length > start + bytes.length) {
      const count = Math.min(size - at, budget, 8192);
      if (length > count) return null;
      start = at;
      bytes = new Uint8Array(await file.slice(10 + at, 10 + at + count).arrayBuffer());
      budget -= count;
      if (bytes.length < length) return null;
    }
    return bytes.subarray(at - start, at - start + length);
  }
  let offset = 0;
  if (header[5] & 0x40) {
    const extended = await read(0, 4);
    if (!extended) return {};
    // Version 3 leaves the size field itself out of the extended header size.
    offset = sizeAt(extended, 0, version === 4) + (version === 3 ? 4 : 0);
    if (offset < 6) return {};
  }
  const tags = {};
  while (offset + 10 <= size) {
    const frame = await read(offset, 10);
    if (!frame || !frame[0]) break;
    const id = String.fromCharCode(...frame.subarray(0, 4));
    const length = sizeAt(frame, 4, version === 4);
    offset += 10;
    if (length <= 0 || offset + length > size) break;
    if (!frame[9] && FIELDS.has(id) && length <= MAX_TEXT && !tags[id]) {
      const data = await read(offset, length);
      if (!data) break;
      tags[id] = textFrame(data);
    }
    offset += length;
  }
  return tags;
}

/**
 * @param {File} file
 * @param {{title: string, artist: string, year: number}[]} [catalog]
 * @returns {Promise<{title: string, artist: string, year: number | null}>}
 */
export async function readLocalSong(file, catalog = []) {
  const hint = filenameInfo(file.name);
  let tags = {};
  if (/\.mp3$/i.test(file.name) || file.type === "audio/mpeg") {
    try {
      tags = await mp3Tags(file);
    } catch {
      // A file may become unavailable after the host picks it. Keep the filename hints.
    }
  }
  const title = tags.TIT2 || hint.title;
  const artist = tags.TPE1 || hint.artist;
  const song = key(title);
  const performer = key(artist);
  const matches = song ? catalog.filter((row) => key(row.title) === song
    && (!artist || (performer && key(row.artist) === performer))) : [];
  const match = matches.length === 1 ? matches[0] : null;
  // A reissue often carries a later recording or release date.
  const year = yearOf(match?.year) ?? yearOf(tags.TDOR) ?? yearOf(tags.TORY)
    ?? hint.year ?? yearOf(tags.TDRL) ?? yearOf(tags.TDRC) ?? yearOf(tags.TYER);
  return { title: match?.title || title || "Untitled track", artist: match?.artist || artist, year };
}
