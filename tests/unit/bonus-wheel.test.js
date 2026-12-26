import { assert, assertEqual, test } from "../harness.js";
import { WEDGES } from "../../site/js/game/modes/rapid-fire.js";
import { createWheel } from "../../site/js/host/bonus-wheel.js";

const rotation = (box, name) => parseFloat(box.querySelector("." + name).getAttribute("transform").slice(7));

test("the bonus wheel lands on each awarded wedge once without replaying sound on restore", () => {
  for (const [index] of WEDGES.entries()) {
    const box = document.createElement("div");
    const sounds = [];
    let results = 0;
    box.addEventListener("wheel-sound", (e) => sounds.push(e.detail));
    const wheel = createWheel(box, WEDGES, index, () => results++);
    wheel.sync(2100, true);
    const held = rotation(box, "wheel-disc");
    wheel.sync(2100, true);
    assertEqual(rotation(box, "wheel-disc"), held);
    wheel.sync(4600, true);
    wheel.sync(5900, false);
    assertEqual(results, 1);
    assertEqual(sounds, []);
    assertEqual((rotation(box, "wheel-disc") + index * 360 / WEDGES.length) % 360, 0);
    assertEqual(Number(box.firstElementChild.dataset.landed), index);
    wheel.dispose();
    assertEqual(box.childElementCount, 0);
  }
});

test("wheel speed decreases through the coast and the pointer settles between the final pegs", () => {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const box = document.createElement("div");
  const cues = [];
  let time = 0;
  box.addEventListener("wheel-sound", (e) => cues.push([e.detail, time]));
  const wheel = createWheel(box, WEDGES, 6, () => {});
  let angle = 0, speed = Infinity, rebound = false;
  for (; time <= 4700; time += 20) {
    wheel.sync(time, false);
    const now = rotation(box, "wheel-disc");
    if (time >= 340 && time <= 4600) {
      assert(now > angle);
      assert(now - angle < speed);
      speed = now - angle;
    }
    if (time > 3300 && rotation(box, "wheel-pointer") > 0) rebound = true;
    angle = now;
  }
  assert(rebound);
  assertEqual(rotation(box, "wheel-pointer"), 0);
  assertEqual(cues.filter(([name]) => name === "land"), [["land", 4600]]);
  const clicks = cues.filter(([name]) => name === "tick").map(([, t]) => t);
  const [a, b, c] = clicks.slice(-3);
  assert(clicks.length > 12 && c - b > b - a && c - b > 250);
  wheel.dispose();
});
