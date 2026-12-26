// Tests of the session layer during a game: intents, views, two links, and seats that are away.
import { assert, assertEqual, test } from "../harness.js";
import { World } from "../session-tools.js";
import { makeItems } from "../rapid-fire-tools.js";
import { RATE_BURST, RATE_PER_SECOND } from "../../site/js/net/session-host.js";
import { SEATS_STORAGE_KEY } from "../../site/js/net/session-player.js";
import { PROTOCOL_VERSION } from "../../site/js/shared/protocol.js";

/** Gives the secret token of the seat of a phone. */
function tokenOf(phone) {
  return JSON.parse(phone.storage.getItem(SEATS_STORAGE_KEY)).BCDF.token;
}

/** Gives the id of the seat of a phone. */
function seatIdOf(phone) {
  return phone.session.view().seat.id;
}

/** Counts the "view" messages that a link of a phone got. */
function viewCount(phone, index = 0) {
  return phone.links[index].got.filter((message) => message.type === "view").length;
}

/** Makes a room with seats and a game of Rapid Fire in the "input" phase of the first question. */
async function playToInput(seats, options) {
  const world = new World(options);
  await world.openHost();
  const phones = await world.seat(seats);
  world.startShow();
  await world.runToPhase("input");
  await world.run(300);
  return { world, phones };
}

test("a lost last change retries inside grace without restoring a superseded answer", async () => {
  const world = new World();
  await world.openHost();
  const [phone] = await world.seat(2);
  world.host.dispatch({ type: "startShow", modes: ["rapid-fire"], length: "short",
    lastIsFull: false, answerGrace: true, items: { "rapid-fire": makeItems(2) } });
  await world.runToPhase("input");
  await world.run(300);
  const link = phone.links[0];
  const right = world.savedGame().mode.data.correct;
  const answers = () => link.sent.filter(message => message.type === "intent" && message.kind === "answer");
  assert(phone.session.intent("answer", (right + 1) % 4));
  await world.run(400);
  await world.run(world.host.screen().game.phase.remainingMs - 100);
  link.lossy = true;
  assert(phone.session.intent("answer", (right + 2) % 4));
  assert(phone.session.intent("answer", right));
  const [original, older, last] = answers();
  link.lossy = false;
  // The phone gets a duplicate acknowledgement of its original pick.
  link.take({ type: "ack", i: original.i });
  await world.run(850);
  const retry = answers()[3];
  assert(retry, "the lost change must retry before the one-second grace ends");
  assertEqual([retry.i, retry.value], [last.i, right]);
  assert(retry.n > last.n);
  const hostLink = world.net.hostLink("relay", phone.name);
  hostLink.take(older);
  hostLink.take(last);
  await world.run(200);
  const view = phone.session.view();
  assertEqual([view.phase.locked, view.mode.view.answer], [true, right]);
  await world.run(400);
  assertEqual([phone.session.view().phase.name, phone.session.view().mode.view.answer], ["reveal", right]);
  assertEqual(answers().length, 4, "confirmation ends the retry");
  world.host.close();
});

test("an answer in transit at pause counts when the same question resumes", async () => {
  const { world, phones } = await playToInput(3);
  const phone = phones[1];
  world.host.dispatch({ type: "pause" });
  assert(phone.session.intent("answer", 2));
  await world.run(1400);
  assertEqual(world.host.screen().game.mode.view.answered, []);
  world.host.dispatch({ type: "resume" });
  await world.run(800);
  assertEqual(phone.session.view().mode.view.answer, 2);
});

