// Host-only, on-demand metadata. No account, key, or Google request at module load.
// https://developers.google.com/youtube/v3/docs
// https://developers.google.com/identity/oauth2/web/guides/use-token-model
import { createCatalogMatcher } from "./local-songs.js";
import { videoCredit } from "./playlist.js";
import { parseYouTubeLink, suggestedStartSeconds } from "./youtube.js";

const SERVICE = "https://youtube.googleapis.com/youtube/v3/";
const SCOPE = "https://www.googleapis.com/auth/youtube.readonly";
const VIDEO = /^[\w-]{11}$/;
const LIST = /^(?!RD|LL|LM|WL)[\w-]{12,64}$/;
const MAX = 500;
const BATCH = 50;

function videoRequest(value) {
  const link = typeof value === "string" ? parseYouTubeLink(value) : value;
  if (typeof link?.videoId !== "string" || !VIDEO.test(link.videoId) || link.videoId === "videoseries") return null;
  const seconds = link.startSeconds;
  return { videoId: link.videoId, startSeconds: Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 0 };
}

// A single playlist link selects the list. In an array only the individual videos matter.
// Never turn a watch URL copied out of someone's likes into a request for the whole account.
export function parseImportSource(value) {
  const text = String(value || "").trim();
  if (!text || /\s/.test(text)) return null;
  if (/^(?:likes|LL|LM)$/.test(text)) return { likes: true };
  const link = parseYouTubeLink(text);
  let id = link?.listId;
  if (text.includes("/")) {
    let url;
    try { url = new URL(/^https?:\/\//i.test(text) ? text : "https://" + text); }
    catch { return null; }
    if (/^(?:(?:www|m|music)\.)?youtube\.com$/i.test(url.hostname)) {
      id = /^\/browse\/VL([\w-]+)\/?$/.exec(url.pathname)?.[1] || url.searchParams.get("list");
      if (!link?.videoId && /^(LL|LM)$/.test(id)) return { likes: true };
    }
  } else if (id?.startsWith("VL")) {
    id = id.slice(2);
  }
  return id && LIST.test(id) ? { listId: id } : videoRequest(link);
}

function validYear(year) {
  return Number.isInteger(year) && year >= 1000 && year <= 2026;
}

// Public oEmbed metadata supplies titles and channels only. Never use an upload
// year as a release year or embed any HTML returned by the provider.
export async function publicTracks(entries, { catalog, signal, progress, fetcher = fetch }) {
  const match = createCatalogMatcher(catalog);
  const tracks = [];
  const rows = entries.map(videoRequest).filter(Boolean);
  let limited = false;
  async function credit(row) {
    const url = new URL("https://www.youtube.com/oembed");
    url.searchParams.set("url", "https://www.youtube.com/watch?v=" + row.videoId);
    url.searchParams.set("format", "json");
    const timeout = new AbortController();
    const cancel = () => timeout.abort();
    signal.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(cancel, 6000);
    try {
      const response = await fetcher(url, { credentials: "omit", redirect: "error", signal: timeout.signal });
      if (response.status === 429) limited = true;
      if (!response.ok) return null;
      const data = await response.json();
      if (typeof data.title !== "string" || !data.title.trim()) return null;
      const song = videoCredit(data.title, data.author_name || "");
      const found = match(song);
      return {
        ...row, title: (found?.title || song.title).slice(0, 56),
        artist: (found?.artist || song.artist).slice(0, 38), year: found?.year ?? null,
      };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
    }
  }
  for (let i = 0; i < rows.length && !signal.aborted && !limited; i += 3) {
    const batch = await Promise.all(rows.slice(i, i + 3).map(credit));
    if (signal.aborted) break;
    tracks.push(...batch.filter(Boolean));
    progress?.(Math.min(i + 3, rows.length), rows.length);
  }
  return { tracks, skipped: rows.length - tracks.length, limited };
}

// Read a release line before a recording copyright. Ambiguous credits stay editable.
export function parseReleaseYear(description = "") {
  const releases = new Set();
  const rights = new Set();
  for (const line of description.split(/\r?\n/)) {
    const release = /^\s*Released(?: on)?:\s*(\d{4})(-\d{2}-\d{2})?\s*$/i.exec(line);
    if (release && validYear(+release[1])) {
      if (release[2]) {
        const date = release[1] + release[2];
        const stamp = Date.parse(date);
        if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 10) !== date) continue;
      }
      releases.add(+release[1]);
    }
    const credit = /^\s*(?:\u2117|\(P\))\s*(\d{4})\b/i.exec(line);
    if (credit && validYear(+credit[1])) rights.add(+credit[1]);
  }
  const years = releases.size ? releases : rights;
  return years.size === 1 ? [...years][0] : null;
}

function duration(value) {
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(value);
  if (!match) return null;
  const [, days = 0, hours = 0, minutes = 0, seconds = 0] = match;
  return days * 86400 + hours * 3600 + minutes * 60 + Number(seconds);
}

