import { assert, assertEqual, test } from "../harness.js";
import { LAST_YEAR } from "../../site/js/game/release-year.js";
import { join, ofType, run, scores } from "../helpers.js";
import { intent, tick } from "../rapid-fire-tools.js";
import { createGame, hostView, loadState, saveState, seatView } from "../../site/js/game/engine.js";
import { modes } from "../../site/js/game/modes/index.js";
import { mode } from "../../site/js/game/modes/music-year.js";

const song = { id: "song1", tone: "family", title: "Ticket to Mars", artist: "The Spaceports", year: 1998, difficulty: "easy" };
const video = { ...song, videoId: "video-test1", startSeconds: 21 };
const pair = { ...song, twoPicks: true, songOptions: [song.title, "Back Home", "Friday", "Milky Way"], songCorrect: 0 };
const dj = { ...video, ...pair, blind: true };
const title = { ...song, titleOnly: true, songOptions: ["Back Home", "Friday", song.title, "Milky Way"], songCorrect: 2 };

function play(state, ...events) {
  return run(state, modes, ...events).state;
}

function start(items, seed = 33, length = "short") {
  return play(createGame("BKTR", seed), join(1), join(2), {
    type: "startShow", modes: [mode.id], length, lastIsFull: false, items: { [mode.id]: items },
  });
}

const host = (state) => hostView(state, modes).mode.view;
const phone = (state, seat = "s1") => seatView(state, modes, seat).mode.view;
const clip = (state, type) => ({ type, phaseId: hostView(state, modes).phaseId });

test("Guess the Year accepts one song and caps short and full games at five and ten songs", () => {
  assert(modes.includes(mode));
  assertEqual([mode.id, mode.pack, mode.title, mode.minPlayers], ["music-year", "music-year", "Guess the Year", 2]);
  const items = Array.from({ length: 12 }, (_, index) => ({ ...song, id: "id" + index }));
  assertEqual(host(start(items)).count, 5);
  assertEqual(host(start(items, 7, "full")).count, 10);
  assertEqual(host(start([song])).count, 1);
  assertEqual(start([]).stage, "final");
  assertEqual(start([{ ...song, year: LAST_YEAR + 1 }]).stage, "final");
});

test("long music games keep the chosen number of questions separate from video spares", () => {
  for (const size of [15, 20, 25, 30]) {
    for (const row of [song, { ...song, fileKey: "track" }, video, dj]) {
      const items = Array.from({ length: size * 3 }, (_, i) => ({ ...row, id: "track" + i, targetCount: size }));
      const state = start(items, 7, "full");
      assertEqual(host(state).count, size);
      assertEqual(state.mode.data.reserves.length, row.videoId ? size * 2 : 0);
      assertEqual(host(loadState(saveState(state), modes)).count, size);
    }
  }
});

test("every scoreboard between tracks lasts four seconds even with a steady lead and no new answers", () => {
  const items = Array.from({ length: 5 }, (_, index) => ({ ...song, id: "song" + index }));
  let state = play(start(items), tick(4000));
  for (let number = 1; number < items.length; number++) {
    assertEqual([state.phase.name, host(state).number], ["reading", number]);
    state = play(state, tick(state.phase.remainingMs));
    if (number === 1) state = play(state, intent(state, "s1", "answer", state.mode.data.correct));
    state = play(state, tick(20000), tick(6000));
    assertEqual([state.phase.name, state.phase.remainingMs, scores(state)], ["scores", 4000, { s1: 1000, s2: 0 }]);
    state = play(state, tick(3999));
    assertEqual([state.phase.name, state.phase.remainingMs], ["scores", 1]);
    state = play(state, tick(1));
  }
  assertEqual([state.phase.name, host(state).number], ["reading", items.length]);
});

test("Guess the Year only cues the reveal during a track", () => {
  for (const item of [song, pair]) {
    let state = start([item]);
    while (state.phase.name !== "scores") {
      const next = run(state, modes, tick(state.phase.remainingMs));
      state = next.state;
      const cue = state.phase.name === "reveal" ? [{ type: "sfx", name: "reveal" }] : [];
      assertEqual(ofType(next.effects, "sfx"), cue);
    }
  }
});

