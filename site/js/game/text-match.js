// The match rules for answers that players type. docs/rules.md, mode "Bulls**t", has the rules:
// the game compares answers without case, accents, punctuation, a leading "a", "an" or "the", and
// plural "s". It accepts number words for numbers, and one wrong, missing or extra letter when the
// two words each have 5 letters or more. Numbers must be exact. An internal article can also
// differ when the remaining words match without a typing error or a change of word boundaries.

/** Two words of this many letters or more can be the same word with one typing error. */
export const TYPO_MIN_LETTERS = 5;

// A leading article, with the punctuation before it. An article is a word of its own before more
// text: the "a" of "A.B.C." is not an article.
const LEADING_ARTICLE = /^[^\p{L}\p{N}]*(?:an|a|the)\s+(?=\S)/u;

// Require ordinary words on both sides. Keep the A in initials, codes and
// labels such as "grade A eggs" or "type A blood".
const INTERNAL_ARTICLE = /(^|[^\p{L}\p{N}])(\p{L}{2,})\s+(a|an|the)\s+(?=\p{L}{2})/giu;
const LETTER_LABELS = new Set(["class", "grade", "letter", "model", "plan", "team", "type", "vitamin"]);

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

/**
 * The scale words, with the power of 10 of each.
 * @type {Map<string, number>}
 */
const SCALES = new Map([
  ["thousand", 3],
  ["million", 6],
  ["billion", 9],
]);

// The first two digits of a year that has two parts in words: "nineteen eighty four" is 1984.
// The game reads the years 1000 to 2099 in this way.
const YEAR_START_MIN = 10;
const YEAR_START_MAX = 20;

// A token of the text: a number in digits, or a word. A word has no digit from 0 to 9, so "B52" has
// the tokens "b" and "52", as "B 52" has.
const TOKEN = /\d+(?:\.\d+)?|(?:\p{L}|(?!\d)\p{N})+/gu;

// A token that is a number in digits, for example "12", "0.5" and "-3".
const NUMBER = /^-?\d+(?:\.\d+)?$/;

// A count in digits that works as a number word: "3 hundred", "25 hundred", "3 million", "250 thousand".
const HUNDREDS_COUNT = /^[1-9]\d?$/;
const SCALE_COUNT = /^[1-9]\d{0,2}$/;

const HAS_NUMBER = /\p{N}/u;
const WORD_CHARACTER = /[\p{L}\p{N}]/u;

/**
 * Writes a number in one way, as text: "007" becomes "7", "3.50" becomes "3.5" and "5.0" becomes "5".
 * The text keeps all other digits, so a long number stays exact.
 * @param {string} digits     Digits with at most one decimal point, and no sign.
 * @param {boolean} negative  True when the number has a minus sign.
 * @returns {string}
 */
function writeNumber(digits, negative) {
  const point = digits.indexOf(".");
  const whole = point < 0 ? digits : digits.slice(0, point);
  const part = point < 0 ? "" : digits.slice(point + 1);
  let first = 0;
  while (first < whole.length - 1 && whole[first] === "0") first++;
  let last = part.length;
  while (last > 0 && part[last - 1] === "0") last--;
  const value = whole.slice(first) + (last > 0 ? "." + part.slice(0, last) : "");
  return negative && value !== "0" ? "-" + value : value;
}

/**
 * Multiplies a number in digits by a power of 10. It moves the decimal point in the text, so the
 * result is exact: "1.1" and the power 6 give "1100000".
 * @param {string} number A number token.
 * @param {number} power
 * @returns {string}
 */
function timesPowerOfTen(number, power) {
  const negative = number.startsWith("-");
  const digits = negative ? number.slice(1) : number;
  const point = digits.indexOf(".");
  const whole = point < 0 ? digits : digits.slice(0, point);
  const part = (point < 0 ? "" : digits.slice(point + 1)).padEnd(power, "0");
  return writeNumber(whole + part.slice(0, power) + "." + part.slice(power), negative);
}

/**
 * Finds the words and the numbers of a text. A number keeps its minus sign and its decimal point.
 * @param {string} plain The text in lower case and without accents.
 * @returns {string[]}
 */
function findTokens(plain) {
  const tokens = [];
  // A point or a hyphen directly after a letter or a digit is punctuation: "B-52", "10-5", "v.2".
  const isAfterWord = (/** @type {number} */ index) => index >= 1 && WORD_CHARACTER.test(plain[index - 1]);
  for (const match of plain.matchAll(TOKEN)) {
    const text = match[0];
    if (text[0] < "0" || text[0] > "9") {
      tokens.push(text);
      continue;
    }
    let digits = text;
    let start = /** @type {number} */ (match.index);
    // A point directly before the digits starts a decimal part: ".5" is "0.5".
    if (!text.includes(".") && plain[start - 1] === "." && !isAfterWord(start - 1)) {
      digits = "0." + text;
      start -= 1;
    }
    // A hyphen directly before the number is a minus sign: "-5". In "5 - 3", it is punctuation.
    const negative = plain[start - 1] === "-" && !isAfterWord(start - 1);
    tokens.push(writeNumber(digits, negative));
  }
  return tokens;
}

