// Tests of the match rules for typed answers.
import { assert, assertEqual, test } from "../harness.js";
import { TYPO_MIN_LETTERS, answersMatch, findMatch, normalizeAnswer } from "../../site/js/game/text-match.js";

// Each row has two answers that must match, and the rule that the row shows.
const MATCH = [
  ["Paris", "paris", "case"],
  ["  Paris  ", "paris", "spaces at the ends"],
  ["new   york", "New York", "more than one space"],
  ["caf\u00e9", "cafe", "accent"],
  ["Beyonc\u00e9", "beyonce", "accent"],
  ["S\u00e3o Tom\u00e9", "sao tome", "accents"],
  ["stra\u00dfe", "strasse", "special letter"],
  ["sm\u00f8rrebr\u00f8d", "smorrebrod", "special letters"],
  ["Hello, World!", "hello world", "punctuation"],
  ["rock'n'roll", "rocknroll", "apostrophe"],
  ["don\u2019t", "dont", "curved apostrophe"],
  ["U.S.A.", "USA", "dots in an abbreviation"],
  ["A.B.C.", "abc", "the a of an abbreviation is not an article"],
  ["ice-cream", "ice cream", "hyphen"],
  ["icecream", "ice cream", "words that are divided in a different place"],
  ["\"The Beatles\"", "beatles", "quotation marks and a leading article"],
  ["The Eiffel Tower", "eiffel tower", "leading the"],
  ["An apple", "apple", "leading an"],
  ["a banana", "Banana", "leading a"],
  ["thrown against the wall", "thrown against a wall", "internal article changes"],
  ["fire a cannon", "fire cannons", "internal article and plural"],
  ["fly in an airplane", "fly in airplanes", "internal an and plural"],
  ["The ducks on the lake", "ducks on lake", "leading and internal articles"],
  ["Sail in a boat on the river", "sail in boats on rivers", "two internal articles"],
  ["Pay 50 cents for a ticket", "pay fifty cents for tickets", "equal amounts alongside an internal article"],
  ["Eat at THE  caf\u00e9!", "eat at cafes", "case, spacing, accent and punctuation"],
  ["dogs", "dog", "plural s"],
  ["The Rolling Stones", "rolling stone", "leading article and plural s"],
  ["two cats", "2 cat", "number word and plural s"],
  ["twelve", "12", "number word"],
  ["zero", "0", "number word"],
  ["Twenty-One", "21", "number word with a hyphen"],
  ["ninety nine", "99", "number word of two words"],
  ["one hundred", "100", "hundred"],
  ["a hundred", "100", "hundred with an article"],
  ["one hundred and five", "105", "hundred with and"],
  ["three hundred forty two", "342", "hundred without and"],
  ["nineteen hundred", "1900", "a count of hundreds above nine"],
  ["two thousand", "2,000", "thousand, and a comma in the digits"],
  ["two thousand and five", "2005", "thousand with and"],
  ["one million two hundred thousand", "1200000", "million and thousand"],
  ["3 million", "3,000,000", "digits with a scale word"],
  ["2.5 million", "2500000", "digits with a decimal point and a scale word"],
  ["nineteen eighty four", "1984", "a year in two parts"],
  ["007", "7", "zeros at the start of a number"],
  ["3.50", "3.5", "zeros at the end of a decimal number"],
  ["seven dwarfs", "7 dwarf", "number word in a longer answer"],
  ["elephent", "elephant", "one wrong letter"],
  ["Mississipi", "Mississippi", "one missing letter"],
  ["bananna", "banana", "one extra letter"],
  ["horse", "house", "one wrong letter in a word of 5 letters"],
  ["the great wall of chena", "Great Wall of China", "one wrong letter in a longer answer"],
  ["giraffes", "girafe", "plural s and one missing letter"],
  // A word of 5 letters that ends with "s" has 5 letters for the typing error.
  ["Paris", "Pariz", "one wrong letter in a word of 5 letters that ends with s"],
  ["Paris", "Pares", "one wrong letter before the s"],
  ["Paris", "Parix", "one wrong letter in the place of the s"],
  ["Paris", "Parris", "one extra letter in a word that ends with s"],
  ["Paris", "Pariss", "one extra s"],
  ["Texas", "Texes", "one wrong letter in a word of 5 letters that ends with s"],
  ["Venus", "Venuus", "one extra letter in a word of 5 letters that ends with s"],
  ["Jesus", "Jezus", "one wrong letter in a word of 5 letters that ends with s"],
  ["trees", "treas", "one wrong letter in a plural of 5 letters"],
  ["boats", "boots", "one wrong letter in two plurals of 5 letters"],
  ["elephants", "elephent", "plural s and one wrong letter"],
  // Numbers in words.
  ["twenty five hundred", "2500", "a count of hundreds of two words"],
  ["ninety nine hundred", "9,900", "a count of hundreds of two words"],
  ["twenty four hundred and six", "2406", "a count of hundreds of two words with and"],
  ["25 hundred", "2500", "a count of hundreds in digits"],
  ["3 hundred", "300", "a count of hundreds in digits"],
  ["250 hundred", "25000", "a long count of hundreds in digits"],
  ["in a hundred years", "in 100 years", "a hundred in the middle of an answer"],
  ["a thousand and one nights", "1001 nights", "a thousand at the start of an answer"],
  ["half a million", "half 1000000", "a million in the middle of an answer"],
  ["one hundred and one dalmatians", "101 dalmatian", "a number at the start of an answer"],
  ["two million 500 thousand", "2500000", "words and digits before scale words"],
  ["3 million five hundred thousand", "3,500,000", "digits and words before scale words"],
  ["1500 thousand", "1500000", "a long count in digits before a scale word"],
  ["1.1 million", "1100000", "a decimal count that a computer cannot multiply exactly"],
  ["2.3 million", "2300000", "a decimal count that a computer cannot multiply exactly"],
  ["4.35 million", "4,350,000", "a decimal count that a computer cannot multiply exactly"],
  ["0.07 thousand", "70", "a decimal count below 1"],
  ["1.2345 thousand", "1234.5", "a decimal count that stays a decimal number"],
  // A year in two parts.
  ["twenty twenty four", "2024", "a year in two parts"],
  ["twenty ten", "2010", "a year in two parts"],
  ["ten sixty six", "1066", "a year in two parts"],
  ["nineteen oh five", "1905", "a year with oh"],
  ["nineteen hundred eighty four", "1984", "a year with hundred"],
  ["two thousand twenty four", "2024", "a year with thousand"],
  ["in nineteen eighty four", "in 1984", "a year in the middle of an answer"],
  // Number words that are two numbers.
  ["nineteen eighty four", "19 84", "two numbers in words and in digits"],
  ["fifty fifty", "50/50", "two numbers with a slash"],
  ["ten forty", "10:40", "two numbers with a colon"],
  ["twenty twenty vision", "20/20 vision", "two numbers that can be a year"],
  ["three two one", "3-2-1", "three numbers"],
  // The minus sign and the decimal point.
  [".5", "0.5", "a decimal point at the start of a number"],
  ["0.50", ".5", "a decimal point at the start of a number"],
  ["$.50", "0.5", "a decimal point after a symbol"],
  ["-.5", "-0.5", "a minus sign and a decimal point"],
  ["-5", "minus five", "the word minus"],
  ["negative 3", "-3", "the word negative"],
  ["\u22125", "-5", "the minus sign of a typeset text"],
  ["(-5)", "-5", "a minus sign after a bracket"],
  ["minus zero", "0", "zero has no sign"],
  ["1.000", "1", "zeros after the decimal point"],
  ["1.5.", "1.5", "a full stop after a number"],
  ["50%", "50", "a symbol after a number"],
  ["$5", "5", "a symbol before a number"],
  ["5 - 3", "5 3", "a hyphen between two numbers is punctuation"],
  ["10-5", "10 5", "a hyphen between two numbers is punctuation"],
  // Long numbers stay exact.
  ["12345678901234567890", "12,345,678,901,234,567,890", "a number of 20 digits"],
  ["00012345678901234567890", "12345678901234567890", "zeros at the start of a long number"],
  // Letters and digits in one word.
  ["Apollo 13", "apollo13", "a word and a number without a space"],
  ["B-52", "B52", "a letter and a number with a hyphen"],
  ["R2-D2", "r2d2", "letters and digits"],
  ["catch twenty two", "Catch-22", "a number word after a word"],
  ["3D", "3 d", "a digit and a letter"],
  // Words that are divided in a different place.
  ["ice cream 2", "icecream 2", "divided words before a number"],
  ["ice creams", "icecream", "divided words and a plural s"],
  ["dogs house", "dogshouse", "divided words with an s in the middle"],
];

