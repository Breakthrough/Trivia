// Shared by the form, phone messages and the engine so the name a player
// previews is the same one the host saves and checks on a reconnect.
const CONTROLS = /[\u0000-\u001f\u007f-\u009f\u200b\u200e-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]+/g;
const PICTURE = /\p{Extended_Pictographic}/u;
const MODIFIER = /[\uFE0F\p{Emoji_Modifier}]/u;
const JOINING_SCRIPT = /[\p{Script=Arabic}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Malayalam}]/u;

/** @param {string} c */
function whole(c) {
  const code = c.charCodeAt(0);
  return c.length > 1 || code < 0xd800 || code > 0xdfff;
}

/** @param {string[]} chars @param {number} i */
function joins(chars, i) {
  const before = chars[i - 1] || "";
  const after = chars[i + 1] || "";
  if (JOINING_SCRIPT.test(before) && JOINING_SCRIPT.test(after)) return true;
  const base = MODIFIER.test(before) ? chars[i - 2] || "" : before;
  return chars[i] === "\u200d" && PICTURE.test(base) && PICTURE.test(after);
}

/**
 * Collapse spacing, remove broken characters and keep joiners only in context.
 * The page still renders the result as plain text.
 * @param {any} text
 * @param {number} max Maximum number of Unicode code points.
 */
export function cleanText(text, max) {
  if (typeof text !== "string") return "";
  const raw = text.slice(0, max * 8).normalize("NFC").replace(CONTROLS, " ");
  const chars = Array.from(raw).filter(whole);
  for (let i = 0; i < chars.length; i++) {
    if ((chars[i] === "\u200c" || chars[i] === "\u200d") && !joins(chars, i)) chars[i] = " ";
  }
  const clean = chars.join("").replace(/\s+/g, " ").trim();
  return Array.from(clean).slice(0, max).join("").replace(/[\u200c\u200d]+$/, "").trim();
}
