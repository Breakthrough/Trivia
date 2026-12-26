/**
 * The YouTube player of the host screen. It plays background music and music clips.
 *
 * The module follows the YouTube API Services policies:
 * https://developers.google.com/youtube/terms/required-minimum-functionality
 * https://developers.google.com/youtube/terms/developer-policies
 * - The page has one player only. The player stays in view.
 * - The player is 200 by 200 pixels or larger.
 * - The page shows nothing in front of the player.
 * - Playback starts only when more than half of the player is in view.
 * - Playback pauses while the page is hidden, or while the player is covered or not in view.
 * - Playback uses the native IFrame Player API and its visible controls.
 *
 * The module makes no request to YouTube before YouTubeDock.create() runs.
 * Call YouTubeDock.create() only after the host turns music on.
 * The browser permits sound only after a click or a key press on the page.
 */

import { shuffle as shuffled } from "../game/random.js";

/** The address of the IFrame Player API. The privacy mode has no API address of its own. */
const API_URL = "https://www.youtube.com/iframe_api";

/** The addresses of the player page: the usual one, and the one of the privacy mode. */
const PLAYER_HOST = "https://www.youtube.com";
const PRIVACY_HOST = "https://www.youtube-nocookie.com";

/** The policy does not permit a player that is smaller than this in width or in height. */
export const MIN_PLAYER_SIDE = 200;

/** YouTube recommends this size or larger for a 16:9 player. */
export const DEFAULT_PLAYER_WIDTH = 480;
export const DEFAULT_PLAYER_HEIGHT = 270;

// (VISIBILITY CHECK)
/** The module examines at this interval if the player is in view. */
const VIEW_CHECK_MS = 1000;

/** These are the same permissions as in the embed code that YouTube gives. */
const FRAME_ALLOW = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const LIST_ID = /^[A-Za-z0-9_-]{12,64}$/;
const VIDEO_PATH = /^\/(?:embed|v|e|shorts|live)\/([^/]+)/;
const TIME_PARTS = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/;

/**
 * The ids in a YouTube link.
 * @typedef {Object} YouTubeLink
 * @property {string} videoId The video id, or "" when the link has no video.
 * @property {string} listId The playlist id, or "" when the link has no playlist.
 * @property {number} startSeconds The start time in the video. The default is 0.
 * @property {number} index The position of the first video in the playlist. The first position is 0.
 */

/**
 * The names of the player states. They are the names from the IFrame Player API in lower case.
 * @typedef {"unstarted" | "ended" | "playing" | "paused" | "buffering" | "cued"} PlayerState
 */

/**
 * The cause of an error.
 * - "invalid": YouTube refuses the video id (code 2), or the clip range is not valid.
 * - "html5": the browser cannot play the video, or the video data stopped (code 5).
 * - "not-found": the video does not exist, or it is private (code 100).
 * - "blocked": YouTube does not play the video on this page (codes 101 and 150).
 * - "identity": YouTube did not get the address of this page (code 153). No video can play. Turn the music off.
 * - "autoplay": the browser stopped playback, because the host did not click on the page.
 * - "hidden": the player is not in view, is too small or is covered. Playback did not start, or it paused.
 * - "timeout": the clip did not end in time, or the playlist did not load.
 * - "stopped": a different call replaced the clip, or the music stopped because its videos cannot play.
 * - "unknown": YouTube gave an error code that this module does not know.
 *
 * Do not use the kind to find why a video cannot play. In tests in December 2026, YouTube gave the
 * code 150 for each of these: no permission to embed, a removed video, a private video, a video
 * with an age limit, and a bad id. Use the "skip" property of the error.
 * @typedef {"invalid" | "html5" | "not-found" | "blocked" | "identity" | "autoplay" | "hidden" | "timeout" | "stopped" | "unknown"} MusicErrorKind
 */

/**
 * @typedef {Object} MusicError
 * @property {MusicErrorKind} kind The cause of the error.
 * @property {number | null} code The error code from YouTube, or null when the error is from this module.
 * @property {string} videoId The id of the video, or "" when the id is not known.
 * @property {string} message A sentence for a log.
 * @property {boolean} skip True when the video cannot play at all. Then the game must skip the video.
 */

/**
 * The result of a clip.
 * @typedef {Object} ClipResult
 * @property {boolean} ok True when the clip played to its end second.
 * @property {string} videoId The id of the video.
 * @property {number} seconds The position in the video when the clip stopped.
 * @property {MusicError | null} error The error, or null when the clip played to its end second.
 */

/**
 * @typedef {Object} Clip
 * @property {string} videoId The id of the video.
 * @property {number} startSeconds The start of the clip in the video.
 * @property {number} endSeconds The end of the clip in the video.
 */

/**
 * @typedef {Object} DockStatus
 * @property {"idle" | "music" | "clip"} mode The task of the player.
 * @property {PlayerState} state The state of the player.
 * @property {number} volume The volume that the player reports, from 0 to 100.
 * @property {boolean} muted True when the player is muted.
 * @property {string} videoId The id of the current video, or "".
 * @property {number} seconds The position in the current video.
 * @property {number} listIndex The position in the playlist, or -1.
 * @property {number} listLength The number of videos in the playlist, or 0.
 */

