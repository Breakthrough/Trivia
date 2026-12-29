// Keep the music player outside the changing game screens. It belongs to the host only.
import { createBackgroundMusic, themes } from "./background-music.js";
import { inspectYouTubeLink, YouTubeDock } from "./youtube.js";

const MUTED_CLIPS = "Clips muted. Raise Clips in Sound & music to hear this track.";

export function previewVideo(slot, track, report, { privacy, volume, onClose }, Dock = YouTubeDock) {
  let active = true;
  let player;
  function close() {
    if (!active) return;
    active = false;
    player?.destroy();
    Dock.cancelPending(slot);
    slot.replaceChildren();
    onClose?.();
  }
  function fail(message) {
    if (!active) return;
    close();
    report(message);
  }
  report("Checking the video...");
  const { videoId, startSeconds = 0 } = track;
  Dock.create(slot, {
    privacy, volume, width: 480, height: 270, loadTimeoutMs: 10000,
    onClipReady: () => { if (active) report("Playback started. Check the title and release year."); },
    onError: ({ kind }) => {
      if (!active) return;
      if (kind === "autoplay") report("Press Play in the player.");
      if (kind === "hidden") report("Keep the preview player visible to continue.");
    },
  }).then((result) => {
    if (!active) return result.destroy();
    player = result;
    slot.scrollIntoView({ block: "center" });
    player.playClip({ videoId, startSeconds, endSeconds: startSeconds + 10 }, ({ ok, error }) => {
      if (!active) return;
      if (ok) {
        close();
        report("Preview finished. Check the title and release year.");
      } else if (error.kind === "hidden") fail("Keep the player visible and choose Check playable again.");
      else if (error.kind === "timeout") fail("Preview timed out. Choose Check playable to try again.");
      else fail(error.message);
    }, { waitMs: 10000 });
  }).catch(() => fail("Preview could not load. Check the connection and try again."));
  return close;
}

