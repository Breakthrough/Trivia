// One screen on both devices. Only the host opens files and accounts.
import { html, useLayoutEffect, useRef, useState } from "./lib.js";
import { mixFor, mixes } from "../game/music-mixes.js";
import { games, cycles, minimumPlayers, selectedGames } from "../game/show-options.js";
import { marquee } from "./marquee.js";
import { MixPicker } from "./mix-picker.js";
import { gameArt } from "./game-art.js";

const cards = {
  "rapid-fire": ["Rapid Fire", "Trivia and bonus spins"],
  bluff: ["Hogwash", "Sell a convincing lie"],
  "music-year": ["Music", "Name the song or date it"],
  draw: ["Fine Line", "Draw the difference"],
  "open-book": ["Open Book", "Guess what friends said"],
};
const counts = { "rapid-fire": [6, 10], bluff: [2, 4], draw: [4, 8], "open-book": [4, 6] };
const names = { triviaLevel: "trivia-level", bluffLevel: "bluff-level", decoyMode: "decoy-mode", guessMode: "guess-mode" };
const rule = {
  "rapid-fire": "Pick an answer. Faster correct picks earn more.",
  bluff: "Write a fake answer, then spot the truth.",
  draw: "Sketch in 45 seconds. No letters or numbers.",
  "open-book": "Answer in private. Then guess what your friends said.",
};
const sourceLabel = { text: "Text clues", files: "Host audio", videos: "TV player", dj: "DJ player" };

