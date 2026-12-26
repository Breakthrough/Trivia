// Narration and short effects share a host audio device and have separate levels.
import { withBuild } from "../shared/build.js";
import { voiceGain } from "./voice-gains.js";
import { createEffects } from "./effects.js";
import { createEventVoice } from "./event-voice.js";

const AUDIO = new URL("../../audio/", import.meta.url);

async function load(name, signal) {
  const response = await fetch(withBuild(new URL(name, AUDIO).href), { signal });
  if (!response.ok) throw new Error("The voice file is unavailable.");
  return response;
}

async function readClips(folder, signal) {
  const manifest = await (await load(folder + "manifest.json", signal)).json();
  const clips = new Map();
  for (const clip of manifest.clips) {
    const match = /^((?:trivia\.tr|bluff\.bl)-\d{4}\.(?:q|a|fact))\.(?:family|cheeky|rated)\.1$/.exec(clip.id);
    if (match && clip.role === "narrator" && clip.file === clip.id + ".mp3") {
      clips.set(match[1].replaceAll(".", "/"), folder + clip.file);
    }
  }
  return clips;
}

/**
 * Create the host's voice queue. Only a host gesture may unlock Web Audio.
 * @param {(event: import("../game/types.js").GameEvent) => void} dispatch
 */
export function createAudioDirector(dispatch) {
  let context = null;
  let output = null;
  let level = 65;
  let onSpeech = () => {};
  let ready = Promise.resolve();
  let enabled = true;
  const manifests = new Map();
  let generation = 0;
  let queue = Promise.resolve();
  let active = null;
  let narrators = 0;
  const waiting = new Set();
  const effects = createEffects(load);
  const events = createEventVoice({
    load, speech, effects,
    device: () => enabled && level > 0 && !narrators && context?.state === "running" ? { context, output } : null,
  });

  function speech(active) {
    effects.duck(active && level > 0);
    onSpeech(active);
  }

  function getManifest(folder) {
    if (!manifests.has(folder)) {
      const request = new AbortController();
      const timeout = setTimeout(() => request.abort(), 4000);
      manifests.set(folder, readClips(folder, request.signal).catch(() => {
        manifests.delete(folder);
        return null;
      }).finally(() => clearTimeout(timeout)));
    }
    return manifests.get(folder);
  }

  function unlock() {
    try {
      if (!context) {
        context = new AudioContext();
        output = context.createGain();
        output.gain.value = level / 100;
        output.connect(context.destination);
      }
      if (context.state !== "running") {
        // A suspended audio device can take a moment to resume after a pause.
        ready = Promise.race([context.resume(), new Promise((resolve) => setTimeout(resolve, 1500))]).catch(() => {});
      }
      effects.prepare(context);
      if (!enabled || !level) return;
      getManifest("");
      getManifest("bluff/");
      events.prepare();
    } catch {
      // If the browser cannot play sound, captions still follow the engine clock.
    }
  }

  function stop() {
    events.stop();
    narrators = 0;
    waiting.clear();
    generation += 1;
    queue = Promise.resolve();
    if (active) {
      active.request.abort();
      if (active.source) active.source.stop();
      if (active.speaking) speech(false);
      active = null;
    }
  }

  function silence() {
    // Muting cancels the entire queue. Release any phase waiting on a
    // queued line as well as the one currently playing.
    const phases = [...waiting];
    stop();
    for (const phaseId of phases) dispatch({ type: "narrationDone", phaseId, played: false });
  }

  async function speak(effect, ticket) {
    if (ticket !== generation) return;
    let played = false;
    const job = { request: new AbortController(), source: null, phaseId: effect.phaseId, speaking: false };
    active = job;
    try {
      if (!enabled || !level || !context || effect.role !== "narrator") return;
      if (context.state !== "running") unlock();
      await ready;
      const clips = await getManifest(effect.lines[0]?.startsWith("bluff/") ? "bluff/" : "");
      if (!clips || ticket !== generation || context.state !== "running") return;
      const files = effect.lines.map((line) => clips.get(line));
      if (!files.length || files.some((file) => !file)) return;
      // Fetch the answer and fact together. If either is missing, keep the full read time.
      const timeout = setTimeout(() => job.request.abort(), 4000);
      let buffers;
      try {
        buffers = await Promise.all(files.map(async (file) => {
          const response = await load(file, job.request.signal);
          return context.decodeAudioData(await response.arrayBuffer());
        }));
      } finally {
        clearTimeout(timeout);
      }
      for (const [index, buffer] of buffers.entries()) {
        if (ticket !== generation || context.state !== "running") return;
        const source = context.createBufferSource();
        source.buffer = buffer;
        const trim = context.createGain();
        trim.gain.value = voiceGain(effect.lines[index]);
        source.connect(trim);
        trim.connect(output);
        job.source = source;
        if (buffer === buffers[0]) {
          job.speaking = true;
          speech(true);
        }
        await new Promise((resolve) => {
          source.onended = resolve;
          source.start();
        });
        source.disconnect();
        trim.disconnect();
        job.source = null;
      }
      played = true;
    } catch {
      // Missing, blocked and undecodable clips all fall back to the text on screen.
    } finally {
      if (active === job) {
        active = null;
        if (job.speaking) speech(false);
      }
      if (ticket === generation && effect.role === "narrator") narrators -= 1;
      if (ticket === generation && waiting.delete(effect.phaseId)) {
        dispatch({ type: "narrationDone", phaseId: effect.phaseId, played });
      }
    }
  }

  return {
    unlock,
    syncEvents: events.sync,
    setEventCaption: events.setCaption,
    setCohost: events.setCohost,
    lieCue: effects.lieCue,
    setEffectsVolume(value) { effects.setVolume(value, context); },
    setVolume(value) {
      level = Math.max(0, Math.min(100, value));
      if (!level) silence();
      if (output) output.gain.setTargetAtTime(level / 100, context.currentTime, 0.02);
    },
    onSpeech(callback) { onSpeech = callback; },
    isUnlocked: () => context?.state === "running",
    isEnabled: () => enabled && level > 0,
    setEnabled(on) {
      enabled = on;
      if (on) unlock();
      else silence();
    },
    /** @param {import("../game/types.js").Effect} effect */
    handle(effect) {
      if (effect.type === "sfx") effects.play(effect.name);
      if (effect.type === "stopVoice") {
        stop();
        effects.stop();
      }
      if (effect.type === "say") {
        const ticket = generation;
        if (typeof effect.phaseId === "number") waiting.add(effect.phaseId);
        if (effect.role === "narrator") {
          events.stop();
          narrators += 1;
        }
        queue = queue.then(() => speak(effect, ticket));
      }
    },
  };
}
