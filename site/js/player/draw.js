// The phone of Fine Line. The artist draws on a canvas and the phone sends the lines in small
// chunks. All other players tap one of six words. Only the big screen shows the picture.
import {
  GRID, MAX_CHUNK_OPS, MAX_CHUNK_POINTS, MAX_POINTS, MAX_STROKES, OP, countPoints, packPoint, paintPaper,
} from "../game/modes/draw.js";
import { formatChange, optionLetter, ordinal } from "../ui/format.js";
import { html, useEffect, useLayoutEffect, useRef, useState } from "../ui/lib.js";
import { ArmButton, TimerBar } from "../ui/parts.js";

/** @typedef {{ game: import("../game/types.js").SeatView, send: (kind: string, value?: unknown) => boolean, away: boolean }} Props */

/** The phone sends the new lines at this interval. */
export const FLUSH_MS = 300;
/** Without a confirmation in this time, the phone sends the operations again. */
export const RESEND_MS = 2000;
const SYNC_RETRY_MS = 2000;
/** The most operations that wait for a confirmation before the phone holds new chunks. */
const WINDOW_OPS = 24;
/** One operation has no more points than this. An operation always fits in one chunk. */
const MAX_OP_POINTS = 200;
/** The pen ignores a move that is shorter than this many grid cells. */
const MIN_STEP = 4;
/** A tap that the host did not confirm unlocks the choices after this time. */
const PENDING_MS = 4000;
/** The canvas has no more device pixels than this on each side. */
const MAX_SIDE = 1200;

function edge(value) {
  const number = Number(value);
  return number > 0 ? Math.min(GRID - 1, number) : 0;
}

/**
 * The picture of the artist and the operations that the host has not confirmed.
 *
 * The session confirms only the newest intent of a seat, so a lost chunk can stay lost. The pen
 * gives each operation a number. The host does the operations in order and gives back the number
 * of operations that it has ("ack"). The pen keeps each operation until the host confirms it, and
 * sends it again when no confirmation comes.
 */
export class Pen {
  /** @param {number} [ack] The number of operations that the host has for this round. */
  constructor(ack = 0) {
    /** @type {number[][]} */
    this.strokes = [];
    this.points = 0;
    /** False after a reload of the page, until the host gives the picture back. */
    this.synced = ack === 0;
    /** The complete operations that the host has not confirmed. @type {number[][]} */
    this.ops = [];
    /** The number of the first operation in "ops". */
    this.base = ack;
    /** How many operations of "ops" are on their way to the host. */
    this.sent = 0;
    /** The operation that still gets points. @type {number[] | null} */
    this.open = null;
    this.isDown = false;
    /** @type {number[] | null} */
    this.last = null;
    /** The time of the oldest chunk without a confirmation. */
    this.since = 0;
    /** True after a time-out. The pen then sends one chunk and waits for its confirmation. */
    this.stalled = false;
    /** True when the canvas must paint again. */
    this.dirty = true;
  }

  get full() {
    return this.points >= MAX_POINTS || this.strokes.length >= MAX_STROKES;
  }

  /** Closes the open operation. */
  seal() {
    if (this.open) this.ops.push(this.open);
    this.open = null;
  }

  /**
   * Starts a stroke. The position is in grid cells.
   * @returns {boolean} False when the picture is full or not ready.
   */
  down(x, y) {
    if (!this.synced || this.full) return false;
    this.seal();
    const point = packPoint(x, y);
    this.strokes.push([point]);
    this.points += 1;
    this.open = [OP.begin, point];
    this.isDown = true;
    this.last = [edge(x), edge(y)];
    this.dirty = true;
    return true;
  }

  /**
   * Adds a point to the stroke.
   * @returns {boolean} False when the pen is up, the picture is full or the move is too short.
   */
  move(x, y) {
    if (!this.isDown || !this.last || this.points >= MAX_POINTS) return false;
    const dx = edge(x) - this.last[0];
    const dy = edge(y) - this.last[1];
    if (dx * dx + dy * dy < MIN_STEP * MIN_STEP) return false;
    const point = packPoint(x, y);
    if (!this.open) this.open = [OP.add];
    this.open.push(point);
    this.strokes[this.strokes.length - 1].push(point);
    this.points += 1;
    this.last = [edge(x), edge(y)];
    this.dirty = true;
    if (this.open.length > MAX_OP_POINTS) this.seal();
    return true;
  }

