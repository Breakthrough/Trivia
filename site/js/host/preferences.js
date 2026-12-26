import { games, cycles, defaultLineup, validLineup } from "../game/show-options.js";
import { AVATARS } from "../shared/avatars.js";
import { cleanText, LIMITS } from "../shared/protocol.js";

const KEY = "studio.host.v1";
const choices = {
  selected: [...games, "mix"],
  cycles: [2, ...cycles.filter((n) => n !== 2)],
  length: ["full", "short"],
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

export function saveDefaults(state, patch) {
  if (!patch.host && !Object.hasOwn(patch, "lineup") && !Object.keys(choices).some((key) => Object.hasOwn(patch, key))) return;
  const settings = { name: state.host.name, avatar: state.host.avatar, lineup: state.lineup };
  for (const key of Object.keys(choices)) settings[key] = state[key];
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* session only */ }
}
