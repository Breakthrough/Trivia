# /// script
# requires-python = ">=3.9"
# dependencies = ["playwright>=1.45"]
# ///
"""Check the host's music controls with an offline page, silent players and a virtual clock.

    uv run --offline scripts/e2e/beat_rotation.py
"""

from datetime import datetime, timedelta, timezone
from pathlib import Path

from playwright.sync_api import sync_playwright

SITE = Path(__file__).resolve().parents[2] / "site"
BASE = "http://127.0.0.1/"
TRACKS = ["studio-night", "velvet-relay", "neon-intermission", "pocket-radio", "lucky-break",
          "side-door", "coconut-club", "moon-buggy", "honeycomb", "blue-hour", "hot-streak", "paper-planes",
          "low-stakes", "pinball-lane", "copper-penny", "catwalk", "night-market", "lime-light", "clockwork", "sunday-drive"]

# Monitor every change in effective output, including changes within one frame.
# The audio objects deliberately have no decoder, network or speaker connection.
FIXTURE = r"""async () => {
  const players = [];
  const level = p => p && !p.paused && !p.muted ? p.volume : 0;
  window.samples = [];
  window.Audio = class {
    constructor() {
      Object.assign(this, {src: "", currentTime: 0, muted: false, paused: true, volume: 1, plays: 0});
      players.push(this);
      return new Proxy(this, {set(player, key, value) {
        if (key === "src" && value !== player.src) player.currentTime = 0;
        player[key] = value;
        if (["paused", "volume", "muted"].includes(key)) {
          const audible = players.filter(p => level(p) > 0);
          samples.push({music: level(players.find(p => p.loop)), overlap: audible.length > 1});
        }
        return true;
      }});
    }
    async play() { this.plays++; this.paused = false; }
    pause() { this.paused = true; }
    removeAttribute(key) { if (key === "src") this.src = ""; }
    load() {}
  };
  const {createSoundPanel} = await import("/js/host/sound-panel.js");
  window.sound = createSoundPanel({
    isEnabled: () => true, setVolume() {}, setEffectsVolume() {},
    onSpeech(fn) { window.speak = fn; }
  });
  sound.setFiles(new Map(["a", "b"].map(id => [id, new File([], id + ".wav", {type: "audio/wav"})])));
  const theme = players.find(p => p.loop);
  const get = id => document.getElementById(id);
  window.change = (id, value) => {
    const node = get(id);
    node.value = String(value);
    node.dispatchEvent(new Event("input", {bubbles: true}));
    node.dispatchEvent(new Event("change", {bubbles: true}));
  };
  window.report = () => {
    const clip = players.find(p => !p.loop);
    return {
      track: theme.src.split("/").pop().split(".")[0], music: level(theme),
      clip: level(clip), plays: clip?.plays || 0, position: theme.currentTime,
      overlap: samples.some(s => s.overlap), levels: samples.map(s => s.music),
      status: get("sound-status").textContent
    };
  };
  window.mark = () => { theme.currentTime = 12; };
  window.hide = hidden => {
    Object.defineProperty(document, "hidden", {value: hidden, configurable: true});
    document.dispatchEvent(new Event("visibilitychange"));
  };
  let key, phaseId = 0;
  window.stage = stage => {
    key = null;
    sound.syncGame({stage, phaseId: ++phaseId, paused: false, mode: null, phase: null});
  };
  window.show = (id, name, view = {}, remainingMs = 4000, paused = false, nextId = null) => {
    const next = [id, name, view.number].join("/");
    if (next !== key) phaseId++;
    key = next;
    sound.syncGame({stage: "playing", phaseId, paused, show: {nextId}, mode: {id, view: {number: 1, count: 5, ...view}},
                    phase: {name, totalMs: 4000, remainingMs, elapsedMs: 4000 - remainingMs}});
  };
  window.song = (name, number, fileKey) => show("music-year", name,
      {number, blind: true, fileKey, mediaKey: fileKey});
  window.score = (number, ms, nextHasMedia) => show("music-year", "scores", {number, nextHasMedia}, ms);
  const music = get("music-level");
  const track = get("theme-track");
  sound.activate();
  stage("lobby");
  return {options: Array.from(track.options, item => item.value), selected: track.value,
          automatic: get("auto-music").checked,
          label: music.labels[0].textContent.trim(), music: music.value, clips: get("clip-level").value,
          percent: music.getAttribute("aria-valuetext")};
}"""