  up() {
    this.isDown = false;
  }

  /** Removes the last stroke. */
  undo() {
    if (!this.synced || !this.strokes.length) return false;
    this.seal();
    this.isDown = false;
    this.points -= this.strokes.pop().length;
    this.ops.push([OP.undo]);
    this.dirty = true;
    return true;
  }

  /** Removes all strokes. */
  clear() {
    if (!this.synced || !this.strokes.length) return false;
    this.seal();
    this.isDown = false;
    this.strokes = [];
    this.points = 0;
    this.ops.push([OP.clear]);
    this.dirty = true;
    return true;
  }

  /**
   * Takes the confirmation of the host.
   * @param {number} ack The number of operations that the host has.
   * @param {number} now
   * @returns {boolean} False when the host and the phone do not agree. The phone must then get
   *   the picture from the host again.
   */
  heard(ack, now) {
    if (!this.synced || !Number.isInteger(ack)) return true;
    if (ack < this.base || ack > this.base + this.ops.length) {
      this.synced = false;
      this.isDown = false;
      return false;
    }
    const count = ack - this.base;
    if (count > 0) {
      this.ops.splice(0, count);
      this.base = ack;
      this.sent = Math.max(0, this.sent - count);
      this.since = now;
      this.stalled = false;
    }
    return true;
  }

  /**
   * Takes the picture of the host. The operations that the host does not have are lost.
   * @param {number[][]} strokes
   * @param {number} ack
   */
  adopt(strokes, ack) {
    this.strokes = strokes.map((stroke) => stroke.slice());
    this.points = countPoints(this.strokes);
    this.ops = [];
    this.base = ack;
    this.sent = 0;
    this.open = null;
    this.isDown = false;
    this.last = null;
    this.stalled = false;
    this.synced = true;
    this.dirty = true;
  }

  /**
   * Sends the next chunk, if one is due. Call it at the interval FLUSH_MS.
   * @param {(chunk: {s: number, o: number[][]}) => boolean} send Gives false when the chunk did not go out.
   * @param {number} now
   * @returns {boolean} True when a chunk went out.
   */
  flush(send, now) {
    if (!this.synced) return false;
    this.seal();
    if (this.sent > 0 && now - this.since >= RESEND_MS) {
      // No confirmation came. Go back to the first operation that the host did not confirm.
      this.sent = 0;
      this.stalled = true;
    } else if (this.stalled && this.sent > 0) {
      // One chunk is out as a probe. More copies would only load the relay.
      return false;
    }
    if (this.sent >= this.ops.length) return false;
    if (!this.stalled && this.sent >= WINDOW_OPS) return false;
    const chunk = [];
    let points = 0;
    let index = this.sent;
    while (index < this.ops.length && chunk.length < MAX_CHUNK_OPS) {
      const size = this.ops[index].length - 1;
      if (chunk.length && points + size > MAX_CHUNK_POINTS) break;
      points += size;
      chunk.push(this.ops[index]);
      index += 1;
    }
    if (!send({ s: this.base + this.sent, o: chunk })) return false;
    if (this.sent === 0) this.since = now;
    this.sent = index;
    return true;
  }
}

/**
 * The pen of the current round. A pause removes the component from the page, and the pen must
 * stay. A reload of the page loses the pen. The phone then gets the picture from the host.
 * @type {{ key: string, pen: Pen } | null}
 */
let kept = null;

export function clearPen(room, phaseId, seatId) {
  if (kept?.key === room + "/" + phaseId + "/" + seatId) kept = null;
}

/** @param {Props["game"]} game */
function penFor(game) {
  const key = game.room + "/" + game.phaseId + "/" + game.seat.id;
  if (!kept || kept.key !== key) kept = { key, pen: new Pen(game.mode.view.ack || 0) };
  return kept.pen;
}

function ToolIcon({ path }) {
  return html`
    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor"
      stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d=${path} /></svg>`;
}

