// The start screen of the host page: the title, the rating of the game and the button that
// opens the room.

import { BUILD_ID } from "../shared/build.js";
import { RATINGS, ratingOf, withLinks } from "../ui/format.js";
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
      <main class="start-card">
        <p class="eyebrow">Party games \u00b7 2 to 10 players</p>
        <h1 class="start-title">STUDIO <span>LIVE</span></h1>
        <p class="start-line">Open a room on the big screen. Each player joins with a phone.</p>

        <fieldset class="start-rating" disabled=${props.busy}>
          <legend class="eyebrow">Rating of the game</legend>
          <p class="start-now">
            <${RatingBadge} tone=${tone} />
            <span>${ratingOf(tone).expect}</span>
          </p>
          <label class="check">
            <input type="checkbox" id="adult-mode" checked=${rating.adult}
              onChange=${(/** @type {any} */ event) => props.onRating({ ...rating, adult: event.currentTarget.checked })} />
            <span class="check-text"><strong>18+ mode</strong> For adults only. It is off each time this page loads.</span>
          </label>
          <div class="tones">
            ${rating.adult
              ? ["cheeky", "rated"].map((id) => html`
                <label key=${id} class="tone-card">
                  <input type="radio" name="tone" value=${id} checked=${rating.tone === id}
                    onChange=${() => props.onRating({ ...rating, tone: /** @type {"cheeky" | "rated"} */ (id) })} />
                  <span class="tone-text">
                    <span class="tone-title">${RATINGS[id].label}</span>
                    <span class="tone-line">${RATINGS[id].expect}</span>
                  </span>
                </label>`)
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
                <p class="start-status" role="status">${props.busy ? "The room opens." : ""}</p>
              </div>
            </div>`
          : html`
            <div class="start-actions">
              <button type="button" class="btn btn-primary btn-big" id="open-room" disabled=${props.busy} onClick=${props.onOpen}>
                Open the room
              </button>
              <p class="start-status" role="status">${props.busy ? "The room opens." : ""}</p>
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
