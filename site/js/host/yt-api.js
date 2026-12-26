import { TITLE_LIMIT, ARTIST_LIMIT } from "./credit-limits.js";
import { browserStorage } from "../shared/storage.js";
import { LAST_YEAR } from "../game/release-year.js";
// Host-only, on-demand metadata. No account, key, or Google request at module load.
// https://developers.google.com/youtube/v3/docs
// https://developers.google.com/identity/oauth2/web/guides/use-token-model
import { createCatalogMatcher } from "./local-songs.js";
import { videoCredit } from "./playlist.js";
import { parseYouTubeLink, suggestedStartSeconds } from "./youtube.js";

const SERVICE = "https://youtube.googleapis.com/youtube/v3/";
const SCOPE = "https://www.googleapis.com/auth/youtube.readonly";
const VIDEO = /^[\w-]{11}$/;
const LIST = /^(?!RD|LL|LM|WL|MPREb_)[\w-]{12,64}$/;
const CLIENT_ID = /^[A-Za-z0-9._-]{1,256}$/;
const PLACEHOLDER_CLIENT_ID = /^(?:your[_.-]?(?:google[_.-]?)?(?:oauth[_.-]?)?client[_.-]?id|placeholder|replace[_.-]?me|example(?:[_.-]?client[_.-]?id)?|changeme|todo|none|null|undefined)$/i;
const PROMPTS = new Set(["", "none", "consent", "select_account"]);
const MAX = 500;
const BATCH = 50;
const MAX_PAGES = 50;
const MAX_EMPTY_PAGES = 5;
const AUTH_TIMEOUT_MS = 120000;

export const CLIENT_ID_META = "studio-youtube-client-id";
export const CLIENT_ID_STORAGE_KEY = "studio.yt-client-id.v1";

function apiError(code, message) {
  return Object.assign(new Error(message), { code });
}

// Accept only non-empty public client ID tokens without whitespace or placeholder strings.
export function sanitizeClientId(value) {
  const id = String(value || "").trim();
  if (!id || !CLIENT_ID.test(id) || PLACEHOLDER_CLIENT_ID.test(id)) return "";
  return id;
}

// Read an optional site-configured public OAuth client ID from host HTML metadata.
export function configuredClientId(doc = globalThis.document) {
  const content = doc?.querySelector?.('meta[name="' + CLIENT_ID_META + '"]')?.getAttribute("content");
  return sanitizeClientId(content);
}

// Host-entered public client IDs are remembered only when the host explicitly opts in.
export function readRememberedClientId(storage = browserStorage()) {
  try { return sanitizeClientId(storage?.getItem?.(CLIENT_ID_STORAGE_KEY)); }
  catch { return ""; }
}

