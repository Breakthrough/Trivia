import { gameArt } from "./game-art.js";
// One set of choices for the host and lead. Only the host opens files and accounts.
import { html, useLayoutEffect, useRef, useState } from "./lib.js";
import { mixFor, mixes } from "../game/music-mixes.js";
import { withBuild } from "../shared/build.js";

const titles = {
  "rapid-fire": ["Rapid Fire", "Trivia and bonus spins", "emblems/rapid-fire"],
  bluff: ["Hogwash", "Sell a convincing lie", "emblems/hogwash"],
  "music-year": ["Music", "Name the song or date it", "games/music"],
  draw: ["Fine Line", "Draw the difference", "games/draw"],
  "open-book": ["Open Book", "How well do you know them?", "games/open-book"],
};
const counts = { "rapid-fire": [6, 10], bluff: [2, 4], draw: [4, 8], "open-book": [4, 6] };
const names = { triviaLevel: "trivia-level", bluffLevel: "bluff-level", decoyMode: "decoy-mode", guessMode: "guess-mode" };
const rules = {
  "rapid-fire": "Answer on your phone. Speed counts, and a spin can change the lead.",
  bluff: "Write a fake answer, then find the truth among your friends' lies.",
  draw: "One player sketches. Everyone else picks which of six lookalikes it is.",
  "open-book": "Answer a few questions in private. Then guess what your friends said. You can pass.",
};
const preset = { blend: "Blend", room: "Room only", forge: "Written decoys" };
const sourceLabel = { text: "Text clues", files: "Host audio", videos: "TV player", dj: "DJ player" };

function art(file, review = false) {
  if (file.startsWith("games/")) return gameArt(file, review);
  const url = withBuild(new URL("../../img/" + file + ".svg", import.meta.url).href);
  return html`<img class="setup-art" src=${url} alt="" />`;
}

