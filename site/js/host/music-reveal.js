// Animated Music round clue and reveal stage for the host screen.
// Purely declarative CSS + inline SVG motion; no timers, audio sampling, or media.

import { html } from "../ui/lib.js";

const STYLES = ["drop", "sleeve", "flip", "groove"];
const PALETTES = ["sunburst", "aqua", "coral", "orchid"];

const EQ_COLORS = [
  "#3ef4e8", "#44f5dd", "#4ef5cc", "#5af4b8",
  "#70f49e", "#95f282", "#c4ef6c", "#ffe45e",
  "#ffd052", "#ffb252", "#ff8e62", "#ff6f80",
  "#ff5ea8", "#ea6eff", "#c380ff", "#889eff",
];

const BAR_COUNT = 28;

/** @param {string | undefined} room */
function roomHash(room) {
  let hash = 0;
  const text = String(room || "");
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) % 997;
  return hash;
}

/** @param {number} value */
function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

/** Pick deterministic bright color across the equalizer spectrum. @param {number} index */
function barColor(index) {
  const scaled = (index / (BAR_COUNT - 1)) * (EQ_COLORS.length - 1);
  return EQ_COLORS[Math.round(scaled)];
}

/** Compute settled decorative crest height and wave delay for each reveal style. */
function crestFor(index, style) {
  const t = index / (BAR_COUNT - 1);
  const edge = Math.abs(t - 0.5) * 2;
  if (style === "sleeve") {
    const height = 0.30 + 0.64 * Math.pow(t, 0.85) + (index % 3 === 1 ? 0.05 : -0.02);
    return { crest: clamp(height, 0.28, 0.98), delay: Math.round(t * 210) };
  }
  if (style === "flip") {
    const height = 0.32 + 0.58 * Math.abs(Math.sin(t * Math.PI * 2)) + (index % 2 ? 0.05 : 0);
    return { crest: clamp(height, 0.28, 0.98), delay: (index % 2) * 80 + Math.round(t * 130) };
  }
  if (style === "groove") {
    const height = 0.36 + 0.34 * Math.sin(t * Math.PI) + 0.24 * (0.5 + 0.5 * Math.cos(t * Math.PI * 4));
    return { crest: clamp(height, 0.28, 0.98), delay: Math.round((1 - edge) * 185) };
  }
  const height = 0.34 + 0.60 * Math.pow(Math.cos((t - 0.5) * Math.PI), 1.25) + (index % 2 ? 0.04 : -0.03);
  return { crest: clamp(height, 0.28, 0.98), delay: Math.round(edge * 175) };
}

const BASE_BARS = Array.from({ length: BAR_COUNT }, (_, i) => ({
  index: i,
  color: barColor(i),
  live: (0.36 + ((i * 29 + 11) % 62) / 100).toFixed(2),
  delay: -((i * 53) % 820) + "ms",
  dur: (470 + (i % 7) * 58) + "ms",
}));

const CRESTS = Object.fromEntries(
  STYLES.map((style) => [style, BASE_BARS.map((bar) => crestFor(bar.index, style))])
);