// Each row has two answers that must not match.
const NO_MATCH = [
  ["paris", "london", "different words"],
  ["cat", "bat", "one wrong letter in a short word"],
  ["bass", "base", "one wrong letter in a word of 4 letters"],
  ["plane", "plan", "a missing letter that leaves 4 letters"],
  ["board", "broad", "two letters that changed places"],
  ["elephant", "elefent", "two wrong letters"],
  ["green house", "greek horse", "one wrong letter in each of two words"],
  ["1905", "1906", "numbers are exact"],
  ["12", "13", "numbers are exact"],
  ["twelve", "twenty", "number words are exact"],
  ["15", "fifty", "different numbers"],
  ["10000", "10001", "long numbers are exact"],
  ["new york", "york", "a missing word"],
  ["york new", "new york", "a different order"],
  ["glass", "glas", "a word that ends with ss keeps its s"],
  ["bus", "bu", "a short word keeps its s"],
  ["", "", "empty answers"],
  ["", "paris", "one empty answer"],
  ["?!", "...", "only punctuation"],
  ["the", "", "an article and nothing"],
  // The extra article comparison does not add a typo, join words or erase a label.
  ["fire a cannon", "fire canyon", "a different noun one letter away"],
  ["buy a house", "buy the horse", "article change and a one-letter difference"],
  ["send a space ship", "send spaceship", "word joining alongside an article change"],
  ["grade A eggs", "grade eggs", "a grade"],
  ["type A blood", "type blood", "a blood type"],
  ["Vitamin A tablets", "vitamin tablets", "a vitamin name"],
  ["Model A Ford", "model Ford", "a model name"],
  ["plan A", "plan", "a final letter"],
  ["join A.B.C.", "join B.C.", "a letter in initials"],
  ["join the A-team", "join the team", "a hyphenated name"],
  ["twenty a five", "25", "removing an article cannot join two number words"],
  ["pay 50 cents for a ticket", "pay 15 cents for tickets", "changing the amount"],
  ["pay -5 dollars for a ticket", "pay 5 dollars for tickets", "changing a sign"],
  ["a flight in an airplane", "a flight from an airplane", "a changed preposition"],
  // Two numbers are never one number.
  ["1 2", "12", "two numbers with a space"],
  ["3/4", "34", "two numbers with a slash"],
  ["1/2", "12", "two numbers with a slash"],
  ["\u00bd", "12", "a fraction sign"],
  ["1,5", "15", "two numbers with a comma"],
  ["3,5", "35", "two numbers with a comma"],
  ["1.5", "15", "a decimal number"],
  ["10:05", "105", "two numbers with a colon"],
  ["1 000", "10", "two numbers with a space"],
  ["one two", "12", "two number words"],
  ["ten five", "105", "two number words"],
  ["twenty 1", "201", "a number word and digits"],
  ["two hundred 5", "2005", "a number word and digits"],
  ["twenty five hundred", "25100", "a count of hundreds of two words"],
  ["fifty fifty", "5050", "two numbers that are not a year"],
  ["nineteen eighty four", "198 4", "a year and two different numbers"],
  ["twenty one", "2001", "a number below 100"],
  ["million million", "2000000", "two scale words"],
  ["apollo 13", "apollo 1 3", "a number that is divided"],
  ["apollo 13", "apollo 14", "a different number after the same word"],
  // The minus sign and the decimal point are parts of the number.
  ["-5", "5", "a minus sign"],
  ["minus 5", "5", "the word minus"],
  ["-0.5", "0.5", "a minus sign and a decimal point"],
  [".5", "5", "a decimal point at the start of a number"],
  ["5-3", "5 -3", "a hyphen and a minus sign"],
  // Long numbers stay exact.
  ["10000000000000000", "10000000000000001", "numbers of 17 digits"],
  ["9999999999999999999999999999999999999991", "9999999999999999999999999999999999999992", "numbers of 40 digits"],
  ["1.10000000000000000001", "1.1", "a long decimal part"],
  // Typing errors.
  ["Paris", "Parma", "two wrong letters in a word of 5 letters that ends with s"],
  ["Paris", "Paxiz", "two wrong letters in a word of 5 letters that ends with s"],
  ["cars", "cart", "one wrong letter in a word of 4 letters that ends with s"],
  ["bears", "beer", "a word of 5 letters and a word of 4 letters"],
  ["Austria", "Australia", "two extra letters"],
];

