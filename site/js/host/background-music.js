// Each set of five gets one beat. The fade envelope and speech ducking are
// independent, so finishing a narration cannot bring music back over a clip.
import { withBuild } from "../shared/build.js";

export const themes = [
  ["studio-night", "Studio Night"], ["velvet-relay", "Velvet Relay"],
  ["neon-intermission", "Neon Intermission"], ["pocket-radio", "Pocket Radio"],
  ["lucky-break", "Lucky Break"],
  ["side-door", "Side Door"],
  ["coconut-club", "Coconut Club"],
  ["moon-buggy", "Moon Buggy"],
  ["honeycomb", "Honeycomb"],
  ["blue-hour", "Blue Hour"],
  ["hot-streak", "Hot Streak"],
  ["paper-planes", "Paper Planes"],
  ["low-stakes", "Low Stakes"],
  ["pinball-lane", "Pinball Lane"],
  ["copper-penny", "Copper Penny"],
  ["catwalk", "Catwalk"],
  ["night-market", "Night Market"],
  ["lime-light", "Lime Light"],
  ["clockwork", "Clockwork"],
  ["sunday-drive", "Sunday Drive"],
];

export function createBackgroundMusic(onError) {
  const audio = new Audio();
  const silent = audio.muted;
  audio.loop = true;
  audio.preload = "none";
  let selected = "";
  const ids = themes.map(([id]) => id);
  let recent = [];
  try {
    const stored = JSON.parse(localStorage.getItem("studio.beats") || "null");
    const list = Array.isArray(stored) ? stored : [localStorage.getItem("studio.last-beat")];
    recent = [...new Set(list.filter((id) => ids.includes(id)))];
  } catch { /* optional */ }
  let requested = false;
  let level = 0, envelope = 0;
  let animation = 0, generation = 0;

  function apply() {
    const value = level * envelope;
    audio.muted = silent || value === 0;
    audio.volume = value;
  }
  function ramp(target, duration) {
    cancelAnimationFrame(animation);
    const from = envelope;
    const start = performance.now();
    function frame() {
      const t = duration ? Math.min(1, Math.max(0, (performance.now() - start) / duration)) : 1;
      const ease = t * t * (3 - 2 * t);
      envelope = from + (target - from) * ease;
      apply();
      if (t < 1) animation = requestAnimationFrame(frame);
      else if (!target) audio.pause();
    }
    frame();
  }
  function silence(duration = 0) {
    generation++;
    requested = false;
    ramp(0, duration);
  }
  function choose(value) {
    // Only a beat that actually started belongs in the shuffle history.
    if (recent.length >= ids.length) recent = recent.slice(-1);
    const pool = ids.filter((id) => !recent.includes(id));
    const id = value === "shuffle" ? pool[Math.floor(Math.random() * pool.length)] : value;
    if (selected !== id) silence();
    selected = id;
  }
  function name() {
    return themes.find(([id]) => id === selected)?.[1] || "Background music";
  }
  function fail() {
    if (!requested) return;
    silence();
    onError();
  }
  audio.onerror = fail;
  async function play() {
    requested = true;
    const ticket = ++generation;
    const url = withBuild(new URL("../../audio/" + selected + ".mp3", import.meta.url).href);
    if (audio.src !== url || audio.error) audio.src = url;
    cancelAnimationFrame(animation);
    try {
      apply();
      // Some browsers ignore volume. Stay silent there instead of playing loud.
      if (audio.volume > level * envelope + 0.001) return fail();
      await audio.play();
      // A pending play can resolve after Stop. Never interrupt a newer
      // request or the tail of a fade on this same audio element.
      if (generation !== ticket || !requested) {
        if (!requested && !envelope) audio.pause();
        return;
      }
      if (selected !== recent[recent.length - 1]) {
        recent = [...recent.filter((id) => id !== selected), selected];
        try { localStorage.setItem("studio.beats", JSON.stringify(recent)); } catch { /* optional */ }
      }
      ramp(1, 650);
    } catch {
      if (generation === ticket) fail();
    }
  }

  return {
    choose, name, silence,
    level: () => level,
    setLevel(value) { level = value; apply(); },
    setPlaying(wanted, immediate = false) {
      if (!wanted && immediate && (requested || envelope)) silence();
      if (requested === wanted) return;
      if (wanted) play();
      else silence(650);
    },
  };
}