test("the lead can continue on the phone without confirming away a change made during a pause", async () => {
  const world = new World();
  await world.openHost();
  const [lead] = await world.seat(3);
  world.host.dispatch({ type: "startShow", modes: ["rapid-fire"], length: "short",
    lastIsFull: false, answerGrace: true, items: { "rapid-fire": makeItems(2) } });
  await world.runToPhase("input");
  await world.run(300);
  assert(lead.session.intent("answer", 0));
  await world.run(300);
  world.host.dispatch({ type: "pause" });
  assert(lead.session.intent("answer", 1)); // The phone has not seen the pause yet.
  await world.run(500);
  assert(lead.session.view().paused);
  assertEqual(lead.session.view().mode.view.answer, 0);
  assert(lead.session.intent("lead:resume"));
  await world.run(800);
  assert(!lead.session.view().paused);
  assertEqual(lead.session.view().mode.view.answer, 1);
  const intents = lead.links[0].sent.filter(message => message.type === "intent");
  const resume = intents.find(message => message.kind === "lead:resume");
  const retry = intents[intents.length - 1];
  assert(retry.kind === "answer" && retry.i > resume.i);
  await world.run(1500);
  assertEqual(lead.links[0].sent.filter(message => message.type === "intent").length, intents.length);
  world.host.close();
});

test("the lead's consent and withdrawal survive a phone-initiated resume in Open Book", async () => {
  const world = new World();
  await world.openHost();
  const [lead] = await world.seat(3);
  world.host.dispatch({ type: "startShow", modes: ["open-book"], length: "short", lastIsFull: false,
    answerGrace: true, items: { "open-book": [{ id: "first", tone: "family", prompt: "A hobby?",
      decoys: ["Reading", "Drawing", "Writing"] }] } });
  async function duringPause(kind, value = null) {
    world.host.dispatch({ type: "pause" });
    assert(lead.session.intent(kind, value));
    await world.run(500);
    assert(lead.session.view().paused);
    assert(lead.session.intent("lead:resume"));
    await world.run(600);
  }
  await world.runToPhase("consent");
  await world.run(300);
  await duringPause("consent", true);
  assertEqual(lead.session.view().mode.view.consent, true);
  await world.runToPhase("answers");
  await world.run(300);
  assert(lead.session.intent("submit", { answers: ["Knitting"] }));
  await world.runToPhase("guess");
  await world.run(300);
  assert(lead.session.view().mode.view.canWithdraw);
  await duringPause("withdraw");
  const result = world.host.screen().game;
  assertEqual([result.phase.name, result.mode.view.closed, result.mode.view.truth], ["closed", "withdrawn", null]);
  world.host.close();
});

test("no phone gets the right answer before the reveal, or the view of a different seat", async () => {
  const { world, phones } = await playToInput(3);
  const ids = phones.map(seatIdOf);
  const right = world.savedGame().mode.data.correct;
  const wrong = (right + 1) % 4;
  assert(phones[0].session.intent("answer", right));
  assert(phones[1].session.intent("answer", wrong));
  await world.run(500);
  assertEqual(world.host.screen().game.phase.name, "input");
  assertEqual(world.host.screen().game.mode.view.answered.slice().sort(), [ids[0], ids[1]].sort());
  assertEqual(phones.map((phone) => phone.session.view().mode.view.answer), [right, wrong, null]);

  phones.forEach((phone, index) => {
    let views = 0;
    for (const message of phone.links[0].got) {
      assert(["welcome", "view", "pong", "ack"].includes(message.type), "an unexpected message: " + message.type);
      const view = message.view;
      if (!view) continue;
      views += 1;
      if (view.seat) assertEqual(view.seat.id, ids[index], "a phone got the view of a different seat");
      if (view.mode) {
        assertEqual(view.mode.view.correct, null, "a phone got the right answer before the reveal");
        assert(view.mode.view.answer === null || index < 2, "a phone got an answer that it did not give");
      }
    }
    assert(views >= 3, "the phone got views");
    const text = JSON.stringify(phone.links[0].got);
    phones.forEach((other, otherIndex) => {
      if (otherIndex !== index) assert(!text.includes(tokenOf(other)), "a phone got the token of a different seat");
    });
  });

  await world.runToPhase("reveal");
  await world.run(300);
  for (const phone of phones) assertEqual(phone.session.view().mode.view.correct, right);
  assertEqual(phones.map((phone) => phone.session.view().mode.view.points > 0), [true, false, false]);
});

