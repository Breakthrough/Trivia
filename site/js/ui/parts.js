// Parts that the host screen and the phone screen share.

import { leftAt, syncAnchor } from "./clock.js";
import { ratingOf } from "./format.js";
import { Icon } from "./icons.js";
import { html, useEffect, useLayoutEffect, useRef, useState } from "./lib.js";

/** @typedef {import("./clock.js").PhaseTimes} PhaseTimes */

/**
 * @returns {boolean} True when the person asked the system for less motion.
 */
export function wantsLessMotion() {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Keeps the timer of a phase. The timer counts down with the clock of this device between two
 * views, and it stops while the game is paused.
 * @param {PhaseTimes} phase   The phase of the newest view.
 * @param {boolean} paused
 * @returns {() => number} A function that gives the time that is left now, in milliseconds.
 */
export function useClock(phase, paused) {
  const anchor = useRef(/** @type {import("./clock.js").Anchor | null} */ (null));
  // Only a new host view can correct the clock. Rendering a new second or a tapped
  // answer reuses the old view, including its original remainingMs.
  const previous = useRef(null);
  if (previous.current !== phase || (anchor.current && anchor.current.paused !== paused)) {
    previous.current = phase;
    anchor.current = syncAnchor(anchor.current, phase, paused, performance.now());
  }
  return useRef(() => leftAt(anchor.current, performance.now())).current;
}

/**
 * The timer of a phase: a bar that gets shorter and the seconds that are left.
 * A phase without a timer gives an empty bar of the same size, so the layout does not move.
 * @param {{ phase: PhaseTimes, paused: boolean, label?: string }} props
 */
export function TimerBar(props) {
  const phase = props.phase && props.phase.remainingMs !== null && props.phase.totalMs !== null ? props.phase : null;
  const left = useClock(phase, props.paused);
  const total = phase ? /** @type {number} */ (phase.totalMs) : null;
  const fill = useRef(/** @type {HTMLElement | null} */ (null));
  const [seconds, setSeconds] = useState(/** @type {number | null} */ (null));

  useEffect(() => {
    if (total === null) {
      setSeconds(null);
      return undefined;
    }
    const still = wantsLessMotion();
    let frame = 0;
    const draw = () => {
      const ms = left();
      const shown = Math.ceil(ms / 1000);
      setSeconds(shown);
      // With less motion, the bar moves one step each second.
      const part = Math.min(1, (still ? shown * 1000 : ms) / total);
      if (fill.current) fill.current.style.setProperty("--part", part.toFixed(4));
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [total, phase && phase.id]);

  const name = "timer" + (total === null ? " is-off" : "") + (seconds !== null && seconds <= 3 ? " is-low" : "");
  return html`
    <div class=${name} role="timer" aria-label=${props.label || "Time left"} aria-hidden=${total === null ? "true" : null}>
      <div class="timer-track"><div class="timer-fill" ref=${fill}></div></div>
      <span class="timer-count">${total === null || seconds === null ? "" : seconds}</span>
    </div>
  `;
}

/**
 * The badge with the rating of the game.
 * @param {{ tone: string }} props
 */
export function RatingBadge(props) {
  const rating = ratingOf(props.tone);
  return html`
    <span class="rating" data-tone=${props.tone}>
      <span class="sr-only">Rating: </span>${rating.label}<span class="rating-age">${rating.age}</span>
    </span>
  `;
}

/**
 * A button for an action that the person cannot undo. The first click arms the button and
 * changes its text. The second click does the action. Pressing Escape or leaving the button
 * cancels, and the button also disarms after some seconds.
 * @param {{
 *   label: any,
 *   sure: any,
 *   onConfirm: () => void,
 *   class?: string,
 *   icon?: string,
 *   disabled?: boolean,
 *   id?: string,
 *   title?: string,
 *   ariaLabel?: string,
 *   sureLabel?: string,
 *   buttonRef?: any,
 * }} props
 */
export function ArmButton(props) {
  const [armed, setArmed] = useState(false);
  const [status, setStatus] = useState("");
  const localRef = useRef(/** @type {HTMLButtonElement | null} */ (null));
  const setRef = (node) => {
    localRef.current = node;
    if (typeof props.buttonRef === "function") props.buttonRef(node);
    else if (props.buttonRef) props.buttonRef.current = node;
  };
  const confirmText = props.sureLabel || (typeof props.sure === "string" ? props.sure : "Confirm action.");

  useEffect(() => {
    if (props.disabled && armed) {
      setArmed(false);
      setStatus("");
    }
  }, [props.disabled, armed]);

  useEffect(() => {
    if (!armed) return undefined;
    const timer = setTimeout(() => {
      setArmed(false);
      setStatus("Confirmation cancelled.");
    }, 8000);
    const onDocKeyDown = (event) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      setArmed(false);
      setStatus("Cancelled.");
    };
    document.addEventListener("keydown", onDocKeyDown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("keydown", onDocKeyDown);
    };
  }, [armed]);

  const click = () => {
    if (!armed) {
      setArmed(true);
      setStatus(confirmText + " Activate again to confirm, or press Escape to cancel.");
      return undefined;
    }
    setArmed(false);
    setStatus("");
    return props.onConfirm();
  };

  const keyDown = (event) => {
    if (!armed || event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    setArmed(false);
    setStatus("Cancelled.");
  };

  const blur = () => {
    if (armed) {
      setArmed(false);
      setStatus("");
    } else if (status) {
      setStatus("");
    }
  };

  return html`
    <button type="button" ref=${setRef} id=${props.id} title=${props.title || null}
      aria-label=${armed ? props.sureLabel || null : props.ariaLabel || null}
      class=${(props.class || "btn") + (armed ? " is-armed" : "")}
      disabled=${Boolean(props.disabled)}
      onClick=${click} onKeyDown=${keyDown} onBlur=${blur}>
      ${props.icon ? html`<${Icon} name=${props.icon} />` : null}
      <span>${armed ? props.sure : props.label}</span>
    </button>
    <span class="sr-only" role="status" aria-live="polite" aria-atomic="true">${status}</span>
  `;
}

/**
 * One line of text that gets a smaller font when the line is too long for its box, for example
 * a long name of a player. The text never leaves its box.
 * @param {{ text: string, class?: string }} props
 */
export function FitText(props) {
  const box = useRef(/** @type {HTMLElement | null} */ (null));
  const [width, setWidth] = useState(0);
  useEffect(() => {
    // The box can get a different width when the layout or the window changes.
    const element = box.current;
    if (!element || typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    element.style.setProperty("--fit", "1");
    const room = element.clientWidth;
    const need = element.scrollWidth;
    if (room > 0 && need > room) element.style.setProperty("--fit", Math.max(0.5, room / need - 0.01).toFixed(3));
  }, [props.text, width]);
  return html`<span class=${"fit" + (props.class ? " " + props.class : "")} ref=${box}>${props.text}</span>`;
}
