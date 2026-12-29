// The host screen of an open room: the lobby, the game, the end of the game, the host tools and
// the pause. The layout has the same parts in all stages, so nothing moves when a phase changes.

import { canJoin, playableModes } from "../game/engine.js";
import { modes } from "../game/modes/index.js";
import { nextTitle } from "../ui/mix-progress.js";
import { Setup } from "../ui/setup.js";
import { BUILD_ID } from "../shared/build.js";
import { AvatarArt } from "../ui/avatar-art.js";
import { Celebration } from "../ui/celebration.js";
import { gameTitle, formatPoints, joinLink, plural, shortAddress } from "../ui/format.js";
import { Icon } from "../ui/icons.js";
import { html, useLayoutEffect, useRef, useState } from "../ui/lib.js";
import { ArmButton, FitText, RatingBadge } from "../ui/parts.js";
import { fitAnswers } from "../ui/answer-type.js";
import { ShowMotion } from "./show-motion.js";
import { Afterparty } from "./afterparty.js";
import { Board } from "./board.js";
import { BluffBody, bluffMarks } from "./bluff-view.js";
import { OpenBookBody, openBookProgress, openBookMarks } from "./open-book-view.js";
import { FineLineBody, fineLineProgress, fineLineMarks } from "./draw-view.js";
import { drawQr } from "./qr.js";
import { RapidFireBody, rapidFireMarks, rapidFireNotes, rapidFireProgress } from "./rapid-fire-view.js";

/** @typedef {import("../game/types.js").HostView} HostView */
/** @typedef {import("../net/session-types.js").HostScreen} HostScreen */

/**
 * @typedef {Object} RoomActions
 * What the host can do on the screen of a room. main.js makes these functions.
 * @property {() => void} start
 * @property {() => void} pause
 * @property {() => boolean} voiceEnabled
 * @property {() => void} toggleVoice
 * @property {() => void} sound
 * @property {() => void} resume
 * @property {() => void} skipQuestion
 * @property {() => void} flagItem
 * @property {() => void} skipMode
 * @property {() => void} nextMode
 * @property {() => void} endShow
 * @property {(seatId: string) => void} setLead
 * @property {(seatId: string) => void} kick
 * @property {(locked: boolean) => void} lock
 * @property {() => void} saveFlags
 * @property {() => void} closeRoom
 * @property {() => void} dismissNotice
 * @property {(modeId: string) => void} selectMode
 * @property {(length: import("../game/types.js").Length) => void} selectLength
 * @property {(level: "mixed" | "easy" | "medium" | "hard") => void} selectTriviaLevel
 * @property {(level: "medium" | "hard") => void} selectBluffLevel
 * @property {(difficulty: "easy" | "hard") => void} selectDifficulty
 * @property {() => void} editSongs
 * @property {(enabled: boolean) => void} [toggleDj]
 */

/**
 * @typedef {Object} Notice
 * A short message for the host.
 * @property {"info" | "error"} kind
 * @property {string} text
 */


/**
 * The picture of the QR code with the join link.
 * @param {{ link: string }} props
 */
function QrPicture(props) {
  const canvas = useRef(null);
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    drawQr(canvas.current, props.link);
    setFailed(canvas.current.hidden);
  }, [props.link]);
  return html`<div class="join-code"><canvas class="qr" ref=${canvas} role="img" aria-label="QR code with the join link"></canvas>
    ${failed && html`<p role="status">QR unavailable. Join with the code.</p>`}</div>`;
}

/** A host-only disclosure. Opening it never changes the game or the room lock.
 * @param {{ screen: HostScreen, site: string }} props
 */
