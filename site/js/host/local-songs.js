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
  return year >= 1000 && year <= 2026 ? year : null;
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
    return clean(decoder.decode(data.subarray(1)).split("\0", 1)[0]);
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
  const bytes = new Uint8Array(await file.slice(10, 10 + Math.min(size, MAX_TAG)).arrayBuffer());
  let offset = 0;
  if (header[5] & 0x40) {
    // Version 3 leaves the size field itself out of the extended header size.
    if (bytes.length < 4) return {};
    offset = sizeAt(bytes, 0, version === 4) + (version === 3 ? 4 : 0);
    if (offset < 6) return {};
  }
  const tags = {};
  while (offset + 10 <= bytes.length && bytes[offset]) {
    const id = String.fromCharCode(...bytes.subarray(offset, offset + 4));
    const length = sizeAt(bytes, offset + 4, version === 4);
    const flags = bytes[offset + 9];
    offset += 10;
    if (length <= 0 || offset + length > bytes.length) break;
    // Skip pictures and frames that would require extra decoding.
    if (!flags && FIELDS.has(id) && length <= MAX_TEXT && !tags[id]) {
      tags[id] = textFrame(bytes.subarray(offset, offset + length));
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
