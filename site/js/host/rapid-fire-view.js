// The mode "Rapid Fire" on the host screen: one view for each phase of the mode.
// The view shows only what the host view of the engine has. docs/rules.md has the phases.

import { AvatarArt } from "../ui/avatar-art.js";
import { formatChange, formatPoints, optionLetter, plural, wedgeEffect, wedgeLabel } from "../ui/format.js";
import { Icon } from "../ui/icons.js";
import { html, useLayoutEffect, useRef, useState } from "../ui/lib.js";
import { FitText, TimerBar } from "../ui/parts.js";
import { createWheel } from "./bonus-wheel.js";

/** @typedef {import("../game/types.js").HostView} HostView */
/** @typedef {import("../game/types.js").SeatInfo} SeatInfo */
/** @typedef {import("./board.js").SeatMark} SeatMark */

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
  if (game.mode?.id === "music-year") return view.number
    ? "Track " + view.number + " of " + view.count : plural(view.count, "track", "tracks");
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
    if (phase === "input" || phase === "identify") {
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
      if (view.twoPicks && points > 0) marks[seat.id] = { kind: "good", text: formatChange(points), label: points + " points" };
      else if (pick === null) marks[seat.id] = { kind: "none", label: "gave no answer" };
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
  if (mode.id === "music-year") return html`
    <section class="intro">
      <span class="vinyl" aria-hidden="true"></span>
      <p class="eyebrow">${mode.view.titleOnly ? "Title" : mode.view.difficulty === "easy" ? "Easy" : "Hard"} / ${plural(mode.view.count, "track", "tracks")}</p>
      <h2 class="intro-title">${mode.view.titleOnly ? "Name the Song" : mode.title}</h2>
      <p class="intro-line">${mode.view.titleOnly ? "Pick the matching song title."
        : (mode.view.twoPicks ? "Name the song, then pick the " : "Pick the release ") + (mode.view.difficulty === "easy" ? "decade." : "year.")}</p>
      <ul class="intro-rules">
        <li>${mode.view.twoPicks ? "14 seconds for the song. 20 for the date." : "You have 20 seconds to choose one of four answers."}</li>
        <li>Every correct guess earns <strong>1,000 points</strong>.</li>
      </ul>
    </section>`;
  return html`
    <section class="intro">
      <span class="hero-rf" aria-hidden="true"></span>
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
  const music = game.mode.id === "music-year";
  const songPick = view.titleOnly || (view.twoPicks && (phase === "reading" || phase === "identify"));
  const answering = phase === "input" || phase === "identify";
  const title = music && (view.title || view.artist || "Listen closely");
  const subtitle = view.title ? view.artist : view.titleOnly ? "Pick the song title" : songPick
    ? (!view.artist ? "Pick the song and artist" : "Which song did they record?")
    : "Pick the release " + (view.difficulty === "easy" ? "decade" : "year");
  if (phase === "reading") foot = music ? "Get ready. Four choices coming up." : "Listen to the question. The answers come next.";
  if (view.waitingForClip) foot = "Waiting for playback. The timer starts when the clip plays.";
  else if (answering) foot = view.answered.length + " of " + plural(here, "player", "players") + " answered.";
  else if (view.titleOnly && revealed) foot = "Answer " + optionLetter(view.correct) + "  /  1,000 points";
  else if (view.twoPicks && revealed) foot = "Song " + optionLetter(view.songCorrect) + "  /  "
    + (view.difficulty === "easy" ? "Decade " : "Year ") + optionLetter(view.correct) + "  /  1,000 points each";
  else if (view.fact) foot = view.fact;

  return html`
    <section class="question" data-revealed=${revealed ? "true" : "false"}>
      <${TimerBar} phase=${answering ? game.phase : null} paused=${game.paused} label="Time to answer" />
      ${music ? html`<div class="question-box song-clue">
        <span class="vinyl" aria-hidden="true"></span>
        <div class="song-details">
          <p class="question-topic">${revealed ? (view.year ? "Released in " + view.year : "Correct answer") : view.titleOnly ? "Name the song" :
            view.twoPicks ? (songPick ? "Pick 1 of 2 / Song" : "Pick 2 of 2 / Release date") : question}</p>
          <p class=${"question-text" + (title.length > 24 ? " is-long" : "")}>${title}</p>
          <p class=${"artist" + (subtitle?.length > 25 ? " is-long" : "")}>${subtitle}</p>
          <div class="levels" aria-hidden="true">${bars}</div>
        </div>
      </div>` : html`<div class="question-box">
        ${view.topic ? html`<p class="question-topic">${view.topic}</p>` : null}
        <p class=${"question-text" + size}>${question}</p>
      </div>`}
      <ol class="options" aria-label="Answers">
        ${[0, 1, 2, 3].map((index) => {
          const text = view.options ? String(view.options[index] === undefined ? "" : view.options[index]) : "";
          const isRight = revealed && index === view.correct;
          const pickers = revealed && view.picks ? game.seats.filter((seat) => view.picks[seat.id] === index) : [];
          const name = "option" + (view.options ? "" : " is-closed") + (isRight ? " is-right" : revealed ? " is-wrong" : "")
            + (text.length > 34 ? " is-long" : "") + (text.length > 56 ? " is-extra-long" : "");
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
  const box = useRef(null);
  const animation = useRef(null);
  const [shown, setShown] = useState(false);
  useLayoutEffect(() => {
    setShown(false);
    const current = createWheel(box.current, view.wedges, view.wheel?.wedge ?? null, () => setShown(true));
    animation.current = current;
    return () => current.dispose();
  }, [phase.id]);
  useLayoutEffect(() => {
    animation.current.sync(phase.totalMs - phase.remainingMs, game.paused);
  }, [phase, game.paused]);

  const wedge = view.wheel ? view.wedges[view.wheel.wedge] : null;
  const victim = view.wheel ? findSeat(game, view.wheel.victimId) : null;
  const gain = view.wheel && spinner ? view.wheel.points[spinner.id] || 0 : 0;

  return html`
    <section class="wheel-stage" data-shown=${shown ? "true" : "false"}>
      <div class="wheel-box" ref=${box}></div>
      <div class="wheel-side">
        <p class="eyebrow">Bonus wheel</p>
        <div class="wheel-who">
          <span class="wheel-art">${spinner ? html`<${AvatarArt} id=${spinner.avatar} />` : null}</span>
          <p class="wheel-name"><${FitText} text=${spinner ? spinner.name : "Nobody"} /></p>
        </div>
        <p class="wheel-line">
          ${turning ? (shown ? "The result" : "Spinning...") : "Fastest answer! Tap Spin on your phone."}
        </p>
        <div class="wheel-slot">
          ${turning
            ? html`
              <div class=${"wheel-result" + (shown ? " is-shown" : "")} aria-live="polite">
                ${shown && wedge
                  ? html`
                    <p class="wheel-result-title">${wedgeLabel(wedge)}</p>
                    <p class="wheel-result-text">${wedge.kind === "steal" && victim ? formatChange(gain) + " from " + victim.name
                      : wedge.kind === "double" ? formatChange(gain) + " bonus points!" : wedgeEffect(wedge)}</p>`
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

  let wheelLine = game.mode.id === "music-year" ? view.fact : "Nobody was right, so nobody spins the wheel.";
  if (wedge && spinner) wheelLine = spinner.name + " spun " + wedgeLabel(wedge) + ": " + wedgeEffect(wedge, victim ? victim.name : null);
  else if (view.spinnerId) wheelLine = "";

  return html`
    <section class="scores">
      <p class="eyebrow">After ${game.mode.id === "music-year" ? "track" : "question"} ${view.number} of ${view.count}</p>
      <h2 class="scores-title"><span class="score-badge" aria-hidden="true"></span>Scores</h2>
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

// Purely decorative. Playback is isolated in YouTube's own player.
const bars = Array.from({ length: 36 }, (_, i) => html`
  <i key=${i} style=${{ animationDelay: -((i * 47) % 830) + "ms", animationDuration: (485 + i % 7 * 59) + "ms",
    height: (34 + (i * 29) % 67) + "%", backgroundColor: "hsl(" + (164 + i * 5) + " 92% 68%)" }}></i>`);
