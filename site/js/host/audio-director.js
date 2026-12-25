// Host speech only. The engine owns the read time when a line cannot play.
import { withBuild } from "../shared/build.js";

const AUDIO = new URL("../../audio/", import.meta.url);

async function load(name, signal) {
  const response = await fetch(withBuild(new URL(name, AUDIO).href), { signal });
  if (!response.ok) throw new Error("The voice file is unavailable.");
  return response;
}

async function readClips(signal) {
  const manifest = await (await load("manifest.json", signal)).json();
  const clips = new Map();
  for (const clip of manifest.clips) {
    const match = /^(trivia\.tr-\d{4}\.(?:q|a|fact))\.(?:family|cheeky|rated)\.1$/.exec(clip.id);
    if (match && clip.role === "narrator" && clip.file === clip.id + ".mp3") {
      clips.set(match[1].replaceAll(".", "/"), clip.file);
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
  let enabled = true;
  let manifest = null;
  let generation = 0;
  let queue = Promise.resolve();
  let active = null;

  function unlock() {
    if (!enabled) return;
    try {
      if (!context) context = new AudioContext();
      if (context.state !== "running") context.resume().catch(() => {});
      if (!manifest) {
        const request = new AbortController();
        const timeout = setTimeout(() => request.abort(), 4000);
        manifest = readClips(request.signal).catch(() => {
          manifest = null;
          return null;
        }).finally(() => clearTimeout(timeout));
      }
    } catch {
      // If the browser cannot play sound, captions still follow the engine clock.
    }
  }

  function stop() {
    generation += 1;
    queue = Promise.resolve();
    if (active) {
      active.request.abort();
      if (active.source) active.source.stop();
      active = null;
    }
  }

  async function speak(effect, ticket) {
    if (ticket !== generation) return;
    let played = false;
    const job = { request: new AbortController(), source: null, phaseId: effect.phaseId };
    active = job;
    try {
      if (!enabled || !context || effect.role !== "narrator") return;
      const clips = await manifest;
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
      for (const buffer of buffers) {
        if (ticket !== generation || context.state !== "running") return;
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        job.source = source;
        await new Promise((resolve) => {
          source.onended = resolve;
          source.start();
        });
        source.disconnect();
        job.source = null;
      }
      played = true;
    } catch {
      // Missing, blocked and undecodable clips all fall back to the text on screen.
    } finally {
      if (active === job) active = null;
      if (ticket === generation && effect.phaseId !== null) {
        dispatch({ type: "narrationDone", phaseId: effect.phaseId, played });
      }
    }
  }

  return {
    unlock,
    isUnlocked: () => context?.state === "running",
    isEnabled: () => enabled,
    setEnabled(on) {
      enabled = on;
      if (on) unlock();
      else {
        const phaseId = active?.phaseId;
        stop();
        if (typeof phaseId === "number") dispatch({ type: "narrationDone", phaseId, played: false });
      }
    },
    /** @param {import("../game/types.js").Effect} effect */
    handle(effect) {
      if (effect.type === "stopVoice") stop();
      if (effect.type === "say") {
        const ticket = generation;
        queue = queue.then(() => speak(effect, ticket));
      }
    },
  };
}
