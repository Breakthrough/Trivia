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
 * - The module uses only the documented functions of the IFrame Player API.
 *
 * The module makes no request to YouTube before YouTubeDock.create() runs.
 * Call YouTubeDock.create() only after the host turns music on.
 * The browser permits sound only after a click or a key press on the page.
 */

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

/** The module examines at this interval if the player is in view. */
const VIEW_CHECK_MS = 1000;

/** The module tries to load a playlist at this many positions before it stops the music. */
const CUE_TRIES = 3;

/** These are the same permissions as in the embed code that YouTube gives. */
const FRAME_ALLOW = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const LIST_ID = /^[A-Za-z0-9_-]{12,64}$/;
/** A mix list and the private lists of a user do not play in an embedded player. */
const PERSONAL_LIST = /^(RD|LL|WL)/;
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
 * @property {boolean} [privacy] True to use the privacy mode of YouTube (youtube-nocookie.com). The default is true.
 * @property {number} [volume] The first volume, from 0 to 100. The default is 100.
 * @property {number} [loadTimeoutMs] The time limit to load the API and the player. The default is 20000.
 * @property {number} [maxSkips] The module stops the music after this many videos in sequence cannot play. The default is 5.
 * @property {number} [cueTimeoutMs] The time limit for a playlist to get ready. The default is 4000.
 *   After this time the module loads the playlist at the next position. After three positions it stops the music
 *   and reports a "timeout" error.
 * @property {(status: DockStatus) => void} [onState] The module calls this after each change of the player state.
 * @property {(error: MusicError) => void} [onError] The module calls this for each error.
 */

/**
 * A place in the background music.
 * @typedef {Object} MusicPlace
 * @property {string} videoId The id of the video.
 * @property {number} index The position of the video in the playlist, from 0. It is 0 for one video alone.
 * @property {number} seconds The time in the video.
 */

/**
 * The data of the background music.
 * @typedef {Object} MusicRun
 * @property {YouTubeLink} link The playlist or the video.
 * @property {boolean} shuffle True when the playlist plays in a random sequence.
 * @property {string[]} order The video ids of the playlist in the sequence of the playlist owner.
 * @property {boolean} cueing True while the module waits for the player to load the playlist.
 * @property {number} cueIndex The position at which the module loads the playlist.
 * @property {number} goodIndex A position at which the playlist loaded before, or -1.
 * @property {number} tries The number of positions that the module tried in this load.
 * @property {MusicPlace | null} target The place to continue at after a clip, or null for a new start.
 * @property {MusicPlace | null} seek The module goes to this place when the video of the place starts to play.
 * @property {boolean} shuffleLater True when the random sequence must start after the first video plays.
 * @property {boolean} started True when the current video reached the playing state.
 * @property {number} skips The number of videos in sequence that did not play.
 * @property {{ videoId: string, seconds: number } | null} position The place where the music stopped for a clip.
 */

/**
 * The part of the IFrame Player API that this module uses.
 * @typedef {Object} YTPlayer
 * @property {(options: Object) => void} loadVideoById
 * @property {(options: Object) => void} cuePlaylist
 * @property {() => void} playVideo
 * @property {() => void} pauseVideo
 * @property {() => void} stopVideo
 * @property {() => void} nextVideo
 * @property {(index: number) => void} playVideoAt
 * @property {(seconds: number, allowSeekAhead: boolean) => void} seekTo
 * @property {(loop: boolean) => void} setLoop
 * @property {(shuffle: boolean) => void} setShuffle
 * @property {(volume: number) => void} setVolume
 * @property {() => number} getVolume
 * @property {() => void} unMute
 * @property {() => boolean} isMuted
 * @property {() => number} getCurrentTime
 * @property {() => string} getVideoUrl
 * @property {() => string[] | null} getPlaylist
 * @property {() => number} getPlaylistIndex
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
  return Number(parts[1] || 0) * 3600 + Number(parts[2] || 0) * 60 + Number(parts[3] || 0);
}

/**
 * Finds the video id and the playlist id in a link that a person pasted.
 * The function accepts a link to a video, a short link, an embed link, a playlist link and an id alone.
 * @param {string} text The pasted text.
 * @returns {YouTubeLink | null} The ids, or null when the text has no YouTube id.
 */