test("an intent counts only for the seat of its link, and only with the token of that seat", async () => {
  const { world, phones } = await playToInput(2);
  const [first, second] = phones;
  const answered = () => world.host.screen().game.mode.view.answered;
  const phaseId = second.session.view().phaseId;
  const hostLink = world.net.hostLink("relay", second.name);
  const n = world.clock.wall() + 100;
  // The link of the second seat sends the token of the first seat, a wrong token, and no token.
  hostLink.take({ type: "intent", k: tokenOf(first), n, i: n, phaseId, kind: "answer", value: 0 });
  hostLink.take({ type: "intent", k: "ffffffffffffffffffff", n: n + 1, i: n + 1, phaseId, kind: "answer", value: 0 });
  hostLink.take({ type: "intent", n: n + 2, i: n + 2, phaseId, kind: "answer", value: 0 });
  assertEqual(answered(), []);
  // The public seat id in a message proves nothing: the answer is for the seat of the link.
  hostLink.take({ type: "intent", seatId: seatIdOf(first), k: tokenOf(second), n: n + 3, i: n + 3, phaseId, kind: "answer", value: 0 });
  assertEqual(answered(), [seatIdOf(second)]);
});

test("the host ignores an intent with the id of an earlier phase", async () => {
  const world = new World();
  await world.openHost();
  const phones = await world.seat(2);
  world.startShow();
  await world.runToPhase("reading");
  const oldPhase = world.host.screen().game.phaseId;
  await world.runToPhase("input");
  const phaseId = world.host.screen().game.phaseId;
  assert(phaseId > oldPhase);
  const hostLink = world.net.hostLink("relay", phones[0].name);
  const n = world.clock.wall() + 100;
  hostLink.take({ type: "intent", k: tokenOf(phones[0]), n, i: n, phaseId: oldPhase, kind: "answer", value: 0 });
  hostLink.take({ type: "intent", k: tokenOf(phones[0]), n: n + 1, i: n + 1, phaseId: phaseId + 1, kind: "answer", value: 0 });
  assertEqual(world.host.screen().game.mode.view.answered, []);
  hostLink.take({ type: "intent", k: tokenOf(phones[0]), n: n + 2, i: n + 2, phaseId, kind: "answer", value: 0 });
  assertEqual(world.host.screen().game.mode.view.answered, [seatIdOf(phones[0])]);
});

test("a copy of an old message does nothing", async () => {
  const { world, phones } = await playToInput(2);
  const [lead] = phones;
  world.effects.length = 0;
  assert(lead.session.intent("lead:flagItem", null));
  await world.run(300);
  assertEqual(world.effects.filter((effect) => effect.type === "flagItem").length, 1);
  const hostLink = world.net.hostLink("relay", lead.name);
  const oldIntent = lead.links[0].sent.find((message) => message.type === "intent");
  const oldPing = lead.links[0].sent.find((message) => message.type === "ping" && message.k);
  hostLink.take(oldIntent);
  hostLink.take(oldIntent);
  assertEqual(world.effects.filter((effect) => effect.type === "flagItem").length, 1);

  // The phone goes away. A copy of an old ping does not bring the seat back.
  lead.links[0].lossy = true;
  await world.run(13500);
  assertEqual(world.host.screen().game.seats[0].connected, false);
  hostLink.take(oldPing);
  hostLink.take(oldIntent);
  assertEqual(world.host.screen().game.seats[0].connected, false);
  assertEqual(world.effects.filter((effect) => effect.type === "flagItem").length, 1);
});

