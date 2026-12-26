// The phone page of the quick game: the form to join, and then the controller of the player.

import { createRelayLink } from "../net/relay-link.js";
import { fitPhoneText } from "../ui/phone-type.js";
import { makePeerName } from "../net/link.js";
import { AVATARS, isAvatarId } from "../shared/avatars.js";
import { showBuild } from "../shared/build.js";
import { cleanRoomCode, isRoomCode } from "../shared/codes.js";
import { deriveRoomKeys } from "../shared/crypto.js";
import { savedNickname, saveNickname } from "../shared/nickname.js";
import { el, keepAwake, paint, playerTag } from "./dom.js";
import { LETTERS, ordinal, signed, TONE_NAMES, wedgeText } from "./labels.js";
import { cleanName, isSecret, makeSecret, NAME_MAX } from "./protocol.js";

const app = /** @type {HTMLElement} */ (document.getElementById("app"));
const root = document.documentElement;

/** The phone sends a join or an input again when the host does not confirm it in this time. */
const RESEND_MS = 2500;

let code = cleanRoomCode(new URLSearchParams(location.search).get("join"));
if (!isRoomCode(code)) code = "";

/** @type {import("../net/link.js").Link | null} */
let link = null;
/** The room of the link, or of the link that the page makes now. */
let linkCode = "";
/** @type {any} */
let view = null;
/** The time at which the view arrived, for the countdown. */
let viewAt = 0;

let secret = "";
let name = "";
let avatar = "";
/** True when the player pressed "Join", or has a seat in this room from before. */
let wantsJoin = false;
let savedThisSeat = false;
let joinSentAt = -RESEND_MS;
/** The reason why the host refused the join, or an empty text. */
let refused = "";
/** A problem with the form, or an empty text. */
let formError = "";
/** The last input that the phone sent: { phaseId, kind, value, at }. @type {any} */
let pending = null;
let shownKey = "";

// ---- Storage ---------------------------------------------------------------------------------

function readJson(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || "null");
  } catch (error) {
    return null;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    // Without storage, a reload of the page gives a new seat.
  }
}

/** Takes the seat of this phone in the room from the storage, if there is one. */
function loadSeat() {
  const saved = readJson("quick.seat." + code);
  const profile = readJson("quick.profile");
  const source = saved || profile || {};
  name = cleanName(source.name) || name;
  avatar = isAvatarId(source.avatar) ? source.avatar : avatar;
  secret = saved && isSecret(saved.seat) ? saved.seat : "";
  wantsJoin = Boolean(secret && name && avatar);
  // An automatic reclaim must not overwrite a later nickname or undo Forget.
  savedThisSeat = wantsJoin;
}

function saveSeat() {
  savedThisSeat = true;
  writeJson("quick.seat." + code, { seat: secret, name, avatar });
  writeJson("quick.profile", { name, avatar });
  form.forget.hidden = false;
}

// ---- The link --------------------------------------------------------------------------------

async function connect() {
  const wanted = code;
  linkCode = wanted;
  if (link) link.close();
  link = null;
  view = null;
  let keys;
  try {
    keys = await deriveRoomKeys(wanted);
  } catch {
    if (linkCode !== wanted) return;
    linkCode = "";
    wantsJoin = false;
    formError = "Open this game over HTTPS to connect.";
    render();
    return;
  }
  if (linkCode !== wanted) return;
  link = createRelayLink({ keys, name: makePeerName(), log: (text) => console.debug(text) });
  link.onState((state) => {
    if (state === "open" && wantsJoin) {
      sendJoin();
      if (pending) pending.at = -RESEND_MS;
    }
    render();
  });
  link.onMessage(receive);
  link.open();
  render();
}

function sendJoin() {
  if (!link || link.state !== "open") return;
  joinSentAt = performance.now();
  link.send({ t: "join", seat: secret, name, avatar });
}

function receive(message) {
  if (!message || typeof message !== "object") return;
  if (message.t === "view" && message.view && Array.isArray(message.view.seats)) {
    if (pending && view?.paused && !message.view.paused) pending.at = -RESEND_MS;
    view = message.view;
    viewAt = performance.now();
    if (view.seat) {
      refused = "";
      if (view.stage === "playing") wantsJoin = true;
      if (secret && wantsJoin && !savedThisSeat) saveSeat();
    }
    repair();
    render();
  } else if (message.t === "refused") {
    refused = String(message.reason);
    if (refused === "avatar" || refused === "name") {
      wantsJoin = false;
      if (refused === "avatar") avatar = "";
    }
    render();
  }
}

