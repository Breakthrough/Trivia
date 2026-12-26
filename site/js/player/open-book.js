// Open Book on the phone. The phone shows the state of its own seat only.
// The host keeps each draft, so a phone that connects again shows the same sheet.
import { cleanText } from "../shared/protocol.js";
import { AvatarArt } from "../ui/avatar-art.js";
import { formatChange, optionLetter, ordinal, plural } from "../ui/format.js";
import { Icon } from "../ui/icons.js";
import { html, useEffect, useLayoutEffect, useRef, useState } from "../ui/lib.js";
import { ArmButton, TimerBar, useClock } from "../ui/parts.js";

/** @typedef {import("../game/types.js").SeatView} SeatView */
/** @typedef {{ game: SeatView, send: (kind: string, value?: unknown) => boolean, away: boolean, receipt?: {pending: (kind: string) => boolean} }} Props */

const MAX_LENGTH = 40;

// A draft goes to the host after a short stop in the typing, so the relay carries few messages.
// It also goes after the longest wait, and at once near the deadline.
const DRAFT_TICK_MS = 300;
const DRAFT_QUIET_MS = 600;
const DRAFT_MAX_MS = 2000;
const DRAFT_RUSH_MS = 3000;

/** The text of the current phase. A pause removes the form, and the text must come back after it. */
const kept = new Map();

// Pausing only unmounts the form. Leaving a phase, seat or room ends its draft.
export function clearBookDrafts(phaseId) {
  for (const [key, entry] of kept) if (entry.phaseId === phaseId) kept.delete(key);
}

function recall(name, phaseId) {
  const entry = kept.get(name);
  return entry && entry.phaseId === phaseId ? entry.value : null;
}

function keep(name, phaseId, value) {
  kept.set(name, { phaseId, value });
}

/** @param {SeatView} game */
function subjectOf(game) {
  return game.seats.find((seat) => seat.id === game.mode.view.subjectId) || null;
}

/** Gives the letter of a choice. The big screen shows the same letter. @param {string} id */
function letterOf(id) {
  const number = Number(String(id).slice(1));
  return Number.isInteger(number) && number >= 1 ? optionLetter(number - 1) : "?";
}

/** @param {{ game: SeatView, timed: boolean, label?: string }} props */
function SpotHead({ game, timed, label }) {
  const view = game.mode.view;
  return html`
    <div class="progress">
      <p class="eyebrow">Spotlight ${view.number} / ${view.count}</p>
      <${TimerBar} phase=${timed ? game.phase : null} paused=${game.paused} label=${label || "Time left"} />
    </div>`;
}

/** The choice to join the spotlights. No choice in time means guess only. @param {Props} props */
function Consent({ game, send, away, receipt }) {
  const view = game.mode.view;
  const [requested, setRequested] = useState(null);
  const pending = receipt?.pending("consent");
  // A pause can unmount this screen while the request is still pending.
  // Leave both choices available until the host confirms the current one.
  const choice = pending ? requested?.value : view.consent;
  const choose = (value) => {
    if (choice !== value && send("consent", value)) setRequested({ value });
  };
  let status = "No choice in time means Guess only.";
  if (choice === true) status = "You're in. You can change this until the timer ends.";
  if (choice === false) status = "Guess only. You can change this until the timer ends.";
  if (pending) status = "Sending...";
  return html`
    <section class="ob ob-consent" aria-labelledby="ob-consent-title">
      <div class="progress">
        <p class="eyebrow">Before we start</p>
        <${TimerBar} phase=${game.phase} paused=${game.paused} label="Time to choose" />
      </div>
      <h1 id="ob-consent-title">Open your book?</h1>
      <ul class="ob-terms">
        <li>Answer ${plural(view.count, "light question", "light questions")} in private.</li>
        <li>Locked answers can appear as anonymous choices or be revealed with your name.</li>
        <li>Pass any question. Withdraw an answer to stop its reveal.</li>
      </ul>
      <div class="ob-consent-choices" role="group" aria-label="Your choice">
        <button type="button" id="ob-in" class="btn ob-consent-btn" aria-pressed=${String(choice === true)} disabled=${away}
          onClick=${() => choose(true)}>
          <strong>I'm in</strong><span>Answer and guess</span>
        </button>
        <button type="button" id="ob-out" class="btn ob-consent-btn" aria-pressed=${String(choice === false)} disabled=${away}
          onClick=${() => choose(false)}>
          <strong>Guess only</strong><span>Share nothing</span>
        </button>
      </div>
      <p class="hint" role="status">${status}</p>
    </section>`;
}

