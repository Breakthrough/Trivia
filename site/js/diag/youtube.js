// No query-string overrides, saved links or autoplay. Only the two Play buttons can connect.
import { inspectYouTubeLink, YouTubeDock } from "../host/youtube.js";
import { showBuild } from "../shared/build.js";

const field = (id) => document.getElementById(id);
const show = (id, text) => { field(id).textContent = text || "-"; };
const reasons = {
  liked: "Liked videos need a public or unlisted playlist.",
  "watch-later": "Save Watch Later videos to a public or unlisted playlist.",
  radio: "Save the radio mix as a playlist first.",
  "album-browse": "Use the album's playlist link.",
  invalid: "Enter a YouTube link or video ID.",
};
let dock = null;
let skips = 0;
let resume = null;
let saved = null;

function log(text) {
  const line = document.createElement("li");
  line.textContent = (performance.now() / 1000).toFixed(2) + "s  " + text;
  const list = field("log");
  list.prepend(line);
  if (list.children.length > 100) list.lastChild.remove();
}

function display() {
  const status = dock?.getStatus();
  const track = dock?.getTrackInfo();
  show("state", dock ? status.mode + " / " + status.state : "Disconnected");
  show("video", track?.videoId);
  show("title", track?.title);
  show("author", track?.author);
  show("time", dock ? status.seconds.toFixed(1) + " / " + track.duration.toFixed(1) + " s" : "");
  show("queue", track?.count ? (track.index + 1) + " of " + track.count : "");
  show("skips", String(skips));
  for (const id of ["prev", "next"]) field(id).disabled = !(track?.count > 1);
  for (const id of ["pause", "play"]) field(id).disabled = !status || status.mode === "idle";
  field("resume").disabled = !saved || status?.mode === "music";
}

function onState({ mode, state, videoId, seconds }) {
  log([mode, state, videoId, seconds.toFixed(2) + "s"].join(" "));
  if (resume && mode === "music" && state === "playing") {
    const duration = Math.round(performance.now() - resume.start) + " ms";
    const position = videoId === resume.videoId ? " at " + seconds.toFixed(2) + " s" : " on another video";
    const description = duration + position + " (saved " + resume.seconds.toFixed(2) + " s)";
    show("timing", description);
    log("Resumed in " + description);
    resume = null;
    saved = null;
  }
  display();
}

function onError({ kind, code, videoId, message, skip }) {
  if (skip && dock?.getStatus().mode === "music") skips++;
  if (kind === "stopped") {
    resume = null;
    saved = null;
  }
  const text = [kind, code, videoId, message].filter(Boolean).join(" ");
  show("notice", text);
  log(text);
  display();
}

function disconnect() {
  dock?.destroy();
  dock = saved = resume = null;
  skips = 0;
  for (const id of ["host", "timing"]) show(id, "");
  show("notice", "Disconnected. Play to connect again.");
  display();
}

async function play(action) {
  const mount = field("player");
  if (!dock) {
    const buttons = ["privacy", "start", "clip-play", "remove"];
    for (const id of buttons) field(id).disabled = true;
    const privacy = field("privacy").checked;
    show("notice", "Connecting to YouTube...");
    try {
      dock = await YouTubeDock.create(mount, {
        privacy, volume: 10, onError, onState,
        onClipReady: ({ videoId, seconds }) => log("Clip ready " + videoId + " at " + seconds.toFixed(2) + " s"),
      });
      const host = new URL(mount.querySelector("iframe").src).hostname;
      show("host", host);
      log("Connected to " + host);
    } catch (error) {
      show("notice", error.message);
      log(error.message);
      return;
    } finally {
      for (const id of buttons) field(id).disabled = false;
    }
  }
  if (!dock.getView().ok) mount.scrollIntoView({ block: "start" });
  show("notice", "Connected. If playback stalls, press Play inside the player.");
  resume = null;
  action();
  display();
}

function readQueue() {
  const links = field("link").value.trim().split(/\r?\n+/).map((text) => inspectYouTubeLink(text));
  for (const { reason, link } of links) {
    if (!link) {
      show("notice", reasons[reason]);
      return null;
    }
  }
  if (links.length === 1) {
    const link = links[0].link;
    show("notice", "Recognized " + (link.listId ? "playlist " + link.listId : "video " + link.videoId));
    return link;
  }
  if (links.some(({ link }) => link.listId || link.startSeconds)) {
    show("notice", "Enter playlists or timed links individually.");
    return null;
  }
  const ids = [...new Set(links.map(({ link }) => link.videoId))];
  show("notice", "Recognized " + ids.length + " distinct video IDs.");
  return ids;
}

field("check").onclick = readQueue;
field("start").onclick = () => {
  const queue = readQueue();
  if (!queue) return;
  play(() => {
    saved = null;
    skips = 0;
    show("timing", "");
    dock.startMusic(queue, { shuffle: field("shuffle").checked });
  });
};
field("clip-play").onclick = () => {
  const { link, reason } = inspectYouTubeLink(field("clip-link").value);
  const startSeconds = field("clip-start").valueAsNumber;
  const endSeconds = field("clip-end").valueAsNumber;
  if (!link?.videoId) return show("notice", reasons[reason] || "Choose one video for the clip.");
  if (!field("clip-start").reportValidity() || !field("clip-end").reportValidity()) return;
  if (startSeconds >= endSeconds) return show("notice", "End must be later than start.");
  play(() => {
    const status = dock.getStatus();
    if (status.mode === "music") saved = status;
    show("timing", "");
    dock.playClip({ videoId: link.videoId, startSeconds, endSeconds }, ({ videoId, ok, error }) => {
      log("Clip " + videoId + (ok ? " finished" : " ended with " + error.kind));
    });
  });
};
field("resume").onclick = () => {
  resume = { ...saved, start: performance.now() };
  if (!dock.resumeMusic()) resume = null;
};
field("shuffle").onchange = () => dock?.setShuffle(field("shuffle").checked);
field("privacy").onchange = field("remove").onclick = disconnect;
for (const id of ["prev", "next", "pause", "play"]) field(id).onclick = () => dock?.[id]();
window.addEventListener("pagehide", disconnect);
showBuild();
display();
setInterval(display, 400);
