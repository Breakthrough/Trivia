// The phone page of the quick game: the form to join, and then the controller of the player.

import { createRelayLink } from "../net/relay-link.js";
import { fitPhoneText } from "../ui/phone-type.js";
import { makePeerName } from "../net/link.js";
import { AVATARS, isAvatarId } from "../shared/avatars.js";
import { showBuild } from "../shared/build.js";
import { cleanRoomCode, isRoomCode } from "../shared/codes.js";
import { deriveRoomKeys } from "../shared/crypto.js";
import { savedAvatar, savedNickname, saveNickname } from "../shared/nickname.js";
import { el, keepAwake, paint, playerTag } from "./dom.js";
import { LETTERS, ordinal, signed, TONE_NAMES, wedgeText } from "./labels.js";
import { cleanName, isSecret, makeSecret, NAME_MAX } from "./protocol.js";

const app = /** @type {HTMLElement} */ (document.getElementById("app"));
const root = document.documentElement;

/** The phone sends a join or an input again when the host does not confirm it in this time. */
const RESEND_MS = 2500;
const PICK_RETRY_MS = 250;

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
let answerState = null;
let previewTimer = 0;
let deadlineTimer = 0;
let lastAnswerId = 0;

function timeLeft() {
  const passed = view.paused ? 0 : performance.now() - viewAt;
  return Math.max(0, view.phase.remainingMs - passed);
}

function closed() {
  return answerState.hostLocked || answerState.closed || timeLeft() <= 0;
}

function syncAnswer(ack) {
  clearTimeout(deadlineTimer);
  if (view.phase?.name !== "input" || !view.seat) {
    answerState = null;
    return;
  }
  if (answerState?.phase !== view.phaseId) {
    answerState = { phase: view.phaseId, saved: Boolean(sentNow("answer")), until: 0,
      editing: false, closed: false, closedAt: null, hostLocked: false, ack: 0 };
  }
  // A delayed pause can arrive after this phone counted down to zero.
  // Only a real host lock is irreversible for the rest of this phase.
  if (view.phase.locked) answerState.hostLocked = true;
  if (view.paused && !answerState.hostLocked && view.phase.remainingMs > 0) {
    answerState.closed = false;
    answerState.closedAt = null;
  }
  if (Number.isSafeInteger(ack) && ack > 0) {
    answerState.ack = ack;
    lastAnswerId = Math.max(lastAnswerId, ack);
  }
  if (view.mode.view.answer != null) answerState.saved = true;
  const sent = sentNow("answer");
  // A previous answer can have the same value as a later change back.
  if (sent) sent.confirmed = view.mode.view.answer === sent.value && (!Number.isSafeInteger(ack) || ack >= sent.i);
  if (!view.paused && !answerState.closed) deadlineTimer = setTimeout(render, Math.ceil(timeLeft()));
}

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
  if (secret) form.forget.hidden = false;
}

function saveSeat() {
  savedThisSeat = true;
  writeJson("quick.seat." + code, { seat: secret, name, avatar });
  writeJson("quick.profile", { name, avatar });
  form.forget.hidden = false;
}

/** Stop retrying this seat, even if a final view arrives after removal. */
function dropSeat() {
  try {
    const key = "quick.seat." + code;
    if (readJson(key)?.seat === secret) localStorage.removeItem(key);
  } catch {
    // The form still works when storage is blocked.
  }
  wantsJoin = savedThisSeat = false;
  secret = name = avatar = refused = formError = "";
  view = pending = answerState = null;
  clearTimeout(deadlineTimer);
  clearTimeout(previewTimer);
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
  const current = link;
  current.onState((state) => {
    if (current !== link) return;
    if (state === "open" && wantsJoin) {
      sendJoin();
      if (pending) pending.at = -RESEND_MS;
    }
    render();
  });
  current.onMessage(message => { if (current === link) receive(message); });
  current.open();
  render();
}

function sendJoin() {
  if (!link || link.state !== "open") return;
  joinSentAt = performance.now();
  link.send({ t: "join", seat: secret, name, avatar, reclaim: savedThisSeat });
}

