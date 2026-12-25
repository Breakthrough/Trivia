// The timer of a phase on a screen.
//
// A view of the engine has the time that is left in the phase. Views come at irregular times: the
// host gets one with each tick, and a phone gets one only when something changes. Between two
// views, the screen counts down with its own clock. A new view moves the timer only when the
// timer is wrong by more than JUMP_MS, so the timer does not jump with each view.

/**
 * @typedef {Object} Anchor
 * A time that is left, and the moment of the local clock at which it was correct.
 * @property {number} phaseId
 * @property {boolean} paused  While true, the time that is left does not change.
 * @property {number} leftMs
 * @property {number} at       The value of the local clock, in milliseconds.
 */

/** @typedef {{ id: number, totalMs: number | null, remainingMs: number | null } | null} PhaseTimes */

/** A new view moves the timer only when the timer is wrong by more than this time. */
export const JUMP_MS = 400;

/**
 * Gives the time that is left at a moment of the local clock.
 * @param {Anchor | null} anchor
 * @param {number} now
 * @returns {number} The time in milliseconds. It is 0 without an anchor.
 */
export function leftAt(anchor, now) {
  if (!anchor) return 0;
  return anchor.paused ? anchor.leftMs : Math.max(0, anchor.leftMs - Math.max(0, now - anchor.at));
}

/**
 * Brings the anchor of a timer up to date with a new view.
 * @param {Anchor | null} anchor  The anchor before the view.
 * @param {PhaseTimes} phase      The phase of the view.
 * @param {boolean} paused        True when the game is paused.
 * @param {number} now            The value of the local clock.
 * @returns {Anchor | null} The same anchor when it is still correct. Null when the phase has no timer.
 */
export function syncAnchor(anchor, phase, paused, now) {
  if (!phase || phase.remainingMs === null || phase.totalMs === null) return null;
  const fresh = { phaseId: phase.id, paused, leftMs: phase.remainingMs, at: now };
  if (!anchor || anchor.phaseId !== phase.id || anchor.paused !== paused) return fresh;
  return Math.abs(phase.remainingMs - leftAt(anchor, now)) > JUMP_MS ? fresh : anchor;
}
