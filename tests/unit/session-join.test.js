// Tests of the session layer: how a phone gets a seat, gets it again, and loses it.
import { assert, assertEqual, test } from "../harness.js";
import { World, FakeStorage } from "../session-tools.js";
import { ROOM_STORAGE_KEY } from "../../site/js/net/session-host.js";
import { LEAVE_DELAY_MS, SEATS_STORAGE_KEY } from "../../site/js/net/session-player.js";
import { PROTOCOL_VERSION } from "../../site/js/shared/protocol.js";

/** Gives the saved seat of a phone for the room "BCDF". */
function savedSeat(phone) {
  const seats = JSON.parse(phone.storage.getItem(SEATS_STORAGE_KEY) || "{}");
  return seats.BCDF || null;
}

/** Opens a link of a phone page that has no session. The test sends each message by hand. */
async function strangerLink(world, name = "stranger") {
  const [link] = world.net.phoneLinks(["relay"], world.host.room, name);
  link.open();
  await world.settle();
  return link;
}

test("a phone joins the room and gets a seat with its view", async () => {
  const world = new World();
  await world.openHost();
  assertEqual(world.host.room, "BCDF");
  const phone = world.addPhone();
  assertEqual(phone.state(), "connecting");
  assertEqual(phone.session.view(), null);
  await world.settle();
  assertEqual(phone.state(), "ready");
  assertEqual(phone.session.view().seat, null);
  assert(phone.session.view().can.join, "the view for a phone without a seat tells that it can join");

  phone.session.join({ name: "  Sam \n", avatar: "crown" });
  await world.settle();
  assertEqual(phone.state(), "joined");
  assertEqual(phone.session.status().links, { rtc: null, relay: "open" });
  const view = phone.session.view();
  assertEqual(view.seat.name, "Sam");
  assertEqual(view.seat.avatar, "crown");
  assertEqual(view.room, "BCDF");

  const screen = world.host.screen();
  assertEqual(screen.room, "BCDF");
  assertEqual(screen.resumed, false);
  assertEqual(screen.locked, false);
  assertEqual(screen.links, [{ kind: "relay", state: "open" }]);
  assertEqual(screen.game.seats.map((seat) => seat.name), ["Sam"]);
  assertEqual(screen.seats, [{ seatId: view.seat.id, rtc: null, relay: "open" }]);
  assertEqual(screen.game.leadId, view.seat.id);
  assertEqual(savedSeat(phone).seatId, view.seat.id);
});

test("the status of a phone changes before the handler of the view runs", async () => {
  const world = new World();
  await world.openHost();
  const phone = world.addPhone();
  const seen = [];
  phone.session.onView((view) => seen.push(phone.state() + ":" + (view.seat ? "seat" : "no seat")));
  await world.settle();
  phone.session.join({ name: "Sam", avatar: "crown" });
  await world.settle();
  assertEqual(seen, ["ready:no seat", "joined:seat"]);
});

test("the host refuses an avatar that a seat has, and the phone can ask again", async () => {
  const world = new World();
  await world.openHost();
  await world.seat(1);
  const phone = world.addPhone();
  await world.settle();
  phone.session.join({ name: "Kim", avatar: "crown" });
  await world.settle();
  assertEqual(phone.session.status().state, "refused");
  assertEqual(phone.session.status().reason, "avatar");
  assertEqual(world.host.screen().game.seats.length, 1);

  phone.session.join({ name: "Kim", avatar: "not-an-avatar" });
  await world.run(100);
  assertEqual(phone.session.status().reason, "avatar");

  phone.session.join({ name: "Kim", avatar: "bolt" });
  await world.run(100);
  assertEqual(phone.state(), "joined");
  assertEqual(world.host.screen().game.seats.length, 2);
});