/** Stylized turntable vinyl deck with sleeve peek, tonearm, and reveal starbursts. */
function VinylDeck({ revealed, burstKey }) {
  return html`
    <div class="music-deck" aria-hidden="true">
      <span class="music-halo"></span>
      <span class="music-ring music-ring-1"></span>
      <span class="music-ring music-ring-2"></span>
      <span class="music-sleeve"></span>
      <span class="vinyl" aria-hidden="true">
        <svg class="vinyl-svg" viewBox="0 0 160 160" focusable="false">
          <defs>
            <radialGradient id="mr-disc-bg" cx="0.42" cy="0.34" r="0.68">
              <stop offset="0" stop-color="#352f75" />
              <stop offset="0.54" stop-color="#17143a" />
              <stop offset="1" stop-color="#0b0920" />
            </radialGradient>
            <linearGradient id="mr-disc-rim" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stop-color="#8efcf0" />
              <stop offset="0.34" stop-color="#ffe26a" />
              <stop offset="0.68" stop-color="#ff79b8" />
              <stop offset="1" stop-color="#8efcf0" />
            </linearGradient>
            <clipPath id="mr-disc-clip">
              <circle cx="80" cy="80" r="68" />
            </clipPath>
          </defs>
          <circle cx="80" cy="80" r="71" fill="url(#mr-disc-bg)" stroke="url(#mr-disc-rim)" stroke-width="3.6" />
          <g clip-path="url(#mr-disc-clip)">
            <path d="M80 80L22 30L68 8Z" fill="#5ef7ff" opacity="0.30" />
            <path d="M80 80L138 130L92 152Z" fill="#d882ff" opacity="0.32" />
            <path d="M80 80L134 34L150 64Z" fill="#ffe369" opacity="0.22" />
            <path d="M80 80L26 126L10 96Z" fill="#ff6fb4" opacity="0.18" />
          </g>
          <g fill="none" stroke-width="1.15">
            <circle cx="80" cy="80" r="63" stroke="#9ef2ff" opacity="0.24" />
            <circle cx="80" cy="80" r="57" stroke="#d9b5ff" opacity="0.22" />
            <circle cx="80" cy="80" r="51" stroke="#9ef2ff" opacity="0.26" />
            <circle cx="80" cy="80" r="45" stroke="#ffe599" opacity="0.20" />
            <circle cx="80" cy="80" r="39" stroke="#d9b5ff" opacity="0.26" />
            <circle cx="80" cy="80" r="33" stroke="#9ef2ff" opacity="0.22" />
          </g>
          <path d="M32 54A54 54 0 0 1 68 27" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round" opacity="0.46" />
          <path d="M128 106A54 54 0 0 1 92 133" fill="none" stroke="#c8f8ff" stroke-width="2" stroke-linecap="round" opacity="0.32" />
          <circle class="vinyl-lbl-outer" cx="80" cy="80" r="27" stroke="#161030" stroke-width="3" />
          <path class="vinyl-lbl-half" d="M54 80A26 26 0 0 1 106 80Z" />
          <circle class="vinyl-lbl-inner" cx="80" cy="80" r="15" stroke="#161030" stroke-width="2" />
          <path d="M68 72A14 14 0 0 1 92 72" fill="none" stroke="#fffce8" stroke-width="2" stroke-linecap="round" opacity="0.82" />
          <circle cx="63" cy="80" r="2.1" fill="#161030" />
          <circle cx="97" cy="80" r="2.1" fill="#161030" />
          <circle cx="80" cy="80" r="6.8" fill="#f0fbff" stroke="#161030" stroke-width="2" />
          <circle cx="80" cy="80" r="3.4" fill="#120e26" />
        </svg>
      </span>
      <svg class="music-arm" viewBox="0 0 160 160" focusable="false">
        <path d="M135 27Q140 64 122 98" fill="none" stroke="#161030" stroke-width="8" stroke-linecap="round" />
        <path d="M135 27Q140 64 122 98" fill="none" stroke="#dcfbff" stroke-width="3.6" stroke-linecap="round" />
        <circle cx="135" cy="27" r="10.5" fill="#161030" />
        <circle class="music-arm-hub" cx="135" cy="27" r="7.2" />
        <circle cx="133" cy="24.5" r="2.1" fill="#ffffff" />
        <rect class="music-arm-head" x="114" y="92" width="13.5" height="9.5" rx="3" transform="rotate(32 121 97)" stroke="#161030" stroke-width="2.4" />
        <circle class="music-arm-tip" cx="115.5" cy="103" r="2.6" />
      </svg>
      ${revealed ? html`
        <svg key=${burstKey} class="music-burst" viewBox="0 0 160 160" focusable="false">
          <path class="mr-b mr-b1" d="M18 10Q20 18 28 20Q20 22 18 30Q16 22 8 20Q16 18 18 10Z" />
          <path class="mr-b mr-b2" d="M142 128Q144 135 151 137Q144 139 142 146Q140 139 133 137Q140 135 142 128Z" />
          <g class="mr-b mr-b3">
            <path d="M15 62V43L29 39V57" fill="none" stroke="#161030" stroke-width="5.2" stroke-linecap="round" stroke-linejoin="round" />
            <path d="M15 62V43L29 39V57" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
            <ellipse cx="12.5" cy="63" rx="4.6" ry="3.4" transform="rotate(-18 12.5 63)" fill="currentColor" stroke="#161030" stroke-width="1.8" />
            <ellipse cx="26.5" cy="58" rx="4.6" ry="3.4" transform="rotate(-18 26.5 58)" fill="currentColor" stroke="#161030" stroke-width="1.8" />
          </g>
          <g class="mr-b mr-b4">
            <path d="M22 140V122Q28 124 30 130" fill="none" stroke="#161030" stroke-width="4.8" stroke-linecap="round" stroke-linejoin="round" />
            <path d="M22 140V122Q28 124 30 130" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
            <ellipse cx="19.5" cy="141" rx="4.5" ry="3.3" transform="rotate(-18 19.5 141)" fill="currentColor" stroke="#161030" stroke-width="1.8" />
          </g>
          <polygon class="mr-b mr-b5" points="146,66 151,71 146,76 141,71" />
          <circle class="mr-b mr-b6" cx="15" cy="96" r="3.4" />
        </svg>` : null}
    </div>`;
}

/** Purely decorative equalizer meter driven by CSS phase states. */
function Equalizer({ style }) {
  const crests = CRESTS[style] || CRESTS.drop;
  return html`
    <div class="levels" aria-hidden="true">
      ${BASE_BARS.map((bar, i) => html`
        <i key=${i} style=${{
          "--bar": bar.color,
          "--live": bar.live,
          "--delay": bar.delay,
          "--dur": bar.dur,
          "--crest": crests[i].crest.toFixed(3),
          "--peak": clamp(crests[i].crest * 1.18, 0.42, 1).toFixed(3),
          "--rdelay": crests[i].delay + "ms",
        }}></i>`)}
    </div>`;
}

