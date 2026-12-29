// Exercise the host's real playback and game clocks with a synthetic DJ dock.
// A disposable document owns the panel's listeners. No player, audio or storage is used.
import { assert, assertEqual, test } from "../harness.js";
import { join, run } from "../helpers.js";
import { tick } from "../rapid-fire-tools.js";
import { createGame, hostView } from "../../site/js/game/engine.js";
import { modes } from "../../site/js/game/modes/index.js";
import { CLIP_WAIT_MS, LISTEN_MS } from "../../site/js/game/modes/music-year.js";
import { INTRO_SILENT_MS } from "../../site/js/game/phases.js";

async function withPanel(check, saved = {}, songExtras = []) {
  const frame = document.createElement("iframe");
  const loaded = new Promise((resolve) => { frame.onload = resolve; });
  const module = new URL("../../site/js/host/sound-panel.js", import.meta.url);
  frame.srcdoc = '<script type="module">import { createSoundPanel } from "' + module + '"; window.createPanel = createSoundPanel;</script>';
  frame.hidden = true;
  document.body.append(frame);
  try {
    await loaded;
    const win = frame.contentWindow;
    Object.defineProperty(win, "localStorage", { value: { getItem: key => saved[key] ?? null } });
    const beat = { playing: false };
    win.Audio = class {
      pause() { beat.playing = false; }
      async play() { beat.playing = true; }
    };
    const songs = Array.from({ length: 3 }, (_, i) => ({
      id: "id" + i, videoId: "sample0000" + i, title: "Track " + i, artist: "Artist", year: 2000,
      blind: true, targetCount: 1, tone: "family", ...(songExtras[i] || {}),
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
    const voice = {
      unlocks: 0, level: 0, onSpeech() {},
      setVolume(level) { this.level = level; },
      isEnabled() { return this.level > 0; },
      setEnabled(enabled) { if (enabled) this.unlocks++; },
    };
    const panel = win.createPanel(voice, () => {}, {
      dj: player,
      onMedia(type, phaseId, key) {
        events.push(type);
        queueMicrotask(() => {
          if (!state.paused && view().phaseId === phaseId && view().mode?.view.mediaKey === key) update({ type, phaseId });
        });
      },
    });
    const settle = () => new Promise((resolve) => requestAnimationFrame(resolve));
    await check({ panel, beat, voice, player, update, events, settle, game: () => state, doc: win.document });
  } finally {
    frame.remove();
  }
}

test("background mute leaves clips independent and raising voice from zero unlocks once", () =>
  withPanel(({ doc, voice }) => {
    assertEqual(doc.querySelector("#music-level").value, "0");
    assertEqual(doc.querySelector("#clip-level").value, "8");
    const slider = doc.querySelector("#voice-level");
    for (const value of [20, 35]) {
      slider.value = String(value);
      slider.dispatchEvent(new Event("input"));
    }
    assertEqual([voice.level, voice.unlocks], [35, 1]);
  }, { "studio.music-level": "0", "studio.voice-level": "0" }));

test("an explicit clip mute survives a reload", () =>
  withPanel(({ doc }) => {
    assertEqual(doc.querySelector("#clip-level").value, "0");
  }, { "studio.clip-level": "0" }));

test("a clip check suspends the beat and releases it after failure or cancellation", () =>
  withPanel(async ({ doc, panel, beat, settle }) => {
    // The detached slot and fake API never load an external frame.
    doc.defaultView.YT = { Player: class { constructor() { throw new Error("Unavailable"); } } };
    doc.querySelector("#play-theme").click();
    await settle();
    assert(beat.playing);
    const slot = doc.createElement("div");
    const preview = () => panel.preview(slot, { videoId: "sample00001" }, () => {});
    const close = preview();
    assert(!beat.playing);
    await settle();
    assert(beat.playing);
    close();
    const cancel = preview();
    assert(!beat.playing);
    cancel();
    assert(beat.playing);
  }));

test("a refused background video releases the dock and permits another attempt", () =>
  withPanel(async ({ doc, player, settle }) => {
    let released = 0;
    player.startMusic = () => false;
    player.destroy = () => released++;
    doc.querySelector("form input").value = "sample00001";
    doc.querySelector("form").requestSubmit();
    await settle();
    assertEqual(released, 1);
    assert(/try again/i.test(doc.querySelector("#sound-status").textContent));
  }));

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

test("an unavailable primary video automatically tries its alternate ID before spending a reserve", () =>
  withPanel(async ({ panel, player, update, events, settle, game }) => {
    update();
    await settle();
    assertEqual(player.clips, ["sample00000"]);
    player.done({ ok: false, error: { kind: "blocked", skip: true } });
    await settle();
    assertEqual(player.clips, ["sample00000", "sampleAlt01"]);
    assertEqual(events, []);
    assertEqual(game().mode.data.reserves, [1, 2]);
    player.options.onClipReady({ videoId: "sampleAlt01" });
    await settle();
    assertEqual(events, ["clipReady"]);
    assertEqual(game().phase.remainingMs, LISTEN_MS);
    assertEqual(game().mode.data.reserves, [1, 2]);
    panel.restartClip();
    assertEqual(player.clips, ["sample00000", "sampleAlt01", "sampleAlt01"]);
  }, {}, [{ fallbackVideoIds: ["sampleAlt01"] }]));

test("when both primary and fallback IDs fail, clipFailed spends one reserve", () =>
  withPanel(async ({ player, update, events, settle, game }) => {
    update();
    await settle();
    player.done({ ok: false, error: { kind: "blocked", skip: true } });
    await settle();
    assertEqual(player.clips, ["sample00000", "sampleAlt01"]);
    assertEqual(events, []);
    player.done({ ok: false, error: { kind: "blocked", skip: true } });
    await settle();
    assertEqual(player.clips, ["sample00000", "sampleAlt01", "sample00001"]);
    assertEqual(game().mode.data.reserves, [2]);
    player.options.onClipReady({ videoId: "sample00001" });
    await settle();
    assertEqual(events, ["clipFailed", "clipReady"]);
    assertEqual(game().phase.remainingMs, LISTEN_MS);
  }, {}, [{ fallbackVideoIds: ["sampleAlt01"] }]));

test("DJ playback continues through reveal and fades only at the end of scores", () =>
  withPanel(async ({ player, update, settle, game, panel }) => {
    const levels = [];
    let stops = 0;
    player.setVolume = (level, duration) => levels.push([level, duration]);
    player.stopClip = () => stops++;
    player.play = () => {};
    update();
    await settle();
    player.options.onClipReady({ videoId: player.clips[0] });
    await settle();
    for (const name of ["input", "reveal", "scores"]) {
      update(tick(game().phase.remainingMs));
      assertEqual(game().phase.name, name);
      assertEqual(stops, 0);
    }
    update(tick(game().phase.remainingMs - 1500));
    assertEqual(levels.at(-1)[0], 0);
    assert(Math.abs(levels.at(-1)[1] - 1500) < 50);
    update({ type: "pause" });
    update({ type: "resume" });
    assertEqual(levels.at(-1)[0], 0);
    assertEqual(player.clips, ["sample00000"]);
    panel.restartClip();
    assertEqual(player.clips.length, 1);
    player.destroy = () => stops++;
    update(tick(1500));
    assertEqual(game().stage, "final");
    assertEqual(stops, 1);
  }));
