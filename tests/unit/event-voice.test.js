import { assertEqual, test } from "../harness.js";
import { highlight, scorePacing } from "../../site/js/game/score-pacing.js";
import { createEventVoice } from "../../site/js/host/event-voice.js";

const seats = [
  { id: "a", rank: 1, score: 2000 }, { id: "b", rank: 2, score: 1000 }, { id: "c", rank: 3, score: 0 },
];
const snapshot = (view, players = seats, id = "music-year") => ({
  stage: "playing", room: "ABCD", phaseId: 9, phase: { name: "scores", remainingMs: 4000 },
  seats: players, mode: { id, weight: 1, view: { number: 2, count: 10, ...view } },
});

test("the host calls a comeback only when last place takes first", () => {
  const before = snapshot({});
  const top = (id) => [id, ...["a", "b", "c"].filter((seat) => seat !== id)].map((id, index) => ({ ...seats[index], id }));
  assertEqual(highlight(snapshot({}, top("c")), before), "comeback");
  assertEqual(highlight(snapshot({}, top("b")), before), "lead");
  assertEqual(highlight(snapshot({}, [seats[0], { ...seats[0], id: "b" }, seats[2]]), before), "tie");
  assertEqual(highlight(snapshot({}, [seats[0], { ...seats[1], score: 1980 }, seats[2]]), before), "photo");
  assertEqual(highlight(before, before), null);
});

test("a blank answer screen and a partial song guess never trigger a false sweep", () => {
  const before = snapshot({});
  const reaction = (view) => highlight(snapshot({ correct: 0, ...view }), before);
  assertEqual(reaction({ picks: {} }), null);
  assertEqual(reaction({ picks: { a: 1, b: 3 } }), "nobody");
  assertEqual(reaction({ picks: { a: 1, b: 0 } }), "solo");
  assertEqual(reaction({ picks: { a: 0, b: 0, c: 0 } }), "sweep");
  assertEqual(reaction({ picks: { a: 0, b: 0, c: 1 } }), "close");
  const both = { twoPicks: true, songCorrect: 2, picks: { a: 0, b: 0, c: 0 } };
  assertEqual(reaction({ ...both, songPicks: { a: 2, b: 1 } }), "double");
  assertEqual(reaction({ ...both, songPicks: { a: 2, b: 2, c: 2 } }), "sweep");
  assertEqual(reaction({ ...both, songPicks: { a: 3, b: 1 } }), "datehits");
  assertEqual(reaction({ ...both, picks: { b: 1 }, songPicks: { a: 2 } }), "titlehits");
  assertEqual(reaction({ ...both, picks: { b: 0 }, songPicks: { a: 2 } }), "split");
  assertEqual(reaction({ ...both, picks: { a: 2, b: 2 }, songPicks: { a: 1, b: 0 } }), "nobody");
  assertEqual(reaction({ streaks: { b: 3 } }), "streak");
});

test("a successful player bluff and a decoy that beats the truth get different lines", () => {
  const reveal = [{ truth: false, writers: ["a"], pickers: ["b", "c"] }];
  const before = snapshot({});
  assertEqual(highlight(snapshot({ right: 2, asked: 2 }, seats, "draw"), before), "drawing");
  assertEqual(highlight(snapshot({ right: 1, asked: 2 }, seats, "draw"), before), null);
  assertEqual(highlight(snapshot({ reveal }, seats, "bluff"), before), "lie");
  assertEqual(highlight(snapshot({ reveal, tally: { right: 1 } }, seats, "open-book"), before), "forgery");
  assertEqual(highlight(snapshot({ reveal, tally: { right: 2 } }, seats, "open-book"), before), null);
});

test("routine standings take two seconds while opening, final, lead changes, ties and reactions get four", () => {
  const prior = snapshot({});
  const pace = (view, players = seats, last = null) => scorePacing(snapshot(view, players, "rapid-fire"), prior, last);
  assertEqual(pace({}), { ms: 2000, line: null });
  assertEqual(pace({ number: 1 }).ms, 4000);
  assertEqual(pace({ number: 9 }), { ms: 2000, line: null });
  assertEqual(pace({ number: 10 }), { ms: 4000, line: null });
  assertEqual(pace({ streaks: { a: 3 } }), { ms: 4000, line: "streak" });
  const quiet = { number: 1, line: "solo" };
  assertEqual(pace({ streaks: { a: 3 } }, seats, quiet), { ms: 2000, line: null });
  assertEqual(pace({}, [{ ...seats[0], id: "b" }, { ...seats[1], id: "a" }, seats[2]], quiet).ms, 4000);
  assertEqual(pace({}, [seats[0], { ...seats[1], rank: 1, score: 2000 }, seats[2]], quiet).ms, 4000);
});