function sendIntent(kind, value) {
  if (!view || view.paused) return;
  const sent = link?.state === "open" && link.send({ t: "intent", seat: secret, phaseId: view.phaseId, kind, value });
  if (sent || kind !== "lead:start") pending = { phaseId: view.phaseId, kind, value, at: sent ? performance.now() : -RESEND_MS };
  render();
}

/** @returns {any} The input of this kind that the phone sent in this phase, or null. */
function sentNow(kind) {
  return pending && view && pending.kind === kind && pending.phaseId === view.phaseId ? pending : null;
}

/** Sends a join or an input again when the host did not confirm it. */
function repair() {
  if (!link || link.state !== "open" || !view) return;
  const now = performance.now();
  if (wantsJoin && !view.seat && (view.can.join || !refused) && now - joinSentAt > RESEND_MS) sendJoin();
  if (!view.seat || view.paused) return;
  if (!pending || pending.phaseId !== view.phaseId || now - pending.at < RESEND_MS || !view.mode) return;
  const unanswered = pending.kind === "answer" && view.phase.name === "input" && view.mode.view.answer === null;
  const unspun = pending.kind === "spin" && view.phase.name === "spin";
  if (unanswered || unspun) {
    pending.at = now;
    link.send({ t: "intent", seat: secret, phaseId: pending.phaseId, kind: pending.kind, value: pending.value });
  }
}

// ---- The form --------------------------------------------------------------------------------

const form = buildForm();

function buildForm() {
  const codeInput = /** @type {HTMLInputElement} */ (el("input.code-input", {
    type: "text", id: "code", maxLength: 4, size: 4, autocomplete: "off", "autocapitalize": "characters",
    "autocorrect": "off", spellcheck: false, value: code,
  }));
  const nameInput = /** @type {HTMLInputElement} */ (el("input", {
    type: "text", id: "name", maxLength: NAME_MAX, autocomplete: "off", "enterkeyhint": "done",
  }));
  const buttons = AVATARS.map((choice) => paint(el("button.avatar", {
    type: "button", "data-avatar": choice.id, textContent: choice.name,
    onclick: () => {
      avatar = choice.id;
      formError = "";
      if (refused === "avatar") refused = "";
      updateForm();
    },
  }), choice.id));
  const status = el("p.status", { role: "status" });
  const forget = el("button.quiet-button", {
    type: "button", id: "forget-name", textContent: "Forget saved name", hidden: !savedNickname(),
    onclick: () => {
      if (nameInput.value === cleanName(savedNickname())) nameInput.value = "";
      saveNickname("");
      forget.hidden = true;
      nameInput.focus();
    },
  });
  const join = /** @type {HTMLButtonElement} */ (el("button.button.big-button", { type: "submit", id: "join", textContent: "Join" }));
  const element = el("form.join-form", { autocomplete: "off" },
    el("h1", { textContent: "Join the game" }),
    el("label", { htmlFor: "code", textContent: "Room code" }), codeInput,
    el("label", { htmlFor: "name", textContent: "Your name" }), nameInput, forget,
    el("p.label", { textContent: "Pick your picture" }),
    el("div.avatars", null, buttons),
    join, status);

  codeInput.addEventListener("input", () => {
    codeInput.value = cleanRoomCode(codeInput.value);
    if (codeInput.value !== code) {
      linkCode = "";
      link?.close();
      link = view = pending = null;
      secret = refused = formError = "";
      wantsJoin = savedThisSeat = false;
      code = codeInput.value;
      history.replaceState(null, "", isRoomCode(code) ? "?join=" + code : location.pathname);
      if (isRoomCode(code)) {
        const saved = readJson("quick.seat." + code);
        secret = isSecret(saved?.seat) ? saved.seat : "";
        connect();
      }
    }
    render();
  });
  nameInput.addEventListener("input", () => {
    formError = "";
    updateForm();
  });
  element.addEventListener("submit", (event) => {
    event.preventDefault();
    name = cleanName(nameInput.value);
    if (!isRoomCode(code) || !name || !avatar || !linkCode) {
      formError = !isRoomCode(code) ? "Enter the 4 letters of the room code." : !name ? "Enter your name." : !avatar ? "Pick a picture." : "Use HTTPS to join.";
      updateForm();
      return;
    }
    nameInput.blur();
    if (!secret) secret = makeSecret();
    refused = "";
    formError = "";
    wantsJoin = true;
    savedThisSeat = false;
    sendJoin();
    render();
  });
  return { element, codeInput, nameInput, buttons, status, join, forget };
}

