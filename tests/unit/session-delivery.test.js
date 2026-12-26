// Delivery at a deadline, using real host and phone sessions on the fake clock.
import { assert, assertEqual, test } from "../harness.js";
import { World } from "../session-tools.js";
import { ITEMS } from "../bluff-tools.js";
import { makeItems } from "../rapid-fire-tools.js";

const sent = (link, kind) => link.sent.filter(packet => packet.type === "intent" && packet.kind === kind);

test("a return to the first answer waits for the last acknowledgement, even without a new view", async () => {
  const world = new World();
  await world.openHost();
  const [phone] = await world.seat(3);
  world.host.dispatch({ type: "startShow", modes: ["rapid-fire"], length: "short", lastIsFull: false,
    answerGrace: true, items: { "rapid-fire": makeItems(2) } });
  await world.runToPhase("input");
  await world.run(300);
  const { session, links: [link] } = phone;
  const hostLink = world.net.hostLink("relay", phone.name);
  const phase = session.view().phaseId;
  const waiting = () => session.pending(phase, "answer");
  assert(session.intent("answer", 1));
  await world.run(300);
  assert(!waiting());
  assertEqual(session.view().mode.view.answer, 1);
  const redraws = [];
  session.onView(() => redraws.push(waiting()));
  link.lossy = true;
  assert(session.intent("answer", 2));
  assert(session.intent("answer", 1));
  const [first, second, last] = sent(link, "answer");
  assert(waiting() && !session.pending(phase + 1, "answer") && !session.pending(phase, "guess"));
  // Hold back every new view. Only the matching acknowledgement can
  // distinguish this latest choice from the initial answer on the phone.
  hostLink.lossy = true;
  link.take({ type: "ack", i: first.i });
  hostLink.take(second);
  link.take(hostLink.sent.find(m => m.type === "ack" && m.i === second.i));
  assert(waiting(), "neither older receipt should confirm the last answer");
  assertEqual(redraws, []);
  hostLink.take(last);
  link.take(hostLink.sent.find(m => m.type === "ack" && m.i === last.i));
  assert(!waiting());
  assertEqual(redraws, [false], "the final receipt must redraw even if the old answer is still on screen");
  link.take({ type: "ack", i: last.i });
  assertEqual(redraws, [false], "duplicate confirmations should not trigger a redraw");
  world.host.close();
});

async function spotlight(decoyMode, prompts = ["Any hobby?"]) {
  const world = new World();
  await world.openHost();
  const phones = await world.seat(4);
  const items = prompts.map((prompt, i) => ({
    id: "q" + i, tone: "family", prompt, decoyMode, decoys: ["Reading", "Drawing", "Writing"],
  }));
  world.host.dispatch({ type: "startShow", modes: ["open-book"], length: "short", lastIsFull: false,
    answerGrace: true, items: { "open-book": items } });
  await world.runToPhase("consent");
  await world.run(300);
  phones.forEach((phone, i) => assert(phone.session.intent("consent", i < 2)));
  await world.runToPhase("answers");
  await world.run(300);
  const [subject, guesser] = phones;
  assert(subject.session.intent("submit", { answers: prompts.map(() => "Hiking") }));
  assert(guesser.session.intent("submit", { answers: prompts.map(() => null) }));
  await world.runToPhase("reading");
  await world.run(300);
  assert(subject.session.view().mode.view.canWithdraw);
  return { world, subject, guesser };
}

test("only the latest Open Book consent retries and clears its sending status", async () => {
  const world = new World();
  await world.openHost();
  const [phone] = await world.seat(3);
  const items = [{ id: "q", tone: "family", prompt: "Any hobby?", decoyMode: "forge", decoys: ["Reading", "Drawing", "Writing"] }];
  world.host.dispatch({ type: "startShow", modes: ["open-book"], length: "short", lastIsFull: false,
    answerGrace: true, items: { "open-book": items } });
  await world.runToPhase("consent");
  await world.run(300);
  const { session, links: [link] } = phone;
  const phase = session.view().phaseId;
  link.lossy = true;
  assert(session.intent("consent", true));
  assert(session.intent("consent", false));
  const [first, last] = sent(link, "consent");
  link.take({ type: "ack", i: first.i });
  assert(session.pending(phase, "consent"));
  link.lossy = false;
  await world.run(1900);
  assertEqual(sent(link, "consent").slice(2).map(p => p.i), [last.i]);
  assert(!session.pending(phase, "consent"));
  assertEqual(session.view().mode.view.consent, false);
  world.host.close();
});