/** The round number and the timer. @param {{ game: Props["game"], timed: boolean }} props */
function Progress({ game, timed }) {
  const view = game.mode.view;
  return html`
    <div class="progress fl-progress">
      <p class="eyebrow">Round ${view.number} / ${view.count}</p>
      <${TimerBar} phase=${timed ? game.phase : null} paused=${game.paused} />
    </div>`;
}

/** The artist reads the secret word. @param {Props} props */
function Brief({ game, send, away }) {
  const view = game.mode.view;
  const [pending, setPending] = useState(false);
  const word = view.choices[view.target] || "";
  const decoys = view.choices.filter((other, index) => index !== view.target);
  return html`
    <section class="fl-phone fl-brief">
      <${Progress} game=${game} timed=${true} />
      <div class="fl-secret">
        <p class="eyebrow">Your secret word</p>
        <h1 class="fl-target"><bdi>${word}</bdi></h1>
        <p class="muted">Keep this screen hidden.</p>
      </div>
      <div class="fl-decoys">
        <p class="fl-decoys-title">The others also see</p>
        <ul>${decoys.map((other) => html`<li key=${other}><bdi>${other}</bdi></li>`)}</ul>
      </div>
      <p class="fl-rule">No letters or digits</p>
      <button type="button" id="fl-ready" class="btn btn-primary action" disabled=${away || pending}
        onClick=${() => { if (send("ready")) setPending(true); }}>
        ${pending ? "Get ready..." : "Start drawing"}
      </button>
    </section>`;
}

