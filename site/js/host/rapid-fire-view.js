// The mode "Rapid Fire" on the host screen: one view for each phase of the mode.
// The view shows only what the host view of the engine has. docs/rules.md has the phases.

import { AvatarArt } from "../ui/avatar-art.js";
import { formatChange, formatPoints, optionLetter, plural, wedgeEffect, wedgeLabel } from "../ui/format.js";
import { Icon } from "../ui/icons.js";
import { html, useEffect, useState } from "../ui/lib.js";
import { FitText, TimerBar, useClock, wantsLessMotion } from "../ui/parts.js";

/** @typedef {import("../game/types.js").HostView} HostView */
/** @typedef {import("../game/types.js").SeatInfo} SeatInfo */
/** @typedef {import("./board.js").SeatMark} SeatMark */

/** The wheel shows its result this long before the end of the "wheel" phase. */
const RESULT_LEAD_MS = 1100;

/** The number of full turns of the wheel before it stops. */
const WHEEL_TURNS = 5;

/**
 * @param {HostView} game
 * @param {string | null} seatId
 * @returns {SeatInfo | null}
 */
function findSeat(game, seatId) {
  return game.seats.find((seat) => seat.id === seatId) || null;
}

/**
 * Gives the line under the title of the mode, for example "Question 3 of 10".
 * @param {HostView} game
 * @returns {string}
 */
export function rapidFireProgress(game) {
  const view = game.mode && game.mode.view;
  if (!view || !view.number) return plural(view ? view.count : 0, "question", "questions");
  return "Question " + view.number + " of " + view.count;
}

/**
 * Gives the mark of each seat on the board for the current phase: who has answered (never which
 * answer), who was right with the points, and the score changes.
 * @param {HostView} game
 * @returns {Object<string, SeatMark>}
 */
export function rapidFireMarks(game) {
  /** @type {Object<string, SeatMark>} */
  const marks = {};
  const view = game.mode && game.mode.view;
  const phase = game.phase && game.phase.name;
  if (!view || !phase) return marks;
  for (const seat of game.seats) {
    if (phase === "input") {
      const done = view.answered.includes(seat.id);
      marks[seat.id] = done ? { kind: "done", label: "has answered" } : { kind: "wait", label: "has not answered" };
    } else if (phase === "scores") {
      const change = (view.changes && view.changes[seat.id]) || 0;
      if (change !== 0) {
        marks[seat.id] = { kind: change > 0 ? "up" : "down", text: formatChange(change), label: formatChange(change) + " points" };
      }
    } else if (view.picks) {
      const pick = Object.prototype.hasOwnProperty.call(view.picks, seat.id) ? view.picks[seat.id] : null;
      const points = (view.points && view.points[seat.id]) || 0;
      if (pick === null) marks[seat.id] = { kind: "none", label: "gave no answer" };
      else if (pick === view.correct) marks[seat.id] = { kind: "good", text: formatChange(points), label: "was right, " + points + " points" };
      else marks[seat.id] = { kind: "bad", label: "was wrong" };
    }
  }
  return marks;
}

/**
 * Gives a short note for each seat that has three or more right answers in a row.
 * @param {HostView} game
 * @returns {Object<string, string>}
 */
export function rapidFireNotes(game) {
  /** @type {Object<string, string>} */
  const notes = {};
  const view = game.mode && game.mode.view;
  const phase = game.phase && game.phase.name;
  if (!view || !view.streaks || !phase || phase === "intro" || phase === "reading" || phase === "input") return notes;
  for (const seat of game.seats) {
    const streak = view.streaks[seat.id] || 0;
    if (streak >= 3) notes[seat.id] = streak + " in a row";
  }
  return notes;
}

/**
 * The view of the mode for the current phase.
 * @param {{ game: HostView }} props
 */
