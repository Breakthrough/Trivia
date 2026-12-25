// The match rules for answers that players type. docs/rules.md, mode "Bulls**t", has the rules:
// the game compares answers without case, accents, punctuation, a leading "a", "an" or "the", and
// plural "s". It accepts number words for numbers, and one wrong, missing or extra letter in a word
// of 5 letters or more.

/** A word of this many letters or more can have one wrong, missing or extra letter. */
export const TYPO_MIN_LETTERS = 5;

const LEADING_ARTICLE = /^(?:an|a|the)\s+(?=\S)/;

// Letters that the Unicode form NFKD does not divide into a letter and an accent.
/** @type {Map<string, string>} */
const SPECIAL_LETTERS = new Map([
  ["\u00df", "ss"],
  ["\u00e6", "ae"],
  ["\u0153", "oe"],
  ["\u00f8", "o"],
  ["\u0142", "l"],
  ["\u0111", "d"],
  ["\u00f0", "d"],
  ["\u00fe", "th"],
  ["\u0131", "i"],
]);

/** @type {Map<string, number>} */
const UNITS = new Map(
  [
    "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven",
    "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
  ].map((word, value) => [word, value]),
);

/** @type {Map<string, number>} */
const TENS = new Map(
  ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"].map((word, index) => [word, 20 + 10 * index]),
);

/** @type {Map<string, number>} */
const SCALES = new Map([
  ["thousand", 1e3],
  ["million", 1e6],
  ["billion", 1e9],
]);

const NUMBER = /^\d+(?:\.\d+)?$/;

/**
 * Reads a number below 100 that is written in words, for example "twenty one" or "seven".
 * @param {string[]} tokens
 * @param {number} start
 * @returns {{ value: number, next: number } | null} The number and the position after it.
 */
function readBelowHundred(tokens, start) {
  const word = tokens[start];
  const tens = TENS.get(word);
  if (tens !== undefined) {
    const unit = UNITS.get(tokens[start + 1]);
    if (unit !== undefined && unit >= 1 && unit <= 9) return { value: tens + unit, next: start + 2 };
    return { value: tens, next: start + 1 };
  }
  const unit = UNITS.get(word);
  return unit === undefined ? null : { value: unit, next: start + 1 };
}

/**
 * Reads a number below 1000 in words, for example "three hundred and five". It also reads digits
 * that count hundreds or a larger scale, for example the "3" in "3 hundred" and in "3 million".
 * @param {string[]} tokens
 * @param {number} start
 * @returns {{ value: number, next: number } | null} The number and the position after it.
 */
function readBelowThousand(tokens, start) {
  const first = tokens[start];
  const after = tokens[start + 1];
  const count = UNITS.has(first) ? UNITS.get(first) : NUMBER.test(first || "") ? Number(first) : undefined;
  let value = 0;
  let next = start;
  let found = false;
  if (after === "hundred" && count !== undefined && count > 0) {
    value = count * 100;
    next = start + 2;
    found = true;
  } else if (first === "hundred") {
    value = 100;
    next = start + 1;
    found = true;
  }
  if (found && tokens[next] === "and" && readBelowHundred(tokens, next + 1)) next += 1;
  const small = readBelowHundred(tokens, next);
  if (small) return { value: value + small.value, next: small.next };
  if (!found && SCALES.has(after) && NUMBER.test(first || "")) return { value: Number(first), next: start + 1 };
  return found ? { value, next } : null;
}

/**
 * Reads a number in words, for example "two thousand five hundred" or "a million" without the "a".
 * @param {string[]} tokens
 * @param {number} start
 * @returns {{ value: number, next: number } | null} The number and the position after it.
 */
function readNumber(tokens, start) {
  let position = start;
  let total = 0;
  let found = false;
  for (;;) {
    const part = readBelowThousand(tokens, position);
    const next = part ? part.next : position;
    const scale = SCALES.get(tokens[next]);
    if (scale !== undefined) {
      total += (part ? part.value : 1) * scale;
      found = true;
      position = next + 1;
      if (tokens[position] === "and" && readBelowThousand(tokens, position + 1)) position += 1;
      continue;
    }
    if (part) {
      total += part.value;
      found = true;
      position = next;
    }
    return found ? { value: total, next: position } : null;
  }
}

