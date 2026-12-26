// A very small test tool for the browser.
// A test file imports "test" and the assert functions, and calls test() for each case.
// The tests page loads all test files and then calls runTests().

/**
 * @typedef {Object} TestTools
 * @property {(text: string) => void} note Adds a line of text to the result of the test.
 */

/**
 * @typedef {Object} TestResult
 * @property {string} file    The name of the test file.
 * @property {string} name    The name of the test.
 * @property {boolean} ok     True when the test passed.
 * @property {string} error   The message of the failure. Empty when the test passed.
 * @property {string[]} notes The lines that the test added with note().
 * @property {number} ms      The time that the test took.
 */

/** @type {{ file: string, name: string, fn: (tools: TestTools) => any }[]} */
const tests = [];

let currentFile = "";

/**
 * Sets the file name for the tests that register next. The tests page calls it before each import.
 * @param {string} name
 */
export function setFile(name) {
  currentFile = name;
}

/**
 * Registers a test. The test fails when the function throws or when its promise rejects.
 * @param {string} name
 * @param {(tools: TestTools) => any} fn
 */
export function test(name, fn) {
  tests.push({ file: currentFile, name, fn });
}

/**
 * Fails the test when the value is not true.
 * @param {any} value
 * @param {string} [message]
 */
export function assert(value, message) {
  if (!value) throw new Error(message || "Expected a true value.");
}

/**
 * Fails the test when the two values are not equal. It compares lists and objects by their contents.
 * @param {any} actual
 * @param {any} expected
 * @param {string} [message]
 */
export function assertEqual(actual, expected, message) {
  if (!isEqual(actual, expected)) {
    const text = "Expected " + show(expected) + " but got " + show(actual) + ".";
    throw new Error(message ? message + " " + text : text);
  }
}

/**
 * Fails the test when the function does not throw.
 * @param {() => any} fn
 * @param {string} [message]
 */
export function assertThrows(fn, message) {
  try {
    fn();
  } catch (error) {
    return;
  }
  throw new Error(message || "Expected the function to throw.");
}

/**
 * Compare acyclic test data by content. Maps and sets ignore insertion order.
 * Unrecognized object types only compare equal by identity.
 * @param {any} a
 * @param {any} b
 * @returns {boolean}
 */
export function isEqual(a, b) {
  if (a === b) return true;
  if (typeof a === "number" && typeof b === "number") return Number.isNaN(a) && Number.isNaN(b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  const prototype = Object.getPrototypeOf(a);
  if (prototype !== Object.getPrototypeOf(b)) return false;
  if (a instanceof Set || a instanceof Map) {
    if (a.size !== b.size) return false;
    // Each member or [key, value] entry matches exactly once, even when
    // two different object keys have the same contents.
    const remaining = [...b];
    for (const entry of a) {
      const index = remaining.findIndex(other => isEqual(entry, other));
      if (index < 0) return false;
      remaining.splice(index, 1);
    }
    return true;
  }
  if (a instanceof Date) return isEqual(a.getTime(), b.getTime());
  if (a instanceof RegExp) return a.source === b.source && a.flags === b.flags && a.lastIndex === b.lastIndex;
  if (a instanceof ArrayBuffer) return isEqual(new Uint8Array(a), new Uint8Array(b));
  if (ArrayBuffer.isView(a)) {
    if (a.byteLength !== b.byteLength) return false;
    const left = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    const right = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
    return left.every((byte, index) => byte === right[index]);
  }
  if (a instanceof Error) {
    if (a.name !== b.name || a.message !== b.message || !isEqual(a.cause, b.cause)) return false;
    if (a instanceof AggregateError && !isEqual(a.errors, b.errors)) return false;
  } else if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
  } else if (prototype !== Object.prototype && prototype !== null) {
    return false;
  }
  // Compare the present keys as well as length to catch holes in sparse arrays.
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && isEqual(a[key], b[key]));
}

/**
 * Gives a short text for a value, for the message of a failure.
 * @param {any} value
 * @returns {string}
 */
function show(value) {
  let text;
  try {
    text = JSON.stringify(value, (key, item) => {
      if (item instanceof Set) return { Set: [...item] };
      if (item instanceof Map) return { Map: [...item] };
      if (item instanceof Error || item instanceof RegExp) return String(item);
      return item;
    });
  } catch (error) {
    text = undefined;
  }
  if (text === undefined) text = String(value);
  return text.length > 400 ? text.slice(0, 400) + "..." : text;
}

/**
 * Runs all registered tests, one after the other.
 * @param {(result: TestResult) => void} [onResult] The tool calls this after each test.
 * @returns {Promise<TestResult[]>}
 */
export async function runTests(onResult) {
  /** @type {TestResult[]} */
  const results = [];
  for (const entry of tests) {
    /** @type {string[]} */
    const notes = [];
    const start = performance.now();
    let error = "";
    try {
      await entry.fn({ note: (text) => notes.push(String(text)) });
    } catch (caught) {
      error = caught instanceof Error ? caught.message || caught.name : String(caught);
      if (!error) error = "The test failed.";
    }
    const result = {
      file: entry.file,
      name: entry.name,
      ok: error === "",
      error,
      notes,
      ms: Math.round(performance.now() - start),
    };
    results.push(result);
    if (onResult) onResult(result);
  }
  return results;
}
