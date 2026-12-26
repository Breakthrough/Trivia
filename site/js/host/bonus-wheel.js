// Both host screens use this wheel. The engine chooses the wedge. The animation
// uses only the phase clock, so a pause or a reload preserves the exact angle.
import { wedgeLabel } from "../ui/format.js";

const TURN_MS = 4600;
const COLORS = {
  plus: ["#225ac0", "#142b74"],
  share: ["#078c82", "#075655"],
  double: ["#ffe38a", "#f39119"],
  steal: ["#e14365", "#921f49"],
  whiff: ["#4a526f", "#272945"],
  violet: ["#8150d6", "#492489"],
};
let serial = 0;

function svg(parent, name, attrs) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value));
  parent.append(element);
  return element;
}

// A short smooth push, followed by a free spin against air drag and constant
// axle friction. Integrating the velocity keeps the motion frame-rate independent
// and lets the pointer stop exactly at the chosen wedge without snapping.
const PUSH = 0.065;
const DRAG = 3.3;
const END = Math.exp(-DRAG);
const coast = (u) => ((1 - Math.exp(-DRAG * u)) / DRAG - u * END) / (1 - END);
const DISTANCE = PUSH / 2 + (1 - PUSH) * coast(1);

function travel(time) {
  const t = Math.min(1, Math.max(0, time / TURN_MS));
  if (t < PUSH) {
    const u = t / PUSH;
    return PUSH * u ** 3 * (1 - u / 2) / DISTANCE;
  }
  return (PUSH / 2 + (1 - PUSH) * coast((t - PUSH) / (1 - PUSH))) / DISTANCE;
}

// Calculate peg release times once. A pointer that springs back in real time
// rather than wheel degrees gives the slower final clicks a crisp rebound.
function pinTimes(count) {
  return Array.from({ length: count }, (_, i) => {
    const at = (i + 0.5) / count;
    let low = 0, high = TURN_MS;
    for (let n = 0; n < 16; n++) {
      const mid = (low + high) / 2;
      if (travel(mid) < at) low = mid;
      else high = mid;
    }
    return high;
  });
}

/**
 * @param {HTMLElement} box
 * @param {{kind: string, value: number}[]} wedges
 * @param {number | null} selected Null shows a stationary preview.
 * @param {() => void} onLand
 */
