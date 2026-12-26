import { assertEqual, test } from "../harness.js";
import { createEventVoice } from "../../site/js/host/event-voice.js";

// The fixture supplies both manifests and silent stand-ins for Web Audio.
// Only the main host has a tie line.
function booth() {
  const captions = [];
  const requests = [];
  const speech = [];
  const load = async (path) => {
    requests.push(path);
    const folder = path.split("/")[0];
    const names = folder === "music" ? ["solo", "tie"] : ["solo"];
    const clips = names.map((name) => {
      const id = folder + "." + name + ".1";
      return { id, role: "narrator", text: id, file: id + ".mp3", ms: 500 };
    });
    return { json: async () => ({ clips }), arrayBuffer: async () => new ArrayBuffer(0) };
  };
  const node = () => ({ gain: {}, connect() {}, disconnect() {}, start() {}, stop() {} });
  const context = { createBufferSource: node, createGain: node, decodeAudioData: async () => ({ duration: 0.5 }) };
  const voice = createEventVoice({ load, device: () => ({ context }), speech: (on) => speech.push(on), effects: {} });
  voice.setCaption((text) => captions.push(text));
  let phaseId = 0;
  async function react(reaction) {
    const game = { stage: "playing", room: "TEST", mode: { id: "rapid-fire", view: {}, reaction } };
    voice.sync({ ...game, phaseId: ++phaseId, phase: { name: "reveal" } });
    const board = { ...game, phaseId: ++phaseId, phase: { name: "scores", remainingMs: 4000 } };
    voice.sync(board);
    voice.sync(board);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return { voice, react, captions, requests, speech };
}

test("co-host reactions alternate with the main voice and fall back for a missing line", async () => {
  const { react, voice, captions, requests } = booth();
  await react("solo");
  await react("solo");
  await react("tie");
  await react("solo");
  voice.stop();
  assertEqual(captions.filter(Boolean), ["Rae \u00b7 cohost.solo.1", "music.solo.1", "music.tie.1", "Rae \u00b7 cohost.solo.1"]);
  assertEqual(requests.filter((path) => path.endsWith(".mp3")), [
    "cohost/cohost.solo.1.mp3", "music/music.solo.1.mp3", "music/music.tie.1.mp3", "cohost/cohost.solo.1.mp3",
  ]);
});

test("disabling the co-host skips guest requests and clears an active guest caption immediately", async () => {
  const { react, voice, captions, requests, speech } = booth();
  voice.setCohost(false);
  await voice.prepare();
  await react("solo");
  assertEqual(requests, ["music/manifest.json", "music/music.solo.1.mp3"]);
  assertEqual(captions, ["music.solo.1"]);
  voice.setCohost(true);
  await react("solo");
  voice.setCohost(false);
  assertEqual(captions, ["music.solo.1", "", "Rae \u00b7 cohost.solo.1", ""]);
  assertEqual(speech, [true, false, true, false]);
  await react("solo");
  voice.stop();
  assertEqual(captions.slice(-2), ["music.solo.1", ""]);
});