/**
 * The private questionnaire: one question on each step, then a review with the lock button.
 * @param {Props} props
 */
function Sheet({ game, send, away }) {
  const view = game.mode.view;
  const count = view.prompts.length;
  const fromHost = (index) => (view.sheet[index] === undefined ? "" : view.sheet[index]);
  const before = recall("sheet", game.phaseId);
  const [texts, setTexts] = useState(() => (before ? before.texts
    : view.prompts.map((unused, index) => (typeof view.sheet[index] === "string" ? view.sheet[index] : ""))));
  const [passed, setPassed] = useState(() => (before ? before.passed : view.prompts.map((unused, index) => view.sheet[index] === null)));
  const [step, setStep] = useState(() => {
    if (before) return before.step;
    const open = view.prompts.findIndex((unused, index) => fromHost(index) === "");
    return open < 0 ? count : open;
  });
  const [pending, setPending] = useState(false);
  keep("sheet", game.phaseId, { texts, passed, step });

  const values = texts.map((text, index) => (passed[index] ? null : cleanText(text, MAX_LENGTH)));
  const latest = useRef(values);
  latest.current = values;
  const sent = useRef(view.prompts.map((unused, index) => fromHost(index)));
  const edited = useRef(0);
  const dirtyAt = useRef(0);
  const moved = useRef(false);
  const field = useRef(/** @type {HTMLInputElement | null} */ (null));
  const head = useRef(/** @type {HTMLElement | null} */ (null));
  const left = useClock(game.phase, game.paused);

  useEffect(() => {
    if (away || pending) return undefined;
    const timer = setInterval(() => {
      const index = latest.current.findIndex((value, position) => value !== sent.current[position]);
      if (index < 0) {
        dirtyAt.current = 0;
        return;
      }
      const now = performance.now();
      if (!dirtyAt.current) dirtyAt.current = now;
      const due = now - edited.current >= DRAFT_QUIET_MS || now - dirtyAt.current >= DRAFT_MAX_MS || left() <= DRAFT_RUSH_MS;
      if (!due) return;
      const text = latest.current[index];
      if (send("draft", { index, text })) {
        sent.current[index] = text;
        dirtyAt.current = 0;
      }
    }, DRAFT_TICK_MS);
    return () => clearInterval(timer);
  }, [away, pending]);

  // After a tap on a step, the focus goes to the field or to the title of the review.
  useLayoutEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    const target = field.current && !field.current.disabled ? field.current : head.current;
    if (target) target.focus();
  }, [step, passed]);

  const go = (next) => {
    moved.current = true;
    setStep(Math.max(0, Math.min(count, next)));
  };
  const write = (index, value) => {
    edited.current = performance.now();
    setTexts(texts.map((text, position) => (position === index ? value : text)));
  };
  const togglePass = (index) => {
    const next = !passed[index];
    setPassed(passed.map((value, position) => (position === index ? next : value)));
    if (next) go(index + 1);
    else moved.current = true;
  };
  const submit = () => {
    if (!pending && send("submit", { answers: values })) setPending(true);
  };

  const stateOf = (index) => (passed[index] ? "pass" : values[index] ? "done" : "open");
  const labels = { pass: "passed", done: "answered", open: "open" };
  const steps = html`
    <ol class="ob-steps" aria-label="Questions">
      ${view.prompts.map((unused, index) => html`
        <li key=${index}>
          <button type="button" class="ob-step" data-state=${stateOf(index)} aria-current=${index === step ? "step" : null}
            aria-label=${"Question " + (index + 1) + ", " + labels[stateOf(index)]} onClick=${() => go(index)}>${index + 1}</button>
        </li>`)}
      <li>
        <button type="button" class="ob-step" data-state="end" aria-current=${step === count ? "step" : null}
          aria-label="Review and lock in" onClick=${() => go(count)}><${Icon} name="check" /></button>
      </li>
    </ol>`;

  if (step >= count) {
    const answered = values.filter(Boolean).length;
    return html`
      <section class="ob ob-sheet" aria-labelledby="ob-review-title">
        <div class="progress">
          <p class="eyebrow">Review</p>
          <${TimerBar} phase=${game.phase} paused=${game.paused} label="Time to answer" />
        </div>
        ${steps}
        <h1 id="ob-review-title" tabindex="-1" ref=${head}>Lock in your answers?</h1>
        <ol class="ob-review">
          ${view.prompts.map((prompt, index) => html`
            <li key=${index}>
              <button type="button" class="ob-review-row" disabled=${pending} onClick=${() => go(index)}>
                <span class="ob-review-prompt">${prompt}</span>
                ${values[index]
                  ? html`<bdi class="ob-review-answer">${values[index]}</bdi>`
                  : html`<span class="ob-review-pass">Pass</span>`}
              </button>
            </li>`)}
        </ol>
        <p class="hint" role="status">
          ${answered ? plural(answered, "answer", "answers") + ". Tap a line to change it." : "No answers. You only guess in this game."}
        </p>
        <button type="button" id="ob-submit" class="btn btn-primary action ob-sticky" disabled=${away || pending} onClick=${submit}>
          ${pending ? "Sending..." : "Lock in answers"}
        </button>
      </section>`;
  }

  const isPassed = passed[step];
  const clean = values[step];
  const saved = clean === fromHost(step);
  let note = "Lock in on the last page";
  if (isPassed) note = "Passed. This question never shows your name";
  else if (clean) note = saved ? "Draft saved on host" : "Saving...";
  return html`
    <section class="ob ob-sheet" aria-labelledby="ob-question">
      <div class="progress">
        <p class="eyebrow">Question ${step + 1} / ${count}</p>
        <${TimerBar} phase=${game.phase} paused=${game.paused} label="Time to answer" />
      </div>
      ${steps}
      <form class="stack ob-form" onSubmit=${(event) => { event.preventDefault(); go(step + 1); }}>
        <h1 id="ob-question">${view.prompts[step]}</h1>
        <input id="ob-answer" ref=${field} class="field" type="text" aria-labelledby="ob-question" value=${isPassed ? "" : texts[step]}
          maxlength=${MAX_LENGTH} placeholder=${isPassed ? "Passed" : "Your answer"} autocomplete="off" enterkeyhint="next"
          disabled=${isPassed || pending} onInput=${(event) => write(step, event.currentTarget.value)} />
        <p class="hint" role="status">${isPassed ? 0 : texts[step].length} / ${MAX_LENGTH} \u00b7 ${note}</p>
        <div class="ob-row">
          <button type="button" id="ob-pass" class="btn" aria-pressed=${String(isPassed)} disabled=${pending}
            onClick=${() => togglePass(step)}>${isPassed ? "Answer after all" : "Pass"}</button>
          <button type="submit" id="ob-next" class="btn btn-primary" disabled=${pending}>
            ${step + 1 < count ? "Next" : "Review"}
          </button>
        </div>
      </form>
      <p class="ob-private">Only locked answers enter the game. Lock in before time runs out.</p>
    </section>`;
}

