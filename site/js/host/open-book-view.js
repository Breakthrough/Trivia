// Open Book on the big screen. The screen names the subject and lists the answers.
// It shows a private answer only after the reveal, and it never says whose reply a fake is.
import { scoreNext } from "../ui/mix-progress.js";
import { AvatarArt } from "../ui/avatar-art.js";
import { formatChange, optionLetter, plural } from "../ui/format.js";
import { html } from "../ui/lib.js";
import { FitText, TimerBar } from "../ui/parts.js";

/** @typedef {import("../game/types.js").HostView} HostView */
/** @typedef {import("../game/types.js").SeatInfo} SeatInfo */
/** @typedef {{ game: HostView }} Props */

/** The phases that show one spotlight. */
const SPOT_PHASES = ["reading", "forge", "guess", "reveal", "scores"];

/** The name of each decoy mode, and one line that says where the fakes come from. */
const DECOYS = {
  blend: ["Blend", "The fakes mix anonymous answers of other players with house fakes."],
  room: ["Room only", "Each fake is a real answer of another player, without a name."],
  forge: ["Forge", "You write the fakes. Fool a friend for bonus points."],
};

/** @param {string} decoyMode */
function decoyText(decoyMode) {
  return Object.prototype.hasOwnProperty.call(DECOYS, decoyMode) ? DECOYS[decoyMode] : DECOYS.blend;
}

/**
 * @param {HostView} game
 * @param {string | null} id
 * @returns {SeatInfo | null}
 */
function findSeat(game, id) {
  return game.seats.find((seat) => seat.id === id) || null;
}

/** Gives the letter of a choice. The phone shows the same letter. @param {string} id */
function letterOf(id) {
  const number = Number(String(id).slice(1));
  return Number.isInteger(number) && number >= 1 ? optionLetter(number - 1) : "?";
}

/**
 * Gives the line under the title of the mode, for example "Spotlight 2 of 6".
 * @param {HostView} game
 * @returns {string}
 */
export function openBookProgress(game) {
  const view = game.mode && game.mode.view;
  const phase = game.phase ? game.phase.name : "";
  if (!view) return "";
  const spotlight = SPOT_PHASES.includes(phase) || (phase === "closed" && view.closed !== "empty");
  return spotlight ? "Spotlight " + view.number + " of " + view.count : plural(view.count, "prompt", "prompts");
}

/**
 * Gives the mark of each seat on the board: who is ready, who the game waits for, and the points.
 * A player who only guesses gets no mark while the open books answer.
 * @param {HostView} game
 * @returns {Object<string, import("./board.js").SeatMark>}
 */
export function openBookMarks(game) {
  /** @type {Object<string, import("./board.js").SeatMark>} */
  const marks = {};
  const view = game.mode && game.mode.view;
  if (!view) return marks;
  for (const seat of game.seats) {
    const change = view.changes ? view.changes[seat.id] || 0 : 0;
    if (view.answered.includes(seat.id)) marks[seat.id] = { kind: "done", label: "ready" };
    else if (view.pending.includes(seat.id)) marks[seat.id] = { kind: "wait", label: "waiting" };
    else if (change) {
      marks[seat.id] = { kind: change > 0 ? "up" : "down", text: formatChange(change), label: formatChange(change) + " points" };
    }
  }
  return marks;
}

/** The start of the mode: the title and how to play. @param {Props} props */
function Intro({ game }) {
  const view = game.mode.view;
  const [name, line] = decoyText(view.decoyMode);
  return html`
    <section class="intro ob-intro">
      <span class="ob-emblem" aria-hidden="true"></span>
      <p class="eyebrow">${plural(view.count, "prompt", "prompts")} / ${name}</p>
      <h2 class="intro-title">${game.mode.title}</h2>
      <p class="intro-line">How well do you know each other?</p>
      <ul class="intro-rules">
        <li>Answer a few light questions <strong>in private</strong> on your phone.</li>
        <li>Each spotlight hides one real answer between fakes. Find it for <strong>1,500 points</strong>.</li>
        <li>In the spotlight? You score when the room knows you. You can <strong>withdraw your answer</strong> before the reveal.</li>
        <li>${line}</li>
      </ul>
    </section>`;
}

