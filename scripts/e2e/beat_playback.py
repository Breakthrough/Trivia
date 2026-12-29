# /// script
# requires-python = ">=3.9"
# dependencies = ["playwright"]
# ///
"""Check the host's real MP3 decoder, looping and transitions in muted Chromium.

    uv run --offline scripts/e2e/beat_playback.py

Every request is served from this checkout. Web Audio measures each real media
element before sending its samples through a zero-gain output.
"""

import re

from playwright.sync_api import sync_playwright

from beat_rotation import BASE, SITE, TRACKS
from music_voice import silent_tracks

PLAY = r"""async tracks => {
  const context = new AudioContext();
  const sink = context.createGain();
  sink.gain.value = 0;
  sink.connect(context.destination);
  await context.resume();
  const players = [];
  const Audio = window.Audio;
  window.Audio = function () {
    const audio = new Audio();
    const meter = context.createAnalyser();
    context.createMediaElementSource(audio).connect(meter);
    meter.connect(sink);
    audio.meter = meter;
    players.push(audio);
    return audio;
  };
  const {createSoundPanel} = await import("/js/host/sound-panel.js");
  const sound = createSoundPanel({isEnabled: () => true, setVolume() {}, setEffectsVolume() {}, onSpeech() {}});
  const wave = await (await fetch("/silence.wav")).blob();
  sound.setFiles(new Map(["a", "b"].map(key => [key, new File([wave], key + ".wav", {type: wave.type})])));
  const theme = players.find(p => p.loop);
  const clip = () => players.find(p => !p.loop);
  const name = () => theme.currentSrc.split("/").pop().split(".")[0];
  const samples = new Float32Array(theme.meter.fftSize);
  const signal = () => {
    theme.meter.getFloatTimeDomainData(samples);
    return samples.some(sample => Math.abs(sample) > 0.0001);
  };
  const check = (ok, message) => {
    if (!ok) throw Error(message + " " + JSON.stringify(players.map(p => ({
      src: p.currentSrc, time: p.currentTime, duration: p.duration, paused: p.paused,
      muted: p.muted, volume: p.volume, loop: p.loop, error: p.error?.message
    }))));
  };
  let overlap = false;
  function observe() {
    if (!theme.paused && clip()?.paused === false) overlap = true;
    requestAnimationFrame(observe);
  }
  observe();
  async function until(label, ready, limit = 3000) {
    const start = performance.now();
    while (!ready()) {
      check(performance.now() - start < limit, "Timed out waiting for " + label);
      await new Promise(requestAnimationFrame);
    }
    check(!overlap, "Music and clip overlapped at " + label);
  }
  const live = () => !theme.paused && !theme.muted && !theme.seeking && theme.currentTime > .05 && signal();
  const full = () => live() && Math.abs(theme.volume - .08) < .001;
  const pick = value => {
    const menu = document.querySelector("#theme-track");
    menu.value = value;
    menu.dispatchEvent(new Event("change"));
  };
  let phaseId = 0, phaseKey;
  function show(name, number = 1, remainingMs = 4000, fileKey) {
    const key = name + number;
    if (phaseKey !== key) phaseId++;
    phaseKey = key;
    sound.syncGame({stage: "playing", paused: false, phaseId,
      phase: {name, remainingMs, totalMs: 4000}, mode: {id: "music-year",
        view: {number, count: 3, nextHasMedia: true, fileKey, mediaKey: fileKey, blind: true}}});
  }
  const finish = () => {
    phaseKey = null;
    sound.syncGame({stage: "final", phaseId: ++phaseId, mode: null, phase: null});
  };
  sound.activate();
  pick(tracks[0]);
  show("intro");
  const durations = [];
  for (const track of tracks) {
    if (track !== tracks[0]) pick(track);
    await until(track + " decoding", () => name() === track && Number.isFinite(theme.duration) && live());
    check(theme.loop && theme.duration > 2, "Expected a looping backing track");
    durations.push(Math.round(theme.duration));
    theme.currentTime = theme.duration - .35;
    await until(track + " end seek", () => !theme.seeking && theme.currentTime > theme.duration - 1);
    await until(track + " loop with decoded signal", () => theme.currentTime < 1 && live());
  }

  finish();
  pick("shuffle");
  show("intro");
  await until("first shuffled track", full);
  const first = name();
  finish();
  show("intro");
  await until("new game shuffle", () => full() && name() !== first);
  const second = name();
  check(tracks.includes(first) && tracks.includes(second), "Unrecognized shuffle choice");
  const fades = [];
  for (const [number, key] of [[1, "a"], [2, "b"]]) {
    if (number === 1) {
      show("intro", 1, 800);
      const start = performance.now();
      await until("fade down", () => !theme.paused && theme.volume < .075 && theme.volume > .005);
      await until("music stopped before the clip", () => theme.paused && theme.volume === 0, 800);
      fades.push(Math.round(performance.now() - start));
    }
    const position = theme.currentTime;
    show("reading", number, 4000, key);
    await until("silent question file " + key, () => clip()?.paused === false && clip().currentTime > .12);
    check(theme.paused && Math.abs(theme.currentTime - position) < .03, "Background kept playing under clip");
    const src = clip().currentSrc;
    let time = clip().currentTime;
    show("reveal", number, 4000, key);
    await until("continued playback on reveal", () => clip().currentTime > time + .1);
    time = clip().currentTime;
    show("scores", number);
    await until("continued playback on scores", () => clip().currentTime > time + .1);
    check(theme.paused && name() === second && clip().currentSrc === src, "Song changed before the end");
    const start = performance.now();
    show("scores", number, 1500);
    await until("clip fade", () => clip().volume > .01 && clip().volume < .06);
    await until("end of clip fade", () => clip().volume === 0, 1750);
    fades.push(Math.round(performance.now() - start));
  }
  finish();
  check(clip().paused, "Final track still playing");
  sound.close();
  await context.close();
  return {durations, first, second, fades};
}"""