test("the host refuses an empty name and makes a name different that a seat has", async () => {
  const world = new World();
  await world.openHost();
  const [first] = await world.seat(1);
  assertEqual(first.session.view().seat.name, "P1");
  const second = world.addPhone();
  const third = world.addPhone();
  const fourth = world.addPhone();
  await world.settle();
  second.session.join({ name: " \u200b ", avatar: "bolt" });
  await world.settle();
  assertEqual(second.session.status(), { state: "refused", reason: "name", links: { rtc: null, relay: "open" } });
  third.session.join({ name: "p1", avatar: "bolt" });
  fourth.session.join({ name: "P1", avatar: "star" });
  await world.settle();
  assertEqual(third.session.view().seat.name, "p1 2");
  assertEqual(fourth.session.view().seat.name, "P1 3");
  // A long name stays inside the limit when it gets a number.
  const fifth = world.addPhone();
  const sixth = world.addPhone();
  await world.settle();
  fifth.session.join({ name: "Maximilian the 1st", avatar: "flame" });
  sixth.session.join({ name: "Maximilian the 1st", avatar: "ace" });
  await world.settle();
  assertEqual(fifth.session.view().seat.name, "Maximilian the 1");
  assertEqual(sixth.session.view().seat.name, "Maximilian the 2");
});

test("a locked room refuses a new player, but a seat can come back", async () => {
  const world = new World();
  await world.openHost();
  const [first] = await world.seat(1);
  world.host.dispatch({ type: "lock", locked: true });
  assertEqual(world.host.screen().locked, true);
  const late = world.addPhone();
  await world.settle();
  late.session.join({ name: "Late", avatar: "bolt" });
  await world.settle();
  assertEqual(late.session.status().reason, "locked");

  // The first phone loads its page again.
  const again = world.addPhone({ storage: first.storage, name: "phone1-again" });
  await world.settle();
  assertEqual(again.state(), "joined");

  world.host.dispatch({ type: "lock", locked: false });
  late.session.join({ name: "Late", avatar: "bolt" });
  await world.run(100);
  assertEqual(late.state(), "joined");
});

test("a room with ten seats is full", async () => {
  const world = new World();
  await world.openHost();
  await world.seat(10);
  const late = world.addPhone();
  await world.settle();
  assertEqual(late.session.view().can.join, false);
  late.session.join({ name: "Late", avatar: "rocket" });
  await world.settle();
  assertEqual(late.session.status().reason, "full");
  assertEqual(world.host.screen().game.seats.length, 10);
});

test("the host refuses a new player during a mode, and accepts the player after it", async () => {
  const world = new World();
  await world.openHost();
  await world.seat(2);
  world.startShow();
  const late = world.addPhone();
  await world.run(200);
  assertEqual(late.state(), "ready");
  assertEqual(late.session.view().can.join, false);
  assertEqual(late.session.view().mode, null, "a phone without a seat gets no data of the mode");
  late.session.join({ name: "Late", avatar: "star" });
  await world.run(200);
  assertEqual(late.session.status().reason, "playing");

  world.host.dispatch({ type: "endShow" });
  await world.run(200);
  assert(late.session.view().can.join);
  late.session.join({ name: "Late", avatar: "star" });
  await world.run(200);
  assertEqual(late.state(), "joined");
});

test("the host refuses a phone page with a different version", async () => {
  const world = new World();
  await world.openHost();
  const link = await strangerLink(world);
  link.send({ type: "hello", v: PROTOCOL_VERSION + 1, build: "new" });
  await world.settle();
  assertEqual(link.got, [{ type: "refused", reason: "version" }]);
  // The host does not know the page. A wish for a seat gets no seat.
  link.send({ type: "join", name: "Sam", avatar: "crown" });
  await world.settle();
  assertEqual(link.got[1], { type: "who", n: 0 });
  assertEqual(world.host.screen().game.seats.length, 0);
});

test("a phone session stops when the host has a different version", async () => {
  const world = new World();
  await world.openHost();
  const phone = world.addPhone();
  await world.settle();
  phone.links[0].take({ type: "refused", reason: "version" });
  assertEqual(phone.session.status().state, "refused");
  assertEqual(phone.session.status().reason, "version");
  assertEqual(phone.links[0].state, "closed");
  phone.session.join({ name: "Sam", avatar: "crown" });
  await world.run(3000);
  assertEqual(world.host.screen().game.seats.length, 0);
});

