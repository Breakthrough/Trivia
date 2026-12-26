// Keep the music player outside the changing game screens. It belongs to the host only.
import { withBuild } from "../shared/build.js";
import { parseYouTubeLink, YouTubeDock } from "./youtube.js";

const THEME = new URL("../../audio/studio-night.mp3", import.meta.url);

export function createSoundPanel(voice, hint = (text) => {}) {
  const panel = document.createElement("dialog");
  panel.className = "sound-panel";
  panel.setAttribute("aria-labelledby", "sound-title");
  panel.innerHTML = `
    <header><h2 id="sound-title">Sound &amp; music</h2><button id="sound-done">Done</button></header>
    <label>Voice<input type="range" id="voice-level" min="0" max="100" value="65"><output></output></label>
    <label>Music<input type="range" id="music-level" min="0" max="100" value="15"><output></output></label>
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
  const theme = new Audio();
  theme.loop = true;
  theme.preload = "none";
  const music = find("#music-level");
  const narration = find("#voice-level");
  let dock = null;
  let speaking = false;
  let playingTheme = false;
  let background = null;
  let loading = false;
  let year = null;
  let skipVideos = false;
  let retry = 0;
  let generation = 0;
  let fade = 0;

  // The settings panel is usually closed during the quiz. Give the host
  // a visible way to recover without drawing over the video.
  function videoHint(text) {
    status.textContent = text;
    if (year?.active && !year.paused && year.hint !== text) {
      year.hint = text;
      hint(text);
    }
  }

  function targetLevel() {
    return Number(music.value) * (speaking && Number(narration.value) ? 0.22 : 1);
  }

  function mix(duration = 0) {
    if (document.hidden) duration = 0;
    const target = targetLevel();
    if (dock) dock.setVolume(Math.round(target), duration);
    cancelAnimationFrame(fade);
    const from = theme.volume;
    const start = performance.now();
    function step() {
      const t = duration ? Math.min(1, (performance.now() - start) / duration) : 1;
      theme.volume = from * (1 - t) + target / 100 * t;
      if (t < 1) fade = requestAnimationFrame(step);
    }
    step();
  }
  document.addEventListener("visibilitychange", () => mix());
  voice.onSpeech((active) => {
    speaking = active;
    mix(active ? 150 : 600);
  });
  for (const input of [music, narration]) {
    const key = "studio." + input.id;
    try { input.value = localStorage.getItem(key) ?? input.value; } catch { /* Storage is optional. */ }
    const update = () => {
      input.nextElementSibling.textContent = input.value + "%";
      voice.setVolume(Number(narration.value));
      mix();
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

  function stop(message = "Music is off. Studio Night is the original game soundtrack.") {
    clearTimeout(retry);
    year = null;
    background = null;
    playingTheme = false;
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
  function takeControl() {
    // A manual stop or replacement wins over later screen updates in this game.
    if (year) skipVideos = true;
  }
  stopButton.onclick = () => { takeControl(); stop(); };
  theme.onerror = () => {
    if (playingTheme) stop("The soundtrack could not play. Try again.");
  };
  find("#play-theme").onclick = () => { takeControl(); playTheme(); };
  async function playTheme(resume = false) {
    stop("Studio Night plays quietly under the narrator.");
    const ticket = generation;
    stopButton.disabled = false;
    playingTheme = true;
    if (!theme.src || theme.error) theme.src = withBuild(THEME.href);
    if (!resume) theme.currentTime = 0;
    mix();
    try {
      await theme.play();
    } catch {
      if (ticket === generation && !year) stop("The soundtrack could not play. Try again.");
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
        width: mount.clientWidth, height: mount.clientHeight, volume: Math.round(targetLevel()),
        onState: ({ state, muted }) => {
          if (ticket !== generation || state !== "playing") return;
          if (year && (!year.active || year.paused)) {
            dock?.pause();
            return;
          }
          if (muted) videoHint("Unmute in the YouTube player.");
          else status.textContent = "YouTube is playing.";
        },
        onError: ({ kind }) => {
          if (ticket !== generation || kind === "stopped") return;
          videoHint(kind === "autoplay" ? "Press Play in the YouTube player." :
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
      status.textContent = "Use the YouTube player to pause or continue.";
      if (year) playQuestion();
      else if (background) dock.startMusic(background);
    } catch {
      if (ticket !== generation) return;
      const message = "YouTube could not load. You can still play Studio Night.";
      if (!year) return stop(message);
      year.done = true;
      removeDock();
      videoHint("YouTube could not load. Use the title or skip this track.");
    }
  }

  // Read the latest question after a slow player load or a covered screen.
  function playQuestion() {
    clearTimeout(retry);
    const item = year;
    if (!item?.active || item.paused || item.done || loading) return;
    if (innerWidth < 900 || innerHeight < 540 || document.hidden || (dock && !dock.getView().ok)) {
      videoHint("Keep the YouTube player visible in a 900 x 540 or larger window.");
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
    const { videoId, startSeconds } = item;
    // Four seconds to read, then at most twenty to answer. Early advances stop immediately.
    dock.playClip({ videoId, startSeconds, endSeconds: startSeconds + 24 }, ({ ok }) => {
      item.done = true;
      if (ok && item === year) status.textContent = "Question video finished.";
    }, { waitMs: null });
  }

  function syncGame(game) {
    if (game?.mode?.id !== "music-year" || (game.stage && game.stage !== "playing")) {
      skipVideos = false;
      if (!year) return;
      clearTimeout(retry);
      year = null;
      if (playingTheme) playTheme(true);
      else if (background) {
        dock?.stopClip();
        if (dock?.getStatus().mode === "music") dock.play();
        else if (dock && !dock.resumeMusic()) dock.startMusic(background);
      } else stop();
      return;
    }
    if (skipVideos) return;
    const { prepareVideo, videoId, number, startSeconds = 0 } = game.mode.view;
    const phase = game.phase?.name;
    if (prepareVideo && phase === "intro" && !game.paused && !year && !dock && !loading
        && innerWidth >= 900 && innerHeight >= 540 && !document.hidden) {
      // Load only the empty, visible player. The first clip waits for its clue.
      year = { number: 0, active: false };
      openDock();
      return;
    }
    if (!videoId || (phase !== "reading" && phase !== "input")) {
      if (year?.active) {
        clearTimeout(retry);
        year.active = false;
        dock?.stopClip();
        status.textContent = "Question video stopped.";
      }
      return;
    }
    if (!year || year.number !== number || year.videoId !== videoId) {
      dock?.stopClip();
      if (background && dock?.getStatus().mode === "music") dock.pause();
      if (playingTheme) theme.pause();
      year = { number, videoId, startSeconds, active: true, paused: false, started: false, done: false };
    } else if (year.paused === game.paused) return;
    year.paused = game.paused;
    if (game.paused) {
      clearTimeout(retry);
      dock?.pause();
    } else playQuestion();
  }

  return { open, syncGame, close: () => { panel.close(); skipVideos = false; stop(); } };
}