function playable(video, region) {
  const status = video?.status;
  if (!status?.embeddable || !["public", "unlisted"].includes(status.privacyStatus)) return false;
  if (status.uploadStatus && status.uploadStatus !== "processed") return false;
  if (!video.snippet?.title || ["live", "upcoming"].includes(video.snippet.liveBroadcastContent)) return false;
  if (video.contentDetails?.contentRating?.ytRating === "ytAgeRestricted") return false;
  const { allowed, blocked } = video.contentDetails?.regionRestriction || {};
  if (allowed?.length === 0 || (region && blocked?.includes(region))) return false;
  return !region || !allowed || allowed.includes(region);
}

// videos.list omits inaccessible IDs and may reorder the rest. Use the original order
// and return only the same small editable fields as a pasted video, never a raw snippet.
export function mapYouTubeVideos(rows, videos, { catalog = [], region = "", likes = false } = {}) {
  const byId = new Map(videos.map((video) => [video.id, video]));
  const country = /^[a-z]{2}$/i.test(region) ? region.toUpperCase() : "";
  const match = createCatalogMatcher(catalog);
  const tracks = [];
  let blocked = 0;
  for (const row of rows) {
    const video = byId.get(row.videoId);
    const seconds = duration(video?.contentDetails?.duration);
    if (!playable(video, country) || seconds === 0) {
      blocked++;
      continue;
    }
    const { title, channelTitle = "", description = "", categoryId } = video.snippet;
    if (likes && categoryId !== "10" && !/ - Topic$/i.test(channelTitle)) continue;
    const song = videoCredit(title, channelTitle);
    const found = match(song);
    const start = row.startSeconds;
    const offset = suggestedStartSeconds(seconds);
    tracks.push({
      id: "yt-" + video.id, tone: "family", videoId: video.id,
      startSeconds: start > 0 && (!seconds || start < seconds) ? start : offset,
      artist: (found?.artist || song.artist).slice(0, 38),
      title: (found?.title || song.title || title).slice(0, 56),
      year: validYear(row.year) ? row.year : found?.year ?? parseReleaseYear(description),
    });
  }
  return { tracks, blocked };
}

let loading;
function loadIdentity() {
  const identity = globalThis.google?.accounts?.oauth2;
  if (identity) return Promise.resolve(identity);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      const finish = () => {
        clearTimeout(timer);
        script.onload = script.onerror = null;
        const oauth = globalThis.google?.accounts?.oauth2;
        if (oauth) resolve(oauth);
        else {
          script.remove();
          loading = null;
          reject(new Error("Could not load Google sign-in. Check your connection and try again."));
        }
      };
      const timer = setTimeout(finish, 20000);
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.onload = script.onerror = finish;
      document.head.append(script);
    });
  }
  return loading;
}

function authorize(oauth, clientId) {
  return new Promise((resolve, reject) => {
    const failed = () => reject(new Error("Google sign-in did not finish. Allow pop-ups and try again."));
    try {
      oauth.initTokenClient({
        client_id: clientId, scope: SCOPE, include_granted_scopes: false,
        error_callback: failed,
        callback(response) {
          if (!response?.access_token || !(Number(response.expires_in) > 0)
              || !oauth.hasGrantedAllScopes(response, SCOPE)) {
            reject(new Error("Read-only YouTube access was not granted."));
            return;
          }
          resolve({ token: response.access_token, until: Date.now() + Number(response.expires_in) * 1000, oauth });
        },
      }).requestAccessToken();
    } catch { failed(); }
  });
}

function revoke(account) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 10000);
    const done = (response) => {
      clearTimeout(timer);
      resolve(response?.successful === true);
    };
    try { account.oauth.revoke(account.token, done); }
    catch { done(); }
  });
}

async function pages(get, method, params) {
  const items = [];
  const seen = new Set();
  let pageToken = "";
  do {
    const page = await get(method, { ...params, maxResults: BATCH, ...(pageToken ? { pageToken } : {}) });
    const remaining = MAX - items.length;
    items.push(...page.items.slice(0, remaining));
    pageToken = page.nextPageToken;
    if (page.items.length > remaining || (pageToken && (items.length === MAX || seen.has(pageToken)))) {
      return { items, limited: true };
    }
    seen.add(pageToken);
  } while (pageToken && seen.size < MAX / BATCH);
  return { items, limited: Boolean(pageToken) };
}

