// The screens of the host page. Each function makes the elements of one screen from the host
// view of the engine. The host page builds a screen again only when the view changes.

import { makeQrCode, qrPath } from "../host/qr.js";
import { el, playerTag } from "./dom.js";
import { LETTERS, ordinal, signed, TONE_NAMES, wedgeHelp, wedgeText } from "./labels.js";

/** The time for which the wheel shows changing wedges before the result. */
const SPIN_SHOW_MS = 3800;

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

/** Shows changing wedges, and then the result. Call it often. */
export function animateWheel(root) {
  const element = root.querySelector(".wedge[data-result]");
  if (!element) return;
  const elapsed = performance.now() - Number(element.getAttribute("data-start"));
  if (elapsed >= SPIN_SHOW_MS) {
    element.textContent = element.getAttribute("data-result");
    element.classList.add("done");
    element.removeAttribute("data-result");
    root.querySelector(".wedge-help")?.removeAttribute("hidden");
    return;
  }
  const names = JSON.parse(element.getAttribute("data-names"));
  // The wedges change quickly first and slowly at the end.
  const steps = Math.floor(40 * Math.sin((Math.PI / 2) * (elapsed / SPIN_SHOW_MS)));
  element.textContent = names[steps % names.length];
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
      changes ? el("td.change", { textContent: signed(changes[seat.id] || 0) }) : null,
      el("td.total", { textContent: String(seat.score) })))));
}

function wheelScreen(view) {
  const data = view.mode.view;
  const wheel = data.wheel;
  const spinner = seatOf(view, wheel.spinnerId);
  const names = data.wedges.map((wedge) => wedgeText(wedge.kind, wedge.value));
  const result = wedgeText(wheel.kind, wheel.value);
  let help = wedgeHelp(wheel.kind, wheel.value);
  if (wheel.kind === "steal") {
    help = wheel.victimId ? spinner.name + " takes " + Math.abs(wheel.points[wheel.victimId] || 0) + " points from " + seatOf(view, wheel.victimId).name + "." : "There is nothing to take.";
  }
  return el("div.center", null,
    el("h2", null, playerTag(spinner), el("span", { textContent: " spins the wheel" })),
    el("p.wedge", { textContent: names[0], "data-names": JSON.stringify(names), "data-result": result, "data-start": performance.now() }),
    el("p.big.wedge-help", { textContent: help, hidden: true }));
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
  } else if (name === "spin") {
    const spinner = seatOf(view, data.spinnerId);
    body = el("div.center", null,
      el("h2", null, playerTag(spinner), el("span", { textContent: " was the fastest!" })),
      el("p.big", { textContent: spinner.name + ", tap SPIN on your phone." }),
      timer());
  } else if (name === "wheel") {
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
