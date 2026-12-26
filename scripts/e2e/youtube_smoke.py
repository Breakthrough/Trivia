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
    if (window.deferReady) window.lateReady = events.onReady;
    else queueMicrotask(events.onReady);
  }
  state(data) { this.events.onStateChange({ data }); }
  cuePlaylist({ list }) { this.cues.push(list); queueMicrotask(() => this.state(5)); }
  getPlaylist() { return this.ids.slice(); }
  loadVideoById(options) {
    this.loads.push(options);
    this.id = options.videoId;
    this.seconds = options.startSeconds;
    queueMicrotask(() => {
      if (this.ids.slice(0, 7).includes(this.id) || (window.failFirst && this.loads.length === 1)) {
        this.events.onError({data: 150});
      }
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


def pending_dj(browser, base):
    """Replacing an opening DJ player must not wait out its ready timeout."""
    context = browser.new_context(service_workers="block")
    context.route("**/*", lambda r: r.continue_() if r.request.url.startswith(base + "/") else r.abort())
    context.add_init_script(WATCH_POLICY + PLAYER)
    page = context.new_page()
    watch = Watch(page, "pending DJ host")
    page.route(base + "/", lambda r: r.fulfill(content_type="text/html", body="<!doctype html><title>DJ test</title>"))
    page.goto(base + "/")
    with page.expect_popup() as popup:
        page.evaluate("""async () => {
          const {createDjBridge} = await import("/js/host/dj-bridge.js");
          window.bridge = createDjBridge();
          bridge.open();
        }""")
    dj = popup.value
    dj_watch = Watch(dj, "pending DJ")
    dj.evaluate("window.deferReady = true")
    dj.click("#dj-connect")
    page.wait_for_function("bridge.connected()")
    page.evaluate("() => { bridge.createDock().catch(() => window.cancelled = true); }")
    expect(dj.locator("#player iframe")).to_have_count(1)
    dj.evaluate("window.deferReady = false")
    page.evaluate("() => { bridge.createDock().then(dock => window.replacement = dock); }")
    page.wait_for_function("window.cancelled && window.replacement", timeout=3000)
    dj.evaluate("window.lateReady()")
    expect(dj.locator("#player iframe")).to_have_count(1)
    assert page.evaluate("replacement.getView().ok")
    assert dj.evaluate("fakePlayer.loads.length === 0")
    watch.check()
    dj_watch.check()
    page.evaluate("bridge.close()")
    context.close()
    print("PASS  Replacing a loading DJ player releases the first iframe immediately")


def host_round(browser, base, mixed=False):
    context = browser.new_context(viewport={"width": 1280, "height": 720}, service_workers="block")
    context.route("**/*", lambda r: r.continue_() if r.request.url.startswith(base + "/") else r.abort())
    context.add_init_script(WATCH_POLICY + PLAYER + """
      window.AudioContext = undefined;
      HTMLMediaElement.prototype.play = () => Promise.resolve();
    """)
    page = context.new_page()
    page.set_default_timeout(7000)
    watch = Watch(page, "host")
    page.goto(base + "/host/?demo=1&bots=3&speed=1")
    page.click("#open-room")
    page.check("input[name=game][value=music-year]")
    page.click("#edit-songs")
    page.click("[data-mix=custom]")
    page.fill(".song-setup textarea", "\n".join(
        f"199{i} https://youtu.be/fakevideo0{i}?t=23 Band {i} - Title {i}" for i in range(6)))
    page.click("#add-songs")
    expect(page.locator("#save-songs")).to_have_text("Use 5 tracks")
    expect(page.locator("iframe")).to_have_count(0)
    page.evaluate("window.deferReady = true")
    page.locator(".check-video").first.click()
    expect(page.locator(".video-check iframe")).to_have_count(1)
    page.locator(".video-check button").click()
    expect(page.locator("iframe")).to_have_count(0)
    page.evaluate("window.deferReady = false")
    page.locator(".check-video").first.click()
    expect(page.locator(".video-check")).to_contain_text("Playback started")
    page.evaluate("window.lateReady()")
    expect(page.locator(".video-check iframe")).to_have_count(1)
    page.locator(".video-check button").click()
    with page.expect_popup() as popup:
        page.click("#setup-dj")
    dj = popup.value
    dj_watch = Watch(dj, "DJ")
    dj.evaluate("window.failFirst = true")
    dj.click("#dj-connect")
    expect(page.locator("#setup-dj")).to_have_attribute("aria-pressed", "true")
    page.click("#save-songs")
    if mixed:
        # The default Mix starts with Rapid Fire. Lose the DJ while playing
        # a different game, and check that no song starts or times out.
        page.click("#choose-mix")
        page.click("#start-game")
        expect(page.locator(".room")).to_have_attribute("data-mode", "rapid-fire")
        dj_watch.check()
        dj.click("#disconnect")
        page.evaluate("window.__demo.setSpeed(15)")
        page.wait_for_selector(".room[data-mode=music-year][data-paused=true]", timeout=20000)
        assert page.evaluate("__demo.state().held && __demo.state().mode.data.index === -1")
        page.locator(".cover").get_by_text("Sound & music").click()
        with page.expect_popup() as again:
            page.click("#sound-dj")
        replacement = again.value
        reconnect_watch = Watch(replacement, "Mix DJ")
        replacement.click("#dj-connect")
        expect(page.locator("#sound-status")).to_contain_text("DJ connected")
        page.click("#sound-done")
        page.evaluate("window.__demo.setSpeed(2)")
        page.click("#resume-game")
        page.wait_for_selector(".room[data-phase=identify]")
        assert page.evaluate("__demo.state().mode.data.index === 0")
        expect(page.locator("iframe")).to_have_count(0)
        watch.check()
        reconnect_watch.check()
        context.close()
        print("PASS  Mix waits for a missing DJ between games and resumes on the first song")
        return
    page.click("#start-game")
    page.evaluate("window.__demo.setSpeed(4)")
    page.wait_for_selector(".room[data-phase=identify]")
    page.evaluate("window.__demo.setSpeed(0)")
    assert page.evaluate("window.__demo.state().mode.data.index") == 0
    assert page.evaluate("window.__demo.state().mode.data.playlist.length") == 5
    # Pasted songs and unused spares must stay out of the host recovery snapshot.
    assert page.evaluate("window.__demo.state().mode.items.every(item => item.privateSource)")
    assert not page.evaluate("JSON.stringify(localStorage).includes('fakevideo0')")
    expect(page.locator("iframe")).to_have_count(0)
    expect(page.locator(".song-clue")).to_contain_text("Listen closely")
    expect(dj.locator("iframe")).to_be_in_viewport(ratio=1)
    assert dj.locator("iframe").evaluate("f => new URL(f.src).hostname") == "www.youtube.com"
    loads = dj.evaluate("fakePlayer.loads")
    assert len(loads) == 2 and loads[0]["videoId"] != loads[1]["videoId"], loads
    assert loads[1]["startSeconds"] == 23 and loads[1]["endSeconds"] >= 60, loads
    dj.click("#hold")
    expect(dj.locator("#hold")).to_have_text("Resume game")
    dj.click("#hold")
    expect(dj.locator("#hold")).to_have_text("Hold for ad")
    dj.click("#restart")
    page.evaluate("window.__demo.setSpeed(5)")
    page.wait_for_selector(".room[data-phase=input]")
    page.evaluate("window.__demo.setSpeed(0)")
    assert dj.evaluate("fakePlayer.loads.length") == 3
    expect(page.locator(".song-clue")).to_contain_text("Listen closely")
    dj.click("#skip")
    page.wait_for_selector(".room[data-phase=reading]")
    assert page.evaluate("window.__demo.state().mode.data.index") == 1
    expect(dj.locator("#mode")).to_have_text("Question clip")
    dj_watch.check()
    dj.click("#disconnect")
    page.wait_for_selector("#resume-game")
    assert page.evaluate("window.__demo.state().held")
    expect(page.locator("iframe")).to_have_count(0)
    page.locator(".cover").get_by_text("Sound & music").click()
    expect(page.locator("#sound-dj")).to_be_visible()
    with page.expect_popup() as again:
        page.click("#sound-dj")
    new_dj = again.value
    reconnected = Watch(new_dj, "reconnected DJ")
    new_dj.click("#dj-connect")
    expect(page.locator("#sound-status")).to_contain_text("DJ connected")
    page.click("#sound-done")
    page.click("#resume-game")
    expect(new_dj.locator("#mode")).to_have_text("Question clip")
    expect(page.locator("iframe")).to_have_count(0)
    new_dj.set_viewport_size({"width": 320, "height": 800})
    expect(new_dj.locator("iframe")).to_be_in_viewport(ratio=1)
    assert new_dj.evaluate("document.documentElement.scrollWidth <= innerWidth")
    box = new_dj.locator("iframe").bounding_box()
    assert box["width"] >= 200 and box["height"] >= 200
    new_dj.click("#hold")
    expect(page.locator(".room")).to_have_attribute("data-paused", "true")
    new_dj.evaluate("fakePlayer.state(0)")
    expect(new_dj.locator("#mode")).to_have_text("On standby")
    expect(new_dj.locator("#hold")).to_have_text("Resume game")
    expect(new_dj.locator("#skip")).to_be_disabled()
    expect(new_dj.locator("#restart")).to_be_disabled()
    new_dj.click("#hold")
    expect(page.locator(".room")).not_to_have_attribute("data-paused", "true")
    expect(new_dj.locator("#hold")).to_be_disabled()
    watch.check()
    reconnected.check()
    context.close()
    print("PASS  Preview cancellation, DJ pairing, reserve, blind picks, restart, skip, reconnect and narrow DJ resume after clip end")


def phone_host(browser, base, size):
    page = browser.new_page(viewport={"width": size[0], "height": size[1]}, has_touch=True, service_workers="block")
    page.set_default_timeout(10000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(base + "/") else r.abort())
    page.add_init_script(WATCH_POLICY + PLAYER + "window.AudioContext = undefined;")
    page.goto(base + "/host/?demo=1&bots=3&seed=8")
    page.tap("#open-room")
    page.wait_for_selector(".seat[data-seat=bot-2]")
    page.check("input[name=game][value=music-year]")
    expect(page.locator("#start-game")).to_be_enabled()
    # Fresh device hydrates all 428 linked tracks without opening Songs & audio.
    page.tap("#choose-category")
    expect(page.locator('[data-category="party"] small')).to_contain_text("428")
    page.tap('[data-group="1"]')
    expect(page.locator('[data-category="alternative"]')).to_be_enabled()
    expect(page.locator('[data-category="reggae"]')).to_be_enabled()
    page.tap('[data-group="2"]')
    expect(page.locator('[data-category="era-1950"]')).to_be_enabled()
    expect(page.locator('[data-category="era-2020"]')).to_be_enabled()
    page.tap('[data-group="0"]')
    page.tap('[data-category="party"]')
    expect(page.locator("iframe")).to_have_count(0)
    page.evaluate("window.__demo.setSpeed(3); window.failFirst = true")
    page.tap("#start-game")
    page.wait_for_function("() => window.fakePlayer?.loads.length >= 2")
    page.wait_for_selector(".room[data-phase=identify]")
    page.evaluate("window.__demo.setSpeed(0)")
    expect(page.locator(".music-dock iframe")).to_be_in_viewport(ratio=0.99)
    assert page.locator(".music-dock iframe").evaluate("""f => {
      const url = new URL(f.src);
      return url.hostname === "www.youtube.com" && url.searchParams.get("origin") === location.origin &&
        f.referrerPolicy === "strict-origin-when-cross-origin";
    }""")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
    loads = page.evaluate("fakePlayer.loads")
    assert loads[0]["videoId"] != loads[1]["videoId"] and loads[1]["startSeconds"] == 20
    page.evaluate("window.__demo.setSpeed(9)")
    page.wait_for_selector(".room[data-stage=final]", timeout=44000)
    assert not errors, errors
    page.close()
    print("PASS  Phone host", size, "default linked categories, blocked opener replaced, five simulated songs")


def editor_sources(browser, base):
    page = browser.new_page()
    page.set_default_timeout(7500)
    page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(base + "/") else r.abort())
    page.add_init_script(WATCH_POLICY + PLAYER + "window.AudioContext = undefined;")
    page.goto(base + "/host/?demo=1&bots=3")
    page.click("#open-room")
    page.check("input[name=game][value=music-year]")
    expect(page.locator("#start-game")).to_be_enabled()
    # Fresh-device hydration delivers all 428 tracks before ever opening Songs & audio.
    page.click("#choose-category")
    expect(page.locator('[data-category="all"] small')).to_contain_text("428")
    page.keyboard.press("Escape")
    page.click("#edit-songs")
    expect(page.locator("[data-mix=party]")).to_have_attribute("aria-pressed", "true")
    expect(page.locator(".library-transfer")).to_have_count(0)
    expect(page.locator('[data-category="all"] small')).to_contain_text("428")
    page.click("[data-mix=custom]")
    expect(page.locator(".yt-import, #yt-connect, #yt-client")).to_have_count(0)
    page.fill("textarea", "1992 Test Gamma - Silver Fixture\nhttps://music.youtube.com/playlist?list=PLsample12345678")
    page.click("#add-songs")
    expect(page.locator("#save-songs")).to_be_disabled()
    expect(page.locator(".song-row")).to_have_count(0)
    page.fill("textarea", "1964 https://youtu.be/fakevideo01 The Beatles - A Hard Day's Night")
    page.click("#add-songs")
    page.click("#keep-songs")
    page.click("[data-mix=party]")
    expect(page.locator('[data-category="all"] small')).to_contain_text("429")
    page.click("#save-songs")
    expect(page.locator("#start-game")).to_be_enabled()
    for again in (False, True):
        if again:
            page.reload()
            page.click("#open-room")
            page.check("input[name=game][value=music-year]")
        expect(page.locator("#start-game")).to_be_enabled()
        expect(page.locator(".setup-summary")).to_contain_text("5 tracks")
        expect(page.locator("iframe")).to_have_count(0)
        page.click("#choose-category")
        expect(page.locator('[data-category="all"] small')).to_contain_text("429")
        page.keyboard.press("Escape")
        page.click("#tool-sound")
        expect(page.locator("#yt-standard")).to_be_visible()
        if not again:
            expect(page.locator("#yt-standard")).to_be_checked()
            page.uncheck("#yt-standard")
        else:
            expect(page.locator("#yt-standard")).not_to_be_checked()
        page.click("#sound-done")
    page.click("#edit-songs")
    page.click("[data-mix=custom]")
    page.locator(".check-video").first.click()
    expect(page.locator(".video-check iframe")).to_have_count(1)
    assert page.locator(".video-check iframe").evaluate("f => new URL(f.src).hostname") == "www.youtube-nocookie.com"
    page.locator(".video-check button").click()
    print("PASS  Standard by default, privacy-enhanced choice survives reload and controls previews")
    page.close()
    print("PASS  Built-in playback hydrates to 428, merges one private credit to 429 and restores without autoplay")


def custom_reload(browser, base):
    """Remembering a custom-only selection stays isolated after reload and never mixes in built-in tracks."""
    page = browser.new_page()
    page.set_default_timeout(7500)
    page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(base + "/") else r.abort())
    page.add_init_script(WATCH_POLICY + PLAYER + "window.AudioContext = undefined;")
    page.goto(base + "/host/?demo=1&bots=3")
    page.click("#open-room")
    page.check("input[name=game][value=music-year]")
    page.click("#edit-songs")
    page.click("[data-mix=custom]")
    page.fill("textarea", "\n".join(
        f"199{i} https://youtu.be/customvid0{i}?t=11 Band {i} - Custom Track {i}" for i in range(1, 4)))
    page.click("#add-songs")
    page.click("#keep-songs")
    expect(page.locator("#save-songs")).to_have_text("Use 3 tracks")
    page.click("#save-songs")
    expect(page.locator(".setup-summary")).to_contain_text("3 tracks")

    page.reload()
    page.click("#open-room")
    page.check("input[name=game][value=music-year]")
    expect(page.locator(".setup-summary")).to_contain_text("3 tracks")
    expect(page.locator("#choose-category")).to_have_count(0)
    page.click("#edit-songs")
    expect(page.locator("[data-mix=custom]")).to_have_attribute("aria-pressed", "true")
    expect(page.locator(".song-row")).to_have_count(3)
    expect(page.locator("#save-songs")).to_have_text("Use 3 tracks")
    page.click(".song-setup header button")

    page.evaluate("window.__demo.setSpeed(4)")
    page.click("#start-game")
    page.wait_for_selector(".room[data-phase=identify]")
    page.evaluate("window.__demo.setSpeed(0)")
    items = page.evaluate("window.__demo.state().mode.items")
    assert len(items) == 3 and all(item["videoId"].startswith("customvid0") for item in items), items
    page.close()
    print("PASS  Custom-only remembered library stays isolated after reload without mixing in built-in tracks")


def lobby_dj_tab(browser, base):
    """Checking DJ tab on the host Music setup opens /host/dj/ in a new tab and toggles back cleanly."""
    context = browser.new_context(viewport={"width": 1280, "height": 720}, service_workers="block")
    context.route("**/*", lambda r: r.continue_() if r.request.url.startswith(base + "/") else r.abort())
    context.add_init_script(WATCH_POLICY + PLAYER + "window.AudioContext = undefined;")
    page = context.new_page()
    page.set_default_timeout(7500)
    watch = Watch(page, "lobby DJ host")
    page.goto(base + "/host/?demo=1&bots=3")
    page.click("#open-room")
    page.check("input[name=game][value=music-year]")
    expect(page.locator("#toggle-dj")).to_be_visible()
    expect(page.locator("#toggle-dj")).not_to_be_checked()
    overflow = page.evaluate("""() => {
      const bounds = document.querySelector('.room-main').getBoundingClientRect();
      return [...document.querySelectorAll('.lobby .setup button, .lobby .setup label, .lobby .qr')]
        .filter(el => el.getBoundingClientRect().bottom > bounds.bottom + 1
          || el.getBoundingClientRect().right > bounds.right + 1 || el.getBoundingClientRect().top < bounds.top - 1)
        .map(el => el.innerText || el.id || el.tagName);
    }""")
    assert not overflow, overflow
    with page.expect_popup() as popup:
        page.check("#toggle-dj")
    dj = popup.value
    dj_watch = Watch(dj, "lobby DJ tab")
    expect(page.locator("#toggle-dj")).to_be_checked()
    expect(page.locator("#start-game")).to_have_text("Connect DJ")
    dj.click("#dj-connect")
    expect(page.locator("#start-game")).to_have_text("Start Music")
    expect(page.locator(".setup-summary")).to_contain_text("DJ player ready")
    page.uncheck("#toggle-dj")
    expect(page.locator("#toggle-dj")).not_to_be_checked()
    expect(page.locator(".setup-summary")).to_contain_text("TV player")
    page.check("#toggle-dj")
    expect(page.locator("#toggle-dj")).to_be_checked()
    expect(page.locator(".setup-summary")).to_contain_text("DJ player ready")
    page.evaluate("window.__demo.setSpeed(4)")
    page.click("#start-game")
    page.wait_for_selector(".room[data-phase=identify]")
    page.evaluate("window.__demo.setSpeed(0)")
    expect(page.locator("iframe")).to_have_count(0)
    expect(dj.locator("iframe")).to_have_count(1)
    expect(page.locator(".song-clue")).to_contain_text("Listen closely")
    watch.check()
    dj_watch.check()
    context.close()
    print("PASS  Lobby DJ tab checkbox opens /host/dj/ in a new tab, toggles cleanly and runs blind rounds")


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
                pending_dj(browser, base)
                host_round(browser, base)
                host_round(browser, base, mixed=True)
                editor_sources(browser, base)
                custom_reload(browser, base)
                lobby_dj_tab(browser, base)
                phone_host(browser, base, (390, 844))
            finally:
                browser.close()
    finally:
        process.terminate()
        process.wait()


if __name__ == "__main__":
    main()