export function writeRememberedClientId(value, remember, storage = browserStorage()) {
  try {
    if (!storage) return false;
    const id = remember ? sanitizeClientId(value) : "";
    if (id) storage.setItem(CLIENT_ID_STORAGE_KEY, id);
    else storage.removeItem(CLIENT_ID_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

function videoRequest(value) {
  const link = typeof value === "string" ? parseYouTubeLink(value) : value;
  if (typeof link?.videoId !== "string" || !VIDEO.test(link.videoId) || link.videoId === "videoseries") return null;
  const seconds = link.startSeconds;
  return { videoId: link.videoId, startSeconds: Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 0 };
}

function unsupportedListReason(id) {
  if (!id) return null;
  if (id.startsWith("RD")) return "radio";
  if (id.startsWith("WL")) return "watch-later";
  if (id.startsWith("MPREb_")) return "album-browse";
  if (/^(?:LL|LM)/.test(id)) return "likes";
  return null;
}

// Inspect a single pasted link or ID. A single playlist link selects the list.
// Never turn a watch URL copied out of someone's likes into a request for the whole account.
export function inspectImportSource(value) {
  const text = String(value || "").trim();
  if (!text) return { source: null, reason: "empty" };
  if (/\s/.test(text)) return { source: null, reason: "multiple" };
  if (/^(?:likes|(?:VL)?(?:LL|LM))$/.test(text)) return { source: { likes: true }, reason: null };
  const link = parseYouTubeLink(text);
  let id = link?.listId || "";
  let browseId = "";
  if (text.includes("/")) {
    let url;
    try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : "https://" + text); }
    catch { return { source: null, reason: "invalid" }; }
    if (url.protocol !== "https:" && url.protocol !== "http:") return { source: null, reason: "invalid" };
    const host = url.hostname.toLowerCase();
    if (/^(?:(?:www|m|music)\.)?youtube\.com$/i.test(host)) {
      const vl = /^\/browse\/VL([\w-]+)\/?$/.exec(url.pathname)?.[1];
      const album = /^\/browse\/(MPREb_[\w-]+)\/?$/.exec(url.pathname)?.[1];
      browseId = album || "";
      id = vl || url.searchParams.get("list") || id;
      if (!link?.videoId && /^(?:LL|LM)$/.test(id)) return { source: { likes: true }, reason: null };
    } else if (host !== "youtu.be" && host !== "www.youtube-nocookie.com" && host !== "youtube-nocookie.com") {
      return { source: null, reason: "invalid" };
    }
  } else {
    const stripped = text.replace(/^VL(?=PL|OLAK5uy_|LL|LM|RD|WL)/, "");
    if (!id && !link?.videoId && /^[\w-]+$/.test(stripped)) id = stripped;
  }
  if (id && LIST.test(id)) return { source: { listId: id }, reason: null };
  const video = videoRequest(link);
  if (video) return { source: video, reason: null };
  const reason = unsupportedListReason(browseId || id);
  return { source: null, reason: reason || "invalid" };
}

export function parseImportSource(value) {
  return inspectImportSource(value).source;
}

function validYear(year) {
  return Number.isInteger(year) && year >= 1000 && year <= LAST_YEAR;
}

// Public oEmbed metadata supplies titles and channels only. Never use an upload
// year as a release year or embed any HTML returned by the provider.
export async function publicTracks(entries, { catalog = [], signal, progress, fetcher = fetch } = {}) {
  const match = createCatalogMatcher(catalog);
  const tracks = [];
  const rows = entries.map(videoRequest).filter(Boolean);
  let limited = false;
  let attempted = 0;
  let forbidden = 0;
  let networkErrors = 0;
  let invalidResponses = 0;
  async function credit(row) {
    if (signal?.aborted) return null;
    attempted++;
    const url = new URL("https://www.youtube.com/oembed");
    url.searchParams.set("url", "https://www.youtube.com/watch?v=" + row.videoId);
    url.searchParams.set("format", "json");
    const timeout = new AbortController();
    const cancel = () => timeout.abort();
    signal?.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(cancel, 6000);
    try {
      let response;
      try {
        response = await fetcher(url, { credentials: "omit", redirect: "error", signal: timeout.signal });
      } catch {
        if (!signal?.aborted) networkErrors++;
        return null;
      }
      if (response.status === 429) {
        limited = true;
        return null;
      }
      if (response.status === 403 || response.status === 401) {
        forbidden++;
        return null;
      }
      if (!response.ok) return null;
      let data;
      try {
        data = await response.json();
      } catch {
        if (!signal?.aborted) invalidResponses++;
        return null;
      }
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        invalidResponses++;
        return null;
      }
      if (typeof data.title !== "string" || !data.title.trim()) return null;
      const song = videoCredit(data.title, typeof data.author_name === "string" ? data.author_name : "");
      const found = match(song);
      return {
        ...row, title: (found?.title || song.title).slice(0, TITLE_LIMIT),
        artist: (found?.artist || song.artist).slice(0, ARTIST_LIMIT), year: found?.year ?? null,
      };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
    }
  }
  for (let i = 0; i < rows.length && !signal?.aborted && !limited; i += 3) {
    const batch = await Promise.all(rows.slice(i, i + 3).map(credit));
    if (signal?.aborted) break;
    tracks.push(...batch.filter(Boolean));
    progress?.(Math.min(i + 3, rows.length), rows.length);
  }
  return {
    tracks,
    skipped: rows.length - tracks.length,
    limited,
    attempted,
    forbidden,
    networkErrors,
    invalidResponses,
  };
}