/** The artist draws. @param {Props} props */
function Easel({ game, send, away }) {
  const view = game.mode.view;
  const pen = penFor(game);
  const canvas = useRef(/** @type {HTMLCanvasElement | null} */ (null));
  const sender = useRef(send);
  sender.current = send;
  const [, setTick] = useState(0);
  const refresh = () => setTick((count) => count + 1);

  // After a reload of the page, the host gives the picture back one time.
  const echo = Array.isArray(view.ink);
  if (!pen.synced && echo) pen.adopt(view.ink, view.ack || 0);
  const synced = pen.synced;

  useEffect(() => {
    if (!pen.heard(view.ack, performance.now())) refresh();
  }, [view.ack]);

  // Ask for the picture while the phone does not have it. Stop the echo when the phone has it.
  useEffect(() => {
    if (away || (synced && !echo)) return undefined;
    const ask = () => sender.current("sync", synced ? 0 : 1);
    ask();
    const timer = setInterval(ask, SYNC_RETRY_MS);
    return () => clearInterval(timer);
  }, [synced, echo, away]);

  // Send the new lines in chunks. While the phone is away, the pen keeps them.
  useEffect(() => {
    if (away) return undefined;
    const timer = setInterval(() => {
      pen.flush((chunk) => sender.current("ink", chunk), performance.now());
    }, FLUSH_MS);
    return () => clearInterval(timer);
  }, [away]);

  // Paint when the picture changed, one time for each frame at most.
  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element) return undefined;
    let frame = 0;
    const fit = () => {
      const ratio = window.devicePixelRatio || 1;
      const side = Math.max(1, Math.min(MAX_SIDE, Math.round(element.clientWidth * ratio)));
      if (element.width !== side || element.height !== side) {
        element.width = side;
        element.height = side;
      }
      pen.dirty = true;
    };
    const loop = () => {
      if (pen.dirty) {
        pen.dirty = false;
        paintPaper(element, pen.strokes);
      }
      frame = requestAnimationFrame(loop);
    };
    element.addEventListener("contextrestored", fit);
    fit();
    loop();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null;
    if (observer) observer.observe(element);
    return () => {
      cancelAnimationFrame(frame);
      element.removeEventListener("contextrestored", fit);
      if (observer) observer.disconnect();
    };
  }, []);

  // Pointer Events give one code path for a finger, a pen and a mouse.
  useEffect(() => {
    const element = canvas.current;
    if (!element) return undefined;
    /** @type {number | null} */
    let active = null;
    const place = (event, box) => [
      (event.clientX - box.left) / (box.width || 1) * GRID - 0.5,
      (event.clientY - box.top) / (box.height || 1) * GRID - 0.5,
    ];
    const down = (event) => {
      if (active !== null || (event.pointerType === "mouse" && event.button !== 0)) return;
      event.preventDefault();
      const [x, y] = place(event, element.getBoundingClientRect());
      const started = pen.down(x, y);
      refresh();
      if (!started) return;
      active = event.pointerId;
      try {
        element.setPointerCapture(event.pointerId);
      } catch {
        // The window listeners below also catch a release off the canvas.
      }
    };
    const move = (event) => {
      if (event.pointerId !== active) return;
      event.preventDefault();
      const box = element.getBoundingClientRect();
      // A fast finger gives more than one position for each frame.
      const parts = typeof event.getCoalescedEvents === "function" ? event.getCoalescedEvents() : [];
      for (const part of parts.length ? parts : [event]) {
        const [x, y] = place(part, box);
        pen.move(x, y);
      }
    };
    const up = (event) => {
      if (event.pointerId !== active) return;
      active = null;
      if (event.type === "pointerup") {
        const [x, y] = place(event, element.getBoundingClientRect());
        pen.move(x, y);
      }
      pen.up();
      refresh();
    };
    const blur = () => {
      if (active === null) return;
      active = null;
      pen.up();
      refresh();
    };
    const quiet = (event) => event.preventDefault();
    element.addEventListener("pointerdown", down);
    element.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    window.addEventListener("blur", blur);
    element.addEventListener("lostpointercapture", up);
    element.addEventListener("contextmenu", quiet);
    return () => {
      element.removeEventListener("pointerdown", down);
      element.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      window.removeEventListener("blur", blur);
      element.removeEventListener("lostpointercapture", up);
      element.removeEventListener("contextmenu", quiet);
      pen.up();
    };
  }, []);

  const word = view.choices[view.target] || "";
  const decoys = view.choices.filter((other, index) => index !== view.target);
  const blank = pen.strokes.length === 0;
  const left = Math.max(0, Math.min(100, Math.round(100 - pen.points / MAX_POINTS * 100)));
  const guessers = game.seats.filter((seat) => seat.id !== game.seat.id && seat.connected).length;
  const answered = view.answered || 0;
  let note = "Draw here";
  if (!synced) note = "Getting your picture back...";
  else if (!blank) note = "";
  let status = answered + " of " + Math.max(guessers, answered) + " guessed";
  if (pen.full) status = "The paper is full. Undo a line to draw more.";
  else if (blank && synced && !view.open) status = "The guesses open with your first line.";
  return html`
    <section class="fl-phone fl-draw">
      <${Progress} game=${game} timed=${true} />
      <h1 class="fl-title">Draw <strong class="fl-word"><bdi>${word}</bdi></strong></h1>
      <div class="fl-stage">
        <div class="fl-paper" data-ready=${String(synced)}>
          <canvas ref=${canvas} width="600" height="600" role="img"
            aria-label="Drawing paper. Draw with a finger, a pen or a mouse."></canvas>
          ${note ? html`<p class="fl-paper-hint" role=${synced ? null : "status"}>${note}</p>` : null}
        </div>
      </div>
      <div class="fl-side-tools">
        <div class="fl-tools">
          <button type="button" id="fl-undo" class="btn" disabled=${!synced || blank}
            onClick=${() => { pen.undo(); refresh(); }}>
            <${ToolIcon} path="M9.5 6.5 4.5 11.5 9.5 16.5M5 11.5H14A5 5 0 0 1 14 21.5H11" />
            <span>Undo</span>
          </button>
          <${ArmButton} id="fl-clear" class="btn" label="Clear" sure="Clear all?" disabled=${!synced || blank}
            onConfirm=${() => { pen.clear(); refresh(); }} />
        </div>
        <p class="fl-rule">No letters or digits</p>
        <p class="fl-ink" data-low=${String(left <= 15)}>
          <span class="fl-ink-bar" aria-hidden="true"><span class="fl-ink-fill" style=${{ "--part": String(left / 100) }}></span></span>
          <span>Ink ${left}%</span>
        </p>
        <p class="fl-status" role="status">${status}</p>
        <p class="fl-others">Other choices include ${decoys.map((other, index) => html`<bdi key=${other}>${other}</bdi>${index < decoys.length - 1 ? ", " : ""}`)}</p>
      </div>
    </section>`;
}

