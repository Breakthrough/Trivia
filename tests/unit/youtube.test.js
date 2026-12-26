// All video IDs and player events are synthetic. The iframe never opens a remote address.
import { assert, assertEqual, test } from "../harness.js";
import { inspectYouTubeLink, parseYouTubeLink, suggestedStartSeconds, YouTubeDock } from "../../site/js/host/youtube.js?mock";
import { previewVideo } from "../../site/js/host/sound-panel.js";

const ids = Array.from({ length: 9 }, (_, n) => "sample0000" + n);
const playlist = "PLabcdefghijk123456";
const pause = (time = 0) => new Promise((resolve) => setTimeout(resolve, time));

test("music browse links become playlist IDs and watch times keep their units", () => {
  for (const listId of [playlist, "OLAK5uy_ABCDEFGHIJK"]) {
    assertEqual(inspectYouTubeLink("https://music.youtube.com/browse/VL" + listId), {
      link: { videoId: "", listId, startSeconds: 0, index: 0 }, reason: null,
    });
  }
  assertEqual(parseYouTubeLink("https://youtu.be/" + ids[0] + "?t=1h2m3s&list=" + playlist + "&index=3"),
    { videoId: ids[0], listId: playlist, startSeconds: 3723, index: 2 });
  assertEqual(parseYouTubeLink("youtube.com/watch?v=" + ids[1] + "#t=1m"), {
    videoId: ids[1], listId: "", startSeconds: 60, index: 0,
  });
  assertEqual(parseYouTubeLink("youtube.com/embed/videoseries?list=" + playlist).videoId, "");
  assertEqual(parseYouTubeLink("https://example.invalid/watch?v=" + ids[1]), null);
  assertEqual([0, 1, 55, 89, 90, 240].map(suggestedStartSeconds), [0, 0, 13, 22, 30, 30]);
});

test("personal lists, radio and album links explain why they cannot be queued", () => {
  for (const [path, reason] of [["playlist?list=LL", "liked"], ["browse/VLLM", "liked"],
    ["playlist?list=LM", "liked"], ["watch?list=RDabcdefghi", "radio"],
    ["playlist?list=RDCLAK5uy_abcdef", "radio"], ["playlist?list=WL", "watch-later"],
    ["browse/MPREb_12345", "album-browse"], ["browse/unknown", "invalid"]]) {
    const url = "https://music.youtube.com/" + path;
    assertEqual(inspectYouTubeLink(url), { link: null, reason });
    assertEqual(parseYouTubeLink(url), null);
  }
  const one = "https://music.youtube.com/watch?v=" + ids[1] + "&list=LL";
  assertEqual(inspectYouTubeLink(one).reason, "liked");
  assertEqual(parseYouTubeLink(one).videoId, ids[1]);
  assertEqual(parseYouTubeLink(one).listId, "");
});

let player;

class FakePlayer {
  constructor(frame, { events }) {
    // create() appends to a detached mount. Clear the source before mounting it.
    assert(!frame.isConnected);
    frame.removeAttribute("src");
    player = this;
    this.events = events;
    this.seconds = 0;
    this.id = "";
    this.loads = [];
    this.cues = [];
    this.pauses = 0;
    this.resumes = 0;
    if (!FakePlayer.deferReady) queueMicrotask(events.onReady);
  }
  state(data) { this.events.onStateChange({ data }); }
  error(data) { this.events.onError({ data }); }
  cuePlaylist(options) { this.cues.push(options); }
  getPlaylist() { return ids.slice(); }
  loadVideoById(options) {
    this.loads.push(options);
    this.id = options.videoId;
    this.seconds = options.startSeconds;
  }
  getVideoData() { return { video_id: this.id, title: "Track", author: "Author" }; }
  getVideoUrl() { return "https://youtu.be/" + this.id; }
  getDuration() { return 120; }
  getCurrentTime() { return this.seconds; }
  getVolume() { return 0; }
  isMuted() { return true; }
  setVolume() {}
  unMute() {}
  pauseVideo() { this.pauses++; this.state(2); }
  playVideo() { this.resumes++; this.state(1); }
  stopVideo() { this.state(-1); }
  destroy() { this.destroyed = true; }
}

