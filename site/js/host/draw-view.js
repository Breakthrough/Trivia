// The big screen of Fine Line: the live picture and the six choices.
// The screen shows the target only from the reveal.
import { countPoints, paintInk } from "../game/modes/draw.js";
import { AvatarArt } from "../ui/avatar-art.js";
import { formatChange, optionLetter, plural } from "../ui/format.js";
import { html, useEffect, useRef } from "../ui/lib.js";
import { TimerBar, wantsLessMotion } from "../ui/parts.js";

/** @typedef {import("../game/types.js").HostView} HostView */
/** @typedef {{ game: HostView }} Props */

const INK = "#1b2440";
/** New points appear over this time. The line then moves smoothly between two chunks. */
const FOLLOW_MS = 260;
/** The most faces next to one choice. A number shows the rest. */
const MAX_FACES = 4;
/** The canvas has no more device pixels than this on each side. */
const MAX_SIDE = 1600;

/** @param {HostView} game */
export function fineLineProgress(game) {
  const view = game.mode.view;
  if (view.number < 1) return plural(view.count, "round", "rounds");
  return "Round " + view.number + " of " + view.count;
}

/**
 * The mark of each seat on the scoreboard.
 * @param {HostView} game
 */
export function fineLineMarks(game) {
  const view = game.mode.view;
  const name = game.phase.name;
  const marks = {};
  for (const seat of game.seats) {
    const guesses = seat.id !== view.artistId;
    if (name === "draw") {
      if (!guesses) continue;
      marks[seat.id] = view.answered.includes(seat.id)
        ? { kind: "done", label: "guessed" } : { kind: "wait", label: "guessing" };
    } else if (name === "reveal" && guesses) {
      const choice = view.picks ? view.picks[seat.id] : undefined;
      if (choice === undefined) marks[seat.id] = { kind: "none", label: "no guess" };
      else if (choice === view.target) marks[seat.id] = { kind: "good", label: "correct" };
      else marks[seat.id] = { kind: "bad", label: "wrong" };
    } else if (view.changes && view.changes[seat.id]) {
      const value = view.changes[seat.id];
      marks[seat.id] = { kind: value > 0 ? "up" : "down", text: formatChange(value), label: formatChange(value) + " points" };
    }
  }
  return marks;
}

/**
 * The picture on a canvas. While the artist draws, the canvas follows the pen: new points appear
 * over a short time. In all other cases the canvas shows the full picture at once.
 * @param {{ strokes: number[][], live: boolean, label: string }} props
 */
