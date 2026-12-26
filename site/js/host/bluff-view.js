// The bluff board lists anonymous answers until voting closes.
import { AvatarArt } from "../ui/avatar-art.js";
import { formatChange, plural } from "../ui/format.js";
import { Icon } from "../ui/icons.js";
import { html } from "../ui/lib.js";
import { TimerBar } from "../ui/parts.js";

/** @typedef {import("../game/types.js").HostView} HostView */
/** @typedef {{ game: HostView, remove: (id: string, phaseId: number) => void }} Props */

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
export function BluffReview({ game, remove }) {
  const reviewing = game.phase.name === "review";
  const options = game.mode.view.options;
  return html`
    <ul class="bluff-options" data-compact=${String(options.length > 8)}>
      ${options.map((item) => html`
        <li key=${item.id}>
          <bdi class=${item.text.length > 28 ? "long" : ""}>${item.text}</bdi>
          ${reviewing ? html`
            <button class="remove-answer" type="button" data-id=${item.id} aria-label=${"Remove " + item.text}
              title="Remove this player answer" onClick=${() => remove(item.id, game.phaseId)}>
              <${Icon} name="cross" />
            </button>` : null}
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
function Reveal({ game }) {
  const phase = game.phase;
  const view = game.mode.view;
  const rows = view.reveal;
  const lies = phase.name === "lies";
  const fraction = lies && phase.totalMs ? (1 - phase.remainingMs / phase.totalMs) : 1;
  const index = Math.min(rows.length - 1, Math.floor(rows.length * fraction));
  const row = rows[index];
  if (!row) return null;
  return html`
    <section class="bluff-reveal" key=${row.id} aria-live="polite" data-truth=${String(row.truth)}>
      <div class="verdict">
        <span class=${lies ? "prize-lie" : "prize-truth"} aria-hidden="true"></span>
        <div>
          <p class="eyebrow">${lies ? "Lie " + (index + 1) + " of " + rows.length : "The truth"}</p>
          <h2 class="bluff-solution"><bdi>${row.text}</bdi></h2>
        </div>
      </div>
      ${lies ? html`<${People} game=${game} ids=${row.writers} label="Written by" fallback="A house lie" />` : null}
      <${People} game=${game} ids=${row.pickers} label="Picked by" fallback="Nobody picked this" />
      ${!lies && view.fact ? html`<p class="bluff-fact">${view.fact}</p>` : null}
    </section>`;
}

/** @param {Props} props */
export function BluffBody({ game, remove }) {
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
        <li>Earn points when others pick your lie.</li>
        <li>Pick the truth for <strong>1,000 points</strong>.</li>
      </ul>
    </section>`;
  if (phase === "lies" || phase === "reveal") return html`<${Reveal} game=${game} />`;
  if (phase === "scores") return html`
    <section class="scores">
      <p class="eyebrow">After prompt ${view.number} of ${view.count}</p>
      <h2 class="scores-title"><span class="score-badge" aria-hidden="true"></span>Scores</h2>
      <p class="intro-line">${view.prompt.replace("____", () => view.truth)}</p>
      <p class="scores-next">${view.number === view.count ? "Final ranking up next." : "Get ready for the next prompt."}</p>
    </section>`;
  const list = phase === "pick" || phase === "review";
  const instructions = {
    reading: "Think of a lie that fits the blank.",
    write: "Fill the blank on your phone. Make it believable!",
    review: "Host review \u00b7 Remove player lies with the X. Pause for more time.",
    pick: "Pick the truth on your phone. Double down for +1,500 or -500.",
  };
  return html`
    <section class=${"bluff" + (list ? " with-options" : "")}>
      <${TimerBar} phase=${phase === "reading" ? null : game.phase} paused=${game.paused} />
      <h2 class="bluff-prompt">${view.prompt}</h2>
      ${list ? html`<${BluffReview} game=${game} remove=${remove} />` : null}
      <p class="bluff-hint">${instructions[phase]}</p>
    </section>`;
}