/**
 * @typedef {Object} DockView
 * @property {boolean} ok True when the player may start playback.
 * @property {string} reason The cause when ok is false, or "".
 */

/**
 * @typedef {Object} DockOptions
 * @property {number} [width] The width of the player in pixels. The default is 480.
 * @property {number} [height] The height of the player in pixels. The default is 270.
 * @property {boolean} [privacy] True to use the privacy mode of YouTube (youtube-nocookie.com). The default is false.
 * @property {number} [volume] The first volume, from 0 to 100. The default is 100.
 * @property {number} [loadTimeoutMs] The time limit to load the API and the player. The default is 20000.
 * @property {number} [cueTimeoutMs] How long to wait for the playlist IDs. Defaults to 4000.
 * @property {(event: { videoId: string, seconds: number }) => void} [onClipReady] Once the requested clip is playing at its start.
 * @property {(status: DockStatus) => void} [onState] The module calls this after each change of the player state.
 * @property {(error: MusicError) => void} [onError] The module calls this for each error.
 */

/**
 * The playlist is read once. Navigation and resume use the host's copy.
 * @typedef {Object} MusicRun
 * @property {YouTubeLink} link
 * @property {string[]} order The original sequence.
 * @property {string[]} queue Playable videos in the current order.
 * @property {Set<string>} badIds Unavailable videos for this run.
 * @property {number} cursor Index in queue.
 * @property {boolean} shuffle
 * @property {boolean} cueing
 * @property {boolean} started
 * @property {number} seconds Resume point for the current video.
 */

/**
 * The part of the IFrame Player API that this module uses.
 * @typedef {Object} YTPlayer
 * @property {(options: Object) => void} loadVideoById
 * @property {(options: Object) => void} cuePlaylist
 * @property {() => void} playVideo
 * @property {() => void} pauseVideo
 * @property {() => void} stopVideo
 * @property {() => { video_id?: string, title?: string, author?: string }} [getVideoData]
 * @property {() => number} [getDuration]
 * @property {(volume: number) => void} setVolume
 * @property {() => number} getVolume
 * @property {() => void} unMute
 * @property {() => boolean} isMuted
 * @property {() => number} getCurrentTime
 * @property {() => string} getVideoUrl
 * @property {() => string[] | null} getPlaylist
 * @property {() => void} destroy
 */

/** @type {Record<number, PlayerState>} */
const STATES = { [-1]: "unstarted", 0: "ended", 1: "playing", 2: "paused", 3: "buffering", 5: "cued" };

/** @type {Record<number, [MusicErrorKind, string]>} */
const ERRORS = {
  2: ["invalid", "YouTube refuses the video id."],
  5: ["html5", "The browser cannot play the video."],
  100: ["not-found", "The video does not exist, or it is private."],
  101: ["blocked", "YouTube does not play the video on this page."],
  150: ["blocked", "YouTube does not play the video on this page."],
  153: ["identity", "YouTube did not get the address of this page. Examine the referrer policy of the page."],
};

/**
 * Changes a time from a link into seconds.
 * @param {string | null} text A time such as "90", "90s" or "1m30s".
 * @returns {number} The seconds, or 0 when the text is not a time.
 */
function readTime(text) {
  const parts = TIME_PARTS.exec(text || "");
  if (!parts || !parts[0]) return 0;
  const seconds = Number(parts[1] || 0) * 3600 + Number(parts[2] || 0) * 60 + Number(parts[3] || 0);
  return Number.isSafeInteger(seconds) ? seconds : 0;
}

/** Suggest a cue point only for imports that have no explicit timestamp. */
export function suggestedStartSeconds(duration) {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  return duration >= 90 ? 30 : Math.floor(duration / 4);
}

function listIssue(id) {
  if (/^(LM|LL)/.test(id)) return "liked";
  if (id.startsWith("RD")) return "radio";
  if (id.startsWith("WL")) return "watch-later";
  if (id.startsWith("MPREb_")) return "album-browse";
  return null;
}

/**
 * Inspect a pasted link locally. A watch URL from a private list still identifies
 * an individual video for the clipboard importer, but cannot play as a list.
 * @param {string} text
 * @param {boolean} [single] Permit a usable video on an unsupported list.
 * @returns {{ link: YouTubeLink | null, reason: string | null }}
 */
export function inspectYouTubeLink(text, single = false) {
  const input = String(text || "").trim();
  const invalid = { link: null, reason: "invalid" };
  let videoId = "";
  let listId = "";
  let index = 0;
  let startSeconds = 0;
  if (VIDEO_ID.test(input)) videoId = input;
  else if (/^[A-Za-z0-9_-]+$/.test(input)) listId = input;
  else {
    let url;
    try {
      url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : "https://" + input);
    } catch {
      return invalid;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") return invalid;
    const host = url.hostname.toLowerCase().replace(/^(www|m|music)\./, "");
    if (host === "youtu.be") {
      videoId = url.pathname.split("/")[1] || "";
    } else if (host === "youtube.com" || host === "youtube-nocookie.com") {
      const path = VIDEO_PATH.exec(url.pathname);
      videoId = path ? path[1] : url.searchParams.get("v") || "";
      const browse = /^\/browse\/(VL[A-Za-z0-9_-]+|MPREb_[A-Za-z0-9_-]+)\/?$/.exec(url.pathname);
      if (browse) listId = browse[1];
    } else return invalid;
    listId ||= url.searchParams.get("list") || "";
    const position = Number(url.searchParams.get("index"));
    if (Number.isSafeInteger(position) && position > 0) index = position - 1;
    startSeconds = readTime(url.searchParams.get("t") || url.searchParams.get("start")
      || new URLSearchParams(url.hash.slice(1)).get("t"));
  }
  if (!VIDEO_ID.test(videoId) || videoId === "videoseries") videoId = "";
  listId = listId.replace(/^VL(?=PL|OLAK5uy_|LM|LL|RD|WL)/, "");
  const reason = listIssue(listId);
  if (reason && !(single && videoId)) return { link: null, reason };
  if (reason || !LIST_ID.test(listId)) listId = "";
  return videoId || listId ? { link: { videoId, listId, startSeconds, index }, reason: null } : invalid;
}

