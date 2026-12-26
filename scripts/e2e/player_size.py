# /// script
# requires-python = ">=3.9"
# dependencies = ["playwright"]
# ///
"""Check the host's player size slider in a silent demo with a synthetic iframe.

    uv run --offline scripts/e2e/player_size.py [--built]
"""

import argparse

from playwright.sync_api import expect, sync_playwright

from ui_smoke import SETTLE, WATCH_POLICY, Watch, start_server
from youtube_smoke import PLAYER


# PLAYER records iframe URLs without navigating and only simulates playback.
FIXTURE = WATCH_POLICY + PLAYER + """
window.AudioContext = undefined;
HTMLMediaElement.prototype.play = async () => {};
localStorage.setItem("studio.auto-music", "off");
const report = YT.Player.prototype.state;
YT.Player.prototype.state = function (state) {
  this.lastState = state;
  report.call(this, state);
};
"""


def check_size(page, percent):
    """Check both the reserved space and the actual visible iframe in viewport pixels."""
    page.evaluate(SETTLE)
    viewport = page.viewport_size
    width = min(240, max(200, viewport["width"] / 8)) * percent / 100
    height = 200 * percent / 100
    for selector in [".music-dock", ".music-dock iframe"]:
        element = page.locator(selector)
        expect(element).to_be_in_viewport(ratio=1)
        actual = element.evaluate("""element => {
          const box = element.getBoundingClientRect();
          return [box.width, box.height, innerWidth - box.right, innerHeight - box.bottom];
        }""")
        expected = (width, height, 12, 12)
        assert all(abs(a - b) < 1 for a, b in zip(actual, expected)), (selector, percent, actual, expected)
    assert page.evaluate("fakePlayer.lastState === 1 && fakePlayer.loads.length === 1")


def run(browser, base):
    page = browser.new_page(viewport={"width": 1920, "height": 1080}, service_workers="block")
    page.set_default_timeout(5000)
    page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(base + "/") else route.abort())
    page.add_init_script(FIXTURE)
    watch = Watch(page, "player size")
    slider = page.locator("#player-size")
    frame = page.locator(".music-dock iframe")

    def open_controls(percent, reload=False):
        if reload:
            watch.check()
            page.reload()
            expect(page.locator("#continue-room")).to_be_visible()
        page.click("#open-room")
        page.click("#tool-sound")
        page.click(".sound-panel summary")
        expect(slider).to_be_visible()
        expect(slider).to_have_value(str(percent))
        expect(frame).to_have_count(0)

    def play():
        page.fill(".sound-panel form input", "sample00007")
        page.click(".sound-panel form button[type=submit]")
        page.wait_for_function("window.fakePlayer?.lastState === 1")
        assert page.evaluate("fakePlayer.id") == "sample00007"

    def saved(percent):
        expect(slider).to_have_value(str(percent))
        expect(slider).to_have_attribute("aria-valuetext", f"{percent}%" if percent else "0%, off")
        expect(page.locator('output[for="player-size"]')).to_have_text(f"{percent}%")
        assert page.evaluate("localStorage.getItem('studio.player-size')") == str(percent)

    page.goto(base + "/host/?demo=1&bots=0")
    open_controls(100)
    expect(slider).to_have_accessible_name("Player size")
    for attribute, value in [("type", "range"), ("min", "0"), ("max", "100")]:
        expect(slider).to_have_attribute(attribute, value)
    play()
    check_size(page, 100)
    slider.fill("50")
    saved(50)
    for width, height in [(1920, 1080), (1760, 990), (1280, 720)]:
        page.set_viewport_size({"width": width, "height": height})
        check_size(page, 50)
    print("PASS  Default and half size stay anchored across host widths")

    open_controls(50, reload=True)
    play()
    check_size(page, 50)
    slider.fill("25")
    saved(25)
    check_size(page, 25)
    slider.press("Home")
    saved(0)
    expect(frame).to_have_count(0)
    expect(page.locator(".music-dock")).to_be_hidden()
    assert page.evaluate("window.fakePlayer === null && !document.body.classList.contains('has-video')")
    open_controls(0, reload=True)
    page.click(".sound-panel form button[type=submit]")
    expect(page.locator("#sound-status")).to_contain_text("TV player off")
    expect(frame).to_have_count(0)
    slider.press("ArrowRight")
    saved(1)
    expect(frame).to_have_count(0)
    play()
    check_size(page, 1)
    slider.press("End")
    saved(100)
    check_size(page, 100)
    slider.press("Home")
    page.click("#sound-done")
    page.goto(base + "/host/?demo=1&bots=3&speed=1")
    page.click("#open-room")
    page.check("input[name=game][value=music-year]")
    page.click("#edit-songs")
    page.click("[data-mix=custom]")
    page.fill(".song-setup textarea", "\n".join(
        f"199{i} https://youtu.be/fakevideo0{i}?t=23 Band {i} - Title {i}" for i in range(6)))
    page.click("#add-songs")
    page.click("#save-songs")
    page.click("#start-game")
    expect(page.locator(".room")).to_have_attribute("data-stage", "lobby")
    expect(page.locator("#sound-status")).to_contain_text("TV player off")
    expect(slider).to_be_visible()
    expect(frame).to_have_count(0)
    slider.fill("50")
    page.click("#sound-done")
    page.click("#start-game")
    page.evaluate("__demo.setSpeed(4)")
    page.wait_for_selector(".room[data-phase=reading]")
    page.evaluate("__demo.setSpeed(0)")
    page.wait_for_function("window.fakePlayer?.lastState === 1")
    page.click("#tool-sound")
    slider.fill("0")
    expect(frame).to_have_count(0)
    assert page.evaluate("__demo.state().mode.data.index === 0 && __demo.state().mode.data.reserves.length === 1")
    # Discard a second player before onReady fires, then use the same song immediately.
    page.evaluate("window.deferReady = true")
    slider.fill("50")
    expect(frame).to_have_count(1)
    assert page.evaluate("fakePlayer.loads.length === 0")
    slider.fill("0")
    expect(frame).to_have_count(0)
    assert page.evaluate("window.fakePlayer === null")
    page.evaluate("window.deferReady = false")
    slider.fill("50")
    page.wait_for_function("window.fakePlayer?.lastState === 1")
    page.evaluate("window.lateReady()")
    expect(frame).to_have_count(1)
    assert page.evaluate("__demo.state().mode.data.index === 0 && __demo.state().mode.data.reserves.length === 1")
    check_size(page, 50)
    watch.check()
    page.close()
    print("PASS  Turning off a running or opening player does not consume reserve songs")
    print("PASS  Reload, live adjustment, stop at zero and manual restart")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--built", action="store_true", help="use the existing build")
    process, base = start_server(parser.parse_args().built)
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True, args=["--mute-audio"])
            try:
                run(browser, base)
            finally:
                browser.close()
    finally:
        process.terminate()
        process.wait()


if __name__ == "__main__":
    main()