for (const [mode, from, to] of [
  ["blend", "reading", "guess"], ["forge", "reading", "forge"], ["forge", "forge", "guess"],
]) {
  test("Open Book honors a late withdrawal from " + from + " in " + to, async () => {
    const { world, subject } = await spotlight(mode);
    await world.runToPhase(from);
    await world.run(300);
    const [link] = subject.links;
    const hostLink = world.net.hostLink("relay", subject.name);
    await world.run(world.host.screen().game.phase.remainingMs - 100);
    link.lossy = true;
    hostLink.lossy = true;
    assert(subject.session.intent("withdraw"));
    const [original] = sent(link, "withdraw");
    await world.runToPhase(to);
    await world.run(300);
    // The host acknowledges receipt even when the engine rejected the old
    // phase. Deliver that ack before the delayed phase update.
    hostLink.lossy = false;
    link.lossy = false;
    hostLink.take(sent(link, "withdraw").at(-1));
    await world.settle();
    assert(link.got.some(m => m.type === "ack" && m.i === original.i));
    const firstNew = hostLink.sent.find(m => m.type === "view" && m.view.phase?.name === to);
    link.take(firstNew);
    const replacement = sent(link, "withdraw").at(-1);
    assert(replacement.i > original.i);
    assertEqual(replacement.phaseId, firstNew.view.phaseId);
    assert(subject.session.view().mode.view.withdrawing);
    link.take(firstNew);
    await world.run(1200);
    const game = world.host.screen().game;
    assertEqual([game.phase.name, game.mode.view.closed, game.mode.view.truth], ["closed", "withdrawn", null]);
    assertEqual(sent(link, "withdraw").filter(p => p.phaseId === replacement.phaseId).length, 1);
    world.host.close();
  });
}

test("a withdrawal cannot follow the subject into the next spotlight even with identical prompts", async () => {
  const { world, subject } = await spotlight("blend", ["A hobby?", "A hobby?"]);
  const [link] = subject.links;
  const hostLink = world.net.hostLink("relay", subject.name);
  link.lossy = true;
  hostLink.lossy = true;
  assert(subject.session.intent("withdraw"));
  const [original] = sent(link, "withdraw");
  world.host.dispatch({ type: "skipQuestion" });
  await world.runToPhase("guess");
  await world.run(250);
  const next = hostLink.sent.find(m => m.type === "view" && m.view.phase?.name === "guess");
  assertEqual(next.view.mode.view.number, 2);
  assert(next.view.mode.view.canWithdraw);
  link.lossy = false;
  hostLink.lossy = false;
  link.take(next);
  hostLink.take(original);
  await world.run(1400);
  assertEqual(world.host.screen().game.phase.name, "guess");
  assert(!subject.session.view().mode.view.withdrawing);
  assert(sent(link, "withdraw").every(p => p.phaseId === original.phaseId));
  world.host.close();
});

async function lostHolds(world, phone) {
  await world.run(300);
  await world.run(world.host.screen().game.phase.remainingMs - 100);
  const [link] = phone.links;
  const options = phone.session.view().mode.view.options;
  link.lossy = true;
  for (const option of options) assert(phone.session.intent("hold", { id: option.id, double: false }));
  const last = sent(link, "hold").at(-1);
  assert(phone.session.pending(last.phaseId, "hold"));
  link.take({ type: "ack", i: sent(link, "hold")[0].i });
  assert(phone.session.pending(last.phaseId, "hold"));
  link.lossy = false;
  await world.run(950);
  assert(world.host.screen().game.phase.locked);
  assert(!phone.session.pending(last.phaseId, "hold"));
  assertEqual(phone.session.view().mode.view.selection, last.value.id);
  assertEqual(sent(link, "hold").slice(options.length).map(p => p.i), [last.i]);
}

test("only the latest Hogwash draft and hold retry inside grace", async () => {
  const world = new World();
  await world.openHost();
  const [writer, voter] = await world.seat(3);
  world.host.dispatch({ type: "startShow", modes: ["bluff"], length: "short", lastIsFull: false,
    answerGrace: true, items: { bluff: ITEMS } });
  await world.runToPhase("write");
  await world.run(world.host.screen().game.phase.remainingMs - 100);
  const [link] = writer.links;
  link.lossy = true;
  for (const value of ["O", "Ott", "Ottaw", "Ottawa"]) assert(writer.session.intent("draft", value));
  const last = sent(link, "draft").at(-1);
  link.take({ type: "ack", i: sent(link, "draft")[2].i });
  assert(writer.session.pending(last.phaseId, "draft"));
  link.lossy = false;
  await world.run(920);
  assert(world.host.screen().game.phase.locked);
  assert(!writer.session.pending(last.phaseId, "draft"));
  assertEqual(sent(link, "draft").slice(4).map(p => p.i), [last.i]);
  await world.runToPhase("pick");
  await world.run(300);
  assert(writer.session.view().mode.view.matchedTruth);
  await lostHolds(world, voter);
  world.host.close();
});

test("a lost final Open Book hold retries once in grace", async () => {
  const { world, guesser } = await spotlight("blend");
  await world.runToPhase("guess");
  await lostHolds(world, guesser);
  world.host.close();
});
