// Lightweight one-shot broadcast motion cues for the host screen:
// 1. A <=1s PARTY LINE animated logo opening on the first game start only, during the existing intro phase.
// 2. Distinct SVG stage-seam transitions for mode changes in Mix/between and score interstitials.
// Purely observational: zero delays, zero state machine changes, zero player entrances, and never blocks controls or choices.

import { html, useEffect, useLayoutEffect, useRef, useState } from "../ui/lib.js";
import { wantsLessMotion } from "../ui/parts.js";

/** @typedef {import("../game/types.js").HostView} HostView */

/**
 * @typedef {Object} MotionCue
 * @property {number} id
 * @property {"logo" | "mode" | "handoff" | "scores"} kind
 * @property {string} variant
 * @property {string | null} fromMode
 * @property {string | null} toMode
 * @property {boolean} flip
 * @property {boolean} compact
 * @property {number} durationMs
 */

const KNOWN_MODES = new Set(["rapid-fire", "bluff", "music-year", "draw", "open-book"]);
// Only phases before choices open may display a mode-change ribbon.
const SAFE_MODE_PHASES = new Set(["intro", "reading", "brief"]);

const SHAKEUP_REACTIONS = new Set(["lead", "comeback", "tie", "photo"]);
const SURGE_REACTIONS = new Set([
  "streak", "sweep", "double", "drawing", "lie", "forgery", "solo", "titlehits", "datehits", "split",
]);
const FINALE_REACTIONS = new Set(["last", "half"]);

const LOGO_DURATION_MS = 920;
const MODE_FULL_MS = 760;
const MODE_RETURN_MS = 620;
const HANDOFF_MS = 760;
const SCORE_BEAT_MS = 740;
const FINALE_BEAT_MS = 800;

/** @param {HostView | null | undefined} game */
function leaderKey(game) {
  if (!game || !Array.isArray(game.seats)) return "";
  return game.seats
    .filter((seat) => seat.rank === 1 && seat.score > 0)
    .map((seat) => seat.id)
    .sort()
    .join(",");
}

/** @param {HostView | null | undefined} game */
export function createMotionTracker(game) {
  const modeId = game && game.mode ? game.mode.id : null;
  const seenModes = new Set(modeId ? [modeId] : []);
  const modeVisits = Object.create(null);
  if (modeId) modeVisits[modeId] = 1;
  return {
    room: game ? game.room : "",
    stage: game ? game.stage : "lobby",
    modeId,
    phaseId: game ? game.phaseId : -1,
    phaseName: game && game.phase ? game.phase.name : "",
    // Only a room observed in the lobby plays the first-start opening.
    // A reloaded room already in playing/between/final never plays it.
    opened: Boolean(game && game.stage !== "lobby"),
    seenModes,
    modeVisits,
    betweenMode: null,
    lastScoreVariant: null,
    lastScoreTurn: -99,
    scoreTurn: 0,
    leaders: leaderKey(game),
    nextId: 1,
  };
}

/** @param {ReturnType<typeof createMotionTracker>} tracker */
function resetShowHistory(tracker) {
  tracker.seenModes.clear();
  tracker.modeVisits = Object.create(null);
  tracker.betweenMode = null;
  tracker.lastScoreVariant = null;
  tracker.lastScoreTurn = -99;
  tracker.scoreTurn = 0;
  tracker.leaders = "";
}

/**
 * Pure step function for observational motion cues.
 * Returns { action: "keep" } when nothing relevant changed, { action: "clear" } to remove
 * any active cue, or { action: "cue", cue } to play one new one-shot SVG cue.
 * @param {ReturnType<typeof createMotionTracker>} tracker
 * @param {HostView | null | undefined} game
 * @param {boolean} reduced
 * @returns {{ action: "keep" } | { action: "clear" } | { action: "cue", cue: MotionCue }}
 */
