// Short host reactions are optional. They fit into an existing pause in the action,
// never dispatch a clock event, and never wait behind a question or a song.
import { lieSlides, lieSlideIndex } from "../game/modes/bluff.js";
import { scorePacing } from "../game/score-pacing.js";
import { ranks } from "../game/scoring.js";
import { voiceGain } from "./voice-gains.js";

function lieCue(slide) {
  if (slide?.kind !== "spotlight") return null;
  if (slide.busted) return "bust";
  if (slide.house) return "housetrap";
  if (slide.rows[0]?.pickers.length >= 2) return "bluffhit";
  return null;
}

function intro(mode, view) {
  if (mode === "draw") return "draw";
  if (mode === "open-book") return "book";
  if (mode !== "music-year") return null;
  if (view.titleOnly) return "title";
  if (view.twoPicks) return "both";
  return view.difficulty === "easy" ? "decade" : "year";
}

async function readEvents(load, folder = "music") {
  const response = await load(folder + "/manifest.json", AbortSignal.timeout(4000));
  const { clips } = await response.json();
  const groups = new Map();
  for (const clip of clips) {
    const match = /^(?:music|cohost)\.([a-z]+)\.[1-9][0-9]*$/.exec(clip.id);
    if (!match || !clip.id.startsWith(folder + ".") || clip.role !== "narrator" || clip.file !== clip.id + ".mp3") continue;
    // Some lines name a specific event. Keep them out of the general rotation.
    const group = clip.id === "music.final.1" ? "set"
      : clip.id.startsWith("music.join.") && clip.id !== "music.join.2" ? "welcome"
      : match[1];
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(clip);
  }
  return groups;
}