test("a phone that loads its page again takes its seat again with the token", async () => {
  const world = new World();
  await world.openHost();
  const [first, second] = await world.seat(2);
  const seatId = first.session.view().seat.id;

  const again = world.addPhone({ storage: first.storage, name: "phone1-again" });
  assertEqual(again.state(), "connecting");
  await world.settle();
  assertEqual(again.state(), "joined");
  assertEqual(again.session.view().seat.id, seatId);
  assertEqual(again.session.view().seat.name, "P1");
  assertEqual(world.host.screen().game.seats.length, 2);
  // The page that had the seat before must stop. It keeps the saved seat for the new page.
  assertEqual(first.session.status().state, "closed");
  assertEqual(first.session.status().reason, "moved");
  assertEqual(savedSeat(again).seatId, seatId);
  assertEqual(second.state(), "joined");
});

test("a wrong token gets no seat, and the phone forgets the saved seat", async () => {
  const world = new World();
  await world.openHost();
  const [owner] = await world.seat(1);
  const seatId = owner.session.view().seat.id;

  // A phone that knows the public seat id, but not the token.
  const thief = new FakeStorage();
  thief.setItem(SEATS_STORAGE_KEY, JSON.stringify({ BCDF: { seatId, token: "ffffffffffffffffffff", at: world.clock.wall() } }));
  const phone = world.addPhone({ storage: thief, name: "thief" });
  await world.settle();
  assertEqual(phone.state(), "ready");
  assertEqual(phone.session.view().seat, null);
  assertEqual(savedSeat(phone), null);
  assertEqual(owner.state(), "joined");
  assertEqual(world.host.screen().seats[0].relay, "open");

  // A seat that the host does not have.
  const lost = new FakeStorage();
  lost.setItem(SEATS_STORAGE_KEY, JSON.stringify({ BCDF: { seatId: "s12345678", token: "aaaaaaaaaaaaaaaaaaaa", at: world.clock.wall() } }));
  const other = world.addPhone({ storage: lost, name: "lost" });
  await world.settle();
  assertEqual(other.state(), "ready");
  other.session.join({ name: "New", avatar: "bolt" });
  await world.settle();
  assertEqual(other.state(), "joined");
});

test("an old hello that someone sends again does not take the seat", async () => {
  const world = new World();
  await world.openHost();
  const [first] = await world.seat(1);
  const again = world.addPhone({ storage: first.storage, name: "phone1-again" });
  await world.settle();
  assertEqual(again.state(), "joined");
  await world.run(4000);
  const oldHello = again.links[0].sent.find((message) => message.type === "hello");
  assert(oldHello.k && oldHello.n > 0, "the hello of a seat has the token and a number");

  // A different page sends a copy of the hello. The relay permits that.
  const link = await strangerLink(world, "copycat");
  link.send(oldHello);
  await world.settle();
  assertEqual(link.got.map((message) => message.type), ["who"]);
  assertEqual(again.state(), "joined");
  await world.run(4000);
  assertEqual(again.state(), "joined");
  assertEqual(world.host.screen().game.seats[0].connected, true);
});

test("a phone whose clock went back takes its seat again", async () => {
  const world = new World();
  await world.openHost();
  const [first] = await world.seat(1);
  await world.run(4000);
  // The time of day of the phone is one hour earlier now, so its numbers start lower.
  world.clock.wallStart -= 3600000;
  const again = world.addPhone({ storage: first.storage, name: "phone1-again" });
  await world.settle();
  assertEqual(again.state(), "joined");
  await world.run(11000);
  assertEqual(world.host.screen().game.seats[0].connected, true, "the pings of the phone count");
});

