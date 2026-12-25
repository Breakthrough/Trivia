// The screens of the host page. Each function makes the elements of one screen from the host
// view of the engine. The host page builds a screen again only when the view changes.

import { createWheel } from "../host/bonus-wheel.js";
import { makeQrCode, qrPath } from "../host/qr.js";
import { el, playerTag } from "./dom.js";
import { LETTERS, ordinal, signed, TONE_NAMES, wedgeHelp, wedgeText } from "./labels.js";

const animations = new WeakMap();

const SVG = "http://www.w3.org/2000/svg";

/**
 * @param {string} text The text of the QR code.
 * @returns {SVGElement}
 */
function qrImage(text) {
  const { path, size } = qrPath(makeQrCode(text));
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 " + size + " " + size);
  svg.setAttribute("class", "qr");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "QR code of the join link");
  const back = document.createElementNS(SVG, "rect");
  back.setAttribute("width", String(size));
  back.setAttribute("height", String(size));
  const dots = document.createElementNS(SVG, "path");
  dots.setAttribute("d", path);
  svg.append(back, dots);
  return svg;
}

/**
 * The lobby: the room code, the join link, a QR code and the players.
 * @param {any} view The host view of the engine.
 * @param {{ joinUrl: string, relayOpen: boolean, settings: any, count: number,
 *   onStart: () => void, onRemove: (seatId: string) => void }} ui
 */
export function lobbyScreen(view, ui) {
  const connected = view.seats.filter((seat) => seat.connected).length;
  const players = view.seats.map((seat) =>
    el("li" + (seat.connected ? "" : ".away"), null,
      playerTag(seat, seat.connected ? null : el("small.muted", { textContent: " (away)" })),
      seat.connected ? null : el("button.mini", { type: "button", textContent: "Remove", onclick: () => ui.onRemove(seat.id) })));
  const rating = TONE_NAMES[view.tone === "family" && ui.settings.tone !== "family" ? ui.settings.tone : view.tone];
  return el("div.lobby", null,
    el("section.join", null,
      el("p.eyebrow", { textContent: "Room code" }),
      el("p.code", { id: "code", textContent: view.room }),
      qrImage(ui.joinUrl),
      el("p.url", { id: "join-url", textContent: ui.joinUrl })),
    el("section.players", null,
      el("h2", { textContent: "Players (" + connected + ")" }),
      el("ul.seats", { id: "players" }, players),
      view.seats.length === 0 ? el("p.muted", { textContent: "Scan the code with your phone to join." }) : null,
      el("p.muted", { textContent: rating + ", " + ui.count + " questions" }),
      el("button.button.start", { type: "button", id: "start-game", textContent: "Start the game", disabled: connected < 2, onclick: ui.onStart }),
      connected < 2 ? el("p.muted", { textContent: "The game needs 2 or more players." }) : null,
      ui.relayOpen ? null : el("p.warning", { textContent: "Connecting to the relay..." })));
}

/** @returns {any} The seat with this id, or a seat without a name. */
function seatOf(view, seatId) {
  return view.seats.find((seat) => seat.id === seatId) || { name: "?", avatar: "crown" };
}

function questionHead(view) {
  const data = view.mode.view;
  return el("header.qhead", null,
    el("span", { textContent: view.mode.title }),
    data.number > 0 ? el("span", { textContent: "Question " + data.number + " of " + data.count }) : null,
    data.topic ? el("span.muted", { textContent: data.topic.replace(/-/g, " ") + (data.level ? " - " + data.level : "") }) : null);
}

function timer() {
  return el("div.timer", null, el("div.track", null, el("div.fill")), el("span.seconds"));
}

/** Moves the timer bar to the time that is left. Call it often. */
export function updateTimer(root, view) {
  const element = root.querySelector(".timer");
  const phase = view.phase;
  if (!element || !phase || phase.remainingMs === null || !phase.totalMs) return;
  /** @type {HTMLElement} */ (element.querySelector(".fill")).style.width = (100 * phase.remainingMs) / phase.totalMs + "%";
  element.querySelector(".seconds").textContent = String(Math.ceil(phase.remainingMs / 1000));
}

/** Correct the animation clock after a host tick or a reload. */
export function animateWheel(root, elapsed) {
  const box = root.querySelector(".quick-wheel-box");
  const animation = animations.get(box);
  if (animation) animation.sync(elapsed, box.dataset.paused === "true");
}

function optionList(data, extra) {
  return el("ol.options", null, data.options.map((text, index) =>
    el("li.option.o" + index + (data.correct === null ? "" : data.correct === index ? ".right" : ".wrong"), null,
      el("span.letter", { textContent: LETTERS[index] }),
      el("span.text", { textContent: text }),
      extra ? extra(index) : null)));
}