// Read a release line before a recording copyright. Ambiguous credits stay editable.
export function parseReleaseYear(description = "") {
  const releases = new Set();
  const rights = new Set();
  for (const line of String(description || "").split(/\r?\n/)) {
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

function isMusicVideo(video) {
  const snippet = video?.snippet;
  return String(snippet?.categoryId ?? "") === "10" || /\s+-\s+Topic$/i.test(snippet?.channelTitle || "");
}

// videos.list omits inaccessible IDs and may reorder the rest. Use the original order
// and return only the same small editable fields as a pasted video, never a raw snippet.
export function mapYouTubeVideos(rows, videos, { catalog = [], region = "", likes = false } = {}) {
  const byId = new Map();
  for (const video of videos || []) {
    if (typeof video?.id === "string") byId.set(video.id, video);
  }
  const country = /^[a-z]{2}$/i.test(region) ? region.toUpperCase() : "";
  const match = createCatalogMatcher(catalog);
  const tracks = [];
  let blocked = 0;
  let nonMusic = 0;
  for (const row of rows) {
    const video = byId.get(row.videoId);
    const seconds = duration(video?.contentDetails?.duration);
    if (!playable(video, country) || seconds === 0) {
      blocked++;
      continue;
    }
    if (likes && !isMusicVideo(video)) {
      nonMusic++;
      continue;
    }
    const { title, channelTitle = "", description = "" } = video.snippet;
    const song = videoCredit(title, channelTitle);
    const found = match(song);
    const start = row.startSeconds;
    const offset = suggestedStartSeconds(seconds);
    tracks.push({
      id: "yt-" + video.id, tone: "family", videoId: video.id,
      startSeconds: start > 0 && (!seconds || start < seconds) ? start : offset,
      artist: (found?.artist || song.artist).slice(0, ARTIST_LIMIT),
      title: (found?.title || song.title || title).slice(0, TITLE_LIMIT),
      year: validYear(row.year) ? row.year : found?.year ?? parseReleaseYear(description),
    });
  }
  return { tracks, blocked, nonMusic };
}

let loading;
function loadIdentity() {
  const identity = globalThis.google?.accounts?.oauth2;
  if (identity) return Promise.resolve(identity);
  if (typeof document === "undefined" || !document.head) {
    return Promise.reject(apiError("load_failed", "Could not load Google sign-in. Check your connection and try again."));
  }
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
          reject(apiError("load_failed", "Could not load Google sign-in. Check your connection and try again."));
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

function hasGrantedScope(oauth, response, scope) {
  if (typeof oauth?.hasGrantedAllScopes === "function") return oauth.hasGrantedAllScopes(response, scope);
  return typeof response?.scope === "string" && response.scope.split(/\s+/).includes(scope);
}

function authorize(oauth, clientId, { prompt = "", signal, timeoutMs = AUTH_TIMEOUT_MS, now = Date.now, isCurrent, registerCancel }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer;
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onCancel);
      unregister();
    };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const onCancel = () => fail(apiError("cancelled", "Sign-in cancelled."));
    const unregister = registerCancel(onCancel);
    signal?.addEventListener("abort", onCancel, { once: true });
    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timer = setTimeout(() => fail(apiError("popup_timeout", "Google sign-in timed out. Allow pop-ups and try again.")), timeoutMs);
    }

    const onError = (error) => {
      const type = error?.type || "";
      if (type === "popup_failed_to_open") {
        fail(apiError("popup_blocked", "Google sign-in pop-up was blocked. Allow pop-ups for this site and try again."));
      } else if (type === "popup_closed") {
        fail(apiError("popup_closed", "Google sign-in closed before finishing. Allow pop-ups and try again."));
      } else {
        fail(apiError("auth_failed", "Google sign-in did not finish. Allow pop-ups and try again."));
      }
    };

    const onCallback = (response) => {
      const token = typeof response?.access_token === "string" ? response.access_token : "";
      if (settled || !isCurrent()) {
        if (token) revoke({ token, oauth });
        return;
      }
      if (response?.error) {
        const code = String(response.error);
        if (code === "access_denied") {
          fail(apiError("access_denied", "Read-only YouTube access was not granted."));
        } else if (["interaction_required", "login_required", "consent_required", "account_selection_required"].includes(code)) {
          fail(apiError("interaction_required", "Google needs you to select an account. Click Choose account and try again."));
        } else if (code === "invalid_client" || code === "unauthorized_client") {
          fail(apiError("invalid_client", "Google rejected this OAuth client ID. Check the client ID and authorized origin."));
        } else {
          fail(apiError("auth_failed", "Google sign-in did not complete. Try again or choose an account."));
        }
        return;
      }
      const expiresIn = Number(response?.expires_in);
      if (!token || !(expiresIn > 0) || !hasGrantedScope(oauth, response, SCOPE)) {
        if (token) revoke({ token, oauth });
        fail(apiError("access_denied", "Read-only YouTube access was not granted."));
        return;
      }
      settled = true;
      cleanup();
      const ms = expiresIn * 1000;
      const skew = ms > 60000 ? 15000 : 0;
      resolve({ token, until: now() + ms - skew, oauth });
    };

    try {
      oauth.initTokenClient({
        client_id: clientId,
        scope: SCOPE,
        include_granted_scopes: false,
        error_callback: onError,
        callback: onCallback,
      }).requestAccessToken({ prompt });
    } catch {
      fail(apiError("popup_blocked", "Google sign-in did not start. Allow pop-ups and try again."));
    }
  });
}

