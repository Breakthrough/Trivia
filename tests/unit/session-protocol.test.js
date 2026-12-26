// Tests of the messages between the host and a phone.
import { assert, assertEqual, test } from "../harness.js";
import { LIMITS, checkHostMessage, checkPhoneMessage, cleanText } from "../../site/js/shared/protocol.js";
import { MAX_MESSAGE_BYTES, toWireText, wireBytes } from "../../site/js/net/link.js";

test("phone message sizes count UTF-8 bytes, including emoji and non-Latin letters", () => {
  assertEqual(wireBytes("Hi \u00e9 \u6771 \ud83c\udfb6"), 14);
  const phrase = "\u6771".repeat(Math.floor((MAX_MESSAGE_BYTES - 2) / 3));
  assertEqual(wireBytes(toWireText(phrase)), 2 + 3 * phrase.length);
  assertEqual(toWireText(phrase + "\u6771"), null);
});

const TOKEN = "0123456789abcdef0123";

test("cleanText removes line breaks, control characters and extra spaces", () => {
  assertEqual(cleanText("  Sam \n\t Lee  ", 16), "Sam Lee");
  assertEqual(cleanText("a\u0000b\u007fc", 16), "a b c");
  assertEqual(cleanText(null, 16), "");
  assertEqual(cleanText(42, 16), "");
  assertEqual(cleanText({ toString: () => "x" }, 16), "");
});

test("cleanText removes the marks that hide text or change its direction", () => {
  assertEqual(cleanText("ab\u202ecd", 16), "ab cd");
  assertEqual(cleanText("\u200bSam\ufeff", 16), "Sam");
  assertEqual(cleanText("a\u2066b\u2069c", 16), "a b c");
});

test("player text preserves joined emoji without keeping loose joiners", () => {
  const name = "Sam \u{1f469}\u{1f3fd}\u200d\u{1f4bb}";
  assertEqual(cleanText(name, 16), name);
  assertEqual(cleanText(name, 7), "Sam \u{1f469}\u{1f3fd}");
  assertEqual(cleanText("\u200d\u200c", 16), "");
  assertEqual(cleanText("a\u200db", 16), "a b");
  assertEqual(cleanText("\u0645\u06cc\u200c\u0631\u0648\u062f", 16), "\u0645\u06cc\u200c\u0631\u0648\u062f");
  assertEqual(cleanText("Zoe\u0308", 16), "Zo\u00eb");
});

test("cleanText cuts a long text and counts a character of two halves as one", () => {
  assertEqual(cleanText("x".repeat(500), 16), "x".repeat(16));
  assertEqual(cleanText("\ud83d\ude00".repeat(20), 16), "\ud83d\ude00".repeat(16));
  // One half of a character is not a character.
  assertEqual(cleanText("a\ud83db", 16), "ab");
  assertEqual(cleanText("abc def", 4), "abc");
});

test("a hello needs a version, and a seat needs its token and a number", () => {
  assertEqual(checkPhoneMessage({ type: "hello", v: 2, build: "dev", more: 1 }), { type: "hello", v: 2, build: "dev" });
  assertEqual(
    checkPhoneMessage({ type: "hello", v: 2, build: "dev", seatId: "s1", k: TOKEN, n: 5 }),
    { type: "hello", v: 2, build: "dev", seatId: "s1", k: TOKEN, n: 5 },
  );
  assertEqual(checkPhoneMessage({ type: "hello", v: "2", build: "dev" }), null);
  assertEqual(checkPhoneMessage({ type: "hello", v: 2 }), null);
  assertEqual(checkPhoneMessage({ type: "hello", v: 2, build: "dev", seatId: "s1" }), null);
  assertEqual(checkPhoneMessage({ type: "hello", v: 2, build: "dev", seatId: "s1", k: TOKEN }), null);
  assertEqual(checkPhoneMessage({ type: "hello", v: 2, build: "dev", seatId: "s 1", k: TOKEN, n: 5 }), null);
  assertEqual(checkPhoneMessage({ type: "hello", v: 2, build: "dev", seatId: "s1", k: TOKEN, n: -1 }), null);
  assertEqual(checkPhoneMessage({ type: "hello", v: 2, build: "b".repeat(100) }).build.length, 40);
});

test("a join gets a clean name", () => {
  assertEqual(checkPhoneMessage({ type: "join", name: "  Sam\n", avatar: "crown" }), { type: "join", name: "Sam", avatar: "crown" });
  assertEqual(checkPhoneMessage({ type: "join", name: "x".repeat(60), avatar: "crown" }).name.length, LIMITS.name);
  assertEqual(checkPhoneMessage({ type: "join", name: "", avatar: "crown" }).name, "");
  assertEqual(checkPhoneMessage({ type: "join", name: ["Sam"], avatar: "crown" }), null);
  assertEqual(checkPhoneMessage({ type: "join", name: "Sam", avatar: "<b>" }), null);
  assertEqual(checkPhoneMessage({ type: "join", name: "Sam" }), null);
});