export function RapidFireBody(props) {
  const { game } = props;
  const phase = game.phase ? game.phase.name : "intro";
  if (phase === "intro") return html`<${Intro} game=${game} />`;
  if (phase === "spin" || phase === "wheel") return html`<${WheelStage} game=${game} />`;
  if (phase === "scores") return html`<${Scores} game=${game} />`;
  return html`<${Question} game=${game} />`;
}

/** The start of the mode: the title and how to play. @param {{ game: HostView }} props */
function Intro(props) {
  const { game } = props;
  const mode = /** @type {NonNullable<HostView["mode"]>} */ (game.mode);
  return html`
    <section class="intro">
      <p class="eyebrow">Get ready</p>
      <h2 class="intro-title">${mode.title}</h2>
      <p class="intro-line">${plural(mode.view.count, "question", "questions")}. Four answers. Be right, and be fast.</p>
      <ul class="intro-rules">
        <li><strong>500 to 1,000</strong> points for a right answer. A fast answer gets more.</li>
        <li><strong>+100</strong> from the third right answer in a row.</li>
        <li>The <strong>fastest</strong> right player spins the bonus wheel.</li>
      </ul>
    </section>
  `;
}

/**
 * The question in the phases "reading", "input" and "reveal". The parts stay at their places
 * in all three phases.
 * @param {{ game: HostView }} props
 */
function Question(props) {
  const { game } = props;
  const view = /** @type {NonNullable<HostView["mode"]>} */ (game.mode).view;
  const phase = game.phase ? game.phase.name : "reading";
  const revealed = view.correct !== null;
  const question = String(view.question || "");
  const size = question.length > 110 ? " is-long" : question.length > 70 ? " is-medium" : "";
  const here = game.seats.filter((seat) => seat.connected).length;

  let foot = "";
  if (phase === "reading") foot = "Listen to the question. The answers come next.";
  else if (phase === "input") foot = view.answered.length + " of " + plural(here, "player", "players") + " answered.";
  else if (view.fact) foot = view.fact;

  return html`
    <section class="question" data-revealed=${revealed ? "true" : "false"}>
      <${TimerBar} phase=${phase === "input" ? game.phase : null} paused=${game.paused} label="Time to answer" />
      <div class="question-box">
        ${view.topic ? html`<p class="question-topic">${view.topic}</p>` : null}
        <p class=${"question-text" + size}>${question}</p>
      </div>
      <ol class="options" aria-label="Answers">
        ${[0, 1, 2, 3].map((index) => {
          const text = view.options ? String(view.options[index] === undefined ? "" : view.options[index]) : "";
          const isRight = revealed && index === view.correct;
          const pickers = revealed && view.picks ? game.seats.filter((seat) => view.picks[seat.id] === index) : [];
          const name = "option" + (view.options ? "" : " is-closed") + (isRight ? " is-right" : revealed ? " is-wrong" : "")
            + (text.length > 34 ? " is-long" : "");
          return html`
            <li key=${index} class=${name}>
              <span class="option-letter" aria-hidden=${isRight ? "true" : null}>
                ${isRight ? html`<${Icon} name="check" />` : optionLetter(index)}
              </span>
              <span class="option-text">${text}${isRight ? html`<span class="sr-only"> (the right answer)</span>` : null}</span>
              ${pickers.length > 0
                ? html`
                  <span class="option-picks">
                    <span class="sr-only">Picked by ${pickers.map((seat) => seat.name).join(", ")}</span>
                    ${pickers.map((seat) => html`<span key=${seat.id} class="option-pick"><${AvatarArt} id=${seat.avatar} /></span>`)}
                  </span>`
                : null}
            </li>`;
        })}
      </ol>
      <p class=${"question-foot" + (revealed && view.fact ? " is-fact" : "")}>${foot}</p>
    </section>
  `;
}