test("the host gets video details during play and phones see only the song and their own guess", () => {
  let state = start([video]);
  assertEqual(host(state).title, null);
  assertEqual(host(state).prepareVideo, true);
  assert(!("prepareVideo" in phone(state)));
  assert(!("videoId" in host(state)));
  for (const [phase, duration] of [["intro", 4000], ["reading", 2500], ["input", 20000], ["reveal", 6000], ["scores", 4000]]) {
    if (phase === "reading") state = play(state, clip(state, "clipReady"));
    assertEqual([state.phase.name, state.phase.remainingMs, state.phase.awaitsNarration], [phase, duration, false]);
    const screen = host(state);
    const mobile = phone(state);
    assert(!("videoId" in mobile || "startSeconds" in mobile || "picks" in mobile));
    if (["reading", "input", "reveal"].includes(phase)) {
      assertEqual([screen.videoId, screen.startSeconds], [video.videoId, 21]);
      for (const view of [screen, mobile]) {
        assertEqual([view.title, view.artist, view.difficulty], [song.title, song.artist, "easy"]);
        assert(view.question.includes("decade"));
      }
    } else {
      assert(!("videoId" in screen || "startSeconds" in screen));
    }
    for (const view of [screen, mobile]) {
      if (phase === "intro" || phase === "reading") assertEqual(view.options, null);
      if (phase === "reveal" || phase === "scores") {
        assertEqual([view.year, view.options[view.correct]], [1998, "1990s"]);
        assert(view.fact.includes(song.title) && view.fact.includes(song.artist) && view.fact.includes("1998"));
      } else {
        assertEqual([view.year, view.correct, view.fact, view.points], [null, null, null, null]);
        assert(!JSON.stringify(view).includes("1998"));
      }
    }
    if (phase === "input") {
      state = play(state, intent(state, "s1", "answer", 0));
      assertEqual([host(state).answered, host(state).picks], [["s1"], null]);
      assertEqual([phone(state).answer, phone(state, "s2").answer], [0, null]);
    }
    if (phase === "reveal") assertEqual(screen.picks, { s1: 0 });
    const next = run(state, modes, tick(duration));
    assert(!ofType(next.effects, "say").some((effect) => effect.role === "narrator"));
    state = next.state;
  }
  assertEqual(state.stage, "final");
});

test("title mode uses one ordinary input, scores the first choice and gives streaks for titles", () => {
  let state = start([title, { ...title, id: "next", fileKey: "audio" }, { ...video, ...title, id: "shared" }]);
  assert(host(state).titleOnly && phone(state).titleOnly);
  state = play(state, tick(4000));
  for (let number = 1; number <= 3; number++) {
    assertEqual(state.phase.name, "reading");
    assertEqual([host(state).options, phone(state).options], [null, null]);
    if (number === 3) {
      assertEqual(host(state).videoId, video.videoId);
      assert(!host(state).usesDj && !host(state).blind);
      state = play(state, clip(state, "clipReady"));
    }
    state = play(state, tick(state.phase.remainingMs));
    assertEqual([state.phase.name, state.phase.remainingMs], ["input", 20000]);
    for (const view of [host(state), phone(state)]) {
      assert(view.titleOnly && !view.twoPicks && view.question.includes("song"));
      assertEqual([view.options, view.correct, view.title, view.year, view.fact], [title.songOptions, null, null, null, null]);
      assertEqual(view.artist, number === 1 ? song.artist : null);
      assert(!("songCorrect" in view));
    }
    assert(!("videoId" in phone(state) || "fileKey" in phone(state)));
    assertEqual(host(loadState(saveState(state), modes)), host(state));
    state = play(state, intent(state, "s1", "answer", 2), intent(state, "s1", "answer", 0),
      intent(state, "s2", "answer", number === 1 ? 2 : 3));
    assertEqual([phone(state).answer, state.phase.remainingMs], [2, 1000]);
    state = play(state, tick(1000));
    assertEqual([state.phase.name, phone(state).points, phone(state).streak], ["reveal", 1000, number]);
    assertEqual(phone(state, "s2").streak, number === 1 ? 1 : 0);
    for (const view of [host(state), phone(state)]) {
      assertEqual([view.correct, view.title, view.artist, view.year], [2, song.title, song.artist, song.year]);
    }
    state = play(state, tick(6000), tick(4000));
  }
  assertEqual([state.stage, scores(state)], ["final", { s1: 3000, s2: 1000 }]);
});