export function stepMotionTracker(tracker, game, reduced) {
  if (!game) return { action: "clear" };

  if (tracker.room !== game.room) {
    Object.assign(tracker, createMotionTracker(game));
    return { action: "clear" };
  }

  const stage = game.stage;
  const phaseName = game.phase ? game.phase.name : "";
  const phaseId = game.phaseId;
  const modeId = game.mode ? game.mode.id : null;

  if (stage === tracker.stage && phaseId === tracker.phaseId && modeId === tracker.modeId) {
    return reduced ? { action: "clear" } : { action: "keep" };
  }

  const prevStage = tracker.stage;
  const prevModeId = tracker.modeId;
  const prevLeaders = tracker.leaders;
  const curLeaders = leaderKey(game);

  tracker.stage = stage;
  tracker.modeId = modeId;
  tracker.phaseId = phaseId;
  tracker.phaseName = phaseName;

  if (stage === "lobby" || stage === "final") {
    resetShowHistory(tracker);
    return { action: "clear" };
  }

  if (stage === "playing" && phaseName !== "scores") {
    tracker.leaders = curLeaders;
  }

  if (reduced) {
    if (stage === "playing" || stage === "between") tracker.opened = true;
    if (stage === "playing" && phaseName === "scores") tracker.leaders = curLeaders;
    if (modeId && KNOWN_MODES.has(modeId)) {
      tracker.seenModes.add(modeId);
      tracker.modeVisits[modeId] = (tracker.modeVisits[modeId] || 0) + 1;
    }
    return { action: "clear" };
  }

  if (game.paused) {
    if (stage === "playing" && phaseName !== "scores" && !SAFE_MODE_PHASES.has(phaseName)) {
      return { action: "clear" };
    }
    return { action: "keep" };
  }

  // 1. First game start only: <=1s PARTY LINE animated logo during the existing intro phase.
  if (!tracker.opened && prevStage === "lobby" && stage === "playing") {
    tracker.opened = true;
    if (modeId && KNOWN_MODES.has(modeId)) {
      tracker.seenModes.add(modeId);
      tracker.modeVisits[modeId] = 1;
    }
    if (phaseName === "intro") {
      return {
        action: "cue",
        cue: {
          id: tracker.nextId++,
          kind: "logo",
          variant: "party-line",
          fromMode: null,
          toMode: modeId,
          flip: false,
          compact: false,
          durationMs: LOGO_DURATION_MS,
        },
      };
    }
    return { action: "clear" };
  }

  // Mark opened once any show stage has been entered.
  if (stage === "playing" || stage === "between") tracker.opened = true;

  // 2. Intermission between modes in a multi-mode show or paused Mix.
  if (stage === "between") {
    const upcoming = game.next && KNOWN_MODES.has(game.next.id) ? game.next.id : null;
    if (upcoming && prevStage === "playing") {
      tracker.betweenMode = upcoming;
      return {
        action: "cue",
        cue: {
          id: tracker.nextId++,
          kind: "mode",
          variant: upcoming,
          fromMode: prevModeId,
          toMode: upcoming,
          flip: false,
          compact: false,
          durationMs: MODE_FULL_MS,
        },
      };
    }
    return { action: "clear" };
  }

  // 3. Score interstitials (Mix mode handoffs, Mix finale, or notable single-game score beats).
  if (stage === "playing" && phaseName === "scores") {
    tracker.scoreTurn += 1;
    tracker.leaders = curLeaders;
    const show = game.show;
    const isMix = Boolean(show && show.cycles);
    const nextId = show ? show.nextId || null : null;

    if (isMix) {
      if (nextId && KNOWN_MODES.has(nextId) && nextId !== modeId) {
        return {
          action: "cue",
          cue: {
            id: tracker.nextId++,
            kind: "handoff",
            variant: nextId,
            fromMode: modeId,
            toMode: nextId,
            flip: false,
            compact: false,
            durationMs: HANDOFF_MS,
          },
        };
      }
      if (!nextId) {
        return {
          action: "cue",
          cue: {
            id: tracker.nextId++,
            kind: "scores",
            variant: "finale",
            fromMode: modeId,
            toMode: null,
            flip: false,
            compact: false,
            durationMs: FINALE_BEAT_MS,
          },
        };
      }
    }

    const view = game.mode && game.mode.view;
    const reaction = game.mode ? game.mode.reaction || null : null;
    const isLastRound = Boolean(
      view && Number.isInteger(view.number) && Number.isInteger(view.count)
      && view.count > 0 && view.number >= view.count
    );
    const leadChanged = Boolean(prevLeaders && curLeaders && curLeaders !== prevLeaders);

    let variant = null;
    if (isLastRound || (reaction && FINALE_REACTIONS.has(reaction))) variant = "finale";
    else if ((reaction && SHAKEUP_REACTIONS.has(reaction)) || leadChanged) variant = "shakeup";
    else if (reaction && SURGE_REACTIONS.has(reaction)) variant = "surge";

    if (!variant) return { action: "clear" };
    if (!isLastRound && variant === tracker.lastScoreVariant && tracker.scoreTurn - tracker.lastScoreTurn < 2) {
      return { action: "clear" };
    }

    const flip = tracker.lastScoreVariant === variant || (tracker.scoreTurn % 2) === 0;
    tracker.lastScoreVariant = variant;
    tracker.lastScoreTurn = tracker.scoreTurn;
    return {
      action: "cue",
      cue: {
        id: tracker.nextId++,
        kind: "scores",
        variant,
        fromMode: modeId,
        toMode: modeId,
        flip,
        compact: false,
        durationMs: variant === "finale" ? FINALE_BEAT_MS : SCORE_BEAT_MS,
      },
    };
  }

  // 4. Never display overlays during choices, input, writing, drawing, reveals, or wheel phases.
  if (!SAFE_MODE_PHASES.has(phaseName)) {
    return { action: "clear" };
  }

  // 5. Mode change entering a new game in Mix (or resuming from between).
  const switchedMode = Boolean(modeId && KNOWN_MODES.has(modeId) && ((prevModeId && prevModeId !== modeId) || prevStage === "between"));
  if (switchedMode) {
    const visits = (tracker.modeVisits[modeId] || 0) + 1;
    tracker.modeVisits[modeId] = visits;
    const wasSeen = tracker.seenModes.has(modeId);
    tracker.seenModes.add(modeId);
    const repeatedFromBetween = prevStage === "between" && tracker.betweenMode === modeId;
    tracker.betweenMode = null;
    const compact = wasSeen || repeatedFromBetween;
    const flip = visits % 2 === 0 || repeatedFromBetween;
    return {
      action: "cue",
      cue: {
        id: tracker.nextId++,
        kind: "mode",
        variant: modeId,
        fromMode: prevModeId,
        toMode: modeId,
        flip,
        compact,
        durationMs: compact ? MODE_RETURN_MS : MODE_FULL_MS,
      },
    };
  }

  if (modeId && KNOWN_MODES.has(modeId) && !tracker.seenModes.has(modeId)) {
    tracker.seenModes.add(modeId);
    tracker.modeVisits[modeId] = 1;
  }

  return { action: "clear" };
}