test("the phone sends an intent again until the host confirms it, and the host does it one time", async () => {
  const { world, phones } = await playToInput(2);
  const [lead] = phones;
  const link = lead.links[0];
  const hostLink = world.net.hostLink("relay", lead.name);
  const flags = () => world.effects.filter((effect) => effect.type === "flagItem").length;
  const copies = () => link.sent.filter((message) => message.type === "intent").length;
  world.effects.length = 0;

  // The first copy is lost on its way to the host.
  link.lossy = true;
  assert(lead.session.intent("lead:flagItem", null));
  await world.run(300);
  assertEqual(flags(), 0);
  link.lossy = false;
  await world.run(2000);
  assertEqual(flags(), 1);
  assertEqual(copies(), 2);
  await world.run(3000);
  assertEqual(copies(), 2, "the host confirmed the intent, so the phone sends it no more");

  // The confirmation is lost on its way to the phone.
  hostLink.lossy = true;
  assert(lead.session.intent("lead:flagItem", null));
  await world.run(2000);
  hostLink.lossy = false;
  await world.run(2000);
  assertEqual(flags(), 2, "the second copy of an intent has the same id, and the host does it one time");
  assert(copies() >= 4);
  const sent = link.sent.filter((message) => message.type === "intent").slice(2);
  assert(sent.every((message) => message.i === sent[0].i), "each copy has the id of the first copy");
  assert(sent[1].n > sent[0].n, "each copy has a new number");
});

test("the lead can start the show and pause the game from the phone", async () => {
  const world = new World();
  await world.openHost();
  const [lead, other] = await world.seat(2);
  // The first phone can start only after its view includes the second player.
  await world.run(200);
  assertEqual(lead.session.view().can.start, true);
  assertEqual(other.session.view().can.start, false);
  // Only the lead gets the request through.
  assert(other.session.intent("lead:start", null));
  await world.run(200);
  assertEqual(world.effects.filter((effect) => effect.type === "request").length, 0);
  assert(lead.session.intent("lead:start", null));
  await world.run(200);
  assertEqual(world.effects.filter((effect) => effect.type === "request"), [{ type: "request", name: "startShow" }]);
  world.startShow();
  await world.runToPhase("input");
  assert(lead.session.intent("lead:pause", null));
  await world.run(300);
  assertEqual(world.host.screen().game.paused, true);
  assertEqual(other.session.view().paused, true);
  assert(lead.session.intent("lead:resume", null));
  await world.run(300);
  assertEqual(world.host.screen().game.paused, false);
});

test("a phone without a seat or without a view cannot send an intent", async () => {
  const world = new World();
  await world.openHost();
  const phone = world.addPhone();
  assertEqual(phone.session.intent("answer", 0), false);
  await world.settle();
  assertEqual(phone.session.intent("answer", 0), false);
  phone.session.join({ name: "Sam", avatar: "crown" });
  await world.settle();
  assertEqual(phone.session.intent("answer", 0), true);
  // The session refuses an intent that the host would drop.
  assertEqual(phone.session.intent("not a kind", 0), false);
  assertEqual(phone.session.intent("answer", "x".repeat(5000)), false);
  assertEqual(phone.session.intent("answer", [[[[[0]]]]]), false);
  world.net.cut(phone.links[0]);
  assertEqual(phone.session.intent("answer", 0), false);
});

