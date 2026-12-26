import { assertEqual, test } from "../harness.js";
import { createAudioDirector } from "../../site/js/host/audio-director.js";

const say = (phaseId) => ({ type: "say", role: "narrator", phaseId, lines: ["trivia/tr-0001/q"] });
const silent = (phaseId) => ({ type: "narrationDone", phaseId, played: false });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("muting releases pending narration exactly once, including a queued line", async () => {
  const events = [];
  const audio = createAudioDirector((event) => events.push(event));
  audio.handle({ type: "say", role: "announcer", phaseId: null, lines: ["welcome"] });
  audio.handle(say(7));
  audio.handle(say(8));
  audio.setVolume(0);
  audio.setEnabled(false);
  assertEqual(events, [silent(7), silent(8)]);
  await settle();
  assertEqual(events, [silent(7), silent(8)]);
});

test("skipping a phase cancels stale narration without skipping the next phase", async () => {
  const events = [];
  const audio = createAudioDirector((event) => events.push(event));
  audio.handle(say(11));
  audio.handle({ type: "stopVoice" });
  audio.handle(say(12));
  await settle();
  audio.setVolume(0);
  assertEqual(events, [silent(12)]);
});

test("a muted completion can enqueue a new line without losing its completion", async () => {
  const events = [];
  const audio = createAudioDirector((event) => {
    events.push(event);
    if (event.phaseId === 2) audio.handle(say(3));
  });
  audio.handle(say(2));
  audio.setEnabled(false);
  await settle();
  assertEqual(events, [silent(2), silent(3)]);
});
