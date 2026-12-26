import { assert, assertEqual, test } from "../harness.js";
import { join, ofType, run, scores } from "../helpers.js";
import { intent, tick } from "../rapid-fire-tools.js";
import { createGame, hostView, loadState, saveState, seatView } from "../../site/js/game/engine.js";
import { modes } from "../../site/js/game/modes/index.js";
import { mode } from "../../site/js/game/modes/music-year.js";

const song = { id: "song1", tone: "family", title: "Ticket to Mars", artist: "The Spaceports", year: 1998, difficulty: "easy" };
const video = { ...song, videoId: "video-test1", startSeconds: 21 };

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

test("Guess the Year accepts one song and caps short and full games at five and ten songs", () => {
  assert(modes.includes(mode));
  assertEqual([mode.id, mode.pack, mode.title, mode.minPlayers], ["music-year", "music-year", "Guess the Year", 2]);
  const items = Array.from({ length: 12 }, (_, index) => ({ ...song, id: "id" + index }));
  assertEqual(host(start(items)).count, 5);
  assertEqual(host(start(items, 7, "full")).count, 10);
  assertEqual(host(start([song])).count, 1);
  assertEqual(start([]).stage, "final");
  assertEqual(start([{ ...song, year: 2027 }]).stage, "final");
});

test("the host gets video details during play and phones see only the song and their own guess", () => {
  let state = start([video]);
  assertEqual(host(state).title, null);
  assertEqual(host(state).prepareVideo, true);
  assert(!("prepareVideo" in phone(state)));
  assert(!("videoId" in host(state)));
  for (const [phase, duration] of [["intro", 4000], ["reading", 4000], ["input", 20000], ["reveal", 6000], ["scores", 4000]]) {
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

test("both difficulties give four seeded choices near the release without future years", () => {
  for (const difficulty of ["easy", "hard"]) {
    for (const year of [1950, 1999, 2000, 2025, 2026]) {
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
          assert(choice <= 2026 && Math.abs(choice - target) <= (easy ? 30 : 5));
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
