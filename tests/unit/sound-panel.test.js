// Exercise the host's real playback and game clocks with a synthetic DJ dock.
// A disposable document owns the panel's listeners. No player, audio or storage is used.
import { assert, assertEqual, test } from "../harness.js";
import { join, run } from "../helpers.js";
import { tick } from "../rapid-fire-tools.js";
import { createGame, hostView } from "../../site/js/game/engine.js";
import { modes } from "../../site/js/game/modes/index.js";
import { CLIP_WAIT_MS, LISTEN_MS } from "../../site/js/game/modes/music-year.js";
import { INTRO_SILENT_MS } from "../../site/js/game/phases.js";

async function withPanel(check) {
  const frame = document.createElement("iframe");
  const loaded = new Promise((resolve) => { frame.onload = resolve; });
  const module = new URL("../../site/js/host/sound-panel.js", import.meta.url);
  frame.srcdoc = '<script type="module">import { createSoundPanel } from "' + module + '"; window.createPanel = createSoundPanel;</script>';
  frame.hidden = true;
  document.body.append(frame);
  try {
    await loaded;
    const win = frame.contentWindow;
    Object.defineProperty(win, "localStorage", { value: { getItem: () => null } });
    win.Audio = class { pause() {} };
    const songs = Array.from({ length: 3 }, (_, i) => ({
      id: "id" + i, videoId: "sample0000" + i, title: "Track " + i, artist: "Artist", year: 2000,
      blind: true, targetCount: 1, tone: "family",
    }));
    let state = run(createGame("BKTR", 55), modes, join(1), join(2), {
      type: "startShow", modes: ["music-year"], length: "short", items: { "music-year": songs },
    }, tick(INTRO_SILENT_MS)).state;
    const events = [];
    const player = {
      attempts: 0, offline: false, clips: [],
      connected: () => true,
      async createDock(options) {
        this.attempts++;
        if (this.offline) throw new Error("Simulated outage");
        this.options = options;
        return this;
      },
      playClip({ videoId }, done) { this.clips.push(videoId); this.done = done; },
      getView: () => ({ ok: true }),
      setVolume() {}, stopClip() {}, pause() {}, destroy() {},
    };
    const view = () => hostView(state, modes);
    function update(event) {
      if (event) state = run(state, modes, event).state;
      panel.syncGame(view());
    }
    const panel = win.createPanel({ onSpeech() {}, setVolume() {} }, () => {}, {
      dj: player,
      onMedia(type, phaseId, key) {
        events.push(type);
        queueMicrotask(() => {
          if (!state.paused && view().phaseId === phaseId && view().mode?.view.mediaKey === key) update({ type, phaseId });
        });
      },
    });
    const settle = () => new Promise((resolve) => requestAnimationFrame(resolve));
    await check({ player, update, events, settle, game: () => state, doc: win.document });
  } finally {
    frame.remove();
  }
}

test("a player outage holds the clock and retries the same song without spending reserves", () =>
  withPanel(async ({ player, update, events, settle, game, doc }) => {
    player.offline = true;
    update();
    await settle();
    await settle();
    assertEqual(events, ["pause"]);
    assert(game().paused);
    assert(doc.querySelector(".sound-panel").open);
    assert(/Continue.*retry/i.test(doc.querySelector("#sound-status").textContent));
    update(tick(CLIP_WAIT_MS));
    assertEqual(game().mode.data.reserves, [1, 2]);
    assertEqual(player.attempts, 1);
    doc.querySelector("#sound-done").click();
    player.offline = false;
    update({ type: "resume" });
    await settle();
    assertEqual(player.clips, ["sample00000"]);
    player.options.onClipReady({ videoId: player.clips[0] });
    await settle();
    assertEqual(events, ["pause", "clipReady"]);
    assertEqual(game().phase.remainingMs, LISTEN_MS);
    assertEqual(game().mode.data.reserves, [1, 2]);
  }));

test("one unavailable video spends one reserve and the replacement gets its full listening time", () =>
  withPanel(async ({ player, update, events, settle, game }) => {
    update();
    await settle();
    player.done({ ok: false, error: { kind: "blocked", skip: true } });
    await settle();
    assertEqual(player.clips, ["sample00000", "sample00001"]);
    assertEqual(game().mode.data.reserves, [2]);
    player.options.onClipReady({ videoId: player.clips[1] });
    await settle();
    assertEqual(events, ["clipFailed", "clipReady"]);
    assertEqual(game().phase.remainingMs, LISTEN_MS);
    assert(!game().paused);
  }));

test("a failed player load during a manual pause does not queue another pause on Continue", () =>
  withPanel(async ({ player, update, events, settle, game, doc }) => {
    player.offline = true;
    update();
    update({ type: "pause" });
    await settle();
    await settle();
    assertEqual(events, []);
    assert(game().paused);
    doc.querySelector("#sound-done").click();
    player.offline = false;
    update({ type: "resume" });
    await settle();
    assertEqual(player.clips, ["sample00000"]);
    assert(!game().paused);
    assertEqual(game().mode.data.reserves, [1, 2]);
  }));