export function parseYouTubeLink(text) {
  const input = String(text || "").trim();
  if (VIDEO_ID.test(input)) return { videoId: input, listId: "", startSeconds: 0, index: 0 };
  if (LIST_ID.test(input)) return PERSONAL_LIST.test(input) ? null : { videoId: "", listId: input, startSeconds: 0, index: 0 };

  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : "https://" + input);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase().replace(/^(www|m|music)\./, "");

  let videoId = "";
  if (host === "youtu.be") {
    videoId = url.pathname.split("/")[1] || "";
  } else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    const path = VIDEO_PATH.exec(url.pathname);
    videoId = path ? path[1] : url.searchParams.get("v") || "";
  } else {
    return null;
  }
  // The embed address of a playlist has "videoseries" in the place of the video id.
  if (!VIDEO_ID.test(videoId) || videoId === "videoseries") videoId = "";

  let listId = url.searchParams.get("list") || "";
  if (!LIST_ID.test(listId) || PERSONAL_LIST.test(listId)) listId = "";
  if (!videoId && !listId) return null;

  const position = Number(url.searchParams.get("index"));
  return {
    videoId,
    listId,
    startSeconds: readTime(url.searchParams.get("t") || url.searchParams.get("start")),
    index: Number.isInteger(position) && position > 0 ? position - 1 : 0,
  };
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
  #onPageVisibility = () => this.#followView();
  /** True while the page has a player. The policy permits one player that starts playback by itself. */
  static #inUse = false;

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
    document.addEventListener("visibilitychange", this.#onPageVisibility);
    this.#viewTimer = setInterval(() => this.#followView(), VIEW_CHECK_MS);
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
    YouTubeDock.#inUse = true;
    try {
      return await YouTubeDock.#build(mount, options);
    } catch (error) {
      YouTubeDock.#inUse = false;
      throw error;
    }
  }

  /**
   * Does the work of create().
   * @param {HTMLElement} mount The element that gets the player.
   * @param {DockOptions} options The options.
   * @returns {Promise<YouTubeDock>} The dock, when the player is ready.
   */
  static async #build(mount, options) {
    const timeoutMs = options.loadTimeoutMs ?? 20000;
    const YT = await loadYouTubeApi(timeoutMs);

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
    frame.src = `${options.privacy === false ? PLAYER_HOST : PRIVACY_HOST}/embed/?${query}`;
    mount.append(frame);

    return new Promise((resolve, reject) => {
      /** @type {YouTubeDock | null} */
      let dock = null;
      const timer = setTimeout(() => {
        frame.remove();
        reject(new Error("The YouTube player did not get ready in time."));
      }, timeoutMs);
      const player = new YT.Player(frame, {
        events: {
          onReady: () => {
            clearTimeout(timer);
            dock = new YouTubeDock(player, frame, options);
            resolve(dock);
          },
          onStateChange: (/** @type {{ data: number }} */ event) => dock && dock.#handleState(event.data),
          onError: (/** @type {{ data: number }} */ event) => dock && dock.#handleError(event.data),
          onAutoplayBlocked: () => dock && dock.#handleAutoplayBlocked(),
        },
      });
    });
  }

  /**
   * Starts the background music. The music continues until stop() or playClip().
   * A playlist starts again after its last video. One video alone also starts again.
   * The player loads no more than the first 200 videos of a playlist.
   * The player cannot load a playlist at the position of a YouTube Short. Then the module starts with a later video.
   * @param {YouTubeLink} link The playlist or the video. The playlist has priority.
   *   A link to one video of a playlist starts the playlist with that video.
   * @param {{ shuffle?: boolean }} [options] Set shuffle to play the playlist in a random sequence.
   * @returns {boolean} False when playback did not start. Then onError tells the cause.
   */
  startMusic(link, { shuffle = false } = {}) {
    if (!link.listId && !link.videoId) {
      this.#report({ kind: "invalid", code: null, videoId: "", message: "The link has no video and no playlist.", skip: true });
      return false;
    }
    if (!this.#mayStart(link.videoId)) return false;
    this.#endClip("stopped", "The music replaced the clip.");
    this.#music = {
      link, shuffle, order: [], cueing: false, cueIndex: 0, goodIndex: -1, tries: 0,
      target: null, seek: null, shuffleLater: false, started: false, skips: 0, position: null,
    };
    this.#loadMusic(null);
    return true;
  }

  /**
   * Continues the background music after a clip, from the place where the music stopped.
   * @returns {boolean} False when there is no music to continue, or when playback did not start.
   */
  resumeMusic() {
    const music = this.#music;
    if (!music || this.#mode === "music" || !this.#mayStart(music.link.videoId)) return false;
    this.#endClip("stopped", "The music replaced the clip.");
    const position = music.position;
    const index = !position ? -1 : music.link.listId ? music.order.indexOf(position.videoId) : 0;
    // A video that is not in the playlist any more has no place. Then the music starts as new.
    this.#loadMusic(position && index >= 0 ? { videoId: position.videoId, index, seconds: position.seconds } : null);
    return true;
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
    if (!(clip.startSeconds >= 0) || !(length > 0)) {
      fail({ kind: "invalid", code: null, videoId: clip.videoId, message: "The clip range is not valid.", skip: true });
      return;
    }
    const view = this.getView();
    if (!view.ok) {
      fail({ kind: "hidden", code: null, videoId: clip.videoId, message: view.reason, skip: false });
      return;
    }
    this.#endClip("stopped", "A new clip replaced the clip.");
    clearTimeout(this.#cueTimer);
    if (this.#music) {
      // Keep the place in the music, so that resumeMusic() can continue there.
      if (this.#mode === "music") this.#music.position = { videoId: this.#videoId(), seconds: this.#player.getCurrentTime() || 0 };
      this.#music.cueing = false;
    }
    this.#mode = "clip";
    const timer = waitMs === null ? undefined : setTimeout(() => {
      this.#player.pauseVideo();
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
    this.#pausedForView = false;
    this.#player.pauseVideo();
  }

  /**
   * Continues the music or the clip after pause().
   * @returns {boolean} False when playback did not start.
   */
  play() {
    if (this.#mode === "idle" || !this.#mayStart(this.#videoId())) return false;
    this.#player.playVideo();
    return true;
  }

  /**
   * Goes to the next video of the playlist.
   * @returns {boolean} False when the music is not a playlist.
   */
  next() {
    if (this.#mode !== "music" || !this.#music || !this.#music.link.listId) return false;
    this.#music.seek = null;
    this.#player.nextVideo();
    return true;
  }

  /** Stops the music or the clip. The player stays in view. */
  stop() {
    this.#endClip("stopped", "The game stopped the clip.");
    clearTimeout(this.#cueTimer);
    this.#music = null;
    this.#mode = "idle";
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
    const list = this.#player.getPlaylist();
    return {
      mode: this.#mode,
      state: this.#state,
      volume: this.#player.getVolume(),
      muted: this.#player.isMuted(),
      videoId: this.#videoId(),
      seconds: this.#player.getCurrentTime() || 0,
      listIndex: list ? this.#player.getPlaylistIndex() : -1,
      listLength: list ? list.length : 0,
    };
  }

  /**
   * Examines if the player may start playback: the page is in view, the player is large enough,
   * more than half of the player is in the window, and no element covers the player.
   * @returns {DockView} The result.
   */
  getView() {
    if (document.visibilityState !== "visible") return { ok: false, reason: "The page is hidden." };
    const box = this.#frame.getBoundingClientRect();
    if (box.width < MIN_PLAYER_SIDE || box.height < MIN_PLAYER_SIDE) {
      return { ok: false, reason: `The player is ${Math.round(box.width)} by ${Math.round(box.height)} pixels. The minimum is ${MIN_PLAYER_SIDE} by ${MIN_PLAYER_SIDE}.` };
    }
    const shownWidth = Math.min(box.right, window.innerWidth) - Math.max(box.left, 0);
    const shownHeight = Math.min(box.bottom, window.innerHeight) - Math.max(box.top, 0);
    if (shownWidth <= 0 || shownHeight <= 0 || shownWidth * shownHeight <= (box.width * box.height) / 2) {
      return { ok: false, reason: "Less than half of the player is in the window." };
    }
    if (typeof this.#frame.checkVisibility === "function" && !this.#frame.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
      return { ok: false, reason: "A style hides the player." };
    }
    // An element in front of the player is against the policy. Examine the middle and the four corners.
    const inset = 4;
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
    document.removeEventListener("visibilitychange", this.#onPageVisibility);
    clearInterval(this.#viewTimer);
    clearInterval(this.#fadeTimer);
    clearTimeout(this.#cueTimer);
    this.#endClip("stopped", "The game removed the player.");
    this.#music = null;
    this.#mode = "idle";
    this.#player.destroy();
    this.#frame.remove();
    YouTubeDock.#inUse = false;
  }

  /**
   * Handles a state change of the player.
   * @param {number} code The state code from the API.
   */
  #handleState(code) {
    const state = STATES[code];
    if (!state) return;
    this.#state = state;
    if (this.#mode === "clip" && this.#clip) this.#followClip(state);
    else if (this.#mode === "music" && this.#music) this.#followMusic(state);
    if (this.#options.onState) this.#options.onState(this.getStatus());
  }

  /**
   * Handles an error of the player.
   * @param {number} code The error code from the API.
   */
  #handleError(code) {
    const [kind, message] = ERRORS[code] || ["unknown", `YouTube gave the error code ${code}.`];
    /** @type {MusicError} */
    const error = { kind, code, videoId: this.#videoId(), message, skip: kind !== "identity" };
    if (this.#mode === "clip" && this.#clip) {
      error.videoId = this.#clip.clip.videoId;
      this.#endClip(error);
      return;
    }
    this.#report(error);
    const music = this.#music;
    if (this.#mode !== "music" || !music || !error.skip) return;
    music.seek = null;
    music.skips += 1;
    if (music.link.listId && music.skips < (this.#options.maxSkips ?? 5)) {
      this.#player.nextVideo();
    } else {
      this.stop();
      this.#report({ kind: "stopped", code: null, videoId: error.videoId, message: "The music stopped, because its videos cannot play.", skip: false });
    }
  }

  /** Handles the event that the browser does not permit playback. */
  #handleAutoplayBlocked() {
    const videoId = this.#clip ? this.#clip.clip.videoId : this.#videoId();
    this.#report({ kind: "autoplay", code: null, videoId, message: "The browser stopped playback. Click on the page or on the player.", skip: false });
  }

  /**
   * Follows the player states during a clip.
   * After a load, the player can repeat the "ended" state or the "paused" state of the last video.
   * Thus the module accepts the end only after the clip reached the playing state.
   * @param {PlayerState} state The new state.
   */
  #followClip(state) {
    const current = /** @type {NonNullable<typeof this.#clip>} */ (this.#clip);
    if (state === "playing") current.started = true;
    else if (state === "ended" && current.started) this.#endClip(null);
  }

  /**
   * Follows the player states during the background music.
   * @param {PlayerState} state The new state.
   */
  #followMusic(state) {
    const music = /** @type {NonNullable<typeof this.#music>} */ (this.#music);
    if (state === "cued" && music.link.listId) {
      // The playlist is ready, and it is in the sequence of its owner. Keep the sequence for resumeMusic().
      // After a load at a second position, the player can give the "cued" state two times. Each one starts the music.
      music.cueing = false;
      clearTimeout(this.#cueTimer);
      music.goodIndex = music.cueIndex;
      const list = this.#player.getPlaylist();
      if (list && list.length) music.order = list;
      this.#player.setLoop(true);
      const target = music.target;
      // A link to one video of a playlist starts with that video.
      const linked = music.link.index === 0 ? music.order.indexOf(music.link.videoId) : -1;
      if (target) {
        // The music continues after a clip. The random sequence starts later, because it changes the positions.
        this.#player.setShuffle(false);
        music.shuffleLater = music.shuffle;
        if (target.index === music.cueIndex) {
          this.#player.playVideoAt(music.cueIndex);
        } else {
          music.seek = target;
          this.#player.playVideoAt(target.index);
        }
      } else if (music.shuffle) {
        // A random sequence starts with its first video.
        this.#player.setShuffle(true);
        this.#player.playVideoAt(0);
      } else {
        this.#player.setShuffle(false);
        if (linked > 0 && linked !== music.cueIndex) this.#player.playVideoAt(linked);
        else this.#player.playVideoAt(music.cueIndex);
      }
    } else if (state === "playing") {
      music.started = true;
      music.skips = 0;
      const seek = music.seek;
      if (seek && this.#videoId() === seek.videoId) {
        music.seek = null;
        if (seek.seconds >= 1) this.#player.seekTo(seek.seconds, true);
      }
      if (music.shuffleLater && !music.seek) {
        // The player keeps the current video and puts the other videos into a random sequence.
        music.shuffleLater = false;
        this.#player.setShuffle(true);
      }
    } else if (state === "ended" && music.started && !music.link.listId) {
      // One video alone has no loop setting. Start the video again.
      // After a load, the player can repeat the "ended" state of the last video. "started" prevents a wrong start.
      music.started = false;
      this.#player.seekTo(music.link.startSeconds, true);
      this.#player.playVideo();
    }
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
    if (this.#mode === "clip") this.#mode = "idle";
    const videoId = current.clip.videoId;
    /** @type {MusicError | null} */
    const error = typeof cause === "string" ? { kind: cause, code: null, videoId, message, skip: false } : cause;
    if (error) this.#report(error);
    current.onDone({ ok: !error, videoId, seconds: this.#player.getCurrentTime() || 0, error });
  }

  /**
   * Loads the background music into the player and starts it.
   * @param {MusicPlace | null} target The place to continue at after a clip, or null for a new start.
   */
  #loadMusic(target) {
    const music = /** @type {NonNullable<typeof this.#music>} */ (this.#music);
    this.#mode = "music";
    music.position = null;
    music.started = false;
    music.cueing = false;
    music.target = target;
    music.seek = null;
    music.shuffleLater = false;
    music.tries = 0;
    clearTimeout(this.#cueTimer);
    this.#applySound();
    if (music.link.listId) {
      // Use a position at which the playlist loaded before. The position of the target can have a YouTube Short.
      this.#cuePlaylist(music.goodIndex >= 0 ? music.goodIndex : music.link.index);
    } else {
      this.#player.loadVideoById({ videoId: music.link.videoId, startSeconds: target ? target.seconds : music.link.startSeconds });
    }
  }

  /**
   * Loads the playlist of the background music at one position. The music starts when the player gives the "cued" state.
   * In tests, the player did not load a playlist at the position of a YouTube Short. It gave no state and no error.
   * Thus the module tries the next position after a time limit.
   * @param {number} index The position in the playlist, from 0.
   */
  #cuePlaylist(index) {
    const music = /** @type {NonNullable<typeof this.#music>} */ (this.#music);
    const target = music.target;
    music.cueing = true;
    music.cueIndex = index;
    music.tries += 1;
    // The start time applies only when the video at this position is the first video to play.
    let seconds = 0;
    if (target && target.index === index) seconds = target.seconds;
    else if (!target && index === music.link.index) seconds = music.link.startSeconds;
    this.#player.cuePlaylist({ listType: "playlist", list: music.link.listId, index, startSeconds: seconds });
    clearTimeout(this.#cueTimer);
    this.#cueTimer = setTimeout(() => {
      if (this.#music !== music || !music.cueing) return;
      if (music.tries < CUE_TRIES) {
        this.#cuePlaylist(music.order.length ? (index + 1) % music.order.length : index + 1);
        return;
      }
      this.stop();
      this.#report({ kind: "timeout", code: null, videoId: "", message: "The playlist did not load. The music stopped.", skip: false });
    }, this.#options.cueTimeoutMs ?? 4000);
  }

  /** Removes a mute and applies the volume of this module before playback starts. */
  #applySound() {
    this.#pausedForView = false;
    this.#player.unMute();
    this.#player.setVolume(this.#volume);
  }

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

  /**
   * Pauses playback while the player is not in view, and continues it when the player is in view again.
   * The module calls this function at regular intervals, and when the page becomes hidden or shown.
   */
  #followView() {
    const view = this.getView();
    if (view.ok) {
      if (!this.#pausedForView) return;
      this.#pausedForView = false;
      this.#player.playVideo();
    } else if (this.#state === "playing" || this.#state === "buffering") {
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
    const link = parseYouTubeLink(this.#player.getVideoUrl() || "");
    return link ? link.videoId : "";
  }

  /** @param {MusicError} error The error to give to the game. */
  #report(error) {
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