/** The fill and the text color of each kind of wedge. @type {Object<string, [string, string]>} */
const WEDGE_COLORS = {
  plus: ["#24406e", "#f2f5fa"],
  share: ["#1d6b53", "#f2f5fa"],
  whiff: ["#3b4354", "#f2f5fa"],
  double: ["#ffc145", "#1a1200"],
  steal: ["#a3304a", "#f2f5fa"],
};

/**
 * @param {number} degrees An angle, clockwise from the top.
 * @param {number} radius
 * @returns {string} The point on the circle, as "x y".
 */
function onCircle(degrees, radius) {
  const angle = (degrees * Math.PI) / 180;
  return (radius * Math.sin(angle)).toFixed(2) + " " + (-radius * Math.cos(angle)).toFixed(2);
}

/**
 * The picture of the wheel. The pointer is on the right side, where the text of a wedge is level.
 * @param {{ wedges: { kind: string, value: number }[], angle: number, still: boolean }} props
 */
function Wheel(props) {
  const step = 360 / props.wedges.length;
  return html`
    <svg class="wheel" viewBox="-112 -112 224 224" role="img" aria-label="The bonus wheel">
      <g class=${"wheel-disc" + (props.still ? " is-still" : "")} style=${{ "--angle": props.angle + "deg" }}>
        <circle r="106" fill="#0b0f17" />
        ${props.wedges.map((wedge, index) => {
          const [fill, ink] = WEDGE_COLORS[wedge.kind] || WEDGE_COLORS.whiff;
          const middle = index * step;
          const shade = wedge.kind === "plus" && index % 4 === 0 ? "#2f5088" : fill;
          return html`
            <g key=${index}>
              <path d=${"M0 0L" + onCircle(middle - step / 2, 100) + "A100 100 0 0 1 " + onCircle(middle + step / 2, 100) + "Z"}
                fill=${shade} stroke="#0b0f17" stroke-width="1.5" />
              <text x="64" y="0" transform=${"rotate(" + (middle - 90) + ")"} fill=${ink} text-anchor="middle"
                dominant-baseline="central" class="wheel-label">${wedgeLabel(wedge)}</text>
            </g>`;
        })}
        <circle r="100" fill="none" stroke="#f2f5fa" stroke-opacity="0.9" stroke-width="3" />
      </g>
      <circle r="13" fill="#151c28" stroke="#f2f5fa" stroke-width="3" />
      <path d="M111 -11 88 0 111 11Z" fill="#f2f5fa" stroke="#0b0f17" stroke-width="2" stroke-linejoin="round" />
    </svg>
  `;
}

/**
 * The phases "spin" and "wheel": who spins, the wheel that turns, and the result.
 * @param {{ game: HostView }} props
 */
