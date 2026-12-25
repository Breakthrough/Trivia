// The clock of the session layer.
//
// The session code does not use the timers of the browser directly. It gets a clock, so the
// unit tests can give a clock that they control.

/**
 * @typedef {Object} Clock
 * @property {() => number} now The time in milliseconds from a fixed start. It only grows.
 * @property {() => number} wall The time of day in milliseconds, as Date.now gives it. A
 *   change of the system time can move it back.
 * @property {(ms: number, action: () => void) => (() => void)} every Calls the action at
 *   intervals. Returns a function that stops the calls.
 * @property {(ms: number, action: () => void) => (() => void)} after Calls the action one time
 *   after the given time. Returns a function that cancels the call.
 */

/** The clock of the browser. @type {Clock} */
export const browserClock = {
  now: () => performance.now(),
  wall: () => Date.now(),
  every(ms, action) {
    const id = setInterval(action, ms);
    return () => clearInterval(id);
  },
  after(ms, action) {
    const id = setTimeout(action, ms);
    return () => clearTimeout(id);
  },
};
