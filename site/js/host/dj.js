import { YouTubeDock } from "./youtube.js";

const byId = (id) => document.getElementById(id);
const session = location.hash.slice(1);
history.replaceState(null, "", location.pathname + location.search);
window.opener = null;
const badge = byId("connection");
const mount = byId("player");
const status = byId("status");
const connect = byId("dj-connect");
let bus;
let connected = false;
let lastPing = Date.now();
let watchdog;
let current = null;
let pending = Promise.resolve();

function send(type, detail = {}) {
  bus?.postMessage({ type, ...detail });
}

function release() {
  const old = current;
  current = null;
  YouTubeDock.cancelPending(mount);
  old?.player?.destroy();
  mount.replaceChildren();
  mount.hidden = true;
  byId("standby").hidden = false;
  byId("track").textContent = "No track selected";
  byId("author").textContent = "";
  byId("mode").textContent = "On standby";
  byId("upcoming").textContent = "Waiting for the host.";
  status.textContent = "Keep this window open and the player visible.";
  controls(false, false);
}

function disconnect(message) {
  clearInterval(watchdog);
  send("djClosed");
  bus?.close();
  bus = null;
  connected = false;
  release();
  badge.classList.remove("live");
  badge.textContent = "Offline";
  byId("deck").hidden = true;
  byId("setup").hidden = false;
  byId("instruction").textContent = message;
  connect.hidden = true;
}

function controls(clip, music) {
  byId("hold").disabled = !clip && !current?.held;
  byId("restart").disabled = byId("skip").disabled = !clip || current?.held;
  byId("hold").textContent = current?.held ? "Resume game" : "Hold for ad";
  byId("next").disabled = !music;
}

function report(entry, type, fields = {}) {
  if (entry !== current) return;
  send(type, { id: entry.id, seq: entry.seq, ...fields });
}

function refresh(entry, type = "snapshot") {
  if (!entry?.player || entry !== current) return;
  const player = entry.player;
  const info = player.getTrackInfo();
  const state = player.getStatus();
  // (VISIBILITY CHECK)
  const view = player.getView();
  const music = state.mode === "music";
  byId("mode").textContent = entry.clip ? "Question clip" : music ? "Background music" : "On standby";
  byId("track").textContent = info.title || (entry.clip || music ? "Loading track..." : "No track selected");
  byId("author").textContent = info.author || "";
  controls(Boolean(entry.clip), music && !entry.clip);
  if (!entry.upcoming) {
    byId("upcoming").textContent = music && info.count
      ? "Background track " + (info.index + 1) + " of " + info.count + (info.shuffle ? " / Shuffle on" : "")
      : entry.clip ? "The host will cue the next track." : "Waiting for the host.";
  }
  status.textContent = !view.ok ? "Keep the entire player visible. " + view.reason
    : entry.held ? "Quiz timer paused. Resume the game when ready."
    : entry.problem || (state.muted ? "Unmute in the player." : state.state === "playing" ? "Playing"
      : state.state === "paused" ? "Playback paused." : "Ready for playback.");
  report(entry, type, { snapshot: { status: state, info, view } });
}

// Pairing does not load a player. Only an explicit playback request from the paired host creates one.
async function create(entry, options) {
  if (entry !== current) return;
  byId("standby").hidden = true;
  mount.hidden = false;
  status.textContent = "Opening the YouTube player...";
  try {
    const player = await YouTubeDock.create(mount, {
      ...options, width: mount.clientWidth, height: mount.clientHeight,
      onState: (state) => {
        if (entry !== current) return;
        if (state.state === "playing") entry.problem = "";
        refresh(entry, "state");
      },
      onError: (error) => {
        if (entry !== current || error.kind === "stopped") return;
        if (entry.clip && error.videoId && entry.clip !== error.videoId) return;
        entry.problem = error.kind === "autoplay" ? "Press Play inside the YouTube player." : error.message;
        report(entry, "error", { error });
        refresh(entry);
      },
      onClipReady: (value) => {
        if (entry.clip === value.videoId) report(entry, "clipReady", { value });
      },
    });
    if (entry !== current) {
      player.destroy();
      return;
    }
    entry.player = player;
    refresh(entry, "dockReady");
  } catch {
    if (entry !== current) return;
    report(entry, "failed");
    release();
    status.textContent = "The player could not open. Try again from the host screen.";
  }
}

