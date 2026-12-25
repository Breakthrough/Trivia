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