/** Keep the submitted answer private and available to withdraw until reveal. @param {Props} props */
function Subject({ game, send, away }) {
  const view = game.mode.view;
  const phase = game.phase.name;
  const [pending, setPending] = useState(false);
  const withdrawing = pending || view.withdrawing;
  const lines = {
    reading: "The big screen shows your name and this question.",
    forge: "The other players write fake answers for you.",
    guess: "The other players look for your real answer.",
  };
  return html`
    <section class="ob ob-subject" aria-labelledby="ob-prompt">
      <${SpotHead} game=${game} timed=${true} />
      <p class="ob-badge">You are in the spotlight</p>
      <h1 id="ob-prompt">${view.prompt}</h1>
      <p class="ob-mine"><span>Answer saved</span></p>
      <p class="ob-status" role="status">${withdrawing ? "Withdrawing..." : lines[phase] || ""}</p>
      <div class="ob-withdraw">
        <${ArmButton} id="ob-withdraw" class="btn" label="Withdraw this answer" sure="Tap again to withdraw"
          disabled=${away || withdrawing || !view.canWithdraw} onConfirm=${() => { if (send("withdraw")) setPending(true); }} />
        <p class="hint">Withdraw to cancel the reveal and points. Players may already have seen the choices.</p>
      </div>
    </section>`;
}