/** A guesser taps a word and can revise the pick until zero. @param {Props} props */
function Guess({ game, send, away }) {
  const view = game.mode.view;
  const name = game.phase.name;
  const [pending, setPending] = useState(/** @type {number | null} */ (null));
  const artist = game.seats.find((seat) => seat.id === view.artistId) || null;
  const who = artist ? artist.name : "The artist";
  const locked = view.answer !== null;
  const mine = locked ? view.answer : pending;
  const canPick = view.open && !away && (mine === null || view.canChange);

  // A tap that the host did not get must not lock the choices.
  useEffect(() => {
    if (pending === null || locked) return undefined;
    const timer = setTimeout(() => setPending(null), PENDING_MS);
    return () => clearTimeout(timer);
  }, [pending, locked]);

  const pick = (index) => {
    if (canPick && send("answer", index)) setPending(index);
  };
  let status = view.canChange ? "Pick a word. Faster is better." : "One guess only. Faster is better.";
  if (name === "brief") status = "Get ready. Watch the big screen.";
  else if (view.sending) status = "Sending...";
  else if (locked) status = "Answer saved";
  else if (pending !== null) status = "Sending...";
  else if (!view.open) status = "Wait for the first line.";
  return html`
    <section class="fl-phone fl-guess">
      <${Progress} game=${game} timed=${name === "draw"} />
      <h1 class="fl-title">
        ${name === "brief" ? html`<bdi>${who}</bdi> draws next` : html`What does <bdi>${who}</bdi> draw?`}
      </h1>
      <div class="fl-picks" role="group" aria-label="Choices">
        ${view.choices.map((word, index) => {
          const state = mine === index ? "mine" : mine !== null ? "other" : view.open ? "open" : "closed";
          return html`
            <button type="button" class="btn fl-pick" key=${index} data-state=${state} disabled=${!canPick || mine === index}
              aria-pressed=${String(mine === index)} onClick=${() => pick(index)}>
              <span class="fl-letter" aria-hidden="true">${optionLetter(index)}</span>
              <bdi class="fl-pick-word">${word}</bdi>
            </button>`;
        })}
      </div>
      <p class="fl-status" role="status">${status}</p>
    </section>`;
}

/** The word and the points, for all seats. @param {{ game: Props["game"] }} props */
function Result({ game }) {
  const view = game.mode.view;
  const scores = game.phase.name === "scores";
  const word = view.choices[view.target] || "";
  const drew = view.role === "draw";
  const right = drew ? view.right > 0 : view.answer === view.target;
  let line = "No guess";
  if (drew) line = view.asked ? view.right + " of " + view.asked + " found your word." : "Nobody guessed this round.";
  else if (right) line = "Correct!";
  else if (view.answer !== null) line = "You picked " + (view.choices[view.answer] || "a different word") + ".";
  return html`
    <section class="centered fl-result" role="status" data-right=${String(right)}>
      ${scores ? null : html`<span class="fl-emblem" aria-hidden="true"></span>`}
      <p class="eyebrow">${scores ? ordinal(game.seat.rank) + " place" : "The word"}</p>
      <h1>${scores ? formatChange(view.change) + " points" : html`<bdi class="fl-answer">${word}</bdi>`}</h1>
      <p class="fl-verdict">${line}</p>
      ${scores
        ? html`<p class="muted">The word was <bdi class="fl-answer">${word}</bdi>.</p>`
        : html`<p class="fl-gain">${formatChange(view.change)} points</p>`}
    </section>`;
}

/** @param {Props} props */
export function FineLine({ game, send, away }) {
  const view = game.mode.view;
  const name = game.phase.name;
  if (name === "intro") return html`
    <section class="centered">
      <span class="fl-emblem" aria-hidden="true"></span>
      <h1>${game.mode.title}</h1>
      <p>One draws. Everybody else guesses the word.</p>
    </section>`;
  if (name === "reveal" || name === "scores") return html`<${Result} game=${game} />`;
  if (view.role === "draw") {
    return name === "brief"
      ? html`<${Brief} game=${game} send=${send} away=${away} />`
      : html`<${Easel} game=${game} send=${send} away=${away} />`;
  }
  return html`<${Guess} game=${game} send=${send} away=${away} />`;
}