/**
 * Reads a number below 100 in words, for example "twenty one" or "seven".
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
 * Reads the last two digits of a year in words: "eighty four" (84), "ten" (10) and "oh five" (05).
 * @param {string[]} tokens
 * @param {number} start
 * @returns {{ value: number, next: number } | null} The number and the position after it.
 */
function readYearEnd(tokens, start) {
  if (tokens[start] === "oh" || tokens[start] === "o") {
    const unit = UNITS.get(tokens[start + 1]);
    return unit !== undefined && unit >= 1 && unit <= 9 ? { value: unit, next: start + 2 } : null;
  }
  const end = readBelowHundred(tokens, start);
  return end && end.value >= 10 ? end : null;
}

/**
 * Reads a number in words that has no scale word: "seven", "three hundred and five", "twenty five
 * hundred" (2500), "a hundred" (100) and "3 hundred" (300). It also reads a year in two parts:
 * "nineteen eighty four" (1984).
 * @param {string[]} tokens
 * @param {number} start
 * @param {boolean} readYear True when two parts can be a year.
 * @returns {{ value: number, next: number, isYear: boolean } | null} The number and the position after it.
 */
function readGroup(tokens, start, readYear) {
  const first = tokens[start];
  const words = readBelowHundred(tokens, start);
  const count = words || (HUNDREDS_COUNT.test(first || "") ? { value: Number(first), next: start + 1 } : null);
  let value = 100;
  let next = start + 1;
  if (count && count.value > 0 && tokens[count.next] === "hundred") {
    value = count.value * 100;
    next = count.next + 1;
  } else if (first === "a" && tokens[start + 1] === "hundred") {
    next = start + 2;
  } else if (first !== "hundred") {
    if (!words) return null;
    const isStart = readYear && words.value >= YEAR_START_MIN && words.value <= YEAR_START_MAX;
    const end = isStart ? readYearEnd(tokens, words.next) : null;
    return end ? { value: words.value * 100 + end.value, next: end.next, isYear: true } : { ...words, isYear: false };
  }
  // After the hundreds comes a number below 100, with or without "and": "three hundred and five".
  const small = readBelowHundred(tokens, tokens[next] === "and" ? next + 1 : next);
  return small ? { value: value + small.value, next: small.next, isYear: false } : { value, next, isYear: false };
}

/**
 * Reads a number in words, for example "two thousand five hundred", "a million" and "3 million".
 * @param {string[]} tokens
 * @param {number} start
 * @param {boolean} readYears True when two parts can be a year.
 * @returns {{ text: string, next: number } | null} The number as digits and the position after it.
 */
function readNumber(tokens, start, readYears) {
  const first = tokens[start];
  if (NUMBER.test(first || "")) {
    const isHundred = tokens[start + 1] === "hundred";
    const power = isHundred ? 2 : SCALES.get(tokens[start + 1]);
    // A number in digits without a scale word is complete.
    if (power === undefined) return null;
    // A count that is long, negative or not a whole number: move the decimal point in the text.
    if (!(isHundred ? HUNDREDS_COUNT : SCALE_COUNT).test(first)) return { text: timesPowerOfTen(first, power), next: start + 2 };
  }
  let position = start;
  let total = 0;
  let found = false;
  // Each scale word must be smaller than the scale word before it: "two million three thousand".
  let limit = Infinity;
  for (;;) {
    const token = tokens[position];
    let group = readGroup(tokens, position, readYears && !found);
    // The count of a scale can be "a", and 1 to 3 digits: "a million", "3 million".
    if (!group && SCALES.has(tokens[position + 1]) && (token === "a" || SCALE_COUNT.test(token || ""))) {
      group = { value: token === "a" ? 1 : Number(token), next: position + 1, isYear: false };
    }
    const scaleAt = group ? group.next : position;
    const power = group && group.isYear ? undefined : SCALES.get(tokens[scaleAt]);
    if (power !== undefined && power < limit) {
      total += (group ? group.value : 1) * 10 ** power;
      found = true;
      limit = power;
      position = scaleAt + 1;
      if (tokens[position] === "and" && readGroup(tokens, position + 1, false)) position += 1;
      continue;
    }
    if (group) {
      total += group.value;
      found = true;
      position = group.next;
    }
    return found ? { text: String(total), next: position } : null;
  }
}

/**
 * Changes number words into digits. "minus" and "negative" before a number make it negative.
 * @param {string[]} tokens
 * @param {boolean} readYears True when two parts can be a year.
 * @returns {string[]}
 */