/** Original <=1s PARTY LINE animated broadcast crest logo. */
function LogoOpeningSvg() {
  return html`
    <svg class="sm-svg sm-logo" width="0" height="0" viewBox="0 0 640 220" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="sm-halo" cx="50%" cy="52%" r="50%">
          <stop offset="0" stop-color="#1a2748" stop-opacity=".88"/>
          <stop offset=".58" stop-color="#0d1324" stop-opacity=".56"/>
          <stop offset="1" stop-color="#0b0f17" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="sm-beam-l" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#ffe785" stop-opacity=".44"/>
          <stop offset=".58" stop-color="#ffc145" stop-opacity=".14"/>
          <stop offset="1" stop-color="#ffc145" stop-opacity="0"/>
        </linearGradient>
        <linearGradient id="sm-beam-r" x1="1" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#6ef7ee" stop-opacity=".4"/>
          <stop offset=".58" stop-color="#42f5e6" stop-opacity=".12"/>
          <stop offset="1" stop-color="#42f5e6" stop-opacity="0"/>
        </linearGradient>
        <linearGradient id="sm-plate" x1=".5" y1="0" x2=".5" y2="1">
          <stop offset="0" stop-color="#252f4d"/>
          <stop offset=".52" stop-color="#151d33"/>
          <stop offset="1" stop-color="#0d1222"/>
        </linearGradient>
        <linearGradient id="sm-gold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#fff4ad"/>
          <stop offset=".48" stop-color="#ffc145"/>
          <stop offset="1" stop-color="#e87918"/>
        </linearGradient>
        <linearGradient id="sm-live" x1=".5" y1="0" x2=".5" y2="1">
          <stop offset="0" stop-color="#fff09a"/>
          <stop offset=".52" stop-color="#ffc145"/>
          <stop offset="1" stop-color="#f08f1c"/>
        </linearGradient>
        <linearGradient id="sm-sheen" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="#ffffff" stop-opacity="0"/>
          <stop offset=".5" stop-color="#fff9df" stop-opacity=".38"/>
          <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
        </linearGradient>
        <clipPath id="sm-plate-clip">
          <rect x="46" y="54" width="548" height="112" rx="30"/>
        </clipPath>
      </defs>
      <ellipse class="sm-logo-halo" cx="320" cy="112" rx="310" ry="96" fill="url(#sm-halo)"/>
      <g class="sm-logo-beams">
        <polygon class="sm-logo-beam-l" points="86,4 178,4 374,212 224,212" fill="url(#sm-beam-l)"/>
        <polygon class="sm-logo-beam-r" points="554,4 462,4 266,212 416,212" fill="url(#sm-beam-r)"/>
      </g>
      <g fill="none" stroke-linecap="round">
        <path class="sm-logo-arc" pathLength="100" d="M122 44 Q320 18 518 44" stroke="#ffc145" stroke-width="3.2"/>
        <path class="sm-logo-arc sm-logo-arc2" pathLength="100" d="M154 178 Q320 198 486 178" stroke="#42f5e6" stroke-width="3"/>
      </g>
      <g class="sm-logo-crest">
        <rect x="50" y="60" width="540" height="112" rx="30" fill="#090718" opacity=".62"/>
        <rect x="46" y="54" width="548" height="112" rx="30" fill="url(#sm-plate)" stroke="#180e31" stroke-width="7"/>
        <rect x="50" y="58" width="540" height="104" rx="26" fill="none" stroke="url(#sm-gold)" stroke-width="3.6"/>
        <rect x="56" y="64" width="528" height="92" rx="21" fill="none" stroke="#42f5e6" stroke-width="1.4" opacity=".42"/>
        <path d="M84 61 H390" fill="none" stroke="#fff8d6" stroke-width="2.2" stroke-linecap="round" opacity=".7"/>
        <g class="sm-logo-disc">
          <circle cx="108" cy="110" r="35" fill="#140f2b" stroke="#180e31" stroke-width="5.5"/>
          <circle cx="108" cy="110" r="28.5" fill="none" stroke="url(#sm-gold)" stroke-width="6.4"/>
          <g transform="translate(84 86)">
            <path d="M10 10 Q6 14 11 24 Q16 34 27 39 Q36 43 40 36 L41 33 Q42 31 39 30 L32 27 Q30 26 28 28 L26 30 Q20 27 18 21 L21 18 Q22 17 21 15 L18 9 Q17 6 14 8 Z" fill="url(#sm-gold)"/>
            <path d="M28 9 Q38 10 39 20 M28 15 Q32 16 33 20" fill="none" stroke="#42f5e6" stroke-width="3" stroke-linecap="round"/>
          </g>
          <path d="M87 95 A25 25 0 0 1 114 85" fill="none" stroke="#fff8db" stroke-width="2.3" stroke-linecap="round" opacity=".88"/>
          <path d="M138 98 A19 19 0 0 1 138 122" fill="none" stroke="#42f5e6" stroke-width="2.8" stroke-linecap="round" opacity=".88"/>
        </g>
        <g class="sm-logo-word" fill="none" stroke-linecap="round" stroke-linejoin="round">
          <g stroke="#180e31" stroke-width="14.2">
            <path d="M170 134 V86 H187 C211 86 211 115 187 115 H170"/>
            <path d="M214 134 L233 86 L252 134 M220 120 H246"/>
            <path d="M268 134 V86 H286 C308 86 308 113 286 113 H268 M284 113 L301 134"/>
            <path d="M314 86 H348 M331 86 V134"/>
            <path d="M361 86 L378 111 L395 86 M378 111 V134"/>
          </g>
          <g stroke="#f6f8ff" stroke-width="8.2">
            <path d="M170 134 V86 H187 C211 86 211 115 187 115 H170"/>
            <path d="M214 134 L233 86 L252 134 M220 120 H246"/>
            <path d="M268 134 V86 H286 C308 86 308 113 286 113 H268 M284 113 L301 134"/>
            <path d="M314 86 H348 M331 86 V134"/>
            <path d="M361 86 L378 111 L395 86 M378 111 V134"/>
          </g>
        </g>
        <g class="sm-logo-live">
          <rect x="414" y="76" width="156" height="68" rx="18" fill="url(#sm-live)" stroke="#180e31" stroke-width="4.8"/>
          <path d="M430 82 H554" fill="none" stroke="#fffbe0" stroke-width="2.4" stroke-linecap="round" opacity=".84"/>
          <circle cx="434" cy="110" r="6.8" fill="#ff3d84" stroke="#180e31" stroke-width="2.6"/>
          <circle cx="432" cy="108" r="2" fill="#ffffff"/>
          <g fill="none" stroke="#180e31" stroke-width="6.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M453 93 V127 H469"/>
            <path d="M482 93 V127"/>
            <path d="M496 127 V93 L520 127 V93"/>
            <path d="M552 93 H533 V127 H552 M533 110 H548"/>
          </g>
        </g>
        <g clip-path="url(#sm-plate-clip)">
          <polygon class="sm-logo-sheen" points="70,42 158,42 110,178 22,178" fill="url(#sm-sheen)"/>
        </g>
      </g>
      <g class="sm-logo-sp1" stroke="#180e31" stroke-linejoin="round">
        <path d="M44 30 Q46 40 56 42 Q46 44 44 54 Q42 44 32 42 Q42 40 44 30 Z" fill="#ffe159" stroke-width="2.4"/>
        <path d="M594 162 Q596 171 605 173 Q596 175 594 184 Q592 175 583 173 Q592 171 594 162 Z" fill="#63fff0" stroke-width="2.2"/>
      </g>
      <g class="sm-logo-sp2" stroke="#180e31" stroke-linejoin="round">
        <path d="M590 34 Q591.8 41 599 42.8 Q591.8 44.6 590 51.6 Q588.2 44.6 581 42.8 Q588.2 41 590 34 Z" fill="#ff73b4" stroke-width="2.1"/>
        <circle cx="56" cy="174" r="4" fill="#ffe159" stroke-width="1.8"/>
      </g>
    </svg>`;
}