test("messages that are not correct do not stop the host and change nothing", async () => {
  const { world, phones } = await playToInput(2);
  const [first, second] = phones;
  const token = tokenOf(second);
  const phaseId = second.session.view().phaseId;
  const hostLink = world.net.hostLink("relay", second.name);
  const before = JSON.stringify(world.host.screen().game.mode.view) + JSON.stringify(world.host.screen().game.seats);
  const n = world.clock.wall() + 100;
  const deep = JSON.parse("[".repeat(500) + "]".repeat(500));
  const junk = [
    null, undefined, 0, "text", true, [], [1, 2], {}, { type: null }, { type: 7 }, { type: "intent" }, { type: "hello" },
    { type: "hello", v: PROTOCOL_VERSION, build: {} },
    { type: "join", name: {}, avatar: "crown" },
    { type: "kick", seatId: seatIdOf(first) },
    { type: "seatLeft", seatId: seatIdOf(first) },
    { type: "lock", locked: true },
    { type: "view", e: 9, n: 9, view: {} },
    { type: "welcome", seatId: seatIdOf(first) },
    { type: "bye" },
    { type: "bye", k: "wrong", n },
    { type: "intent", k: token, n: "x", i: 1, phaseId, kind: "answer", value: 0 },
    { type: "intent", k: token, n, i: n, phaseId, kind: "answer", value: deep },
    { type: "intent", k: token, n, i: n, phaseId, kind: "answer", value: JSON.parse('{"__proto__":{"polluted":true}}') },
    { type: "intent", k: token, n, i: n, phaseId, kind: "x".repeat(50), value: 0 },
    { type: "intent", k: token, n, i: n, phaseId, kind: "answer", value: 0, junk: "x".repeat(5000) },
    { type: "join", name: "x".repeat(5000), avatar: "bolt" },
    // These pass the check of the form, and the mode refuses the values.
    { type: "intent", k: token, n: n + 1, i: n + 1, phaseId, kind: "answer", value: 99 },
    { type: "intent", k: token, n: n + 2, i: n + 2, phaseId, kind: "answer", value: "0" },
    { type: "intent", k: token, n: n + 3, i: n + 3, phaseId, kind: "answer", value: { option: 0 } },
    { type: "intent", k: token, n: n + 4, i: n + 4, phaseId, kind: "constructor", value: 0 },
    { type: "intent", k: token, n: n + 5, i: n + 5, phaseId, kind: "lead:skipQuestion", value: 0 },
    { type: "intent", k: token, n: n + 6, i: n + 6, phaseId, kind: "lead:nothing", value: 0 },
  ];
  for (const message of junk) hostLink.take(message);
  await world.settle();
  assertEqual(JSON.stringify(world.host.screen().game.mode.view) + JSON.stringify(world.host.screen().game.seats), before);
  assertEqual(world.host.screen().locked, false);
  assertEqual(/** @type {any} */ ({}).polluted, undefined);
  assertEqual(first.state(), "joined");

  // The host works as before.
  hostLink.take({ type: "intent", k: token, n: n + 7, i: n + 7, phaseId, kind: "answer", value: 1 });
  assertEqual(world.host.screen().game.mode.view.answered, [seatIdOf(second)]);
});

test("a stranger cannot get a seat or a view with messages that are not correct", async () => {
  const { world, phones } = await playToInput(2);
  const [link] = world.net.phoneLinks(["relay"], "BCDF", "stranger");
  link.open();
  await world.settle();
  const phaseId = phones[0].session.view().phaseId;
  // Without a hello, the host answers each message with "who".
  link.send({ type: "ping", t: 1 });
  link.send({ type: "intent", k: tokenOf(phones[0]), n: world.clock.wall() + 500, i: 1, phaseId, kind: "answer", value: 0 });
  link.send({ type: "bye", k: tokenOf(phones[0]), n: world.clock.wall() + 501 });
  await world.settle();
  assertEqual(link.got.map((message) => message.type), ["who", "who", "who"]);
  assertEqual(world.host.screen().game.seats.length, 2);
  assertEqual(world.host.screen().game.mode.view.answered, []);
  // With a hello, the stranger is a phone without a seat: it gets the view without the mode.
  link.send({ type: "hello", v: PROTOCOL_VERSION, build: "x" });
  await world.run(300);
  const views = link.got.filter((message) => message.type === "view");
  assertEqual(views.length, 1);
  assertEqual(views[0].view.seat, null);
  assertEqual(views[0].view.mode, null);
  assert(!JSON.stringify(link.got).includes(tokenOf(phones[0])));
});