export function createSoundPanel(voice, hint = (text) => {}, { dj, onMedia, onVoiceChange, onPlayerChange } = {}) {
  const panel = document.createElement("dialog");
  panel.className = "sound-panel";
  panel.setAttribute("aria-labelledby", "sound-title");
  panel.innerHTML = `
    <header><h2 id="sound-title">Sound &amp; music</h2><button type="button" id="sound-done">Done</button></header>
    <div class="sound-row"><label for="voice-level">Voice</label><input type="range" id="voice-level" min="0" max="100" value="65" aria-valuetext="65%"><output for="voice-level" aria-hidden="true"></output></div>
    <label class="yt-setting"><input type="checkbox" id="cohost" checked>Rae, guest co-host for scores and results</label>
    <div class="sound-row"><label for="sfx-level">Effects</label><input type="range" id="sfx-level" aria-label="Sound effects" min="0" max="100" value="18" aria-valuetext="18%"><output for="sfx-level" aria-hidden="true"></output></div>
    <div class="sound-row"><label for="music-level">Background music</label><input type="range" id="music-level" min="0" max="100" value="8" aria-valuetext="8%"><output for="music-level" aria-hidden="true"></output></div>
    <div class="sound-row"><label for="clip-level">Clips</label><input type="range" id="clip-level" aria-label="Question clips" min="0" max="100" value="8" aria-valuetext="8%"><output for="clip-level" aria-hidden="true"></output></div>
    <div class="sound-row"><label for="player-size">Player size</label><input type="range" id="player-size" min="0" max="100" step="1" value="100" aria-describedby="player-size-note"><output for="player-size" aria-hidden="true"></output></div>
    <p id="player-size-note">Lower-right video only. Set to 0% to turn it off.</p>
    <label class="yt-setting"><input type="checkbox" id="auto-music" checked>Play background music during games</label>
    <div class="sound-row"><label for="theme-track">Track</label><select id="theme-track" aria-label="Background track">
      <option value="shuffle" selected>Shuffle every 5 questions</option>
      ${themes.map(([id, label]) => `<option value="${id}">${label}</option>`).join("")}
    </select></div>
    <p id="sound-status" role="status" aria-atomic="true"></p>
    <div class="sound-buttons">
      <button type="button" id="play-theme">Play Studio Night</button>
      <button type="button" id="stop-music" disabled>Stop music</button>
    </div>
    <label class="yt-setting"><input type="checkbox" id="yt-standard" checked aria-describedby="yt-mode-note">Use standard YouTube</label>
    <p id="yt-mode-note">Sign in to YouTube Premium in this browser for fewer ads. Ads may still appear. Turn this off for privacy-enhanced mode.</p>
    <details>
      <summary>Use a YouTube video or playlist</summary>
      <button type="button" id="sound-dj" ${dj ? "" : "hidden"}>Open DJ player tab</button>
      <form>
        <input type="text" aria-label="Your YouTube video or playlist link" placeholder="Paste your YouTube link" required
          autocomplete="off" maxlength="2048">
        <button type="submit">Play</button>
      </form>
      <div class="sound-buttons">
        <button type="button" id="yt-prev" disabled>Prev</button>
        <button type="button" id="yt-next" disabled>Next</button>
        <button type="button" id="yt-shuffle" aria-pressed="false">Shuffle</button>
      </div>
      <p id="yt-now"></p>
      <p>Play saves the link on this device. Clear the field to forget it.</p>
      <p>Use your own embeddable videos. Playing a link connects this host to YouTube.
        You agree to the <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener">YouTube Terms</a>.
        See <a href="https://policies.google.com/privacy" target="_blank" rel="noopener">Google Privacy Policy</a>.</p>
    </details>`;
  const mount = document.createElement("div");
  mount.className = "music-dock";
  mount.hidden = true;
  document.body.append(panel, mount);
  const find = (selector) => panel.querySelector(selector);
  const cohost = find("#cohost");
  try { cohost.checked = localStorage.getItem("studio.cohost") !== "off"; } catch { /* Optional. */ }
  voice.setCohost?.(cohost.checked);
  cohost.onchange = () => {
    voice.setCohost?.(cohost.checked);
    try { localStorage.setItem("studio.cohost", cohost.checked ? "on" : "off"); } catch { /* Tab only. */ }
  };
  const status = find("#sound-status");
  const stopButton = find("#stop-music");
  const playButton = find("#play-theme");
  const track = find("#theme-track");
  const standard = find("#yt-standard");
  const linkInput = find("form input");
  const shuffle = find("#yt-shuffle");
  const shuffled = () => shuffle.getAttribute("aria-pressed") === "true";
  function store(key, value) {
    try {
      if (value === "") localStorage.removeItem("studio.yt-" + key);
      else localStorage.setItem("studio.yt-" + key, value);
    } catch { /* Storage is optional. */ }
  }
  try {
    standard.checked = localStorage.getItem("studio.yt-privacy") !== "on";
    linkInput.value = localStorage.getItem("studio.yt-bgm-link") || "";
    shuffle.setAttribute("aria-pressed", String(localStorage.getItem("studio.yt-bgm-shuffle") === "true"));
  } catch { /* Storage is optional. */ }
  standard.onchange = () => {
    store("privacy", standard.checked ? "off" : "on");
    status.textContent = year ? "Player setting saved for the next question video."
      : "Player setting saved. Press Play again to apply it to background music.";
  };
  linkInput.oninput = () => { if (!linkInput.value.trim()) store("bgm-link", ""); };
  find("#sound-dj").onclick = () => {
    status.textContent = dj.open() ? "Connect in the DJ tab and keep it visible."
      : "Allow pop-ups to open the DJ tab.";
  };
  shuffle.onclick = () => {
    const on = !shuffled();
    shuffle.setAttribute("aria-pressed", String(on));
    store("bgm-shuffle", String(on));
    if (background && !year) dock?.setShuffle(on);
  };
  find("#yt-prev").onclick = () => dock?.prev();
  find("#yt-next").onclick = () => dock?.next();
  const theme = createBackgroundMusic(themeError);
  const trackName = () => theme.name();
  const playLabel = () => track.value === "shuffle" ? "Play a random beat" : "Play " + trackName();
  try {
    const saved = localStorage.getItem("studio.theme-track");
    if (Array.from(track.options).some((option) => option.value === saved)) track.value = saved;
  } catch { /* Storage is optional. */ }
  theme.choose(track.value);
  playButton.textContent = playLabel();
  let local = null;
  let localMuted = false;
  let files = new Map();
  let fileUrl = null;
  const music = find("#music-level");
  const clips = find("#clip-level");
  const size = find("#player-size");
  try {
    const saved = localStorage.getItem("studio.player-size");
    if (/^(?:100|[1-9]?[0-9])$/.test(saved)) size.value = saved;
  } catch { /* Session only. */ }
  const narration = find("#voice-level");
  const effects = find("#sfx-level");
  let dock = null;
  let dockStandard = false;
  let remote = false;
  let statusTimer;
  let speaking = false;
  let previewTheme = false;
  let checkingClip = false;
  let activated = false;
  let inShow = false;
  let scored = 0;
  let scoreId = null;
  let due = false;
  let canPlayTheme = true;
  let themeFailed = false;
  const automatic = find("#auto-music");
  try { automatic.checked = localStorage.getItem("studio.auto-music") !== "off"; } catch { /* Default on. */ }
  let background = null;
  let loading = false;
  let year = null;
  let retry = 0;
  let generation = 0;
  let fade = 0;
  const scoreFadeMs = 1500;

  // The score clock owns the fade. Ducking and slider changes can adjust
  // the level without restarting the fade or raising a finished clip.
  function fadeLeft() {
    if (!year?.active || year.fadeEnd == null) return null;
    return year.paused ? year.fadeLeft : Math.max(0, year.fadeEnd - performance.now());
  }

  function syncScoreFade(ms, paused) {
    if (ms == null || ms > scoreFadeMs) return;
    const left = fadeLeft();
    if (left != null && year.paused === paused && Math.abs(left - ms) < 120 && ms > 0) return;
    year.fadeLeft = ms;
    year.fadeEnd = performance.now() + ms;
    year.paused = paused;
    mix();
  }

  const playerOff = () => size.value === "0";
  const offHint = "TV player off. Raise Player size in Sound & music to show it.";
  function resizePlayer() {
    const value = size.value + "%";
    size.nextElementSibling.textContent = value;
    size.setAttribute("aria-valuetext", playerOff() ? "0%, off" : value);
    document.body.style.setProperty("--player-scale", String(Number(size.value) / 100));
  }
  resizePlayer();
  let wasOff = playerOff();
  size.oninput = () => {
    resizePlayer();
    if (wasOff !== playerOff()) {
      wasOff = playerOff();
      onPlayerChange?.();
    }
    try { localStorage.setItem("studio.player-size", size.value); } catch { /* Session only. */ }
    if (remote) return;
    if (!playerOff()) {
      if (year?.active && year.waitingForSize) {
        year.waitingForSize = false;
        year.hint = "";
        playQuestion();
      } else if (status.textContent === offHint) status.textContent = "TV player ready.";
      return;
    }
    if (dock || loading) removeDock();
    if (background) background = null;
    if (year?.active && year.videoId && !year.blind) {
      clearTimeout(retry);
      year.started = false;
      year.waitingForSize = !year.done;
    }
    status.textContent = offHint;
  };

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
    // (VISIBILITY CHECK)
    if (document.hidden) duration = 0;
    const target = targetLevel();
    const clipTarget = targetLevel(clips);
    if (local) local.muted = localMuted || clipTarget === 0;
    const left = fadeLeft();
    const scale = left == null ? 1 : left / scoreFadeMs;
    if (dock && left != null && year.videoId) {
      dock.setVolume(Math.round(dockLevel() * scale));
      if (!year.paused && left > 0) dock.setVolume(0, left);
    } else if (dock) dock.setVolume(dockLevel(), duration);
    cancelAnimationFrame(fade);
    const from = theme.level();
    const clipFrom = scale ? (local?.volume ?? 0) / scale : 0;
    const start = performance.now();
    function step() {
      const t = duration ? Math.min(1, (performance.now() - start) / duration) : 1;
      theme.setLevel(from * (1 - t) + target / 100 * t);
      const remaining = fadeLeft();
      if (local && (fileUrl || remaining == null)) {
        const gain = remaining == null ? 1 : remaining / scoreFadeMs;
        local.volume = Math.min(1, (clipFrom * (1 - t) + clipTarget / 100 * t) * gain);
      }
      if (t < 1 || (fileUrl && remaining > 0 && !year.paused)) fade = requestAnimationFrame(step);
    }
    step();
  }
  // (VISIBILITY CHECK)
  document.addEventListener("visibilitychange", () => { mix(); syncTheme(); });
  voice.onSpeech((active) => {
    speaking = active;
    mix(active ? 150 : 600);
  });
  let lastVoice = 35;
  function toggleVoice() {
    if (Number(narration.value) === 0) {
      narration.value = String(lastVoice);
      narration.dispatchEvent(new Event("input"));
      narration.dispatchEvent(new Event("change"));
    } else {
      voice.setEnabled(!voice.isEnabled());
    }
  }
  for (const input of [music, clips, narration, effects]) {
    // Respect silent rooms on first use. A saved effects level takes precedence.
    if (input === effects && (!automatic.checked || music.value === "0")
        && (narration.value === "0" || voice.isEnabled?.() === false)) input.value = "0";
    const key = "studio." + input.id;
    try { input.value = localStorage.getItem(key) ?? input.value; } catch { /* Storage is optional. */ }
    const update = (event) => {
      const percent = input.value + "%";
      input.nextElementSibling.textContent = percent;
      input.setAttribute("aria-valuetext", percent);
      if (input === effects) {
        voice.setEffectsVolume?.(Number(input.value));
        return;
      }
      if (input === music && event && !year?.active) showAutoStatus();
      if (input === clips && year?.active && !year.paused && !year.done) {
        if (input.value === "0") playbackHint(MUTED_CLIPS);
        else if (status.textContent === MUTED_CLIPS) {
          year.hint = "";
          status.textContent = "Clip volume set to " + input.value + "%.";
        }
      }
      if (input === narration) {
        const amount = Number(narration.value);
        if (amount > 0) lastVoice = amount;
        const unmuting = event && amount > 0 && !voice.isEnabled();
        voice.setVolume(amount);
        if (event) {
          if (unmuting) voice.setEnabled(true);
          onVoiceChange?.();
        }
      }
      mix();
      syncTheme();
    };
    input.oninput = update;
    input.onchange = () => {
      try { localStorage.setItem(key, input.value); } catch { /* Use this session only. */ }
    };
    update();
  }

  let returnFocus = null;
  let restoreOnClose = true;

  function findTrigger(trigger) {
    if (trigger instanceof HTMLElement && !panel.contains(trigger)) return trigger;
    const fromEvent = trigger?.currentTarget || trigger?.target?.closest?.("button, [href], [tabindex]");
    if (fromEvent instanceof HTMLElement && !panel.contains(fromEvent)) return fromEvent;
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body && active !== document.documentElement && !panel.contains(active)) {
      return active;
    }
    return document.getElementById("tool-sound");
  }

  function open(trigger) {
    if (!panel.open) {
      returnFocus = findTrigger(trigger);
      restoreOnClose = true;
      panel.show();
    }
    updateTrack();
    clearInterval(statusTimer);
    statusTimer = setInterval(updateTrack, 900);
    find("#sound-done").focus();
  }
  panel.addEventListener("close", () => {
    clearInterval(statusTimer);
    const shouldRestore = restoreOnClose;
    restoreOnClose = true;
    const target = returnFocus;
    returnFocus = null;
    if (!shouldRestore) return;
    const usable = (el) => el instanceof HTMLElement && el.isConnected && !el.closest("[inert]") && !el.hasAttribute("disabled");
    const candidate = usable(target) ? target : document.getElementById("tool-sound");
    if (usable(candidate)) candidate.focus();
  });

  function updateTrack() {
    const info = dock && background && !year ? dock.getTrackInfo() : null;
    find("#yt-prev").disabled = find("#yt-next").disabled = !(info?.count > 1);
    find("#yt-now").textContent = info?.title ? "Now playing " + [info.title, info.author].filter(Boolean).join(" / ") : "";
    find("#sound-dj").textContent = dj?.connected() ? "Show connected DJ tab" : "Open DJ player tab";
  }

  function removeDock() {
    generation++;
    loading = false;
    if (dock) dock.destroy();
    dock = null;
    remote = false;
    updateTrack();
    YouTubeDock.cancelPending(mount);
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
      year.started = year.done = false;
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
      item.started = !message;
      releaseFile();
      if (message) playbackHint(message);
      else status.textContent = "Question audio finished.";
    };
    const failed = () => finish("This file could not play. Skip this track.");
    local.onerror = failed;
    local.onended = () => finish();
    try {
      mix();
      // Some media elements round volume to a 32-bit float.
      if (local.volume > targetLevel(clips) / 100 + 0.001) {
        finish("This browser cannot lower the clip volume. Skip this track.");
        return;
      }
      await local.play();
      if (url !== fileUrl || item.paused) return;
      item.started = true;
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
    previewTheme = false;
    theme.silence();
    removeDock();
    stopButton.disabled = true;
    status.textContent = message;
  }
  stop();
  find("#sound-done").onclick = () => {
    restoreOnClose = true;
    panel.close();
  };
  document.addEventListener("keydown", (event) => {
    if (panel.open && event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      restoreOnClose = true;
      panel.close();
    }
  });
  document.addEventListener("pointerdown", (event) => {
    if (!panel.open || panel.contains(event.target)) return;
    const hitInteractive = event.target instanceof Element
      && Boolean(event.target.closest("button, a, input, select, textarea, summary, iframe, [tabindex]"));
    restoreOnClose = !hitInteractive;
    panel.close();
  });
  function activate() {
    // Called only by the main host's Open or Continue room button.
    activated = true;
    showAutoStatus();
  }

  function showAutoStatus() {
    if (activated && automatic.checked && !themeFailed && !background) {
      stopButton.disabled = false;
      status.textContent = music.value === "0" ? "Raise Background music to hear the beat."
        : track.value === "shuffle" && !inShow && !previewTheme
          ? "A random beat starts each game and changes every 5 questions."
          : trackName() + (inShow || previewTheme ? " plays between clips and under the narrator." : " is set for your next game.");
    }
  }

  function syncTheme(immediate = false) {
    // (VISIBILITY CHECK)
    const wanted = (previewTheme || (activated && inShow)) && canPlayTheme && !themeFailed && automatic.checked
      && !document.hidden && Number(music.value) > 0 && !year?.active && !background && !fileUrl && !checkingClip;
    theme.setPlaying(wanted, immediate || document.hidden || Number(music.value) === 0);
  }

  function enableAuto(value) {
    automatic.checked = value;
    try { localStorage.setItem("studio.auto-music", value ? "on" : "off"); } catch { /* Session only. */ }
  }
  automatic.onchange = () => {
    enableAuto(automatic.checked);
    if (background) return;
    if (automatic.checked) selectTheme();
    else {
      previewTheme = false;
      syncTheme();
      stopButton.disabled = true;
      status.textContent = "Automatic background music is off.";
    }
  };
  stopButton.onclick = () => {
    enableAuto(false);
    previewTheme = false;
    if (background) {
      background = null;
      if (!year?.active) removeDock();
    }
    syncTheme();
    status.textContent = "Background music is off. Press Play to turn it back on.";
    stopButton.disabled = true;
  };
  function themeError() {
    themeFailed = true;
    status.textContent = "The soundtrack could not play. Try the Play button.";
  }
  function selectTheme() {
    themeFailed = false;
    theme.choose(track.value);
    playButton.textContent = playLabel();
    showAutoStatus();
    syncTheme();
  }
  playButton.onclick = () => {
    if (background) {
      background = null;
      if (!year?.active) removeDock();
    }
    enableAuto(true);
    previewTheme = !inShow;
    selectTheme();
    if (year?.active) status.textContent = trackName() + " will play after this clip.";
  };
  track.onchange = () => {
    try { localStorage.setItem("studio.theme-track", track.value); } catch { /* Session only. */ }
    selectTheme();
    if (!automatic.checked || background) status.textContent = "Press Play to use " + trackName() + ".";
  };

  find("form").onsubmit = (event) => {
    event.preventDefault();
    const { link, reason } = inspectYouTubeLink(linkInput.value);
    if (!link) {
      status.textContent = ({
        liked: "Likes are private. Add individual links in Songs & audio.",
        radio: "Radio mixes change automatically. Use a saved playlist or individual video.",
        "watch-later": "Watch Later is private. Use an embeddable playlist.",
        "album-browse": "Use the album's shareable playlist link.",
      })[reason] || "Use a share link to an embeddable video or playlist.";
      return;
    }
    if (!dj?.connected() && playerOff()) {
      status.textContent = offHint;
      return;
    }
    if (!dj?.connected() && (innerWidth < 224 || innerHeight < 224)) {
      status.textContent = "Enlarge the host window to make room for YouTube.";
      return;
    }
    if (year?.active) {
      status.textContent = "Wait for the question clip to finish before changing the video.";
      return;
    }
    stop();
    store("bgm-link", linkInput.value.trim());
    background = link;
    openDock(Boolean(dj?.connected()));
  };

  function preview(slot, track, report) {
    if (dock || loading) {
      report("Stop the background video in Sound & music before previewing.");
      return;
    }
    checkingClip = true;
    syncTheme(true);
    return previewVideo(slot, track, report, {
      privacy: !standard.checked, volume: Number(clips.value),
      onClose() {
        checkingClip = false;
        syncTheme();
      },
    });
  }

  function djChanged(connected, inRound = false) {
    updateTrack();
    if (!connected && (remote || inRound)) {
      if (remote) {
        removeDock();
        background = null;
      }
      if (year) {
        year.pending = null;
        year.holdClock = false;
        year.started = false;
        year.done = false;
      }
      if (inRound) {
        find("details").open = true;
        status.textContent = "Reconnect the DJ tab to continue.";
        hint("DJ disconnected. Reconnect in Sound & music to continue.");
        return;
      }
    }
    status.textContent = connected ? "DJ connected. Keep the player visible." : "DJ disconnected.";
  }

  function media(item, type) {
    if (!item || item !== year || !item.active || !item.mediaKey) return;
    if (item.paused) item.pending = type;
    else onMedia?.(type, item.phaseId, item.mediaKey);
  }

  function startBackground(resume = false) {
    if (!dock || !background || year) return;
    const started = resume && dock.getStatus().mode === "music" ? dock.play()
      : (resume && dock.resumeMusic()) || dock.startMusic(background, { shuffle: shuffled() });
    // A covered player can refuse to start. Release it so it cannot silence
    // the rest of the show, and let the host retry when it is visible.
    if (started === false) {
      background = null;
      removeDock();
      syncTheme();
      status.textContent = "Video could not start. Keep the player visible and try again.";
    }
  }

  async function openDock(useDj = false) {
    remote = useDj;
    dockStandard = standard.checked;
    loading = true;
    status.textContent = "Opening the YouTube player...";
    const ticket = generation;
    stopButton.disabled = false;
    mount.hidden = remote;
    document.body.classList.toggle("has-video", !remote);
    const slot = document.createElement("div");
    if (!remote) mount.append(slot);
    try {
      const options = {
        privacy: !dockStandard,
        width: mount.clientWidth, height: mount.clientHeight, volume: dockLevel(),
        onClipReady: ({ videoId }) => {
          if (ticket === generation && year?.activeVideoId === videoId && year.waiting) media(year, "clipReady");
        },
        onState: ({ state, muted }) => {
          if (ticket !== generation || state !== "playing") return;
          if (year && (!year.active || (year.paused && !year.holdClock) || year.fileKey)) {
            dock?.pause();
            return;
          }
          if (year?.active && clips.value === "0") playbackHint(MUTED_CLIPS);
          else if (muted) playbackHint("Unmute in the YouTube player.");
          else status.textContent = "YouTube is playing.";
        },
        onError: ({ kind, message, skip }) => {
          if (ticket !== generation || year?.fileKey || (kind === "stopped" && year)) return;
          if (skip && year?.active && year.fallbackVideoIds?.some((id) => !year.triedIds.has(id))) {
            status.textContent = "Trying another video for this song...";
            return;
          }
          playbackHint(kind === "autoplay" ? "Press Play in the YouTube player." :
            kind === "hidden" ? "Keep the YouTube player visible." :
              year?.waiting ? "Checking for another playable track..." : message || "YouTube could not play that video here.");
        },
      };
      const player = remote ? await dj.createDock(options) : await YouTubeDock.create(slot, options);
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
      else if (background) startBackground();
    } catch {
      if (ticket !== generation) return;
      const message = "YouTube could not load. You can still play " + trackName() + ".";
      if (!year) return stop(message);
      removeDock();
      const item = year;
      if (!item.active || !item.videoId) return;
      // A player outage affects every video. Preserve this turn and the reserves.
      // Continue reopens the player for this same track, even after a failed retry.
      item.started = item.done = false;
      item.pending = null;
      status.textContent = "YouTube could not load. Check your connection, then press Done and Continue to retry this track.";
      if (!item.paused) media(item, "pause");
      // Wait for the pause cover to mount and focus its Continue button first.
      requestAnimationFrame(() => {
        if (year !== item || !item.active || !item.paused || loading || dock) return;
        open(document.getElementById("resume-game"));
        status.scrollIntoView({ block: "nearest" });
      });
    }
  }

  // Read the latest question after a slow player load or a covered screen.
  function playQuestion() {
    clearTimeout(retry);
    const item = year;
    if (!item?.active || item.paused || item.done) return;
    if (item.fileKey) return playFile(item);
    if (!item.blind && playerOff()) {
      // Do not report a failed song here. That could instantly discard every
      // reserve and skip the whole playlist while the size slider is at zero.
      item.waitingForSize = true;
      playbackHint(offHint);
      return;
    }
    if ((loading || dock) && remote !== item.blind) removeDock();
    if (loading) return;
    // (VISIBILITY CHECK)
    // The responsive dock needs a 200px player and 12px around each edge.
    // Keep checking the actual player bounds and visibility once it mounts.
    if ((item.blind ? !dj?.connected() : innerWidth < 224 || innerHeight < 224 || document.hidden)
        || (dock && !dock.getView().ok)) {
      playbackHint(item.blind ? "Reconnect the DJ tab and keep it visible."
        : "Keep the YouTube player visible. Close any panel covering it.");
      retry = setTimeout(playQuestion, 500);
      return;
    }
    if (!dock) {
      openDock(item.blind);
      return;
    }
    if (item.started) {
      dock.play();
      return;
    }
    item.started = true;
    mix();
    const { activeVideoId: videoId, startSeconds } = item;
    // Leave room for both votes, the reveal and the scoreboard.
    dock.playClip({ videoId, startSeconds, endSeconds: startSeconds + 60 }, ({ ok, error }) => {
      if (item !== year || !item.active || error?.kind === "stopped") return;
      if (item.finishing) {
        item.done = true;
        return;
      }
      if (error?.kind === "hidden") {
        item.started = false;
        retry = setTimeout(playQuestion, 500);
        return;
      }
      if (!ok && error?.skip) {
        const nextId = item.fallbackVideoIds?.find((id) => !item.triedIds.has(id));
        if (nextId) {
          item.activeVideoId = nextId;
          item.triedIds.add(nextId);
          item.started = false;
          status.textContent = "Trying another video for this song...";
          playQuestion();
          return;
        }
      }
      item.done = true;
      if (ok) status.textContent = "Question video finished.";
      else media(item, "clipFailed");
    }, { waitMs: null });
    dock.setUpcoming?.(item.number < item.count ? "Next up is track " + (item.number + 1) + " of " + item.count : "Last track");
  }

  // Hold from the DJ pauses the quiz clock while the visible player continues.
  // Pausing on the TV still pauses both.
  function holdClock() {
    if (remote && year?.active && !year.paused) year.holdClock = true;
  }

  function restartClip() {
    if (!year?.active || year.finishing || year.paused || !year.activeVideoId || !dock) return;
    dock.stopClip();
    year.pending = null;
    year.started = year.done = false;
    playQuestion();
  }

  function syncGame(game) {
    const mode = game?.mode?.id;
    const view = game?.mode?.view;
    const phase = game?.phase?.name;
    const playingGame = game && (!game.stage || game.stage === "playing");
    const musicRound = mode === "music-year" && playingGame;
    const playing = phase === "reading" || phase === "input" || phase === "identify";
    // Scores carry no playback metadata. Only continue a current clip,
    // never start a new one on a reveal, reconnect or restored scoreboard.
    const continuing = musicRound && (phase === "reveal" || phase === "scores")
      && year?.active && year.number === view.number && year.started && !year.done;
    const hasClip = continuing || Boolean(musicRound && playing && (view.fileKey || view.videoId));
    const closing = game?.phase?.remainingMs != null && game.phase.remainingMs <= 800;
    const beforeClip = closing && ((phase === "scores" && game.show?.nextId === "music-year")
      || (musicRound && (phase === "intro" || (phase === "scores" && !game.show?.cycles))
        && (view.nextHasMedia ?? (view.prepareVideo || year))));
    const entering = Boolean(playingGame && !inShow);
    // A Mix waiting for reconnects is still the same show.
    inShow = Boolean(playingGame || (inShow && game?.stage === "between" && game.show?.cycles));
    if (entering) {
      scored = 0;
      scoreId = null;
      due = false;
    }
    // Count scored questions, not media phases, repeated syncs or skipped items.
    if (playingGame && phase === "scores") {
      const id = game.phaseId ?? game.phase.id ?? mode + "/" + view.number;
      if (id !== scoreId) {
        scoreId = id;
        due = ++scored % 5 === 0;
      }
    }
    const rotate = playingGame && due && phase !== "scores";
    const shuffle = track.value === "shuffle";
    canPlayTheme = !game?.paused && !hasClip && !beforeClip && !(shuffle && due && closing && phase === "scores");
    if (rotate) due = false;
    if (entering || (rotate && shuffle)) {
      themeFailed = false;
      previewTheme = false;
      theme.choose(track.value);
      showAutoStatus();
    }
    if (!musicRound) {
      if (year) {
        clearTimeout(retry);
        releaseFile();
        year = null;
        if (background) {
          dock?.setUpcoming?.("");
          dock?.stopClip();
          mix();
          if (dock) startBackground(true);
          else if (!loading) openDock(Boolean(dj?.connected()));
        } else {
          removeDock();
          showAutoStatus();
        }
      }
      syncTheme(game?.paused);
      return;
    }
    const { videoId, fallbackVideoIds, fileKey, number, count, startSeconds = 0, mediaKey, waitingForClip } = view;
    // Blind tracks continue across both the song and year picks without seeking.
    if (!hasClip) {
      if (year?.active) {
        clearTimeout(retry);
        year.active = false;
        releaseFile();
        dock?.stopClip();
        status.textContent = "Question playback stopped.";
        showAutoStatus();
      }
      syncTheme(game.paused);
      return;
    }
    // A skip can bypass the scheduled fade. Cut the bed before starting media.
    syncTheme(true);
    if (continuing) {
      const changed = year.paused !== game.paused;
      year.finishing = true;
      year.waiting = false;
      if (phase === "scores") syncScoreFade(game.phase.remainingMs, game.paused);
      if (!changed) return;
    } else if (!year || !year.active || year.mediaKey !== mediaKey || year.number !== number
        || year.videoId !== videoId || year.fileKey !== fileKey) {
      releaseFile();
      if (year) year.active = false;
      dock?.stopClip();
      if (videoId && (dock || loading) && dockStandard !== standard.checked) removeDock();
      if (background && dock?.getStatus().mode === "music") dock.pause();
      const fallbacks = Array.isArray(fallbackVideoIds) ? fallbackVideoIds.filter((id) => id && id !== videoId) : [];
      year = { number, count, videoId, activeVideoId: videoId, fallbackVideoIds: fallbacks,
        triedIds: new Set(videoId ? [videoId] : []), fileKey, startSeconds, mediaKey, blind: Boolean(view.blind),
        phaseId: game.phaseId, waiting: waitingForClip, active: true, paused: false, started: false, done: false };
    } else {
      year.phaseId = game.phaseId;
      year.waiting = waitingForClip;
      if (year.paused === game.paused) return;
    }
    year.paused = game.paused;
    if (game.paused) {
      clearTimeout(retry);
      if (year.fileKey) local?.pause();
      else if (!year.holdClock) dock?.pause();
    } else {
      year.holdClock = false;
      if (year.pending) {
        media(year, year.pending);
        year.pending = null;
      }
      playQuestion();
    }
  }

  function close() {
    restoreOnClose = false;
    panel.close();
    activated = inShow = themeFailed = false;
    canPlayTheme = true;
    stop();
    files.clear();
  }
  const playedFile = (key) => year?.fileKey === key && year.started;
  function showPlayerSize() {
    size.focus();
    status.textContent = offHint;
  }
  return { open, activate, tvEnabled: () => !playerOff(), showPlayerSize, toggleVoice, syncGame, setFiles, playedFile, close, djChanged, restartClip, holdClock, preview };
}