/** Rapid Fire mode transition: electric bolt comet streaking across speed trails. */
function ModeRapidFireSvg() {
  return html`
    <svg class="sm-svg sm-m-rf" width="0" height="0" viewBox="0 0 640 72" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="sm-rf-trail" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="#ff491f" stop-opacity="0"/>
          <stop offset=".35" stop-color="#ff8c24"/>
          <stop offset=".75" stop-color="#ffe454"/>
          <stop offset="1" stop-color="#fff8d6" stop-opacity="0"/>
        </linearGradient>
        <linearGradient id="sm-rf-gold" x1=".2" y1="0" x2=".8" y2="1">
          <stop offset="0" stop-color="#fff6b3"/>
          <stop offset=".45" stop-color="#ffc833"/>
          <stop offset="1" stop-color="#ff6b1f"/>
        </linearGradient>
      </defs>
      <g fill="none" stroke-linecap="round">
        <path class="sm-wipe" pathLength="100" d="M20 26 H620" stroke="#180e31" stroke-width="9"/>
        <path class="sm-wipe" pathLength="100" d="M20 26 H620" stroke="url(#sm-rf-trail)" stroke-width="4.8"/>
        <path class="sm-wipe sm-wipe2" pathLength="100" d="M64 48 H604" stroke="#42f5e6" stroke-width="2.6"/>
      </g>
      <g class="sm-rf-comet">
        <ellipse cx="320" cy="36" rx="74" ry="20" fill="#ff942e" opacity=".24"/>
        <g fill="none" stroke-linecap="round">
          <path d="M242 29 H284 M254 43 H288" stroke="#ff7b29" stroke-width="3.6"/>
          <path d="M356 29 H392 M360 43 H386" stroke="#7cefff" stroke-width="3"/>
        </g>
        <path d="M335 7 L299 38 H319 L307 65 L345 33 H325 Z" fill="url(#sm-rf-gold)" stroke="#180e31" stroke-width="4" stroke-linejoin="round"/>
        <path d="M331 14 L308 35 H318" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round"/>
      </g>
      <g class="sm-sp" stroke="#180e31" stroke-linejoin="round">
        <path d="M214 14 Q215.6 20 221.6 21.6 Q215.6 23.2 214 29.2 Q212.4 23.2 206.4 21.6 Q212.4 20 214 14 Z" fill="#7cefff" stroke-width="1.8"/>
        <path d="M428 42 Q429.6 48 435.6 49.6 Q429.6 51.2 428 57.2 Q426.4 51.2 420.4 49.6 Q426.4 48 428 42 Z" fill="#ffe159" stroke-width="1.8"/>
      </g>
    </svg>`;
}

/** Bluff / Hogwash mode transition: mischievous fanned trick cards and magic arc. */
function ModeBluffSvg() {
  return html`
    <svg class="sm-svg sm-m-hw" width="0" height="0" viewBox="0 0 640 72" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="sm-hw-arc" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="#a855f7" stop-opacity="0"/>
          <stop offset=".3" stop-color="#ff4d9e"/>
          <stop offset=".7" stop-color="#52f5e6"/>
          <stop offset="1" stop-color="#a855f7" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <g fill="none" stroke-linecap="round">
        <path class="sm-wipe" pathLength="100" d="M24 46 Q178 14 320 36 T616 26" stroke="#180e31" stroke-width="8.5"/>
        <path class="sm-wipe" pathLength="100" d="M24 46 Q178 14 320 36 T616 26" stroke="url(#sm-hw-arc)" stroke-width="4.4"/>
        <path class="sm-wipe sm-wipe2" pathLength="100" d="M52 54 Q186 28 320 46 T592 36" stroke="#ffc145" stroke-width="2.2"/>
      </g>
      <g class="sm-hw-fan">
        <g class="sm-hw-c1">
          <rect x="292" y="13" width="32" height="44" rx="6" fill="#ff4d9e" stroke="#180e31" stroke-width="3.4"/>
          <polygon points="308,26 315,35 308,44 301,35" fill="#ffd959" stroke="#180e31" stroke-width="2"/>
        </g>
        <g class="sm-hw-c3">
          <rect x="316" y="13" width="32" height="44" rx="6" fill="#8c3dff" stroke="#180e31" stroke-width="3.4"/>
          <polygon points="332,26 339,35 332,44 325,35" fill="#52f5e6" stroke="#180e31" stroke-width="2"/>
        </g>
        <g class="sm-hw-c2">
          <rect x="304" y="10" width="32" height="46" rx="6" fill="#ffc145" stroke="#180e31" stroke-width="3.6"/>
          <circle cx="320" cy="33" r="9.5" fill="#2ee8b5" stroke="#180e31" stroke-width="2.4"/>
          <path d="M320 26 Q321.4 31.6 327 33 Q321.4 34.4 320 40 Q318.6 34.4 313 33 Q318.6 31.6 320 26 Z" fill="#fffef2" stroke="#180e31" stroke-width="1.6" stroke-linejoin="round"/>
        </g>
      </g>
      <g class="sm-sp" stroke="#180e31" stroke-linejoin="round">
        <path d="M236 16 Q237.5 22 243.5 23.5 Q237.5 25 236 31 Q234.5 25 228.5 23.5 Q234.5 22 236 16 Z" fill="#52f5e6" stroke-width="1.8"/>
        <path d="M406 40 Q407.5 46 413.5 47.5 Q407.5 49 406 55 Q404.5 49 398.5 47.5 Q404.5 46 406 40 Z" fill="#ff73b4" stroke-width="1.8"/>
      </g>
    </svg>`;
}