test("an intent needs the token, the numbers, the phase and a kind", () => {
  const intent = { type: "intent", k: TOKEN, n: 7, i: 7, phaseId: 3, kind: "answer", value: 2 };
  assertEqual(checkPhoneMessage({ ...intent, seatId: "other" }), intent);
  assertEqual(checkPhoneMessage({ ...intent, kind: "lead:pause", value: null }).kind, "lead:pause");
  assertEqual(checkPhoneMessage({ type: "intent", k: TOKEN, n: 7, i: 7, phaseId: 3, kind: "spin" }).value, null);
  for (const change of [{ k: undefined }, { k: 5 }, { n: 1.5 }, { n: "7" }, { i: undefined }, { phaseId: "3" }, { phaseId: 1.5 },
    { kind: "" }, { kind: "a b" }, { kind: 5 }, { kind: "x".repeat(41) }]) {
    assertEqual(checkPhoneMessage({ ...intent, ...change }), null, JSON.stringify(change));
  }
});

test("the value of an intent has few levels and no key that changes an object", () => {
  const intent = { type: "intent", k: TOKEN, n: 7, i: 7, phaseId: 3, kind: "answer" };
  assert(checkPhoneMessage({ ...intent, value: { low: 1, high: [2, 3] } }) !== null);
  assert(checkPhoneMessage({ ...intent, value: [[[[1]]]] }) !== null);
  assertEqual(checkPhoneMessage({ ...intent, value: [[[[[1]]]]] }), null);
  assertEqual(checkPhoneMessage({ ...intent, value: JSON.parse('{"__proto__":{"x":1}}') }), null);
  assertEqual(checkPhoneMessage({ ...intent, value: JSON.parse('[{"__proto__":1}]') }), null);
});

test("a ping can have a seat or no seat, and a bye needs a seat", () => {
  assertEqual(checkPhoneMessage({ type: "ping", t: 1.5 }), { type: "ping", t: 1.5, ve: 0, vn: 0 });
  assertEqual(checkPhoneMessage({ type: "ping", t: 1, ve: 2, vn: 9, k: TOKEN, n: 4 }), { type: "ping", t: 1, ve: 2, vn: 9, k: TOKEN, n: 4 });
  assertEqual(checkPhoneMessage({ type: "ping", t: 1, k: TOKEN }), null);
  assertEqual(checkPhoneMessage({ type: "ping", t: "1" }), null);
  assertEqual(checkPhoneMessage({ type: "ping", t: Infinity }), null);
  assertEqual(checkPhoneMessage({ type: "bye", k: TOKEN, n: 4 }), { type: "bye", k: TOKEN, n: 4 });
  assertEqual(checkPhoneMessage({ type: "bye" }), null);
});

test("a phone message that is not an object, has no known type or is too large is refused", () => {
  for (const message of [null, undefined, 5, "hello", [], [{ type: "bye" }], {}, { type: "view" }, { type: "welcome" },
    { type: "constructor" }, { type: ["hello"] }]) {
    assertEqual(checkPhoneMessage(message), null, JSON.stringify(message));
  }
  const large = { type: "hello", v: 2, build: "dev", junk: "x".repeat(LIMITS.messageChars) };
  assertEqual(checkPhoneMessage(large), null);
  const loop = { type: "hello", v: 2, build: "dev" };
  loop.self = loop;
  assertEqual(checkPhoneMessage(loop), null);
});

test("the messages of the host are checked", () => {
  const view = { stage: "lobby" };
  const welcome = { type: "welcome", v: 2, build: "dev", room: "BCDF", seatId: "s1", token: TOKEN, n: 0, e: 1, vn: 3, view };
  assertEqual(checkHostMessage(welcome), welcome);
  assertEqual(checkHostMessage({ ...welcome, token: "" }), null);
  assertEqual(checkHostMessage({ ...welcome, view: null }), null);
  assertEqual(checkHostMessage({ ...welcome, vn: undefined }), null);
  assertEqual(checkHostMessage({ type: "view", e: 1, n: 2, view }), { type: "view", e: 1, n: 2, view });
  assertEqual(checkHostMessage({ type: "view", e: 1, n: 2, view: [] }), null);
  assertEqual(checkHostMessage({ type: "view", e: 1, view }), null);
  assertEqual(checkHostMessage({ type: "refused", reason: "full" }), { type: "refused", reason: "full" });
  assertEqual(checkHostMessage({ type: "bye", reason: 5 }), null);
  assertEqual(checkHostMessage({ type: "who" }), { type: "who", n: 0 });
  assertEqual(checkHostMessage({ type: "who", n: 12 }), { type: "who", n: 12 });
  assertEqual(checkHostMessage({ type: "ack", i: 4 }), { type: "ack", i: 4 });
  assertEqual(checkHostMessage({ type: "ack" }), null);
  assertEqual(checkHostMessage({ type: "pong", t: 3 }), { type: "pong", t: 3 });
  for (const message of [null, 5, "view", [], {}, { type: "hello" }]) assertEqual(checkHostMessage(message), null);
});
