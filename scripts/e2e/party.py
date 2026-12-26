# /// script
# requires-python = ">=3.8"
# dependencies = ["playwright", "pillow", "zxing-cpp"]
# ///
"""Play a short Hogwash game and switch to Rapid Fire with three phones.

Run uv run scripts/e2e/party.py for the local hub. Use --site for a live relay room.
"""

import argparse
import io
import tempfile
from contextlib import nullcontext
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import zxingcpp
from PIL import Image
from playwright.sync_api import sync_playwright

from quick_play import REPORT_POLICY
from session_e2e import server


def play(browser, base, out, local):
    errors = []

    def tab(phone=False):
        page = browser.new_page(viewport={"width": 390, "height": 844} if phone else {"width": 1280, "height": 720},
                                is_mobile=phone, has_touch=phone)
        page.add_init_script(REPORT_POLICY)
        page.add_init_script("""
          window.Audio = class extends Audio {
            constructor() { super(); this.muted = true; window.theme = this; }
          };
        """)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
        return page

    host = tab()
    phones = [tab(True) for _ in range(3)]

    def shot(page, name):
        page.screenshot(path=str(out / (name + ".png")))

    def phase(name):
        host.wait_for_selector('.room[data-phase="%s"]' % name, timeout=45000)
        print(name, flush=True)
        if errors:
            raise AssertionError(errors)

    try:
        host.goto(base + "host/" + ("?hub=1" if local else ""))
        host.click("#open-room")
        code = host.inner_text(".lobby-code").strip()
        qr = zxingcpp.read_barcode(Image.open(io.BytesIO(host.locator(".qr").screenshot())))
        assert qr and qr.text.startswith(base + "?") and parse_qs(urlsplit(qr.text).query)["room"] == [code]
        print("QR matched the displayed room.", flush=True)
        host.click("#tool-sound")
        host.fill("#music-level", "20")
        host.fill("#voice-level", "48")
        host.click("#play-theme")
        host.wait_for_function("() => theme.currentTime > 0 && theme.muted && theme.volume === 0.2")
        host.click("#sound-done")
        for page, name, avatar in zip(phones, ["Ann", "Ben", "Cal"], ["crown", "bolt", "star"]):
            page.goto(qr.text)
            page.fill("#name", name)
            page.click('[data-avatar="%s"]' % avatar)
            page.click("#join")
            page.wait_for_selector('.controller[data-stage="lobby"]')
        host.check("input[name=game][value=bluff]")
        host.check("input[name=length][value=short]")
        shot(host, "lobby")
        host.click("#start-game")
        # Greetings and score reactions are optional. Count the actual prompt and reveal clips.
        spoken = "() => speech.filter(c => c.end && ['reading', 'reveal'].includes(c.phase)).length"
        host.wait_for_function("() => speech.length && theme.volume < 0.06")
        for number in (1, 2):
            phase("write")
            host.wait_for_function("() => theme.volume === 0.2")
            assert host.evaluate(spoken) == 3 * number - 2
            lies = ["a tin of pears", "blue boots", "a flying piano"]
            for page, lie in zip(phones, lies):
                page.fill("#lie", lie)
                page.click("#send-lie")
            phase("pick")
            shot(host, "bluffs")
            assert host.locator(".bluff-options li").count() == 6
            for index, page in enumerate(phones):
                page.wait_for_selector(".bluff-option")
                assert page.locator(".bluff-option").count() == 5
                assert lies[index] not in page.inner_text(".pick-list")
                page.locator(".bluff-option").filter(has_text=lies[(index + 1) % 3]).click()
                if index == 0:
                    page.check("#double")
                    shot(page, "phone-pick")
                page.click("#send-pick")
            phase("lies")
            phase("reveal")
            shot(host, "reveal")
            phase("scores")
            assert host.evaluate(spoken) == 3 * number
        host.wait_for_selector('.room[data-stage="final"]')
        for page in phones:
            page.wait_for_selector('.controller[data-stage="final"]')
        host.click('[data-step="1"]')
        host.check("input[name=game][value=rapid-fire]")
        host.click("#play-again")
        phase("input")
        for page in phones:
            page.click("button.answer[data-option='1']")
            assert page.evaluate("() => speech.length + effectsPlayed.length") == 0
        phase("reveal")
        assert host.evaluate(spoken) >= 7
        print("PASS: two voiced prompts, final scores and a voiced Rapid Fire question.", flush=True)
    except Exception:
        for index, page in enumerate([host] + phones):
            shot(page, "failure-%d" % index)
            print(page.locator("body").inner_text()[:350].encode("ascii", "replace"))
        print(errors)
        raise


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site")
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    args.built = True
    args.relay = bool(args.site)
    folder = args.out or Path(tempfile.mkdtemp(prefix="studio-party-"))
    folder.mkdir(exist_ok=True, parents=True)
    print(folder, flush=True)
    with nullcontext(args.site) if args.site else server(args) as url:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True, args=["--mute-audio"])
            try:
                play(browser, url.rstrip("/") + "/" if args.site else url.split("test/")[0], folder, not args.site)
            finally:
                browser.close()
