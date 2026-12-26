// A controller knows only the current seat view. The session attaches the phase
// number to each intent and handles retries until the host acknowledges it.
import { AvatarArt } from "../ui/avatar-art.js";
import { Celebration } from "../ui/celebration.js";
import { formatChange, formatPoints, optionLetter, ordinal, plural, wedgeLabel } from "../ui/format.js";
import { Icon } from "../ui/icons.js";
import { html, useEffect, useLayoutEffect, useMemo, useState } from "../ui/lib.js";
import { fitPhoneText } from "../ui/phone-type.js";
import { ArmButton, RatingBadge, TimerBar } from "../ui/parts.js";
import { Setup } from "../ui/setup.js";
import { clearBookDrafts, OpenBook } from "./open-book.js";
import { clearPen, FineLine } from "./draw.js";
import { Bluff } from "./bluff.js";
import { PrivatePlay } from "./private-play.js";

/** @typedef {import("../net/session-types.js").PlayerSession} PlayerSession */
/** @typedef {import("../game/types.js").SeatView} SeatView */
/** @typedef {{ game: SeatView, send: (kind: string, value?: unknown) => boolean, away: boolean }} Controls */

/** @param {Controls} props */
function Lobby({ game, send, away }) {
  const lead = game.leadId === game.seat.id;
  const count = game.seats.filter((seat) => seat.connected).length;
  const final = game.stage === "final";
  const tied = game.seats.filter((seat) => seat.rank === game.seat.rank).length > 1;
  const place = (tied ? "Joint " : "") + ordinal(game.seat.rank) + " place";
  const winner = final && game.seat.rank === 1 && game.seats.some((seat) => seat.score !== 0);
  if (lead && game.settings) {
    const { settings } = game;
    return html`
      <section class="lobby lead-lobby">
        ${winner && html`<${Celebration} />`}
        <div class="lead-summary" aria-live="polite">
          ${winner && html`<span class="prize-cup" aria-hidden="true"></span>`}
          <div>
            <h1>${final ? place : "Choose a game"}</h1>
            <p class="connected"><${Icon} name="players" />${plural(count, "player", "players")} connected</p>
          </div>
          ${!final && html`<${RatingBadge} tone=${game.tone} />`}
        </div>
        <${Setup} settings=${settings} tone=${game.tone} connected=${count} canStart=${game.can.start}
          final=${final} previous=${game.show?.cycles ? "mix" : game.show?.modes[game.show.index]?.id} away=${away}
          change=${(key, value) => send("lead:settings", { key, value })} start=${() => send("lead:start")} />
      </section>`;
  }
  let line = lead ? "Start when everyone is ready." : "Watch the big screen for the next game.";
  if (count < 2) line = "Waiting for another player.";
  return html`
    <section class="centered lobby" aria-live="polite">
      ${winner
        ? html`<${Celebration} /><span class="prize-cup" aria-hidden="true"></span>`
        : html`<${AvatarArt} id=${game.seat.avatar} />`}
      <p class="eyebrow">${final ? "Final ranking" : "Room " + game.room}</p>
      <h1>${final ? place : "You're in!"}</h1>
      ${final
        ? html`<p class="stat">${formatPoints(game.seat.score)} points</p>`
        : html`<${RatingBadge} tone=${game.tone} />`}
      <p class="connected"><${Icon} name="players" />${plural(count, "player", "players")} connected</p>
      <p class="muted">${line}</p>
      ${lead ? html`
        <button id="lead-start" class="btn btn-primary action" disabled=${away || !game.can.start || count < 2}
          onClick=${() => send("lead:start")}>${final ? "Start next game" : "Start game"} <${Icon} name="play" /></button>
      ` : null}
    </section>`;
}