test("title votes ignore missing or invalid years and omit them from the reveal", () => {
  for (const year of [null, undefined, 999, 2099, 1980.5, "2099", "1980.5"]) {
    const track = { ...video, ...title, year };
    assertEqual(start([{ ...track, titleOnly: false }]).stage, "final");
    assertEqual(start([{ ...track, titleOnly: false, twoPicks: true, allowTitle: true }]).stage, "final");
    let state = play(start([track]), tick(4000));
    state = play(state, clip(state, "clipReady"), tick(2500));
    state = play(state, intent(state, "s1", "answer", track.songCorrect), tick(20000));
    for (const view of [host(state), phone(state)]) {
      assertEqual([view.year, view.fact], [null, song.title + " by " + song.artist]);
    }
    assertEqual(scores(play(state, tick(6000))), { s1: 1000, s2: 0 });
  }
});

test("title votes still require a valid set of title choices even when the year is usable", () => {
  for (const track of [{ ...title, songCorrect: 4 }, { ...title, songOptions: [] }]) {
    assertEqual(start([track]).stage, "final");
  }
});

test("a shared video can explicitly allow both guesses without disclosing credits", () => {
  const track = { ...video, ...pair, allowTitle: true };
  let state = play(start([track]), tick(4000));
  state = play(state, clip(state, "clipReady"));
  for (const phase of ["reading", "identify", "input"]) {
    assertEqual([state.phase.name, host(state).videoId], [phase, track.videoId]);
    for (const view of [host(state), phone(state)]) {
      assert(view.twoPicks && !view.blind && !view.titleOnly);
      assertEqual([view.title, view.artist, view.year, view.correct], [null, null, null, null]);
    }
    if (phase === "identify") state = play(state, intent(state, "s1", "answer", track.songCorrect));
    if (phase === "input") state = play(state, intent(state, "s1", "answer", state.mode.data.correct));
    state = play(state, tick(state.phase.remainingMs));
  }
  assertEqual([phone(state).title, phone(state).artist, phone(state).points], [song.title, song.artist, 2000]);
});

test("only revealed media updates host song history, excluding failed clips and unused reserves", () => {
  const track = { ...dj, targetCount: 1, historyKey: "first" };
  let state = play(start([track, { ...track, id: "spare", historyKey: "second", historyInTab: true }]), tick(4000));
  state = play(state, clip(state, "clipReady"), tick(2500));
  assertEqual(state.phase.name, "identify");
  assert(!host(state).historyKey);
  state = play(state, clip(state, "clipFailed"));
  assert(!host(state).historyKey);
  state = play(state, clip(state, "clipReady"));
  for (const name of ["reading", "identify", "input"]) {
    assertEqual(state.phase.name, name);
    assert(!host(state).historyKey);
    state = play(state, tick(state.phase.remainingMs));
  }
  assertEqual([state.phase.name, host(state).historyKey, host(state).historyInTab], ["reveal", "second", true]);
  assert(!phone(state).historyKey && !phone(state).historyInTab);
  state = play(start([{ ...video, historyKey: "failed" }]), tick(4000));
  state = play(state, clip(state, "clipFailed"));
  for (const name of ["reading", "input", "reveal"]) {
    assertEqual(state.phase.name, name);
    assert(host(state).clipFallback && !host(state).historyKey);
    state = play(state, tick(state.phase.remainingMs));
  }
});

test("failed title clips use reserves or end without a text answer, including during voting", () => {
  for (const row of [title, { ...pair, allowTitle: true }]) {
    const track = { ...video, ...row, targetCount: 1 };
    let state = play(start([track, { ...track, id: "backup", videoId: "alt" }]), tick(4000), tick(45000));
    assertEqual([host(state).videoId, host(state).number, phone(state).title], ["alt", 1, null]);
    const ready = play(state, clip(state, "clipReady"), tick(2500));
    for (const failed of [state, play(ready, intent(ready, "s1", "answer", row.songCorrect))]) {
      const result = run(failed, modes, clip(failed, "clipFailed"));
      assertEqual(ofType(result.effects, "clipUnavailable"), [{ type: "clipUnavailable", reason: "exhausted" }]);
      assertEqual([result.state.stage, scores(result.state)], ["final", { s1: 0, s2: 0 }]);
      assert(!JSON.stringify(seatView(result.state, modes, "s1")).includes(song.title));
    }
  }
});

