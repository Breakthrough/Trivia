// Tests of the match rules for typed answers.
import { assert, assertEqual, test } from "../harness.js";
import { answersMatch, findMatch, normalizeAnswer } from "../../site/js/game/text-match.js";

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

test("normalizeAnswer gives the words that the game compares", () => {
  assertEqual(normalizeAnswer("The Three Musketeers!"), ["3", "musketeer"]);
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