// Safely page through full or sparse YouTube lists while capping items, pages,
// consecutive empty pages and duplicate page tokens.
async function pages(get, method, params, { maxItems = MAX, maxPages = MAX_PAGES, maxEmpty = MAX_EMPTY_PAGES } = {}) {
  const items = [];
  const seen = new Set();
  let pageToken = "";
  let count = 0;
  let empty = 0;
  while (count < maxPages) {
    const page = await get(method, { ...params, maxResults: BATCH, ...(pageToken ? { pageToken } : {}) });
    count++;
    const rows = page.items;
    const remaining = maxItems - items.length;
    if (rows.length > 0) {
      empty = 0;
      items.push(...rows.slice(0, remaining));
    } else {
      empty++;
    }
    const next = typeof page.nextPageToken === "string" ? page.nextPageToken : "";
    if (rows.length > remaining) return { items, limited: true };
    if (!next) return { items, limited: false };
    if (items.length >= maxItems || seen.has(next) || empty >= maxEmpty || count >= maxPages) {
      return { items, limited: true };
    }
    seen.add(next);
    pageToken = next;
  }
  return { items, limited: Boolean(pageToken) };
}

function sourceError(reason) {
  if (reason === "radio") return apiError("unsupported_source", "Radio mixes cannot be imported. Paste individual video links instead.");
  if (reason === "watch-later") return apiError("private_source", "Watch Later is private and unavailable through the YouTube API. Copy individual video links or add them to a playlist.");
  if (reason === "album-browse") return apiError("unsupported_source", "Album browse links cannot be imported directly. Use the album's shareable playlist link.");
  if (reason === "likes") return apiError("private_source", "Liked playlists are private. Connect YouTube to import music from your YouTube Likes.");
  return apiError("invalid_source", "Paste a YouTube playlist or video link. Radio mixes cannot be imported.");
}

