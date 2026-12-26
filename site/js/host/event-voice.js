// Short host reactions are optional. They fit into an existing pause in the action,
// never dispatch a clock event, and never wait behind a question or a song.
import { voiceGain } from "./voice-gains.js";

function intro(mode, view) {
  if (mode === "draw") return "draw";
  if (mode === "open-book") return "book";
  if (mode !== "music-year") return null;
  if (view.titleOnly) return "title";
  if (view.twoPicks) return "both";
  return view.difficulty === "easy" ? "decade" : "year";
}

async function readEvents(load) {
  const response = await load("music/manifest.json", AbortSignal.timeout(4000));
  const { clips } = await response.json();
  const groups = new Map();
  for (const clip of clips) {
    const match = /^music\.([a-z]+)\.[1-9][0-9]*$/.exec(clip.id);
    if (!match || clip.role !== "narrator" || clip.file !== clip.id + ".mp3") continue;
    // Some lines name a specific event. Keep them out of the general rotation.
    const group = clip.id === "music.final.1" ? "set" : match[1] === "join" && clip.id !== "music.join.2" ? "welcome" : match[1];
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(clip);
  }
  return groups;
}

export function createEventVoice({ load, device, speech, effects }) {
  let previous = null;
  let active = null;
  let manifest = null;
  let caption = () => {};
  let greeted = false;
  const variants = new Map();

  function prepare() {
    if (!manifest) manifest = readEvents(load).catch(() => {
      manifest = null;
      return null;
    });
    return manifest;
  }

  function stop() {
    const job = active;
    if (!job) return;
    active = null;
    clearTimeout(job.timeout);
    job.request.abort();
    if (job.source) {
      job.source.onended = null;
      job.source.stop();
      job.source.disconnect();
      job.trim.disconnect();
      speech(false);
      caption("");
    }
  }

  async function speak(name, windowMs, variant) {
    if (!name || active || !device() || document.hidden) return;
    const job = { request: new AbortController() };
    active = job;
    const deadline = performance.now() + Math.min(windowMs ?? 4000, 4000) - 150;
    job.timeout = setTimeout(stop, Math.max(0, deadline - performance.now()));
    try {
      const pool = (await prepare())?.get(name);
      if (!pool?.length || active !== job) return;
      const index = variant ?? variants.get(name) ?? Math.floor(Math.random() * pool.length);
      const clip = pool[index % pool.length];
      if (performance.now() + clip.ms > deadline) return;
      const response = await load("music/" + clip.file, job.request.signal);
      const audio = device();
      if (active !== job || !audio) return;
      const buffer = await audio.context.decodeAudioData(await response.arrayBuffer());
      if (active !== job || !device() || document.hidden || performance.now() + buffer.duration * 1000 > deadline) return;
      const source = audio.context.createBufferSource();
      const trim = audio.context.createGain();
      trim.gain.value = voiceGain(clip.id.replaceAll(".", "/"));
      source.buffer = buffer;
      source.connect(trim);
      trim.connect(audio.output);
      source.start();
      job.source = source;
      job.trim = trim;
      source.onended = () => { if (active === job) stop(); };
      variants.set(name, index + 1);
      speech(true);
      caption(clip.text);
    } catch {
      // Late, missing or undecodable lines are simply skipped.
    } finally {
      if (active === job && !job.source) stop();
    }
  }

  function sync(game) {
    const before = previous?.room === game?.room ? previous : null;
    previous = game;
    const changed = !before || before.stage !== game?.stage || before.phaseId !== game?.phaseId;
    if (changed || game?.paused) stop();
    if (!game || game.paused || document.hidden) return;
    if (!before) greeted = false;

    if (game.stage === "lobby") {
      const count = game.seats.filter((seat) => seat.connected).length;
      if (before && before.leadId && game.leadId && before.leadId !== game.leadId) speak("captain");
      else if (!greeted && before && count >= 1 && game.seats.length > before.seats.length) {
        greeted = true;
        speak(count === 2 && game.seats.length === 2 && game.settings?.selected === "rapid-fire" ? "join" : "welcome", null);
      }
      return;
    }
    if (game.stage === "final" && changed && before?.phase?.name === "scores") {
      const tied = game.seats.filter((seat) => seat.rank === 1).length > 1;
      speak(tied ? "tie" : before.mode?.id === "music-year" ? "set" : "final");
      return;
    }
    if (game.stage !== "playing" || !game.mode || !game.phase) return;
    const { id, view } = game.mode;
    const { name, remainingMs } = game.phase;
    const music = id === "music-year";
    if (music && (name === "identify" || name === "input")) {
      if (changed) effects.musicCue(name === "input" && view.twoPicks ? "date" : "pick");
      else if (remainingMs > 0 && remainingMs <= 3000 && !before.paused
        && Math.ceil(before.phase.remainingMs / 1000) > Math.ceil(remainingMs / 1000)
        && game.seats.some((seat) => seat.connected && !view.answered.includes(seat.id))) effects.musicCue("countdown");
    }
    if (!changed) return;
    if (name === "intro") {
      speak(intro(id, view), remainingMs);
    } else if (name === "scores") {
      if (music) effects.musicCue("score");
      if (before?.mode?.id === id) speak(game.mode.reaction, remainingMs);
    }
  }

  document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });
  return { prepare, stop, sync, setCaption(fn) { caption = fn; } };
}