/** Music mode transition: rolling vinyl groove disc and neon equalizer wave. */
function ModeMusicSvg() {
  return html`
    <svg class="sm-svg sm-m-my" width="0" height="0" viewBox="0 0 640 72" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="sm-my-wave" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="#42f5e6" stop-opacity="0"/>
          <stop offset=".25" stop-color="#42f5e6"/>
          <stop offset=".55" stop-color="#ffc145"/>
          <stop offset=".8" stop-color="#ff5ca8"/>
          <stop offset="1" stop-color="#c178ff" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <g fill="none" stroke-linecap="round">
        <path class="sm-wipe" pathLength="100" d="M22 36 C96 12 144 60 218 36 C292 12 348 60 422 36 C496 12 544 60 618 36" stroke="#180e31" stroke-width="9"/>
        <path class="sm-wipe" pathLength="100" d="M22 36 C96 12 144 60 218 36 C292 12 348 60 422 36 C496 12 544 60 618 36" stroke="url(#sm-my-wave)" stroke-width="4.4"/>
      </g>
      <g class="sm-my-eq" stroke="#180e31" stroke-width="2">
        <rect class="sm-my-b1" x="242" y="25" width="8" height="22" rx="3" fill="#42f5e6"/>
        <rect class="sm-my-b2" x="255" y="17" width="8" height="30" rx="3" fill="#5ef2a8"/>
        <rect class="sm-my-b3" x="268" y="22" width="8" height="25" rx="3" fill="#ffc145"/>
        <rect class="sm-my-b3" x="364" y="22" width="8" height="25" rx="3" fill="#ff8a3d"/>
        <rect class="sm-my-b2" x="377" y="17" width="8" height="30" rx="3" fill="#ff5ca8"/>
        <rect class="sm-my-b1" x="390" y="25" width="8" height="22" rx="3" fill="#c178ff"/>
      </g>
      <g class="sm-my-disc">
        <circle cx="320" cy="36" r="27" fill="#181336" stroke="#5af7e8" stroke-width="2.6"/>
        <circle cx="320" cy="36" r="24" fill="none" stroke="#180e31" stroke-width="3.2"/>
        <path d="M320 36 L300 19 L316 13 Z" fill="#5cf7ff" opacity=".38"/>
        <path d="M320 36 L340 53 L324 59 Z" fill="#d978ff" opacity=".4"/>
        <circle cx="320" cy="36" r="17" fill="none" stroke="#96ecff" stroke-width="1.2" opacity=".36"/>
        <circle cx="320" cy="36" r="10.5" fill="#ff6996" stroke="#180e31" stroke-width="2.4"/>
        <circle cx="320" cy="36" r="5.2" fill="#ffe570"/>
        <circle cx="320" cy="36" r="2.2" fill="#180e31"/>
      </g>
    </svg>`;
}

/** Fine Line mode transition: hand-drawn cyan ink curve chased by a tilted enamel pencil. */
function ModeDrawSvg() {
  return html`
    <svg class="sm-svg sm-m-fl" width="0" height="0" viewBox="0 0 640 72" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="sm-fl-ink" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="#22d4ff"/>
          <stop offset=".5" stop-color="#45f7e4"/>
          <stop offset="1" stop-color="#a6ffbe"/>
        </linearGradient>
      </defs>
      <g fill="none" stroke-linecap="round" stroke-linejoin="round">
        <path class="sm-fl-line" pathLength="100" d="M28 48 C102 12 164 62 242 28 C306 4 358 62 432 28 C496 6 546 54 610 26" stroke="#180e31" stroke-width="10.5"/>
        <path class="sm-fl-line" pathLength="100" d="M28 48 C102 12 164 62 242 28 C306 4 358 62 432 28 C496 6 546 54 610 26" stroke="url(#sm-fl-ink)" stroke-width="5.6"/>
        <path class="sm-fl-line" pathLength="100" d="M28 48 C102 12 164 62 242 28 C306 4 358 62 432 28 C496 6 546 54 610 26" stroke="#ebffff" stroke-width="1.7" opacity=".88"/>
      </g>
      <g class="sm-fl-pen">
        <g transform="translate(340 34) rotate(-42)">
          <g stroke="#180e31" stroke-width="3" stroke-linejoin="round">
            <path d="M26 -8 H34 C39 -8 40 -4 40 0 C40 4 39 8 34 8 H26 Z" fill="#ff629d"/>
            <rect x="18" y="-8.5" width="9" height="17" rx="2" fill="#8cecf7"/>
            <rect x="-4" y="-8" width="23" height="16" rx="1.5" fill="#ffc145"/>
            <path d="M-4 -8 V8 L-21 0 Z" fill="#f7d3a0"/>
            <path d="M-12.5 -4 L-21 0 L-12.5 4 Z" fill="#3df2e6" stroke-width="2.4"/>
          </g>
          <rect x="-2" y="-6" width="18" height="4" fill="#fff19c"/>
        </g>
      </g>
      <g class="sm-sp" stroke="#180e31" stroke-linejoin="round">
        <circle cx="222" cy="50" r="4" fill="#45f7e4" stroke-width="1.8"/>
        <circle cx="446" cy="18" r="3.4" fill="#ff73ba" stroke-width="1.6"/>
        <path d="M402 44 Q403.5 49.5 409 51 Q403.5 52.5 402 58 Q400.5 52.5 395 51 Q400.5 49.5 402 44 Z" fill="#ffe160" stroke-width="1.8"/>
      </g>
    </svg>`;
}

