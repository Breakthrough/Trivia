# /// script
# requires-python = ">=3.9"
# dependencies = ["playwright"]
# ///
"""Run a silent, offline player check in Chromium.

    uv run scripts/e2e/youtube_smoke.py [--built]

All IDs, responses and player events are synthetic. No account or API key required.
"""

import argparse
import json
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright
from ui_smoke import ROOT, WATCH_POLICY, Watch, start_server

# Record the requested embed URL without navigating the frame. Keep the actual
# iframe in the document so the dock's size and visibility checks still run.
PLAYER = """
const src = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'src');
Object.defineProperty(HTMLIFrameElement.prototype, 'src', {
  get() { return this.dataset.embed || src.get.call(this); },
  set(value) { this.dataset.embed = value; },
});
window.YT = { Player: class {
  constructor(frame, { events }) {
    window.fakePlayer = this;
    this.events = events;
    this.id = '';
    this.seconds = 0;
    this.cues = [];
    this.loads = [];
    this.ids = Array.from({ length: 9 }, (_, n) => 'sample0000' + n);
    queueMicrotask(events.onReady);
  }
  state(data) { this.events.onStateChange({ data }); }
  cuePlaylist({ list }) { this.cues.push(list); queueMicrotask(() => this.state(5)); }
  getPlaylist() { return this.ids.slice(); }
  loadVideoById(options) {
    this.loads.push(options);
    this.id = options.videoId;
    this.seconds = options.startSeconds;
    queueMicrotask(() => {
      if (this.ids.slice(0, 7).includes(this.id)) this.events.onError({data: 150});
      else this.state(1);
    });
  }
  getVideoData() { return {video_id: this.id, title: 'Sample ' + this.id, author: 'Studio'}; }
  getDuration() { return 180; }
  getCurrentTime() { return this.seconds; }
  pauseVideo() { this.state(2); }
  playVideo() { this.state(1); }
  stopVideo() { this.state(-1); }
  getVolume() { return 0; }
  isMuted() { return true; }
  setVolume() {}
  unMute() {}
  destroy() { window.fakePlayer = null; }
}};
"""


def check_exports():
    with TemporaryDirectory() as folder:
        items = Path(folder, "playlist.json")
        videos = Path(folder, "videos.json")
        items.write_text(json.dumps({"items": [
            {"contentDetails": {"videoId": "sample00000"}},
            {"snippet": {"resourceId": {"videoId": "sample00001"}}},
            {"contentDetails": {"videoId": "sample00002"}},
            {"contentDetails": {"videoId": "sample00003"}},
        ]}))
        videos.write_text(json.dumps({"items": [
            {"id": "sample00000", "status": {"embeddable": True}},
            {"id": "sample00001", "status": {"embeddable": False}},
            {"id": "sample00002", "status": {"embeddable": True},
             "contentDetails": {"regionRestriction": {"blocked": ["CA"]}}},
        ]}))
        command = [sys.executable, ROOT / "scripts" / "check_youtube.py", items, videos, "--region", "CA"]
        result = subprocess.run(command, capture_output=True, text=True)
        assert result.returncode == 1 and "1 OK, 2 failed, 1 unknown." in result.stdout, result
    print("PASS  Offline playlist metadata, embedding and regional restrictions")


def smoke(browser, base):
    page = browser.new_page(viewport={"width": 1280, "height": 720}, service_workers="block")
    page.set_default_timeout(4000)
    page.add_init_script(WATCH_POLICY + PLAYER)
    watch = Watch(page, "player")
    page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(base + "/") else r.abort())
    page.goto(base + "/diag/youtube.html?auto=1&link=sample00007")
    find = page.locator
    expect(find("#link")).to_have_value("")
    for link, message in [("playlist?list=LM", "Liked videos"), ("watch?list=RDCLAK5uy_sample", "radio mix")]:
        find("#link").fill("https://music.youtube.com/" + link)
        find("#start").click()
        expect(find("#notice")).to_contain_text(message)
    find("#link").fill("https://music.youtube.com/browse/VLPLsample12345678")
    find("#check").click()
    expect(find("#notice")).to_contain_text("playlist PLsample12345678")
    expect(find("iframe")).to_have_count(0)
    watch.check()
    print("PASS  Opt-in and link checks")

    find("#start").click()
    expect(find("#host")).to_have_text("www.youtube.com")
    expect(find("#skips")).to_have_text("7")
    expect(find("#queue")).to_have_text("1 of 2")
    expect(find("#title")).to_have_text("Sample sample00007")
    expect(find("#author")).to_have_text("Studio")
    expect(find("#log li").filter(has_text="150")).to_have_count(7)
    find("#next").click()
    expect(find("#video")).to_have_text("sample00008")
    find("#prev").click()
    expect(find("#video")).to_have_text("sample00007")
    page.evaluate("fakePlayer.seconds = 42.5")
    find("#clip-link").fill("sample00009")
    find("#clip-play").click()
    expect(find("#log")).to_contain_text("Clip ready sample00009 at 30.00 s")
    page.evaluate("fakePlayer.state(0)")
    find("#resume").click()
    expect(find("#timing")).to_contain_text("ms at 42.50 s")
    assert page.evaluate("fakePlayer.cues") == ["PLsample12345678"]
    assert page.evaluate("fakePlayer.loads.at(-1)") == {"videoId": "sample00007", "startSeconds": 42.5}
    watch.check()
    print("PASS  Seven blocked tracks, queue controls, clip readiness and direct resume")

    find("#privacy").check()
    expect(find("iframe")).to_have_count(0)
    page.set_viewport_size({"width": 390, "height": 844})
    find("#link").fill("sample00008\nsample00009")
    find("#start").click()
    expect(find("#host")).to_have_text("www.youtube-nocookie.com")
    expect(find("#video")).to_have_text("sample00008")
    expect(find("#queue")).to_have_text("1 of 2")
    expect(find("iframe")).to_be_in_viewport(ratio=1)
    box = find("iframe").bounding_box()
    assert box["width"] >= 200 and box["height"] >= 200
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    find("#remove").click()
    expect(find("iframe")).to_have_count(0)
    watch.check()
    print("PASS  Privacy host, mobile layout and disconnect")
    page.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--built", action="store_true", help="test the output of scripts/build.py")
    args = parser.parse_args()
    check_exports()
    process, base = start_server(args.built)
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True, args=["--mute-audio"])
            try:
                smoke(browser, base)
            finally:
                browser.close()
    finally:
        process.terminate()
        process.wait()


if __name__ == "__main__":
    main()