// Constructing a client does nothing until a host explicitly connects or imports.
// The bearer token is private to this closure. Never accept an arbitrary API URL.
export function createYouTubeClient({ fetcher = globalThis.fetch.bind(globalThis), identity = loadIdentity } = {}) {
  let account = null;
  let expired = false;
  let generation = 0;

  function connected() {
    if (account && Date.now() >= account.until) {
      account = null;
      expired = true;
    }
    return Boolean(account);
  }

  async function connect(clientId) {
    if (!clientId?.trim()) throw new Error("Enter a Google OAuth client ID to connect.");
    if (connected()) throw new Error("Disconnect YouTube before switching accounts.");
    const current = ++generation;
    const oauth = await identity();
    if (current !== generation) throw new Error("Sign-in cancelled.");
    const result = await authorize(oauth, clientId.trim());
    if (current !== generation) {
      await revoke(result);
      throw new Error("Sign-in cancelled.");
    }
    expired = false;
    account = result;
  }

  async function disconnect() {
    const old = account;
    const wasExpired = expired;
    expired = false;
    account = null;
    generation++;
    return old ? revoke(old) : !wasExpired;
  }

  // Bind one import to one account. Never resume an interrupted private import
  // with a different user's identity or silently fall back to the public API key.
  function reader({ apiKey = "", signal } = {}, personal = false) {
    const signedIn = connected();
    const current = generation;
    if (personal && !signedIn) throw new Error("Connect YouTube to read your playlists or likes.");
    if (!signedIn && !apiKey?.trim()) throw new Error("Enter a YouTube Data API key or connect YouTube.");
    function check() {
      if (signal?.aborted || current !== generation) throw new Error("Import cancelled.");
      if (signedIn && !connected()) throw new Error("YouTube access expired. Connect again.");
    }
    return async (method, params) => {
      check();
      const url = SERVICE + method + "?" + new URLSearchParams(params);
      const headers = signedIn ? { Authorization: "Bearer " + account.token } : { "X-Goog-Api-Key": apiKey.trim() };
      let response;
      let data;
      try {
        response = await fetcher(url, {
          headers, signal, credentials: "omit", cache: "no-store", redirect: "error",
          referrerPolicy: "strict-origin-when-cross-origin",
        });
        data = await response.json();
      } catch {
        check();
        throw new Error("Could not reach YouTube. Check your connection and try again.");
      }
      check();
      if (response.status === 401 && signedIn) {
        account = null;
        expired = true;
        throw new Error("YouTube access expired. Connect again.");
      }
      const reason = data?.error?.errors?.[0]?.reason || "";
      if (response.status === 429 || /quota|rateLimit|dailyLimit/i.test(reason)) {
        throw new Error("YouTube's request limit was reached. Try again later or paste individual tracks.");
      }
      if (response.status === 404 || /playlistItemsNotAccessible|playlistNotFound/i.test(reason)) {
        throw new Error("Playlist unavailable. Check the link or connect its YouTube account.");
      }
      if (!response.ok || data?.error || !Array.isArray(data?.items)) {
        throw new Error("YouTube could not read this list. Check your API settings and permissions.");
      }
      return data;
    };
  }

  async function playlists(options = {}) {
    const result = await pages(reader(options, true), "playlists", {
      part: "snippet", mine: true, fields: "nextPageToken,items(id,snippet/title)",
    });
    const lists = new Map();
    for (const { id, snippet } of result.items) {
      if (LIST.test(id) && snippet?.title) lists.set(id, { id, title: snippet.title });
    }
    return [...lists.values()];
  }

  async function importSongs(source, options = {}) {
    const direct = Array.isArray(source);
    const input = direct ? null : typeof source === "string" ? parseImportSource(source) : source;
    if (!direct && !input) throw new Error("Paste a YouTube playlist or video link. Radio mixes cannot be imported.");
    const likes = input?.likes === true;
    const get = reader(options, likes);
    let listId = input?.listId;
    if (likes) {
      const response = await get("channels", {
        part: "contentDetails", mine: true, fields: "items/contentDetails/relatedPlaylists/likes",
      });
      listId = response.items[0]?.contentDetails?.relatedPlaylists?.likes;
      if (!/^LL[\w-]{0,62}$/.test(listId)) throw new Error("No liked videos list was available on this channel.");
    } else if (listId && !LIST.test(listId)) {
      throw new Error("This playlist cannot be imported. Paste individual video links.");
    }
    let entries;
    let limited;
    if (listId) {
      const result = await pages(get, "playlistItems", {
        part: "contentDetails", playlistId: listId, fields: "nextPageToken,items/contentDetails/videoId",
      });
      entries = result.items.map((item) => item.contentDetails);
      limited = result.limited;
    } else {
      entries = direct ? source.slice(0, MAX) : [input];
      limited = direct && source.length > MAX;
    }

    let duplicates = 0;
    const requests = new Map();
    for (const entry of entries) {
      const row = videoRequest(entry);
      if (!row) continue;
      if (requests.has(row.videoId)) duplicates++;
      else requests.set(row.videoId, { ...row, year: entry.year });
    }
    const ids = [...requests.keys()];
    if (!listId && !ids.length) throw new Error("Paste at least one YouTube video link.");
    const videos = [];
    for (let i = 0; i < ids.length; i += BATCH) {
      const page = await get("videos", {
        part: "snippet,status,contentDetails", id: ids.slice(i, i + BATCH).join(","),
        fields: "items(id,snippet(title,description,channelTitle,categoryId,liveBroadcastContent),"
          + "status(embeddable,privacyStatus,uploadStatus),contentDetails(duration,regionRestriction,contentRating/ytRating))",
      });
      videos.push(...page.items);
    }
    const { tracks, blocked } = mapYouTubeVideos(requests.values(), videos, { ...options, likes });
    return { tracks, blocked, duplicates, limited, skipped: entries.length - tracks.length };
  }

  return { connect, connected, expired: () => expired, disconnect, playlists, importSongs };
}