async function withDock(check) {
  const previous = window.YT;
  window.YT = { Player: FakePlayer };
  const mount = document.createElement("div");
  mount.style.cssText = "position:fixed;inset:0 auto auto 0;z-index:99999";
  const errors = [];
  const ready = [];
  let dock;
  try {
    dock = await YouTubeDock.create(mount, {
      width: 320, height: 210, volume: 0,
      onError: (error) => errors.push(error.kind),
      onClipReady: (info) => ready.push(info),
    });
    document.body.append(mount);
    await check(dock, errors, ready);
  } finally {
    dock?.destroy();
    mount.remove();
    if (previous === undefined) delete window.YT;
    else window.YT = previous;
  }
}

test("cancelling an opening player immediately frees just its own slot and ignores late callbacks", async () => {
  const previous = window.YT;
  window.YT = { Player: FakePlayer };
  const panel = document.createElement("div");
  const slot = document.createElement("div");
  const other = document.createElement("div");
  panel.append(slot);
  let dock;
  try {
    const early = YouTubeDock.create(slot).catch((error) => error.name);
    YouTubeDock.cancelPending(panel);
    FakePlayer.deferReady = true;
    const loading = YouTubeDock.create(slot).catch((error) => error.name);
    assertEqual(await early, "AbortError");
    assertEqual(slot.childElementCount, 1);
    const stale = player;
    YouTubeDock.cancelPending(other);
    assert(!stale.destroyed);
    assert(await YouTubeDock.create(other).then(() => false, (error) => /already/.test(error.message)));
    YouTubeDock.cancelPending(panel);
    assert(stale.destroyed);
    assertEqual(slot.childElementCount, 0);
    FakePlayer.deferReady = false;
    dock = await YouTubeDock.create(other);
    assertEqual(await loading, "AbortError");
    stale.events.onReady();
    stale.error(150);
    YouTubeDock.cancelPending(other);
    assert(!player.destroyed);
    assert(await YouTubeDock.create(slot).then(() => false, (error) => /already/.test(error.message)));
  } finally {
    FakePlayer.deferReady = false;
    YouTubeDock.cancelPending(panel);
    YouTubeDock.cancelPending(other);
    dock?.destroy();
    if (previous === undefined) delete window.YT;
    else window.YT = previous;
  }
});

test("a playlist cues once, skips blocked clusters, then exhausts without a loop", () => withDock((dock, errors) => {
  assert(dock.startMusic(playlist));
  player.state(5);
  player.state(5);
  assertEqual(player.loads.length, 1);
  for (const code of [150, 101, 2, 100, 5, 150, 150]) player.error(code);
  assertEqual(player.id, ids[7]);
  player.state(1);
  player.state(0);
  assertEqual(player.id, ids[8]);
  assert(dock.prev());
  assertEqual(player.id, ids[7]);
  assert(dock.next());
  assertEqual(player.id, ids[8]);
  player.error(150);
  assertEqual(player.id, ids[7]);
  player.error(150);
  assertEqual(player.cues.length, 1);
  assertEqual(dock.getStatus().mode, "idle");
  assertEqual(errors.at(-1), "stopped");
  assert(!dock.next());
}));

test("a shuffled queue visits each unique track and avoids a repeat on wraparound", () => withDock((dock) => {
  assert(dock.startMusic([...ids, ids[0]], { shuffle: true }));
  for (let i = 1; i <= ids.length; i++) dock.next();
  assertEqual(new Set(player.loads.slice(0, -1).map((row) => row.videoId)).size, ids.length);
  assert(player.id !== player.loads.at(-2).videoId);
  const before = player.id;
  dock.setShuffle(false);
  const index = ids.indexOf(before);
  assertEqual(dock.getTrackInfo(), {
    videoId: before, title: "Track", author: "Author", duration: 120, index, count: ids.length, shuffle: false,
  });
  dock.next();
  assertEqual(player.id, ids[(index + 1) % ids.length]);
  dock.setShuffle(true);
  assertEqual(player.loads.length, ids.length + 2);
}));