test("a phone page that sends too fast loses its messages", async () => {
  const world = new World();
  await world.openHost();
  const [link] = world.net.phoneLinks(["relay"], "BCDF", "flood");
  link.open();
  await world.settle();
  link.send({ type: "hello", v: PROTOCOL_VERSION, build: "x" });
  await world.settle();
  const pongs = () => link.got.filter((message) => message.type === "pong").length;
  for (let count = 0; count < 300; count += 1) link.send({ type: "ping", t: count });
  await world.settle();
  assertEqual(pongs(), RATE_BURST - 1, "the hello used one message of the limit");
  await world.run(1000);
  const before = pongs();
  for (let count = 0; count < 300; count += 1) link.send({ type: "ping", t: count });
  await world.settle();
  assertEqual(pongs() - before, RATE_PER_SECOND);
});

test("a phone gets one view at most in 150 ms, and the newest state wins", async () => {
  const world = new World();
  await world.openHost();
  const [phone] = await world.seat(1);
  await world.run(1000);
  const before = viewCount(phone);
  for (const tone of ["cheeky", "rated", "cheeky", "family", "rated"]) world.host.dispatch({ type: "setTone", tone });
  await world.settle();
  assertEqual(viewCount(phone), before + 1);
  assertEqual(phone.session.view().tone, "cheeky", "the first change goes out immediately");
  world.host.dispatch({ type: "setTone", tone: "cheeky" });
  world.host.dispatch({ type: "setTone", tone: "family" });
  await world.settle();
  await world.run(100);
  assertEqual(viewCount(phone), before + 1, "the next view waits");
  await world.run(100);
  assertEqual(viewCount(phone), before + 2);
  assertEqual(phone.session.view().tone, "family");
  await world.run(7000);
  assertEqual(viewCount(phone), before + 2, "no change, no view");
});

test("the countdown needs no views, but a timer that jumps makes a new view", async () => {
  const { world, phones } = await playToInput(2);
  const [first, second] = phones;
  const start = [viewCount(first), viewCount(second)];
  await world.run(2000);
  assertEqual([viewCount(first), viewCount(second)], start, "the phones count the time by themselves");
  assert(first.session.intent("answer", 0));
  await world.run(1000);
  assertEqual([viewCount(first), viewCount(second)], [start[0] + 1, start[1]], "only the seat that answered gets a view");
  assert(first.session.view().phase.remainingMs > 8000);
  // The second seat answers. All seats have answered, so the engine cuts the timer to 1 second.
  assert(second.session.intent("answer", 1));
  await world.run(300);
  assertEqual(viewCount(first), start[0] + 2, "the first seat gets the short timer");
  assert(first.session.view().phase.remainingMs <= 1000);
  assert(second.session.view().phase.remainingMs <= 1000);
  assertEqual(first.session.view().phase.name, "input");
});

test("a pause sends one view, and the pause itself sends no more views", async () => {
  const { world, phones } = await playToInput(2);
  const [first] = phones;
  world.host.dispatch({ type: "pause" });
  await world.run(300);
  const paused = viewCount(first);
  assertEqual(first.session.view().paused, true);
  await world.run(8000);
  assertEqual(viewCount(first), paused);
  world.host.dispatch({ type: "resume" });
  await world.run(300);
  assertEqual(viewCount(first), paused + 1);
  assertEqual(first.session.view().paused, false);
});

test("the host sends a view again when the ping of the phone shows that it was lost", async () => {
  const world = new World();
  await world.openHost();
  const [phone] = await world.seat(1);
  await world.run(1000);
  const hostLink = world.net.hostLink("relay", phone.name);
  hostLink.lossy = true;
  world.host.dispatch({ type: "setTone", tone: "rated" });
  await world.run(500);
  hostLink.lossy = false;
  assertEqual(phone.session.view().tone, "family", "the view was lost");
  await world.run(4000);
  assertEqual(phone.session.view().tone, "rated");
});

