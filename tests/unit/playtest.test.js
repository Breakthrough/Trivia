import { assert, assertEqual, test } from "../harness.js";
import { join, run } from "../helpers.js";
import { intent, tick } from "../rapid-fire-tools.js";
import { createGame, hostView, loadState, saveState, seatView } from "../../site/js/game/engine.js";
import { loadPack, loadShowItems } from "../../site/js/game/content.js";
import { modes } from "../../site/js/game/modes/index.js";
import { checkPhoneMessage } from "../../site/js/shared/protocol.js";
import { selectMix, mixes } from "../../site/js/game/music-mixes.js";
import { randomSource } from "../../site/js/game/random.js";

function play(state, ...events) {
  return run(state, modes, ...events).state;
}

function begin(id, count, items) {
  return play(createGame("PARK", 45), ...Array.from({ length: count }, (_, i) => join(i + 1)), {
    type: "startShow", modes: [id], length: "short", lastIsFull: false, items: { [id]: items },
  });
}

const advance = (state) => play(state, tick(state.phase.remainingMs));
const phone = (state, id) => seatView(state, modes, id).mode.view;

function lobbyAfterReload(state) {
  const saved = saveState(state);
  const restored = loadState(saved, modes);
  assert(restored && restored.stage === "lobby");
  assertEqual(restored.mode, null);
  assertEqual(restored.seats.map((s) => s.id), state.seats.map((s) => s.id));
  assertEqual(restored.leadId, state.leadId);
  assert(restored.seats.every((s) => s.score === 0));
  return saved;
}

test("all five short games deal their full packs with storage unavailable", async () => {
  assertEqual(modes.length, 5);
  const modeIds = modes.map((mode) => mode.id);
  const items = await loadShowItems({ modeIds, modes, tone: "family", length: "short", storage: null });
  for (const mode of modes) assertEqual(items[mode.id].length, mode.itemCount("short"));
});

test("all genre and decade choices can fill 20 slots and Classic Rock can do it three times", async () => {
  const tracks = await loadPack("music-year");
  const random = randomSource(323).random;
  for (const { id } of mixes) {
    let used = [];
    for (let round = 0; round < (id === "rock" ? 3 : 1); ++round) {
      const result = selectMix(id, tracks, { count: 20, tone: "family", used, random });
      assertEqual(new Set(result.items.map((item) => item.id)).size, 20, id);
      assert(result.items.every((item) => !used.includes(item.id)));
      used = result.used;
    }
  }
});

test("a private song round never adds tracks to recovery data or flags", () => {
  const song = { id: "custom-1", tone: "family", year: 1998, title: "Test credit", privateSource: true,
    artist: "Example", videoId: "TESTSONG007", historyKey: "private-key", historyInTab: true };
  const state = advance(begin("music-year", 2, [song]));
  assert(!hostView(state, modes).actions.flagItem);
  const saved = lobbyAfterReload(state);
  for (const value of ["Test credit", "TESTSONG007", "private-key"]) assert(!saved.includes(value));
});

test("Fine Line full reconnect stays compact at ten seats and saves no artwork", async () => {
  let state = advance(advance(begin("draw", 10, await loadPack("draw"))));
  const id = state.mode.data.artistId;
  const other = state.seats.find((s) => s.id !== id).id;
  for (let n = 0; n < 4; ++n) {
    const value = { s: n, o: [[0, ...Array(375).fill(89999)]] };
    const event = intent(state, id, "ink", value);
    assert(checkPhoneMessage({ ...event, k: "test", n: 1, i: n + 1 }));
    state = play(state, event, event);
  }
  assertEqual(phone(state, id).ack, 4);
  state = play(state, intent(state, id, "sync", 1));
  assertEqual(phone(state, id).ink.flat().length, 1500);
  assert(new TextEncoder().encode(JSON.stringify(seatView(state, modes, id))).length < 15000);
  assertEqual(phone(state, other).target, null);
  assert(!Object.hasOwn(phone(state, other), "ink"));
  assert(!lobbyAfterReload(state).includes("89999"));
});

test("Open Book drafts are private and expire unless explicitly submitted", async () => {
  const pack = await loadPack("personal");
  let state = advance(begin("open-book", 3, pack));
  state = advance(play(state, intent(state, "s1", "consent", true)));
  state = play(state, intent(state, "s1", "draft", { index: 0, text: "Lemonade" }));
  assertEqual(phone(state, "s1").sheet[0], "Lemonade");
  assert(!JSON.stringify(phone(state, "s2")).includes("Lemonade"));
  assert(!JSON.stringify(hostView(state, modes)).includes("Lemonade"));
  assert(!lobbyAfterReload(state).includes("Lemonade"));
  state = advance(state);
  assert(!JSON.stringify(state.mode.data).includes("Lemonade"));
  assertEqual(state.phase.name, "closed");
});

test("Open Book keeps the Room only ballot free of house answers", async () => {
  const pack = (await loadPack("personal")).map((q) => ({ ...q, decoyMode: "room" }));
  const answers = ["Ice", "Cedar", "Piano", "Pears", "Bread", "Boots"];
  let state = advance(begin("open-book", 6, pack));
  for (const { id } of state.seats) state = play(state, intent(state, id, "consent", true));
  state = advance(state);
  for (const [index, { id }] of state.seats.entries()) {
    state = play(state, intent(state, id, "submit", { answers: [answers[index], null, null, null] }));
  }
  state = advance(advance(state));
  const ballot = hostView(state, modes).mode.view;
  assertEqual(ballot.truth, null);
  assertEqual(ballot.options.map((o) => o.text).sort(), [...answers].sort());
  assert(ballot.options.every((o) => Object.keys(o).length === 2));
  assert(!lobbyAfterReload(state).includes("Cedar"));
  state = play(state, intent(state, ballot.subjectId, "withdraw", null));
  assertEqual(state.phase.name, "closed");
  assertEqual(hostView(state, modes).mode.view.truth, null);
  assert(state.seats.every((s) => !s.score));
});
