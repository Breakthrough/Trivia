// Texts that the host screen and the phone screen share. These functions are pure.

/** @typedef {import("../game/types.js").Tone} Tone */

/**
 * The ratings of a game, by the tone of the engine.
 * "label" is the name of the rating. "age" is the short age text. "expect" says what to expect.
 * @type {Object<string, { label: string, age: string, expect: string }>}
 */
export const RATINGS = Object.freeze({
  family: Object.freeze({ label: "All ages", age: "12+", expect: "No swear words, no innuendo and no adult topics." }),
  cheeky: Object.freeze({ label: "Cheeky", age: "18+", expect: "Innuendo, mild swear words and jokes about drinks." }),
  rated: Object.freeze({ label: "R-rated", age: "18+", expect: "Strong swear words and crude jokes." }),
});

/**
 * @param {string} tone
 * @returns {{ label: string, age: string, expect: string }} The rating of the tone. A tone that
 *   is not known gives the rating for all ages.
 */
export function ratingOf(tone) {
  return Object.prototype.hasOwnProperty.call(RATINGS, tone) ? RATINGS[tone] : RATINGS.family;
}

/**
 * Writes a number of points with a comma between the thousands, for example "12,350".
 * @param {number} points
 * @returns {string}
 */
export function formatPoints(points) {
  const value = Math.round(Number(points) || 0);
  const digits = String(Math.abs(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (value < 0 ? "\u2212" : "") + digits;
}

/**
 * Writes a change of points with its sign, for example "+850" or a minus sign and "200".
 * @param {number} points
 * @returns {string}
 */
export function formatChange(points) {
  const value = Math.round(Number(points) || 0);
  return (value < 0 ? "\u2212" : "+") + formatPoints(Math.abs(value));
}

/**
 * Writes a rank as a word, for example "1st", "2nd", "3rd", "11th".
 * @param {number} rank
 * @returns {string}
 */
export function ordinal(rank) {
  const value = Math.round(Number(rank) || 0);
  const tens = value % 100;
  if (tens >= 11 && tens <= 13) return value + "th";
  return value + (["th", "st", "nd", "rd"][value % 10] || "th");
}

/**
 * Selects the word for a count, for example plural(1, "player", "players") gives "1 player".
 * @param {number} count
 * @param {string} one
 * @param {string} many
 * @returns {string}
 */
export function plural(count, one, many) {
  return count + " " + (count === 1 ? one : many);
}

/**
 * Gives the short text of a wedge of the wheel of Rapid Fire.
 * @param {{ kind: string, value: number }} wedge
 * @returns {string}
 */
export function wedgeLabel(wedge) {
  if (wedge.kind === "plus") return "+" + wedge.value;
  if (wedge.kind === "double") return "Double";
  if (wedge.kind === "steal") return "Steal";
  if (wedge.kind === "share") return "Share";
  return "Whiff";
}

/**
 * Says what a wedge of the wheel does, in one sentence.
 * @param {{ kind: string, value: number }} wedge
 * @param {string | null} [victim] The name of the player who loses points to the spinner.
 * @returns {string}
 */
export function wedgeEffect(wedge, victim = null) {
  if (wedge.kind === "plus") return wedge.value + " more points.";
  if (wedge.kind === "double") return "The points of this question, one more time.";
  if (wedge.kind === "steal") return victim ? wedge.value + " points from " + victim + "." : "Nobody has points to take.";
  if (wedge.kind === "share") return wedge.value + " points for each other player.";
  return "Nothing this time.";
}

/**
 * Keep the QR and the printed address on the host's own installation.
 * Only a local developer opening the host on loopback needs a LAN override.
 * @param {string} host
 */
export function phoneSite(host) {
  const page = new URL(host);
  const params = page.searchParams;
  const site = new URL("../", page);
  if (["localhost", "127.0.0.1", "[::1]"].includes(page.hostname) && params.get("join")) {
    try {
      const lan = new URL(params.get("join"));
      const privateV4 = /^(?:10\.\d+|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d+\.\d+$/;
      if (["https:", "http:"].includes(lan.protocol) && privateV4.test(lan.hostname)
          && !lan.username && !lan.password) {
        site.protocol = lan.protocol;
        site.host = lan.host;
        site.port = lan.port;
        site.pathname = lan.pathname;
      }
    } catch {
      // Fall back to this installation when the override is incomplete.
    }
  }
  return withLinks(site, params);
}

/**
 * Makes the join link of a room.
 * @param {string} site The address of the start page of the site, for example "https://example.org/game/".
 * @param {string} room The room code.
 * @returns {string}
 */
export function joinLink(site, room) {
  const url = new URL(site);
  const params = new URLSearchParams(url.search);
  url.search = "";
  url.hash = "";
  url.searchParams.set("room", room);
  return withLinks(url, params);
}

/**
 * Carry the selected link to the other page of the same game.
 * @param {URL} url
 * @param {URLSearchParams} params
 */
export function withLinks(url, params) {
  for (const key of ["hub", "rtc"]) {
    if (params.get(key) === "1") url.searchParams.set(key, "1");
  }
  return url.href;
}

/**
 * Makes the address that the host screen shows as text: without "https://" and without a slash
 * at the end, so it is short to type.
 * @param {string} site The address of the start page of the site.
 * @returns {string}
 */
export function shortAddress(site) {
  const url = new URL(site);
  const path = url.pathname.replace(/\/(index\.html)?$/, "");
  return (url.protocol === "https:" ? "" : url.protocol + "//") + url.host + path;
}

/**
 * Gives the letter of an answer option: "A" for the first option.
 * @param {number} index
 * @returns {string}
 */
export function optionLetter(index) {
  return String.fromCharCode(65 + index);
}

// The lobby and handoff do not have a Music view yet.
export function gameTitle(mode) {
  if (mode?.id !== "music-year") return mode?.title;
  if (!mode.view) return "Music";
  return mode.view.titleOnly ? "Name the Song" : mode.view.twoPicks ? "Song & Date" : mode.title;
}