test("a quiz clip preserves the exact playlist position without cueing again", () => withDock((dock) => {
  const link = parseYouTubeLink("https://youtu.be/" + ids[4] + "?t=18&list=" + playlist);
  dock.startMusic(link);
  player.state(5);
  assertEqual(player.loads[0], { videoId: ids[4], startSeconds: 18 });
  player.state(1);
  player.seconds = 37.5;
  dock.pause();
  dock.playClip({ videoId: ids[8], startSeconds: 0, endSeconds: 20 }, () => {});
  assert(!dock.next());
  dock.stopClip();
  dock.playClip({ videoId: ids[6], startSeconds: 5, endSeconds: 25 }, () => {});
  player.error(150);
  assert(dock.resumeMusic());
  assertEqual(player.loads.at(-1), { videoId: ids[4], startSeconds: 37.5 });
  assertEqual(player.cues.length, 1);
}));

test("a clip signals readiness once for the expected playing video near its start", () => withDock(async (dock, errors, ready) => {
  const done = [];
  const clip = { videoId: ids[3], startSeconds: 30, endSeconds: 80 };
  dock.playClip(clip, (result) => done.push(result));
  player.id = ids[0];
  player.state(1);
  assertEqual(ready, []);
  player.id = clip.videoId;
  player.seconds = 0;
  player.state(1);
  assertEqual(ready, []);
  player.state(2);
  player.seconds = 28;
  await pause(240);
  assertEqual(ready, []);
  player.seconds = 20;
  player.state(1);
  player.seconds = 30;
  await pause(240);
  assertEqual(ready, [{ videoId: ids[3], seconds: 30 }]);
  player.state(1);
  player.state(0);
  assertEqual(ready.length, 1);
  assertEqual(done.length, 1);
  assert(done[0].ok);
  assertEqual(errors, []);
}));

test("an out-of-range clip fails once on its own end without waiting for the game timeout", () => withDock((dock, errors, ready) => {
  const done = [];
  const clip = { videoId: ids[3], startSeconds: 30, endSeconds: 80 };
  dock.playClip(clip, (result) => done.push(result), { waitMs: null });
  player.state(0); // Earlier track ended, but the requested range is valid.
  player.id = ids[1];
  player.getDuration = () => 29;
  player.state(0); // An unrelated short video.
  assertEqual(done, []);
  player.id = clip.videoId;
  player.seconds = 29; // Within the two-second ready tolerance, but before the requested seek.
  player.state(1);
  player.state(0);
  player.state(0);
  assertEqual(ready, []);
  assertEqual(errors, ["invalid"]);
  assertEqual(done.length, 1);
  assert(!done[0].ok && done[0].error.skip);
  assertEqual(done[0].videoId, clip.videoId);
  assertEqual(dock.getStatus().mode, "idle");
}));

test("a late player event cannot restart the dock after closing", () => withDock((dock, errors, ready) => {
  dock.startMusic(ids);
  player.state(1);
  dock.destroy();
  player.state(0);
  player.error(150);
  player.events.onAutoplayBlocked();
  assertEqual(player.loads.length, 1);
  assertEqual(errors, []);
  assertEqual(ready, []);
}));

test("closing a still-loading clip frees the slot even if the iframe API is gone", () => withDock(async (dock) => {
  const done = [];
  dock.playClip({ videoId: ids[0], startSeconds: 0, endSeconds: 10 }, (result) => done.push(result));
  const old = player;
  old.getCurrentTime = () => { throw new Error("Player not ready"); };
  old.destroy = () => { throw new Error("Frame detached"); };
  dock.destroy();
  assertEqual(done.map((result) => [result.error.kind, result.seconds]), [["stopped", 0]]);
  const next = await YouTubeDock.create(document.createElement("div"));
  try {
    old.state(1);
    old.error(150);
    assert(!player.destroyed);
    assertEqual(done.length, 1);
  } finally {
    next.destroy();
  }
}));

