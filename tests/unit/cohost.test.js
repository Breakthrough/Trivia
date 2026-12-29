import { assertEqual, test } from "../harness.js";
import { apply, big, expire, send, toWrite, vote } from "../bluff-tools.js";
import { hostView } from "../../site/js/game/engine.js";
import { modes } from "../../site/js/game/modes/index.js";
import { lieSlides } from "../../site/js/game/modes/bluff.js";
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

function customBooth(manifests) {
  const captions = [];
  const requests = [];
  const load = async (path) => {
    requests.push(path);
    const folder = path.split("/")[0];
    const clips = (manifests[folder] || []).map((entry) => {
      const id = typeof entry === "string" ? folder + "." + entry + ".1" : entry.id;
      const text = typeof entry === "string" ? id : entry.text;
      return { id, role: "narrator", text, file: id + ".mp3", ms: 500 };
    });
    return { json: async () => ({ clips }), arrayBuffer: async () => new ArrayBuffer(0) };
  };
  const node = () => ({ gain: {}, connect() {}, disconnect() {}, start() {}, stop() {} });
  const context = { createBufferSource: node, createGain: node, decodeAudioData: async () => ({ duration: 0.5 }) };
  const voice = createEventVoice({ load, device: () => ({ context }), speech() {}, effects: {} });
  voice.setCaption((text) => { if (text) captions.push(text); });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { voice, captions, requests, settle };
}

test("cohost join clips stay in the join group and Rae alternates across lobby greetings and captain changes", async () => {
  // Without cohost.welcome.*, cohost.join.1 must NOT be remapped to welcome.
  const joinOnly = customBooth({
    music: [
      { id: "music.join.1", text: "Main welcome" },
      { id: "music.join.2", text: "Main ready" },
    ],
    cohost: [
      { id: "cohost.join.1", text: "Rae ready" },
    ],
  });
  const lobby = (seats, leadId = "a") => ({
    room: "TEST", stage: "lobby", leadId, settings: { selected: "rapid-fire" }, seats,
  });
  joinOnly.voice.sync(lobby([], null));
  await joinOnly.settle();
  joinOnly.voice.sync(lobby([{ id: "a", connected: true }]));
  await joinOnly.settle();
  joinOnly.voice.stop();
  joinOnly.voice.sync(lobby([{ id: "a", connected: true }, { id: "b", connected: true }]));
  await joinOnly.settle();
  joinOnly.voice.stop();
  assertEqual(joinOnly.captions, ["Main welcome", "Rae \u00b7 Rae ready"]);

  // With welcome, join and captain clips on both voices, Rae alternates across all three.
  const full = customBooth({
    music: [
      { id: "music.join.1", text: "music.welcome" },
      { id: "music.join.2", text: "music.join" },
      { id: "music.captain.1", text: "music.captain" },
    ],
    cohost: ["welcome", "join", "captain"],
  });
  full.voice.sync(lobby([], null));
  await full.settle();
  full.voice.sync(lobby([{ id: "a", connected: true }], "a"));
  await full.settle();
  full.voice.stop();
  full.voice.sync(lobby([{ id: "a", connected: true }, { id: "b", connected: true }], "a"));
  await full.settle();
  full.voice.stop();
  full.voice.sync(lobby([{ id: "a", connected: true }, { id: "b", connected: true }], "b"));
  await full.settle();
  full.voice.stop();
  full.voice.sync(lobby([{ id: "a", connected: true }, { id: "b", connected: true }], "a"));
  await full.settle();
  full.voice.stop();
  assertEqual(full.captions, [
    "Rae \u00b7 cohost.welcome.1",
    "music.join",
    "Rae \u00b7 cohost.captain.1",
    "music.captain",
  ]);
});

test("the main narrator stays the sole show opener while Rae alternates on later mode intros", async () => {
  const names = [
    "opener", "opendraw", "openbook", "opentitle", "openyear", "opendecade", "openboth",
    "draw", "book", "title", "year", "decade", "both",
  ];
  const { voice, captions, requests, settle } = customBooth({ music: names, cohost: names });
  let phaseId = 0;
  const syncIntro = async (id, view = {}) => {
    voice.sync({
      room: "TEST", stage: "playing", phaseId: ++phaseId,
      phase: { name: "intro", remainingMs: 4000 },
      mode: { id, view },
    });
    await settle();
  };
  // Show starts from lobby and final must always use the main narrator for open* lines.
  voice.sync({ room: "TEST", stage: "lobby", seats: [] });
  await settle();
  await syncIntro("draw");
  voice.sync({ room: "TEST", stage: "final", phaseId: ++phaseId, seats: [] });
  await settle();
  await syncIntro("rapid-fire");
  // Subsequent handoff intros inside a show alternate between Rae and main narrator.
  await syncIntro("draw");
  await syncIntro("open-book");
  await syncIntro("music-year", { titleOnly: true });
  await syncIntro("music-year", { twoPicks: true });
  await syncIntro("music-year", { difficulty: "easy" });
  await syncIntro("music-year", { difficulty: "hard" });
  voice.stop();
  assertEqual(captions, [
    "music.opendraw.1",
    "music.opener.1",
    "Rae \u00b7 cohost.draw.1",
    "music.book.1",
    "Rae \u00b7 cohost.title.1",
    "music.both.1",
    "Rae \u00b7 cohost.decade.1",
    "music.year.1",
  ]);
  assertEqual(requests.filter((p) => p.startsWith("cohost/cohost.open")), []);
});

test("Rae alternates with the main narrator on Hogwash live spotlight quips", async () => {
  let state = toWrite(4);
  state = send(state, 1, "write", "One");
  state = send(state, 2, "write", "Two");
  state = send(state, 3, "write", "Three");
  state = send(state, 4, "write", "Four");
  state = expire(state);
  const house = big(state).options.find((opt) => !["Ottawa", "One", "Two", "Three", "Four"].includes(opt.text)).text;
  state = vote(state, 2, "One", false);
  state = vote(state, 3, "Two", true);
  state = vote(state, 4, house, false);
  state = vote(state, 1, "Ottawa", false);
  state = expire(state);

  const slides = lieSlides(hostView(state, modes).mode.view.reveal);
  const cues = ["bust", "housetrap", "bluffhit"];
  const { voice, captions, settle } = customBooth({ music: cues, cohost: cues });
  let cur = apply(state, { type: "tick", ms: 10 });
  for (let i = 0; i < slides.length; i++) {
    voice.sync(hostView(cur, modes));
    await settle();
    if (i < slides.length - 1) cur = apply(cur, { type: "tick", ms: slides[i].ms });
  }
  voice.stop();
  const order = slides
    .map((s) => (s.kind !== "spotlight" ? null : s.busted ? "bust" : s.house ? "housetrap" : s.rows[0]?.pickers.length >= 2 ? "bluffhit" : null))
    .filter(Boolean);
  assertEqual(order.length, 2);
  assertEqual(captions, ["Rae \u00b7 cohost." + order[0] + ".1", "music." + order[1] + ".1"]);
});
