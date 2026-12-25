// The host page of the quick game: the start screen, the buttons of the host and the screen of
// the game. host-room.js has the logic of the game. host-screens.js makes the screens.

import { readFlags, saveFlagsFile } from "../host/flags.js";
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
/** @type {any[]} */
let items = [];
/** The key of the screen that the page shows now. */
let shownKey = "";
/** The time of the first click on "New game" during a game. */
let armedAt = 0;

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
    el("p.eyebrow", { textContent: "STUDIO LIVE - quick test" }),
    el("h1", { textContent: "Rapid Fire" }),
    el("fieldset", null,
      el("legend", { textContent: "Rating" }),
      el("p.muted", { textContent: "All ages, unless you turn on 18+ mode." }),
      el("label.choice", null, adult, el("span", { textContent: "18+ mode" })),
      ratings),
    el("fieldset", null,
      el("legend", { textContent: "Length" }),
      radio("length", "short", "Short - " + MODE.itemCount("short") + " questions", true),
      radio("length", "full", "Full - " + MODE.itemCount("full") + " questions")),
    button,
    problem ? el("p.warning", { textContent: problem }) : null);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = new FormData(/** @type {HTMLFormElement} */ (form));
    const settings = {
      tone: adult.checked ? String(data.get("rating")) : "family",
      length: /** @type {"short" | "full"} */ (data.get("length") === "full" ? "full" : "short"),
    };
    /** @type {HTMLButtonElement} */ (button).disabled = true;
    const code = makeRoomCode();
    history.replaceState(null, "", "?room=" + code);
    openRoom(code, settings, null);
  });
  app.replaceChildren(form);
  controls.replaceChildren();
}

async function openRoom(code, settings, saved) {
  try {
    const keys = await deriveRoomKeys(code);
    room = new HostRoom({ keys, items, settings, saved, onChange: render, onFlag: () => render(true) });
    shownKey = "";
    render();
  } catch (error) {
    showStart(error instanceof Error ? error.message : String(error));
  }
}

function render(force) {
  if (!room) return;
  const view = room.view();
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
}

function screen(view) {
  const current = /** @type {HostRoom} */ (room);
  if (view.stage === "lobby") {
    return lobbyScreen(view, {
      joinUrl: joinUrl(view.room),
      relayOpen: current.relayOpen,
      settings: current.settings,
      count: MODE.itemCount(current.settings.length),
      onStart: () => current.startGame(),
      onRemove: (seatId) => current.removeSeat(seatId),
    });
  }
  if (view.stage === "final") return finalScreen(view);
  return el("div.stack", null, view.paused ? pausedBanner(() => current.resume()) : null, phaseScreen(view),
    current.relayOpen ? null : el("p.warning", { textContent: "Connecting to the relay..." }));
}

function control(text, onclick, disabled) {
  return el("button.mini", { type: "button", textContent: text, disabled: Boolean(disabled), onclick });
}

function showControls(view) {
  const current = /** @type {HostRoom} */ (room);
  const flags = readFlags().length;
  const newGame = control("New game", (event) => {
    // A second click stops a game in play, so one wrong click does not stop it.
    if (current.state.stage === "playing" && performance.now() - armedAt > 3000) {
      armedAt = performance.now();
      /** @type {HTMLElement} */ (event.currentTarget).textContent = "Click again to stop";
      return;
    }
    armedAt = 0;
    current.newGame();
  }, view.stage === "lobby");
  controls.replaceChildren(
    view.paused ? control("Continue", () => current.resume()) : control("Pause", () => current.pause(), !view.actions.pause),
    control("Skip question", () => current.skip(), !view.actions.skipQuestion),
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
  setInterval(() => animateWheel(app), 100);
  const code = new URLSearchParams(location.search).get("room");
  const saved = isRoomCode(code) ? readSavedRoom(code) : null;
  if (saved) {
    const settings = saved.settings || { tone: saved.state.tone, length: "short" };
    await openRoom(code, settings, saved);
  } else {
    showStart();
  }
}

start();