test("the phone keeps only the newest view", async () => {
  const world = new World();
  await world.openHost();
  const [phone] = await world.seat(1);
  const link = phone.links[0];
  const current = phone.session.view();
  const newest = link.got.filter((message) => message.view).pop();
  const numbers = newest.type === "welcome" ? { e: newest.e, n: newest.vn } : { e: newest.e, n: newest.n };
  link.take({ type: "view", e: numbers.e, n: numbers.n - 1, view: { ...current, tone: "old" } });
  link.take({ type: "view", e: numbers.e, n: numbers.n, view: { ...current, tone: "same" } });
  link.take({ type: "view", e: numbers.e - 1, n: numbers.n + 50, view: { ...current, tone: "old run" } });
  assertEqual(phone.session.view().tone, "family");
  assertEqual(phone.views.length, 2, "the page got the view without a seat and the view of the seat");
  link.take({ type: "view", e: numbers.e, n: numbers.n + 1, view: { ...current, tone: "new" } });
  assertEqual(phone.session.view().tone, "new");
  link.take({ type: "view", e: numbers.e + 1, n: 1, view: { ...current, tone: "new run" } });
  assertEqual(phone.session.view().tone, "new run");
});

test("a seat is away after 10 seconds without its phone, and comes back by itself", async () => {
  const world = new World();
  await world.openHost();
  const [first, second] = await world.seat(2);
  const connected = () => world.host.screen().game.seats.map((seat) => seat.connected);
  await world.run(20000);
  assertEqual(connected(), [true, true], "the pings keep the seats");

  world.net.cut(first.links[0]);
  assertEqual(first.state(), "away");
  await world.run(6000);
  assertEqual(connected(), [true, true]);
  await world.run(7200);
  assertEqual(connected(), [false, true]);
  assertEqual(second.session.view().seats.map((seat) => seat.connected), [false, true]);
  assertEqual(world.host.screen().seats[0].relay, "connecting");

  world.net.mend(first.links[0]);
  await world.settle();
  assertEqual(first.state(), "joined");
  assertEqual(connected(), [true, true]);
  assertEqual(first.session.view().seat.connected, true);
});

test("a phone that slept tells the host immediately when it is awake", async () => {
  const world = new World();
  await world.openHost();
  const [first] = await world.seat(2);
  const connected = () => world.host.screen().game.seats[0].connected;
  // The phone sleeps: the link looks open, but messages cannot pass in either direction.
  const hostLink = world.net.hostLink("relay", first.name);
  hostLink.lossy = true;
  first.links[0].lossy = true;
  await world.run(14000);
  assertEqual(connected(), false);
  assertEqual(first.state(), "away", "the phone heard nothing from the host for 10 seconds");
  hostLink.lossy = false;
  first.links[0].lossy = false;
  first.wake();
  await world.settle();
  assertEqual(connected(), true);
  assertEqual(first.state(), "joined");
});

test("the engine does not get an intent of a seat that is away until the phone is back", async () => {
  const { world, phones } = await playToInput(2);
  const [first] = phones;
  world.host.dispatch({ type: "pause" });
  world.net.cut(first.links[0]);
  await world.run(14000);
  assertEqual(world.host.screen().game.seats[0].connected, false);
  world.net.mend(first.links[0]);
  await world.settle();
  world.host.dispatch({ type: "resume" });
  await world.run(200);
  assert(first.session.intent("answer", 2));
  await world.run(300);
  assertEqual(world.host.screen().game.mode.view.answered, [seatIdOf(first)]);
});

