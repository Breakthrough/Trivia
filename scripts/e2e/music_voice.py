# /// script
# requires-python = ">=3.8"
# dependencies = ["playwright"]
# ///
"""Check Guess the Year narration locally with three bots and silent Web Audio.

uv run --offline scripts/e2e/music_voice.py
uv run --offline scripts/e2e/music_voice.py --guess title
"""

import argparse
import io
import json
import wave
from types import SimpleNamespace

from playwright.sync_api import sync_playwright

from quick_play import REPORT_POLICY
from session_e2e import ROOT, server

# Measure after the game's volume controls, before REPORT_POLICY's silent output.
# Turn off effects and background music so only narration reaches the meters.
METERS = """
localStorage.setItem("studio.auto-music", "off");
localStorage.setItem("studio.music-level", "0");
localStorage.setItem("studio.sfx-level", "0");
// 30% can round slightly above 0.3 on a float-backed media element.
localStorage.setItem("studio.clip-level", "30");
const vol = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "volume");
Object.defineProperty(HTMLMediaElement.prototype, "volume", {
  ...vol, set(value) { vol.set.call(this, Math.fround(value)); },
});
window.meters = [];
const connectOutput = AudioNode.prototype.connect;
AudioNode.prototype.connect = function (target, ...args) {
  if (target === this.context.destination) {
    const meter = this.context.createAnalyser();
    connectOutput.call(this, meter);
    meters.push(meter);
  }
  return connectOutput.call(this, target, ...args);
};
"""

# Keep intros and scores at wall-clock speed so a cut-off line fails the test.
MONITOR = """() => {
  const demo = window.__demo;
  let player;
  window.plays = 0;
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = async function () {
    await play.call(this);
    if (this.src.startsWith("blob:")) {
      player = this;
      window.plays++;
    }
  };
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...args) {
    const count = speech.length;
    const result = start.apply(this, args);
    if (speech.length > count) {
      const { phase, stage } = demo.state();
      const clip = speech[count];
      clip.id = phase?.id;
      clip.phase = phase?.name || stage;
      clip.overlap = player?.paused === false;
    }
    return result;
  };

  window.boards = [];
  let previous, board;
  const samples = new Float32Array(2048);
  setInterval(() => {
    if (!board || board.signal) return;
    board.signal = meters.some(meter => {
      meter.getFloatTimeDomainData(samples);
      return samples.some(sample => Math.abs(sample) > 0.01);
    });
  }, 50);
  new MutationObserver(() => {
    const { phase, mode, stage } = demo.state();
    const id = phase?.id ?? stage;
    const now = performance.now();
    if (id !== previous) {
      if (board) board.end = now;
      board = null;
      previous = id;
      const name = phase?.name;
      demo.setSpeed(["intro", "scores"].includes(name) ? 1 : name === "reveal" ? 3 : 18);
      if (name === "scores") {
        board = { id, track: mode.data.index + 1, entered: now, budget: phase.remainingMs,
                  captions: [], text: "", signal: false, playing: player?.paused === false };
        boards.push(board);
      }
    }
    if (!board) return;
    const node = document.querySelector(".event-caption");
    const text = node?.textContent.trim() || "";
    if (text !== board.text) {
      board.text = text;
      board.captions.push({ text, time: now, visible: node?.checkVisibility() && node.offsetWidth > 0 });
    }
  }).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
}"""


def silent_tracks():
    """Drive the local clip player with silent in-memory files longer than each sped-up vote."""
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as out:
        out.setparams((1, 2, 8000, 0, "NONE", "unused"))
        out.writeframes(bytes(160000))
    return [{"name": f"{1990 + n} Demo - Track {n}.wav", "mimeType": "audio/wav", "buffer": buffer.getvalue()}
            for n in range(1, 6)]


def play(browser, base, guess, muted):
    page = browser.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(base) else route.abort())
    page.add_init_script(REPORT_POLICY + METERS)
    page.goto(base + "host/?demo=1&bots=3&seed=23")
    page.click("#open-room")
    page.wait_for_function("() => window.__demo?.state().seats.length === 3")
    page.click("input[name=game][value=music-year]")
    page.click("#edit-songs")
    page.click('[data-mix="audio"]')
    page.set_input_files("#local-songs", silent_tracks())
    page.click("#save-songs")
    page.check(f"input[name=guess-mode][value={guess}]")
    page.check('input[name=targetCount][value="5"]')
    if muted:
        page.click("#tool-voice")
        assert page.inner_text("#tool-voice").strip() == "Enable voice"
    page.evaluate(MONITOR)
    page.click("#start-game")
    if muted:
        page.wait_for_function("() => window.boards[0]?.end", timeout=25000)
    else:
        page.wait_for_selector(".room[data-stage=final]", timeout=60000)
    boards, clips, plays = page.evaluate("() => [boards, speech, plays]")
    page.close()
    assert not errors, errors
    assert plays >= len(boards), ("local tracks failed to play", plays)
    return boards, clips


def check(boards, clips, muted):
    expected = [1] if muted else [1, 2, 3, 4, 5]
    assert [b["track"] for b in boards] == expected, boards
    manifest = json.loads((ROOT / "site/audio/music/manifest.json").read_text(encoding="utf-8"))
    lengths = {item["text"]: item["ms"] for item in manifest["clips"]}
    guest = json.loads((ROOT / "site/audio/cohost/manifest.json").read_text(encoding="utf-8"))
    lengths.update({"Rae \u00b7 " + item["text"]: item["ms"] for item in guest["clips"]})
    for clip in clips:
        assert clip.get("phase") not in ("reading", "identify", "input", "reveal"), clip
        assert bool(clip.get("overlap")) == (clip.get("phase") == "scores"), clip
    for board in boards:
        assert board["playing"], ("Song stopped before scores", board)
        track = board["track"]
        cues = [clip for clip in clips if clip.get("id") == board["id"]]
        captions = board["captions"]
        elapsed = board["end"] - board["entered"]
        label = captions[0]["text"] if captions else "(silent)"
        status = "muted" if muted else "voice on"
        print(f"Track {track} ({status}), {elapsed:.0f} ms scoreboard, {label}", flush=True)
        assert abs(elapsed - board["budget"]) < 450, ("score clock changed", board)
        if muted:
            assert not cues and not captions and not board["signal"], ("voice mute", board, cues)
        elif track < 5:  # The final result gets its own cue after the last scoreboard.
            assert len(cues) == 1, ("expected one line", board, cues)
            cue = cues[0]
            assert board["signal"] and "end" in cue, (board, cue)
            assert abs(cue["end"] - cue["start"] - cue["ms"]) < 150, ("cut short", cue)
            assert board["entered"] - 50 <= cue["start"] < cue["end"] <= board["end"], (cue, board)
            assert len(captions) == 2 and captions[0]["visible"] and not captions[1]["text"], board
            assert abs(lengths[captions[0]["text"]] - cue["ms"]) < 100, (cue, captions)
            assert abs(captions[0]["time"] - cue["start"]) < 180, (cue, captions)
            assert abs(captions[1]["time"] - cue["end"]) < 180, (cue, captions)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--guess", choices=("title", "year", "both"), default="both")
    args = parser.parse_args()
    with server(SimpleNamespace(built=False, relay=False)) as url, sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--mute-audio"])
        for muted in (True, False):
            boards, clips = play(browser, url.split("test/")[0], args.guess, muted)
            check(boards, clips, muted)
        browser.close()
    print("Music narration, captions, timing and voice mute passed.")


if __name__ == "__main__":
    main()