/** Open Book mode transition: spotlight cone, fluttering book page, rising heart and star. */
function ModeOpenBookSvg() {
  return html`
    <svg class="sm-svg sm-m-ob" width="0" height="0" viewBox="0 0 640 72" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="sm-ob-arc" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="#8fe6ff" stop-opacity="0"/>
          <stop offset=".3" stop-color="#8fe6ff"/>
          <stop offset=".7" stop-color="#ffc145"/>
          <stop offset="1" stop-color="#ff5da2" stop-opacity="0"/>
        </linearGradient>
        <linearGradient id="sm-ob-beam" x1=".5" y1="0" x2=".5" y2="1">
          <stop offset="0" stop-color="#ffe785" stop-opacity=".42"/>
          <stop offset="1" stop-color="#ffc145" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <polygon class="sm-ob-beam" points="292,0 348,0 398,72 242,72" fill="url(#sm-ob-beam)"/>
      <g fill="none" stroke-linecap="round">
        <path class="sm-wipe" pathLength="100" d="M26 50 Q176 18 320 42 T614 28" stroke="#180e31" stroke-width="8.5"/>
        <path class="sm-wipe" pathLength="100" d="M26 50 Q176 18 320 42 T614 28" stroke="url(#sm-ob-arc)" stroke-width="4.2"/>
      </g>
      <g class="sm-ob-book" stroke="#180e31" stroke-linejoin="round" stroke-linecap="round">
        <path d="M284 42 Q302 34 320 44 V63 Q302 53 284 61 Z" fill="#f2a22e" stroke-width="3.2"/>
        <path d="M356 42 Q338 34 320 44 V63 Q338 53 356 61 Z" fill="#df881e" stroke-width="3.2"/>
        <path d="M288 38 Q304 30 320 41 V58 Q304 48 288 56 Z" fill="#fff6e2" stroke-width="2.6"/>
        <path d="M352 38 Q336 30 320 41 V58 Q336 48 352 56 Z" fill="#ffebc4" stroke-width="2.6"/>
        <g class="sm-ob-leaf">
          <path d="M320 41 Q336 28 350 36 V53 Q336 45 320 57 Z" fill="#fffaf0" stroke-width="2.4"/>
        </g>
      </g>
      <g class="sm-ob-pop1" stroke="#180e31" stroke-linejoin="round">
        <path d="M298 30 C289 24 288 15 293 12 C296 10 298 13.5 298 15.5 C298 13.5 300 10 303 12 C308 15 307 24 298 30 Z" fill="#ff559d" stroke-width="2.4"/>
      </g>
      <g class="sm-ob-pop2" stroke="#180e31" stroke-linejoin="round">
        <polygon points="342,9 345,16 352.5,16.8 346.8,21.8 348.5,29 342,25.2 335.5,29 337.2,21.8 331.5,16.8 339,16" fill="#ffc145" stroke-width="2.4"/>
      </g>
    </svg>`;
}

/** Miniature incoming-mode emblem inside the Mix score handoff crest. @param {{ modeId: string | null }} props */
function MiniModeGlyph({ modeId }) {
  if (modeId === "rapid-fire") {
    return html`<path d="M582 22 L569 37 H578 L573 50 L589 34 H580 Z" fill="#ffc145" stroke="#180e31" stroke-width="2.4" stroke-linejoin="round"/>`;
  }
  if (modeId === "bluff") {
    return html`
      <g stroke="#180e31" stroke-width="2.2" stroke-linejoin="round">
        <rect x="568" y="25" width="15" height="21" rx="3" transform="rotate(-12 575 36)" fill="#ff4d9e"/>
        <rect x="577" y="25" width="15" height="21" rx="3" transform="rotate(10 584 36)" fill="#ffc145"/>
        <polygon points="584,31 588,36 584,41 580,36" fill="#52f5e6" stroke-width="1.5"/>
      </g>`;
  }
  if (modeId === "music-year") {
    return html`
      <g>
        <circle cx="580" cy="36" r="14" fill="#181336" stroke="#42f5e6" stroke-width="2.2"/>
        <circle cx="580" cy="36" r="6" fill="#ff6996" stroke="#180e31" stroke-width="1.8"/>
        <circle cx="580" cy="36" r="2.2" fill="#ffe570"/>
      </g>`;
  }
  if (modeId === "draw") {
    return html`
      <g transform="translate(580 36) rotate(-42)" stroke="#180e31" stroke-width="2.2" stroke-linejoin="round">
        <rect x="-6" y="-4.5" width="16" height="9" rx="1.5" fill="#ffc145"/>
        <rect x="10" y="-4.5" width="5" height="9" rx="1.5" fill="#ff629d"/>
        <path d="M-6 -4.5 V4.5 L-15 0 Z" fill="#45f7e4"/>
      </g>`;
  }
  return html`
    <g stroke="#180e31" stroke-width="2.2" stroke-linejoin="round">
      <path d="M566 31 Q573 27 580 32 V44 Q573 39 566 43 Z" fill="#fff6e2"/>
      <path d="M594 31 Q587 27 580 32 V44 Q587 39 594 43 Z" fill="#ffc145"/>
    </g>`;
}

