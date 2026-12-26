// Both host screens use this wheel. The engine chooses the wedge. The animation
// uses only the phase clock, so a pause or a reload preserves the exact angle.
import { wedgeLabel } from "../ui/format.js";

const TURN_MS = 4240;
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

// Integrate a short acceleration followed by a quadratic decline in speed.
// Velocity is continuous, including at release and at the stop.
function travel(time) {
  const t = Math.min(1, Math.max(0, time / TURN_MS));
  const push = 0.07;
  const distance = push / 2 + (1 - push) / 3;
  if (t < push) return t * t / (2 * push * distance);
  return 1 - (1 - t) ** 3 / (3 * (1 - push) ** 2 * distance);
}

/**
 * @param {HTMLElement} box
 * @param {{kind: string, value: number}[]} wedges
 * @param {number | null} selected Null while waiting for a player to spin.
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
  const target = resting ? 0 : 6 * 360 - selected * step;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let frame = 0;
  let landed = false;
  let origin = 0;
  let pin = null;
  let lastTick = -Infinity;
  const cue = (detail) => box.dispatchEvent(new CustomEvent("wheel-sound", { bubbles: true, detail }));

  function draw(elapsed, paused = false) {
    const done = !resting && elapsed >= TURN_MS;
    const still = reduced.matches;
    const angle = done ? target : still ? 0 : travel(elapsed) * target;
    disc.setAttribute("transform", "rotate(" + angle + ")");
    // Sound a passing peg, thinning the clicks at peak speed. Do not play
    // missed clicks on a restore or when the display catches up after a pause.
    const nextPin = Math.floor(angle / step + 0.5);
    if (pin !== null && nextPin > pin && !done && !paused && elapsed - lastTick >= 78) {
      cue("tick");
      lastTick = elapsed;
    }
    const moving = pin !== null;
    pin = nextPin;
    // Each pin raises the flapper, then releases it past the vertical.
    const offset = ((angle + step / 2) % step) - step / 2;
    const nearPin = step / 2 - Math.abs(offset);
    const lift = still ? 0 : Math.max(0, 1 - nearPin / (offset > 0 ? 5 : 8));
    paddle.setAttribute("transform", "rotate(" + (-27 * lift * lift) + " 113 0)");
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
    if (!face.isConnected) return;
    draw(now - origin);
    if (!landed) frame = requestAnimationFrame(tick);
  }

  return {
    sync(elapsed, paused) {
      if (landed) return;
      origin = performance.now() - elapsed;
      draw(elapsed, paused);
      if (paused || landed || resting) {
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
