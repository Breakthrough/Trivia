// The host page of the quick game: the start screen, the buttons of the host and the screen of
// the game. host-room.js has the logic of the game. host-screens.js makes the screens.

import { longLengths } from "../game/show-options.js";
import { readFlags, saveFlagsFile } from "../host/flags.js";
import { createAudioDirector } from "../host/audio-director.js";
import { createSoundPanel } from "../host/sound-panel.js";
import { showBuild, withBuild } from "../shared/build.js";
import { isRoomCode, makeRoomCode } from "../shared/codes.js";
import { deriveRoomKeys } from "../shared/crypto.js";
import { el, keepAwake } from "./dom.js";
import { HostRoom, MODE, readSavedRoom } from "./host-room.js";
import { animateWheel, finalScreen, lobbyScreen, pausedBanner, phaseScreen, updateTimer } from "./host-screens.js";

const app = /** @type {HTMLElement} */ (document.getElementById("app"));
const controls = /** @type {HTMLElement} */ (document.getElementById("controls"));
const root = document.documentElement;

/** @type {HostRoom | null} */
let room = null;
const audio = createAudioDirector((event) => room?.dispatch(event));
const sound = createSoundPanel(audio, undefined, { onVoiceChange: () => { if (room) render(true); } });

function activateSound() {
  audio.unlock();
  sound.activate();
}

function resume() {
  sound.activate();
  room?.resume();
}

/** @type {any[]} */
let items = [];
/** The key of the screen that the page shows now. */
let shownKey = "";
/** The time of the first click on "New game" during a game. */
let stopTimer = null;

/** @returns {Promise<any[]>} The items of the trivia pack. */
async function loadPack() {
  const url = new URL("../../content/packs/trivia.json", import.meta.url);
  const response = await fetch(withBuild(url.href));
  if (!response.ok) throw new Error("The question pack did not load (" + response.status + ").");
  return response.json();
}

function joinUrl(code) {
  const url = new URL("../", location.href);
  url.search = "?join=" + code;
  url.hash = "";
  return url.href;
}

function radio(name, value, label, checked) {
  return el("label.choice", null, el("input", { type: "radio", name, value, checked: Boolean(checked) }), el("span", { textContent: label }));
}

function showStart(problem) {
  root.dataset.screen = "start";
  const adult = /** @type {HTMLInputElement} */ (el("input", { type: "checkbox", id: "adult" }));
  const ratings = el("div.choices", { hidden: true }, radio("rating", "cheeky", "Cheeky", true), radio("rating", "rated", "R-rated"));
  adult.addEventListener("change", () => {
    ratings.hidden = !adult.checked;
  });
  const button = el("button.button.start", { type: "submit", textContent: "Start a room" });
  const form = el("form.card.setup", { autocomplete: "off" },
    el("p.eyebrow", { textContent: "PARTY LINE - 2 to 10 players" }),
    el("h1", { textContent: "Rapid Fire" }),
    el("fieldset", null,
      el("legend", { textContent: "Rating" }),
      el("p.muted", { textContent: "All ages, unless you turn on 18+ mode." }),
      el("label.choice", null, adult, el("span", { textContent: "18+ mode" })),
      ratings),
    el("fieldset", null,
      el("legend", { textContent: "Length" }),
      radio("length", "short", "Short - " + MODE.itemCount("short") + " questions", true),
      radio("length", "full", "Full - " + MODE.itemCount("full") + " questions"),
      ...longLengths.map((n) => radio("length", n, n + " questions"))),
    el("label.choice", null, el("input", { type: "checkbox", name: "voice", checked: true }),
      el("span", { textContent: "Read questions and answers aloud" })),
    button,
    problem ? el("p.warning", { textContent: problem }) : null);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!items.length) {
      location.reload();
      return;
    }
    const data = new FormData(/** @type {HTMLFormElement} */ (form));
    audio.setEnabled(data.has("voice"));
    activateSound();
    const settings = {
      voice: audio.isEnabled(),
      tone: adult.checked ? String(data.get("rating")) : "family",
      length: /** @type {import("../game/types.js").Length} */ (data.get("length") || "short"),
    };
    /** @type {HTMLButtonElement} */ (button).disabled = true;
    const code = makeRoomCode();
    history.replaceState(null, "", "?room=" + code);
    openRoom(code, settings, null);
  });
  app.replaceChildren(form);
  if (!items.length) button.textContent = "Retry loading questions";
  controls.replaceChildren();
}