test("answers that must match", () => {
  for (const [a, b, rule] of MATCH) {
    assert(answersMatch(a, b), rule + ": " + JSON.stringify(a) + " and " + JSON.stringify(b) + " must match");
    assert(answersMatch(b, a), rule + ": the order of the two answers must not change the result");
  }
});

test("answers that must not match", () => {
  for (const [a, b, rule] of NO_MATCH) {
    assert(!answersMatch(a, b), rule + ": " + JSON.stringify(a) + " and " + JSON.stringify(b) + " must not match");
    assert(!answersMatch(b, a), rule + ": the order of the two answers must not change the result");
  }
});

test("an answer matches itself", () => {
  for (const [a, b] of MATCH) {
    assert(answersMatch(a, a));
    assert(answersMatch(b, b));
  }
});

test("a typing error is possible when the two words each have 5 letters or more", () => {
  assertEqual(TYPO_MIN_LETTERS, 5);
  // The game counts the letters of a word with its plural "s".
  assert(answersMatch("house", "horse"), "5 letters and 5 letters");
  assert(answersMatch("Paris", "Pariz"), "5 letters with an s at the end, and 5 letters");
  assert(answersMatch("plans", "plane"), "5 letters with a plural s, and 5 letters");
  assert(!answersMatch("plane", "plan"), "5 letters and 4 letters");
  assert(!answersMatch("plan", "plane"), "4 letters and 5 letters");
  assert(!answersMatch("bass", "base"), "4 letters and 4 letters");
  // The plural "s" is not a typing error.
  assert(answersMatch("Paris", "Pari"));
  assert(answersMatch("green houses", "green horse"), "a plural s and one wrong letter");
  assert(!answersMatch("green houses", "greek horse"), "a plural s and two wrong letters");
});