function writeNumbers(tokens, readYears) {
  const result = [];
  let position = 0;
  while (position < tokens.length) {
    const token = tokens[position];
    const minus = token === "minus" || token === "negative";
    const at = minus ? position + 1 : position;
    const digits = NUMBER.test(tokens[at] || "") ? { text: tokens[at], next: at + 1 } : null;
    const number = readNumber(tokens, at, readYears) || digits;
    if (number && !(minus && number.text.startsWith("-"))) {
      result.push(minus && number.text !== "0" ? "-" + number.text : number.text);
      position = number.next;
    } else {
      result.push(token);
      position += 1;
    }
  }
  return result;
}

/**
 * Gives the words of an answer with no case, no accents, no punctuation and no leading article,
 * and with numbers as digits. The words keep their plural "s".
 * @param {string} text
 * @param {boolean} readYears True when two parts can be a year: "nineteen eighty four" is then
 *                            "1984". If not, it is "19" and "84".
 * @returns {string[]}
 */
function readWords(text, readYears) {
  const plain = String(text)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[\u00df\u00e6\u0153\u00f8\u0142\u0111\u00f0\u00fe\u0131]/g, (letter) => SPECIAL_LETTERS.get(letter) || letter)
    // An apostrophe does not divide a word: "don't" becomes "dont".
    .replace(/['`\u2018\u2019\u02bc]/g, "")
    // The minus sign of a typeset text is the same as the hyphen of a keyboard.
    .replace(/\u2212/g, "-")
    // A comma between groups of digits does not divide a number: "1,000" becomes "1000".
    .replace(/(\d),(?=\d{3}(?!\d))/g, "$1")
    .replace(LEADING_ARTICLE, "");
  return writeNumbers(findTokens(plain), readYears);
}

/**
 * Removes the plural "s" from a word. Short words, numbers and words that end with "ss" stay as
 * they are.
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
  return readWords(text, true).map(removePlural);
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
 * Tells if two words can be the same word with a typing error. The two words must each have
 * 5 letters or more, with the plural "s": "Paris" has 5 letters. A number is never a typing error
 * of a different number.
 * @param {string} a A word with its plural "s".
 * @param {string} b A word with its plural "s".
 * @returns {boolean}
 */
function canBeTypo(a, b) {
  if (a.length < TYPO_MIN_LETTERS || b.length < TYPO_MIN_LETTERS) return false;
  if (HAS_NUMBER.test(a) || HAS_NUMBER.test(b)) return false;
  return isOneLetterOff(a, b) || isOneLetterOff(removePlural(a), removePlural(b));
}

/**
 * Joins the words that are next to each other. A number stays alone, between two marks, so the
 * digits of two numbers never become one number.
 * @param {string[]} words
 * @param {boolean} withPlural True to keep the plural "s" of each word.
 * @returns {string}
 */
function joinWords(words, withPlural) {
  return words.map((word) => (NUMBER.test(word) ? "\n" + word + "\n" : withPlural ? word : removePlural(word))).join("");
}

/**
 * Tells if two lists of words match. The words have their plural "s".
 * @param {string[]} first
 * @param {string[]} second
 * @returns {boolean}
 */
function wordsMatch(first, second) {
  if (first.length === 0 || second.length === 0) return false;
  if (first.length === second.length) {
    let typos = 0;
    let index = 0;
    while (index < first.length) {
      if (removePlural(first[index]) !== removePlural(second[index])) {
        // An answer can have one typing error in total.
        if (typos > 0 || !canBeTypo(first[index], second[index])) break;
        typos += 1;
      }
      index += 1;
    }
    if (index === first.length) return true;
  }
  // Answers that divide the words in different places also match: "ice cream" and "icecream".
  return joinWords(first, true) === joinWords(second, true) || joinWords(first, false) === joinWords(second, false);
}

/**
 * @param {string} text
 * @param {string[]} original The answer with number words already parsed.
 * @returns {string[]}
 */
function omitArticles(text, original) {
  const shortened = String(text).replace(INTERNAL_ARTICLE, (phrase, prefix, word, article) =>
    article.toLowerCase() === "a" && LETTER_LABELS.has(word.toLowerCase()) ? phrase : prefix + word + " ");
  if (shortened === text) return original;
  const words = readWords(shortened, true);
  // Deleting an article must never turn two numbers into one ("twenty a five").
  const numbers = (/** @type {string[]} */ list) => list.filter((word) => NUMBER.test(word)).join(" ");
  return numbers(words) === numbers(original) ? words : original;
}

/**
 * Tells if two answers match by the rules of docs/rules.md. An empty answer matches nothing.
 * Number words in two parts can be a year or two numbers: "nineteen eighty four" matches "1984",
 * and "fifty fifty" matches "50/50". The answers match when they match in one of the two ways.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function answersMatch(a, b) {
  const first = readWords(a, true);
  const second = readWords(b, true);
  if (wordsMatch(first, second) || wordsMatch(readWords(a, false), readWords(b, false))) return true;
  const left = omitArticles(a, first);
  const right = omitArticles(b, second);
  if (left === first && right === second) return false;
  // Do not stack the new allowance with a typo or with joined words.
  return left.length > 0 && left.length === right.length
    && left.every((word, i) => removePlural(word) === removePlural(right[i]));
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
