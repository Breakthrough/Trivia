import { LAST_YEAR } from "../game/release-year.js";
// Read song metadata from the clipboard locally. Only the host supplies release years
// outside the catalog. A date on a video page could just be the upload date.
import { parseYouTubeLink } from "./youtube.js";
import { createCatalogMatcher } from "./local-songs.js";

const MAX_PASTE = 3000000;

function clean(text) {
  return (text || "").replace(/\s+/g, " ").trim();
}

function names(label) {
  const parts = /^(.+?)(?:\s+[-\u2013\u2014]\s+|\s*\|\s*)(.+)$/.exec(label);
  return parts ? { artist: parts[1], title: parts[2] } : { artist: "", title: label };
}

// Keep the song name intact for different performances such as live versions and covers.
// A Topic channel credits the artist, unlike a normal channel which may be a label.
export function videoCredit(label, channel = "") {
  const topic = /^(.+?)\s+-\s+Topic$/i.exec(clean(channel));
  const audio = clean(label)
    .replace(/(?:\s*[(\[](?:(?:official )?(?:music video|video|audio|lyrics?|lyric video)|(?:\d{4} )?remaster(?:ed)?(?: \d{4})?)[)\]])+$/i, "")
    .replace(/\s+[-\u2013\u2014]\s+(?:\d{4} )?remaster(?:ed)?(?: \d{4})?$/i, "");
  const song = names(audio);
  const artist = topic?.[1] || song.artist || /^(.+)VEVO$/i.exec(channel)?.[1] || "";
  // A Topic channel normally supplies the artist separately. Keep edition
  // labels such as "Blue - Radio Edit" unless the prefix is the artist too.
  const prefixed = song.artist && song.artist.toLowerCase() === artist.toLowerCase();
  return { artist: clean(artist), title: topic && !prefixed ? audio : song.title };
}

function videoLink(value) {
  if (value.startsWith("/watch?")) value = "https://music.youtube.com" + value;
  if (value.startsWith("//")) value = "https:" + value;
  // Plain eleven-letter words can also look like video IDs.
  if (!value.includes("/")) return null;
  const link = parseYouTubeLink(value);
  if (!link?.videoId) return null;
  return { videoId: link.videoId, startSeconds: link.startSeconds };
}

function readLine(line) {
  const dated = /^(\d{4})(?:\s*\|\s*|\s+)(.*)$/.exec(line);
  const year = dated ? Number(dated[1]) : null;
  const rest = dated ? dated[2] : line;
  const first = rest.split(/[\s|]/, 1)[0];
  const video = videoLink(first);
  if (!video && /^(?:https?:)?\/\//i.test(first)) return null;
  const label = video ? rest.slice(first.length).replace(/^[\s|]+/, "") : rest;
  const song = names(label);
  if (!video && (!song.artist || !song.title)) return null;
  return { ...song, ...video, year };
}

function copiedVideos(html) {
  // Template contents stay inert. No elements from the clipboard enter the live page.
  const template = document.createElement("template");
  template.innerHTML = html;
  const songs = [];
  let last = null;
  let lastTitle = "";
  for (const anchor of template.content.querySelectorAll("a[href]")) {
    const href = anchor.getAttribute("href").trim();
    const label = clean(anchor.textContent) || clean(anchor.getAttribute("title"));
    const video = videoLink(href);
    if (!video) {
      // YouTube Music normally puts a channel link after the song and before the album.
      if (last && label && /\/(?:channel\/|browse\/UC|@)/i.test(href)) {
        if (/\s+-\s+Topic$/i.test(label)) Object.assign(last, videoCredit(lastTitle, label));
        else if (!last.artist) last.artist = label;
      }
      continue;
    }
    const title = videoLink(label) ? "" : label;
    if (title || last?.videoId !== video.videoId) lastTitle = title;
    // A thumbnail and its title may link to the same video.
    if (last?.videoId === video.videoId && (!last.title || !title)) {
      if (title) Object.assign(last, names(title));
      continue;
    }
    last = { ...video, ...names(title) };
    songs.push(last);
  }
  return songs;
}

// Rich copies of a playlist usually put the video IDs in markup and just
// the song names in plain text. Make the links part of the editable draft.
export function editableSongLines(text, html) {
  if (!html || html.length > MAX_PASTE || text?.length > MAX_PASTE) return text;
  if (text.split(/\r?\n/).some((line) => {
    const row = readLine(clean(line));
    return row?.year && row.videoId;
  })) return text;
  const rows = copiedVideos(html);
  if (!rows.length) return text;
  return rows.map(({ videoId, startSeconds, title, artist }) => {
    const url = "https://youtu.be/" + videoId + (startSeconds ? "?t=" + startSeconds : "");
    return [url, artist && title ? artist + " - " + title : title].filter(Boolean).join(" ");
  }).join("\n");
}

/**
 * Read copied watch links or lines of [year] [video URL] Artist - Title.
 * Unmatched videos stay in the preview with a blank year for the host to complete.
 * @param {string} text
 * @param {string} html
 * @param {{title: string, artist: string, year: number}[]} catalog
 */
export function parseSongs(text, html, catalog = []) {
  if (text?.length > MAX_PASTE) return { tracks: [], skipped: 1, tooLong: true };
  const videos = html && html.length <= MAX_PASTE ? copiedVideos(html) : [];
  const lines = (text || "").split(/\r\n?|\n/).map(clean).filter(Boolean).map(readLine);
  // Prefer the copied anchors over surrounding page text. Preserve explicit year + URL
  // lists from editors that turn typed links into anchors automatically.
  const rows = videos.length && !lines.some((row) => row?.year && row.videoId) ? videos : lines;
  const tracks = [];
  const matchSong = createCatalogMatcher(catalog);
  for (const row of rows) {
    if (!row) continue;
    if (row.videoId) row.artist = row.artist.replace(/\s+-\s+Topic$/i, "");
    const match = matchSong(row);
    const release = row.year ?? match?.year;
    const year = Number.isInteger(release) && release >= 1000 && release <= LAST_YEAR ? release : null;
    if (!year && !row.videoId) continue;
    tracks.push({
      id: "paste-" + (tracks.length + 1),
      tone: "family",
      year,
      title: match?.title || row.title || "YouTube video",
      artist: match?.artist || row.artist,
      ...(row.videoId ? { videoId: row.videoId, startSeconds: row.startSeconds } : {}),
    });
  }
  return { tracks, skipped: rows.length - tracks.length };
}