test("number words in two parts can be a year or two numbers", () => {
  assertEqual(normalizeAnswer("nineteen eighty four"), ["1984"]);
  assertEqual(normalizeAnswer("fifty fifty"), ["50", "50"]);
  assertEqual(normalizeAnswer("twenty one"), ["21"]);
  assertEqual(normalizeAnswer("twenty one twelve"), ["21", "12"]);
  assertEqual(normalizeAnswer("nine eleven"), ["9", "11"]);
  assertEqual(normalizeAnswer("nineteen oh five"), ["1905"]);
  assertEqual(normalizeAnswer("ten oh"), ["10", "oh"]);
  assertEqual(normalizeAnswer("nineteen eighty four thousand"), ["1984", "1000"]);
  assertEqual(normalizeAnswer("two thousand nineteen eighty"), ["2019", "80"]);
});

test("normalizeAnswer keeps the minus sign and the decimal point of a number", () => {
  assertEqual(normalizeAnswer("-5"), ["-5"]);
  assertEqual(normalizeAnswer("x -5"), ["x", "-5"]);
  assertEqual(normalizeAnswer("x-5"), ["x", "5"]);
  assertEqual(normalizeAnswer("5-"), ["5"]);
  assertEqual(normalizeAnswer(".5"), ["0.5"]);
  assertEqual(normalizeAnswer("v.5"), ["v", "5"]);
  assertEqual(normalizeAnswer("1.2.3"), ["1.2", "3"]);
  assertEqual(normalizeAnswer("-0"), ["0"]);
  assertEqual(normalizeAnswer("-007.50"), ["-7.5"]);
  assertEqual(normalizeAnswer("minus"), ["minu"]);
  assertEqual(normalizeAnswer("minus one hundred"), ["-100"]);
  assertEqual(normalizeAnswer("minus -5"), ["minu", "-5"]);
  assertEqual(normalizeAnswer("-3 million"), ["-3000000"]);
});

