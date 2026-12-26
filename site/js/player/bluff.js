// A draft stays editable until the player submits or the clock expires.
import { cleanText } from "../shared/protocol.js";
import { AvatarArt } from "../ui/avatar-art.js";
import { formatChange, ordinal } from "../ui/format.js";
import { Icon } from "../ui/icons.js";
import { html, useEffect, useState } from "../ui/lib.js";
import { TimerBar } from "../ui/parts.js";

/** @typedef {{ game: import("../game/types.js").SeatView, send: (kind: string, value: unknown) => boolean, away: boolean, draft: { value: string, sent: string } }} Props */

const MAX_LENGTH = 40;

/** @param {Props} props */
function Write({ game, send, away, draft }) {
  const view = game.mode.view;
  const [text, setText] = useState(draft?.value ?? view.draft);
  const [pending, setPending] = useState(false);
  const clean = cleanText(text, MAX_LENGTH);
  const saved = clean === view.draft;
  const dirty = draft && draft.value !== draft.sent;

  // Send at most four drafts a second. The host submits the last draft at the deadline.
  useEffect(() => {
    if (away || !dirty || pending || view.submitted) return undefined;
    const timer = setInterval(() => {
      if (draft.value !== draft.sent && send("draft", draft.value)) draft.sent = draft.value;
    }, 250);
    return () => clearInterval(timer);
  }, [away, pending, dirty, view.submitted]);

  function submit(event) {
    event.preventDefault();
    if (clean && !pending && send("write", clean)) setPending(true);
  }
  if (view.submitted) return html`
    <div class="centered">
      <${AvatarArt} id=${view.matchedTruth ? "star" : "ace"} />
      <h2 role="status">${view.matchedTruth ? "That is the truth. You get 500." : "Lie locked in"}</h2>
      ${!view.matchedTruth && html`<bdi>${view.draft}</bdi>`}
      <p class="muted">${view.matchedTruth ? "Sit out this vote." : "Wait for the other players."}</p>
    </div>`;
  return html`
    <form class="stack write" onSubmit=${submit}>
      <label for="lie">Write a convincing lie</label>
      <input id="lie" class="field" type="text" value=${text} placeholder="Fill the blank" maxlength=${MAX_LENGTH}
        autocomplete="off" enterkeyhint="send" disabled=${pending} onInput=${(event) => {
          draft.value = cleanText(event.currentTarget.value, MAX_LENGTH);
          setText(event.currentTarget.value);
        }} />
      <p class="hint">${text.length} / ${MAX_LENGTH} \u00b7 ${saved && clean ? "Draft saved" : "The timer submits your draft"}</p>
      <button class="btn btn-primary action" type="submit" id="send-lie" disabled=${!clean || away || pending}>
        ${pending ? "Sending..." : "Submit lie"}
      </button>
    </form>`;
}

/** @param {Props} props */
function Pick({ game, send, away }) {
  const view = game.mode.view;
  const id = view.selection || "";
  const [double, setDouble] = useState(false);
  const [pending, setPending] = useState(false);
  const pick = view.pick;
  const selected = view.options.find((option) => option.id === (pick?.id || id));
  if (view.matchedTruth) return html`<div class="centered">
    <${AvatarArt} id="star" />
    <h2>That is the truth. You get 500.</h2>
    <p class="muted">Sit out this vote. Keep the answer secret!</p>
  </div>`;
  if (pick) return html`<div class="centered">
    <${AvatarArt} id="target" />
    <h2 role="status">Pick locked in</h2>
    <bdi>${selected?.text}</bdi>
    <p class="muted">${pick.double ? "Double down" : "Standard pick"}</p>
  </div>`;
  return html`
    <h2>Pick the truth <small role="status">${view.revising ? "Lock in to change" : view.holding ? "Sending..."
      : !id ? view.options.length + " choices" : double ? "Standard pick at timeout" : "Saved for timeout"}</small></h2>
    <div class="pick-list" data-scrolls="true">
      ${view.options.map((option) => html`
        <button type="button" class="btn bluff-option" key=${option.id} data-id=${option.id} disabled=${pending || away}
          aria-pressed=${String(id === option.id)} onClick=${() => {
            if (id !== option.id) send("hold", { id: option.id, double: false });
          }}>
          <bdi>${option.text}</bdi>
          <span class="pick-mark" aria-hidden="true">${id === option.id ? html`<${Icon} name="check" />` : null}</span>
        </button>`)}
    </div>
    <label class="double">
      <input type="checkbox" id="double" checked=${double} disabled=${pending}
        onChange=${(event) => setDouble(event.currentTarget.checked)} />
      <span><strong>Double down</strong> +1,500 right / -500 wrong, even below zero</span>
    </label>
    <button type="button" id="send-pick" class="btn btn-primary action"
      disabled=${!selected || !view.canPick || away || pending}
      onClick=${() => { if (send("pick", { id, double })) setPending(true); }}>
      ${pending ? "Sending..." : double ? "Lock in for double down" : "Lock in pick"}
    </button>`;
}

/** @param {Props} props */
export function Bluff({ game, send, away, draft }) {
  const view = game.mode.view;
  const phase = game.phase.name;
  if (phase === "intro") return html`
    <section class="centered">
      <span class="hero-hw" aria-hidden="true"></span>
      <h1>${game.mode.title}</h1>
      <p>Write a lie. Fool your friends. Pick the truth.</p>
    </section>`;
  if (phase === "lies") return html`
    <section class="centered">
      <span class="prize-lie" aria-hidden="true"></span>
      <h1>Who fooled whom?</h1>
      <p>Watch the big screen for the lies.</p>
    </section>`;
  if (phase === "reveal" || phase === "scores") {
    const right = view.reveal.find((row) => row.truth);
    const ownLie = view.reveal.find((row) => row.writers.includes(game.seat.id));
    const fooled = ownLie?.pickers.length || 0;
    const result = view.matchedTruth ? "You wrote the truth!" : !view.pick ? "No pick" :
      view.pick.id === right?.id ? "Correct pick!" : "You picked a lie";
    return html`
      <section class="centered" role="status">
        ${phase === "reveal" ? html`<span class="prize-truth" aria-hidden="true"></span>` : null}
        <p class="eyebrow">${phase === "scores" ? ordinal(game.seat.rank) + " place" : "The truth"}</p>
        <h1>${phase === "scores" ? formatChange(view.change) + " points" : view.truth}</h1>
        <p>${result}</p>
        ${fooled ? html`<p>You fooled ${fooled} ${fooled === 1 ? "player" : "players"}!</p>` : null}
        ${ownLie?.bonus ? html`<strong class="lie-bonus">${formatChange(ownLie.bonus)} lie bonus${ownLie.writers.length > 1 ? " (your share)" : ""}</strong>` : null}
        ${view.fact && phase === "reveal" ? html`<p class="muted">${view.fact}</p>` : null}
      </section>`;
  }
  return html`
    <section class="phone-bluff">
      <div class="progress">
        <p class="eyebrow">Prompt ${view.number} / ${view.count}</p>
        <${TimerBar} phase=${phase === "reading" ? null : game.phase} paused=${game.paused} />
      </div>
      <h1>${view.prompt}</h1>
      ${phase === "write" ? html`<${Write} game=${game} send=${send} away=${away} draft=${draft} />` : null}
      ${phase === "pick" ? html`<${Pick} game=${game} send=${send} away=${away} />` : null}
      ${phase === "reading" ? html`<div class="centered"><p>Think of a believable lie.</p></div>` : null}
    </section>`;
}