test("late playback still gives a full listen and a single screen defaults to the year", () => {
  let state = play(start([{ ...video, ...pair }]), tick(4000));
  const key = host(state).mediaKey;
  assert(key && host(state).waitingForClip && !host(state).twoPicks);
  assertEqual(state.phase.remainingMs, 45000);
  const ready = clip(state, "clipReady");
  const fail = clip(state, "clipFailed");
  for (const event of [ready, fail]) {
    assert(play(state, { type: event.type }) === state);
    assert(play(state, { ...event, phaseId: null }) === state);
    const paused = play(state, { type: "pause" });
    assert(play(paused, event) === paused);
  }
  state = play(state, tick(15000));
  assert(host(state).waitingForClip && host(state).mediaKey === key);
  state = play(state, tick(29999), ready);
  assertEqual([state.phase.name, state.phase.remainingMs, host(state).mediaKey, host(state).waitingForClip],
    ["reading", 2500, key, false]);
  assert(play(state, ready, fail) === state);
  assert(play(state, clip(state, "clipReady")) === state);
  assert(host(play(state, clip(state, "clipFailed"))).clipFallback);
  state = play(state, tick(2499));
  assertEqual(state.phase.name, "reading");
  state = play(state, tick(1));
  assertEqual([state.phase.name, host(state).mediaKey, state.phase.remainingMs], ["input", key, 20000]);
  assert(play(state, clip(state, "clipFailed")) === state);
});

test("DJ tracks keep credits, player metadata and correct picks off the phones until reveal", () => {
  let state = play(start([dj]), tick(4000));
  const key = host(state).mediaKey;
  for (const phase of ["reading", "identify", "input", "reveal", "scores"]) {
    assertEqual(state.phase.name, phase);
    const screen = host(state);
    assertEqual(screen.usesDj, !["reveal", "scores"].includes(phase));
    if (phase !== "scores") assertEqual([screen.mediaKey, screen.videoId, screen.startSeconds], [key, dj.videoId, 21]);
    else assert(!("mediaKey" in screen || "videoId" in screen));
    const mobile = phone(state);
    assert(!("fileKey" in screen));
    for (const field of ["videoId", "mediaKey", "startSeconds", "waitingForClip", "fileKey"]) assert(!(field in mobile));
    assert(!JSON.stringify(seatView(state, modes, "s1")).includes(dj.videoId));
    for (const view of [screen, mobile]) {
      assert(view.blind && view.twoPicks);
      if (phase === "reveal" || phase === "scores") {
        assertEqual([view.title, view.artist, view.year, view.songCorrect], [song.title, song.artist, song.year, 0]);
        assertEqual(mobile.points, 2000);
      } else {
        assertEqual([view.title, view.artist, view.year, view.correct, view.fact], [null, null, null, null, null]);
        assert(!("songCorrect" in view));
      }
    }
    if (phase === "reading") state = play(state, clip(state, "clipReady"));
    if (phase === "identify") state = play(state, intent(state, "s1", "answer", 0));
    if (phase === "input") state = play(state, intent(state, "s1", "answer", state.mode.data.correct));
    state = play(state, tick(state.phase.remainingMs));
  }
  assertEqual(scores(state), { s1: 2000, s2: 0 });
});

test("the DJ remains required only while a scheduled blind track still needs playback", () => {
  const first = { ...video, blind: true, targetCount: 2 };
  for (const next of [song, video, first]) {
    let state = start([first, { ...next, id: "second" }, { ...first, id: "unused" }]);
    assert(host(state).usesDj);
    state = play(state, tick(4000));
    state = play(state, clip(state, "clipReady"), tick(2500));
    assert(host(state).usesDj);
    state = play(state, tick(20000));
    for (const name of ["reveal", "scores", "reading"]) {
      assertEqual([state.phase.name, host(state).usesDj], [name, next === first]);
      assert(!("usesDj" in phone(state)));
      state = play(state, tick(state.phase.remainingMs));
    }
  }
});

