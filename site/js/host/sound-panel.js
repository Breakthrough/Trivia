// Keep the music player outside the changing game screens. It belongs to the host only.
import { withBuild } from "../shared/build.js";
import { parseYouTubeLink, YouTubeDock } from "./youtube.js";

const MUTED_CLIPS = "Clips muted. Raise Clips in Sound & music to hear this track.";

export function createSoundPanel(voice, hint = (text) => {}) {
  const panel = document.createElement("dialog");
  panel.className = "sound-panel";
  panel.setAttribute("aria-labelledby", "sound-title");
  panel.innerHTML = `
    <header><h2 id="sound-title">Sound &amp; music</h2><button id="sound-done">Done</button></header>
    <label>Voice<input type="range" id="voice-level" min="0" max="100" value="65"><output></output></label>
    <label>Effects<input type="range" id="sfx-level" aria-label="Sound effects" min="0" max="100" value="18"><output></output></label>
    <label>Music<input type="range" id="music-level" min="0" max="100" value="8"><output></output></label>
    <label>Clips<input type="range" id="clip-level" aria-label="Question clips" min="0" max="100"><output></output></label>
    <label>Track<select id="theme-track" aria-label="Background track">
      <option value="studio-night">Studio Night</option>
      <option value="velvet-relay">Velvet Relay</option>
      <option value="neon-intermission">Neon Intermission</option>
    </select></label>
    <p id="sound-status" role="status"></p>
    <div class="sound-buttons">
      <button id="play-theme">Play Studio Night</button>
      <button id="stop-music" disabled>Stop music</button>
    </div>
    <details>
      <summary>Use a YouTube video or playlist</summary>
      <form>
        <input type="text" aria-label="Your YouTube video or playlist link" placeholder="Paste your YouTube link" required
          autocomplete="off" maxlength="2048">
        <button type="submit">Play</button>
      </form>
      <p>Use your own embeddable videos. Playing a link connects this host to YouTube.
        You agree to the <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener">YouTube Terms</a>.
        See <a href="https://policies.google.com/privacy" target="_blank" rel="noopener">Google Privacy Policy</a>.</p>
    </details>`;
  const mount = document.createElement("div");
  mount.className = "music-dock";
  mount.hidden = true;
  document.body.append(panel, mount);
  const find = (selector) => panel.querySelector(selector);
  const status = find("#sound-status");
  const stopButton = find("#stop-music");
  const playButton = find("#play-theme");
  const track = find("#theme-track");
  const trackName = () => track.selectedOptions[0].textContent;
  try {
    const saved = localStorage.getItem("studio.theme-track");
    if (Array.from(track.options).some((option) => option.value === saved)) track.value = saved;
  } catch { /* Storage is optional. */ }
  playButton.textContent = "Play " + trackName();
  const theme = new Audio();
  const themeMuted = theme.muted;
  theme.loop = true;
  theme.preload = "none";
  let local = null;
  let localMuted = false;
  let files = new Map();
  let fileUrl = null;
  const music = find("#music-level");
  const clips = find("#clip-level");
  const narration = find("#voice-level");
  const effects = find("#sfx-level");
  let dock = null;
  let speaking = false;
  let playingTheme = false;
  let activated = false;
  let trivia = false;
  let automatic = false;
  let manual = false;
  let autoEnabled = true;
  try { autoEnabled = localStorage.getItem("studio.auto-music") !== "off"; } catch { /* Storage is optional. */ }
  let background = null;
  let loading = false;
  let year = null;
  let skipTracks = false;
  let retry = 0;
  let generation = 0;
  let fade = 0;

  // The settings panel is usually closed during the quiz. Give the host
  // a visible way to recover without drawing over the video.
  function playbackHint(text) {
    status.textContent = text;
    if (year?.active && !year.paused && year.hint !== text) {
      year.hint = text;
      hint(text);
    }
  }

  function targetLevel(control = music) {
    return Number(control.value) * (speaking && Number(narration.value) ? 0.22 : 1);
  }

  function dockLevel() {
    return Math.round(targetLevel(year?.active && year.videoId ? clips : music));
  }

  function mix(duration = 0) {
    if (document.hidden) duration = 0;
    const target = targetLevel();
    const clipTarget = targetLevel(clips);
    theme.muted = themeMuted || target === 0;
    if (local) local.muted = localMuted || clipTarget === 0;
    if (dock) dock.setVolume(dockLevel(), duration);
    cancelAnimationFrame(fade);
    const from = theme.volume;
    const clipFrom = local?.volume ?? 0;
    const start = performance.now();
    function step() {
      const t = duration ? Math.min(1, (performance.now() - start) / duration) : 1;
      theme.volume = from * (1 - t) + target / 100 * t;
      if (local) local.volume = clipFrom * (1 - t) + clipTarget / 100 * t;
      if (t < 1) fade = requestAnimationFrame(step);
    }
    step();
  }
  document.addEventListener("visibilitychange", () => { mix(); syncTheme(); });
  voice.onSpeech((active) => {
    speaking = active;
    mix(active ? 150 : 600);
  });
  for (const input of [music, clips, narration, effects]) {
    if (input === clips) input.value = String(Math.min(15, Number(music.value)));
    // Respect silent rooms on first use. A saved effects level takes precedence.
    if (input === effects && (!autoEnabled || music.value === "0")
        && (narration.value === "0" || voice.isEnabled?.() === false)) input.value = "0";
    const key = "studio." + input.id;
    try { input.value = localStorage.getItem(key) ?? input.value; } catch { /* Storage is optional. */ }
    const update = () => {
      input.nextElementSibling.textContent = input.value + "%";
      if (input === effects) {
        voice.setEffectsVolume?.(Number(input.value));
        return;
      }
      if (input === clips && year?.active && !year.paused && !year.done) {
        if (input.value === "0") playbackHint(MUTED_CLIPS);
        else if (status.textContent === MUTED_CLIPS) {
          year.hint = "";
          status.textContent = "Clip volume set to " + input.value + "%.";
        }
      }
      voice.setVolume(Number(narration.value));
      mix();
      syncTheme();
    };
    input.oninput = update;
    input.onchange = () => {
      try { localStorage.setItem(key, input.value); } catch { /* Use this session only. */ }
    };
    update();
  }

  function open() {
    if (!panel.open) panel.show();
    find("#sound-done").focus();
  }

  function removeDock() {
    generation++;
    loading = false;
    if (dock) dock.destroy();
    dock = null;
    mount.replaceChildren();
    mount.hidden = true;
    document.body.classList.remove("has-video");
  }

  function releaseFile() {
    if (!fileUrl) return;
    local.onerror = local.onended = null;
    local.pause();
    local.removeAttribute("src");
    local.load();
    URL.revokeObjectURL(fileUrl);
    fileUrl = null;
  }

  /** File objects stay on this host and out of saved room state. @param {Map<string, File>} next */
  function setFiles(next) {
    const key = year?.fileKey;
    const previous = files.get(key);
    files = new Map(next);
    if (key && year.active && files.get(key) !== previous) {
      releaseFile();
      year.done = false;
      playQuestion();
    }
  }

  async function playFile(item) {
    const file = files.get(item.fileKey);
    if (!file) {
      item.done = true;
      playbackHint("Audio file missing. Skip this track or choose your files again.");
      return;
    }
    stopButton.disabled = false;
    if (!local) {
      local = new Audio();
      localMuted = local.muted;
      local.preload = "none";
    }
    if (!fileUrl) {
      fileUrl = URL.createObjectURL(file);
      local.src = fileUrl;
      if (item.startSeconds > 0) local.currentTime = item.startSeconds;
    }
    const url = fileUrl;
    const finish = (message) => {
      if (url !== fileUrl) return;
      item.done = true;
      releaseFile();
      if (message) playbackHint(message);
      else status.textContent = "Question audio finished.";
    };
    const failed = () => finish("This file could not play. Skip this track.");
    local.onerror = failed;
    local.onended = () => finish();
    try {
      mix();
      if (local.volume > targetLevel(clips) / 100) {
        finish("This browser cannot lower the clip volume. Skip this track.");
        return;
      }
      await local.play();
      if (url !== fileUrl || item.paused) return;
      if (clips.value === "0") playbackHint(MUTED_CLIPS);
      else status.textContent = "Question audio is playing.";
    } catch (error) {
      if (url !== fileUrl || item.paused || error?.name === "AbortError") return;
      if (error?.name === "NotAllowedError") playbackHint("Pause and continue the game to allow audio.");
      else failed();
    }
  }

  function stop(message = "Music is off. Choose a track and press Play to start.") {
    clearTimeout(retry);
    releaseFile();
    year = null;
    background = null;
    playingTheme = false;
    automatic = false;
    theme.pause();
    removeDock();
    stopButton.disabled = true;
    status.textContent = message;
  }
  stop();
  find("#sound-done").onclick = () => panel.close();
  document.addEventListener("keydown", (event) => {
    if (panel.open && event.key === "Escape") panel.close();
  });
  document.addEventListener("pointerdown", (event) => {
    if (panel.open && !panel.contains(event.target)) panel.close();
  });
  function activate() {
    // Called only by the main host's Open or Continue room button.
    activated = true;
    showAutoStatus();
  }

  function showAutoStatus() {
    if (activated && autoEnabled && !manual) {
      stopButton.disabled = false;
      status.textContent = trackName() + " is set for trivia. Stop music turns this off.";
    }
  }

  function syncTheme() {
    const wanted = activated && autoEnabled && !manual && trivia && !document.hidden
      && Number(music.value) > 0 && !year && !background && !playingTheme && !loading && !dock && !fileUrl;
    if (automatic === wanted) return;
    automatic = wanted;
    if (wanted) startTheme(true);
    else {
      generation++;
      theme.pause();
      status.textContent = trackName() + " is paused.";
    }
  }

  function takeControl(enableAuto) {
    // A manual stop or replacement wins over later screen updates in this game.
    manual = true;
    if (enableAuto !== undefined) {
      autoEnabled = enableAuto;
      try { localStorage.setItem("studio.auto-music", enableAuto ? "on" : "off"); } catch { /* Session only. */ }
    }
    if (year) skipTracks = true;
  }
  stopButton.onclick = () => { takeControl(false); stop(); };
  function themeError() {
    if (!automatic && (!playingTheme || year)) return;
    manual = true;
    stop("The soundtrack could not play. Try Play " + trackName() + ".");
  }
  theme.onerror = themeError;
  playButton.onclick = () => { takeControl(true); playTheme(); };
  track.onchange = () => {
    try { localStorage.setItem("studio.theme-track", track.value); } catch { /* Session only. */ }
    playButton.textContent = "Play " + trackName();
    if (year || loading) return;
    if (dock) {
      const state = dock.getStatus();
      if (state.mode === "music" && state.state === "playing" && state.volume && !state.muted) {
        takeControl();
        playTheme();
      }
      return;
    }
    if ((automatic || playingTheme) && !theme.paused) {
      generation++;
      startTheme(false);
    } else status.textContent = trackName() + " selected.";
  };
  function playTheme(resume = false) {
    stop();
    playingTheme = true;
    startTheme(resume);
  }
  async function startTheme(resume) {
    const ticket = generation;
    stopButton.disabled = false;
    status.textContent = trackName() + " plays quietly under the narrator.";
    const src = withBuild(new URL("../../audio/" + track.value + ".mp3", import.meta.url).href);
    if (theme.src !== src || theme.error) theme.src = src;
    if (!resume) theme.currentTime = 0;
    try {
      mix();
      // Some browsers leave media at full device volume instead of applying the slider.
      if (theme.volume > targetLevel() / 100) return themeError();
      await theme.play();
    } catch {
      if (ticket === generation) themeError();
    }
  }

  find("form").onsubmit = (event) => {
    event.preventDefault();
    const link = parseYouTubeLink(find("form input").value);
    if (!link) {
      status.textContent = "Use a share link to an embeddable video or playlist.";
      return;
    }
    if (innerWidth < 900 || innerHeight < 540) {
      status.textContent = "Enlarge the host window to make room for YouTube.";
      return;
    }
    takeControl();
    stop();
    background = link;
    openDock();
  };

  async function openDock() {
    loading = true;
    status.textContent = "Opening the YouTube player...";
    const ticket = generation;
    stopButton.disabled = false;
    mount.hidden = false;
    document.body.classList.add("has-video");
    const slot = document.createElement("div");
    mount.append(slot);
    try {
      const player = await YouTubeDock.create(slot, {
        width: mount.clientWidth, height: mount.clientHeight, volume: dockLevel(),
        onState: ({ state, muted }) => {
          if (ticket !== generation || state !== "playing") return;
          if (year && (!year.active || year.paused || year.fileKey)) {
            dock?.pause();
            return;
          }
          if (year?.active && clips.value === "0") playbackHint(MUTED_CLIPS);
          else if (muted) playbackHint("Unmute in the YouTube player.");
          else status.textContent = "YouTube is playing.";
        },
        onError: ({ kind }) => {
          if (ticket !== generation || kind === "stopped" || year?.fileKey) return;
          playbackHint(kind === "autoplay" ? "Press Play in the YouTube player." :
            kind === "hidden" ? "Keep the YouTube player visible." :
              year ? "Video unavailable. Use the title or skip this track." : "YouTube could not play that video here.");
        },
      });
      if (ticket !== generation) {
        player.destroy();
        return;
      }
      dock = player;
      loading = false;
      mix();
      if (year?.fileKey) return;
      status.textContent = "Use the YouTube player to pause or continue.";
      if (year) playQuestion();
      else if (background) dock.startMusic(background);
    } catch {
      if (ticket !== generation) return;
      const message = "YouTube could not load. You can still play " + trackName() + ".";
      if (!year) return stop(message);
      removeDock();
      if (year.fileKey) return;
      year.done = true;
      playbackHint("YouTube could not load. Use the title or skip this track.");
    }
  }

  // Read the latest question after a slow player load or a covered screen.
  function playQuestion() {
    clearTimeout(retry);
    const item = year;
    if (!item?.active || item.paused || item.done) return;
    if (item.fileKey) return playFile(item);
    if (loading) return;
    if (innerWidth < 900 || innerHeight < 540 || document.hidden || (dock && !dock.getView().ok)) {
      playbackHint("Keep the YouTube player visible in a 900 x 540 or larger window.");
      retry = setTimeout(playQuestion, 500);
      return;
    }
    if (!dock) {
      openDock();
      return;
    }
    if (item.started) {
      dock.play();
      return;
    }
    item.started = true;
    mix();
    const { videoId, startSeconds } = item;
    // Four seconds to read, then at most twenty to answer. Early advances stop immediately.
    dock.playClip({ videoId, startSeconds, endSeconds: startSeconds + 24 }, ({ ok }) => {
      item.done = true;
      if (ok && item === year) status.textContent = "Question video finished.";
    }, { waitMs: null });
  }

  function syncGame(game) {
    const mode = game?.mode?.id;
    const view = game?.mode?.view;
    const phase = game?.phase?.name;
    const playingGame = game && (!game.stage || game.stage === "playing");
    // The intro and scores can omit the file or video even in a round with media.
    const titleOnly = mode === "music-year" && !year && phase !== "intro" && (phase !== "scores" || trivia)
      && !view.blind && !view.fileKey && !view.videoId && !view.prepareVideo;
    trivia = Boolean(playingGame && !game.paused && (mode === "rapid-fire" || mode === "bluff" || titleOnly));
    syncTheme();
    if (mode !== "music-year" || !playingGame) {
      skipTracks = false;
      if (!year) return;
      clearTimeout(retry);
      releaseFile();
      year = null;
      if (playingTheme) playTheme(true);
      else if (background) {
        dock?.stopClip();
        mix();
        if (dock?.getStatus().mode === "music") dock.play();
        else if (dock && !dock.resumeMusic()) dock.startMusic(background);
      } else {
        stop();
        showAutoStatus();
      }
      syncTheme();
      return;
    }
    if (skipTracks) return;
    const { prepareVideo, videoId, fileKey, number, startSeconds = 0 } = game.mode.view;
    if (prepareVideo && phase === "intro" && !game.paused && !year && !dock && !loading
        && innerWidth >= 900 && innerHeight >= 540 && !document.hidden) {
      // Load only the empty, visible player. The first clip waits for its clue.
      year = { number: 0, active: false };
      openDock();
      return;
    }
    // Blind tracks continue across both the song and year picks without seeking.
    const playing = phase === "reading" || phase === "input" || (fileKey && phase === "identify");
    if ((!videoId && !fileKey) || !playing) {
      if (year?.active) {
        clearTimeout(retry);
        year.active = false;
        releaseFile();
        dock?.stopClip();
        status.textContent = "Question playback stopped.";
      }
      return;
    }
    if (!year || year.number !== number || year.videoId !== videoId || year.fileKey !== fileKey) {
      releaseFile();
      dock?.stopClip();
      if (background && dock?.getStatus().mode === "music") dock.pause();
      if (playingTheme) theme.pause();
      year = { number, videoId, fileKey, startSeconds, active: true, paused: false, started: false, done: false };
    } else if (year.paused === game.paused) return;
    year.paused = game.paused;
    if (game.paused) {
      clearTimeout(retry);
      if (fileKey) local?.pause();
      else dock?.pause();
    } else playQuestion();
  }

  function close() {
    panel.close();
    activated = trivia = manual = false;
    skipTracks = false;
    stop();
    files.clear();
  }
  return { open, activate, syncGame, setFiles, close };
}