def main():
    modules = {BASE + path.relative_to(SITE).as_posix(): path for path in (SITE / "js").rglob("*.js")}
    files = {BASE + f"audio/{track}.mp3": (SITE / "audio" / f"{track}.mp3").read_bytes() for track in TRACKS}
    wave = silent_tracks()[0]["buffer"]
    errors = []

    def serve(route):
        url = route.request.url.split("?")[0]
        if url == BASE:
            route.fulfill(content_type="text/html", body="<!doctype html><body></body>")
        elif url in modules:
            route.fulfill(content_type="text/javascript", path=modules[url])
        elif url == BASE + "silence.wav":
            route.fulfill(content_type="audio/wav", body=wave)
        elif url in files:
            data = files[url]
            headers = {"Accept-Ranges": "bytes"}
            span = re.fullmatch(r"bytes=(\d+)-(\d*)", route.request.headers.get("range", ""))
            if span:
                start = int(span[1])
                end = min(int(span[2]) + 1, len(data)) if span[2] else len(data)
                headers["Content-Range"] = f"bytes {start}-{end - 1}/{len(data)}"
                data = data[start:end]
            route.fulfill(status=206 if span else 200, content_type="audio/mpeg", headers=headers, body=data)
        else:
            errors.append(f"Unexpected request {url}")
            route.abort()

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--mute-audio"])
        page = browser.new_page()
        page.route("**/*", serve)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(BASE)
        result = page.evaluate(PLAY, TRACKS)
        assert not errors, errors
        browser.close()
    print("PASS  All MP3s decoded and looped, durations in seconds", result["durations"])
    print("PASS  Shuffle", result["first"], "to", result["second"], "and no clip overlap, fades in ms", result["fades"])


if __name__ == "__main__":
    main()
