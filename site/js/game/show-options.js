// The host and the lead exchange a short ordered list of public game IDs.
// A draft can be empty. A rotating show starts only with two or more games.
export const games = ["rapid-fire", "bluff", "music-year", "draw", "open-book"];
export const defaultLineup = "rapid-fire,music-year";
export const cycles = [1, 2, 3, 4];
export const mixTotals = [25, 30];
export const longLengths = mixTotals.map(String);
export const trackCounts = [5, 10, 15, 20, ...mixTotals];

// A partial rotation gives one extra turn to the first games in lineup order.
export function turnsByGame(ids, cycles, total) {
  return Object.fromEntries(ids.map((id, i) => [id, total ? Math.ceil((total - i) / ids.length) : cycles]));
}

export function validLineup(value) {
  if (typeof value !== "string" || value.length > 48) return false;
  if (value === "") return true;
  const order = value.split(",");
  return new Set(order).size === order.length && order.every((id) => games.includes(id));
}

export function selectedGames(settings) {
  if (settings.selected !== "mix") return [settings.selected];
  return settings.lineup && validLineup(settings.lineup) ? settings.lineup.split(",") : [];
}

export function minimumPlayers(id, decoys) {
  if (id === "open-book") return { blend: 3, room: 5, forge: 4 }[decoys] || 3;
  return id === "bluff" ? 3 : 2;
}