/** @param {string} text @returns {YouTubeLink | null} */
export function parseYouTubeLink(text) {
  return inspectYouTubeLink(text, true).link;
}

/** Keep one playable entry per ID, even if a list contains duplicates. */
function videoIds(ids) {
  if (!Array.isArray(ids)) return [];
  return [...new Set(ids.filter((id) => typeof id === "string" && VIDEO_ID.test(id) && id !== "videoseries"))];
}

/** @type {Promise<any> | null} */
let apiPromise = null;

/**
 * Loads the IFrame Player API. This is the first request to YouTube.
 * A second call does not load the API again.
 * @param {number} [timeoutMs] The time limit.
 * @returns {Promise<any>} The YT object of the API.
 */
export function loadYouTubeApi(timeoutMs = 20000) {
  if (apiPromise) return apiPromise;
  const scope = /** @type {any} */ (window);
  apiPromise = new Promise((resolve, reject) => {
    if (scope.YT && scope.YT.Player) {
      resolve(scope.YT);
      return;
    }
    const script = document.createElement("script");
    const fail = (/** @type {string} */ message) => {
      clearTimeout(timer);
      script.remove();
      apiPromise = null;
      reject(new Error(message));
    };
    const timer = setTimeout(() => fail("The YouTube API did not load in time."), timeoutMs);
    const previous = scope.onYouTubeIframeAPIReady;
    scope.onYouTubeIframeAPIReady = () => {
      clearTimeout(timer);
      if (typeof previous === "function") previous();
      resolve(scope.YT);
    };
    script.src = API_URL;
    script.async = true;
    script.onerror = () => fail("The browser could not load the YouTube API.");
    document.head.append(script);
  });
  return apiPromise;
}

/**
 * The docked YouTube player. Use YouTubeDock.create() to make one.
 */
export class YouTubeDock {
  /** @type {YTPlayer} */
  #player;
  /** @type {HTMLIFrameElement} */
  #frame;
  /** @type {DockOptions} */
  #options;
  /** @type {"idle" | "music" | "clip"} */
  #mode = "idle";
  /** @type {PlayerState} */
  #state = "unstarted";
  #volume = 100;
  /** @type {ReturnType<typeof setInterval> | undefined} */
  #fadeTimer;
  /** True when this module paused the player because the player was not in view. */
  #pausedForView = false;
  /** @type {ReturnType<typeof setInterval> | undefined} */
  #viewTimer;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  #cueTimer;
  /** @type {ReturnType<typeof setInterval> | undefined} */
  #readyTimer;
  // (VISIBILITY CHECK)
  #dialogs = new MutationObserver(() => this.#followView());
  #hostPaused = false;
  #pendingTrack = false;
  #destroyed = false;
  #ignoreEmptyStartupError = true;
  /**
   * The background music. It stays set during a clip, so that resumeMusic() can continue it.
   * @type {MusicRun | null}
   */
  #music = null;
  /**
   * The current clip. "started" is true when the clip reached the playing state.
   * @type {{ clip: Clip, onDone: (result: ClipResult) => void, started: boolean, timer: ReturnType<typeof setTimeout> | undefined } | null}
   */
  #clip = null;
  // (VISIBILITY CHECK)
  #onPageVisibility = () => this.#followView();
  /** One player per page, including the time spent waiting for the API or iframe.
   * @type {YouTubeDock | { mount: HTMLElement, cancel: () => void } | null}
   */
  static #inUse = null;