/** Forge: write one fake answer for the subject. Only locked fakes can be shown. @param {Props} props */
function Forge({ game, send, away }) {
  const view = game.mode.view;
  const subject = subjectOf(game);
  const [text, setText] = useState(() => recall("fake", game.phaseId) ?? view.fake);
  const [pending, setPending] = useState(false);
  keep("fake", game.phaseId, text);
  const clean = cleanText(text, MAX_LENGTH);
  const saved = clean === view.fake;
  const latest = useRef(clean);
  latest.current = clean;

  useEffect(() => {
    if (away || saved || pending || view.forged) return undefined;
    let last = null;
    const timer = setInterval(() => {
      if (last !== latest.current && send("draft", latest.current)) last = latest.current;
    }, DRAFT_QUIET_MS);
    return () => clearInterval(timer);
  }, [away, pending, saved, view.forged]);

  function submit(event) {
    event.preventDefault();
    if (clean && !pending && send("forge", clean)) setPending(true);
  }
  if (view.forged) return html`
    <div class="centered" role="status">
      <h2>${view.fake ? "Fake locked in" : "Passed"}</h2>
      <bdi class="ob-quote">${view.fake}</bdi>
      <p class="muted">Wait for the other players.</p>
    </div>`;
  return html`
    <form class="stack ob-form" onSubmit=${submit}>
      <label for="ob-fake">Write a fake answer for <bdi>${subject ? subject.name : "this player"}</bdi></label>
      <input id="ob-fake" class="field" type="text" value=${text} placeholder="Make it sound real" maxlength=${MAX_LENGTH}
        autocomplete="off" enterkeyhint="send" disabled=${pending} onInput=${(event) => setText(event.currentTarget.value)} />
      <p class="hint">${text.length} / ${MAX_LENGTH} \u00b7 ${saved && clean ? "Draft saved. Lock in to share." : "Only locked fakes are shared."}</p>
      <button type="submit" id="ob-forge" class="btn btn-primary action" disabled=${!clean || away || pending}>
        ${pending ? "Sending..." : "Lock in fake"}
      </button>
      <button type="button" id="ob-forge-pass" class="btn" disabled=${away || pending}
        onClick=${() => { if (send("forge", "")) setPending(true); }}>Pass</button>
    </form>`;
}