/** The choice to join, and the private questionnaire. @param {Props} props */
function Setup({ game }) {
  const view = game.mode.view;
  const consent = game.phase.name === "consent";
  const total = view.answered.length + view.pending.length;
  const [, line] = decoyText(view.decoyMode);
  return html`
    <section class="ob-setup" data-step=${game.phase.name}>
      <${TimerBar} phase=${game.phase} paused=${game.paused} label=${consent ? "Time to choose" : "Time to answer"} />
      <div class="ob-setup-main">
        <span class="ob-emblem" aria-hidden="true"></span>
        <div class="ob-setup-text">
          <p class="eyebrow">${consent ? "Before we start" : view.batchCount < view.count
            ? "Private round / " + (view.number + 1) + " to " + (view.number + view.batchCount) + " of " + view.count : "Private round"}</p>
          <h2 class="ob-setup-title">${consent ? "Open your book?" : "Answer on your phone"}</h2>
          ${consent ? html`
            <ul class="intro-rules">
              <li>Choose <strong>I'm in</strong> or <strong>Guess only</strong> on your phone.</li>
              <li>No choice in time means Guess only.</li>
              <li>Locked answers may appear as choices or be revealed with your name.</li>
            </ul>` : html`
            <ul class="intro-rules">
              <li>${plural(view.batchCount, "light question", "light questions")}. Lock in before time runs out.</li>
              <li><strong>Pass</strong> any question you like.</li>
              <li>${line}</li>
            </ul>`}
          ${view.fallback && !consent
            ? html`<p class="ob-note">Too few players for the selected fakes. This game uses Blend.</p>` : null}
        </div>
      </div>
      <p class="ob-foot" aria-live="polite">
        ${consent
          ? view.answered.length + " of " + plural(total, "player", "players") + " chose."
          : view.answered.length + " of " + plural(view.books || 0, "open book", "open books") + " ready."}
      </p>
    </section>`;
}

/**
 * One answer of the ballot. After the reveal it shows who picked it and who wrote it.
 * @param {{ game: HostView, row: any, revealed: boolean }} props
 */
function Choice({ game, row, revealed }) {
  const forge = game.mode.view.decoyMode === "forge";
  const pickers = revealed ? game.seats.filter((seat) => row.pickers.includes(seat.id)) : [];
  const writers = revealed ? game.seats.filter((seat) => row.writers.includes(seat.id)) : [];
  let tag = null;
  if (revealed && row.truth) tag = "The real answer";
  else if (writers.length) {
    tag = html`Fake by ${writers.map((seat, index) => html`${index ? " and " : ""}<bdi key=${seat.id}>${seat.name}</bdi>`)}`;
  } else if (revealed && forge) tag = "House fake";
  return html`
    <li class=${"ob-choice" + (row.text.length > 26 ? " is-long" : "")} data-truth=${revealed ? String(row.truth) : null}
      data-picked=${revealed ? String(pickers.length > 0) : null}>
      <span class="ob-letter" aria-hidden="true">${letterOf(row.id)}</span>
      <span class="ob-choice-body">
        <bdi class="ob-choice-text">${row.text}</bdi>
        ${tag ? html`<span class="ob-tag">${tag}</span>` : null}
      </span>
      ${pickers.length ? html`
        <span class="ob-picks">
          <span class="sr-only">Picked by ${pickers.map((seat) => seat.name).join(", ")}</span>
          ${pickers.map((seat) => html`<span key=${seat.id} class="ob-pick"><${AvatarArt} id=${seat.avatar} /></span>`)}
        </span>` : null}
    </li>`;
}

/** The phases "reading", "forge", "guess" and "reveal". The parts stay at their places. @param {Props} props */
function Stage({ game }) {
  const view = game.mode.view;
  const phase = game.phase.name;
  const subject = findSeat(game, view.subjectId);
  const name = subject ? subject.name : "A player";
  const who = html`<bdi>${name}</bdi>`;
  const revealed = phase === "reveal";
  const timed = phase === "forge" || phase === "guess";
  const rows = revealed ? view.reveal : view.options;
  const total = view.answered.length + view.pending.length;
  const tally = view.tally || { right: 0, of: 0 };

  let middle;
  if (phase === "reading") {
    middle = html`
      <div class="ob-wait">
        <p class="ob-wait-line">${who} answered this in private.</p>
        <p class="ob-wait-sub">${view.willForge ? "Get ready to write a fake answer on your phone." : "Get ready to find the real answer."}</p>
      </div>`;
  } else if (phase === "forge") {
    middle = html`
      <div class="ob-wait">
        <p class="ob-wait-line">Write a fake for ${who}, or pass.</p>
        <p class="ob-wait-sub">Make it sound real. You score when it fools a player.</p>
      </div>`;
  } else {
    middle = html`
      <ol class="ob-choices" aria-label="Answers" data-count=${rows.length}>
        ${rows.map((row) => html`<${Choice} key=${row.id} game=${game} row=${row} revealed=${revealed} />`)}
      </ol>`;
  }

  let foot;
  if (phase === "reading") foot = html`The spotlight is on ${who}.`;
  else if (phase === "forge") foot = view.answered.length + " of " + plural(total, "writer", "writers") + " ready.";
  else if (phase === "guess") {
    // One line: a line break in a template removes the space before the name.
    const saved = view.answered.length + " of " + plural(total, "guess", "guesses") + " saved. ";
    foot = html`Pick the real answer on your phone. ${saved}${who} can still withdraw.`;
  } else if (tally.right === 0) foot = html`Nobody found the real answer of ${who}.`;
  else if (tally.right === tally.of) foot = html`Everybody found it. ${who} is an open book!`;
  else foot = html`${tally.right} of ${plural(tally.of, "player", "players")} found the real answer of ${who}.`;

  return html`
    <section class="ob-stage" data-step=${phase} aria-live=${revealed ? "polite" : null}>
      <${TimerBar} phase=${timed ? game.phase : null} paused=${game.paused} label=${phase === "forge" ? "Time to write" : "Time to guess"} />
      <header class="ob-spot">
        <span class="ob-spot-art">${subject ? html`<${AvatarArt} id=${subject.avatar} />` : null}</span>
        <div class="ob-spot-text">
          <p class="ob-spot-label">In the spotlight</p>
          <p class="ob-spot-name"><${FitText} text=${name} /></p>
        </div>
        <h2 class=${"ob-prompt" + (String(view.prompt || "").length > 70 ? " is-long" : "")}>${view.prompt}</h2>
      </header>
      ${middle}
      <p class="ob-foot">${foot}</p>
    </section>`;
}