function Paper({ strokes, live, label }) {
  const canvas = useRef(/** @type {HTMLCanvasElement | null} */ (null));
  const memo = useRef({ strokes, shown: 0, frame: 0 });

  // The function reads only refs, so each effect can use the function of the first render.
  const paint = () => {
    const element = canvas.current;
    const context = element && element.getContext("2d");
    if (!element || !context) return;
    context.clearRect(0, 0, element.width, element.height);
    paintInk(context, memo.current.strokes, element.width, INK, memo.current.shown);
  };

  useEffect(() => {
    const element = canvas.current;
    if (!element) return undefined;
    // A change of the size clears the canvas, so paint again each time.
    const fit = () => {
      const ratio = window.devicePixelRatio || 1;
      const side = Math.max(1, Math.min(MAX_SIDE, Math.round(element.clientWidth * ratio)));
      if (element.width !== side || element.height !== side) {
        element.width = side;
        element.height = side;
      }
      paint();
    };
    fit();
    if (typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const state = memo.current;
    cancelAnimationFrame(state.frame);
    state.strokes = strokes;
    const total = countPoints(strokes);
    const from = state.shown;
    // An undo, a clear and a finished picture show at once.
    if (!live || total <= from || wantsLessMotion()) {
      state.shown = total;
      paint();
      return undefined;
    }
    const start = performance.now();
    const move = (now) => {
      const part = Math.min(1, Math.max(0, (now - start) / FOLLOW_MS));
      state.shown = Math.round(from + (total - from) * part);
      paint();
      if (part < 1) state.frame = requestAnimationFrame(move);
    };
    state.frame = requestAnimationFrame(move);
    return () => cancelAnimationFrame(state.frame);
  }, [strokes, live]);

  return html`<canvas class="fl-canvas" ref=${canvas} width="600" height="600" role="img" aria-label=${label}></canvas>`;
}

/** The faces of the seats that picked one choice. @param {{ seats: any[] }} props */
function Pickers({ seats }) {
  if (!seats.length) return null;
  const shown = seats.length > MAX_FACES ? seats.slice(0, MAX_FACES - 1) : seats;
  const rest = seats.length - shown.length;
  return html`
    <span class="fl-pickers">
      ${shown.map((seat) => html`<span class="fl-picker" key=${seat.id}><${AvatarArt} id=${seat.avatar} label=${seat.name} /></span>`)}
      ${rest ? html`<span class="fl-more">+${rest}<span class="sr-only"> more</span></span>` : null}
    </span>`;
}

/** @param {Props} props */
function Choices({ game }) {
  const view = game.mode.view;
  const revealed = view.target !== null;
  return html`
    <ol class="fl-choices" data-revealed=${String(revealed)}>
      ${view.choices.map((word, index) => {
        const right = revealed && index === view.target;
        const pickers = revealed && view.picks
          ? game.seats.filter((seat) => view.picks[seat.id] === index) : [];
        const name = "fl-choice" + (right ? " is-right" : revealed ? " is-wrong" : "") + (word.length > 13 ? " is-long" : "");
        return html`
          <li class=${name} key=${index}>
            <span class="fl-letter" aria-hidden="true">${optionLetter(index)}</span>
            <bdi class="fl-choice-word">${word}</bdi>
            ${right ? html`<span class="sr-only"> (the word)</span>` : null}
            <${Pickers} seats=${pickers} />
          </li>`;
      })}
    </ol>`;
}

/** The text below the choices. @param {HostView} game */
function hint(game) {
  const view = game.mode.view;
  const name = game.phase.name;
  if (name === "brief") return "Only the artist sees the word. Watch this screen.";
  if (name === "draw") {
    if (!view.open) return "Guessing opens with the first line.";
    const waiting = game.seats.filter((seat) => seat.id !== view.artistId && seat.connected).length;
    const total = Math.max(waiting, view.answered.length);
    return "Tap the word on your phone. One guess only. " + view.answered.length + " of " + total + " in.";
  }
  if (!view.asked) return "Nobody guessed this round.";
  if (!view.right) return "Nobody found the word.";
  if (view.right === view.asked) return view.asked === 1 ? "Found it!" : "Everybody found the word!";
  return view.right + " of " + view.asked + " found the word.";
}

/** The phases "brief", "draw" and "reveal" keep one layout, so the picture does not move. */
function Table({ game }) {
  const view = game.mode.view;
  const name = game.phase.name;
  const artist = game.seats.find((seat) => seat.id === view.artistId) || null;
  const who = artist ? artist.name : "The artist";
  const blank = view.ink.length === 0;
  const action = name === "brief" ? "draws next" : name === "draw" ? "is drawing" : "drew this";
  let cover = null;
  if (name === "brief") {
    cover = html`
      <div class="fl-cover">
        <span class="fl-emblem" aria-hidden="true"></span>
        <p class="fl-cover-title"><bdi>${who}</bdi>, get ready!</p>
        <p class="fl-cover-line">Your phone shows the secret word.</p>
      </div>`;
  } else if (blank) {
    cover = html`
      <div class="fl-cover is-quiet">
        <p class="fl-cover-line">${name === "draw" ? "Waiting for the first line..." : "The paper stayed blank."}</p>
      </div>`;
  }
  const label = blank ? "A blank picture" : "The picture by " + who;
  return html`
    <section class="fl-table" data-step=${name}>
      <${TimerBar} phase=${name === "reveal" ? null : game.phase} paused=${game.paused} />
      <div class="fl-board">
        <div class="fl-easel">
          <${Paper} strokes=${view.ink} live=${name === "draw"} label=${label} />
          ${cover}
        </div>
        <div class="fl-side">
          <div class="fl-artist">
            ${artist ? html`<span class="fl-artist-face"><${AvatarArt} id=${artist.avatar} /></span>` : null}
            <p class="fl-artist-text">
              <span class="eyebrow">${fineLineProgress(game)}</span>
              <span class="fl-artist-line"><bdi class="fl-artist-name">${who}</bdi> ${action}</span>
            </p>
          </div>
          <${Choices} game=${game} />
          <p class="fl-hint" aria-live="polite"><span>${hint(game)}</span></p>
        </div>
      </div>
    </section>`;
}

/** @param {Props} props */
function Scores({ game }) {
  const view = game.mode.view;
  const word = view.choices[view.target] || "";
  const artist = game.seats.find((seat) => seat.id === view.artistId) || null;
  const last = view.number === view.count;
  return html`
    <section class="scores fl-scores">
      <p class="eyebrow">After round ${view.number} of ${view.count}</p>
      <h2 class="scores-title"><span class="score-badge" aria-hidden="true"></span>Scores</h2>
      <p class="intro-line">
        The word was <strong class="fl-answer"><bdi>${word}</bdi></strong>.
        ${" "}${view.asked ? view.right + " of " + view.asked + " found it." : ""}
      </p>
      <p class="scores-next">${last ? "Final ranking up next." : "A new artist is up next."}</p>
      <div class="fl-thumb">
        <${Paper} strokes=${view.ink} live=${false} label=${"The picture" + (artist ? " by " + artist.name : "")} />
      </div>
    </section>`;
}

/** @param {Props} props */
export function FineLineBody({ game }) {
  const name = game.phase.name;
  const view = game.mode.view;
  if (name === "intro") return html`
    <section class="intro">
      <span class="fl-emblem" aria-hidden="true"></span>
      <p class="eyebrow">${plural(view.count, "round", "rounds")}</p>
      <h2 class="intro-title">${game.mode.title}</h2>
      <p class="intro-line">One draws. Everybody else guesses.</p>
      <ul class="intro-rules">
        <li>The artist draws a <strong>secret word</strong> on the phone.</li>
        <li>Pick the word from six look-alikes. <strong>Faster is better.</strong></li>
        <li>The artist scores the average of all guessers.</li>
      </ul>
    </section>`;
  if (name === "scores") return html`<${Scores} game=${game} />`;
  return html`<${Table} game=${game} />`;
}