test("a failed blind year vote clears answers and uses a reserve or safely exhausts the game", () => {
  const track = { ...video, blind: true, targetCount: 1, historyKey: "unplayed" };
  const spare = { ...track, id: "second", videoId: "backup", historyKey: "spare" };
  let state = play(start([track, spare]), tick(4000));
  for (const current of [track, spare]) {
    state = play(state, clip(state, "clipReady"), tick(2500));
    assertEqual([state.phase.name, phone(state).answer, phone(state).title, phone(state).artist], ["input", null, null, null]);
    state = play(state, intent(state, "s1", "answer", state.mode.data.correct));
    const failed = clip(state, "clipFailed");
    const result = run(state, modes, failed);
    state = result.state;
    assertEqual(scores(state), { s1: 0, s2: 0 });
    assert(play(state, failed) === state);
    if (current === track) {
      assertEqual(result.effects, []);
      assertEqual([state.phase.name, host(state).videoId, host(state).number], ["reading", "backup", 1]);
      assertEqual([phone(state).answer, host(state).answered, host(state).historyKey], [null, [], undefined]);
    } else {
      assertEqual(ofType(result.effects, "clipUnavailable"), [{ type: "clipUnavailable", reason: "exhausted" }]);
      assertEqual(state.stage, "final");
    }
  }
});

test("failed and timed out clips consume reserves without changing song number or awarding points", () => {
  const items = Array.from({ length: 7 }, (_, i) => ({ ...dj, id: "id" + i, videoId: "vid" + i, targetCount: 5 }));
  let state = play(start(items), tick(4000));
  const first = host(state);
  assertEqual([first.videoId, first.number, first.count], ["vid0", 1, 5]);
  const stale = clip(state, "clipReady");
  const result = run(state, modes, clip(state, "clipFailed"));
  assertEqual(result.effects, []);
  state = result.state;
  const second = host(state);
  assertEqual([second.videoId, second.number, second.count], ["vid5", 1, 5]);
  assert(first.mediaKey !== second.mediaKey && play(state, stale) === state);
  const saved = loadState(saveState(state), modes);
  assertEqual(host(saved), second);
  state = play(state, tick(45000));
  assertEqual([host(state).videoId, phone(state).number, phone(state).count], ["vid6", 1, 5]);
  assert(host(state).mediaKey !== second.mediaKey);
  assertEqual(scores(state), { s1: 0, s2: 0 });
  for (const index of [6, 1, 2, 3, 4]) {
    assertEqual(host(state).videoId, "vid" + index);
    state = play(state, clip(state, "clipReady"), tick(2500), tick(14000), tick(20000), tick(6000), tick(4000));
  }
  assertEqual(state.stage, "final");
});

test("a blind failure without reserves shrinks the playlist or ends the game with no clue", () => {
  let state = play(start([dj, { ...dj, id: "new", videoId: "second" }]), tick(4000));
  const first = run(state, modes, tick(45000));
  assertEqual(first.effects, [{ type: "clipUnavailable", reason: "skipped" }]);
  state = first.state;
  assertEqual([host(state).number, host(state).count, host(state).videoId], [1, 1, "second"]);
  assertEqual([phone(state).artist, phone(state).title, phone(state).options], [null, null, null]);
  const final = run(state, modes, clip(state, "clipFailed"));
  assertEqual(ofType(final.effects, "clipUnavailable"), [{ type: "clipUnavailable", reason: "exhausted" }]);
  assertEqual(final.state.stage, "final");
  assertEqual(scores(final.state), { s1: 0, s2: 0 });
  assert(!JSON.stringify(seatView(final.state, modes, "s1")).includes(song.title));
});

test("a missing single-screen clip can fall back to a playable text clue", () => {
  const first = play(start([{ ...video, targetCount: 1 }, { ...video, id: "alt", videoId: "backup" }]), tick(4000));
  const backup = play(first, clip(first, "clipFailed"));
  assertEqual([host(backup).videoId, host(backup).count], ["backup", 1]);
  const failed = run(backup, modes, clip(backup, "clipFailed"));
  assertEqual(failed.effects, [{ type: "clipUnavailable", reason: "text" }]);
  const state = failed.state;
  assert(host(state).clipFallback && !("videoId" in host(state)));
  assertEqual([phone(state).title, phone(state).artist], [song.title, song.artist]);
  assert(play(state, clip(state, "clipReady")) === state);
  const input = play(state, tick(4000));
  assertEqual(input.phase.name, "input");
  const result = play(input, intent(input, "s1", "answer", input.mode.data.correct), tick(20000), tick(6000), tick(4000));
  assertEqual([result.stage, scores(result).s1], ["final", 1000]);
});