test("with two links, a message that arrives two times is done one time", async () => {
  const { world, phones } = await playToInput(2, { kinds: ["rtc", "relay"] });
  const [lead] = phones;
  assertEqual(lead.session.status().links, { rtc: "open", relay: "open" });
  assertEqual(world.host.screen().links, [{ kind: "rtc", state: "open" }, { kind: "relay", state: "open" }]);
  assertEqual(world.host.screen().seats[0], { seatId: seatIdOf(lead), rtc: "open", relay: "open" });
  world.effects.length = 0;
  assert(lead.session.intent("lead:flagItem", null));
  await world.run(300);
  const copies = lead.links.map((link) => link.sent.filter((message) => message.type === "intent"));
  assertEqual(copies.map((list) => list.length), [1, 1], "each link carried one copy");
  assertEqual(copies[0][0], copies[1][0]);
  assertEqual(world.effects.filter((effect) => effect.type === "flagItem").length, 1);
  // The views go through the direct link while it is open.
  assert(viewCount(lead, 0) > 0);
  assertEqual(viewCount(lead, 1), 0);
});

test("when the direct link closes, the relay carries the views and the intents", async () => {
  const { world, phones } = await playToInput(2, { kinds: ["rtc", "relay"] });
  const [lead, other] = phones;
  const [direct, relay] = lead.links;
  world.net.cut(direct);
  await world.run(300);
  assertEqual(lead.state(), "joined");
  assertEqual(lead.session.status().links, { rtc: "connecting", relay: "open" });
  assertEqual(world.host.screen().seats[0], { seatId: seatIdOf(lead), rtc: "connecting", relay: "open" });
  assert(lead.session.intent("lead:pause", null));
  await world.run(400);
  assertEqual(world.host.screen().game.paused, true);
  assertEqual(lead.session.view().paused, true);
  assert(viewCount(lead, 1) > 0, "the view came through the relay");
  assertEqual(relay.state, "open");
  assertEqual(other.session.view().paused, true);
  await world.run(12000);
  assertEqual(world.host.screen().game.seats[0].connected, true, "the pings through the relay keep the seat");

  // The direct link comes back. The host uses it again.
  world.net.mend(direct);
  await world.settle();
  const relayViews = viewCount(lead, 1);
  assert(lead.session.intent("lead:resume", null));
  await world.run(400);
  assertEqual(lead.session.view().paused, false);
  assertEqual(viewCount(lead, 1), relayViews);
});

test("three phones play a full game of Rapid Fire to the final score", async () => {
  const world = new World();
  await world.openHost();
  const phones = await world.seat(3);
  world.host.onEffect((effect) => {
    if (effect.type === "request" && effect.name === "startShow") world.startShow(6);
  });
  assert(phones[0].session.intent("lead:start", null));
  await world.run(300);
  assertEqual(world.host.screen().game.stage, "playing");
  const phasesSeen = new Set();
  for (let steps = 0; world.host.screen().game.stage === "playing"; steps += 1) {
    if (steps > 5000) throw new Error("The game did not end.");
    const data = world.savedGame().mode.data;
    phones.forEach((phone, index) => {
      const view = phone.session.view();
      const mode = view.mode && view.mode.view;
      if (!mode) return;
      phasesSeen.add(view.phase.name);
      // The first phone is always right, the second is always wrong, the third never answers.
      if (view.phase.name === "input" && mode.answer === null && index < 2) {
        phone.session.intent("answer", index === 0 ? data.correct : (data.correct + 1) % 4);
      }
      assertEqual(mode.canSpin, false);
    });
    await world.run(100);
  }
  await world.run(500);
  const game = world.host.screen().game;
  assertEqual(game.stage, "final");
  assertEqual(Array.from(phasesSeen).sort(), ["input", "intro", "reading", "reveal", "scores", "wheel"]);
  assert(game.seats[0].score >= 6 * 500, "six right answers give 3000 points or more");
  assertEqual(game.seats[0].rank, 1);
  phones.forEach((phone, index) => {
    const view = phone.session.view();
    assertEqual(view.stage, "final");
    assertEqual(view.seat.score, game.seats[index].score);
    assertEqual(view.seats, game.seats);
    assertEqual(phone.state(), "joined");
  });
  assert(world.effects.some((effect) => effect.type === "say" && effect.lines.includes("show/final")));
});