function updateForm() {
  const taken = new Set((view ? view.seats : []).filter((seat) => !view.seat || seat.id !== view.seat.id).map((seat) => seat.avatar));
  if (avatar && taken.has(avatar) && !view.seat) avatar = "";
  form.buttons.forEach((button) => {
    const id = button.getAttribute("data-avatar");
    button.toggleAttribute("disabled", taken.has(id));
    button.setAttribute("aria-pressed", String(id === avatar));
  });
  let text = "";
  if (formError) text = formError;
  else if (refused === "avatar") text = "A different player has that picture. Pick another.";
  else if (refused === "name") text = "Enter a different name.";
  else if (isRoomCode(code) && !view) text = "Looking for room " + code + "...";
  else if (link && link.state !== "open") text = "Connecting...";
  form.status.textContent = text;
}

// ---- The screens of the game -----------------------------------------------------------------

function screenName() {
  if (!wantsJoin) return "form";
  if (!view) return "connecting";
  if (!view.seat) return refused === "playing" || refused === "full" ? "waiting" : "connecting";
  if (view.stage === "playing") return view.phase.name;
  return view.stage;
}

function countdown() {
  return el("p.countdown", { "data-countdown": "1" });
}

function updateCountdown() {
  const element = app.querySelector("[data-countdown]");
  if (!element || !view || !view.phase || view.phase.remainingMs === null) return;
  const passed = view.paused ? 0 : performance.now() - viewAt;
  element.textContent = String(Math.max(0, Math.ceil((view.phase.remainingMs - passed) / 1000)));
}

function note(title, text) {
  return el("div.center", null, el("h2", { textContent: title }), text ? el("p", { textContent: text }) : null);
}

function startButton(text) {
  if (!view.can.start) return null;
  const ready = view.seats.filter((seat) => seat.connected).length >= 2;
  const sent = pending && pending.kind === "lead:start" && performance.now() - pending.at < RESEND_MS;
  return el("div.center", null,
    el("button.button.big-button", {
      type: "button", id: "lead-start", textContent: sent ? "Starting..." : text, disabled: !ready,
      onclick: () => sendIntent("lead:start", null),
    }),
    ready ? null : el("p.muted", { textContent: "The game needs 2 or more players." }));
}

function changeButton(text) {
  return el("button.quiet-button", {
    type: "button", textContent: text,
    onclick: () => {
      wantsJoin = false;
      form.nameInput.value = name;
      render();
    },
  });
}

function questionScreen(data) {
  return el("p.question", { textContent: data.question });
}

function answerButtons(data) {
  const sent = sentNow("answer");
  const chosen = data.answer !== null ? data.answer : sent ? sent.value : null;
  return el("div.stack", null,
    el("div.answers", null, data.options.map((text, index) =>
      el("button.answer.o" + index + (chosen === index ? ".chosen" : ""), {
        type: "button", "data-option": index, disabled: chosen !== null || view.paused, onclick: () => sendIntent("answer", index),
      }, el("span.letter", { textContent: LETTERS[index] }), el("span.text", { textContent: text })))),
    chosen !== null ? el("p.sent", { textContent: data.answer === null ? "Sending..." : "Answer locked in" }) : null);
}

function revealScreen(data) {
  const right = data.answer === data.correct;
  const text = data.answer === null ? "No answer" : right ? "Correct!" : "Wrong";
  return el("div.center.result" + (right ? ".good" : ".bad"), null,
    el("h1", { textContent: text }),
    data.points ? el("p.points", { textContent: signed(data.points) }) : null,
    el("p", { textContent: "The answer: " + data.options[data.correct] }),
    data.isSpinner ? el("p.big", { textContent: "You were the fastest. You spin the wheel next." }) : null);
}

function scoresScreen(data) {
  const seat = view.seat;
  let wheelText = null;
  if (data.wheel) {
    const spinner = view.seats.find((other) => other.id === data.wheel.spinnerId);
    wheelText = (spinner ? spinner.name + " spun " : "Wheel: ") + wedgeText(data.wheel.kind, data.wheel.value)
      + ". Your wheel points: " + signed(data.wheel.points);
  }
  return el("div.center", null,
    el("p.points", { textContent: signed(data.change || 0) }),
    el("h2", { textContent: seat.score + " points" }),
    el("p.big", { textContent: ordinal(seat.rank) + " of " + view.seats.length }),
    wheelText ? el("p.muted", { textContent: wheelText }) : null);
}

