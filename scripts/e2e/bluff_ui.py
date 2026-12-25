# /// script
# requires-python = ">=3.8"
# dependencies = ["playwright"]
# ///
"""Exercise both bluff screens with nine or ten bots, including host removal.

Run with uv run scripts/e2e/bluff_ui.py --built after building the site.
The test uses the real packs in this checkout. It does not use a public relay.
"""

import argparse
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

from ui_smoke import HOST_SIZES, PHONE_SIZES, Run, start_server


def host(browser, base, out):
    run = Run(browser, base, out, "host-bluff", HOST_SIZES)
    page = run.page
    run.open("/host/?demo=1&bots=10&seed=29&names=long&speed=3")
    page.click("#open-room")
    page.check("input[name=game][value=bluff]")
    page.check("input[name=length][value=short]")
    run.expect("Hogwash" in run.text(".games"), "the family game needs its family title")
    run.expect("2 prompts" in run.text(".length"), "the short bluff game has two prompts")
    page.wait_for_function("() => document.querySelectorAll('.seat[data-seat]').length === 10")
    run.shot("lobby", ".room")
    page.click("#start-game")
    for phase in ("intro", "reading", "write", "review", "pick", "lies", "reveal", "scores"):
        run.see(".room[data-phase=%s]" % phase)
        page.evaluate("window.__demo.setSpeed(0)")
        run.shot(phase, ".room")
        if phase == "review":
            run.expect(page.locator(".remove-answer").count() == 11, "ten lies and the truth must fit")
            page.click("#tool-pause")
            run.see(".cover .bluff-options")
            run.shot("moderate", ".cover")
            row = page.locator(".cover .bluff-options li").filter(has_text="involving 1 ducks")
            row.locator(".remove-answer").click()
            run.expect(row.count() == 0, "the removed lie must disappear")
            page.click("#resume-game")
        if phase == "pick":
            run.expect("involving 1 ducks" not in run.text(".bluff-options"), "the removed lie cannot be picked")
        if phase == "reveal":
            run.expect(run.text(".bluff-solution") != "", "the reveal must show the truth")
        page.evaluate("window.__demo.setSpeed(3)")
    page.evaluate("window.__demo.setSpeed(40)")
    run.see(".room[data-stage=final]")
    page.evaluate("window.__demo.setSpeed(1)")
    run.shot("final", ".room")
    page.check("input[name=game][value=rapid-fire]")
    page.click("#play-again")
    run.see(".room[data-mode=rapid-fire]")
    run.close()


def phone(browser, base, out):
    run = Run(browser, base, out, "phone-bluff", PHONE_SIZES, mobile=True)
    page = run.page
    run.open("/?demo=1&mode=bluff&room=BLFF&bots=9&seed=19&speed=3")
    page.fill("#name", "Cleo")
    page.click("#join")
    page.click("#lead-start")
    run.see("#lie")
    page.evaluate("window.__demo.setSpeed(1)")
    lie = "<em>my lie</em>"
    page.fill("#lie", lie)
    page.get_by_text("Draft saved", exact=False).wait_for()
    run.shot("write", ".controller")
    page.click("#lead-pause")
    page.click("#lead-resume")
    run.expect(page.input_value("#lie") == lie, "the draft must survive a pause")
    page.click("#send-lie")
    run.see(".phone-bluff bdi")
    run.expect(run.text(".phone-bluff bdi") == lie, "a lie must display as plain text")
    page.evaluate("window.__demo.setSpeed(3)")
    run.see(".controller[data-phase=review]")
    run.shot("review", ".controller")
    run.see(".controller[data-phase=pick]")
    page.evaluate("window.__demo.setSpeed(1)")
    run.expect(lie not in run.text(".pick-list"), "a player cannot vote for their own lie")
    run.expect(page.locator(".bluff-option").count() == 10, "nine other lies and the truth must fit")
    page.locator(".bluff-option").first.click()
    page.check("#double")
    run.shot("double", ".controller")
    page.click("#send-pick")
    page.get_by_text("Pick locked in").wait_for()
    run.shot("locked", ".controller")
    page.evaluate("window.__demo.setSpeed(5)")
    run.see(".controller[data-phase=lies]")
    run.see(".controller[data-phase=reveal]")
    page.evaluate("window.__demo.setSpeed(1)")
    run.shot("reveal", ".controller")
    run.close()


def main():
    parser = argparse.ArgumentParser(description="Test the bluff screens.")
    parser.add_argument("--built", action="store_true")
    parser.add_argument("--only", choices=["host", "phone"])
    args = parser.parse_args()
    out = Path(tempfile.mkdtemp(prefix="bluff-ui-"))
    print("Screenshots in %s" % out, flush=True)
    process, base = start_server(args.built)
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            try:
                for part in (host, phone):
                    if args.only is None or args.only == part.__name__:
                        part(browser, base, out)
                        print("PASS %s" % part.__name__, flush=True)
            finally:
                browser.close()
    finally:
        process.terminate()
        process.wait()


if __name__ == "__main__":
    main()