function receive(message) {
  if (!message || typeof message !== "object") return;
  if (message.t === "view" && message.view && Array.isArray(message.view.seats)) {
    if (message.view.seat && !secret) return;
    if (view && message.view.phaseId < view.phaseId) return;
    // A guest update with no ack can be the first sign a rejoin was lost.
    if (message.view.seat && answerState && message.view.phaseId === answerState.phase && message.answerAck < answerState.ack) return;
    if (pending && view?.paused && !message.view.paused) pending.at = -RESEND_MS;
    view = message.view;
    viewAt = performance.now();
    syncAnswer(message.answerAck);
    if (view.seat) {
      refused = "";
      if (view.stage === "playing") wantsJoin = true;
      if (secret && wantsJoin && !savedThisSeat) saveSeat();
    }
    repair();
    render();
  } else if (message.t === "refused" && secret) {
    if (message.reason === "removed") {
      dropSeat();
      formError = "The host removed this seat. Join again to request a new one.";
      render();
      return;
    }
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
  if (kind === "answer") {
    if (!answerState || closed() || (answerState.saved && !view.mode.view.canChange)) return;
    answerState.saved = true;
    answerState.editing = false;
    answerState.until = performance.now() + 1000;
    clearTimeout(previewTimer);
    const state = answerState;
    previewTimer = setTimeout(() => { state.until = 0; render(); }, 1000);
  }
  const intent = { phaseId: view.phaseId, kind, value };
  if (kind === "answer") {
    lastAnswerId = Math.max(Date.now(), lastAnswerId + 1);
    intent.i = lastAnswerId;
  }
  const sent = link?.state === "open" && link.send({ t: "intent", seat: secret, ...intent });
  if (sent || kind !== "lead:start") pending = { ...intent, at: sent ? performance.now() : -RESEND_MS };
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
  const item = sentNow("answer");
  if (!item || item.confirmed || !answerState || !view.mode) return;
  const editable = view.mode.view.canChange;
  if (now - item.at < (editable ? PICK_RETRY_MS : RESEND_MS)) return;
  // Only a previously submitted tap can be retried while the UI is closed.
  if (closed() && (!editable || (answerState.closedAt !== null && now - answerState.closedAt >= 1000))) return;
  item.at = now;
  link.send({ t: "intent", seat: secret, phaseId: item.phaseId, kind: item.kind, value: item.value, i: item.i });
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
    type: "button", id: "forget-name", textContent: "Forget saved name, picture and seat", hidden: !savedNickname() && !savedAvatar(),
    onclick: () => {
      if (nameInput.value === name || nameInput.value === cleanName(savedNickname())) nameInput.value = "";
      if (secret && link?.state === "open") link.send({ t: "leave", seat: secret });
      dropSeat();
      saveNickname("", "");
      forget.hidden = true;
      render();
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
        if (secret) forget.hidden = false;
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
  element.textContent = String(answerState?.closed ? 0 : Math.ceil(timeLeft() / 1000));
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
  const phase = view.phaseId;
  const chosen = answerState.editing ? null : sentNow("answer")?.value ?? data.answer;
  return el("div.stack", null,
    el("div.answers", null, data.options.map((text, index) =>
      el("button.answer.o" + index + (chosen === index ? ".chosen" : ""), {
        type: "button", "data-option": index, disabled: view.paused || chosen === index || (chosen !== null && !data.canChange),
        onclick: () => { if (phase === view?.phaseId) sendIntent("answer", index); },
      }, el("span.letter", { textContent: LETTERS[index] }), el("span.text", { textContent: text })))),
    chosen !== null ? el("p.sent", { textContent: sentNow("answer")?.confirmed ? "Answer saved" : "Sending..." }) : null);
}

function answerScreen(data) {
  const state = answerState;
  if (!state.closed && (!state.saved || state.editing || state.until > performance.now())) {
    return el("div.stack", null, countdown(), questionScreen(data), answerButtons(data));
  }
  const change = state.saved && data.canChange && !state.closed && !view.paused && link?.state === "open";
  const sending = sentNow("answer") && !pending.confirmed;
  return el("div.stack", null, countdown(),
    el("h2.center", { role: "status", textContent: sending ? "Sending..." : state.saved ? "Answer saved" : "Time's up" }),
    change ? el("button.button.big-button", {
      type: "button", id: "change-answer", textContent: "Change answer",
      onclick: () => {
        if (answerState !== state || view.paused || closed()) return;
        state.editing = true;
        render();
      },
    }) : el("p.muted.center", { textContent: "Watch the big screen." }));
}

function revealScreen(data) {
  const right = data.answer === data.correct;
  const text = data.answer === null ? "No answer" : right ? "Correct!" : "Wrong";
  return el("div.center.result" + (right ? ".good" : ".bad"), null,
    el("h1", { textContent: text }),
    data.points ? el("p.points", { textContent: signed(data.points) }) : null,
    el("p", { textContent: "The answer: " + data.options[data.correct] }),
    data.isSpinner ? el("p.big", { textContent: "You were fastest! Your automatic spin is next." }) : null);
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
  if (screen === "input") return answerScreen(data);
  if (screen === "reveal") return revealScreen(data);
  if (screen === "spin" || screen === "wheel") return note(data.isSpinner ? "You were fastest!" : "Bonus wheel",
    "Watch the big screen for the result.");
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
  if (screen === "input" && answerState) {
    if (closed()) {
      answerState.closed = true;
      answerState.closedAt ??= performance.now();
    }
    if (!online || view.paused || answerState.closed || performance.now() >= answerState.until) answerState.until = 0;
    if (!online || view.paused || answerState.closed) answerState.editing = false;
  }
  const sent = pending ? [pending.phaseId, pending.kind, pending.value, performance.now() - pending.at < RESEND_MS] : null;
  const key = JSON.stringify([screen, online, refused, sent, answerState, view], (field, value) => (field === "remainingMs" ? undefined : value));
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