/** @param {Controls} props */
function Question({ game, send, away }) {
  const view = game.mode.view;
  const [pending, setPending] = useState(null);
  const selected = view.answer ?? pending;
  const revealed = view.correct !== null;
  const music = game.mode.id === "music-year";
  const target = view.difficulty === "easy" ? "decade" : "year";
  const songPick = view.titleOnly || (view.twoPicks && ["reading", "identify"].includes(game.phase.name));
  const answering = ["identify", "input"].includes(game.phase.name);
  const canAnswer = answering && !away && (selected === null || view.canChange);
  const pick = (index) => {
    if (canAnswer && send("answer", index)) setPending(index);
  };
  let line = view.titleOnly ? "Pick the song title"
    : songPick ? (view.blind ? "Pick the song and artist" : "Pick the song")
    : music ? "Pick the release " + target : "Choose one answer";
  if (game.phase.name === "reading") line = "Get ready to answer";
  else if (revealed && view.twoPicks) line = "Song +" + view.songPoints + " / " + (target === "year" ? "Year" : "Decade") + " +" + view.yearPoints;
  else if (revealed && view.answer === null) line = "Time's up";
  else if (revealed && view.answer !== view.correct) line = "Incorrect";
  else if (revealed) line = "Correct! " + formatChange(view.points) + " points";
  else if (view.sending) line = "Sending...";
  else if (view.answer !== null) line = "Answer saved";
  else if (pending !== null) line = "Sending answer...";
  return html`
    <section class="play" aria-labelledby="question">
      <div class="progress">
        <p class="eyebrow">${music ? "Track" : "Question"} ${view.number} / ${view.count} ${view.twoPicks && !revealed ? (songPick ? " - Pick 1/2" : " - Pick 2/2") : ""}</p>
        ${view.streak >= 2 ? html`<span class="chip">${view.streak} in a row</span>` : null}
      </div>
      <h1 id="question" aria-live="polite">${music
        ? [view.title, view.artist, revealed ? view.year : null].filter(Boolean).join(" / ")
          || (songPick ? "Listen closely" : view.question) : view.question}</h1>
      <p role="status" class="response">${line}</p>
      <${TimerBar} phase=${answering ? game.phase : null} paused=${game.paused} label="Time to answer" />
      <div class="answers">
        ${[0, 1, 2, 3].map((index) => {
          const right = revealed && index === view.correct;
          const picked = selected === index;
          const state = right ? "right" : picked ? (revealed ? "wrong" : "selected") : "";
          return html`
            <button type="button" key=${index} data-option=${index} class=${"answer " + state}
              aria-pressed=${picked ? "true" : "false"} disabled=${!canAnswer || picked} onClick=${() => pick(index)}>
              <span class="letter">${optionLetter(index)}</span>
              <span class="answer-text">${view.options?.[index] ?? ""}</span>
              <span class="pick-mark" aria-hidden="true">
                ${state ? html`<${Icon} name=${state === "wrong" ? "cross" : "check"} />` : null}
              </span>
              ${state ? html`<span class="sr-only">${right ? "Correct answer" : "Your answer"}</span>` : null}
            </button>`;
        })}
      </div>
    </section>`;
}