/** A tap counts at the deadline. Changing a locked pick requires a new confirmation. @param {Props} props */
function Guess({ game, send, away }) {
  const view = game.mode.view;
  const id = view.selection || "";
  const [pending, setPending] = useState(false);
  const chosen = view.options.find((option) => option.id === (view.locked ? view.selection : id));
  if (view.locked) return html`
    <div class="centered" role="status">
      <h2>${chosen ? "Guess locked in" : "Answer recorded"}</h2>
      <bdi class="ob-quote">${chosen ? chosen.text : ""}</bdi>
      <p class="muted">Watch the big screen.</p>
    </div>`;
  const hold = (option) => {
    if (id !== option.id) send("hold", { id: option.id });
  };
  return html`
    <h2 class="ob-ask">Which answer is real?
      <small role="status">${view.revising ? "Lock in to change" : view.holding ? "Sending..."
        : id ? "Saved for timeout" : plural(view.options.length, "choice", "choices")}</small></h2>
    <div class="ob-options" role="group" aria-label="Answers">
      ${view.options.map((option) => html`
        <button type="button" class="btn ob-option" key=${option.id} data-id=${option.id} disabled=${pending || away || !view.canGuess}
          aria-pressed=${String(id === option.id)} onClick=${() => hold(option)}>
          <span class="ob-letter" aria-hidden="true">${letterOf(option.id)}</span>
          <bdi>${option.text}</bdi>
          <span class="ob-mark" aria-hidden="true">${id === option.id ? html`<${Icon} name="check" />` : null}</span>
        </button>`)}
    </div>
    ${view.decoyMode === "forge" ? html`<p class="hint">Your own fake never shows on your phone.</p>` : null}
    <button type="button" id="ob-lock" class="btn btn-primary action ob-sticky" disabled=${!chosen || !view.canGuess || away || pending}
      onClick=${() => { if (send("guess", { id })) setPending(true); }}>
      ${pending ? "Sending..." : "Lock in guess"}
    </button>`;
}

/** The phases "reading", "forge" and "guess" for a player who guesses. @param {Props} props */
function Watch({ game, send, away }) {
  const view = game.mode.view;
  const phase = game.phase.name;
  const subject = subjectOf(game);
  return html`
    <section class="ob ob-watch" data-step=${phase} aria-labelledby="ob-prompt">
      <${SpotHead} game=${game} timed=${phase !== "reading"} label=${phase === "forge" ? "Time to write" : "Time to guess"} />
      <div class="ob-who">
        ${subject ? html`<${AvatarArt} id=${subject.avatar} />` : null}
        <p><span>In the spotlight</span><bdi>${subject ? subject.name : "A player"}</bdi></p>
      </div>
      <h1 id="ob-prompt">${view.prompt}</h1>
      ${phase === "forge" && !view.consent && html`<p class="ob-status">Guess only. Your choices are up next.</p>`}
      ${phase === "forge" && view.consent ? html`<${Forge} game=${game} send=${send} away=${away} />` : null}
      ${phase === "guess" ? html`<${Guess} game=${game} send=${send} away=${away} />` : null}
      ${phase === "reading" ? html`
        <div class="centered">
          <p>${view.decoyMode === "forge" && view.consent ? "Think of a fake answer that sounds real." : "Get ready to find the real answer."}</p>
        </div>` : null}
    </section>`;
}

/** The reveal and the score change of this seat. @param {{ game: SeatView }} props */
function Result({ game }) {
  const view = game.mode.view;
  const scores = game.phase.name === "scores";
  const subject = subjectOf(game);
  const mine = view.role === "subject";
  const tally = view.tally || { right: 0, of: 0 };
  const picked = view.reveal.find((row) => row.id === view.selection);
  let line = "No guess this time.";
  if (mine) line = tally.right + " of " + plural(tally.of, "player", "players") + " found your real answer.";
  else if (view.wrote) line = "You wrote the real answer. That counts as a right guess!";
  else if (view.right) line = "You found the real answer!";
  else if (picked) line = html`You picked a fake: <bdi>${picked.text}</bdi>`;
  return html`
    <section class="centered ob-result" role="status">
      ${scores ? null : html`<span class="ob-emblem" aria-hidden="true"></span>`}
      <p class="eyebrow">
        ${scores ? ordinal(game.seat.rank) + " place"
          : mine ? "Your real answer" : html`The real answer of <bdi>${subject ? subject.name : "this player"}</bdi>`}
      </p>
      <h1>${scores ? formatChange(view.change) + " points" : html`<bdi>${view.truth}</bdi>`}</h1>
      <p>${line}</p>
      ${view.fooled ? html`<p>Your fake fooled ${plural(view.fooled, "player", "players")}!</p>` : null}
    </section>`;
}