test("clip reports cannot advance other games or plain text and local audio tracks", () => {
  const quiz = play(createGame("BKTR", 2), join(1), join(2), {
    type: "startShow", modes: ["rapid-fire"], length: "short", lastIsFull: false,
    items: { "rapid-fire": [{ id: "q", tone: "family", q: "Test?", a: "Yes", w: ["a", "b", "c"] }] },
  });
  for (const state of [quiz, play(start([song]), tick(4000)), play(start([{ ...pair, fileKey: "local" }]), tick(4000))]) {
    assert(play(state, clip(state, "clipReady"), clip(state, "clipFailed")) === state);
  }
});

test("local song credits stay hidden until reveal and the file key stays on the host", () => {
  const local = { ...song, fileKey: "local-track-7" };
  let state = start([local]);
  for (const phase of ["intro", "reading", "input", "reveal", "scores"]) {
    assertEqual(state.phase.name, phase);
    const screen = host(state);
    if (["reading", "input", "reveal"].includes(phase)) assertEqual(screen.fileKey, local.fileKey);
    else assert(!("fileKey" in screen));
    const mobile = phone(state);
    assert(!("fileKey" in mobile));
    assert(!JSON.stringify(seatView(state, modes, "s1")).includes(local.fileKey));
    for (const view of [screen, mobile]) {
      if (phase !== "intro") assertEqual(view.blind, true);
      if (phase === "reveal" || phase === "scores") {
        assertEqual([view.title, view.artist, view.year], [song.title, song.artist, song.year]);
        assert(view.fact.includes(song.title) && view.fact.includes(song.artist));
      } else {
        assertEqual([view.title, view.artist, view.year, view.fact], [null, null, null, null]);
        assert(!JSON.stringify(view).includes(song.title) && !JSON.stringify(view).includes(song.artist));
      }
    }
    state = play(state, tick(state.phase.remainingMs));
  }
});

test("video and text questions keep their credits and never expose a file key", () => {
  for (const track of [song, { ...song, fileKey: 42 }, { ...video, fileKey: "unused" }]) {
    const state = play(start([track]), tick(4000));
    for (const view of [host(state), phone(state)]) {
      assert(!("blind" in view || "fileKey" in view));
      assertEqual([view.title, view.artist], [song.title, song.artist]);
    }
  }
});

