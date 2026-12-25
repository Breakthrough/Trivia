// The host screen of an open room: the lobby, the game, the end of the game, the host tools and
// the pause. The layout has the same parts in all stages, so nothing moves when a phase changes.

import { modeTitle, playableModes } from "../game/engine.js";
import { modes } from "../game/modes/index.js";
import { BUILD_ID } from "../shared/build.js";
import { AvatarArt } from "../ui/avatar-art.js";
import { formatPoints, joinLink, plural, shortAddress } from "../ui/format.js";
import { Icon } from "../ui/icons.js";
import { html, useLayoutEffect, useMemo, useRef, useState } from "../ui/lib.js";
import { ArmButton, FitText, RatingBadge } from "../ui/parts.js";
import { Board } from "./board.js";
import { makeQrCode, qrPath } from "./qr.js";
import { RapidFireBody, rapidFireMarks, rapidFireNotes, rapidFireProgress } from "./rapid-fire-view.js";

/** @typedef {import("../game/types.js").HostView} HostView */
/** @typedef {import("../net/session-types.js").HostScreen} HostScreen */

/**
 * @typedef {Object} RoomActions
 * What the host can do on the screen of a room. main.js makes these functions.
 * @property {() => void} start
 * @property {() => void} pause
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
 */

/**
 * @typedef {Object} Notice
 * A short message for the host.
 * @property {"info" | "error"} kind
 * @property {string} text
 */

/** One line for each game that the lobby can offer. @type {Object<string, string>} */
const MODE_LINES = {
  "rapid-fire": "Answer fast for more points, and spin the bonus wheel.",
};

/**
 * The picture of the QR code with the join link.
 * @param {{ link: string }} props
 */
function QrPicture(props) {
  const picture = useMemo(() => {
    try {
      return qrPath(makeQrCode(props.link));
    } catch (error) {
      return null;
    }
  }, [props.link]);
  if (!picture) return html`<div class="qr is-missing">The link is too long for a code.</div>`;
  return html`
    <svg class="qr" viewBox=${"0 0 " + picture.size + " " + picture.size} role="img" aria-label="QR code with the join link"
      shape-rendering="crispEdges">
      <rect width=${picture.size} height=${picture.size} fill="#ffffff" />
      <path d=${picture.path} fill="#0b0f17" />
    </svg>
  `;
}

/**
 * The lobby: how to join, the room code, the games and the start button.
 * @param {{ screen: HostScreen, site: string, selected: string, starting: boolean, actions: RoomActions }} props
 */