/** Mix score interstitial handoff bridge connecting outgoing and incoming mode colors. */
function HandoffSvg({ toMode }) {
  return html`
    <svg class="sm-svg sm-handoff" width="0" height="0" viewBox="0 0 640 72" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="sm-ho-grad" x1="0" y1="0" x2="1" y2="0">
          <stop class="sm-stop-from" offset="0" stop-color="#ffc145"/>
          <stop offset=".5" stop-color="#ffc145"/>
          <stop class="sm-stop-to" offset="1" stop-color="#42f5e6"/>
        </linearGradient>
      </defs>
      <g fill="none" stroke-linecap="round">
        <path class="sm-ho-line" pathLength="100" d="M46 36 H554" stroke="#180e31" stroke-width="9"/>
        <path class="sm-ho-line" pathLength="100" d="M46 36 H554" stroke="url(#sm-ho-grad)" stroke-width="4.4"/>
      </g>
      <circle class="sm-ho-start" cx="46" cy="36" r="10" stroke="#180e31" stroke-width="3.2"/>
      <g class="sm-ho-chev" fill="none" stroke="#fff6cf" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round">
        <path class="sm-ho-c1" d="M238 26 L250 36 L238 46"/>
        <path class="sm-ho-c2" d="M312 26 L324 36 L312 46"/>
        <path class="sm-ho-c3" d="M386 26 L398 36 L386 46"/>
      </g>
      <g class="sm-ho-badge">
        <circle cx="580" cy="36" r="24" fill="#140f2b" stroke="#180e31" stroke-width="4.4"/>
        <circle class="sm-ho-ring" cx="580" cy="36" r="21" fill="none" stroke-width="3"/>
        <${MiniModeGlyph} modeId=${toMode} />
      </g>
      <g class="sm-sp" stroke="#180e31" stroke-linejoin="round">
        <path d="M542 12 Q543.5 17.5 549 19 Q543.5 20.5 542 26 Q540.5 20.5 535 19 Q540.5 17.5 542 12 Z" fill="#ffe159" stroke-width="1.8"/>
        <path d="M618 46 Q619.4 51 624.4 52.4 Q619.4 53.8 618 58.8 Q616.6 53.8 611.6 52.4 Q616.6 51 618 46 Z" fill="#63fff0" stroke-width="1.7"/>
      </g>
    </svg>`;
}

/** Score interstitial highlight SVG (shakeup, surge, or finale). @param {{ variant: string }} props */
function ScoreBeatSvg({ variant }) {
  if (variant === "shakeup") {
    return html`
      <svg class="sm-svg sm-s-shakeup" width="0" height="0" viewBox="0 0 640 72" aria-hidden="true" focusable="false">
        <g fill="none" stroke-linecap="round">
          <path class="sm-wipe" pathLength="100" d="M32 50 Q176 12 320 38 T608 24" stroke="#180e31" stroke-width="8.5"/>
          <path class="sm-wipe" pathLength="100" d="M32 50 Q176 12 320 38 T608 24" stroke="#ffc145" stroke-width="4.2"/>
          <path class="sm-wipe sm-wipe2" pathLength="100" d="M32 24 Q176 58 320 36 T608 50" stroke="#42f5e6" stroke-width="3.2"/>
        </g>
        <g class="sm-crown" stroke="#180e31" stroke-linejoin="round">
          <path d="M294 50 L290 22 L307 34 L320 14 L333 34 L350 22 L346 50 Z" fill="#ffc145" stroke-width="3.8"/>
          <rect x="294" y="48" width="52" height="8" rx="3" fill="#ff8a3d" stroke-width="3"/>
          <circle cx="320" cy="37" r="4.5" fill="#42f5e6" stroke-width="2"/>
          <circle cx="290" cy="19" r="3.4" fill="#fff5b8" stroke-width="1.8"/>
          <circle cx="320" cy="11" r="3.8" fill="#fff5b8" stroke-width="1.8"/>
          <circle cx="350" cy="19" r="3.4" fill="#fff5b8" stroke-width="1.8"/>
        </g>
        <g class="sm-sp" stroke="#180e31" stroke-linejoin="round">
          <path d="M244 18 Q245.5 23.5 251 25 Q245.5 26.5 244 32 Q242.5 26.5 237 25 Q242.5 23.5 244 18 Z" fill="#ffe159" stroke-width="1.8"/>
          <path d="M396 40 Q397.5 45.5 403 47 Q397.5 48.5 396 54 Q394.5 48.5 389 47 Q394.5 45.5 396 40 Z" fill="#63fff0" stroke-width="1.8"/>
        </g>
      </svg>`;
  }
  if (variant === "surge") {
    return html`
      <svg class="sm-svg sm-s-surge" width="0" height="0" viewBox="0 0 640 72" aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id="sm-sg-line" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stop-color="#ff5ca8" stop-opacity="0"/>
            <stop offset=".32" stop-color="#ff5ca8"/>
            <stop offset=".68" stop-color="#ffc145"/>
            <stop offset="1" stop-color="#42f5e6" stop-opacity="0"/>
          </linearGradient>
        </defs>
        <g fill="none" stroke-linecap="round">
          <path class="sm-wipe" pathLength="100" d="M28 42 L612 30" stroke="#180e31" stroke-width="8.5"/>
          <path class="sm-wipe" pathLength="100" d="M28 42 L612 30" stroke="url(#sm-sg-line)" stroke-width="4.4"/>
        </g>
        <g stroke="#180e31" stroke-width="3" stroke-linejoin="round">
          <polygon class="sm-pip sm-pip1" points="274,20 288,36 274,52 260,36" fill="#42f5e6"/>
          <polygon class="sm-pip sm-pip2" points="320,12 338,36 320,60 302,36" fill="#ffc145"/>
          <polygon class="sm-pip sm-pip3" points="366,20 380,36 366,52 352,36" fill="#ff5ca8"/>
        </g>
        <g class="sm-sp" stroke="#180e31" stroke-linejoin="round">
          <path d="M222 24 Q223.5 29.5 229 31 Q223.5 32.5 222 38 Q220.5 32.5 215 31 Q220.5 29.5 222 24 Z" fill="#ffe159" stroke-width="1.8"/>
          <path d="M418 30 Q419.5 35.5 425 37 Q419.5 38.5 418 44 Q416.5 38.5 411 37 Q416.5 35.5 418 30 Z" fill="#63fff0" stroke-width="1.8"/>
        </g>
      </svg>`;
  }
  return html`
    <svg class="sm-svg sm-s-finale" width="0" height="0" viewBox="0 0 640 72" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="sm-fn-grad" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="#ffc145" stop-opacity="0"/>
          <stop offset=".22" stop-color="#ffc145"/>
          <stop offset=".5" stop-color="#fff4b3"/>
          <stop offset=".78" stop-color="#ff5ca8"/>
          <stop offset="1" stop-color="#42f5e6" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <g fill="none" stroke-linecap="round">
        <path class="sm-wipe" pathLength="100" d="M24 38 Q172 16 320 38 T616 34" stroke="#180e31" stroke-width="8.5"/>
        <path class="sm-wipe" pathLength="100" d="M24 38 Q172 16 320 38 T616 34" stroke="url(#sm-fn-grad)" stroke-width="4.4"/>
      </g>
      <g stroke="#180e31" stroke-linejoin="round">
        <path class="sm-star sm-st1" d="M178 20 Q180 28 188 30 Q180 32 178 40 Q176 32 168 30 Q176 28 178 20 Z" fill="#42f5e6" stroke-width="2"/>
        <path class="sm-star sm-st2" d="M250 18 Q252.4 27.6 262 30 Q252.4 32.4 250 42 Q247.6 32.4 238 30 Q247.6 27.6 250 18 Z" fill="#ff73b4" stroke-width="2.2"/>
        <path class="sm-star sm-st3" d="M320 8 Q323.5 22.5 338 26 Q323.5 29.5 320 44 Q316.5 29.5 302 26 Q316.5 22.5 320 8 Z" fill="#ffe159" stroke-width="2.6"/>
        <path class="sm-star sm-st2" d="M390 18 Q392.4 27.6 402 30 Q392.4 32.4 390 42 Q387.6 32.4 378 30 Q387.6 27.6 390 18 Z" fill="#5ef2a8" stroke-width="2.2"/>
        <path class="sm-star sm-st1" d="M462 20 Q464 28 472 30 Q464 32 462 40 Q460 32 452 30 Q460 28 462 20 Z" fill="#c178ff" stroke-width="2"/>
      </g>
    </svg>`;
}