/** @param {Controls} props */
function Playing({ game, send, away }) {
  const view = game.mode.view;
  const name = game.phase.name;
  const music = game.mode.id === "music-year";
  if (music && name === "intro") return html`
    <section class="centered">
      <span class="vinyl" aria-hidden="true"></span>
      <p class="eyebrow">${plural(view.count, "track", "tracks")}</p>
      <h1>${view.titleOnly ? "Name the Song" : game.mode.title}</h1>
      <p>${view.titleOnly ? "Pick the song title."
        : (view.twoPicks ? "Name the song, then pick the " : "Pick the release ") + (view.difficulty === "easy" ? "decade." : "year.")} Each hit earns 1,000 points.</p>
    </section>`;
  if (name === "intro") return html`
    <section class="centered">
      <span class="hero-rf" aria-hidden="true"></span>
      <p class="eyebrow">${plural(view.count, "question", "questions")}</p>
      <h1>${game.mode.title}</h1>
      <p>Answer fast. The first correct answer earns an automatic bonus spin.</p>
    </section>`;
  if (name === "scores") return html`
    <section class="centered" role="status">
      <${AvatarArt} id=${game.seat.avatar} />
      <p class="eyebrow">${music ? "Track" : "Question"} ${view.number} / ${view.count}</p>
      ${music ? html`<p>${view.fact}</p>` : null}
      <h1>${formatChange(view.change)} points</h1>
      ${view.wheel ? html`<p>Bonus wheel \u00b7 ${wedgeLabel(view.wheel)} (${formatChange(view.wheel.points)})</p>` : null}
      <p class="muted">${ordinal(game.seat.rank)} place with ${formatPoints(game.seat.score)} points</p>
    </section>`;
  if (name === "spin" || name === "wheel") return html`
    <section class="centered" role="status">
      <span class="spin-art" aria-hidden="true"></span>
      <p class="eyebrow">Bonus wheel</p>
      <h1>${view.isSpinner ? "You were fastest!" : "Eyes on the wheel"}</h1>
      <p class="muted">${view.isSpinner ? "Your bonus spin is on the big screen." : "Watch the big screen for the result."}</p>
    </section>`;
  return html`<${Question} game=${game} send=${send} away=${away} />`;
}

/** @param {Controls} props */
function LeadTools({ game, send, away }) {
  const [flagged, setFlagged] = useState(false);
  return html`
    <footer class="lead-tools" role="group" aria-label="Lead controls">
      <button class="btn" id="lead-pause" disabled=${away || !game.can.pause} onClick=${() => send("lead:pause")}>
        <${Icon} name="pause" /> Pause
      </button>
      <button class="btn" id="lead-flag" disabled=${away || !game.can.flagItem || flagged}
        onClick=${() => { if (send("lead:flagItem")) setFlagged(true); }}>
        <${Icon} name="flag" /> ${flagged ? "Sent" : "Flag"}
      </button>
      <${ArmButton} class="btn" id="lead-skip" icon="skip" label="Skip" sure="Skip?" disabled=${away || !game.can.skipQuestion}
        onConfirm=${() => send("lead:skipQuestion")} />
    </footer>`;
}

/**
 * @param {{ game: SeatView, session: PlayerSession, away: boolean, exit: () => void }} props
 */
