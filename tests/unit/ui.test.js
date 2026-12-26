// The phone and host use the same countdown, labels and addresses.
import { assert, assertEqual, test } from "../harness.js";
import { leftAt, syncAnchor } from "../../site/js/ui/clock.js";
import {
  formatChange, formatPoints, joinLink, optionLetter, ordinal, phoneSite, plural, ratingOf, shortAddress, wedgeEffect, wedgeLabel,
} from "../../site/js/ui/format.js";

test("a local countdown never adds time or goes below zero", () => {
  const phase = { id: 3, totalMs: 12000, remainingMs: 9000 };
  const anchor = syncAnchor(null, phase, false, 1500);
  assertEqual(leftAt(anchor, 1000), 9000);
  assertEqual(leftAt(anchor, 3500), 7000);
  assertEqual(leftAt(anchor, 12000), 0);
  assertEqual(leftAt(null, 3200), 0);
  assertEqual(syncAnchor(anchor, null, false, 2500), null);
  assertEqual(syncAnchor(anchor, { id: 4, totalMs: null, remainingMs: null }, false, 2500), null);
});

test("only large time changes or a new phase correct the countdown", () => {
  const phase = { id: 3, totalMs: 12000, remainingMs: 12000 };
  const anchor = syncAnchor(null, phase, false, 1500);
  assert(syncAnchor(anchor, phase, false, 1900) === anchor);
  assert(syncAnchor(anchor, phase, false, 2000) !== anchor);
  assertEqual(syncAnchor(anchor, { ...phase, id: 4 }, false, 1700).phaseId, 4);
});

test("the countdown pauses and resumes from the host's latest time", () => {
  const phase = { id: 2, totalMs: 12000, remainingMs: 10000 };
  const paused = syncAnchor(null, phase, true, 2000);
  assertEqual(leftAt(paused, 14000), 10000);
  const resumed = syncAnchor(paused, phase, false, 14000);
  assertEqual(leftAt(resumed, 15000), 9000);
});

test("scores use commas and a sign for changes", () => {
  assertEqual(formatPoints(1000), "1,000");
  assertEqual(formatPoints(1234567), "1,234,567");
  assertEqual(formatPoints(-550), "\u2212550");
  assertEqual(formatChange(12.8), "+13");
  assertEqual(formatChange(-12.8), "\u221213");
  assertEqual(formatChange(0), "+0");
});

test("place, player count and options have short labels", () => {
  assertEqual([1, 2, 3, 4, 10, 11, 12, 13, 21].map(ordinal), ["1st", "2nd", "3rd", "4th", "10th", "11th", "12th", "13th", "21st"]);
  assertEqual(plural(1, "player", "players"), "1 player");
  assertEqual(plural(0, "player", "players"), "0 players");
  assertEqual([0, 1, 2, 3].map(optionLetter), ["A", "B", "C", "D"]);
});

test("only the two adults-only ratings get the 18+ badge", () => {
  assertEqual(ratingOf("family").age, "12+");
  assertEqual(ratingOf("cheeky").age, "18+");
  assertEqual(ratingOf("rated").age, "18+");
  assertEqual(ratingOf("constructor").label, "All ages");
});

test("a join link carries only the room and the explicit link choices", () => {
  const site = "https://example.org/Trivia/?demo=1&hub=1&room=WRNG#old";
  assertEqual(joinLink(site, "BKTR"), "https://example.org/Trivia/?room=BKTR&hub=1");
  assertEqual(joinLink("https://example.org/?rtc=1", "BKTR"), "https://example.org/?room=BKTR&rtc=1");
  assertEqual(shortAddress(site), "example.org/Trivia");
  assertEqual(shortAddress("http://localhost:8000/index.html"), "http://localhost:8000");
});

test("the QR uses the hosted game path and supports local LAN development", () => {
  const root = "https://example.org/Trivia/";
  const override = "join=http://192.168.1.8:8070/game/";
  assertEqual(phoneSite(root + "host/?" + override + "&rtc=1"), root + "?rtc=1");
  assertEqual(phoneSite("http://localhost:7000/host/?" + override + "&hub=1"), "http://192.168.1.8:8070/game/?hub=1");
  assertEqual(phoneSite("http://[::1]:8000/host/?join=http://10.1.2.3/"), "http://10.1.2.3/");
  assertEqual(phoneSite("http://127.0.0.1/host/?join=missing"), "http://127.0.0.1/");
  assertEqual(phoneSite("http://localhost/host/?join=https://example.org/"), "http://localhost/");
});

test("wheel labels distinguish every outcome and identify a steal", () => {
  const kinds = ["plus", "share", "steal", "double", "whiff"];
  assertEqual(kinds.map((kind) => wedgeLabel({ kind, value: 200 })), ["+200", "Share", "Steal", "Double", "Whiff"]);
  assertEqual(wedgeEffect({ kind: "steal", value: 200 }, "Lee"), "200 points from Lee.");
  assertEqual(wedgeEffect({ kind: "steal", value: 200 }), "Nobody has points to take.");
});