/** @param {{ cue: MotionCue }} props */
function CueArtwork({ cue }) {
  if (cue.kind === "logo") return html`<${LogoOpeningSvg} />`;
  if (cue.kind === "handoff") return html`<${HandoffSvg} toMode=${cue.toMode} />`;
  if (cue.kind === "scores") return html`<${ScoreBeatSvg} variant=${cue.variant} />`;
  if (cue.variant === "rapid-fire") return html`<${ModeRapidFireSvg} />`;
  if (cue.variant === "bluff") return html`<${ModeBluffSvg} />`;
  if (cue.variant === "music-year") return html`<${ModeMusicSvg} />`;
  if (cue.variant === "draw") return html`<${ModeDrawSvg} />`;
  return html`<${ModeOpenBookSvg} />`;
}

/**
 * Mounts inside .room in room-view.js.
 * Observes existing HostView transitions without modifying state, timers, or layout.
 * @param {{ game: HostView }} props
 */
export function ShowMotion({ game }) {
  const trackerRef = useRef(/** @type {ReturnType<typeof createMotionTracker> | null} */ (null));
  if (!trackerRef.current) trackerRef.current = createMotionTracker(game);

  const [cue, setCue] = useState(/** @type {MotionCue | null} */ (null));
  const lastCueIdRef = useRef(0);
  const remainingRef = useRef(0);

  const room = game ? game.room : "";
  const stage = game ? game.stage : "lobby";
  const phaseId = game ? game.phaseId : -1;
  const modeId = game && game.mode ? game.mode.id : "";
  const paused = Boolean(game && game.paused);

  useLayoutEffect(() => {
    const step = stepMotionTracker(trackerRef.current, game, wantsLessMotion());
    if (step.action === "clear") setCue(null);
    else if (step.action === "cue") setCue(step.cue);
  }, [room, stage, phaseId, modeId, paused]);

  // Clear immediately if the user enables reduced motion mid-cue.
  useEffect(() => {
    if (typeof matchMedia !== "function") return undefined;
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => {
      if (query.matches) setCue(null);
    };
    if (typeof query.addEventListener === "function") {
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    }
    return undefined;
  }, []);

  // Pause-aware one-shot cleanup timer so finished SVG cues unmount cleanly.
  useEffect(() => {
    if (!cue) {
      lastCueIdRef.current = 0;
      remainingRef.current = 0;
      return undefined;
    }
    if (lastCueIdRef.current !== cue.id) {
      lastCueIdRef.current = cue.id;
      remainingRef.current = cue.durationMs + 20;
    }
    if (paused) return undefined;
    if (remainingRef.current <= 0) {
      setCue(null);
      return undefined;
    }
    const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    const timer = setTimeout(() => {
      remainingRef.current = 0;
      setCue(null);
    }, remainingRef.current);
    return () => {
      clearTimeout(timer);
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      remainingRef.current = Math.max(0, remainingRef.current - (now - startedAt));
    };
  }, [cue, paused]);

  if (!cue || wantsLessMotion()) return null;

  const slot = cue.kind === "logo" ? "is-logo" : "is-ribbon";
  return html`
    <div key=${cue.id} class=${"show-motion " + slot} aria-hidden="true"
      data-cue=${cue.kind} data-variant=${cue.variant}
      data-from=${cue.fromMode || null} data-to=${cue.toMode || null}
      data-flip=${cue.flip ? "true" : null} data-compact=${cue.compact ? "true" : null}>
      <${CueArtwork} cue=${cue} />
    </div>
  `;
}