function LobbyBody(props) {
  const { screen, actions } = props;
  const game = screen.game;
  const playable = playableModes(/** @type {any} */ ({ seats: game.seats }), modes).map((module) => module.id);
  const canStart = game.actions.start && playable.includes(props.selected) && !props.starting;
  const local = /^(localhost|127\.|\[::1\])/.test(new URL(props.site).host);
  const selected = modes.find((module) => module.id === props.selected);

  let hint = "All players are in? Then start the game.";
  if (props.starting) hint = "The questions load.";
  else if (!canStart && selected) hint = modeTitle(selected, game.tone) + " needs " + Math.max(2, selected.minPlayers) + " players or more.";

  return html`
    <section class="lobby">
      <div class="lobby-join">
        <${QrPicture} link=${joinLink(props.site, screen.room)} />
        <ol class="lobby-steps">
          <li>
            <span class="step-number" aria-hidden="true">1</span>
            <div>
              <p class="step-label">Scan the code with a phone, or open</p>
              <p class="lobby-address">${shortAddress(props.site)}</p>
              ${local ? html`<p class="lobby-local">This address works only on this computer.</p>` : null}
            </div>
          </li>
          <li>
            <span class="step-number" aria-hidden="true">2</span>
            <div>
              <p class="step-label">Enter the room code</p>
            </div>
          </li>
          <li class="lobby-code-row">
            <p class="lobby-code" aria-label=${"Room code " + screen.room.split("").join(" ")}><${FitText} text=${screen.room} /></p>
          </li>
        </ol>
      </div>
      <div class="lobby-start">
        <fieldset class="games">
          <legend class="eyebrow">Game</legend>
          ${modes.map((module) => {
            const ready = playable.includes(module.id);
            return html`
              <label key=${module.id} class=${"game-card" + (ready ? "" : " is-off")}>
                <input type="radio" name="game" value=${module.id} checked=${props.selected === module.id} disabled=${!ready}
                  onChange=${() => actions.selectMode(module.id)} />
                <span class="game-text">
                  <span class="game-title">${modeTitle(module, game.tone)}</span>
                  <span class="game-line">${MODE_LINES[module.id] || ""}</span>
                </span>
                <span class="game-need">${Math.max(2, module.minPlayers)} to 10 players</span>
              </label>`;
          })}
        </fieldset>
        <div class="lobby-go">
          <button type="button" class="btn btn-primary btn-big" id="start-game" disabled=${!canStart} onClick=${actions.start}>
            Start the game
          </button>
          <p class="lobby-hint" role="status">${hint}</p>
        </div>
      </div>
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
      <p class="eyebrow">Next game</p>
      <h2 class="between-title">${next ? next.title : "The last game is done"}</h2>
      <p class="between-line">
        ${next && !next.ready ? "This game needs " + next.minPlayers + " players or more." : "The scores so far are on the right."}
      </p>
      <div class="body-actions">
        <button type="button" class="btn btn-primary btn-big" disabled=${!game.actions.nextMode} onClick=${actions.nextMode}>
          Start the next game
        </button>
        <button type="button" class="btn btn-big" disabled=${!game.actions.skipMode} onClick=${actions.skipMode}>Skip this game</button>
      </div>
    </section>
  `;
}

/**
 * The end of the show: the winner, and the buttons for a new game.
 * @param {{ game: HostView, starting: boolean, actions: RoomActions }} props
 */