function finalScreen() {
  const winners = view.seats.filter((seat) => seat.rank === 1);
  return el("div.center", null,
    el("p.eyebrow", { textContent: "Game over" }),
    el("h1", { textContent: view.seat.rank === 1 ? "You win!" : "You are " + ordinal(view.seat.rank) }),
    el("h2", { textContent: view.seat.score + " points" }),
    view.seat.rank === 1 ? null : el("p", { textContent: "Winner: " + winners.map((seat) => seat.name).join(" and ") }),
    startButton("Play again"));
}

function gameScreen(screen) {
  if (screen === "connecting") {
    return el("div.center", null,
      el("h2", { textContent: "Joining room " + code + "..." }),
      el("p.muted", { textContent: "Keep this page open. Check that the code is on the big screen." }),
      changeButton("Change name or room"));
  }
  if (screen === "waiting") {
    return el("div.center", null, note(refused === "full" ? "The room is full" : "A game is in progress",
      "Keep this page open to join when a seat is available."), changeButton("Change name or room"));
  }
  if (screen === "lobby") {
    return el("div.center", null,
      el("h1", { textContent: "You are in!" }),
      el("p", { textContent: TONE_NAMES[view.tone] + " - Look at the big screen." }),
      startButton("Start the game"),
      changeButton("Change name or picture"));
  }
  if (screen === "final") return finalScreen();
  const data = view.mode && view.mode.view;
  if (!data) return note("Look at the big screen", "");
  if (screen === "intro") {
    const intro = note("Get ready!", data.count + " questions. Fast answers get more points.");
    intro.prepend(el("span.hero-rf", { "aria-hidden": "true" }));
    return intro;
  }
  if (screen === "reading") return el("div.stack", null, questionScreen(data), el("p.muted.center", { textContent: "Read the question..." }));
  if (screen === "input") return el("div.stack", null, countdown(), questionScreen(data), answerButtons(data));
  if (screen === "reveal") return revealScreen(data);
  if (screen === "spin") {
    if (!data.canSpin) return note("Wheel time", "The fastest player spins the wheel.");
    const sent = sentNow("spin");
    return el("div.center", null,
      el("h2", { textContent: "You were the fastest!" }),
      el("button.spin", { type: "button", id: "spin", textContent: sent ? "Spinning..." : "SPIN", disabled: Boolean(sent) || view.paused, onclick: () => sendIntent("spin", null) }),
      countdown());
  }
  if (screen === "wheel") return note("The wheel turns...", "Look at the big screen.");
  if (screen === "scores") return scoresScreen(data);
  return note("Look at the big screen", "");
}

function render() {
  const screen = screenName();
  root.dataset.screen = screen;
  root.dataset.number = view && view.mode ? String(view.mode.view.number) : "";
  root.dataset.link = link ? link.state : "";
  if (screen === "form") {
    if (app.firstElementChild !== form.element) app.replaceChildren(form.element);
    shownKey = "";
    updateForm();
    return;
  }
  const online = Boolean(link && link.state === "open");
  const sent = pending ? [pending.phaseId, pending.kind, pending.value, performance.now() - pending.at < RESEND_MS] : null;
  const key = JSON.stringify([screen, online, refused, sent, view], (field, value) => (field === "remainingMs" ? undefined : value));
  if (key !== shownKey) {
    shownKey = key;
    const seat = view && view.seat;
    app.replaceChildren(...[
      seat ? el("header.me", null, playerTag(seat), el("span.score", { textContent: String(seat.score) })) : null,
      online ? null : el("p.warning", { textContent: "Reconnecting..." }),
      view && view.paused ? el("p.paused", { textContent: "Paused" }) : null,
      gameScreen(screen),
    ].filter(Boolean));
    updateCountdown();
    fitPhoneText();
  }
  updateCountdown();
}

showBuild();
keepAwake();
if (code) {
  loadSeat();
  connect();
} else {
  const profile = readJson("quick.profile") || {};
  name = cleanName(profile.name);
  avatar = isAvatarId(profile.avatar) ? profile.avatar : "";
}
form.nameInput.value = name;
render();
setInterval(() => {
  repair();
  render();
}, 250);
