// One screen on both devices. Only the host opens files and accounts.
import { html, useLayoutEffect, useRef, useState } from "./lib.js";
import { mixFor, mixes } from "../game/music-mixes.js";
import { games, cycles, longLengths, minimumPlayers, mixTotals, selectedGames, trackCounts, turnsByGame } from "../game/show-options.js";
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
const sourceLabel = { text: "Audio needed", files: "Host audio", videos: "TV player", dj: "DJ player" };

function Dialog({ title, close, children }) {
  const box = useRef(null);
  useLayoutEffect(() => {
    const element = box.current;
    const trigger = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      const next = trigger?.isConnected && !trigger.disabled ? trigger
        : element.closest(".setup")?.querySelector("#lineup-all:enabled, #choose-one:enabled, .setup-summary");
      next?.focus({ preventScroll: true });
    };
  }, []);
  return html`<dialog ref=${box} aria-labelledby="picker-title" class="picker-dialog"
    onCancel=${(e) => { e.preventDefault(); close(); }}>
    <header><h2 id="picker-title">${title}</h2>
      <button class="btn" type="button" onClick=${close}>Done</button></header>
    ${children}
  </dialog>`;
}

// Several taps can fit between two TV updates. Compose each tap with the
// phone's latest choices, and send the complete order. The host only accepts
// a lineup after it switches to Mix, so queue early picks until then.
function useLeadChoices(settings, apply, lead) {
  const [draft, setDraft] = useState(null);
  const pending = useRef(null);
  const orders = useRef(new Set());
  const update = (next) => {
    if (next?.lineup == null) orders.current.clear();
    pending.current = next;
    setDraft(next);
  };
  const active = lead && !settings.busy;
  const waiting = draft && Object.keys(draft).some(key => draft[key] !== settings[key]);
  useLayoutEffect(() => {
    if (!draft) return;
    // The TV can change the lineup too. Only mask echoes of our own taps.
    const hostChanged = draft.lineup != null && !orders.current.has(settings.lineup);
    if (!active || !waiting || hostChanged) {
      update(null);
      return;
    }
    // A rejected change or a simultaneous host edit must always settle.
    const timeout = setTimeout(() => update(null), 2500);
    return () => clearTimeout(timeout);
  }, [draft, active, waiting, settings.lineup]);
  useLayoutEffect(() => {
    if (active && settings.selected === "mix" && pending.current?.lineup != null) {
      apply("lineup", pending.current.lineup);
    }
  }, [settings.selected]);

  function change(key, value) {
    if (!active || (key !== "selected" && key !== "lineup")) return apply(key, value);
    if (key === "selected") {
      // Keep an unacknowledged Clear or reordering when the lead briefly
      // switches to One game. The last TV snapshot can still contain All five.
      if (apply(key, value) !== false) update({ ...pending.current, selected: value });
    } else if (settings.selected !== "mix" || apply(key, value) !== false) {
      orders.current.add(settings.lineup);
      orders.current.add(value);
      update({ ...pending.current, lineup: value });
    }
  }
  return { choices: active && draft ? { ...settings, ...draft } : settings, change, waiting,
    lineup: () => pending.current?.lineup ?? settings.lineup };
}