function FinalBody(props) {
  const { game, actions } = props;
  const winners = game.seats.filter((seat) => seat.rank === 1);
  const scored = winners.length > 0 && winners[0].score > 0;
  const shown = winners.slice(0, 4);
  let title = "Nobody played";
  if (winners.length === 1) title = "The winner";
  else if (winners.length > 1) title = scored ? "A tie for first place" : "Nobody has points";

  return html`
    <section class="final">
      <p class="eyebrow">Final ranking</p>
      <h2 class="final-title">${title}</h2>
      <div class=${"winners" + (shown.length > 1 ? " is-tie" : "")}>
        ${shown.map((seat) => html`
          <div key=${seat.id} class="winner">
            <span class="winner-art"><${AvatarArt} id=${seat.avatar} /></span>
            <p class="winner-name"><${FitText} text=${seat.name} /></p>
            <p class="winner-score">${formatPoints(seat.score)} points</p>
          </div>`)}
        ${winners.length > shown.length ? html`<p class="winner-more">and ${winners.length - shown.length} more</p>` : null}
      </div>
      <div class="body-actions">
        <button type="button" class="btn btn-primary btn-big" id="play-again" disabled=${!game.actions.start || props.starting}
          onClick=${actions.start}>Play again</button>
        <${ArmButton} class="btn btn-big" label="New room" sure="Close this room?" onConfirm=${actions.closeRoom} />
      </div>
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
        ${playing
          ? html`
            ${game.paused
              ? tool("play", "Continue", actions.resume, game.actions.resume, "tool-pause")
              : tool("pause", "Pause", actions.pause, game.actions.pause, "tool-pause")}
            ${tool("skip", "Skip question", actions.skipQuestion, game.actions.skipQuestion, "tool-skip")}
            ${tool("flag", "Flag question", actions.flagItem, game.actions.flagItem, "tool-flag")}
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
        <button type="button" class="tool" id="tool-save-flags" disabled=${props.flagCount === 0} onClick=${actions.saveFlags}>
          <${Icon} name="save" /><span>Save flagged questions (${props.flagCount})</span>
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
 * @param {{ screen: HostScreen, reloaded: boolean, actions: RoomActions }} props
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
  return html`
    <div class="cover" role="dialog" aria-modal="true" aria-labelledby="cover-title">
      <div class="cover-card">
        <p class="eyebrow">${props.reloaded ? "The game is saved" : "Paused"}</p>
        <h2 id="cover-title" class="cover-title">${props.reloaded ? "Continue where you stopped" : "The game is paused"}</h2>
        <p class="cover-line">
          ${props.reloaded
            ? "This page loaded again. The phones connect again by themselves: " + here + " of "
              + plural(game.seats.length, "player", "players") + " " + (here === 1 ? "is" : "are") + " back."
            : "The timer stands still. The phones show \"Paused\"."}
        </p>
        <div class="body-actions">
          <button type="button" class="btn btn-primary btn-big" id="resume-game" ref=${button} disabled=${!game.actions.resume}
            onClick=${actions.resume}>${props.reloaded ? "Continue the game" : "Continue"}</button>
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
  const phase = game.phase ? game.phase.name : "";
  const isRapidFire = game.stage === "playing" && game.mode !== null && game.mode.id === "rapid-fire";
  const showManage = game.stage !== "playing" || manage;

  let title = "Join the game";
  let sub = screen.locked ? "The room is locked. No new player can join." : "Each player joins with a phone.";
  if (game.stage === "playing" && game.mode) {
    title = game.mode.title;
    sub = isRapidFire ? rapidFireProgress(game) : "";
  } else if (game.stage === "between") {
    title = "Scores so far";
    sub = game.show ? "Game " + (game.show.index + 1) + " of " + game.show.modes.length + " is done." : "";
  } else if (game.stage === "final") {
    title = "Game over";
    sub = "Thank you for the game!";
  }

  let body;
  if (game.stage === "lobby") body = html`<${LobbyBody} screen=${screen} site=${props.site} selected=${props.selected} starting=${props.starting} actions=${actions} />`;
  else if (game.stage === "between") body = html`<${BetweenBody} game=${game} actions=${actions} />`;
  else if (game.stage === "final") body = html`<${FinalBody} game=${game} starting=${props.starting} actions=${actions} />`;
  else if (isRapidFire) body = html`<${RapidFireBody} game=${game} />`;
  else body = html`<section class="between"><h2 class="between-title">This game has no screen yet.</h2></section>`;

  return html`
    <div class="room" data-stage=${game.stage} data-phase=${phase} data-paused=${game.paused ? "true" : "false"}
      data-mode=${game.mode ? game.mode.id : ""}>
      <div class="room-grid" inert=${game.paused}>
        <header class="room-head">
          <div class="room-title">
            <h1>${title}</h1>
            <p class="room-sub">${sub}</p>
          </div>
          <div class="room-meta">
            ${screen.locked ? html`<span class="chip chip-lock"><${Icon} name="lock" />Locked</span>` : null}
            <${RatingBadge} tone=${game.tone} />
            ${game.stage === "lobby"
              ? null
              : html`<p class="room-code"><span class="room-code-label">Room</span> <strong>${screen.room}</strong></p>`}
          </div>
        </header>
        <main class="room-main">${body}</main>
        <aside class="room-board">
          <${Board} game=${game} marks=${isRapidFire ? rapidFireMarks(game) : {}} notes=${isRapidFire ? rapidFireNotes(game) : {}}
            manage=${showManage} onLead=${actions.setLead} onKick=${actions.kick} />
        </aside>
        <footer class="room-tools">
          <${Tools} screen=${screen} flagCount=${props.flagCount} manage=${manage} onManage=${() => setManage(!manage)} actions=${actions} />
        </footer>
        <div class="notice-slot" aria-live="polite">
          ${props.notice
            ? html`
              <div class=${"notice is-" + props.notice.kind} role=${props.notice.kind === "error" ? "alert" : "status"}>
                <p>${props.notice.text}</p>
                <button type="button" class="btn notice-ok" onClick=${actions.dismissNotice}>OK</button>
              </div>`
            : null}
        </div>
      </div>
      ${game.paused ? html`<${PauseCover} screen=${screen} reloaded=${props.reloaded} actions=${actions} />` : null}
    </div>
  `;
}