test("the song and year each lock once and reveal together after both votes", () => {
  let state = start([pair]);
  for (const phase of ["intro", "reading"]) {
    assertEqual([state.phase.name, state.phase.remainingMs], [phase, 4000]);
    for (const view of [host(state), phone(state)]) {
      assertEqual([view.twoPicks, view.title, view.options], [true, null, null]);
      assert(!("songOptions" in view || "songCorrect" in view));
    }
    state = play(state, tick(4000));
  }
  assertEqual([state.phase.name, state.phase.remainingMs], ["identify", 14000]);
  const stale = intent(state, "s1", "answer", 2);
  state = play(state, intent(state, "s1", "answer", 4), intent(state, "s1", "answer", 0), stale);
  assertEqual(host(state).answered, ["s1"]);
  assertEqual([phone(state).answer, phone(state).songAnswer, phone(state, "s2").songAnswer], [0, 0, null]);
  for (const view of [host(state), phone(state)]) {
    assertEqual([view.title, view.artist, view.songOptions, view.options], [null, song.artist, pair.songOptions, pair.songOptions]);
    assertEqual([view.correct, view.fact, view.points], [null, null, null]);
    assert(!("songCorrect" in view || "songPoints" in view || "songPicks" in view));
  }
  state = play(state, intent(state, "s2", "answer", 2));
  assertEqual(state.phase.remainingMs, 1000);
  state = play(state, tick(1000), stale);
  assertEqual([state.phase.name, state.phase.remainingMs], ["input", 20000]);
  assertEqual([host(state).answered, phone(state).answer, phone(state).songAnswer], [[], null, 0]);
  const right = state.mode.data.correct;
  state = play(state, intent(state, "s1", "answer", right), intent(state, "s1", "answer", (right + 1) % 4),
    intent(state, "s2", "answer", right));
  assertEqual(state.phase.remainingMs, 1000);
  for (const view of [host(state), phone(state)]) {
    assertEqual([view.title, view.year, view.correct, view.songOptions], [null, null, null, pair.songOptions]);
    assert(!("songCorrect" in view || "songPoints" in view || "songPicks" in view));
    assertEqual(view.options[right], "1990s");
  }
  state = play(state, tick(1000));
  assertEqual(scores(state), { s1: 0, s2: 0 });
  for (const phase of ["reveal", "scores"]) {
    assertEqual(state.phase.name, phase);
    for (const view of [host(state), phone(state)]) {
      assertEqual([view.songCorrect, view.correct, view.title, view.year], [0, right, song.title, song.year]);
    }
    assertEqual(host(state).songPicks, { s1: 0, s2: 2 });
    assertEqual(host(state).picks, { s1: right, s2: right });
    assert(!("songPicks" in phone(state)));
    const first = phone(state);
    const second = phone(state, "s2");
    assertEqual([first.songPoints, first.yearPoints, first.points], [1000, 1000, 2000]);
    assertEqual([second.songPoints, second.yearPoints, second.points], [0, 1000, 1000]);
    assertEqual([first.streak, second.streak], [1, 0]);
    if (phase === "reveal") state = play(state, tick(6000));
  }
  assertEqual(scores(state), { s1: 2000, s2: 1000 });
});

test("blind identification supports a missing year vote and never gives a phone the file key", () => {
  let state = play(start([{ ...pair, fileKey: "audio-3" }]), tick(4000), tick(4000));
  state = play(state, intent(state, "s1", "answer", 0));
  for (const duration of [14000, 20000]) {
    assertEqual(state.phase.remainingMs, duration);
    assertEqual(host(state).fileKey, "audio-3");
    assert(!("fileKey" in phone(state)));
    for (const view of [host(state), phone(state)]) assertEqual([view.title, view.artist], [null, null]);
    state = play(state, tick(duration));
  }
  assertEqual([phone(state).songPoints, phone(state).yearPoints], [1000, 0]);
  assertEqual([host(state).title, host(state).artist], [song.title, song.artist]);
  assertEqual(scores(play(state, tick(6000))), { s1: 1000, s2: 0 });
});

test("skipping either pick or the reveal discards both votes and resets the next track", () => {
  let state = play(start([pair, { ...pair, id: "next" }]), tick(4000), tick(4000));
  state = play(state, intent(state, "s1", "answer", 0), { type: "seatStatus", seatId: "s2", connected: false });
  assertEqual(state.phase.remainingMs, 1000);
  const year = play(state, tick(1000));
  const answered = play(year, intent(year, "s1", "answer", year.mode.data.correct));
  for (const phase of [state, answered, play(answered, tick(1000))]) {
    const next = play(phase, { type: "skipQuestion" }, tick(4000));
    assertEqual(scores(next), { s1: 0, s2: 0 });
    assertEqual([next.phase.name, phone(next).answer, phone(next).songAnswer, host(next).answered], ["identify", null, null, []]);
  }
});

test("disabled or malformed identification questions fall back to the original year game", () => {
  for (const update of [{ twoPicks: false }, { songCorrect: 4 }, { songCorrect: 0.5 }, { songOptions: ["bad"] }]) {
    const state = play(start([{ ...pair, ...update }]), tick(4000), tick(4000));
    assertEqual(state.phase.name, "input");
    for (const view of [host(state), phone(state)]) {
      assertEqual(view.title, song.title);
      assert(!("twoPicks" in view || "songAnswer" in view || "songOptions" in view));
    }
  }
});

