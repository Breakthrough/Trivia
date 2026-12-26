// The start screen of the host page: the title, the rating of the game and the button that
// opens the room.

import { BUILD_ID } from "../shared/build.js";
import { RATINGS, ratingOf, withLinks } from "../ui/format.js";
import { AVATARS } from "../shared/avatars.js";
import { AvatarArt } from "../ui/avatar-art.js";
import { Icon } from "../ui/icons.js";
import { html } from "../ui/lib.js";
import { RatingBadge } from "../ui/parts.js";

/**
 * @typedef {Object} RatingChoice
 * @property {boolean} adult            True when the checkbox "18+ mode" is on.
 * @property {"cheeky" | "rated"} tone  The humour of the 18+ mode.
 */

/**
 * Gives the tone of the engine for the choice of the host.
 * @param {RatingChoice} choice
 * @returns {import("../game/types.js").Tone}
 */
export function toneOf(choice) {
  return choice.adult ? choice.tone : "family";
}

/**
 * The start screen.
 * @param {Object} props
 * @param {RatingChoice} props.rating
 * @param {(rating: RatingChoice) => void} props.onRating
 * @param {{ room: string } | null} props.saved  The saved room of this browser, when the page knows one.
 * @param {boolean} props.busy                   True while the room opens.
 * @param {string | null} props.error            A message when the room did not open.
 * @param {() => void} props.onOpen              Opens a new room.
 * @param {() => void} props.onContinue          Opens the saved room.
 */
export function StartScreen(props) {
  const { rating, saved } = props;
  const tone = toneOf(rating);
  return html`
    <div class="start" data-screen="start">
      <div class="start-cast" aria-hidden="true">
        <span class="hero-rf"></span>
        <span class="hero-hw"></span>
      </div>
      <main class="start-card" aria-busy=${props.busy ? "true" : null}>
        <p class="eyebrow">Party games \u00b7 2 to 10 players</p>
        <h1 class="start-title">STUDIO <span>LIVE</span></h1>
        <p class="start-line">Open a room on the big screen. Each player joins with a phone.</p>

        <div class="host-details">
          <label for="host-name">Host</label>
          <span class="host-badge"><${AvatarArt} id=${props.host.avatar} /></span>
          <input id="host-name" type="text" maxlength="16" value=${props.host.name} placeholder="Optional name"
            onInput=${(e) => props.onHost({ ...props.host, name: e.currentTarget.value })} />
          <select id="host-avatar" aria-label="Host avatar" value=${props.host.avatar}
            onChange=${(e) => props.onHost({ ...props.host, avatar: e.currentTarget.value })}>
            ${AVATARS.map((a) => html`<option key=${a.id} value=${a.id}>${a.name}</option>`)}
          </select>
          <button class="btn" type="button" onClick=${() => props.onHost({ name: "", avatar: "crown" })}>Forget</button>
        </div>
        <fieldset class="start-rating" disabled=${props.busy}>
          <legend class="eyebrow">Rating of the game</legend>
          <p class="start-now" aria-live="polite" aria-atomic="true">
            <${RatingBadge} tone=${tone} />
            <span>${ratingOf(tone).expect}</span>
          </p>
          <label class="check">
            <input type="checkbox" id="adult-mode" aria-controls="adult-tones" checked=${rating.adult}
              onChange=${(/** @type {any} */ event) => props.onRating({ ...rating, adult: event.currentTarget.checked })} />
            <span class="check-text"><strong>18+ mode</strong> For adults only. It is off each time this page loads.</span>
          </label>
          <div class="tones" id="adult-tones" role=${rating.adult ? "radiogroup" : null}
            aria-label=${rating.adult ? "18+ rating" : null}>
            ${rating.adult
              ? ["cheeky", "rated"].map((id) => {
                const selected = rating.tone === id;
                return html`
                  <label key=${id} class=${"tone-card" + (selected ? " is-selected" : "")}
                    data-selected=${selected ? "true" : "false"}>
                    <input type="radio" name="tone" value=${id} checked=${selected}
                      onChange=${() => props.onRating({ ...rating, tone: /** @type {"cheeky" | "rated"} */ (id) })} />
                    <span class="tone-text">
                      <span class="tone-head">
                        <span class="tone-title">${RATINGS[id].label}</span>
                        ${selected ? html`<span class="selected-tag" aria-hidden="true"><${Icon} name="check" />Selected</span>` : null}
                      </span>
                      <span class="tone-line">${RATINGS[id].expect}</span>
                    </span>
                  </label>`;
              })
              : null}
          </div>
        </fieldset>

        ${saved
          ? html`
            <div class="start-saved">
              <p>This browser has a saved room: <strong>${saved.room}</strong>. The rating applies to a new room only.</p>
              <div class="start-actions">
                <button type="button" class="btn btn-primary btn-big" id="continue-room" disabled=${props.busy} onClick=${props.onContinue}>
                  Continue the room
                </button>
                <button type="button" class="btn btn-big" id="open-room" disabled=${props.busy} onClick=${props.onOpen}>New room</button>
                <p class="start-status" role="status" aria-live="polite">${props.busy ? "The room opens." : ""}</p>
              </div>
            </div>`
          : html`
            <div class="start-actions">
              <button type="button" class="btn btn-primary btn-big" id="open-room" disabled=${props.busy} onClick=${props.onOpen}>
                Open the room
              </button>
              <p class="start-status" role="status" aria-live="polite">${props.busy ? "The room opens." : ""}</p>
            </div>`}
        ${props.error ? html`<p class="start-error" role="alert">${props.error}</p>` : null}
      </main>
      <footer class="start-foot">
        <a href=${withLinks(new URL("../", location.href), new URLSearchParams(location.search))}>Join a game with this device</a>
        <span>Build ${BUILD_ID}</span>
      </footer>
    </div>
  `;
}