function chips(view, ids) {
  return el("ul.chips", null, view.seats.map((seat) =>
    el("li" + (ids.includes(seat.id) ? ".in" : "") + (seat.connected ? "" : ".away"), null, playerTag(seat))));
}

function scoreTable(view, changes) {
  const rows = view.seats.slice().sort((a, b) => b.score - a.score);
  return el("table.scores", null, el("tbody", null, rows.map((seat) =>
    el("tr", null,
      el("td.rank", { textContent: ordinal(seat.rank) }),
      el("td", null, playerTag(seat)),
      changes ? el(changes[seat.id] < 0 ? "td.change.loss" : "td.change", { textContent: signed(changes[seat.id] || 0) }) : null,
      el("td.total", { textContent: String(seat.score) })))));
}

function wheelScreen(view) {
  const data = view.mode.view;
  const wheel = data.wheel;
  const spinner = seatOf(view, wheel ? wheel.spinnerId : data.spinnerId);
  const box = el("div.quick-wheel-box", { "data-paused": view.paused });
  const result = el("p.wedge", { textContent: wheel ? "Spinning..." : "Fastest answer!" });
  const info = el("p.big.wedge-help", { textContent: wheel ? "" : "Tap SPIN on your phone." });
  const animation = createWheel(box, data.wedges, wheel ? wheel.wedge : null, () => {
    result.textContent = wedgeText(wheel.kind, wheel.value);
    result.classList.add("done");
    const gain = wheel.points[spinner.id] || 0;
    if (wheel.kind === "steal") {
      info.textContent = wheel.victimId ? signed(gain) + " from " + seatOf(view, wheel.victimId).name : "Nothing to take.";
    } else if (wheel.kind === "double") {
      info.textContent = signed(gain) + " bonus points!";
    } else {
      info.textContent = wedgeHelp(wheel.kind, wheel.value);
    }
  });
  if (wheel) animations.set(box, animation);
  animation.sync(view.phase.totalMs - view.phase.remainingMs, view.paused);
  return el("section.quick-wheel", null, box,
    el("div.quick-wheel-info", { "aria-live": "polite" },
      el("p.eyebrow", { textContent: "Bonus wheel" }), el("h2", null, playerTag(spinner)), result, info, wheel ? null : timer()));
}

/**
 * The screen of one phase of Rapid Fire.
 * @param {any} view The host view, in the stage "playing".
 */
export function phaseScreen(view) {
  const data = view.mode.view;
  const name = view.phase.name;
  const head = questionHead(view);
  const question = () => el("p.question", { textContent: data.question });
  let body;
  if (name === "intro") {
    body = el("div.center", null,
      el("h1", { textContent: view.mode.title }),
      el("p.big", { textContent: data.count + " questions. A fast correct answer gets more points." }),
      el("p.muted", { textContent: "The fastest correct player spins the wheel." }));
  } else if (name === "reading") {
    body = el("div.stack", null, question(), el("p.muted.center", { textContent: "Read the question. The answers come next." }));
  } else if (name === "input") {
    body = el("div.stack", null, question(), optionList(data), timer(), chips(view, data.answered));
  } else if (name === "reveal") {
    const pickers = (index) => el("span.pickers", null,
      view.seats.filter((seat) => data.picks[seat.id] === index).map((seat) =>
        playerTag(seat, data.points[seat.id] ? el("b", { textContent: " " + signed(data.points[seat.id]) }) : null)));
    body = el("div.stack", null, question(), optionList(data, pickers),
      data.fact ? el("p.fact", { textContent: data.fact }) : null);
  } else if (name === "spin" || name === "wheel") {
    body = wheelScreen(view);
  } else {
    const wheel = data.wheel;
    body = el("div.center", null,
      el("h2", { textContent: "Scores" }),
      wheel ? el("p.muted", { textContent: "Wheel: " + wedgeText(wheel.kind, wheel.value) + " for " + seatOf(view, wheel.spinnerId).name }) : null,
      data.changes && Object.keys(data.changes).length === 0 ? el("p.muted", { textContent: "No points this time." }) : null,
      scoreTable(view, data.changes || {}));
  }
  return el("div.stack", null, head, body);
}

/** The banner of a paused game, with the button "Continue". */
export function pausedBanner(onContinue) {
  return el("div.paused", null,
    el("p.big", { textContent: "Paused" }),
    el("button.button", { type: "button", id: "continue", textContent: "Continue", onclick: onContinue }));
}

/** The final scores. */
export function finalScreen(view) {
  const winners = view.seats.filter((seat) => seat.rank === 1);
  const title = winners.length === 1 ? winners[0].name + " wins!" : "A tie: " + winners.map((seat) => seat.name).join(" and ");
  return el("div.center", null,
    el("p.eyebrow", { textContent: "Final scores" }),
    el("h1.winner", { textContent: title }),
    scoreTable(view, null));
}