export function createEventVoice({ load, device, speech, effects }) {
  let previous = null;
  let active = null;
  let manifest = null;
  let guest = null;
  let duet = true;
  let guestTurn = true;
  let caption = () => {};
  let greeted = false;
  let announcedPair = false;
  const variants = new Map();
  const prepared = new Map();
  let completed = false;
  let lastLieSlide = "";
  let lieQuips = 0;

  function prepare() {
    if (duet && !guest) guest = readEvents(load, "cohost").catch(() => {
      guest = null;
      return null;
    });
    if (!manifest) manifest = readEvents(load).catch(() => {
      manifest = null;
      return null;
    });
    return manifest;
  }

  async function select(name) {
    const main = (await prepare())?.get(name);
    const opening = name.startsWith("open");
    const alternate = !opening && duet && guestTurn && (await guest)?.get(name);
    const pool = duet && alternate?.length ? alternate : main;
    if (!pool?.length) return null;
    const key = (pool === main ? "music/" : "cohost/") + name;
    const index = variants.get(key) ?? Math.floor(Math.random() * pool.length);
    variants.set(key, index);
    const step = opening && pool.length > 1 ? 1 + Math.floor(Math.random() * (pool.length - 1)) : 1;
    return { clip: pool[index % pool.length], key, next: (index + step) % pool.length };
  }

  async function decode(clip, signal) {
    const audio = device();
    if (!audio) return null;
    const response = await load(clip.id.split(".")[0] + "/" + clip.file, signal);
    return audio.context.decodeAudioData(await response.arrayBuffer());
  }

  // Fetch the likely reaction during the reveal, while the result is already
  // public. Playback always follows the engine's actual call on the next board.
  async function warm(name) {
    if (!name || !device() || document.hidden) return;
    const choice = await select(name);
    if (!choice || prepared.has(choice.clip.id)) return;
    const id = choice.clip.id;
    if (prepared.size >= 12) prepared.delete(prepared.keys().next().value);
    const request = decode(choice.clip, AbortSignal.timeout(4500)).catch(() => null);
    prepared.set(id, request);
    if (!await request && prepared.get(id) === request) prepared.delete(id);
  }

  function previewScore(game) {
    const view = game.mode.view;
    if (!view.points || (!game.show?.cycles && view.number >= view.count)) return;
    const seats = game.seats.map((seat) => ({ ...seat, score: seat.score + (view.points[seat.id] || 0) }));
    const rank = ranks(seats);
    for (const seat of seats) seat.rank = rank[seat.id];
    warm(scorePacing({ mode: game.mode, seats, show: game.show }, game, null).line);
    if (!game.show?.cycles) warm("next");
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

  async function speak(name, windowMs) {
    if (!name || active || !device() || document.hidden) return;
    const job = { request: new AbortController() };
    active = job;
    const deadline = performance.now() + Math.min(windowMs ?? 4000, 5000) - 150;
    job.timeout = setTimeout(stop, Math.max(0, deadline - performance.now()));
    try {
      const choice = await select(name);
      if (!choice || active !== job) return;
      const { next, key, clip } = choice;
      job.guest = key.startsWith("cohost/");
      if (job.guest && !duet) return;
      if (performance.now() + clip.ms > deadline) return;
      const cached = await prepared.get(clip.id);
      if (active !== job) return;
      const buffer = cached || await decode(clip, job.request.signal);
      const audio = device();
      if (active !== job || !audio || !buffer || document.hidden || performance.now() + buffer.duration * 1000 > deadline) return;
      const source = audio.context.createBufferSource();
      const trim = audio.context.createGain();
      trim.gain.value = voiceGain(clip.id.replaceAll(".", "/"));
      source.buffer = buffer;
      source.connect(trim);
      trim.connect(audio.output);
      source.start();
      job.source = source;
      job.trim = trim;
      source.onended = () => {
        if (active !== job) return;
        completed = true;
        stop();
      };
      variants.set(key, next);
      guestTurn = !job.guest;
      speech(true);
      caption(job.guest ? "Rae \u00b7 " + clip.text : clip.text);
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
    if (changed) {
      completed = false;
      lastLieSlide = "";
      lieQuips = 0;
    }
    if (changed || game?.paused) stop();
    if (!game || game.paused || document.hidden) return;
    if (!before) {
      greeted = false;
      announcedPair = false;
    }

    // Warm one welcome before the clock starts. A replay draws a different line.
    if (changed && (game.stage === "lobby" || game.stage === "final")) warm("opener");
    if (game.stage === "lobby") {
      const count = game.seats.filter((seat) => seat.connected).length;
      if (before && before.leadId && game.leadId && before.leadId !== game.leadId) speak("captain");
      else if (before && count >= 1 && game.seats.length > before.seats.length) {
        // A pair is enough to start Rapid Fire. The first greeting may
        // already have played before the second phone took a seat.
        if (!announcedPair && count === 2 && game.seats.length === 2 && game.settings?.selected === "rapid-fire") {
          announcedPair = true;
          speak("join", null);
        } else if (!greeted) speak("welcome", null);
        greeted = true;
      }
      return;
    }
    if (game.stage === "final" && changed && before?.phase?.name === "scores") {
      const tied = game.seats.filter((seat) => seat.rank === 1).length > 1;
      speak(tied ? "tie" : before.show?.cycles ? "mixfinish" : before.mode?.id === "music-year" ? "set" : "final");
      return;
    }
    if (game.stage !== "playing" || !game.mode || !game.phase) return;
    const { id, view } = game.mode;
    const { name, remainingMs } = game.phase;
    if (id === "bluff" && name === "lies") {
      const slides = lieSlides(view.reveal || []);
      const current = lieSlideIndex(game.phase, slides);
      const slideKey = game.phaseId + "/" + current.index;
      if (slideKey !== lastLieSlide) {
        stop();
        lastLieSlide = slideKey;
        const cue = lieCue(current.slide);
        if (cue && lieQuips < 2 && current.remainingMs >= 2500) {
          lieQuips += 1;
          speak(cue, current.remainingMs);
        } else if (lieQuips < 2) {
          const upcoming = slides.slice(current.index + 1).map(lieCue).find(Boolean);
          if (upcoming) warm(upcoming);
        }
      }
      return;
    }
    const music = id === "music-year";
    if (music && (name === "identify" || name === "input")) {
      if (changed) effects.musicCue(name === "input" && view.twoPicks ? "date" : "pick");
      else if (remainingMs > 0 && remainingMs <= 3000 && !before.paused
        && Math.ceil(before.phase.remainingMs / 1000) > Math.ceil(remainingMs / 1000)
        && game.seats.some((seat) => seat.connected && !view.answered.includes(seat.id))) effects.musicCue("countdown");
    }
    if (music && changed && name === "reveal") previewScore(game);
    if (!changed && !((music || game.show?.cycles) && before?.paused && !completed)) return;
    if (name === "intro") {
      // Only the first game gets the show welcome. A later handoff keeps
      // the normal instructions. Nothing is added to the four-second clock.
      const starting = before?.stage === "lobby" || before?.stage === "final";
      const cue = intro(id, view);
      const greeting = !game.show?.cycles && cue ? "open" + cue : "opener";
      speak(starting ? greeting : cue, remainingMs);
    } else if (name === "scores") {
      if (music && changed) effects.musicCue("score");
      if (before?.mode?.id === id) speak(game.mode.reaction, remainingMs);
    }
  }

  document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });
  return {
    prepare, stop, sync, setCaption(fn) { caption = fn; },
    setCohost(enabled) {
      duet = enabled;
      if (!duet && active?.guest) stop();
    },
  };
}