  /**
   * Do not call the constructor. Use YouTubeDock.create().
   * @param {YTPlayer} player The player of the IFrame Player API.
   * @param {HTMLIFrameElement} frame The frame of the player.
   * @param {DockOptions} options The options.
   */
  constructor(player, frame, options) {
    this.#player = player;
    this.#frame = frame;
    this.#options = options;
    this.#volume = clampVolume(options.volume ?? 100);
    // (VISIBILITY CHECK)
    document.addEventListener("visibilitychange", this.#onPageVisibility);
    this.#viewTimer = setInterval(() => this.#followView(), VIEW_CHECK_MS);
    this.#dialogs.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
  }

  /** Release only a pending player in the panel being closed, even before API load.
   * @param {HTMLElement} container The slot or its parent.
   */
  static cancelPending(container) {
    const owner = YouTubeDock.#inUse;
    if (owner && "mount" in owner && container.contains(owner.mount)) owner.cancel();
  }

  /**
   * Loads the IFrame Player API and puts the player into the page.
   * The mount element must be in view at all times, and no element may cover it.
   * @param {HTMLElement} mount The element that gets the player.
   * @param {DockOptions} [options] The options.
   * @returns {Promise<YouTubeDock>} The dock, when the player is ready.
   */
  static async create(mount, options = {}) {
    if (YouTubeDock.#inUse) throw new Error("The page has a YouTube player already.");
    const timeoutMs = options.loadTimeoutMs ?? 20000;
    return new Promise((resolve, reject) => {
      /** @type {YTPlayer | undefined} */
      let player;
      /** @type {HTMLIFrameElement | undefined} */
      let frame;
      /** @type {ReturnType<typeof setTimeout> | undefined} */
      let timer;
      /** @type {YouTubeDock | null} */
      let dock = null;
      const pending = {
        mount,
        cancel: () => fail(new DOMException("Player opening cancelled.", "AbortError")),
      };
      // A late timeout or API callback must never release a newer player.
      const fail = (/** @type {Error} */ error) => {
        if (YouTubeDock.#inUse !== pending) return;
        YouTubeDock.#inUse = null;
        clearTimeout(timer);
        try { player?.destroy(); } catch { /* Some pending players have no usable API yet. */ }
        frame?.remove();
        reject(error);
      };
      YouTubeDock.#inUse = pending;
      loadYouTubeApi(timeoutMs).then((YT) => {
        if (YouTubeDock.#inUse !== pending) return;
        frame = YouTubeDock.#createFrame(options);
        mount.append(frame);
        timer = setTimeout(() => fail(new Error("The YouTube player did not get ready in time.")), timeoutMs);
        player = new YT.Player(frame, {
          events: {
            onReady: () => {
              if (YouTubeDock.#inUse !== pending || !player || !frame) return;
              if (!mount.contains(frame)) return pending.cancel();
              clearTimeout(timer);
              dock = new YouTubeDock(player, frame, options);
              YouTubeDock.#inUse = dock;
              resolve(dock);
            },
            onStateChange: (/** @type {{ data: number }} */ event) => dock && dock.#handleState(event.data),
            onError: (/** @type {{ data: number }} */ event) => {
              if (dock) dock.#handleError(event.data);
              else fail(new Error("The YouTube player could not open."));
            },
            onAutoplayBlocked: () => dock && dock.#handleAutoplayBlocked(),
          },
        });
      }).catch(fail);
    });
  }

  /** @param {DockOptions} options The options. */
  static #createFrame(options) {
    const frame = document.createElement("iframe");
    frame.width = String(Math.max(MIN_PLAYER_SIDE, Math.round(options.width ?? DEFAULT_PLAYER_WIDTH)));
    frame.height = String(Math.max(MIN_PLAYER_SIDE, Math.round(options.height ?? DEFAULT_PLAYER_HEIGHT)));
    frame.title = "YouTube player";
    frame.allow = FRAME_ALLOW;
    frame.allowFullscreen = true;
    // YouTube must get the address of this page, or the player gives the error 153.
    frame.referrerPolicy = "strict-origin-when-cross-origin";
    frame.style.border = "0";
    frame.style.display = "block";
    const query = new URLSearchParams({ enablejsapi: "1", origin: window.location.origin, playsinline: "1" });
    frame.src = `${options.privacy ? PRIVACY_HOST : PLAYER_HOST}/embed/?${query}`;
    return frame;
  }

  // A fresh, visible player can enumerate a supplied playlist without playing it.
  // This never starts the background queue or moves through individual videos.
  async readPlaylistIds(listId, signal) {
    if (this.#mode !== "idle" || !LIST_ID.test(listId) || listIssue(listId)) return [];
    // (VISIBILITY CHECK)
    if (!this.getView().ok) throw new Error("Keep the playlist player visible and try again.");
    this.#player.cuePlaylist({ listType: "playlist", list: listId, index: 0 });
    for (let attempt = 0; attempt < 60 && !signal.aborted && !this.#destroyed; attempt++) {
      const ids = videoIds(this.#player.getPlaylist());
      if (ids.length) return ids;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    return [];
  }

  /**
   * Play one supplied video, a list of video IDs, or a playlist link.
   * @param {YouTubeLink | string | string[]} input
   * @param {{ shuffle?: boolean }} [options]
   */
  startMusic(input, { shuffle = false } = {}) {
    const link = typeof input === "string" ? parseYouTubeLink(input) : Array.isArray(input)
      ? { videoId: "", listId: "", startSeconds: 0, index: 0 } : input;
    const ids = videoIds(Array.isArray(input) ? input : [link?.videoId]);
    if (!link || (!ids.length && !link.listId) || (link.listId && (!LIST_ID.test(link.listId) || listIssue(link.listId)))) {
      this.#report({ kind: "invalid", code: null, videoId: "", message: "No usable video or playlist.", skip: true });
      return false;
    }
    // (VISIBILITY CHECK)
    if (!this.#mayStart(link.videoId || ids[0] || "")) return false;
    this.#endClip("stopped", "The music replaced the clip.");
    clearTimeout(this.#cueTimer);
    this.#music = {
      link, shuffle, order: [], queue: [], badIds: new Set(), cursor: 0, seconds: 0, cueing: false, started: false,
    };
    this.#mode = "music";
    this.#applySound();
    if (link.listId) this.#cuePlaylist();
    else this.#startQueue(ids);
    return true;
  }

  /** Continue the saved video directly, even after several question clips. */
  resumeMusic() {
    const music = this.#music;
    if (!music || this.#mode === "music") return false;
    this.#endClip("stopped", "The music replaced the clip.");
    this.#mode = "music";
    this.#hostPaused = false;
    // (VISIBILITY CHECK)
    this.#pendingTrack = !this.#mayStart(music.queue[music.cursor] || "");
    if (!this.#pendingTrack) this.#restoreTrack();
    return true;
  }

  // The quiz may have interrupted a playing track or the initial playlist
  // lookup. Neither should start until the player is visible again.
  #restoreTrack() {
    const music = this.#music;
    if (!music || this.#mode !== "music") return;
    this.#applySound();
    if (music.queue.length) this.#loadTrack(music.seconds);
    else this.#cuePlaylist();
  }

  /**
   * Plays one clip, from the start second to the end second of a video.
   * The background music stops. Call resumeMusic() after the clip to continue the music.
   * The module calls onDone one time: when the clip ends, when an error occurs, or when the time limit passes.
   * An advert before the clip uses part of the time limit.
   * When the browser stops playback, onError gets an "autoplay" error. Then the clip starts
   * after a click on the player, or it ends at the time limit.
   * The player shows the title and the channel of the video. A question must not ask for them.
   * @param {Clip} clip The video and the range.
   * @param {(result: ClipResult) => void} onDone The function to call when the clip is done.
   * @param {{ waitMs?: number | null }} [options] The time limit is the length of the clip plus waitMs.
   * Pass null when the game clock calls stopClip() and can pause indefinitely.
   */
  playClip(clip, onDone, { waitMs = 60000 } = {}) {
    const fail = (/** @type {MusicError} */ error) => {
      this.#report(error);
      onDone({ ok: false, videoId: clip.videoId, seconds: 0, error });
    };
    const length = clip.endSeconds - clip.startSeconds;
    if (!VIDEO_ID.test(clip.videoId) || !Number.isFinite(clip.startSeconds) || !Number.isFinite(clip.endSeconds)
        || clip.startSeconds < 0 || length <= 0) {
      fail({ kind: "invalid", code: null, videoId: clip.videoId, message: "The clip range is not valid.", skip: true });
      return;
    }
    // (VISIBILITY CHECK)
    const view = this.getView();
    if (!view.ok) {
      fail({ kind: "hidden", code: null, videoId: clip.videoId, message: view.reason, skip: false });
      return;
    }
    this.#endClip("stopped", "A new clip replaced the clip.");
    clearTimeout(this.#cueTimer);
    if (this.#music) {
      // Keep the place in the music, so that resumeMusic() can continue there.
      const music = this.#music;
      if (this.#mode === "music" && music.started && this.#videoId() === music.queue[music.cursor]) {
        music.seconds = this.#player.getCurrentTime() || 0;
      }
      this.#music.cueing = false;
    }
    this.#mode = "clip";
    this.#state = "unstarted";
    const timer = waitMs === null ? undefined : setTimeout(() => {
      try { this.#player.pauseVideo(); } catch { /* A stalled iframe can lose its API. */ }
      this.#endClip("timeout", "The clip did not end in time.");
    }, length * 1000 + waitMs);
    this.#clip = { clip, onDone, started: false, timer };
    this.#applySound();
    this.#player.loadVideoById({ videoId: clip.videoId, startSeconds: clip.startSeconds, endSeconds: clip.endSeconds });
  }

  /** Stop at the phase boundary, retaining the background track and its place. */
  stopClip() {
    if (this.#mode !== "clip") return;
    this.#pausedForView = false;
    this.#endClip("stopped", "The game stopped the clip.");
    this.#player.stopVideo();
  }

  /** Pauses the music or the clip. */
  pause() {
    this.#hostPaused = true;
    this.#pausedForView = false;
    this.#player.pauseVideo();
  }

  /**
   * Continues the music or the clip after pause().
   * @returns {boolean} False when playback did not start.
   */
  play() {
    // (VISIBILITY CHECK)
    if (this.#mode === "idle" || !this.#mayStart(this.#videoId())) return false;
    this.#hostPaused = false;
    this.#pausedForView = false;
    if (this.#pendingTrack && this.#music) this.#restoreTrack();
    else this.#player.playVideo();
    return true;
  }

  next() {
    return this.#move(1);
  }

  prev() {
    return this.#move(-1);
  }

  /** Keep the current track and position when the host changes the order. */
  setShuffle(on) {
    const music = this.#music;
    if (!music) return false;
    if (music.shuffle === Boolean(on)) return true;
    music.shuffle = Boolean(on);
    if (!music.queue.length) return true;
    const id = music.queue[music.cursor];
    music.queue = music.shuffle
      ? [id, ...shuffled(music.queue.filter((item) => item !== id), Math.random)]
      : music.order.filter((item) => !music.badIds.has(item));
    music.cursor = music.queue.indexOf(id);
    return true;
  }

  /** Metadata is optional and may arrive after the first state change. */
  getTrackInfo() {
    const music = this.#mode === "music" ? this.#music : null;
    const data = this.#player.getVideoData?.();
    return {
      videoId: this.#videoId(),
      title: data?.title || "",
      author: data?.author || "",
      duration: this.#player.getDuration?.() || 0,
      index: music?.queue.length ? music.cursor : -1,
      count: music?.queue.length || 0,
      shuffle: music?.shuffle || false,
    };
  }

  /** Stops the music or the clip. The player stays in view. */
  stop() {
    this.#endClip("stopped", "The game stopped the clip.");
    clearTimeout(this.#cueTimer);
    this.#music = null;
    this.#mode = "idle";
    this.#pendingTrack = false;
    this.#pausedForView = false;
    this.#player.stopVideo();
  }

  /**
   * Sets the volume. Use it to lower the music while a voice speaks, and to raise the music again.
   * @param {number} volume The volume, from 0 to 100.
   * @param {number} [fadeMs] The time for a gradual change. The default is 0, which changes the volume immediately.
   */
  setVolume(volume, fadeMs = 0) {
    const target = clampVolume(volume);
    clearInterval(this.#fadeTimer);
    if (fadeMs <= 0) {
      this.#volume = target;
      this.#player.setVolume(target);
      return;
    }
    const first = this.#volume;
    const start = performance.now();
    this.#fadeTimer = setInterval(() => {
      const part = Math.min(1, (performance.now() - start) / fadeMs);
      this.#volume = Math.round(first + (target - first) * part);
      this.#player.setVolume(this.#volume);
      if (part >= 1) clearInterval(this.#fadeTimer);
    }, 50);
  }

  /**
   * Tells the state of the player.
   * @returns {DockStatus} The status.
   */
  getStatus() {
    const music = this.#mode === "music" ? this.#music : null;
    const list = music && (music.link.listId || music.queue.length > 1) ? music : null;
    return {
      mode: this.#mode,
      state: this.#state,
      volume: this.#player.getVolume(),
      muted: this.#player.isMuted(),
      videoId: this.#videoId(),
      seconds: this.#player.getCurrentTime() || 0,
      listIndex: list?.queue.length ? list.cursor : -1,
      listLength: list?.queue.length || 0,
    };
  }

  // (VISIBILITY CHECK)
  /**
   * Examines if the player may start playback: the page is in view, the player is large enough,
   * more than half of the player is in the window, and no element covers the player.
   * @returns {DockView} The result.
   */
  getView() {
    // (VISIBILITY CHECK)
    if (document.visibilityState !== "visible") return { ok: false, reason: "The page is hidden." };
    const box = this.#frame.getBoundingClientRect();
    // (VISIBILITY CHECK)
    // The compact host dock scales the whole frame. Check the layout viewport
    // here and use the visible, rendered bounds for all hit tests below.
    if (this.#frame.clientWidth < MIN_PLAYER_SIDE || this.#frame.clientHeight < MIN_PLAYER_SIDE) {
      return { ok: false, reason: "The player viewport is too small." };
    }
    // (VISIBILITY CHECK)
    const shownWidth = Math.min(box.right, window.innerWidth) - Math.max(box.left, 0);
    const shownHeight = Math.min(box.bottom, window.innerHeight) - Math.max(box.top, 0);
    if (shownWidth <= 0 || shownHeight <= 0 || shownWidth * shownHeight <= (box.width * box.height) / 2) {
      return { ok: false, reason: "Less than half of the player is in the window." };
    }
    // (VISIBILITY CHECK)
    if (typeof this.#frame.checkVisibility === "function" && !this.#frame.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
      return { ok: false, reason: "A style hides the player." };
    }
    // (VISIBILITY CHECK)
    // An element in front of the player is against the policy. Examine the middle and the four corners.
    const inset = Math.min(4, box.width / 4, box.height / 4);
    const points = [
      [box.left + box.width / 2, box.top + box.height / 2],
      [box.left + inset, box.top + inset],
      [box.right - inset, box.top + inset],
      [box.left + inset, box.bottom - inset],
      [box.right - inset, box.bottom - inset],
    ];
    for (const [x, y] of points) {
      if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) continue;
      if (document.elementFromPoint(x, y) !== this.#frame) return { ok: false, reason: "An element covers the player." };
    }
    return { ok: true, reason: "" };
  }

  /** Removes the player from the page. The dock cannot be used after this call. */
  destroy() {
    if (this.#destroyed) return;
    this.#destroyed = true;
    document.removeEventListener("visibilitychange", this.#onPageVisibility);
    clearInterval(this.#viewTimer);
    this.#dialogs.disconnect();
    clearInterval(this.#fadeTimer);
    clearTimeout(this.#cueTimer);
    try {
      this.#endClip("stopped", "The game removed the player.");
    } finally {
      this.#music = null;
      this.#mode = "idle";
      try { this.#player.destroy(); } catch { /* The iframe may already be gone. */ }
      this.#frame.remove();
      if (YouTubeDock.#inUse === this) YouTubeDock.#inUse = null;
    }
  }

  /**
   * Handles a state change of the player.
   * @param {number} code The state code from the API.
   */
  #handleState(code) {
    if (this.#destroyed) return;
    const state = STATES[code];
    if (!state) return;
    this.#ignoreEmptyStartupError = false;
    this.#state = state;
    if (this.#mode === "clip" && this.#clip) this.#followClip(state);
    else if (this.#mode === "music" && this.#music) this.#followMusic(state);
    if (!this.#destroyed && this.#options.onState) this.#options.onState(this.getStatus());
  }

  /**
   * Handles an error of the player.
   * @param {number} code The error code from the API.
   */
  #handleError(code) {
    if (this.#destroyed) return;
    // Ignore at most one startup error 2 emitted by the initial empty /embed/ iframe before any video loads.
    if (code === 2 && this.#ignoreEmptyStartupError) {
      let currentId = "";
      try { currentId = this.#videoId(); } catch { /* Metadata unavailable. */ }
      if (!currentId) {
        this.#ignoreEmptyStartupError = false;
        return;
      }
    }
    this.#ignoreEmptyStartupError = false;
    const [kind, message] = ERRORS[code] || ["unknown", `YouTube gave the error code ${code}.`];
    /** @type {MusicError} */
    const error = { kind, code, videoId: this.#clip?.clip.videoId ?? this.#videoId(),
      message, skip: Boolean(ERRORS[code]) && kind !== "identity" };
    if (this.#mode === "clip" && this.#clip) {
      this.#endClip(error);
      return;
    }
    const music = this.#mode === "music" ? this.#music : null;
    if (music?.queue.length) error.videoId = music.queue[music.cursor];
    this.#report(error);
    if (!music || music !== this.#music || this.#mode !== "music") return;
    // A playlist can expose its IDs even when the first entry cannot be cued.
    if (music.cueing && error.skip && this.#capturePlaylist()) return;
    if (error.skip && music.queue.length) {
      music.badIds.add(error.videoId);
      music.queue.splice(music.cursor, 1);
      if (music.queue.length) {
        music.cursor %= music.queue.length;
        this.#loadTrack(0);
        return;
      }
    }
    this.stop();
    this.#report({ kind: "stopped", code: null, videoId: error.videoId, message: "No playable videos remain.", skip: false });
  }

  /** Handles the event that the browser does not permit playback. */
  #handleAutoplayBlocked() {
    if (this.#destroyed) return;
    const videoId = this.#clip ? this.#clip.clip.videoId : this.#videoId();
    this.#report({ kind: "autoplay", code: null, videoId, message: "The browser stopped playback. Click on the page or on the player.", skip: false });
  }

  /** A playing event can precede the requested ID or position. Poll until both agree. */
  #followClip(state) {
    if (state === "playing" && !this.#clip?.started) {
      this.#readyTimer ??= setInterval(() => this.#checkReady(), 200);
      this.#checkReady();
    } else if (state === "ended" && this.#clip) {
      if (this.#clip.started) return this.#endClip(null);
      // An ad or the previous track can also send "ended" while loading.
      const { videoId, startSeconds } = this.#clip.clip;
      if (this.#videoId() === videoId && this.#pastEnd(startSeconds)) {
        this.#endClip({ kind: "invalid", code: null, videoId, skip: true,
          message: "This video ends before the requested clip starts." });
      }
    }
  }

  /** Zero is the API's "not loaded yet" duration. @param {number} startSeconds */
  #pastEnd(startSeconds) {
    const duration = this.#player.getDuration?.() ?? 0;
    return duration > 0 && startSeconds >= duration;
  }

  #checkReady() {
    const current = this.#clip;
    if (!current || current.started || this.#state !== "playing" || this.#hostPaused || this.#pausedForView) return;
    const { videoId, startSeconds } = current.clip;
    const seconds = this.#player.getCurrentTime();
    // (VISIBILITY CHECK)
    if (this.#videoId() !== videoId || !Number.isFinite(seconds)
        || this.#pastEnd(startSeconds)
        || seconds < Math.max(0, startSeconds - 2) || !this.getView().ok) return;
    current.started = true;
    clearInterval(this.#readyTimer);
    this.#readyTimer = undefined;
    this.#options.onClipReady?.({ videoId, seconds });
  }

  #followMusic(state) {
    const music = this.#music;
    if (!music) return;
    if (music.cueing) {
      if (state === "cued") this.#capturePlaylist();
      return;
    }
    if (state === "playing") music.started = true;
    if (state === "ended" && music.started) this.#move(1, true);
  }

  /**
   * Ends the current clip and calls its onDone function.
   * @param {MusicError | MusicErrorKind | null} cause The error, the cause of an error of this module, or null for a correct end.
   * @param {string} [message] The sentence for an error of this module.
   */
  #endClip(cause, message = "") {
    const current = this.#clip;
    if (!current) return;
    this.#clip = null;
    clearTimeout(current.timer);
    clearInterval(this.#readyTimer);
    this.#readyTimer = undefined;
    this.#pausedForView = false;
    if (this.#mode === "clip") this.#mode = "idle";
    const videoId = current.clip.videoId;
    /** @type {MusicError | null} */
    const error = typeof cause === "string" ? { kind: cause, code: null, videoId, message, skip: false } : cause;
    let seconds = 0;
    try { seconds = this.#player.getCurrentTime() || 0; } catch { /* No clock during load or teardown. */ }
    if (error) this.#report(error);
    current.onDone({ ok: !error, videoId, seconds, error });
  }

  /** Use the native playlist only to obtain the IDs. No extra API or playlist requests. */
  #cuePlaylist() {
    const music = this.#music;
    if (!music) return;
    music.cueing = true;
    this.#state = "unstarted";
    this.#cueTimer = setTimeout(() => {
      if (this.#music !== music || !music.cueing || this.#capturePlaylist()) return;
      this.stop();
      this.#report({ kind: "timeout", code: null, videoId: "", message: "The playlist did not load.", skip: false });
    }, this.#options.cueTimeoutMs ?? 4000);
    this.#player.cuePlaylist({ listType: "playlist", list: music.link.listId, index: music.link.index || 0 });
  }

  #capturePlaylist() {
    const ids = videoIds(this.#player.getPlaylist() || []);
    if (!ids.length) return false;
    clearTimeout(this.#cueTimer);
    this.#startQueue(ids);
    return true;
  }

  #startQueue(ids) {
    const music = this.#music;
    if (!music) return;
    music.cueing = false;
    music.order = ids;
    const { videoId, index, startSeconds } = music.link;
    const first = ids.includes(videoId) ? videoId : index > 0 ? ids[index] : null;
    music.queue = music.shuffle ? shuffled(ids, Math.random) : ids.slice();
    if (music.shuffle && first) {
      music.queue.splice(music.queue.indexOf(first), 1);
      music.queue.unshift(first);
    }
    music.cursor = first ? music.queue.indexOf(first) : 0;
    this.#loadTrack(videoId && videoId !== music.queue[music.cursor] ? 0 : startSeconds || 0);
  }

  #move(direction, automatic = false) {
    const music = this.#music;
    if (!music || this.#mode !== "music" || !music.queue.length) return false;
    const count = music.queue.length;
    if (!automatic && count === 1 && !music.link.listId && music.order.length === 1) return false;
    const last = music.queue[music.cursor];
    music.cursor = (music.cursor + direction + count) % count;
    if (direction > 0 && music.cursor === 0 && music.shuffle && count > 1) {
      music.queue = shuffled(music.queue, Math.random);
      if (music.queue[0] === last) music.queue.push(music.queue.shift());
    }
    this.#loadTrack(music.order.length === 1 ? music.link.startSeconds || 0 : 0);
    return true;
  }

  #loadTrack(seconds) {
    const music = this.#music;
    if (!music) return;
    music.started = false;
    music.seconds = seconds;
    // (VISIBILITY CHECK)
    this.#pendingTrack = this.#hostPaused || !this.#mayStart(music.queue[music.cursor]);
    if (this.#pendingTrack) return;
    this.#pausedForView = false;
    this.#state = "unstarted";
    this.#player.loadVideoById({ videoId: music.queue[music.cursor], startSeconds: seconds });
  }

  /** Removes a mute and applies the volume of this module before playback starts. */
  #applySound() {
    this.#hostPaused = false;
    this.#pendingTrack = false;
    this.#pausedForView = false;
    this.#player.setVolume(this.#volume);
    this.#player.unMute();
  }

  // (VISIBILITY CHECK)
  /**
   * Examines the view before playback starts, and reports an error when playback is not permitted.
   * @param {string} videoId The id of the video for the error.
   * @returns {boolean} True when playback may start.
   */
  #mayStart(videoId) {
    const view = this.getView();
    if (!view.ok) this.#report({ kind: "hidden", code: null, videoId, message: view.reason, skip: false });
    return view.ok;
  }

  // (VISIBILITY CHECK)
  /**
   * Pauses playback while the player is not in view, and continues it when the player is in view again.
   * The module calls this function at regular intervals, and when the page becomes hidden or shown.
   */
  #followView() {
    const view = this.getView();
    if (view.ok) {
      if (this.#hostPaused) return;
      if (this.#pendingTrack && this.#music) {
        this.#restoreTrack();
        return;
      }
      if (!this.#pausedForView || this.#mode === "idle") return;
      this.#pausedForView = false;
      this.#player.playVideo();
    } else if (!this.#pausedForView && (this.#state === "playing" || this.#state === "buffering")) {
      this.#pausedForView = true;
      this.#player.pauseVideo();
      this.#report({ kind: "hidden", code: null, videoId: this.#videoId(), message: view.reason, skip: false });
    }
  }

  /**
   * Finds the id of the current video.
   * @returns {string} The id, or "".
   */
  #videoId() {
    const id = this.#player.getVideoData?.()?.video_id;
    if (id) return id;
    const link = parseYouTubeLink(this.#player.getVideoUrl?.() || "");
    return link ? link.videoId : "";
  }

  /** @param {MusicError} error The error to give to the game. */
  #report(error) {
    // Suppress pauses behind a modal, but let a preview inside it explain why it cannot play.
    if (error.kind === "hidden" && document.querySelector("dialog:modal") && !this.#frame.closest("dialog:modal")) return;
    if (this.#options.onError) this.#options.onError(error);
  }
}

/**
 * @param {number} volume A number.
 * @returns {number} The number as a volume from 0 to 100.
 */
function clampVolume(volume) {
  return Math.max(0, Math.min(100, Math.round(Number(volume) || 0)));
}