export function Setup({ settings, tone, connected, change: apply, editSongs, useCatalog, toggleDj, start, canStart, final, previous, away }) {
  const host = Boolean(editSongs);
  const { choices: s, change, waiting, lineup } = useLeadChoices(settings, apply, !host && !away);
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
  const category = s.mix === "custom" ? "My links" : s.mix === "audio" ? "My files" : mixFor(s.mix).label;
  const sizes = s.mixCounts?.split(",").map(Number);
  const available = s.trackCount || sizes?.[mixes.findIndex((m) => m.id === s.mix)];
  const turns = mixing && turnsByGame(ids, s.cycles, s.mixTotal);
  const count = mixing ? s.mixTotal || ids.length * s.cycles
    : music ? Math.min(s.targetCount, available ?? Infinity) : Number(s.length) || counts[mode][s.length === "short" ? 0 : 1];
  const empty = ids.includes("music-year") && !s.trackCount && s.source === "text";
  const short = !empty && mixing && ids.includes("music-year") && available != null && available < turns["music-year"];
  const few = mixing && ids.length < 2;
  const blocked = s.mediaBlocked && ids.includes("music-year");
  const mediaHint = s.source === "dj"
    ? host ? "Click Connect in the DJ tab, or uncheck DJ tab." : "Ask the host to connect the DJ."
    : host ? "TV player off. Raise Player size in Sound & music." : "Ask the host to turn on the TV player.";
  const order = ids.map(nameOf).join("  /  ");
  const unit = music ? "track" : mode === "draw" ? "drawing" : mode === "bluff" ? "prompt" : "question";
  const amount = count + " " + unit + (count === 1 ? "" : "s");
  const reason = empty ? host ? "Choose Songs & audio to add playable tracks." : "Waiting for host audio." : few ? "Choose at least two games." : short ? "Pick fewer questions or add more songs."
    : connected < need ? nameOf(ids.find((id) => minimumPlayers(id, s.decoyMode) === need)) + " needs " + need + " players." : "";
  const hint = mixing ? order || "Pick games in the order you want to play." : music
    ? sourceLabel[s.source] + (s.source === "videos" ? " may show titles and dates." : " ready.")
    : rule[mode];

  useLayoutEffect(() => {
    if (!mixing) single.current = mode;
    show("");
  }, [mode, s.busy, mixing && ids.length === 0]);

  const switchLineup = (id) => {
    const current = selectedGames({ selected: "mix", lineup: lineup() });
    const list = current.includes(id) ? current.filter((other) => other !== id) : [...current, id];
    change("lineup", list.join(","));
  };
  function choices(key, label, options) {
    const active = key === "cycles" && s.mixTotal ? null : s[key];
    return html`<fieldset class="setup-group"><legend>${label}</legend>
      <div class="setup-row">
        ${options.map(([value, text, blocked]) => host
          ? html`<label class="setup-choice" key=${value}>
              <input type="radio" name=${names[key] || key} value=${value} checked=${active === value}
                disabled=${disabled || blocked} onChange=${() => change(key, value)} />
              <span>${text}</span></label>`
          : html`<button key=${value} type="button" class="setup-choice" name=${key} value=${value}
              disabled=${disabled || blocked} aria-pressed=${String(active === value)}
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
        ${!mixing && choices("targetCount", "Tracks", trackCounts.map((n) => [n, n]))}`;
      default: return null;
    }
  }
  return html`<div class="setup" data-setup=${mode} aria-busy=${String(Boolean(waiting))}>
    <div class="setup-nav">
      <div class="setup-kind" role="group" aria-label="Game format">
        <button type="button" id="choose-one" aria-pressed=${String(!mixing)}
          disabled=${disabled} onClick=${() => change("selected", single.current)}>One game</button>
        ${s.cycles != null && html`<button type="button" id="choose-mix" aria-pressed=${String(mixing)}
          disabled=${disabled} onClick=${() => change("selected", "mix")}>Mix games</button>`}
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
          <b aria-hidden="true">${minimumPlayers(id, s.decoyMode)}+</b>
          <span class="sr-only">${minimumPlayers(id, s.decoyMode)} players minimum</span>
          ${mixing && picked >= 0 && html`<em aria-hidden="true">${picked + 1}</em>
            <span class="sr-only">Position ${picked + 1}</span>`}`;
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
        ${choices("mixTotal", "Total questions", mixTotals.map((n) => [n, n]))}
        <button type="button" class="btn" disabled=${disabled || !ids.length} id="mix-options"
          aria-haspopup="dialog" onClick=${() => show("options")}>Game options</button>`
        : html`${options(mode)}
          ${!music && choices("length", mode === "draw" ? "Drawings" : mode === "bluff" ? "Prompts" : "Questions",
            [["short", counts[mode][0]], ["full", counts[mode][1]], ...longLengths.map((n) => [n,n])])}`}
    </div>
    <div class="setup-footer">
      <div class="setup-summary" role="status" tabindex="-1">
        <strong>${disabled ? (away ? "Reconnecting" : "Host is setting up") : few ? reason :
          (mixing ? amount + " \u00b7 One scoreboard" : (music ? category : nameOf(mode)) + " \u00b7 " + amount)}</strong>
        <span>${!few && reason || (blocked ? mediaHint : hint)}</span>
      </div>
      ${ids.includes("music-year") && host && html`
        ${toggleDj && (s.source === "videos" || s.source === "dj") && html`<label class="setup-choice dj-toggle">
          <input type="checkbox" id="toggle-dj" checked=${s.source === "dj"} disabled=${disabled}
            onChange=${(e) => toggleDj(e.target.checked)} />
          <span>DJ tab</span></label>`}
        ${custom && html`<button class="btn" type="button" disabled=${disabled} id="use-catalog" onClick=${useCatalog}>Built-in mixes</button>`}
        <button type="button" id="edit-songs" class="btn" aria-haspopup="dialog" disabled=${disabled}
          onClick=${editSongs}>Songs & audio</button>`}
      <button type="button" id=${host ? final ? "play-again" : "start-game" : "lead-start"} class="btn btn-primary setup-start"
        disabled=${disabled || waiting || (!host && blocked) || !canStart || Boolean(reason)} onClick=${blocked && host && s.source === "dj" ? () => toggleDj ? toggleDj(true) : editSongs() : start}>
        ${empty ? "Need audio" : few ? "Pick 2+ games" : connected < need ? "Need " + need + " players" : blocked
          ? host ? s.source === "dj" ? "Connect DJ" : "Set TV size" : "Waiting for host"
          : final && previous === mode ? "Play again"
          : mixing ? "Start mix" : "Start " + nameOf(mode)}
      </button>
    </div>
    ${panel && html`<${Dialog} title=${mixing ? "Game options" : "Choose a genre or decade"} close=${() => show("")}>
      ${mixing ? ids.map((id) => html`<section class="mix-game" key=${id}>
        <h3>${nameOf(id)}</h3>
        <div class="setup-options">${options(id)}</div>
        ${id === "music-year" && !custom && pickCategory}
        <p>${id === "music-year" ? blocked ? mediaHint : category + " / " + sourceLabel[s.source] : rule[id]}</p>
      </section>`) : html`<div class="category-detail">${gameArt("games/music", true)}
          <p>${category} \u00b7 ${sourceLabel[s.source]}${s.source === "text" ? host ? ". For audio, use Songs & audio." : ". The host can add audio." : ""}</p></div>
        ${pickCategory}`}
    </${Dialog}>`}
  </div>`;
}