/**
 * Changes number words into digits, and writes each number in one way ("007" becomes "7").
 * @param {string[]} tokens
 * @returns {string[]}
 */
function writeNumbers(tokens) {
  const result = [];
  let position = 0;
  while (position < tokens.length) {
    const number = readNumber(tokens, position);
    if (number) {
      result.push(String(number.value));
      position = number.next;
    } else {
      const token = tokens[position];
      result.push(NUMBER.test(token) ? String(Number(token)) : token);
      position += 1;
    }
  }
  return result;
}

/**
 * Removes the plural "s" from a word. Short words and words that end with "ss" stay as they are.
 * @param {string} word
 * @returns {string}
 */
function removePlural(word) {
  if (word.length < 4 || /\d/.test(word) || !word.endsWith("s") || word.endsWith("ss")) return word;
  return word.slice(0, -1);
}

/**
 * Gives the words of an answer in the form that the game compares: no case, no accents, no
 * punctuation, no leading article, no plural "s", and numbers as digits.
 * @param {string} text
 * @returns {string[]} The words. The list is empty when the text has no letter and no digit.
 */
export function normalizeAnswer(text) {
  const plain = String(text)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[\u00df\u00e6\u0153\u00f8\u0142\u0111\u00f0\u00fe\u0131]/g, (letter) => SPECIAL_LETTERS.get(letter) || letter)
    // An apostrophe does not divide a word: "don't" becomes "dont".
    .replace(/['`\u2018\u2019\u02bc]/g, "")
    // A comma between groups of digits does not divide a number: "1,000" becomes "1000".
    .replace(/(\d),(?=\d{3}(?!\d))/g, "$1")
    .replace(/^[^\p{L}\p{N}]+/u, "")
    // An article is a word of its own before more text. The "a" of "A.B.C." is not an article.
    .replace(LEADING_ARTICLE, "");
  const tokens = plain.match(/\d+(?:\.\d+)?|[\p{L}\p{N}]+/gu) || [];
  return writeNumbers(tokens).map(removePlural);
}

/**
 * Tells if two words are the same but for one wrong, missing or extra letter.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function isOneLetterOff(a, b) {
  if (a.length < b.length) return isOneLetterOff(b, a);
  if (a.length - b.length > 1) return false;
  let same = 0;
  while (same < b.length && a[same] === b[same]) same++;
  if (a.length === b.length) return a.slice(same + 1) === b.slice(same + 1);
  return a.slice(same + 1) === b.slice(same);
}

/**
 * Tells if two words can be the same word with a typing error.
 * A word with a digit is never a typing error of a different word.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function canBeTypo(a, b) {
  if (a.length < TYPO_MIN_LETTERS || b.length < TYPO_MIN_LETTERS) return false;
  if (/\d/.test(a) || /\d/.test(b)) return false;
  return isOneLetterOff(a, b);
}

/**
 * Tells if two answers match by the rules of docs/rules.md.
 * An answer can have one typing error in total. An empty answer matches nothing.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function answersMatch(a, b) {
  const first = normalizeAnswer(a);
  const second = normalizeAnswer(b);
  if (first.length === 0 || second.length === 0) return false;
  if (first.length === second.length) {
    let typos = 0;
    let equal = true;
    for (let index = 0; index < first.length && equal; index++) {
      if (first[index] === second[index]) continue;
      if (typos === 0 && canBeTypo(first[index], second[index])) typos = 1;
      else equal = false;
    }
    if (equal) return true;
  }
  // Answers that divide the words in different places also match: "ice cream" and "icecream".
  return first.join("") === second.join("");
}

/**
 * Finds the first answer of a list that matches the text.
 * @param {string} text
 * @param {string[]} answers
 * @returns {number} The position in the list, or -1 when no answer matches.
 */
export function findMatch(text, answers) {
  return answers.findIndex((answer) => answersMatch(text, answer));
}
