// Save, reload and an interrupted connection with an in-memory clock and network.
import { assert, assertEqual, test } from "../harness.js";
import { World } from "../session-tools.js";
import { CODE_WAIT_MS, MAX_GAP_MS, MAX_SAVED_AGE_MS, ROOM_STORAGE_KEY } from "../../site/js/net/session-host.js";

test("a reload keeps the code, seats, lock, answers and time and waits for the host", async () => {
  const world = new World();
  await world.openHost();
  const phones = await world.seat(3);
  world.host.dispatch({ type: "lock", locked: true });
  world.startShow();
  await world.runToPhase("input");
  await world.run(2300);
  assert(phones[0].session.intent("answer", 2));
  await world.run(250);
  const game = world.host.screen().game;
  world.host.close();
  const before = world.savedRoom();
  await world.run(700);
  assertEqual(phones.map((phone) => phone.state()), ["away", "away", "away"]);
  await world.openHost();
  assertEqual(world.host.room, before.code);
  assertEqual(world.savedRoom().run, before.run + 1);
  assertEqual(world.savedRoom().token, before.token);
  assertEqual(world.net.probed, [before.code], "the saved room does not probe again");
  await world.run(1500);
  const after = world.host.screen();
  assert(after.resumed && after.locked && after.game.paused);
  assertEqual(after.game.seats, game.seats);
  assertEqual(after.game.phase, game.phase);
  assertEqual(phones.map((p) => p.session.view().mode.view.answer), [2, null, null]);
  assert(phones.every((phone) => phone.state() === "joined" && phone.session.view().paused));
  world.host.dispatch({ type: "resume" });
  await world.run(500);
  const next = world.host.screen();
  assert(!next.resumed && !next.game.paused);
  assert(next.game.phase.remainingMs < game.phase.remainingMs);
  assert(phones[1].session.intent("answer", 1));
  await world.run(500);
  assertEqual(phones[1].session.view().mode.view.answer, 1);
});

test("a new room discards a saved game and returns to the default rating", async () => {
  const world = new World();
  await world.openHost();
  await world.seat(2);
  world.host.dispatch({ type: "setTone", tone: "rated" });
  world.host.close();
  await world.openHost({ fresh: true });
  const screen = world.host.screen();
  assertEqual(screen.room, "GHJK");
  assertEqual(screen.game.seats, []);
  assertEqual(screen.game.tone, "family");
  assert(!screen.resumed && !screen.game.paused);
});

test("an empty saved lobby keeps its code and opens without a pause", async () => {
  const world = new World();
  await world.openHost();
  world.host.dispatch({ type: "lock", locked: true });
  world.host.close();
  await world.openHost();
  const screen = world.host.screen();
  assertEqual(screen.room, "BCDF");
  assert(!screen.resumed && !screen.game.paused && !screen.locked);
});

test("the host skips an expired or corrupt save", async () => {
  const world = new World();
  await world.openHost();
  world.host.close();
  world.clock.wallStart += MAX_SAVED_AGE_MS + 1;
  await world.openHost();
  assertEqual(world.host.room, "GHJK");
  world.host.close();
  world.storage.setItem(ROOM_STORAGE_KEY, "{");
  await world.openHost();
  assertEqual(world.host.room, "LMNP");
  world.host.close();
  world.storage.setItem(ROOM_STORAGE_KEY, JSON.stringify({ ...world.savedRoom(), game: "{}" }));
  await world.openHost();
  assertEqual(world.host.room, "QRST");
});

test("the host can play if the browser cannot save the room", async () => {
  const world = new World();
  world.storage.broken = true;
  await world.openHost();
  await world.seat(2);
  world.startShow();
  await world.runToPhase("input");
  assertEqual(world.savedRoom(), null);
  world.host.close();
  await world.openHost();
  assertEqual(world.host.room, "GHJK");
});

test("the host limits writes and forces a final save on close", async () => {
  const world = new World();
  await world.openHost();
  await world.seat(2);
  world.startShow();
  const before = world.storage.writes;
  await world.run(2000);
  assertEqual(world.storage.writes - before, 4);
  world.host.dispatch({ type: "lock", locked: true });
  assertEqual(world.savedRoom().locked, false);
  world.host.close();
  assertEqual(world.savedRoom().locked, true);
});

test("after the host sleeps it pauses instead of playing all the missed questions", async () => {
  const world = new World();
  await world.openHost();
  await world.seat(2);
  world.startShow();
  await world.runToPhase("input");
  const before = world.host.screen().game.phase;
  world.clock.jump(1350);
  assertEqual(world.host.screen().game.phase.remainingMs, before.remainingMs - 1350);
  world.clock.jump(MAX_GAP_MS + 1);
  await world.settle();
  const after = world.host.screen().game;
  assert(after.paused);
  assertEqual(after.phase.remainingMs, before.remainingMs - 1350);
  assertEqual(after.phase.name, "input");
});

test("a phone that can hear the host learns that the host cannot hear it", async () => {
  const world = new World();
  await world.openHost();
  const [phone] = await world.seat(1);
  phone.links[0].lossy = true;
  await world.run(11000);
  assertEqual(phone.session.view().seat.connected, false);
  assertEqual(phone.state(), "away");
  phone.links[0].lossy = false;
  phone.wake();
  await world.run(300);
  assertEqual(phone.state(), "joined");
});

test("the probe skips a room code that another host uses", async () => {
  const world = new World();
  world.net.busy.add("BCDF");
  await world.openHost();
  assertEqual(world.host.room, "GHJK");
  assertEqual(world.net.probed, ["BCDF", "GHJK"]);
  assertEqual(world.net.made, ["GHJK"]);
});

test("the host fails if it cannot find a free room code", async () => {
  const world = new World({ codes: [] });
  world.net.busy.add("ZZZZ");
  let failed = false;
  try {
    await world.openHost();
  } catch {
    failed = true;
  }
  assert(failed);
  assertEqual(world.net.hosts.length, 0);
  world.codes.push("GHJK");
  await world.openHost();
  assertEqual(world.host.room, "GHJK");
});

test("a broker that refuses the code makes the host try another code", async () => {
  const world = new World({ kinds: ["rtc", "relay"] });
  world.net.taken.add("BCDF");
  await world.openHost();
  assertEqual(world.host.room, "GHJK");
  assertEqual(world.net.made, ["BCDF", "GHJK"]);
  assertEqual(world.net.hosts.map((host) => host.code), ["GHJK", "GHJK"]);
});

test("a silent direct link does not delay the relay beyond the limit", async () => {
  const world = new World({ kinds: ["rtc", "relay"] });
  world.net.silent.add("rtc");
  const started = world.startHost();
  await world.settle();
  assertEqual(world.net.hosts.length, 1);
  await world.run(CODE_WAIT_MS);
  await world.settle();
  await started;
  assertEqual(world.host.screen().links, [{ kind: "rtc", state: "connecting" }, { kind: "relay", state: "open" }]);
  await world.seat(2);
});
