import { assert, assertEqual, test } from "../harness.js";
import { apply, big, expire, send, toWrite, vote } from "../bluff-tools.js";
import { hostView } from "../../site/js/game/engine.js";
import { modes } from "../../site/js/game/modes/index.js";
import { lieSlides } from "../../site/js/game/modes/bluff.js";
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
  assertEqual(highlight(snapshot({ right: 1, asked: 2 }, seats, "draw"), before), "drawsolo");
  assertEqual(highlight(snapshot({ right: 2, asked: 3 }, seats, "draw"), before), null);
  assertEqual(highlight(snapshot({ reveal }, seats, "bluff"), before), "lie");
  assertEqual(highlight(snapshot({ reveal, tally: { right: 1 } }, seats, "open-book"), before), "forgery");
  assertEqual(highlight(snapshot({ reveal, tally: { right: 2 } }, seats, "open-book"), before), null);
});

test("routine standings take two seconds while opening, final, lead changes, ties and reactions get four", () => {
  const prior = snapshot({});
  const pace = (view, players = seats, last = null) => scorePacing(snapshot(view, players, "rapid-fire"), prior, last);
  assertEqual(pace({}), { ms: 2000, line: null });
  assertEqual(pace({ number: 1 }).ms, 4000);
  assertEqual(pace({ number: 4 }), { ms: 2000, line: null });
  assertEqual(pace({ number: 5 }), { ms: 4000, line: "midgame" });
  assertEqual(pace({ number: 9 }), { ms: 4000, line: "finalround" });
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

test("Rapid Fire bonus wheel specials trigger dedicated lines while routine plus and no-op steals fall through", () => {
  const before = snapshot({}, seats, "rapid-fire");
  const call = (view, players = seats) => highlight(snapshot(view, players, "rapid-fire"), before);
  assertEqual(call({ wheel: { kind: "double", victimId: null }, streaks: { a: 3 } }), "wheeldouble");
  assertEqual(call({ wheel: { kind: "steal", victimId: "b" } }), "wheelsteal");
  assertEqual(call({ wheel: { kind: "steal", victimId: null }, correct: 0, picks: { a: 0, b: 1 } }), "solo");
  assertEqual(call({ wheel: { kind: "steal", victimId: null } }), null);
  assertEqual(call({ wheel: { kind: "share", victimId: null } }), "wheelshare");
  assertEqual(call({ wheel: { kind: "whiff", victimId: null } }), "wheelwhiff");
  assertEqual(call({ wheel: { kind: "plus", value: 300, victimId: null }, streaks: { a: 3 } }), "streak");
  assertEqual(call({ wheel: { kind: "plus", value: 200, victimId: null }, correct: 1, picks: { a: 1, b: 2 } }), "solo");
  assertEqual(call({ wheel: { kind: "plus", value: 100, victimId: null } }), null);
  // Standings drama still outranks a wheel special.
  const leadChange = [{ ...seats[0], id: "b" }, { ...seats[1], id: "a" }, seats[2]];
  assertEqual(call({ wheel: { kind: "double", victimId: null } }, leadChange), "lead");
});

test("Hogwash, Fine Line and Open Book score highlights cover misses, solos, house traps and truths", () => {
  const before = snapshot({});
  const bluff = (view) => highlight(snapshot(view, seats, "bluff"), before);
  const crowdLie = { truth: false, writers: ["a"], pickers: ["b", "c"] };
  const houseHit = { truth: false, writers: [], pickers: ["b"] };
  const truthHit = { truth: true, writers: [], pickers: ["a"] };
  const emptyLie = { truth: false, writers: ["b"], pickers: [] };
  assertEqual(bluff({ missedDoubles: ["b"], reveal: [crowdLie, houseHit], matchedCount: 1 }), "bust");
  assertEqual(bluff({ missedDoubles: [], reveal: [crowdLie, houseHit], matchedCount: 1 }), "lie");
  assertEqual(bluff({ reveal: [houseHit, truthHit], matchedCount: 1 }), "housetrap");
  assertEqual(bluff({ reveal: [truthHit, emptyLie], matchedCount: 1 }), "wrote");
  assertEqual(bluff({ reveal: [truthHit, emptyLie], matchedCount: 0 }), "spotted");
  assertEqual(bluff({ reveal: [truthHit, { truth: false, writers: ["b"], pickers: ["c"] }] }), null);
  assertEqual(bluff({ reveal: [{ truth: true, writers: [], pickers: [] }, emptyLie] }), null);

  const draw = (view) => highlight(snapshot(view, seats, "draw"), before);
  assertEqual(draw({ asked: 1, right: 1 }), "drawing");
  assertEqual(draw({ asked: 2, right: 0 }), "drawmiss");
  assertEqual(draw({ asked: 1, right: 0 }), "drawmiss");
  assertEqual(draw({ asked: 2, right: 1 }), "drawsolo");
  assertEqual(draw({ asked: 3, right: 1 }), "drawsolo");
  assertEqual(draw({ asked: 3, right: 2 }), null);
  assertEqual(draw({ asked: 0, right: 0 }), null);

  const book = (view) => highlight(snapshot(view, seats, "open-book"), before);
  assertEqual(book({ reveal: [{ truth: false, pickers: ["b", "c"] }], tally: { right: 1, of: 3 } }), "forgery");
  assertEqual(book({ reveal: [{ truth: false, pickers: ["b", "c"] }], tally: { right: 0, of: 2 } }), "forgery");
  assertEqual(book({ reveal: [{ truth: true, pickers: ["a", "b", "c"] }], tally: { right: 3, of: 3 } }), "booksweep");
  assertEqual(book({ reveal: [{ truth: true, pickers: [] }, { truth: false, pickers: ["b"] }, { truth: false, pickers: ["c"] }],
    tally: { right: 0, of: 2 } }), "bookmiss");
  assertEqual(book({ reveal: [{ truth: true, pickers: [] }, { truth: false, pickers: [] }], tally: { right: 0, of: 2 } }), null);
  assertEqual(book({ reveal: [{ truth: true, pickers: ["a"] }, { truth: false, pickers: ["b"] }], tally: { right: 1, of: 3 } }), "booksolo");
  assertEqual(book({ reveal: [{ truth: true, pickers: ["a", "b"] }, { truth: false, pickers: ["c"] }], tally: { right: 2, of: 3 } }), null);
  assertEqual(book({ reveal: [{ truth: true, pickers: ["a"] }], tally: { right: 1, of: 1 } }), null);
});

test("non-music standalone modes call midgame and finalround without overriding Music or Mix", () => {
  const before = snapshot({});
  const pace = (id, view, last = null) => scorePacing(snapshot(view, seats, id), before, last);
  // 4-round Hogwash: round 2 midgame, round 3 finalround, round 4 final stage.
  assertEqual(pace("bluff", { number: 1, count: 4, reveal: [] }), { ms: 4000, line: null });
  assertEqual(pace("bluff", { number: 2, count: 4, reveal: [] }), { ms: 4000, line: "midgame" });
  assertEqual(pace("bluff", { number: 3, count: 4, reveal: [] }, { number: 2, line: "midgame" }), { ms: 4000, line: "finalround" });
  assertEqual(pace("bluff", { number: 4, count: 4, reveal: [] }), { ms: 4000, line: null });
  // 2-round short Hogwash skips midgame and finalround.
  assertEqual(pace("bluff", { number: 1, count: 2, reveal: [] }), { ms: 4000, line: null });
  assertEqual(pace("bluff", { number: 2, count: 2, reveal: [] }), { ms: 4000, line: null });
  // Fine Line (8), Open Book (6), Rapid Fire short (6).
  assertEqual(pace("draw", { number: 3, count: 8 }), { ms: 2000, line: null });
  assertEqual(pace("draw", { number: 4, count: 8 }), { ms: 4000, line: "midgame" });
  assertEqual(pace("draw", { number: 7, count: 8 }), { ms: 4000, line: "finalround" });
  assertEqual(pace("open-book", { number: 3, count: 6, reveal: [] }), { ms: 4000, line: "midgame" });
  assertEqual(pace("open-book", { number: 5, count: 6, reveal: [] }), { ms: 4000, line: "finalround" });
  assertEqual(pace("rapid-fire", { number: 3, count: 6 }), { ms: 4000, line: "midgame" });
  assertEqual(pace("rapid-fire", { number: 5, count: 6 }), { ms: 4000, line: "finalround" });
  // A fresh highlight wins on a pacing round; a repeated highlight falls back to the pacing beat.
  assertEqual(pace("bluff", { number: 2, count: 4, missedDoubles: ["b"], reveal: [] }), { ms: 4000, line: "bust" });
  assertEqual(pace("bluff", { number: 2, count: 4, missedDoubles: ["b"], reveal: [] }, { number: 1, line: "bust" }),
    { ms: 4000, line: "midgame" });
  // Music keeps half/last and Mix keeps handoffs.
  assertEqual(pace("music-year", { number: 5, count: 10 }), { ms: 4000, line: "half" });
  assertEqual(pace("music-year", { number: 9, count: 10 }), { ms: 4000, line: "last" });
  const mixGame = { ...snapshot({ number: 2, count: 4, reveal: [] }, seats, "bluff"), show: { cycles: 2, nextId: "draw" } };
  assertEqual(scorePacing(mixGame, before, null), { ms: 4000, line: "mixdraw" });
});

test("high-drama cues bypass the one-round cooldown unless repeated back-to-back", () => {
  const before = snapshot({});
  const recent = { number: 1, line: "solo" };
  const pace = (id, view, last = recent, players = seats) => scorePacing(snapshot(view, players, id), before, last);
  // Routine cues still obey the 1-round cooldown.
  assertEqual(pace("rapid-fire", { number: 2, streaks: { a: 3 } }), { ms: 2000, line: null });
  assertEqual(pace("draw", { number: 2, asked: 2, right: 2 }), { ms: 2000, line: null });
  assertEqual(pace("bluff", { number: 2, matchedCount: 1, reveal: [] }), { ms: 2000, line: null });
  assertEqual(pace("open-book", { number: 2, reveal: [], tally: { right: 2, of: 2 } }), { ms: 2000, line: null });
  // High-drama cues bypass cooldown after a different cue.
  assertEqual(pace("bluff", { number: 2, missedDoubles: ["b"], reveal: [] }), { ms: 4000, line: "bust" });
  assertEqual(pace("bluff", { number: 2, reveal: [{ truth: false, writers: ["a"], pickers: ["b", "c"] }] }),
    { ms: 4000, line: "lie" });
  assertEqual(pace("bluff", { number: 2, reveal: [{ truth: false, writers: [], pickers: ["b"] }] }),
    { ms: 4000, line: "housetrap" });
  assertEqual(pace("rapid-fire", { number: 2, wheel: { kind: "steal", victimId: "b" } }), { ms: 4000, line: "wheelsteal" });
  assertEqual(pace("rapid-fire", { number: 2, wheel: { kind: "whiff", victimId: null } }), { ms: 4000, line: "wheelwhiff" });
  assertEqual(pace("open-book", { number: 2, reveal: [{ truth: false, pickers: ["b", "c"] }], tally: { right: 1, of: 3 } }),
    { ms: 4000, line: "forgery" });
  assertEqual(pace("rapid-fire", { number: 2 }, recent, [{ ...seats[0], id: "b" }, { ...seats[1], id: "a" }, seats[2]]),
    { ms: 4000, line: "lead" });
  // Back-to-back identical high-drama cues do not repeat.
  assertEqual(pace("bluff", { number: 2, count: 10, missedDoubles: ["b"], reveal: [] }, { number: 1, line: "bust" }),
    { ms: 2000, line: null });
  assertEqual(pace("bluff", { number: 2, count: 10, reveal: [{ truth: false, writers: ["a"], pickers: ["b", "c"] }] },
    { number: 1, line: "bust" }), { ms: 4000, line: "lie" });
});

function lieBooth() {
  const captions = [];
  let stops = 0;
  const cues = ["bust", "housetrap", "bluffhit"];
  const clips = cues.map((name) => ({
    id: "music." + name + ".1", role: "narrator", ms: 500, text: name, file: "music." + name + ".1.mp3",
  }));
  const load = async (path) => ({
    json: async () => ({ clips: path.startsWith("music/") ? clips : [] }),
    arrayBuffer: async () => new ArrayBuffer(0),
  });
  const node = () => ({ gain: {}, connect() {}, disconnect() {}, start() {}, stop() { stops += 1; } });
  const device = () => ({ context: { createBufferSource: node, createGain: node, decodeAudioData: async () => ({ duration: 0.5 }) } });
  const voice = createEventVoice({ load, device, speech() {}, effects: {} });
  voice.setCaption((text) => captions.push(text));
  return { voice, captions, stops: () => stops };
}

test("Hogwash live spotlights speak on busts, house traps and crowd bluffs, stop on advance, and cap at two quips", async () => {
  // Round 1: routine 1-fooled lie, busted Double Down, fooled house lie, and unpicked lies.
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
  assertEqual(state.phase.name, "lies");

  const slides = lieSlides(hostView(state, modes).mode.view.reveal);
  assert(slides.some((s) => s.kind === "unpicked"), "expected an unpicked summary slide");
  const { voice, captions, stops } = lieBooth();
  const bySlide = [];
  state = apply(state, { type: "tick", ms: 10 });
  for (let i = 0; i < slides.length; i++) {
    const beforeLen = captions.length;
    voice.sync(hostView(state, modes));
    await new Promise((resolve) => setTimeout(resolve, 0));
    bySlide.push(captions.slice(beforeLen).filter(Boolean));
    if (i < slides.length - 1) state = apply(state, { type: "tick", ms: slides[i].ms });
  }
  const expected = slides.map((s) => {
    if (s.kind !== "spotlight") return [];
    if (s.busted) return ["bust"];
    if (s.house) return ["housetrap"];
    return s.rows[0]?.pickers.length >= 2 ? ["bluffhit"] : [];
  });
  assertEqual(bySlide, expected);
  assertEqual(captions.filter(Boolean).sort(), ["bust", "housetrap"]);
  // Advancing away from the first speaking slide must stop its active audio.
  assert(stops() >= 1, "expected active spotlight speech to stop on slide advance");
  voice.stop();

  // Round 2: three 2-fooled player lies trigger bluffhit and cap at 2 quips per round.
  let crowd = toWrite(6);
  const words = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta"];
  for (let i = 0; i < 6; i++) crowd = send(crowd, i + 1, "write", words[i]);
  crowd = expire(crowd);
  crowd = vote(crowd, 2, "Alpha", false);
  crowd = vote(crowd, 3, "Alpha", false);
  crowd = vote(crowd, 4, "Beta", false);
  crowd = vote(crowd, 5, "Beta", false);
  crowd = vote(crowd, 1, "Gamma", false);
  crowd = vote(crowd, 6, "Gamma", false);
  crowd = expire(crowd);
  const crowdSlides = lieSlides(hostView(crowd, modes).mode.view.reveal);
  const crowdBooth = lieBooth();
  crowd = apply(crowd, { type: "tick", ms: 10 });
  for (let i = 0; i < crowdSlides.length; i++) {
    crowdBooth.voice.sync(hostView(crowd, modes));
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (i < crowdSlides.length - 1) crowd = apply(crowd, { type: "tick", ms: crowdSlides[i].ms });
  }
  assertEqual(crowdBooth.captions.filter(Boolean), ["bluffhit", "bluffhit"]);
  assert(crowdBooth.stops() >= 2, "expected speech to stop between consecutive speaking slides");
  crowdBooth.voice.stop();
});

test("Hogwash live spotlights stay quiet when less than 2500ms remain on the slide", async () => {
  let state = toWrite(3);
  state = send(state, 1, "write", "Trap");
  state = send(state, 2, "write", "Blank");
  state = send(state, 3, "write", "Other");
  state = expire(state);
  state = vote(state, 2, "Trap", true);
  state = vote(state, 1, "Ottawa", false);
  state = vote(state, 3, "Ottawa", false);
  state = expire(state);
  const slides = lieSlides(hostView(state, modes).mode.view.reveal);
  const bustIndex = slides.findIndex((s) => s.kind === "spotlight" && s.busted);
  assert(bustIndex >= 0, "expected a busted spotlight slide");
  const startMs = slides.slice(0, bustIndex).reduce((sum, s) => sum + s.ms, 0);
  // Jump to 2000ms left on the busted slide before the first sync.
  state = apply(state, { type: "tick", ms: startMs + slides[bustIndex].ms - 2000 });
  const { voice, captions } = lieBooth();
  voice.sync(hostView(state, modes));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEqual(captions, []);
  voice.stop();
});