test("both difficulties give four seeded choices near the release without future years", () => {
  for (const difficulty of ["easy", "hard"]) {
    for (const year of [1950, 1999, 2000, LAST_YEAR - 1, LAST_YEAR]) {
      const item = { ...song, difficulty, year };
      const optionsFor = (seed) => {
        const state = play(start([item], seed), tick(4000), tick(4000));
        assert(!("videoId" in host(state)));
        const { options } = phone(state);
        assertEqual([options.length, new Set(options).size], [4, 4]);
        const easy = difficulty === "easy";
        const target = easy ? Math.floor(year / 10) * 10 : year;
        assertEqual(options[state.mode.data.correct], easy ? target + "s" : String(year));
        for (const option of options) {
          assert((easy ? /^[0-9]{3}0s$/ : /^[0-9]{4}$/).test(option));
          const choice = parseInt(option, 10);
          assert(choice <= LAST_YEAR && Math.abs(choice - target) <= (easy ? 30 : 5));
        }
        return options.join(",");
      };
      assertEqual(optionsFor(8), optionsFor(8));
      assert(new Set([1, 2, 3, 4, 5].map(optionsFor)).size > 1);
    }
  }
});

test("the first valid guess locks and everyone earns the same 1000 points regardless of speed", () => {
  const items = [song, { ...song, id: "song2" }, { ...song, id: "song3" }];
  let state = play(start(items), tick(4000));
  for (let n = 1; n <= 3; n++) {
    state = play(state, tick(4000));
    const right = state.mode.data.correct;
    for (const invalid of [-1, 4, "2", null, 0.5]) {
      state = play(state, intent(state, "s1", "answer", invalid));
      assertEqual(phone(state).answer, null);
    }
    state = play(state, intent(state, "s1", "answer", right), intent(state, "s1", "answer", (right + 1) % 4),
      tick(14000), intent(state, "s2", "answer", right));
    assertEqual(state.phase.remainingMs, 1000);
    state = play(state, tick(1000));
    assertEqual([state.phase.name, phone(state).points, phone(state).streak], ["reveal", 1000, n]);
    assertEqual(scores(state).s1, (n - 1) * 1000);
    state = play(state, tick(6000));
    assertEqual([state.phase.name, phone(state).change], ["scores", 1000]);
    assertEqual(host(state).changes, { s1: 1000, s2: 1000 });
    assertEqual(scores(state), { s1: n * 1000, s2: n * 1000 });
    state = play(state, tick(4000));
  }
  assertEqual(state.stage, "final");
});

test("skipping a reveal cancels pending awards and reload preserves the next song and choices", () => {
  let state = play(start([song, { ...video, id: "song2" }]), tick(4000), tick(4000));
  state = play(state, intent(state, "s1", "answer", state.mode.data.correct), { type: "seatStatus", seatId: "s2", connected: false });
  assertEqual(state.phase.remainingMs, 1000);
  state = play(state, tick(1000));
  assertEqual(phone(state).points, 1000);
  const skipped = run(state, modes, { type: "skipQuestion" });
  assertEqual(ofType(skipped.effects, "flagItem")[0].itemId, song.id);
  state = play(skipped.state, tick(4000));
  assertEqual(scores(state), { s1: 0, s2: 0 });
  assertEqual([phone(state).number, phone(state).streak, phone(state).answer], [2, 0, null]);
  const restored = loadState(saveState(state), modes);
  assertEqual(host(restored), host(state));
});

test("fallback video IDs stay host-only during active clip phases and never reach phones", () => {
  const track = { ...dj, fallbackVideoIds: ["altVideo001", "altVideo002"] };
  let state = start([track]);
  assert(!("fallbackVideoIds" in host(state)));
  assert(!("fallbackVideoIds" in phone(state)));
  state = play(state, tick(4000));
  for (const phase of ["reading", "identify", "input", "reveal"]) {
    assertEqual(state.phase.name, phase);
    assertEqual(host(state).fallbackVideoIds, ["altVideo001", "altVideo002"]);
    assert(!("fallbackVideoIds" in phone(state)));
    assert(!JSON.stringify(seatView(state, modes, "s1")).includes("altVideo001"));
    if (phase === "reading") state = play(state, clip(state, "clipReady"));
    state = play(state, tick(state.phase.remainingMs));
  }
  assertEqual(state.phase.name, "scores");
  assert(!("fallbackVideoIds" in host(state)));
  assert(!("fallbackVideoIds" in phone(state)));
});
