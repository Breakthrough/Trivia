// Texts that the host screen and the phones share.

/** The letters of the four answer options. */
export const LETTERS = ["A", "B", "C", "D"];

/**
 * @param {"plus" | "double" | "steal" | "share" | "whiff"} kind The kind of a wedge of the wheel.
 * @param {number} value
 * @returns {string} A short text for the wedge.
 */
export function wedgeText(kind, value) {
  if (kind === "plus") return "+" + value;
  if (kind === "double") return "Double";
  if (kind === "steal") return "Steal " + value;
  if (kind === "share") return "Share " + value;
  return "Whiff";
}

/**
 * @param {"plus" | "double" | "steal" | "share" | "whiff"} kind
 * @param {number} value
 * @returns {string} What the wedge does.
 */
export function wedgeHelp(kind, value) {
  if (kind === "plus") return "The spinner gets " + value + " points.";
  if (kind === "double") return "The spinner gets the points of this question again.";
  if (kind === "steal") return "The spinner takes " + value + " points from the leader.";
  if (kind === "share") return "All other players get " + value + " points.";
  return "Nothing happens.";
}

/**
 * @param {number} number
 * @returns {string} For example "1st", "2nd", "3rd" or "4th".
 */
export function ordinal(number) {
  const tens = number % 100;
  const ones = number % 10;
  if (tens >= 11 && tens <= 13) return number + "th";
  return number + (["th", "st", "nd", "rd"][ones] || "th");
}

/**
 * @param {number} points
 * @returns {string} The points with a sign, for example "+880" or "0".
 */
export function signed(points) {
  return points > 0 ? "+" + points : String(points);
}

/** The names of the ratings. */
export const TONE_NAMES = { family: "All ages", cheeky: "Cheeky 18+", rated: "R-rated 18+" };