/** The phase "scores": the board shows the change of each seat. @param {Props} props */
function Scores({ game }) {
  const view = game.mode.view;
  const subject = findSeat(game, view.subjectId);
  const tally = view.tally || { right: 0, of: 0 };
  const gain = subject && view.changes ? view.changes[subject.id] || 0 : 0;
  return html`
    <section class="scores ob-scores">
      <p class="eyebrow">After spotlight ${view.number} of ${view.count}</p>
      <h2 class="scores-title"><span class="score-badge" aria-hidden="true"></span>Scores</h2>
      <p class="intro-line ob-recap">
        <bdi>${subject ? subject.name : "A player"}</bdi>: <bdi class="ob-recap-answer">${view.truth}</bdi>
      </p>
      <p class="scores-wheel">
        ${tally.right} of ${plural(tally.of, "player", "players")} found the real answer.
        ${gain ? " The spotlight earns " + formatChange(gain) + "." : ""}
      </p>
      ${scoreNext(game, view.number >= view.count ? "Final ranking up next." : "Get ready for the next spotlight.")}
    </section>`;
}

/** A spotlight that ended without a reveal. No answer will be revealed. @param {Props} props */
function Closed({ game }) {
  const view = game.mode.view;
  const subject = findSeat(game, view.subjectId);
  const who = html`<bdi>${subject ? subject.name : "A player"}</bdi>`;
  let title = html`Nobody could guess`;
  let line = "No player was at a phone to guess. No answer will be revealed.";
  if (view.closed === "empty") {
    title = html`No spotlight this time`;
    line = view.books
      ? "Too few different answers for another spotlight."
      : "Nobody opened a book, and that is fine. Nobody gets points in this game.";
  } else if (view.closed === "withdrawn") {
    title = html`${who} withdrew this answer`;
    line = "No answer will be revealed. No points for this spotlight.";
  } else if (view.closed === "away") {
    title = html`${who} is away`;
    line = "The game reveals an answer only with its player at the phone. No answer will be revealed.";
  } else if (view.closed === "left") {
    title = html`The spotlight player left`;
    line = "No answer will be revealed. No points for this spotlight.";
  } else if (view.closed === "few") {
    title = html`Too few different answers`;
    line = "This spotlight has no fair ballot. No points this time.";
  }
  return html`
    <section class="ob-closed" data-reason=${view.closed} aria-live="polite">
      <span class="ob-emblem is-shut" aria-hidden="true"></span>
      <div class="ob-closed-text">
        <p class="eyebrow">${view.closed === "empty" ? "Open Book" : "Spotlight closed"}</p>
        <h2 class="ob-closed-title">${title}</h2>
        <p class="ob-closed-line">${line}</p>
      </div>
    </section>`;
}

/** @param {Props} props */
export function OpenBookBody({ game }) {
  const phase = game.phase ? game.phase.name : "intro";
  if (phase === "intro") return html`<${Intro} game=${game} />`;
  if (phase === "consent" || phase === "answers") return html`<${Setup} game=${game} />`;
  if (phase === "closed") return html`<${Closed} game=${game} />`;
  if (phase === "scores") return html`<${Scores} game=${game} />`;
  return html`<${Stage} game=${game} />`;
}