function RoomQr({ screen, site }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const trigger = useRef(null);
  const close = () => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    if (!open) return;
    const outside = (event) => {
      if (!root.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event) => { if (event.key === "Escape") close(); };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  const { game, room, locked } = screen;
  const link = joinLink(site, room);
  const joining = !locked && canJoin(game);
  const hint = locked ? "Room locked. Returning players can reconnect."
    : game.stage === "playing" ? "New players can join between games."
    : joining ? "Scan with your phone or enter the code." : "Room full. Returning players can reconnect.";
  return html`
    <div class="room-qr" ref=${root}>
      <button type="button" class="tool qr-toggle" id="tool-qr" ref=${trigger}
        aria-expanded=${String(open)} aria-controls=${open ? "room-qr-panel" : null} onClick=${() => setOpen(!open)}>
        <${Icon} name="qr" />${open ? "Hide QR" : "Show QR"}
      </button>
      ${open && html`
        <section class="room-qr-panel" id="room-qr-panel" aria-label="Room QR code">
          <header>
            <h2>${joining ? "Scan to join" : "Scan to reconnect"}</h2>
            <button type="button" class="tool" aria-label="Close QR code" onClick=${close}><${Icon} name="cross" /></button>
          </header>
          <${QrPicture} link=${link} />
          <strong aria-hidden="true">${room}</strong>
          <span class="sr-only">Room code ${room.split("").join(" ")}</span>
          <a href=${link} target="_blank" rel="noopener">${shortAddress(site)}</a>
          <p>${hint}</p>
        </section>`}
    </div>`;
}

/**
 * Pick another game without closing the room or losing the seats.
 * @param {{ screen: HostScreen, selected: string, length: string, triviaLevel: string, bluffLevel: string,
 *   songs: ReturnType<typeof import("./music-setup.js").songDefaults>, starting: boolean, actions: RoomActions }} props
 */
function GamePicker({ screen, setup, actions }) {
  const { game } = screen;
  const playable = setup.selected === "mix" || playableModes({ seats: game.seats }, modes).some((mode) => mode.id === setup.selected);
  return html`<${Setup} settings=${setup} connected=${game.seats.filter((seat) => seat.connected).length}
    tone=${game.tone} canStart=${game.actions.start && playable} change=${(key, value) => actions.changeSettings({ key, value })}
    editSongs=${actions.editSongs} useCatalog=${actions.useCatalog} toggleDj=${actions.toggleDj} start=${actions.start} final=${game.stage === "final"}
    previous=${game.show?.cycles ? "mix" : game.show?.modes[game.show.index]?.id} />`;
}

/** @param {Parameters<typeof GamePicker>[0] & { site: string }} props */
function LobbyBody(props) {
  const { screen } = props;
  const local = /^(localhost|127\.|\[::1\])/.test(new URL(props.site).host);

  return html`
    <section class="lobby">
      <div class="lobby-join">
        <${QrPicture} link=${joinLink(props.site, screen.room)} />
        <ol class="lobby-steps">
          <li>
            <span class="step-number" aria-hidden="true">1</span>
            <div>
              <p class="step-label">Scan the QR code or open</p>
              <a class="lobby-address" href=${joinLink(props.site, screen.room)} target="_blank" rel="noopener">${shortAddress(props.site)}</a>
              ${local ? html`<p class="lobby-local">This address works only on this computer.</p>` : null}
            </div>
          </li>
          <li>
            <span class="step-number" aria-hidden="true">2</span>
            <div>
              <p class="step-label">Enter the code if prompted</p>
            </div>
          </li>
          <li class="lobby-code-row">
            <p class="lobby-code" aria-hidden="true"><${FitText} text=${screen.room} /></p>
            <span class="sr-only">Room code ${screen.room.split("").join(" ")}</span>
          </li>
        </ol>
      </div>
      <${GamePicker} ...${props} />
    </section>
  `;
}

/**
 * The time between two games of a show: the game that comes next.
 * @param {{ game: HostView, actions: RoomActions }} props
 */
function BetweenBody(props) {
  const { game, actions } = props;
  const next = game.next;
  return html`
    <section class="between">
      <p class="eyebrow">${game.show?.cycles && next && !next.ready ? "Waiting for players" : "Next game"}</p>
      <h2 class="between-title">${gameTitle(next) || "The last game is done"}</h2>
      <p class="between-line">
        ${next && !next.ready ? "This game needs " + next.minPlayers + " players or more." : "The scores so far are on the right."}
      </p>
      <div class="body-actions">
        <button type="button" class="btn btn-primary btn-big" disabled=${!game.actions.nextMode} onClick=${actions.nextMode}>
          ${game.show?.cycles ? "Continue mix" : "Start the next game"}
        </button>
        <button type="button" class="btn btn-big" disabled=${!game.actions.skipMode} onClick=${actions.skipMode}>${game.show?.cycles ? "Remove game from mix" : "Skip this game"}</button>
      </div>
    </section>
  `;
}

/**
 * The end of the show: the winner, and the buttons for a new game.
 * @param {Parameters<typeof GamePicker>[0]} props
 */
function FinalBody(props) {
  const game = props.screen.game;
  const winners = game.seats.filter((seat) => seat.rank === 1);
  const scored = game.seats.some((seat) => seat.score !== 0);
  const shown = winners.slice(0, 4);
  let title = "Nobody played";
  if (winners.length === 1) title = "The winner";
  else if (winners.length > 1) title = scored ? "A tie for first place" : "Nobody has points";

  return html`
    <section class="final">
      ${scored ? html`<${Celebration} />` : null}
      <div class="podium">
        ${scored ? html`<span class="prize-cup" aria-hidden="true"></span>` : null}
        <div>
          <p class="eyebrow">Final ranking</p>
          <h2 class="final-title" role="status">${title}<span class="sr-only"> ${winners.map((seat) => seat.name).join(", ")}</span></h2>
        </div>
        ${game.seats.length > 0 && html`<${Afterparty} seats=${game.seats} awards=${props.recap?.awards || []} />`}
      </div>
      <div class=${"winners" + (shown.length > 1 ? " is-tie" : "")}>
        ${shown.map((seat) => html`
          <div key=${seat.id} class="winner">
            <span class="winner-art"><${AvatarArt} id=${seat.avatar} /></span>
            <p class="winner-name"><${FitText} text=${seat.name} /></p>
            <p class="winner-score">${formatPoints(seat.score)} points</p>
          </div>`)}
        ${winners.length > shown.length ? html`<p class="winner-more">and ${winners.length - shown.length} more</p>` : null}
      </div>
      <${GamePicker} ...${props} />
    </section>
  `;
}

/**
 * The host tools: small buttons at the lower edge. They are always on the screen.
 * @param {{ screen: HostScreen, flagCount: number, manage: boolean, onManage: () => void, actions: RoomActions }} props
 */
function Tools(props) {
  const { screen, actions } = props;
  const game = screen.game;
  const playing = game.stage === "playing";
  const online = screen.links.length === 0 || screen.links.some((link) => link.state === "open");
  /**
   * @param {string} icon
   * @param {string} label
   * @param {() => void} onClick
   * @param {boolean} enabled
   * @param {string} [id]
   */
  const tool = (icon, label, onClick, enabled, id) => html`
    <button type="button" class="tool" id=${id || null} disabled=${!enabled} onClick=${onClick}>
      <${Icon} name=${icon} /><span>${label}</span>
    </button>
  `;
  return html`
    <div class="tools">
      <div class="tools-row" role="group" aria-label="Host tools">
        ${game.stage === "final" && html`<${ArmButton} class="tool" label="New room" sure="Close this room?" onConfirm=${actions.closeRoom} />`}
        ${playing
          ? html`
            ${game.paused
              ? tool("play", "Continue", actions.resume, game.actions.resume, "tool-pause")
              : tool("pause", "Pause", actions.pause, game.actions.pause, "tool-pause")}
            ${tool("skip", "Skip", actions.skipQuestion, game.actions.skipQuestion, "tool-skip")}
            ${tool("flag", "Flag", actions.flagItem, game.actions.flagItem, "tool-flag")}
            <${ArmButton} class="tool" icon="next" label="Skip game" sure="Really skip?" disabled=${!game.actions.skipMode}
              onConfirm=${actions.skipMode} />
            <${ArmButton} class="tool" icon="stop" label="End show" sure="Really end?" onConfirm=${actions.endShow} />
            <button type="button" class="tool" aria-pressed=${props.manage ? "true" : "false"} onClick=${props.onManage}>
              <${Icon} name="players" /><span>Players</span>
            </button>`
          : html`
            <button type="button" class="tool" id="tool-lock" aria-pressed=${screen.locked ? "true" : "false"}
              onClick=${() => actions.lock(!screen.locked)}>
              <${Icon} name=${screen.locked ? "lock" : "unlock"} /><span>${screen.locked ? "Room is locked" : "Lock the room"}</span>
            </button>
            ${game.stage === "between" ? html`<${ArmButton} class="tool" icon="stop" label="End show" sure="Really end?" onConfirm=${actions.endShow} />` : null}
            <${ArmButton} class="tool" icon="door" label="Close the room" sure="Close the room?" onConfirm=${actions.closeRoom} />`}
        <button type="button" class="tool" id="tool-voice" onClick=${actions.toggleVoice}>
          ${actions.voiceEnabled() ? "Mute voice" : "Enable voice"}
        </button>
        <button type="button" class="tool" id="tool-save-flags" disabled=${props.flagCount === 0} onClick=${actions.saveFlags}>
          <${Icon} name="save" /><span>Save flags (${props.flagCount})</span>
        </button>
      </div>
      ${online
        ? playing ? null : html`<p class="tools-state">Room online \u00b7 Build ${BUILD_ID}</p>`
        : html`<p class="tools-state is-down" role="status">The room connects again.</p>`}
    </div>
  `;
}

/**
 * The cover of a paused game, with the button to continue.
 * @param {{ screen: HostScreen, site: string, reloaded: boolean, actions: RoomActions }} props
 */
function PauseCover(props) {
  const { screen, actions } = props;
  const game = screen.game;
  const button = useRef(/** @type {HTMLButtonElement | null} */ (null));
  // The focus goes to the button immediately, so the Enter key continues the game.
  useLayoutEffect(() => {
    if (button.current) button.current.focus();
  }, []);
  const here = game.seats.filter((seat) => seat.connected).length;
  const lobby = props.reloaded && game.stage === "lobby";
  return html`
    <div class="cover" role="dialog" aria-modal="true" aria-labelledby="cover-title">
      <div class="cover-card">
        <p class="eyebrow">${lobby ? "Room restored" : props.reloaded ? "The game is saved" : "Paused"}</p>
        <h2 id="cover-title" class="cover-title">${lobby ? "Return to the lobby" : props.reloaded ? "Continue where you stopped" : "The game is paused"}</h2>
        <p class="cover-line">
          ${props.reloaded
            ? (lobby ? "No active round was saved. " : "This page loaded again. ")
              + "Phones reconnect automatically. " + here + " of "
              + plural(game.seats.length, "player", "players") + " " + (here === 1 ? "is" : "are") + " back."
            : "The timer stands still. The phones show \"Paused\"."}
        </p>
        <div class="body-actions">
          <button type="button" class="btn btn-primary btn-big" id="resume-game" ref=${button} disabled=${!game.actions.resume}
            onClick=${actions.resume}>${lobby ? "Open lobby" : props.reloaded ? "Continue the game" : "Continue"}</button>
          <button type="button" class="btn btn-big" onClick=${actions.sound}>Sound & music</button>
          <${RoomQr} screen=${screen} site=${props.site} />
          ${game.stage === "playing" || game.stage === "between"
            ? html`<${ArmButton} class="btn btn-big" label="End the show" sure="End the show now?" onConfirm=${actions.endShow} />`
            : null}
        </div>
      </div>
    </div>
  `;
}

/**
 * The screen of an open room.
 * @param {Object} props
 * @param {HostScreen} props.screen
 * @param {string} props.site        The address of the start page of the site, for the join link.
 * @param {string} props.selected    The id of the game that the lobby has selected.
 * @param {string} props.length      The length the host selected.
 * @param {string} props.triviaLevel
 * @param {string} props.bluffLevel
 * @param {ReturnType<typeof import("./music-setup.js").songDefaults>} props.songs
 * @param {boolean} props.starting   True while the questions load.
 * @param {boolean} props.reloaded   True when the room came from a reload and the host has not continued yet.
 * @param {Notice | null} props.notice
 * @param {number} props.flagCount
 * @param {RoomActions} props.actions
 */
export function Room(props) {
  const { screen, actions } = props;
  const game = screen.game;
  const [manage, setManage] = useState(false);
  const heading = useRef(null);
  useLayoutEffect(() => {
    if (game.stage !== "playing") return;
    const list = heading.current?.closest(".room")?.querySelector(".bluff-options, .options, .ob-choices");
    if (!list) return;
    const labels = list.querySelectorAll(".bluff-options bdi, .option-text, .ob-choice-text");
    function fit() {
      for (const label of labels) label.style.removeProperty("font-size");
      if (!matchMedia("(min-width: 64em) and (min-height: 38.75em)").matches) return;
      const unit = Math.max(Math.min(innerWidth / 100, innerHeight / 56.25), 12);
      const spacious = list.matches('.bluff-options[data-compact="false"]');
      const boxes = [...list.children, ...list.querySelectorAll(".ob-choice-body")];
      const lies = Array.from(list.querySelectorAll(".bluff-options bdi"));
      // Allow space for glyphs which extend a little past the line box in WebKit.
      fitAnswers(labels, 1.18 * unit, (spacious ? 2.45 : 2.15) * unit,
        () => boxes.every(box => box.scrollHeight <= box.clientHeight + 1)
          && lies.every(label => label.offsetHeight <= label.parentElement.clientHeight - 5));
    }
    fit();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(fit);
    observer.observe(list);
    return () => observer.disconnect();
  }, [game.stage, game.phaseId, game.paused]);
  useLayoutEffect(() => {
    if (game.stage !== "playing") setManage(false);
    if (game.paused) return;
    heading.current?.focus({ preventScroll: true });
    const frame = requestAnimationFrame(() => window.scrollTo(0, 0));
    return () => cancelAnimationFrame(frame);
  }, [game.stage, game.paused]);
  const phase = game.phase ? game.phase.name : "";
  const hasChoices = game.stage === "playing" && ["rapid-fire", "music-year"].includes(game.mode?.id);
  const isBluff = game.stage === "playing" && game.mode?.id === "bluff";
  const showManage = game.stage !== "playing" || manage;

  let title = "Join the game";
  let sub = screen.locked ? "The room is locked. No new player can join." : "Each player joins with a phone.";
  if (game.stage === "lobby" && props.host?.name) title = props.host.name + "\u2019s room";
  if (game.stage === "playing" && game.mode) {
    title = gameTitle(game.mode);
    sub = hasChoices ? rapidFireProgress(game) : "";
    if (game.mode.id === "open-book") sub = openBookProgress(game);
    if (game.mode.id === "draw") sub = fineLineProgress(game);
    if (isBluff) {
      const view = game.mode.view;
      sub = view.number ? "Prompt " + view.number + " of " + view.count : plural(view.count, "prompt", "prompts");
    }
    if (game.show?.cycles) {
      const { round, rounds } = game.show;
      const name = nextTitle(game.show);
      sub = "Mix " + round + "/" + rounds + (name ? " \u00b7 Up next " + name : " \u00b7 Last turn");
    }
  } else if (game.stage === "between") {
    const waiting = game.next && !game.next.ready;
    title = game.show?.cycles ? waiting ? "Mix paused" : "Mix on hold" : "Scores so far";
    sub = game.show?.cycles ? waiting ? "Waiting for players." : "Select Continue mix."
      : game.show ? "Game " + (game.show.index + 1) + " of " + game.show.modes.length + " is done." : "";
  } else if (game.stage === "final") {
    title = "Game over";
    sub = "Final standings";
  }

  let body;
  if (game.stage === "lobby") body = html`<${LobbyBody} ...${props} />`;
  else if (game.stage === "between") body = html`<${BetweenBody} game=${game} actions=${actions} />`;
  else if (game.stage === "final") body = html`<${FinalBody} ...${props} />`;
  else if (hasChoices) body = html`<${RapidFireBody} game=${game} />`;
  else if (game.mode?.id === "open-book") body = html`<${OpenBookBody} game=${game} />`;
  else if (game.mode?.id === "draw") body = html`<${FineLineBody} game=${game} />`;
  else if (isBluff) body = html`<${BluffBody} game=${game} />`;
  else body = html`<section class="between"><h2 class="between-title">This game has no screen yet.</h2></section>`;

  return html`
    <div class="room" data-stage=${game.stage} data-phase=${phase} data-paused=${game.paused ? "true" : "false"}
      data-mode=${game.mode ? game.mode.id : ""}>
      <div class="room-grid" inert=${game.paused}>
        <header class="room-head">
          <div class="room-title">
            <h1 ref=${heading} tabindex="-1">${game.stage === "lobby" && props.host?.name && html`<span class="host-badge"><${AvatarArt} id=${props.host.avatar} /></span>`}${game.stage === "playing" ? html`<${FitText} text=${title} />` : title}</h1>
            <p class="room-sub" data-mix-round=${game.show?.cycles ? game.show.round : null}>${sub}</p>
          </div>
          <div class="room-meta">
            ${!game.paused && html`<${RoomQr} key=${game.stage} screen=${screen} site=${props.site} />`}
            <button type="button" class="tool sound-open" id="tool-sound" onClick=${actions.sound}>Sound & music</button>
            ${screen.locked ? html`<span class="chip chip-lock"><${Icon} name="lock" />Locked</span>` : null}
            <${RatingBadge} tone=${game.tone} />
            ${game.stage === "lobby"
              ? null
              : html`<p class="room-code"><span class="room-code-label">Room</span> <strong>${screen.room}</strong></p>`}
          </div>
        </header>
        <main class="room-main">${body}</main>
        <aside class="room-board">
          <${Board} game=${game} marks=${hasChoices ? rapidFireMarks(game) : game.mode?.id === "open-book" ? openBookMarks(game)
            : game.mode?.id === "draw" ? fineLineMarks(game)
            : isBluff ? bluffMarks(game) : {}} notes=${hasChoices ? rapidFireNotes(game) : {}}
            manage=${showManage} onLead=${actions.setLead} onKick=${actions.kick} />
        </aside>
        <footer class="room-tools">
          <${Tools} screen=${screen} flagCount=${props.flagCount} manage=${manage} onManage=${() => setManage(!manage)} actions=${actions} />
        </footer>
        <div class="event-caption" role="status">${props.caption}</div>
        <div class="notice-slot">
          ${props.notice
            ? html`
              <div class=${"notice is-" + props.notice.kind} role=${props.notice.kind === "error" ? "alert" : "status"}>
                <p>${props.notice.text}</p>
                <button type="button" class="btn notice-ok" onClick=${actions.dismissNotice}>OK</button>
              </div>`
            : null}
        </div>
      </div>
      <${ShowMotion} game=${game} />
      ${game.paused ? html`<${PauseCover} screen=${screen} site=${props.site} reloaded=${props.reloaded} actions=${actions} />` : null}
    </div>
  `;
}
