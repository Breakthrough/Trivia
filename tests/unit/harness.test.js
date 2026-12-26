// Tests of the test tool.
import { assert, assertEqual, assertThrows, isEqual, test } from "../harness.js";

test("isEqual compares lists and objects by their contents", () => {
  assert(isEqual({ a: [1, 2, { b: null }] }, { a: [1, 2, { b: null }] }));
  assert(isEqual(NaN, NaN));
  assert(!isEqual({ a: 1 }, { a: 1, b: undefined }));
  assert(!isEqual([1, 2], [2, 1]));
  assert(!isEqual([], {}));
  assert(!isEqual(null, {}));
  assert(!isEqual(1, "1"));
  assert(!isEqual(Array(1), [undefined]));
  assert(!isEqual(Array(1), []));
});

test("sets compare distinct members without depending on insertion order", () => {
  assertEqual(new Set([1, { a: [2] }]), new Set([{ a: [2] }, 1]));
  assertThrows(() => assertEqual(new Set([1]), new Set([2])));
  assert(!isEqual(new Set([{ a: 1 }, { a: 1 }]), new Set([{ a: 1 }, { a: 2 }])));
  assert(!isEqual(new Set(), new Map()));
  assert(!isEqual({}, new Set()));
});

test("maps compare each key with its own value, including nested collections", () => {
  const map = new Map([["a", new Set([1])], ["b", undefined]]);
  assertEqual(map, new Map([["b", undefined], ["a", new Set([1])]]));
  assertThrows(() => assertEqual(map, new Map([["b", new Set([1])], ["a", undefined]])));
  assert(!isEqual(new Map([["a", undefined]]), new Map([["b", undefined]])));
  assert(!isEqual(new Map([["a", 1]]), new Map()));
});

test("dates, expressions and errors include their non-enumerable state", () => {
  assertEqual(new Date(123), new Date(123));
  assert(!isEqual(new Date(123), new Date(456)));
  assertEqual(/a/i, /a/i);
  assert(!isEqual(/a/i, /b/i));
  assert(!isEqual(/a/i, /a/g));
  assertEqual(new Error("same"), new Error("same"));
  assert(!isEqual(new Error("first"), new Error("second")));
  assert(!isEqual(new TypeError("same"), new Error("same")));
});

test("binary data uses the visible bytes and unrelated objects do not match", () => {
  const bytes = new Uint8Array([1, 2, 3]);
  assertEqual(new DataView(bytes.buffer, 1, 2), new DataView(new Uint8Array([2, 3]).buffer));
  assert(!isEqual(bytes.buffer, new Uint8Array([1, 2, 4]).buffer));
  assert(!isEqual(bytes, new Int8Array(bytes.buffer)));
  assert(!isEqual(new WeakMap(), new WeakMap()));
});

test("assertEqual throws when the values are different", () => {
  assertEqual({ a: [1] }, { a: [1] });
  assertThrows(() => assertEqual({ a: [1] }, { a: [2] }));
});

test("assert throws when the value is false", () => {
  assert(true);
  assertThrows(() => assert(0));
});

test("assertThrows throws when the function does not throw", () => {
  let thrown = false;
  try {
    assertThrows(() => {});
  } catch (error) {
    thrown = true;
  }
  assert(thrown);
});

test("a test can wait for a promise", async () => {
  const value = await new Promise((resolve) => setTimeout(() => resolve(7), 1));
  assertEqual(value, 7);
});

test("a test can add a note", (tools) => {
  assertEqual(typeof tools.note, "function");
});
