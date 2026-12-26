# /// script
# requires-python = ">=3.9"
# dependencies = ["playwright"]
# ///
"""Check Party Line welcomes and randomly selected backing beats in a muted bot room."""

import argparse
from playwright.sync_api import sync_playwright
from quick_play import REPORT_POLICY
from ui_smoke import start_server


def check(browser, base):
    page = browser.new_page(viewport={"width": 1280, "height": 720})
    page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(base + "/") else r.abort())
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.add_init_script(REPORT_POLICY + """
      window.beats = [];
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = async function () {
        this.muted = true;
        await play.call(this);
        if (this.loop) beats.push(this.src);
      };
    """)
    page.goto(base + "/host/?demo=1&bots=3&seed=25")
    page.click("#open-room")
    page.wait_for_selector(".seat[data-seat=bot-2]")
    page.click("#choose-mix")
    page.click("#lineup-clear")
    for mode in ("rapid-fire", "bluff"):
        page.click(f'.setup-card[value="{mode}"]')
    previous = None
    for start in ("#start-game", "#play-again"):
        page.evaluate("speech.length = beats.length = 0")
        page.click(start)
        page.wait_for_selector(".room[data-phase=intro]")
        page.wait_for_function("() => document.querySelector('.event-caption')?.textContent.includes('Party Line')",
                               timeout=3700)
        line = page.inner_text(".event-caption")
        page.wait_for_function("() => beats.length && speech.some(c => c.phase === 'intro' && c.end)", timeout=4200)
        clips, beats = page.evaluate("() => [speech.filter(c => c.phase === 'intro'), beats]")
        assert len(clips) == 1 and len(beats) == 1, (clips, beats)
        clip = clips[0]
        assert clip["end"] - clip["start"] >= clip["ms"] - 130, clip
        assert not previous or (line != previous[0] and beats[0] != previous[1]), (previous, line, beats)
        previous = line, beats[0]
        print("PASS", line, beats[0].split("/")[-1], flush=True)
        page.wait_for_selector(".room[data-phase=reading]")
        page.get_by_role("button", name="End show", exact=True).click()
        page.get_by_role("button", name="Really end?", exact=True).click()
        page.wait_for_selector(".room[data-stage=final]")
    assert not errors, errors
    page.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--built", action="store_true")
    server, base = start_server(parser.parse_args().built)
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True, args=["--mute-audio"])
            try:
                check(browser, base)
            finally:
                browser.close()
    finally:
        server.terminate()
        server.wait()