export function createWheel(box, wedges, selected, onLand) {
  const step = 360 / wedges.length;
  const prefix = "bonus-" + (++serial) + "-";
  const face = svg(box, "svg", {
    class: "bonus-wheel", viewBox: "-123 -123 246 246", width: "100%", height: "100%",
    role: "img", "aria-label": "Bonus wheel",
  });
  const circle = (parent, r, fill, extra = {}) => svg(parent, "circle", { r, fill, ...extra });
  const defs = svg(face, "defs", {});
  for (const [key, colors] of Object.entries(COLORS)) {
    const gradient = svg(defs, "linearGradient", { id: prefix + key, x1: "0%", x2: "100%" });
    svg(gradient, "stop", { offset: "25%", "stop-color": colors[1] });
    svg(gradient, "stop", { offset: "95%", "stop-color": colors[0] });
  }
  circle(face, 115, "#07102a", { cy: 3 });
  circle(face, 114, "#40223e", { stroke: "#ab5b1f", "stroke-width": 2 });
  circle(face, 112, "#201830", { stroke: "#ffd985", "stroke-width": 2 });
  circle(face, 101, "#100e24", { stroke: "#ffca58", "stroke-width": 2 });

  // The lights stay on the cabinet while the pegs ride the spinning rim.
  const banks = [0, 1, 2, 3].map(() => svg(face, "g", {}));
  for (let i = 0; i < 40; i++) {
    const lamp = svg(banks[i % 4], "g", { transform: "rotate(" + i * 9 + ") translate(106.5 0)" });
    circle(lamp, 5.8, "#ff9a26", { opacity: 0.35 });
    circle(lamp, 3.3, "#ffbc39");
    circle(lamp, 2.3, "#fff8cb");
  }
  const disc = svg(face, "g", { class: "wheel-disc" });
  const edge = step * Math.PI / 360;
  const x = Math.cos(edge) * 99;
  const y = Math.sin(edge) * 99;
  const sector = "M0 0L" + x + " " + (-y) + "A99 99 0 0 1 " + x + " " + y + "Z";
  const slices = wedges.map((wedge, i) => {
    const group = svg(disc, "g", { transform: "rotate(" + i * step + ")", "data-index": i });
    const color = wedge.kind === "plus" && i % 4 === 2 ? "violet" : wedge.kind;
    svg(group, "path", { d: sector, fill: "url(#" + prefix + color + ")", stroke: "#100f29", "stroke-width": 1 });
    const label = wedgeLabel(wedge);
    svg(group, "text", {
      x: 58, y: 0, "text-anchor": "middle", "dominant-baseline": "central", "font-weight": 900,
      "font-size": label.length > 5 ? 12.7 : 15, fill: color === "double" ? "#241630" : "#fff",
    }).textContent = label;
    return group;
  });
  for (let i = 0; i < wedges.length; i++) {
    const pin = svg(disc, "g", { transform: "rotate(" + (i + 0.5) * step + ") translate(95 0)" });
    circle(pin, 3.8, "#110e22");
    circle(pin, 2.8, "#e1993d");
    circle(pin, 2, "#ffefab", { cy: -0.4 });
  }

  // Keep the jewel and the pointer fixed so the winning label reads upright.
  circle(face, 24, "#131029", { stroke: "#ffdc8a", "stroke-width": 2 });
  circle(face, 20, "#452853", { stroke: "#b47336", "stroke-width": 1 });
  svg(face, "path", {
    d: "M0-16 4-5 16-5 6 2 10 14 0 7-10 14-6 2-16-5-4-5Z",
    fill: "#ffbe32", stroke: "#ffefbe", "stroke-width": 1.3, "stroke-linejoin": "round",
  });
  const paddle = svg(face, "g", { class: "wheel-pointer" });
  svg(paddle, "path", {
    d: "M85 0 111-10Q121-10 121 0T111 10Z", fill: "#fff6da", stroke: "#130d20", "stroke-width": 2,
  });
  svg(paddle, "path", { d: "M91 0 113-7V7Z", fill: "#ff7139" });
  circle(paddle, 6, "#35182b", { cx: 113 });
  circle(paddle, 3.4, "#ffd163", { cx: 113 });

  const resting = selected === null;
  const target = resting ? 0 : 5 * 360 - selected * step;
  const releases = pinTimes(Math.round(target / step));
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let frame = 0;
  let landed = false;
  let origin = 0;
  let pin = null;
  let lastTick = -Infinity;
  let displayed = 0;
  let synced = 0;
  const cue = (detail) => box.dispatchEvent(new CustomEvent("wheel-sound", { bubbles: true, detail }));

  function draw(elapsed, paused = false) {
    // Smooth the 100 ms room clock between updates. Only the room clock
    // can reveal a result. Reconcile exactly when held or paused.
    elapsed = displayed = paused ? elapsed : Math.max(displayed, elapsed);
    const done = !resting && elapsed >= TURN_MS;
    const still = reduced.matches;
    paddle.setAttribute("visibility", still && !done && !resting ? "hidden" : "visible");
    const angle = done ? target : still ? 0 : travel(elapsed) * target;
    disc.setAttribute("transform", "rotate(" + angle + ")");
    // Sound a passing peg, thinning the clicks at peak speed. Do not play
    // missed clicks on a restore or when the display catches up after a pause.
    const nextPin = Math.floor(angle / step + 0.5);
    if (pin !== null && nextPin > pin && !done && !paused && !still && elapsed - lastTick >= 78) {
      cue("tick");
      lastTick = elapsed;
    }
    const moving = pin !== null;
    pin = nextPin;
    const gap = (nextPin + 0.5) * step - angle;
    const lift = Math.max(0, 1 - gap / 9);
    const age = Math.max(0, elapsed - releases[nextPin - 1]);
    const kick = nextPin ? Math.exp(-age / 58) * Math.cos(age / 23) : 0;
    const tilt = still || done ? 0 : lift + (1 - lift) * kick;
    paddle.setAttribute("transform", "rotate(" + (-27 * tilt) + " 113 0)");
    banks.forEach((bank, i) => {
      const position = elapsed / 800 - i / 4;
      const light = done || still || resting ? 1 : 0.64 + 0.36 * Math.cos(position * 2 * Math.PI);
      bank.setAttribute("opacity", light.toFixed(2));
    });
    if (!done || landed) return;
    landed = true;
    if (moving && !paused) cue("land");
    slices.forEach((slice, index) => {
      if (index !== selected) slice.setAttribute("opacity", "0.58");
    });
    svg(disc, "path", {
      d: sector, transform: "rotate(" + selected * step + ")", fill: "none", stroke: "#fff5ac", "stroke-width": 2.2,
    });
    face.dataset.landed = String(selected);
    face.setAttribute("aria-label", "Bonus wheel landed on " + wedgeLabel(wedges[selected]));
    onLand();
  }

  function tick(now) {
    frame = 0;
    if (!face.isConnected || document.hidden) return;
    draw(Math.min(now - origin, synced + 150, TURN_MS - 0.01));
    if (!landed) frame = requestAnimationFrame(tick);
  }

  return {
    sync(elapsed, paused) {
      if (landed) return;
      synced = elapsed;
      origin = performance.now() - elapsed;
      draw(elapsed, paused || document.hidden);
      if (paused || landed || resting || document.hidden) {
        cancelAnimationFrame(frame);
        frame = 0;
      } else if (!frame) frame = requestAnimationFrame(tick);
    },
    dispose() {
      cancelAnimationFrame(frame);
      face.remove();
    },
  };
}