export function Setup({ settings: s, tone, connected, change, editSongs, start, canStart, final, previous, away }) {
  const host = Boolean(editSongs);
  const [step, go] = useState(1);
  const nav = useRef(null);
  const last = useRef(s.selected);
  const active = useRef(step);
  const mode = s.selected;
  const music = mode === "music-year";
  const book = mode === "open-book";
  const nameOf = (id) => id === "bluff" && tone !== "family" ? "Bulls**t" : titles[id][0];
  const need = book ? { room: 5, forge: 4, blend: 3 }[s.decoyMode] : mode === "bluff" ? 3 : 2;
  const disabled = away || s.busy;
  const count = music ? Math.min(s.targetCount, s.trackCount || Infinity) : counts[mode][s.length === "short" ? 0 : 1];
  const target = s.difficulty === "easy" ? "decade" : "year";
  const guess = s.guessMode === "both" ? "Title + " + target : s.guessMode === "title" ? "Title" : target === "year" ? "Year" : "Decade";
  const category = s.mix === "custom" ? "Playlist" : s.mix === "audio" ? "My files" : mixFor(s.mix).label;
  const detail = music ? [category, sourceLabel[s.source], guess].join(" / ") : book ? preset[s.decoyMode]
    : mode === "draw" ? "45s per drawing" : mode === "bluff" ? s.bluffLevel : s.triviaLevel;
  const unit = music ? "track" : mode === "draw" ? "drawing" : mode === "bluff" ? "prompt" : "question";
  const amount = count + " " + unit + (count === 1 ? "" : "s");
  const summary = amount + " / " + detail;
  const status = music ? (s.source === "text" ? "Text clues only. Match your audio or videos in Songs & audio."
    : s.source === "videos" ? "The TV player may show the title or date. A separate DJ screen hides clues."
    : "Listen closely. Each correct pick earns 1,000 points.") : rules[mode];

  useLayoutEffect(() => {
    if (last.current !== mode) {
      last.current = mode;
      go(2);
    }
  }, [mode]);
  useLayoutEffect(() => {
    if (active.current !== step) {
      active.current = step;
      nav.current?.querySelector('[aria-current="step"]')?.focus({ preventScroll: !host });
      if (!host) window.scrollTo(0, 0);
    }
  }, [step]);

  function select(id) {
    if (mode !== id) change("selected", id);
    go(2);
  }
  function browse(event) {
    const directions = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };
    if (event.key === "Enter") {
      event.preventDefault();
      select(event.currentTarget.value);
      return;
    }
    const dir = directions[event.key];
    if (!dir) return;
    // Browse the radio group without moving the keyboard into Options.
    event.preventDefault();
    const group = event.currentTarget.closest(".setup-picker");
    const games = [...group.querySelectorAll("input")];
    const next = games[(games.indexOf(event.currentTarget) + dir + games.length) % games.length];
    last.current = next.value;
    change("selected", next.value);
    next.focus();
  }
  function choices(key, label, options) {
    return html`<fieldset class="setup-group"><legend>${label}</legend>
      <div class="setup-row">
        ${options.map(([value, text, blocked]) => host
          ? html`<label class="setup-choice" key=${value}>
              <input type="radio" name=${names[key] || key} value=${value} checked=${s[key] === value}
                disabled=${disabled || blocked} onChange=${() => change(key, value)} />
              <span>${text}</span></label>`
          : html`<button key=${value} type="button" class="setup-choice" name=${key} value=${value}
              disabled=${disabled || blocked} aria-pressed=${String(s[key] === value)}
              onClick=${() => change(key, value)}>${text}</button>`)}
      </div></fieldset>`;
  }
  const length = music ? null : choices("length", "Length", [
    ["short", "Short (" + counts[mode][0] + ")"], ["full", "Full (" + counts[mode][1] + ")"],
  ]);
  return html`<div class="setup" data-setup=${step}>
    <nav ref=${nav} class="setup-nav" aria-label="Game setup">
      ${art("games/step")}
      ${["Game", "Options", "Ready"].map((label, i) => html`
        <button type="button" data-step=${i + 1} key=${i} aria-current=${step === i + 1 ? "step" : null}
          disabled=${disabled} onClick=${() => go(i + 1)}><b>${i + 1}</b>${label}</button>`)}
    </nav>
    <div class="setup-picker" role="group" aria-label="Choose a game" hidden=${step !== 1}>
      ${Object.entries(titles).map(([id, [, caption, file]]) => {
        const contents = html`${art(file)}
          <span><strong>${nameOf(id)}</strong><small>${caption}</small></span>
          <b>${["bluff", "open-book"].includes(id) ? "3+" : "2+"}</b>`;
        return host ? html`<label class="setup-card" key=${id}>
          <input type="radio" name="game" value=${id} checked=${mode === id} disabled=${disabled}
            onKeyDown=${browse} onClick=${() => select(id)} />
          ${contents}</label>` : html`<button type="button" key=${id} class="setup-card" name="selected" value=${id}
            disabled=${disabled} aria-pressed=${String(mode === id)} onClick=${() => select(id)}>${contents}</button>`;
      })}
    </div>
    ${step === 2 && html`<div class="setup-options">
      ${music ? html`
        ${!s.trackCount && html`<label class="setup-mix">Category
          <select name="mix" value=${s.mix} disabled=${disabled} onChange=${(e) => change("mix", e.currentTarget.value)}>
            ${mixes.map(({ id, label }) => html`<option key=${id} value=${id}>${label}</option>`)}
          </select></label>`}
        ${host && html`<button type="button" id="edit-songs" class="btn" disabled=${disabled} onClick=${editSongs}>Songs & audio (${count})</button>`}
        ${choices("guessMode", "Guess", [["title", "Title", !s.canTwoPicks], ["year", "Year", !s.canDate], ["both", "Both", !s.canBoth]])}
        ${s.guessMode !== "title" && choices("difficulty", "Date", [["easy", "Easy (decade)"], ["hard", "Hard (year)"]])}
        ${choices("targetCount", "Tracks", [5,10,15,20].map((n) => [n, n]))}
        ${(!s.canBoth || !s.canDate || !s.canTwoPicks) && html`<small>Title needs song names. Date picks need release years.</small>`}
      ` : mode === "rapid-fire" ? choices("triviaLevel", "Difficulty", [["mixed", "Mixed"], ["easy", "Easy"], ["medium", "Medium"], ["hard", "Hard"]])
        : mode === "bluff" ? choices("bluffLevel", "Difficulty", [["medium", "Medium"], ["hard", "Hard"]])
        : book ? choices("decoyMode", "Wrong answers", [["blend", "Blend"], ["room", "Room only (5+)"], ["forge", "Written (4+)"]])
        : html`<p>Draw on your phone. Skip letters and numbers.</p>`}
      ${length}
    </div>`}
    ${step === 3 && html`<div class="setup-review">${art(titles[mode][2], true)}
      <div><strong>${nameOf(mode)}</strong><p>${status}</p></div></div>`}
    <div class="setup-footer">
      <div class="setup-summary" role="status">
        <strong>${disabled ? (away ? "Reconnecting" : "Host is setting up") : nameOf(mode)}</strong>
        <span>${summary}</span>
      </div>
      ${step > 1 && html`<button class="btn setup-back" disabled=${disabled} onClick=${() => go(step - 1)}>Back</button>`}
      ${step < 3 && html`<button class="btn setup-next" disabled=${disabled} onClick=${() => go(step + 1)}>${step === 1 ? "Options" : "Review"}</button>`}
      <button id=${host ? final ? "play-again" : "start-game" : "lead-start"} class="btn btn-primary setup-start"
        disabled=${disabled || !canStart || connected < need} onClick=${start}>
        ${connected < need ? "Need " + need + " players" : final && previous === mode ? "Play again" : "Start game"}
      </button>
    </div>
  </div>`;
}