def exercise(page):
    def step(action, expected=None, clip=0, fade=False, ms=1000):
        page.evaluate("() => { samples.length = 0; " + action + "; }")
        page.clock.run_for(ms)
        state = page.evaluate("() => report()")
        levels = state.pop("levels")
        message = f"{action} -> {state}"
        assert not state["overlap"], f"Simultaneous music and question audio during {message}"
        if expected is not None:
            assert abs(state["music"] - expected) < 0.001, f"Expected music {expected} for {message}"
        assert abs(state["clip"] - clip) < 0.004, f"Expected clip {clip} for {message}"
        if fade:
            assert any(0.002 < n < 0.078 for n in levels), f"No intermediate fade level for {message}"
        return state

    def gap(number, arg):
        step(f"score({number}, 4000, {arg})", 0.08)
        step(f"score({number}, 800, {arg})", 0, fade=True, ms=800)
        step(f"score({number}, 0, {arg})", 0, ms=1)

    page.goto(BASE)
    ui = page.evaluate(FIXTURE)
    assert ui["automatic"] and ui["selected"] == "shuffle" and set(ui["options"]) == {"shuffle", *TRACKS}, ui
    assert ui["label"] == "Background music" and ui["music"] == "8" and ui["percent"] == "8%", ui
    first = step("show('rapid-fire', 'reading')", 0.08, fade=True)["track"]
    assert first in TRACKS, f"Unknown shuffle choice {first!r}"
    ducked = step("speak(true)")
    assert 0 < ducked["music"] < 0.08, f"Speech did not lower the music {ducked}"
    step("speak(false)", 0.08)
    step("mark(); show('rapid-fire', 'reading', {}, 3500, true)", 0, ms=1)
    resumed = step("show('rapid-fire', 'reading', {}, 3500)", 0.08)
    assert resumed["track"] == first and resumed["position"] == 12, f"Restarted after pause {resumed}"
    step("hide(true)", 0, ms=1)
    restored = step("hide(false)", 0.08)
    assert restored["track"] == first and restored["position"] == 12, f"Restarted on tab return {restored}"
    step("change('music-level', 0)", 0)
    assert step("change('music-level', 8)", 0.08)["track"] == first, "Mute changed the song"
    step("show('rapid-fire', 'scores', {}, 800)", 0.08)
    step("show('rapid-fire', 'scores', {}, 800, false, 'music-year')", 0, fade=True, ms=800)
    print("PASS  Defaults, pauses, hidden tab, speech ducking, mute and handoff to a music game")

    previous = first
    for mode in ("bluff", "draw", "open-book", "music-year"):
        step("stage('final'); stage('lobby')", 0)
        current = step(f"show('{mode}', 'reading')", 0.08)["track"]
        assert current in TRACKS and current != previous, f"Shuffle {previous} -> {current} in {mode}"
        previous = current
    step("score(1, 800, false)", 0.08)
    print("PASS  Shuffle changes between shows and continues under text questions")

    step("change('clip-level', 31); show('music-year', 'reveal', {number: 2})", 0.08)
    gap(2, "true")
    playing = step("song('reading', 3, 'a')", 0, clip=0.31)
    same = step("song('identify', 3, 'a'); song('input', 3, 'a')", 0, clip=0.31)
    assert same["plays"] == playing["plays"], "Question audio restarted during voting"
    reveal = step("song('reveal', 3, 'a')", 0, clip=0.31)
    assert reveal["plays"] == playing["plays"] and reveal["track"] == previous
    step("score(3, 4000, true)", 0, clip=0.31)
    step("score(3, 1500, true)", 0, clip=0.155, ms=750)
    step("show('music-year', 'scores', {number:3}, 750, true)", 0, ms=500)
    step("score(3, 750, true)", 0, ms=800)
    step("song('reading', 4, 'b')", 0, clip=0.31)
    step("song('reveal', 4, 'b')", 0, clip=0.31)
    step("score(4, 4000, true); speak(true)", 0, clip=0.31 * 0.22)
    step("score(4, 1500, true)", 0, clip=0.31 * 0.22 / 2, ms=750)
    step("speak(false); score(4, 750, true)", 0, clip=0.31 * 0.1, ms=600)
    # Skip while the music is fading out and the voice level is recovering.
    step("song('reading', 5, 'a')", 0, clip=0.31)
    print("PASS  File clips, reveal and scores, early fade and skip mid-fade without overlap")

    step("stage('final'); stage('lobby')", 0)
    # Repeated ticks on a board count once. Both picks share one board.
    # Skipped questions without a scoreboard consume no extra music.
    current = step("show('bluff', 'write')", 0.08)["track"]
    heard = [current]
    for number in range(1, 21):
        step("show('music-year', 'identify'); show('music-year', 'input')", 0.08)
        assert step(f"score({number}, 4000, false); score({number}, 1700, false)", 0.08)["track"] == current
        turn = number % 5 == 0
        step(f"score({number}, 800, false)", 0 if turn else 0.08, fade=turn, ms=800)
        following = step("show('draw', 'brief')", 0.08, fade=turn)["track"]
        if turn:
            assert following not in heard, f"Beat repeated {heard} -> {following}"
            heard.append(following)
        else:
            assert current == following, f"Switched early on question {number}"
        current = following
    assert len(heard) == 5
    print("PASS  Shuffle at 5, 10, 15 and 20 scored questions, no repeats")
    step("stage('final')", 0)
    step("change('theme-track', 'lucky-break'); change('music-level', 17)", 0)
    page.reload()
    saved = page.evaluate(FIXTURE)
    assert saved["selected"] == "lucky-break" and saved["music"] == "17" and saved["clips"] == "31", saved
    for _ in range(2):
        chosen = step("show('rapid-fire', 'reading')", 0.17)
        assert chosen["track"] == "lucky-break", f"Fixed selection was ignored {chosen}"
        step("stage('final')", 0)
    step("show('rapid-fire', 'reading')", 0.17)
    step("document.getElementById('stop-music').click()", 0)
    step("show('rapid-fire', 'scores'); stage('final'); stage('lobby'); show('draw', 'draw')", 0)
    page.reload()
    assert not page.evaluate(FIXTURE)["automatic"], "Stop should leave automatic music unchecked"
    step("show('bluff', 'write')", 0)
    step("change('theme-track', 'shuffle'); document.getElementById('auto-music').click()", 0.17)
    page.reload()
    restored = page.evaluate(FIXTURE)
    assert restored["automatic"] and restored["selected"] == "shuffle", restored
    step("show('rapid-fire', 'intro')", 0.17)
    print("PASS  Explicit theme, mute and automatic shuffle preferences survive reload")


def main():
    for track in TRACKS:
        path = SITE / "audio" / (track + ".mp3")
        assert path.is_file() and path.stat().st_size, f"Missing backing track {path}"
    # The page and every imported module are fulfilled in-process. Nothing opens a socket.
    modules = {BASE + path.relative_to(SITE).as_posix(): path for path in (SITE / "js").rglob("*.js")}
    errors = []

    def serve(route):
        url = route.request.url
        if url == BASE:
            route.fulfill(content_type="text/html", body="<!doctype html><body></body>")
        elif url in modules:
            route.fulfill(content_type="text/javascript", path=modules[url])
        else:
            errors.append(f"Unexpected request {url}")
            route.abort()

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--mute-audio"])
        page = browser.new_page()
        page.route("**/*", serve)
        page.on("pageerror", lambda error: errors.append(str(error)))
        start = datetime(2026, 1, 1, tzinfo=timezone.utc)
        page.clock.install(time=start)
        page.clock.pause_at(start + timedelta(seconds=1))
        exercise(page)
        assert not errors, errors
        browser.close()


if __name__ == "__main__":
    main()