/** A spotlight that ended without a reveal. @param {{ game: SeatView }} props */
function Closed({ game }) {
  const view = game.mode.view;
  const subject = subjectOf(game);
  const mine = Boolean(subject) && subject.id === game.seat.id;
  const who = html`<bdi>${subject ? subject.name : "A player"}</bdi>`;
  let title = html`Nobody could guess`;
  let line = "No answer will be revealed.";
  if (view.closed === "empty") {
    title = html`No spotlight this time`;
    line = "This game had no fair ballot. Nobody gets points.";
  } else if (view.closed === "withdrawn") {
    title = mine ? html`You withdrew your answer` : html`${who} withdrew this answer`;
    line = mine ? "No reveal. No points for this spotlight." : "No answer will be revealed. No points for this spotlight.";
  } else if (view.closed === "away") {
    title = mine ? html`You were away` : html`${who} is away`;
    line = "The game reveals an answer only with its player at the phone.";
  } else if (view.closed === "left") {
    title = html`The spotlight player left`;
  } else if (view.closed === "few") {
    title = html`Too few different answers`;
    line = "This spotlight has no fair ballot. No points this time.";
  }
  return html`
    <section class="centered ob-shut" role="status">
      <span class="ob-emblem is-shut" aria-hidden="true"></span>
      <p class="eyebrow">${view.closed === "empty" ? "Open Book" : "Spotlight closed"}</p>
      <h1>${title}</h1>
      <p>${line}</p>
    </section>`;
}

/** @param {Props} props */
export function OpenBook({ game, send, away, receipt }) {
  const view = game.mode.view;
  const phase = game.phase.name;
  if (phase === "intro") return html`
    <section class="centered">
      <span class="ob-emblem" aria-hidden="true"></span>
      <p class="eyebrow">${plural(view.count, "prompt", "prompts")}</p>
      <h1>${game.mode.title}</h1>
      <p>Answer in private. Then find the real answers of your friends.</p>
    </section>`;
  if (phase === "consent") return html`<${Consent} game=${game} send=${send} away=${away} receipt=${receipt} />`;
  if (phase === "answers") {
    if (!view.consent) return html`
      <section class="centered" role="status">
        <span class="ob-emblem is-shut" aria-hidden="true"></span>
        <p class="eyebrow">Guess only</p>
        <h1>Sit back</h1>
        <p>The open books answer in private. You guess in each spotlight.</p>
        <${TimerBar} phase=${game.phase} paused=${game.paused} />
      </section>`;
    if (view.submitted) {
      const answered = view.sheet.filter(Boolean).length;
      return html`
        <section class="centered" role="status">
          <span class="ob-emblem" aria-hidden="true"></span>
          <h1>Answers locked in</h1>
          <p>${answered} of ${view.sheet.length} answered. Players may see your answers as choices.</p>
          <p class="muted">Wait for the other players.</p>
        </section>`;
    }
    return html`<${Sheet} game=${game} send=${send} away=${away} />`;
  }
  if (phase === "closed") return html`<${Closed} game=${game} />`;
  if (phase === "reveal" || phase === "scores") return html`<${Result} game=${game} />`;
  if (view.role === "subject") return html`<${Subject} game=${game} send=${send} away=${away} />`;
  return html`<${Watch} game=${game} send=${send} away=${away} />`;
}
