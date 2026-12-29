import { games, cycles, defaultLineup, longLengths, mixTotals, validLineup } from "../game/show-options.js";
import { AVATARS } from "../shared/avatars.js";
import { cleanText, LIMITS } from "../shared/protocol.js";

const KEY = "studio.host.v1";
const choices = {
  selected: [...games, "mix"],
  cycles: [2, ...cycles.filter((n) => n !== 2)],
  mixTotal: [0, ...mixTotals],
  length: ["full", "short", ...longLengths],
  triviaLevel: ["mixed", "easy", "medium", "hard"],
  bluffLevel: ["hard", "medium"],
  decoyMode: ["blend", "room", "forge"],
};

// Only small scalar preferences belong here. Room state, ratings, Google
// authorization and playlists have their own lifetimes.
export function hostDefaults() {
  let raw;
  try { raw = JSON.parse(localStorage.getItem(KEY)); } catch { /* optional */ }
  const settings = {};
  for (const [key, values] of Object.entries(choices)) {
    settings[key] = values.includes(raw?.[key]) ? raw[key] : values[0];
  }
  settings.lineup = validLineup(raw?.lineup) ? raw.lineup : defaultLineup;
  const name = typeof raw?.name === "string" ? cleanText(raw.name, LIMITS.name) : "";
  const avatar = AVATARS.find((a) => a.id === raw?.avatar)?.id || "crown";
  return { ...settings, host: { name, avatar } };
}

// A rotation uses full packs internally. That must not change the preferred
// length for the next standalone game when a room is continued after reload.
export function restoredPicks(show) {
  if (!show) return {};
  if (show.cycles) {
    const size = show.mixTotal ? { mixTotal: show.mixTotal } : { cycles: show.cycles, mixTotal: 0 };
    return { selected: "mix", ...size, lineup: show.modes.map(({ id }) => id).join(",") };
  }
  const selected = show.modes[0].id;
  return selected === "music-year" ? { selected } : { selected, length: show.length };
}

export function saveDefaults(state, patch) {
  if (!patch.host && !Object.hasOwn(patch, "lineup") && !Object.keys(choices).some((key) => Object.hasOwn(patch, key))) return;
  const settings = { name: cleanText(state.host.name, LIMITS.name), avatar: state.host.avatar, lineup: state.lineup };
  for (const key of Object.keys(choices)) settings[key] = state[key];
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* session only */ }
}