// Constructing a client does nothing until a host explicitly connects or imports.
// The bearer token is private to this closure. Never accept an arbitrary API URL.
export function createYouTubeClient({ fetcher = globalThis.fetch.bind(globalThis), identity = loadIdentity, now = Date.now } = {}) {
  let account = null;
  let expired = false;
  let generation = 0;
  let sessionId = 0;
  let cachedOauth = null;
  let preparing = null;
  const cancels = new Set();

  function cancelPending() {
    for (const cancel of [...cancels]) cancel();
  }

  function registerCancel(fn) {
    cancels.add(fn);
    return () => cancels.delete(fn);
  }

  function getSyncOauth() {
    if (cachedOauth) return cachedOauth;
    if (identity === loadIdentity && globalThis.google?.accounts?.oauth2) {
      cachedOauth = globalThis.google.accounts.oauth2;
      return cachedOauth;
    }
    return null;
  }

  function loadOauth() {
    const sync = getSyncOauth();
    if (sync) return Promise.resolve(sync);
    if (!preparing) {
      preparing = Promise.resolve().then(() => identity()).then((oauth) => {
        if (!oauth || typeof oauth.initTokenClient !== "function") {
          preparing = null;
          throw apiError("load_failed", "Could not load Google sign-in. Check your connection and try again.");
        }
        cachedOauth = oauth;
        return oauth;
      }, (error) => {
        preparing = null;
        if (error?.code) throw error;
        throw apiError("load_failed", "Could not load Google sign-in. Check your connection and try again.");
      });
    }
    return preparing;
  }

  function prepare() {
    return loadOauth().then(() => true);
  }

  function ready() {
    return Boolean(getSyncOauth());
  }

  function connected() {
    if (account && now() >= account.until) {
      account = null;
      expired = true;
    }
    return Boolean(account);
  }

  function isExpired() {
    connected();
    return expired;
  }

  function session() {
    return connected() ? sessionId : 0;
  }

  // Call requestAccessToken synchronously when GIS is already prepared so browser
  // user activation is preserved for pop-up authorization.
  function connect(clientId, options = {}) {
    const id = sanitizeClientId(clientId);
    if (!id) return Promise.reject(apiError("invalid_client", "Enter a Google OAuth client ID to connect."));
    if (connected()) return Promise.reject(apiError("already_connected", "Disconnect YouTube before switching accounts."));
    const { prompt = "", signal, timeoutMs = AUTH_TIMEOUT_MS } = options;
    if (signal?.aborted) return Promise.reject(apiError("cancelled", "Sign-in cancelled."));
    if (!PROMPTS.has(prompt)) return Promise.reject(apiError("invalid_prompt", "Invalid Google sign-in prompt."));

    cancelPending();
    const current = ++generation;
    const startWith = (oauth) => {
      if (signal?.aborted || current !== generation) {
        return Promise.reject(apiError("cancelled", "Sign-in cancelled."));
      }
      return authorize(oauth, id, {
        prompt, signal, timeoutMs, now,
        isCurrent: () => current === generation,
        registerCancel,
      }).then((result) => {
        if (signal?.aborted || current !== generation) {
          return revoke(result).then(() => {
            throw apiError("cancelled", "Sign-in cancelled.");
          });
        }
        expired = false;
        account = result;
        sessionId++;
      });
    };

    const syncOauth = getSyncOauth();
    if (syncOauth) return startWith(syncOauth);

    return new Promise((resolve, reject) => {
      let done = false;
      const cleanup = () => {
        signal?.removeEventListener("abort", onCancel);
        unregister();
      };
      const onCancel = () => {
        if (done) return;
        done = true;
        cleanup();
        reject(apiError("cancelled", "Sign-in cancelled."));
      };
      const unregister = registerCancel(onCancel);
      signal?.addEventListener("abort", onCancel, { once: true });
      loadOauth().then((oauth) => {
        if (done) return;
        done = true;
        cleanup();
        resolve(startWith(oauth));
      }, (error) => {
        if (done) return;
        done = true;
        cleanup();
        reject(error);
      });
    });
  }

  async function disconnect() {
    const old = account;
    const wasExpired = isExpired();
    expired = false;
    account = null;
    generation++;
    cancelPending();
    return old ? revoke(old) : !wasExpired;
  }

  // Bind one import to one account. Never resume an interrupted private import
  // with a different user's identity or silently fall back to the public API key.
  function reader(options = {}, personal = false) {
    const { apiKey = "", signal, requireAuth = false } = options;
    const signedIn = connected();
    const needAuth = personal || requireAuth === true;
    const current = generation;
    if (needAuth && !signedIn) {
      if (expired) throw apiError("expired", "YouTube access expired. Connect again.");
      throw apiError("auth_required", "Connect YouTube to read your playlists or likes.");
    }
    if (!signedIn && !apiKey?.trim()) {
      if (expired) throw apiError("expired", "YouTube access expired. Connect again.");
      throw apiError("auth_required", "Enter a YouTube Data API key or connect YouTube.");
    }
    const token = signedIn ? account.token : "";
    const key = signedIn ? "" : apiKey.trim();
    function check() {
      if (signal?.aborted || current !== generation) throw apiError("cancelled", "Import cancelled.");
      if (signedIn && !connected()) throw apiError("expired", "YouTube access expired. Connect again.");
    }
    return async (method, params) => {
      check();
      const url = SERVICE + method + "?" + new URLSearchParams(params);
      const headers = signedIn ? { Authorization: "Bearer " + token } : { "X-Goog-Api-Key": key };
      let response;
      try {
        response = await fetcher(url, {
          headers, signal, credentials: "omit", cache: "no-store", redirect: "error",
          referrerPolicy: "strict-origin-when-cross-origin",
        });
      } catch {
        check();
        throw apiError("network", "Could not reach YouTube. Check your connection and try again.");
      }
      check();
      let data = null;
      let jsonOk = true;
      try {
        data = await response.json();
      } catch {
        jsonOk = false;
      }
      check();
      if (response.status === 401 && signedIn) {
        if (current === generation) {
          account = null;
          expired = true;
        }
        throw apiError("expired", "YouTube access expired. Connect again.");
      }
      if (response.status === 401 && !signedIn) {
        throw apiError("forbidden", "YouTube rejected this API key. Check your API key or connect YouTube.");
      }
      const reason = typeof data?.error?.errors?.[0]?.reason === "string"
        ? data.error.errors[0].reason
        : typeof data?.error?.status === "string" ? data.error.status : "";
      if (response.status === 429 || /quota|rateLimit|dailyLimit/i.test(reason)) {
        throw apiError("rate_limit", "YouTube's request limit was reached. Try again later or paste individual tracks.");
      }
      if (response.status === 404 || /playlistItemsNotAccessible|playlistNotFound/i.test(reason)) {
        throw apiError("not_found", signedIn
          ? "Playlist unavailable or private on another account. Check the link or choose another account."
          : "Playlist unavailable or private. Check the link or connect its YouTube account.");
      }
      if (response.status === 403) {
        if (/accessNotConfigured/i.test(reason)) {
          throw apiError("forbidden", "YouTube Data API v3 is not enabled for this API key.");
        }
        if (/ipRefererBlocked|referer|keyInvalid/i.test(reason)) {
          throw apiError("forbidden", "This API key is not allowed on this site. Check the key and its HTTP referrer restriction.");
        }
        if (signedIn) {
          throw apiError("forbidden", "YouTube denied access to this playlist or account (403). Reconnect with read-only permission or check playlist access.");
        }
        throw apiError("forbidden", "YouTube denied access (403). If this playlist is private, connect its YouTube account, or check your API key restrictions.");
      }
      if (!jsonOk || !data || typeof data !== "object" || Array.isArray(data)) {
        throw apiError("invalid_response", "YouTube returned an unexpected response. Check your connection or proxy and try again.");
      }
      if (!response.ok || data.error) {
        if (response.status === 400 && /keyInvalid|badRequest/i.test(reason)) {
          throw apiError("bad_request", "YouTube rejected the request. Check the link or API key and try again.");
        }
        throw apiError("api_error", "YouTube could not read this list. Check your API settings and permissions.");
      }
      if (!Array.isArray(data.items)) {
        throw apiError("invalid_response", "YouTube returned an unexpected response. Check your API settings and try again.");
      }
      return data;
    };
  }

  async function playlists(options = {}) {
    const result = await pages(reader(options, true), "playlists", {
      part: "snippet", mine: true, fields: "nextPageToken,items(id,snippet/title)",
    });
    const lists = new Map();
    for (const item of result.items) {
      const id = item?.id;
      const title = item?.snippet?.title;
      if (typeof id === "string" && LIST.test(id) && typeof title === "string" && title.trim()) {
        lists.set(id, { id, title });
      }
    }
    return [...lists.values()];
  }

  async function importSongs(source, options = {}) {
    const direct = Array.isArray(source);
    let input = null;
    if (!direct) {
      if (typeof source === "string") {
        const inspected = inspectImportSource(source);
        if (!inspected.source) throw sourceError(inspected.reason);
        input = inspected.source;
      } else if (source && typeof source === "object") {
        input = source;
      } else {
        throw sourceError("invalid");
      }
    }
    const likes = input?.likes === true;
    const get = reader(options, likes);
    let listId = input?.listId;
    if (likes) {
      const response = await get("channels", {
        part: "contentDetails", mine: true, fields: "items/contentDetails/relatedPlaylists/likes",
      });
      listId = response.items[0]?.contentDetails?.relatedPlaylists?.likes;
      if (typeof listId !== "string" || !/^LL[\w-]{0,62}$/.test(listId)) {
        throw apiError("not_found", "No liked videos list was available on this channel.");
      }
    } else if (listId && !LIST.test(listId)) {
      throw apiError("unsupported_source", "This playlist cannot be imported. Paste individual video links.");
    }
    let entries;
    let limited;
    if (listId) {
      const result = await pages(get, "playlistItems", {
        part: "contentDetails", playlistId: listId, fields: "nextPageToken,items/contentDetails/videoId",
      });
      entries = result.items.map((item) => item?.contentDetails || {});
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
      else requests.set(row.videoId, { ...row, year: entry?.year });
    }
    const ids = [...requests.keys()];
    if (!listId && !ids.length) throw apiError("invalid_source", "Paste at least one YouTube video link.");
    const videos = [];
    for (let i = 0; i < ids.length; i += BATCH) {
      const page = await get("videos", {
        part: "snippet,status,contentDetails", id: ids.slice(i, i + BATCH).join(","),
        fields: "items(id,snippet(title,description,channelTitle,categoryId,liveBroadcastContent),"
          + "status(embeddable,privacyStatus,uploadStatus),contentDetails(duration,regionRestriction,contentRating/ytRating))",
      });
      videos.push(...page.items);
    }
    const { tracks, blocked, nonMusic } = mapYouTubeVideos(requests.values(), videos, { ...options, likes });
    return { tracks, blocked, duplicates, limited, skipped: entries.length - tracks.length, nonMusic, likes };
  }

  return {
    prepare,
    ready,
    connect,
    connected,
    expired: isExpired,
    session,
    disconnect,
    playlists,
    importSongs,
  };
}