function command(entry, { action, args, seq }) {
  if (seq < entry.seq) return;
  const player = entry.player;
  if (seq !== entry.seq) {
    entry.seq = seq;
    entry.clip = null;
    entry.held = false;
    entry.problem = "";
    entry.upcoming = "";
  }
  switch (action) {
    case "playClip": {
      const [clip, settings] = args;
      entry.clip = clip.videoId;
      player.playClip(clip, (value) => {
        if (entry !== current || seq !== entry.seq) return;
        report(entry, "done", { value });
        // Hold pauses the host clock, not playback. Keep Resume available
        // even if the clip finishes or fails while the clock is held.
        entry.clip = null;
        refresh(entry);
      }, settings);
      break;
    }
    case "pause":
    case "play":
      if (entry.clip || entry.held) entry.held = action === "pause";
      player[action]();
      break;
    case "startMusic":
    case "stopClip":
    case "resumeMusic":
    case "setVolume":
    case "prev":
    case "next":
    case "setShuffle":
    case "stop":
      player[action](...args);
      break;
    case "setUpcoming":
      entry.upcoming = args[0];
      byId("upcoming").textContent = entry.upcoming;
      break;
    default: return;
  }
  refresh(entry);
}

function receive({ data }) {
  if (!bus || !data) return;
  if (data.type === "close") return disconnect("The host closed the DJ player.");
  if (data.type === "ping") {
    lastPing = Date.now();
    connect.disabled = false;
    if (connected) {
      send("djReady");
      refresh(current);
    } else {
      badge.textContent = "Host found";
    }
    return;
  }
  if (!connected) return;
  if (data.type === "create") {
    release();
    const entry = { id: data.id, seq: 0, held: false, player: null, clip: null };
    current = entry;
    // A previous player may still be loading. Never create two at once.
    pending = pending.then(() => create(entry, data.options));
  } else if (current && current.id === data.id) {
    if (data.type === "release") release();
    else if (data.type === "command" && current.player) command(current, data);
  }
}

connect.onclick = () => {
  if (!bus || connect.disabled) return;
  connected = true;
  badge.textContent = "Connected";
  badge.classList.add("live");
  byId("setup").hidden = true;
  byId("deck").hidden = false;
  send("djReady");
};
byId("disconnect").onclick = () => disconnect("Reconnect from the host screen.");
byId("next").onclick = () => {
  if (!current?.player) return;
  current.player.next();
  refresh(current);
};
for (const action of ["skip", "restart", "hold"]) {
  byId(action).onclick = () => {
    const resume = action === "hold" && current?.held;
    if (!current?.clip && !resume) return;
    if (action === "hold") current.held = !current.held;
    report(current, "action", { action: resume ? "resume" : action });
    refresh(current);
  };
}

try {
  if (!/^[a-f0-9]{32}$/.test(session)) throw new Error("No host");
  bus = new BroadcastChannel("studio-live-dj-" + session);
  bus.onmessage = receive;
  send("hello");
  watchdog = setInterval(() => {
    if (Date.now() - lastPing > 7000) disconnect("Host connection lost. Reopen the DJ player from the host screen.");
  }, 1000);
  window.addEventListener("pagehide", () => disconnect("The DJ session ended."), { once: true });
  // (VISIBILITY CHECK)
  document.addEventListener("visibilitychange", () => refresh(current));
  window.addEventListener("resize", () => refresh(current));
} catch {
  disconnect("Open the DJ player from the host screen in a browser that supports BroadcastChannel.");
}
