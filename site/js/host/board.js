// The board of the host screen: the list of the seats with the avatar, the name, the score and
// the state of each seat. The board is on the screen in the lobby, in each phase and at the end,
// always at the same place.

import { AvatarArt } from "../ui/avatar-art.js";
import { formatPoints, plural } from "../ui/format.js";
import { Icon } from "../ui/icons.js";
import { html, useEffect, useLayoutEffect, useRef, useState } from "../ui/lib.js";
import { ArmButton, FitText, wantsLessMotion } from "../ui/parts.js";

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
 * Finds the list item element for a seat id inside the board list.
 * @param {HTMLElement | null} list
 * @param {string} seatId
 * @returns {HTMLElement | null}
 */
function findSeatRow(list, seatId) {
  if (!list) return null;
  for (const child of list.children) {
    if (child instanceof HTMLElement && child.dataset.seat === seatId) return child;
  }
  return null;
}

/**
 * Moves focus to the best control on a seat row, or returns false if none is available.
 * @param {HTMLElement | null} row
 * @param {"lead" | "kick"} prefer
 * @returns {boolean}
 */
function focusSeatTool(row, prefer) {
  if (!row) return false;
  const first = prefer === "kick" ? ".seat-kick" : ".seat-lead";
  const second = prefer === "kick" ? ".seat-lead" : ".seat-kick";
  const target = row.querySelector(first) || row.querySelector(second) || row.querySelector(".seat-tool");
  if (target instanceof HTMLElement && !target.hasAttribute("disabled")) {
    target.focus({ preventScroll: true });
    return true;
  }
  return false;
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
  const orderedSeats = [...game.seats].sort((a, b) => order[a.id] - order[b.id]);
  const orderKey = orderedSeats.map((seat) => seat.id).join("\n");
  const inGame = game.stage !== "lobby";
  const marks = props.marks || {};
  const notes = props.notes || {};
  const connected = game.seats.filter((seat) => seat.connected).length;
  const empty = inGame ? 0 : Math.max(0, SLOTS - game.seats.length);

  const listRef = useRef(/** @type {HTMLOListElement | null} */ (null));
  const headingRef = useRef(/** @type {HTMLHeadingElement | null} */ (null));
  const prevOrderRef = useRef(/** @type {Object<string, number>} */ ({}));
  const prevRectsRef = useRef(/** @type {Map<string, number>} */ (new Map()));
  const prevListBoxRef = useRef(/** @type {{ top: number, height: number } | null} */ (null));
  const animsRef = useRef(/** @type {Map<string, Animation>} */ (new Map()));
  const focusSnapRef = useRef(/** @type {{ seatId: string, tool: "lead" | "kick", index: number } | null} */ (null));
  const pendingRef = useRef(/** @type {{ kind: "kick" | "lead", seatId: string, name: string, index: number } | null} */ (null));
  const [status, setStatus] = useState("");

  // Snapshot the focused seat control before Preact mutates or reorders the DOM.
  const active = typeof document !== "undefined" ? document.activeElement : null;
  if (listRef.current && active instanceof HTMLElement && listRef.current.contains(active)) {
    const row = active.closest("[data-seat]");
    if (row instanceof HTMLElement && row.dataset.seat) {
      const prevIndex = prevOrderRef.current[row.dataset.seat];
      focusSnapRef.current = {
        seatId: row.dataset.seat,
        tool: active.classList.contains("seat-kick") ? "kick" : "lead",
        index: typeof prevIndex === "number" ? prevIndex : 0,
      };
    }
  } else if (active instanceof HTMLElement && active !== document.body && active !== document.documentElement) {
    focusSnapRef.current = null;
    pendingRef.current = null;
  } else if (!pendingRef.current) {
    focusSnapRef.current = null;
  }

  // Maintain focus across seat removal, lead transfer, and live rank reordering.
  useLayoutEffect(() => {
    const list = listRef.current;
    const currentActive = typeof document !== "undefined" ? document.activeElement : null;
    const lostFocus = !currentActive || currentActive === document.body || currentActive === document.documentElement;
    const pending = pendingRef.current;
    const snap = focusSnapRef.current;

    if (pending && pending.kind === "kick" && !orderedSeats.some((seat) => seat.id === pending.seatId)) {
      pendingRef.current = null;
      focusSnapRef.current = null;
      setStatus("Removed " + pending.name + ".");
      if (lostFocus || (list && currentActive instanceof Node && list.contains(currentActive))) {
        const nextSeat = orderedSeats[Math.min(pending.index, orderedSeats.length - 1)];
        const moved = nextSeat && props.manage && focusSeatTool(findSeatRow(list, nextSeat.id), "kick");
        if (!moved && headingRef.current) headingRef.current.focus({ preventScroll: true });
      }
      return;
    }

    if (pending && pending.kind === "lead" && game.leadId === pending.seatId) {
      pendingRef.current = null;
      setStatus(pending.name + " is now the lead.");
      if (lostFocus && props.manage) {
        focusSeatTool(findSeatRow(list, pending.seatId), "lead");
      }
      return;
    }

    if (snap && lostFocus) {
      if (props.manage && orderedSeats.some((seat) => seat.id === snap.seatId)) {
        focusSeatTool(findSeatRow(list, snap.seatId), snap.tool);
      } else if (props.manage && orderedSeats.length > 0) {
        const nextSeat = orderedSeats[Math.min(snap.index, orderedSeats.length - 1)];
        if (!focusSeatTool(findSeatRow(list, nextSeat.id), snap.tool) && headingRef.current) {
          headingRef.current.focus({ preventScroll: true });
        }
      } else if (headingRef.current) {
        headingRef.current.focus({ preventScroll: true });
      }
      focusSnapRef.current = null;
    }
  }, [orderKey, props.manage, game.leadId]);

  // Preserve smooth rank movement via FLIP when DOM order changes and motion is allowed.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    for (const anim of animsRef.current.values()) anim.cancel();
    animsRef.current.clear();

    const listBox = list.getBoundingClientRect();
    /** @type {Map<string, number>} */
    const nextRects = new Map();
    /** @type {HTMLElement[]} */
    const rows = [];
    for (const child of list.children) {
      if (child instanceof HTMLElement && child.dataset.seat) {
        rows.push(child);
        nextRects.set(child.dataset.seat, child.getBoundingClientRect().top);
      }
    }

    const prevOrder = prevOrderRef.current;
    const prevRects = prevRectsRef.current;
    const prevListBox = prevListBoxRef.current;
    if (!wantsLessMotion() && prevRects.size > 0) {
      const sameBox = Boolean(
        prevListBox
        && Math.abs(listBox.height - prevListBox.height) < 2
        && Math.abs(listBox.top - prevListBox.top) < 2
      );
      const gap = parseFloat(getComputedStyle(list).rowGap) || 0;
      for (const row of rows) {
        const id = row.dataset.seat;
        if (!id) continue;
        const prevRow = prevOrder[id];
        const nextRow = order[id];
        if (prevRow === undefined || prevRow === nextRow) continue;
        const nextTop = nextRects.get(id);
        const prevTop = prevRects.get(id);
        const dy = sameBox && prevTop !== undefined && nextTop !== undefined
          ? prevTop - nextTop
          : (prevRow - nextRow) * (row.getBoundingClientRect().height + gap);
        if (Math.abs(dy) >= 1 && typeof row.animate === "function") {
          const anim = row.animate(
            [{ transform: "translateY(" + dy + "px)" }, { transform: "translateY(0)" }],
            { duration: 420, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" }
          );
          animsRef.current.set(id, anim);
          anim.onfinish = anim.oncancel = () => {
            if (animsRef.current.get(id) === anim) animsRef.current.delete(id);
          };
        }
      }
    }

    prevOrderRef.current = order;
    prevRectsRef.current = nextRects;
    prevListBoxRef.current = { top: listBox.top, height: listBox.height };
  }, [orderKey]);

  useEffect(() => () => {
    for (const anim of animsRef.current.values()) anim.cancel();
    animsRef.current.clear();
  }, []);

  const handleLead = (seat, position) => {
    if (seat.id === game.leadId) return;
    pendingRef.current = { kind: "lead", seatId: seat.id, name: seat.name, index: position };
    props.onLead(seat.id);
  };

  const handleKick = (seat, position) => {
    pendingRef.current = { kind: "kick", seatId: seat.id, name: seat.name, index: position };
    props.onKick(seat.id);
  };

  return html`
    <section class="board" aria-label="Players">
      <header class="board-head">
        <h2 ref=${headingRef} tabIndex="-1">Players</h2>
        <span class="board-count">${game.seats.length === connected
          ? game.seats.length + " of " + SLOTS
          : connected + " of " + plural(game.seats.length, "player", "players") + " here"}</span>
      </header>
      <ol class="board-list" ref=${listRef}>
        ${orderedSeats.map((seat, position) => {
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
                    <button type="button" class="seat-tool seat-lead" aria-disabled=${isLead ? "true" : null}
                      title=${isLead ? "Current lead" : "Make " + seat.name + " the lead"}
                      aria-label=${isLead ? seat.name + " is the lead" : "Make " + seat.name + " the lead"}
                      onClick=${() => handleLead(seat, position)}>
                      <${Icon} name="lead" />
                    </button>
                    <${ArmButton} class="seat-tool seat-kick" icon="cross"
                      title=${"Remove " + seat.name}
                      label=${html`<span class="sr-only">Remove ${seat.name}</span>`}
                      sure="Remove?" sureLabel=${"Remove " + seat.name + "?"}
                      onConfirm=${() => handleKick(seat, position)} />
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
      <p class="sr-only" role="status" aria-live="polite" aria-atomic="true">${status}</p>
    </section>
  `;
}