function Dialog({ title, close, children }) {
  const box = useRef(null);
  useLayoutEffect(() => {
    const element = box.current;
    const trigger = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  return html`<dialog ref=${box} aria-labelledby="picker-title" class="picker-dialog"
    onCancel=${(e) => { e.preventDefault(); close(); }}>
    <header><h2 id="picker-title">${title}</h2>
      <button class="btn" type="button" onClick=${close}>Done</button></header>
    ${children}
  </dialog>`;
}

export function Setup({ settings: s, tone, connected, change, editSongs, useCatalog, start, canStart, final, previous, away }) {
  const host = Boolean(editSongs);
  const [panel, show] = useState("");
  const mode = s.selected;
  const mixing = mode === "mix";
  const music = mode === "music-year";
  const ids = selectedGames(s);
  const single = useRef(mixing ? ids[0] || "rapid-fire" : mode);
  const nameOf = (id) => id === "bluff" && tone !== "family" ? "Bulls**t" : cards[id][0];
  const need = Math.max(2, ...ids.map((id) => minimumPlayers(id, s.decoyMode)));
  const disabled = away || s.busy;
  const custom = ["custom", "audio"].includes(s.mix);
  const category = s.mix === "custom" ? "Playlist" : s.mix === "audio" ? "My files" : mixFor(s.mix).label;
  const sizes = s.mixCounts?.split(",").map(Number);
  const available = s.trackCount || sizes?.[mixes.findIndex((m) => m.id === s.mix)];
  const count = mixing ? ids.length * s.cycles
    : music ? Math.min(s.targetCount, available ?? Infinity) : counts[mode][s.length === "short" ? 0 : 1];
  const short = mixing && ids.includes("music-year") && available != null && available < s.cycles;
  const few = mixing && ids.length < 2;
  const order = ids.map(nameOf).join("  /  ");
  const unit = music ? "track" : mode === "draw" ? "drawing" : mode === "bluff" ? "prompt" : "question";
  const amount = count + " " + unit + (count === 1 ? "" : "s");
  const reason = few ? "Choose at least two games." : short ? "Pick fewer questions per game or add more songs."
    : connected < need ? nameOf(ids.find((id) => minimumPlayers(id, s.decoyMode) === need)) + " needs " + need + " players." : "";
  const hint = mixing ? order || "Pick games in the order you want to play." : music
    ? sourceLabel[s.source] + (s.source === "text" ? host ? " only. Add music in Songs & audio." : " only. The host can add audio."
      : s.source === "videos" ? " may show titles and dates." : " ready.")
    : rule[mode];

  useLayoutEffect(() => {
    if (!mixing) single.current = mode;
    show("");
  }, [mode, s.busy]);

  const switchLineup = (id) => {
    const list = ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id];
    change("lineup", list.join(","));
  };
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
  const pickCategory = html`<${MixPicker} mix=${s.mix} counts=${sizes} disabled=${disabled}
    choose=${(id) => { change("mix", id); if (!mixing) show(""); }} />`;
  function options(id) {
    switch (id) {
      case "rapid-fire": return choices("triviaLevel", "Difficulty", [["mixed", "Mixed"], ["easy", "Easy"], ["medium", "Medium"], ["hard", "Hard"]]);
      case "bluff": return choices("bluffLevel", "Difficulty", [["medium", "Medium"], ["hard", "Hard"]]);
      case "open-book": return choices("decoyMode", "Wrong answers", [["blend", "Blend"], ["room", "Room only (5+)"], ["forge", "Written (4+)"]]);
      case "music-year": return html`
        ${!mixing && !custom && html`<button class="btn genre-button" id="choose-category" type="button"
          disabled=${disabled} onClick=${() => show("category")} aria-haspopup="dialog">
          <small>Genre or decade</small>${category} <span aria-hidden="true">\u25be</span></button>`}
        ${choices("guessMode", "Guess", [["title", "Title", !s.canTwoPicks], ["year", "Date", !s.canDate], ["both", "Both", !s.canBoth]])}
        ${s.guessMode !== "title" && choices("difficulty", "Date", [["easy", "Decade", s.mix.startsWith("era-")], ["hard", "Year"]])}
        ${!mixing && choices("targetCount", "Tracks", [5,10,15,20].map((n) => [n, n]))}`;
      default: return null;
    }
  }
  return html`<div class="setup" data-setup=${mode}>
    <div class="setup-nav">
      <div class="setup-kind" role="group" aria-label="Game format">
        <button type="button" id="choose-one" aria-pressed=${String(!mixing)}
          disabled=${disabled} onClick=${() => change("selected", single.current)}>One game</button>
        <button type="button" id="choose-mix" aria-pressed=${String(mixing)}
          disabled=${disabled} onClick=${() => change("selected", "mix")}>Mix games</button>
      </div>
      ${mixing ? html`<span class="setup-help">Pick in order</span>
        <button id="lineup-all" class="text-action" type="button" disabled=${disabled}
          onClick=${() => change("lineup", games.join(","))}>All five</button>
        <button id="lineup-clear" class="text-action" type="button" disabled=${disabled || !ids.length}
          onClick=${() => change("lineup", "")}>Clear</button>` :
        html`<span class="setup-help">${connected} connected</span>`}
    </div>
    <div class="setup-picker" role="group" aria-label=${mixing ? "Select games in order" : "Choose a game"}>
      ${games.map((id) => {
        const picked = ids.indexOf(id);
        const contents = html`${marquee(id)}
          <span><strong>${nameOf(id)}</strong><small>${cards[id][1]}</small></span>
          <b aria-label=${minimumPlayers(id, s.decoyMode) + " players minimum"}>${minimumPlayers(id, s.decoyMode)}+</b>
          ${mixing && picked >= 0 && html`<em aria-label=${"Position " + (picked + 1)}>${picked + 1}</em>`}`;
        return host && !mixing ? html`<label class="setup-card" key=${id}>
          <input type="radio" name="game" value=${id} checked=${mode === id} disabled=${disabled}
            onChange=${() => change("selected", id)}
            onKeyDown=${(e) => { if (e.key === "Enter") change("selected", id); }} />
          ${contents}</label>` : html`<button type="button" key=${id} class="setup-card"
            name=${mixing ? "lineup" : "selected"} value=${id} disabled=${disabled}
            aria-pressed=${String(picked >= 0)} onClick=${() => mixing ? switchLineup(id) : change("selected", id)}>${contents}</button>`;
      })}
    </div>
    <div class="setup-options" key=${mode}>
      ${mixing ? html`
        ${choices("cycles", "Questions per game", cycles.map((n) => [n,n]))}
        <button type="button" class="btn" disabled=${disabled || !ids.length} id="mix-options"
          aria-haspopup="dialog" onClick=${() => show("options")}>Game options</button>`
        : html`${options(mode)}
          ${!music && choices("length", mode === "draw" ? "Drawings" : mode === "bluff" ? "Prompts" : "Questions",
            [["short", counts[mode][0]], ["full", counts[mode][1]]])}`}
    </div>
    <div class="setup-footer">
      <div class="setup-summary" role="status">
        <strong>${disabled ? (away ? "Reconnecting" : "Host is setting up") : reason ||
          (mixing ? amount + " \u00b7 One scoreboard" : (music ? category : nameOf(mode)) + " \u00b7 " + amount)}</strong>
        <span>${hint}</span>
      </div>
      ${ids.includes("music-year") && host && html`
        ${custom && html`<button class="btn" type="button" disabled=${disabled} id="use-catalog" onClick=${useCatalog}>Built-in mixes</button>`}
        <button type="button" id="edit-songs" class="btn" aria-haspopup="dialog" disabled=${disabled}
          onClick=${editSongs}>Songs & audio</button>`}
      <button type="button" id=${host ? final ? "play-again" : "start-game" : "lead-start"} class="btn btn-primary setup-start"
        disabled=${disabled || !canStart || Boolean(reason)} onClick=${start}>
        ${few ? "Pick 2+ games" : connected < need ? "Need " + need + " players" : final && previous === mode ? "Play again"
          : mixing ? "Start mix" : "Start " + nameOf(mode)}
      </button>
    </div>
    ${panel && html`<${Dialog} title=${mixing ? "Game options" : "Choose a genre or decade"} close=${() => show("")}>
      ${mixing ? ids.map((id) => html`<section class="mix-game" key=${id}>
        <h3>${nameOf(id)}</h3>
        <div class="setup-options">${options(id)}</div>
        ${id === "music-year" && !custom && pickCategory}
        <p>${id === "music-year" ? category + " / " + sourceLabel[s.source] : rule[id]}</p>
      </section>`) : html`<div class="category-detail">${gameArt("games/music", true)}
          <p>${category} \u00b7 ${sourceLabel[s.source]}${s.source === "text" ? ". For audio, use Songs & audio." : ""}</p></div>
        ${pickCategory}`}
    </${Dialog}>`}
  </div>`;
}