test("music cues survive consecutive rounds and alternate a repeated reaction with a handoff", () => {
  const prior = snapshot({});
  const call = (view, line) => scorePacing(snapshot(view), prior, { number: (view.number ?? 2) - 1, line });
  assertEqual(call({}, "next"), { ms: 4000, line: "next" });
  assertEqual(call({ streaks: { a: 3 } }, "solo"), { ms: 4000, line: "streak" });
  assertEqual(call({ correct: 1, picks: { a: 1 } }, "solo"), { ms: 4000, line: "next" });
  assertEqual(call({ number: 5 }, "double"), { ms: 4000, line: "half" });
  assertEqual(call({ number: 9 }, "double"), { ms: 4000, line: "last" });
  assertEqual(call({ number: 10 }, "last"), { ms: 4000, line: null });
});

test("event captions follow speech and stop on pause, with a quiet round between non-music reactions", async () => {
  const captions = [];
  const clips = [1, 2].map((n) => ({ id: "music.solo." + n, role: "narrator",
    ms: 700, text: "Solo " + n, file: "music.solo." + n + ".mp3" }));
  const load = async () => ({ json: async () => ({ clips }), arrayBuffer: async () => new ArrayBuffer(0) });
  const node = () => ({ gain: {}, connect() {}, disconnect() {}, start() {}, stop() {} });
  const device = () => ({ context: { createBufferSource: node, createGain: node, decodeAudioData: async () => ({ duration: 0.7 }) } });
  const voice = createEventVoice({ load, device, speech() {}, effects: { musicCue() {} } });
  voice.setCaption((s) => captions.push(s));
  let last = null;
  const round = async (number) => {
    const game = snapshot({ number, correct: 1, picks: { b: 1 } }, seats, "rapid-fire");
    voice.sync({ ...game, phaseId: number * 2, phase: { ...game.phase, name: "reveal" } });
    const { line, ms } = scorePacing(game, game, last);
    if (line) last = { number, line };
    voice.sync({ ...game, mode: { ...game.mode, reaction: line }, phase: { ...game.phase, remainingMs: ms }, phaseId: number * 2 + 1 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    voice.sync({ ...game, phaseId: number * 2 + 1, paused: true });
  };
  await round(1);
  assertEqual(captions.length, 2);
  assertEqual(captions[1], "");
  await round(2);
  assertEqual(captions.length, 2);
  await round(3);
  assertEqual(captions.length, 4);
  assertEqual(captions[0] === captions[2], false);
  voice.stop();
});

test("the second arrival gets a ready cue only when a Rapid Fire pair can play", async () => {
  const clips = [1, 2].map((n) => ({ id: "music.join." + n, role: "narrator",
    ms: 500, text: n === 1 ? "Welcome" : "Two players", file: "music.join." + n + ".mp3" }));
  const load = async () => ({ json: async () => ({ clips }), arrayBuffer: async () => new ArrayBuffer(0) });
  const node = () => ({ gain: {}, connect() {}, disconnect() {}, start() {}, stop() {} });
  const device = () => ({ context: { createBufferSource: node, createGain: node, decodeAudioData: async () => ({ duration: 0.5 }) } });
  for (const selected of ["rapid-fire", "bluff", "mix"]) {
    const lines = [];
    const voice = createEventVoice({ load, device, speech() {}, effects: {} });
    voice.setCaption((s) => { if (s) lines.push(s); });
    for (const size of [0, 1, 2, 3]) {
      voice.sync({ room: "TEST", stage: "lobby", settings: { selected },
        seats: Array.from({ length: size }, () => ({ connected: true })) });
      await new Promise((resolve) => setTimeout(resolve, 0));
      voice.stop();
    }
    assertEqual(lines, selected === "rapid-fire" ? ["Welcome", "Two players"] : ["Welcome"]);
  }
});

test("Mix calls the next game, including after a mode's own last question", () => {
  const game = snapshot({ number: 1, count: 1 });
  const call = (nextId, number = 1) => scorePacing({ ...game,
    mode: { ...game.mode, view: { ...game.mode.view, number, count: number } },
    show: { cycles: 2, nextId } }, game, null);
  assertEqual(call("draw"), { ms: 4000, line: "mixdraw" });
  assertEqual(call("bluff").line, "mixlies");
  assertEqual(call("rapid-fire").line, "mixtrivia");
  assertEqual(call("open-book", 4).line, "mixbook");
  assertEqual(call("music-year", 3).line, "mixmusic");
  assertEqual(call(null).line, null);
});