/** Hero release year landing stamp, rendered only after the round reveals. */
function YearStamp({ year, difficulty, twoPicks, stampKey }) {
  const text = String(year);
  const digits = text.split("");
  const decade = Math.floor(year / 10) * 10 + "s";
  const tag = difficulty === "easy" ? decade : twoPicks ? "Hit / " + decade : decade;
  return html`
    <div key=${stampKey} class="music-year-stage">
      <div class="music-year-card">
        <span class="music-year-fx" aria-hidden="true">
          <span class="music-year-sheen"></span>
        </span>
        <svg class="music-year-sparks" viewBox="0 0 180 120" aria-hidden="true" focusable="false">
          <path class="mr-sp mr-sp1" d="M16 10Q18 17 25 19Q18 21 16 28Q14 21 7 19Q14 17 16 10Z" />
          <path class="mr-sp mr-sp2" d="M164 88Q166 94 172 96Q166 98 164 104Q162 98 156 96Q162 94 164 88Z" />
          <circle class="mr-sp mr-sp3" cx="163" cy="19" r="3.8" />
          <circle class="mr-sp mr-sp4" cx="17" cy="99" r="3.2" />
        </svg>
        <p class="music-year-kicker">Released</p>
        <p class="music-year-value">
          ${digits.map((digit, index) => html`
            <span key=${index} class="music-digit" style=${{ "--d": index }}>${digit}</span>`)}
        </p>
        <p class="music-year-tag">${tag}</p>
      </div>
    </div>`;
}

/**
 * The Music clue and reveal stage inside .question.
 * Preserves .question-box, .song-clue, .vinyl, .song-details, .question-topic,
 * .question-text, .artist and .levels without exposing any pre-answer spoilers.
 * @param {{
 *   game: import("../game/types.js").HostView,
 *   view: any,
 *   phase: string,
 *   revealed: boolean,
 *   songPick: boolean,
 *   question: string,
 * }} props
 */
export function MusicClue({ game, view, phase, revealed, songPick, question }) {
  const track = Math.max(1, Number(view.number) || 1);
  const seed = roomHash(game.room) + track - 1;
  const revealStyle = STYLES[seed % STYLES.length];
  const palette = PALETTES[(Math.floor(seed / STYLES.length) + seed) % PALETTES.length];

  const hasYear = revealed && Number.isInteger(view.year);
  const state = revealed ? "reveal" : view.waitingForClip ? "waiting" : phase === "reading" ? "reading" : "live";

  const topic = revealed
    ? (view.twoPicks ? "Song & Date" : view.titleOnly ? (hasYear ? "Song revealed" : "Correct answer") : view.blind ? "Track revealed" : "Original release")
    : view.titleOnly ? "Name the song"
    : view.twoPicks ? (songPick ? "Pick 1 of 2 / Song" : "Pick 2 of 2 / Release date")
    : question;

  const title = String(view.title || view.artist || "Listen closely");
  const subtitle = revealed
    ? String(view.artist || "")
    : view.title ? String(view.artist || "")
    : view.titleOnly ? "Pick the song title"
    : songPick ? (!view.artist ? "Pick the song and artist" : "Which song did they record?")
    : "Pick the release " + (view.difficulty === "easy" ? "decade" : "year");

  const titleSize = title.length > 44 ? " is-long is-extra-long"
    : title.length > 26 ? " is-long"
    : title.length > 19 ? " is-medium"
    : "";
  const artistSize = subtitle.length > 40 ? " is-long is-extra-long"
    : subtitle.length > 25 ? " is-long"
    : "";
  const dense = revealed && (title.length > 34 || subtitle.length > 34 || title.length + subtitle.length > 52);
  const revealKey = "r-" + game.phaseId;

  return html`
    <div class="question-box song-clue"
      data-state=${state}
      data-reveal-style=${revealStyle}
      data-palette=${revealed ? palette : "stage"}
      data-has-year=${hasYear ? "true" : "false"}>
      <${VinylDeck} revealed=${revealed} burstKey=${revealKey} />
      <div class=${"song-details" + (dense ? " is-dense" : "")}>
        <p class="question-topic">${topic}</p>
        <p class=${"question-text" + titleSize}>${title}</p>
        <p class=${"artist" + artistSize}>${subtitle}</p>
        <${Equalizer} style=${revealStyle} />
      </div>
      ${hasYear ? html`<${YearStamp} year=${view.year} difficulty=${view.difficulty} twoPicks=${Boolean(view.twoPicks)} stampKey=${revealKey} />` : null}
    </div>`;
}