async function openRoom(code, settings, saved) {
  try {
    const keys = await deriveRoomKeys(code);
    room = new HostRoom({ keys, items, settings, saved, audio, onChange: render, onFlag: () => render(true) });
    shownKey = "";
    render();
  } catch (error) {
    showStart(error instanceof Error ? error.message : String(error));
  }
}

function render(force) {
  if (!room) return;
  const view = room.view();
  sound.syncGame(view);
  const key = JSON.stringify([view, room.relayOpen], (name, value) => (name === "remainingMs" ? undefined : value));
  if (force === true || key !== shownKey) {
    shownKey = key;
    app.replaceChildren(screen(view));
    showControls(view);
  }
  root.dataset.screen = view.stage === "playing" ? view.phase.name : view.stage;
  root.dataset.number = view.mode ? String(view.mode.view.number) : "";
  root.dataset.paused = view.paused ? "1" : "";
  updateTimer(app, view);
  if (view.phase?.name === "wheel") animateWheel(app, view.phase.totalMs - view.phase.remainingMs);
}

function screen(view) {
  const current = /** @type {HostRoom} */ (room);
  if (view.stage === "lobby") {
    return lobbyScreen(view, {
      joinUrl: joinUrl(view.room),
      relayOpen: current.relayOpen,
      settings: current.settings,
      count: MODE.itemCount(current.settings.length),
      onStart: () => { activateSound(); current.startGame(); },
      onRemove: (seatId) => current.removeSeat(seatId),
    });
  }
  if (view.stage === "final") return finalScreen(view);
  return el("div.stack", null, view.paused ? pausedBanner(resume) : null, phaseScreen(view),
    current.relayOpen ? null : el("p.warning", { textContent: "Connecting to the relay..." }));
}

function control(text, onclick, disabled) {
  return el("button.mini", { type: "button", textContent: text, disabled: Boolean(disabled), onclick });
}

function showControls(view) {
  const current = /** @type {HostRoom} */ (room);
  const flags = readFlags().length;
  const playing = view.stage === "playing";
  const newGame = control(playing && stopTimer ? "Click again to stop" : "New game", () => {
    // A second click stops a game in play, so one wrong click does not stop it.
    if (playing && !stopTimer) {
      stopTimer = setTimeout(() => {
        stopTimer = null;
        showControls(current.view());
      }, 3000);
      showControls(view);
      return;
    }
    clearTimeout(stopTimer);
    stopTimer = null;
    current.newGame();
  }, view.stage === "lobby");
  controls.replaceChildren(
    control("Sound & music", sound.open),
    control(audio.isEnabled() ? "Mute voice" : "Enable voice", () => {
      sound.toggleVoice();
      current.settings.voice = audio.isEnabled();
      current.save();
      render(true);
    }),
    view.paused ? control("Continue", resume) : control("Pause", () => current.pause(), !view.actions.pause),
    control("Skip question", () => current.dispatch({ type: "skipQuestion", phaseId: view.phaseId }), !view.actions.skipQuestion),
    control("Flag question", () => current.dispatch({ type: "flagItem", phaseId: view.phaseId }), !view.actions.flagItem),
    control("Save flagged questions (" + flags + ")", () => saveFlagsFile(), flags === 0),
    newGame,
  );
}

async function start() {
  showBuild();
  keepAwake();
  try {
    items = await loadPack();
  } catch (error) {
    showStart(error instanceof Error ? error.message : String(error));
    return;
  }
  const code = new URLSearchParams(location.search).get("room");
  const saved = isRoomCode(code) ? readSavedRoom(code) : null;
  if (saved) {
    const settings = saved.settings || { tone: saved.state.tone, length: "short" };
    if (settings.voice === false) audio.setEnabled(false);
    await openRoom(code, settings, saved);
  } else {
    showStart();
  }
}

start();