test("kick removes the seat and tells the phone", async () => {
  const world = new World();
  await world.openHost();
  const [first, second] = await world.seat(2);
  const seatId = first.session.view().seat.id;
  world.host.dispatch({ type: "kick", seatId });
  await world.run(200);
  assertEqual(first.session.status().state, "closed");
  assertEqual(first.session.status().reason, "kicked");
  assertEqual(savedSeat(first), null);
  assertEqual(world.host.screen().game.seats.map((seat) => seat.name), ["P2"]);
  assertEqual(world.host.screen().seats.length, 1);
  assertEqual(second.session.view().seats.length, 1);
  assertEqual(second.session.view().leadId, second.session.view().seat.id);
  // A kick of a seat that the room does not have does nothing.
  world.host.dispatch({ type: "kick", seatId });
  world.host.dispatch({ type: "kick", seatId: "constructor" });
  assertEqual(world.host.screen().game.seats.length, 1);
});

test("a page that did not get the bye gets it again with its next message", async () => {
  const world = new World();
  await world.openHost();
  const [first] = await world.seat(1);
  const seatId = first.session.view().seat.id;
  const token = savedSeat(first).token;
  const hostLink = world.net.hostLink("relay", first.name);
  hostLink.lossy = true;
  world.host.dispatch({ type: "kick", seatId });
  await world.run(200);
  assertEqual(first.state(), "joined", "the bye was lost");
  // The page cannot act for the seat, and it cannot get a seat again.
  hostLink.take({ type: "hello", v: PROTOCOL_VERSION, build: "x", seatId, k: token, n: world.clock.wall() + 5 });
  hostLink.take({ type: "join", name: "Back", avatar: "star" });
  assertEqual(hostLink.sent.slice(-2).map((message) => message.type + ":" + message.reason), ["bye:kicked", "bye:kicked"]);
  assertEqual(world.host.screen().game.seats.length, 0);
  // The next ping of the page gets the bye again.
  hostLink.lossy = false;
  await world.run(3500);
  assertEqual(first.session.status().state, "closed");
  assertEqual(first.session.status().reason, "kicked");
});

test("leave gives up the seat", async () => {
  const world = new World();
  await world.openHost();
  const [first, second] = await world.seat(2);
  let closed = false;
  first.session.leave().then(() => { closed = true; });
  assertEqual(first.session.status().state, "closed");
  assertEqual(first.session.status().reason, "left");
  assertEqual(savedSeat(first), null);
  await world.run(LEAVE_DELAY_MS - 1);
  assert(!closed, "the page must wait for the last send before navigating");
  await world.run(1);
  assert(closed);
  assertEqual(first.links[0].state, "closed");
  assertEqual(world.host.screen().game.seats.map((seat) => seat.name), ["P2"]);
  assertEqual(second.session.view().seats.length, 1);
});

test("close with forget tells the phones and removes the saved room", async () => {
  const world = new World();
  await world.openHost();
  const [first] = await world.seat(1);
  const watcher = world.addPhone();
  await world.settle();
  assert(world.storage.getItem(ROOM_STORAGE_KEY) !== null);
  world.host.close({ forget: true });
  assertEqual(world.storage.getItem(ROOM_STORAGE_KEY), null);
  world.net.pump();
  assertEqual(first.session.status().state, "closed");
  assertEqual(first.session.status().reason, "closed");
  assertEqual(watcher.session.status().reason, "closed");
  assertEqual(savedSeat(first), null);
  assertEqual(world.net.hosts.length, 1, "the links stay for a moment, so the bye can leave");
  await world.run(400);
  assertEqual(world.net.hosts.length, 0);
  // The session does nothing after the end.
  world.host.dispatch({ type: "lock", locked: true });
  world.host.saveNow();
  assertEqual(world.storage.getItem(ROOM_STORAGE_KEY), null);

  // The next room of this browser is a new room with a new code.
  await world.openHost();
  assertEqual(world.host.room, "GHJK");
  assertEqual(world.host.screen().game.seats.length, 0);
});

test("close without forget keeps the room, and the phones wait", async () => {
  const world = new World();
  await world.openHost();
  const [first] = await world.seat(1);
  world.host.close();
  world.net.pump();
  assertEqual(world.net.hosts.length, 0);
  assertEqual(first.state(), "away");
  assert(savedSeat(first) !== null);
  assertEqual(JSON.parse(world.storage.getItem(ROOM_STORAGE_KEY)).code, "BCDF");
});