test("a stalled clip still reports its timeout if the iframe stops accepting commands", () =>
  withDock(async (dock) => {
    const done = [];
    dock.playClip({ videoId: ids[0], startSeconds: 0, endSeconds: 0.01 },
      (result) => done.push(result.error.kind), { waitMs: 0 });
    player.pauseVideo = () => { throw new Error("Frame detached"); };
    await pause(40);
    assertEqual(done, ["timeout"]);
  }));

test("an error before player readiness frees the slot and late events cannot affect a retry", async () => {
  const previous = window.YT;
  window.YT = { Player: FakePlayer };
  const slot = document.createElement("div");
  let next;
  try {
    FakePlayer.deferReady = true;
    const opening = YouTubeDock.create(slot).catch((error) => error.message);
    await pause();
    const stale = player;
    stale.error(150);
    assert(stale.destroyed && !slot.childElementCount);
    assert(/could not open/.test(await opening));
    FakePlayer.deferReady = false;
    next = await YouTubeDock.create(slot);
    stale.events.onReady();
    stale.error(150);
    assert(!player.destroyed && slot.childElementCount === 1);
  } finally {
    FakePlayer.deferReady = false;
    YouTubeDock.cancelPending(slot);
    next?.destroy();
    if (previous === undefined) delete window.YT;
    else window.YT = previous;
  }
});

async function withPreview(check, hidden = false) {
  const previous = window.YT;
  window.YT = { Player: FakePlayer };
  const dialog = document.createElement("dialog");
  const slot = document.createElement("div");
  dialog.append(slot);
  slot.hidden = hidden;
  const messages = [];
  let close;
  try {
    // Leave the dialog detached until the fake has removed the iframe source.
    FakePlayer.deferReady = true;
    close = previewVideo(slot, { videoId: ids[0] }, (text) => messages.push(text),
      { privacy: true, volume: 0 }, YouTubeDock);
    await pause();
    assert(slot.querySelector("iframe:not([src])"));
    document.body.append(dialog);
    dialog.showModal();
    player.events.onReady();
    await pause();
    await check(messages, slot, close);
  } finally {
    FakePlayer.deferReady = false;
    close?.();
    dialog.remove();
    if (previous === undefined) delete window.YT;
    else window.YT = previous;
  }
}

test("a hidden preview inside its own dialog reports how to retry and releases the player", () =>
  withPreview((messages, slot) => {
    assertEqual(player.loads.length, 0);
    assert(/visible/i.test(messages.at(-1)) && /again/i.test(messages.at(-1)));
    assert(player.destroyed && !slot.childElementCount);
  }, true));

test("a preview hidden during playback pauses and can finish when visible again", () =>
  withPreview((messages, slot) => {
    player.state(1);
    slot.hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    assertEqual(player.pauses, 1);
    assert(/visible/.test(messages.at(-1)) && !player.destroyed);
    slot.hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    assertEqual(player.resumes, 1);
    player.state(0);
    assert(/finished/.test(messages.at(-1)));
  }));

test("preview allows manual play after autoplay blocking, then releases failed clips", () =>
  withPreview((messages, slot) => {
    assertEqual(player.loads.length, 1);
    player.events.onAutoplayBlocked();
    assert(/Press Play/.test(messages.at(-1)) && !player.destroyed);
    player.state(1);
    assert(/Playback started/.test(messages.at(-1)));
    player.getVideoData = () => { throw new Error("Video metadata unavailable"); };
    player.error(150);
    assert(/does not play/.test(messages.at(-1)));
    assert(player.destroyed && !slot.childElementCount);
    const count = messages.length;
    player.events.onAutoplayBlocked();
    assertEqual(messages.length, count);
  }));