function WheelStage(props) {
  const { game } = props;
  const view = /** @type {NonNullable<HostView["mode"]>} */ (game.mode).view;
  const phase = game.phase;
  const turning = Boolean(phase && phase.name === "wheel" && view.wheel);
  const spinner = findSeat(game, view.wheel ? view.wheel.spinnerId : view.spinnerId);
  const left = useClock(phase, game.paused);
  const [shown, setShown] = useState(false);
  const [started, setStarted] = useState(false);
  // A view that comes late in the phase shows the wheel at its end, without the turn.
  const [late] = useState(() => turning && left() < 2500);

  useEffect(() => {
    if (!turning) {
      setShown(false);
      setStarted(false);
      return undefined;
    }
    // The wheel is drawn at its start angle first. Then the new angle starts the turn.
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setStarted(true));
    });
    const check = () => setShown(left() <= RESULT_LEAD_MS);
    check();
    const timer = setInterval(check, 100);
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
      clearInterval(timer);
    };
  }, [turning, phase && phase.id]);

  const step = 360 / view.wedges.length;
  // The wedge stops at the pointer on the right side. The phase id moves the stop inside the wedge.
  const shift = phase ? ((phase.id * 7) % 17) - 8 : 0;
  const angle = turning && (started || late) ? WHEEL_TURNS * 360 + 90 - view.wheel.wedge * step + shift : 90;
  const wedge = view.wheel ? view.wedges[view.wheel.wedge] : null;
  const victim = view.wheel ? findSeat(game, view.wheel.victimId) : null;
  const gain = view.wheel && spinner ? view.wheel.points[spinner.id] || 0 : 0;

  return html`
    <section class="wheel-stage" data-shown=${shown ? "true" : "false"}>
      <div class="wheel-box"><${Wheel} wedges=${view.wedges} angle=${angle} still=${late || wantsLessMotion()} /></div>
      <div class="wheel-side">
        <p class="eyebrow">Bonus wheel</p>
        <div class="wheel-who">
          <span class="wheel-art">${spinner ? html`<${AvatarArt} id=${spinner.avatar} />` : null}</span>
          <p class="wheel-name"><${FitText} text=${spinner ? spinner.name : "Nobody"} /></p>
        </div>
        <p class="wheel-line">
          ${turning ? (shown ? "The wheel stops on:" : "The wheel turns.") : "was the fastest. Tap Spin on your phone!"}
        </p>
        <div class="wheel-slot">
          ${turning
            ? html`
              <div class=${"wheel-result" + (shown ? " is-shown" : "")} aria-live="polite">
                ${shown && wedge
                  ? html`
                    <p class="wheel-result-title">${wedgeLabel(wedge)}</p>
                    <p class="wheel-result-text">${wedgeEffect(wedge, victim ? victim.name : null)}</p>
                    ${gain !== 0 ? html`<p class="wheel-result-gain">${formatChange(gain)} for ${spinner ? spinner.name : ""}</p>` : null}`
                  : null}
              </div>`
            : html`<${TimerBar} phase=${phase} paused=${game.paused} label="Time to spin" />`}
        </div>
      </div>
    </section>
  `;
}

/**
 * The phase "scores": the players get the points of the question and of the wheel. The board
 * shows the change of each seat. This view names the leader.
 * @param {{ game: HostView }} props
 */
function Scores(props) {
  const { game } = props;
  const view = /** @type {NonNullable<HostView["mode"]>} */ (game.mode).view;
  const leaders = game.seats.filter((seat) => seat.rank === 1 && seat.score > 0);
  const spinner = view.wheel ? findSeat(game, view.wheel.spinnerId) : null;
  const wedge = view.wheel ? view.wedges[view.wheel.wedge] : null;
  const victim = view.wheel ? findSeat(game, view.wheel.victimId) : null;
  const isLast = view.number >= view.count;

  let wheelLine = "Nobody was right, so nobody spins the wheel.";
  if (wedge && spinner) wheelLine = spinner.name + " spun " + wedgeLabel(wedge) + ": " + wedgeEffect(wedge, victim ? victim.name : null);
  else if (view.spinnerId) wheelLine = "";

  return html`
    <section class="scores">
      <p class="eyebrow">After question ${view.number} of ${view.count}</p>
      <h2 class="scores-title">Scores</h2>
      <p class="scores-wheel">${wheelLine}</p>
      <div class="leader">
        ${leaders.length === 0
          ? html`<p class="leader-none">Nobody has points yet.</p>`
          : html`
            <div class="leader-arts">
              ${leaders.slice(0, 3).map((seat) => html`<span key=${seat.id} class="leader-art"><${AvatarArt} id=${seat.avatar} /></span>`)}
            </div>
            <div class="leader-text">
              <p class="leader-label">${leaders.length === 1 ? "In the lead" : "A tie for the lead"}</p>
              <p class="leader-name"><${FitText} text=${leaders.length === 1 ? leaders[0].name : plural(leaders.length, "player", "players")} /></p>
              <p class="leader-score">${formatPoints(leaders[0].score)} points</p>
            </div>`}
      </div>
      <p class="scores-next">${isLast ? "That was the last question." : "Question " + (view.number + 1) + " comes next."}</p>
    </section>
  `;
}
