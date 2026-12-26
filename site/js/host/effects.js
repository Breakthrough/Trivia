// Offsets and lengths in the one host-only recording, in seconds. The gaps
// leave headroom for different MP3 decoders at the start and end of each cue.
const cues = new Map([
  ["showStart", [0, 1.33]],
  ["go", [1.95, 0.52]],
  ["reveal", [3.45, 1.24]],
  ["scores", [4.97, 0.53]],
  ["lies", [6.47, 1.04]],
  ["tick", [7.99, 0.26]],
  ["land", [9.58, 1.30]],
  ["final", [11.98, 3.43]],
]);
cues.set("modeEnd", cues.get("scores"));
cues.set("wheel", cues.get("showStart"));

export function createEffects(load) {
  let context;
  let output;
  let buffer;
  let loading = false;
  let speaking = false;
  let level = 0;
  const playing = new Set();

  function gain() {
    return level * (speaking ? 0.35 : 1);
  }

  async function prepare(device) {
    if (!device || !level || loading || buffer) return;
    loading = true;
    try {
      context = device;
      if (!output) {
        output = context.createGain();
        output.gain.value = gain();
        output.connect(context.destination);
      }
      const response = await load("party-effects.mp3");
      buffer = await context.decodeAudioData(await response.arrayBuffer());
    } catch {
      // Late or unavailable effects never hold up the game. Retry on the next gesture.
    } finally {
      loading = false;
    }
  }

  function stop() {
    for (const source of playing) source.stop();
    playing.clear();
  }

  function play(name, rate = 1, volume = 1) {
    const cue = cues.get(name);
    if (!cue || !level || !buffer || context.state !== "running" || document.hidden) return;
    if (name !== "tick") stop();
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    const trim = context.createGain();
    trim.gain.value = volume;
    source.connect(trim);
    trim.connect(output);
    source.onended = () => {
      source.disconnect();
      trim.disconnect();
      playing.delete(source);
    };
    source.start(0, cue[0], cue[1]);
    playing.add(source);
  }

  // The flapper and the landing use the actual animation clock, including pauses.
  document.addEventListener("wheel-sound", (event) => play(event.detail));
  document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });
  return {
    prepare, stop, play,
    // Keep the short prompts behind the music. The second vote steps up in pitch.
    musicCue(name) {
      if (name === "pick") play("go", 1, 0.46);
      if (name === "date") play("go", 1.24, 0.46);
      if (name === "score") play("scores", 1.08, 0.72);
      if (name === "countdown") play("tick", 0.94, 0.22);
    },
    lieCue(index, count, fooled) {
      const progress = index / Math.max(1, count - 1);
      play(fooled ? "lies" : "tick", (fooled ? 0.94 : 0.78) + progress * 0.55);
    },
    setVolume(value, device) {
      level = Math.max(0, Math.min(100, value)) / 100;
      if (!level) stop();
      if (output) output.gain.setTargetAtTime(gain(), context.currentTime, 0.015);
      if (device && !context) prepare(device);
    },
    duck(active) {
      speaking = active;
      if (output) output.gain.setTargetAtTime(gain(), context.currentTime, active ? 0.018 : 0.09);
    },
  };
}
