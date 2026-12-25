// The board of the host screen: the list of the seats with the avatar, the name, the score and
// the state of each seat. The board is on the screen in the lobby, in each phase and at the end,
// always at the same place.

import { AvatarArt } from "../ui/avatar-art.js";
import { formatPoints, plural } from "../ui/format.js";
import { Icon } from "../ui/icons.js";
import { html } from "../ui/lib.js";
import { ArmButton, FitText } from "../ui/parts.js";

/** @typedef {import("../game/types.js").HostView} HostView */

/** The number of seats of a full room. The board always has room for this number. */
const SLOTS = 10;

/**
 * @typedef {Object} SeatMark
 * The mark of a seat in the current phase, for example "has answered" or the points of an answer.
 * @property {"wait" | "done" | "good" | "bad" | "none" | "up" | "down"} kind
 * @property {string} [text]  A short text next to the icon, for example "+850".
 * @property {string} label   The meaning of the mark in words, for a screen reader.
 */

/** The icon of each kind of mark. @type {Object<string, string>} */
const MARK_ICONS = { wait: "dots", done: "check", good: "check", bad: "cross", none: "minus" };

/**
 * Gives the position of each seat on the board. In the lobby, the seats are in the order in
 * which they joined. In a game, the seat with the most points is first.
 * @param {HostView} game
 * @returns {Object<string, number>} The position by seat id, from 0.
 */
export function boardOrder(game) {
  const seats = game.seats.map((seat, index) => ({ seat, index }));
  if (game.stage !== "lobby") seats.sort((a, b) => b.seat.score - a.seat.score || a.index - b.index);
  /** @type {Object<string, number>} */
  const order = {};
  seats.forEach((entry, position) => {
    order[entry.seat.id] = position;
  });
  return order;
}

/**
 * The board with all seats.
 * @param {Object} props
 * @param {HostView} props.game
 * @param {Object<string, SeatMark>} [props.marks]   The mark of each seat in the current phase.
 * @param {Object<string, string>} [props.notes]     A short note for a seat, for example "3 in a row".
 * @param {boolean} props.manage                     Show the controls to make a seat the lead and to remove a seat.
 * @param {(seatId: string) => void} props.onLead
 * @param {(seatId: string) => void} props.onKick
 */
export function Board(props) {
  const { game } = props;
  const order = boardOrder(game);
  const inGame = game.stage !== "lobby";
  const marks = props.marks || {};
  const notes = props.notes || {};
  const connected = game.seats.filter((seat) => seat.connected).length;
  const empty = inGame ? 0 : Math.max(0, SLOTS - game.seats.length);

  return html`
    <section class="board" aria-label="Players">
      <header class="board-head">
        <h2>Players</h2>
        <span class="board-count">${game.seats.length === connected
          ? game.seats.length + " of " + SLOTS
          : connected + " of " + plural(game.seats.length, "player", "players") + " here"}</span>
      </header>
      <ol class="board-list">
        ${game.seats.map((seat) => {
          const mark = marks[seat.id];
          const isLead = seat.id === game.leadId;
          const name = "seat" + (seat.connected ? "" : " is-away") + (mark ? " has-" + mark.kind : "");
          return html`
            <li key=${seat.id} class=${name} style=${{ "--row": order[seat.id] }} data-seat=${seat.id}>
              ${inGame ? html`<span class="seat-rank"><span class="sr-only">Place </span>${seat.rank}</span>` : null}
              <span class="seat-art"><${AvatarArt} id=${seat.avatar} /></span>
              <span class="seat-name"><${FitText} text=${seat.name} /></span>
              <span class="seat-line">
                ${inGame ? html`<span class="seat-score">${formatPoints(seat.score)}<span class="sr-only"> points</span></span>` : null}
                ${isLead ? html`<span class="chip chip-lead"><${Icon} name="lead" />Lead</span>` : null}
                ${seat.connected
                  ? !inGame && !isLead ? html`<span class="seat-state">Ready</span>` : null
                  : html`<span class="chip chip-away"><${Icon} name="away" />Away</span>`}
                ${notes[seat.id] ? html`<span class="seat-note">${notes[seat.id]}</span>` : null}
              </span>
              ${props.manage
                ? html`
                  <span class="seat-tools">
                    <button type="button" class="seat-tool" disabled=${isLead} title="Make the lead"
                      aria-label=${"Make " + seat.name + " the lead"} onClick=${() => props.onLead(seat.id)}>
                      <${Icon} name="lead" />
                    </button>
                    <${ArmButton} class="seat-tool seat-kick" icon="cross" label=${html`<span class="sr-only">Remove ${seat.name}</span>`}
                      sure="Remove?" onConfirm=${() => props.onKick(seat.id)} />
                  </span>`
                : mark
                  ? html`
                    <span class="seat-mark">
                      ${MARK_ICONS[mark.kind] ? html`<span class="mark-icon"><${Icon} name=${MARK_ICONS[mark.kind]} /></span>` : null}
                      ${mark.text ? html`<span class="mark-text" aria-hidden="true">${mark.text}</span>` : null}
                      <span class="sr-only">${mark.label}</span>
                    </span>`
                  : null}
            </li>`;
        })}
        ${Array.from({ length: empty }, (unused, index) => html`
          <li key=${"empty-" + index} class="seat is-empty" style=${{ "--row": game.seats.length + index }} aria-hidden="true">
            ${index === 0 ? html`<span class="seat-open">${game.seats.length === 0 ? "Waiting for the first player" : "Open seat"}</span>` : null}
          </li>`)}
      </ol>
    </section>
  `;
}
