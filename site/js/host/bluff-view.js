// The bluff board lists anonymous answers until voting closes.
import { lieSlideIndex, lieSlides } from "../game/modes/bluff.js";
import { scoreNext } from "../ui/mix-progress.js";
import { AvatarArt } from "../ui/avatar-art.js";
import { formatChange, plural } from "../ui/format.js";
import { html } from "../ui/lib.js";
import { TimerBar } from "../ui/parts.js";

/** @typedef {import("../game/types.js").HostView} HostView */
/** @typedef {{ game: HostView }} Props */

/** @param {HostView} game */
export function bluffMarks(game) {
  const view = game.mode.view;
  const marks = {};
  for (const seat of game.seats) {
    if (game.phase.name === "write" || game.phase.name === "pick") {
      const answered = view.answered.includes(seat.id);
      marks[seat.id] = answered ? { kind: "done", label: "ready" } : { kind: "wait", label: "waiting" };
    } else if (view.changes && view.changes[seat.id]) {
      const value = view.changes[seat.id];
      marks[seat.id] = { kind: value > 0 ? "up" : "down", text: formatChange(value), label: formatChange(value) + " points" };
    }
  }
  return marks;
}

/** @param {Props} props */
function BluffOptions({ game }) {
  const options = game.mode.view.options;
  return html`
    <ul class="bluff-options" data-compact=${String(options.length > 8)}>
      ${options.map((item) => html`
        <li key=${item.id}>
          <bdi class=${item.text.length > 28 ? "long" : ""}>${item.text}</bdi>
        </li>`)}
    </ul>`;
}

/**
 * Identify each writer and picker by the same avatar as on the scoreboard.
 * @param {{ game: HostView, ids: string[], label: string, fallback: string }} props
 */
function People({ game, ids, label, fallback }) {
  const players = game.seats.filter((seat) => ids.includes(seat.id));
  return html`
    <div class="bluff-people">
      <p>${players.length ? label : fallback}</p>
      ${players.map((seat) => html`<${AvatarArt} key=${seat.id} id=${seat.avatar} label=${seat.name} />`)}
      ${players.length === 1 ? html`<bdi>${players[0].name}</bdi>` : null}
    </div>`;
}

/** @param {{ game: HostView }} props */
function LiePage({ game }) {
  const slides = lieSlides(game.mode.view.reveal);
  const { index, slide } = lieSlideIndex(game.phase, slides);
  if (!slide) return null;
  const spotlights = slides.filter((entry) => entry.kind === "spotlight").length;
  const unpickedPages = slides.length - spotlights;
  const next = slides[index + 1];
  const nextHint = !next
    ? "Truth up next"
    : next.kind === "unpicked"
      ? (slide.kind === "unpicked" ? "More unpicked lies" : "Unpicked lies up next")
      : "More picked lies";
  if (slide.kind === "spotlight") {
    const row = slide.rows[0];
    return html`
      <section class="lie-page lie-spotlight" key=${index} aria-live="polite"
        data-house=${String(slide.house)} data-spotlight="true" data-busted=${String(slide.busted)}>
        <header>
          <h2>${slide.house ? "House lie" : "Player lie"}${spotlights > 1 ? " " + (index + 1) + "/" + spotlights : ""}</h2>
          <p>${nextHint}</p>
        </header>
        <div class="lie-spotlight-card">
          <div class="lie-spotlight-main">
            <bdi class="lie-text">${row.text}</bdi>
            ${row.bonus ? html`<strong class="lie-bonus">${formatChange(row.bonus)}${row.writers.length > 1 ? " each" : " bonus"}</strong>` : null}
          </div>
          <div class="lie-credits">
            ${slide.house
              ? html`<div class="bluff-people"><p>House decoy</p></div>`
              : html`<${People} game=${game} ids=${row.writers} label="Written by" fallback="Former player" />`}
            <${People} game=${game} ids=${row.pickers} label="Fooled" fallback="No picks" />
            ${row.busted?.length ? html`
              <div class="lie-bust">
                <strong class="lie-bust-tag">Double down bust -500</strong>
                <${People} game=${game} ids=${row.busted} label="Burned" fallback="Former player" />
              </div>` : null}
          </div>
        </div>
      </section>`;
  }
  return html`
    <section class="lie-page lie-unpicked" key=${index} aria-live="polite" data-house="false" data-spotlight="false">
      <header>
        <h2>No picks${unpickedPages > 1 ? " " + (index - spotlights + 1) + "/" + unpickedPages : ""}</h2>
        <p>${nextHint}</p>
      </header>
      <ul class="lie-list">
        ${slide.rows.map((row) => html`
          <li key=${row.id}>
            <bdi class="lie-text">${row.text}</bdi>
            <div class="lie-credits">
              <${People} game=${game} ids=${row.writers} label="By" fallback="Former player" />
            </div>
          </li>`)}
      </ul>
    </section>`;
}

/** @param {{ game: HostView }} props */
function Reveal({ game }) {
  const view = game.mode.view;
  const row = view.reveal.find(answer => answer.truth);
  if (!row) return null;
  return html`
    <section class="bluff-reveal" aria-live="polite" data-truth="true">
      <div class="verdict">
        <span class="prize-truth" aria-hidden="true"></span>
        <div>
          <p class="eyebrow">The truth</p>
          <h2 class="bluff-solution"><bdi>${row.text}</bdi></h2>
        </div>
      </div>
      <${People} game=${game} ids=${row.pickers} label="Picked by" fallback="Nobody picked this" />
      ${view.fact ? html`<p class="bluff-fact">${view.fact}</p>` : null}
    </section>`;
}

/** @param {Props} props */
export function BluffBody({ game }) {
  const phase = game.phase.name;
  const view = game.mode.view;
  if (phase === "intro") return html`
    <section class="intro">
      <span class="hero-hw" aria-hidden="true"></span>
      <p class="eyebrow">${plural(view.count, "prompt", "prompts")}</p>
      <h2 class="intro-title">${game.mode.title}</h2>
      <p class="intro-line">Can you fool the room?</p>
      <ul class="intro-rules">
        <li>Fill the blank with a <strong>believable lie</strong>.</li>
        <li>Earn up to <strong>1,000 bonus points</strong> for fooling the room.</li>
        <li>Pick the truth for <strong>1,000 points</strong>.</li>
      </ul>
    </section>`;
  if (phase === "lies") return html`<${LiePage} game=${game} />`;
  if (phase === "reveal") return html`<${Reveal} game=${game} />`;
  if (phase === "scores") return html`
    <section class="scores">
      <p class="eyebrow">After prompt ${view.number} of ${view.count}</p>
      <h2 class="scores-title"><span class="score-badge" aria-hidden="true"></span>Scores</h2>
      <p class="intro-line">${view.prompt.replace("____", () => view.truth)}</p>
      ${scoreNext(game, view.number === view.count ? "Final ranking up next." : "Get ready for the next prompt.")}
    </section>`;
  const list = phase === "pick";
  const instructions = {
    reading: "Think of a lie that fits the blank.",
    write: "Fill the blank on your phone. Make it believable!",
    pick: "Pick the truth on your phone. Double down for +1,500 or -500.",
  };
  return html`
    <section class=${"bluff" + (list ? " with-options" : "")}>
      <${TimerBar} phase=${phase === "reading" ? null : game.phase} paused=${game.paused} />
      <h2 class="bluff-prompt">${view.prompt}</h2>
      ${list ? html`<${BluffOptions} game=${game} />` : null}
      <p class="bluff-hint">${instructions[phase]}</p>
    </section>`;
}