export function Controller({ game, session, away, exit }) {
  const [menu, setMenu] = useState(false);
  const [failed, setFailed] = useState(false);
  const { seat, phase } = game;
  // Pause replaces the playing screen. Keep the last submitted choice for
  // confirmation, but never restart its preview when the screen returns.
  const receipt = useMemo(() => ({
    pending: kind => session.pending?.(game.phaseId, kind),
  }), [session, game.room, seat.id, game.phaseId]);
  const lead = seat.id === game.leadId;
  useLayoutEffect(() => () => {
    clearBookDrafts(game.phaseId);
    clearPen(game.room, game.phaseId, seat.id);
  }, [game.room, seat.id, game.phaseId]);
  useLayoutEffect(fitPhoneText, [game.phaseId, game.paused, game.mode?.view.answer, menu, away, failed]);
  useEffect(() => {
    setMenu(false);
    setFailed(false);
    window.scrollTo(0, 0);
  }, [game.phaseId, game.paused]);

  // Ignore a tap left over from the previous screen while the view changes.
  const send = (kind, value = null) => {
    const live = session.view();
    if (away || live?.phaseId !== game.phaseId) return false;
    if (["answer", "pick", "hold", "guess"].includes(kind)
      && (live.paused || live.phase?.locked || live.phase?.remainingMs === 0)) return false;
    const sent = session.intent(kind, value);
    // The pen retries and shows its own connection status.
    if (kind !== "ink" && kind !== "sync") setFailed(!sent);
    return sent;
  };
  let body;
  if (game.paused) {
    body = html`
      <section class="centered" role="status">
        <p class="eyebrow">Room ${game.room}</p>
        <h1>Paused</h1>
        ${game.can.resume ? html`<button class="btn btn-primary action" id="lead-resume" disabled=${away}
          onClick=${() => send("lead:resume")}>Continue</button>` : html`<p>Wait for the host to continue.</p>`}
      </section>`;
  } else if (game.stage === "playing" && ["rapid-fire", "music-year"].includes(game.mode?.id)) {
    body = html`<${PrivatePlay} key=${game.phaseId} receipt=${receipt} screen=${Playing} game=${game} send=${send} away=${away} />`;
  } else if (game.stage === "playing" && game.mode?.id === "open-book") {
    // The subject can confirm Withdraw across reading, forge and guess, but
    // never carry an armed button into another spotlight or another seat.
    const view = game.mode.view;
    // Older hosts did not include the reading phase id in the subject's view.
    const offset = phase.name === "reading" ? 0 : phase.name === "guess" && view.decoyMode === "forge" ? 2 : 1;
    const key = view.role === "subject" && view.canWithdraw
      ? JSON.stringify([game.room, seat.id, view.spotlightId ?? game.phaseId - offset, view.number, view.prompt]) : game.phaseId;
    body = html`<${PrivatePlay} key=${key} receipt=${receipt} screen=${OpenBook} game=${game} send=${send} away=${away} />`;
  } else if (game.stage === "playing" && game.mode?.id === "draw") {
    body = html`<${PrivatePlay} key=${game.phaseId} receipt=${receipt} screen=${FineLine} game=${game} send=${send} away=${away} />`;
  } else if (game.stage === "playing" && game.mode?.id === "bluff") {
    body = html`<${PrivatePlay} key=${game.phaseId} receipt=${receipt} screen=${Bluff} game=${game} send=${send} away=${away} />`;
  } else if (game.stage === "lobby" || game.stage === "final") {
    body = html`<${Lobby} game=${game} send=${send} away=${away} />`;
  } else {
    body = html`
      <section class="centered">
        <p class="eyebrow">Up next</p>
        <h1>${game.next?.title || "Watch the big screen"}</h1>
        ${game.can.nextMode ? html`<button class="btn btn-primary action" disabled=${away}
          onClick=${() => send("lead:nextMode")}>${game.show?.cycles ? "Continue mix" : "Start next game"}</button>` : null}
      </section>`;
  }
  return html`
    <div class="phone controller" data-stage=${game.stage} data-phase=${phase?.name || ""} data-paused=${String(game.paused)}>
      <header class="profile">
        <${AvatarArt} id=${seat.avatar} />
        <div class="identity">
          <strong class="name">${seat.name}</strong>
          <span>${game.show?.cycles && game.stage === "playing"
            ? "Mix " + game.show.round + "/" + game.show.rounds : game.room} ${lead ? html`<span class="lead"> \u00b7 Lead</span>` : null}</span>
        </div>
        <strong class="score">${formatPoints(seat.score)} <span>pts</span></strong>
        <button type="button" class="btn btn-quiet menu-button" aria-label="Room menu" aria-expanded=${String(menu)}
          onClick=${() => setMenu(!menu)}><${Icon} name=${menu ? "cross" : "menu"} /></button>
      </header>
      ${menu ? html`
        <div class="menu">
          ${game.can.skipMode ? html`<${ArmButton} label=${game.show?.cycles ? "Remove game from mix" : "Skip game"} sure=${game.show?.cycles ? "Remove all its turns?" : "Skip this game?"} disabled=${away}
            onConfirm=${() => send("lead:skipMode")} />` : null}
          <${ArmButton} label="Leave room" sure="Leave this room?" onConfirm=${exit} />
        </div>` : null}
      ${away ? html`<p class="warning" role="status">Reconnecting... Keep this page open.</p>`
        : failed ? html`<p class="warning" role="alert">Couldn't send. Tap again.</p>` : null}
      ${body}
      ${lead && game.stage === "playing" && !game.paused
        ? html`<${LeadTools} key=${game.phaseId} game=${game} send=${send} away=${away} />` : null}
    </div>`;
}