test("normalizeAnswer divides letters and digits", () => {
  assertEqual(normalizeAnswer("R2-D2"), ["r", "2", "d", "2"]);
  assertEqual(normalizeAnswer("B52s"), ["b", "52", "s"]);
  assertEqual(normalizeAnswer("Se7en"), ["se", "7", "en"]);
  assertEqual(normalizeAnswer("5th"), ["5", "th"]);
});

test("a very long answer does not take a long time", () => {
  const texts = [
    "a".repeat(100000),
    "one ".repeat(50000),
    "thousand and ".repeat(30000),
    "nineteen eighty ".repeat(25000),
    "1,".repeat(100000),
    "9".repeat(100000) + " million",
    "1." + "0".repeat(100000) + "1",
    "-.5 ".repeat(50000),
    "the" + " ".repeat(100000),
    "!".repeat(100000) + "a",
    "\ufdfa".repeat(20000),
  ];
  for (const text of texts) {
    const start = performance.now();
    assert(answersMatch(text, text));
    assert(!answersMatch(text, text + " b"));
    const ms = performance.now() - start;
    assert(ms < 5000, "the match of " + JSON.stringify(text.slice(0, 20)) + " took " + Math.round(ms) + " ms");
  }
});

test("normalizeAnswer gives the words that the game compares", () => {
  assertEqual(normalizeAnswer("The Three Musketeers!"), ["3", "musketeer"]);
  assertEqual(normalizeAnswer("in a hundred years"), ["in", "100", "year"]);
  assertEqual(normalizeAnswer("twenty five hundred"), ["2500"]);
  assertEqual(normalizeAnswer("\"The Beatles\""), ["beatle"]);
  assertEqual(normalizeAnswer("\u00c9clair au caf\u00e9"), ["eclair", "au", "cafe"]);
  assertEqual(normalizeAnswer("an"), ["an"]);
  assertEqual(normalizeAnswer("one and two"), ["1", "and", "2"]);
  assertEqual(normalizeAnswer("Rock and Roll"), ["rock", "and", "roll"]);
  assertEqual(normalizeAnswer("constructor toString"), ["constructor", "tostring"]);
  assertEqual(normalizeAnswer("   "), []);
});

test("findMatch gives the position of the first answer that matches", () => {
  const answers = ["The Moon", "Mars", "forty-two"];
  assertEqual(findMatch("moon", answers), 0);
  assertEqual(findMatch("42", answers), 2);
  assertEqual(findMatch("venus", answers), -1);
  assertEqual(findMatch("moon", []), -1);
});

test("article variants of Hogwash truths, aliases and house lies stay distinct from other choices", async () => {
  const { loadPack } = await import("../../site/js/game/content.js");
  const checked = new Set();
  for (const item of await loadPack("bluff")) {
    const keys = [item.truth, ...item.aliases];
    for (const [index, answer] of [...keys, ...item.lies].entries()) {
      const variant = answer.replace(/\s+(?:a|an|the)\s+/gi, " ");
      // A letter label such as "grade A eggs" is deliberately unchanged.
      if (variant === answer || !answersMatch(answer, variant)) continue;
      const rivals = index < keys.length ? item.lies : [...keys, ...item.lies.filter((lie) => lie !== answer)];
      assertEqual(findMatch(variant, rivals), -1, item.id + " also matches " + variant);
      checked.add(index === 0 ? "truth" : index < keys.length ? "alias" : "lie");
    }
  }
  assertEqual([...checked].sort(), ["alias", "lie", "truth"]);
});