test("a single link loops at its offset and identity errors stop the queue", () => withDock((dock, errors) => {
  assert(dock.startMusic("https://youtu.be/" + ids[2] + "?t=42"));
  player.state(1);
  player.state(0);
  assertEqual(player.loads[1], { videoId: ids[2], startSeconds: 42 });
  assert(!dock.next());
  dock.startMusic(ids);
  player.error(153);
  assertEqual(dock.getStatus().mode, "idle");
  assertEqual(errors, ["identity", "stopped"]);
}));

test("a modal pauses the dock quietly and only resumes an active track", () => withDock(async (dock, errors) => {
  const dialog = document.createElement("dialog");
  document.body.append(dialog);
  try {
    dock.startMusic(ids);
    player.state(1);
    dialog.showModal();
    await pause();
    assertEqual(player.pauses, 1);
    assertEqual(errors, []);
    dialog.close();
    await pause();
    assertEqual(player.resumes, 1);
    dialog.showModal();
    await pause();
    dock.pause();
    dialog.close();
    await pause();
    assertEqual(player.resumes, 1);
  } finally {
    dialog.remove();
  }
}));

test("an interrupted track waits for visibility at a Mix handoff", () => withDock(async (dock, errors) => {
  const dialog = document.createElement("dialog");
  document.body.append(dialog);
  try {
    assert(dock.startMusic(ids));
    player.state(1);
    player.seconds = 23;
    dock.playClip({ videoId: ids[7], startSeconds: 10, endSeconds: 22 }, () => {});
    dock.stopClip();
    dialog.showModal();
    const count = player.loads.length;
    assert(dock.resumeMusic());
    await pause();
    assertEqual(player.loads.length, count);
    dialog.close();
    await pause(40);
    assertEqual(player.loads.length, count + 1);
    assertEqual(player.loads.at(-1), { videoId: ids[0], startSeconds: 23 });
    assertEqual(errors, ["stopped"]);
  } finally {
    dialog.remove();
  }
}));

test("a playlist interrupted while cueing defers the next lookup until visible", () => withDock(async (dock) => {
  const dialog = document.createElement("dialog");
  document.body.append(dialog);
  try {
    assert(dock.startMusic(playlist));
    dock.playClip({ videoId: ids[6], startSeconds: 1, endSeconds: 25 }, () => {});
    dock.stopClip();
    dialog.showModal();
    assert(dock.resumeMusic());
    await pause();
    assertEqual(player.cues.length, 1);
    dialog.close();
    await pause(40);
    assertEqual(player.cues.length, 2);
  } finally {
    dialog.remove();
  }
}));

test("one startup error 2 from an empty iframe is ignored across idle, music and clip, while real error 2 fails", async () => {
  await withDock((dock, errors) => {
    const done = [];
    const clip = { videoId: ids[3], startSeconds: 20, endSeconds: 80 };
    player.loadVideoById = (options) => { player.loads.push(options); };
    player.id = "";
    dock.playClip(clip, (result) => done.push(result), { waitMs: null });
    // First empty-iframe startup error 2 before any state change or video_id is ignored once.
    player.error(2);
    assertEqual(done, []);
    assertEqual(errors, []);
    assertEqual(dock.getStatus().mode, "clip");
    // A second error 2 on the same empty iframe is NOT swallowed.
    player.error(2);
    assertEqual(errors, ["invalid"]);
    assertEqual(done.length, 1);
    assert(!done[0].ok && done[0].error.code === 2 && done[0].error.skip);
  });
  await withDock((dock, errors) => {
    // Also ignored once in idle/music mode before any state or video_id arrives.
    player.id = "";
    player.error(2);
    assertEqual(errors, []);
    assert(dock.startMusic(playlist));
    player.state(5);
    player.error(2);
    assertEqual(errors, ["invalid"]);
  });
});
