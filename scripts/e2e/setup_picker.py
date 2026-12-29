# /// script
# requires-python = ">=3.9"
# dependencies = ["playwright", "pillow", "zxing-cpp"]
# ///
"""Exercise the TV and lead picker together without leaving the local hub."""

import argparse
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from five_game import Party
from session_e2e import server


def check_setup(party, out, folder):
    host, lead = party.host, party.lead
    host.emulate_media(reduced_motion="reduce")
    lead.emulate_media(reduced_motion="reduce")
    party.join()

    def snap(page, name):
        if out:
            out.mkdir(exist_ok=True, parents=True)
            page.screenshot(path=str(out / (name + ".png")), full_page=True)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), name

    assert host.locator(".setup-picker svg").count() == 5
    assert not host.evaluate("""document.querySelectorAll('.setup-art').length === 0 ||
        [...document.querySelectorAll('.setup-art')].some(el => el.getAnimations({subtree:true}).length)""")
    for length in ("25", "30"):
        party.choose("length", length)
        expect(host.locator(".setup-summary")).to_contain_text(length + " questions")
    party.choose("selected", "music-year")
    expect(host.locator("#start-game")).to_be_enabled()
    expect(lead.locator("#lead-start")).to_be_enabled()
    expect(lead.locator(".setup-summary")).to_contain_text("TV player")
    expect(host.locator("iframe")).to_have_count(0)
    party.add_audio(folder)
    expect(lead.locator(".setup-summary")).to_contain_text("Host audio")
    party.choose("guessMode", "both")
    for length in ("25", "30", "20"):
        party.choose("targetCount", length)
        expect(host.locator(f'input[name=targetCount][value="{length}"]')).to_be_checked()
    host.wait_for_selector('input[name="guess-mode"][value=both]:checked', state="attached")
    host.wait_for_selector('input[name=targetCount][value="20"]:checked', state="attached")
    for width, height in [(1920, 1080), (1366, 768), (1280, 720), (1024, 720)]:
        host.set_viewport_size({"width": width, "height": height})
        host.wait_for_timeout(120)
        snap(host, "music-tv-%d" % width)
        overflow = host.evaluate("""() => {
          const bounds = document.querySelector('.room-main').getBoundingClientRect();
          return [...document.querySelectorAll('.lobby .setup button, .lobby .setup label, .lobby .qr')]
            .filter(el => el.getBoundingClientRect().bottom > bounds.bottom + 1
              || el.getBoundingClientRect().right > bounds.right + 1 || el.getBoundingClientRect().top < bounds.top - 1)
            .map(el => el.innerText || el.id || el.tagName);
        }""")
        if width >= 1280:
            assert not overflow, (width, overflow)

    host.set_viewport_size({"width": 1280, "height": 720})
    host.click("#choose-category")
    host.click('[data-group="1"]')
    expect(host.locator("[data-category=alternative] small")).to_have_text("5 songs")
    snap(host, "genres-tv")
    host.keyboard.press("Escape")
    expect(host.locator("#choose-category")).to_be_focused()
    for width in (320, 390):
        lead.set_viewport_size({"width": width, "height": 740})
        snap(lead, f"music-phone-{width}")
        lead.click("#choose-category")
        lead.click('[data-group="1"]')
        expect(lead.locator(".music-categories .btn")).to_have_count(10)
        snap(lead, f"genres-phone-{width}")
        lead.click("[data-category=alternative]")
        expect(host.locator("#choose-category")).to_contain_text("Alternative")
    host.click("#choose-category")
    host.click('[data-group="2"]')
    host.click("[data-category=era-1990]")
    expect(lead.locator("button[name=difficulty][value=easy]")).to_be_disabled()
    expect(host.locator("input[name=difficulty][value=hard]")).to_be_checked()
    # Catalog matches can be kept for the room even after clearing play history.
    host.evaluate("""() => localStorage.setItem("studio.song-history.v1", JSON.stringify(["example"]))""")
    host.click("#edit-songs")
    expect(lead.locator("#lead-start")).to_be_disabled()
    assert host.evaluate("localStorage.getItem('studio.song-picks.v1')")
    host.click("#forget-songs")
    expect(host.locator(".song-setup [role=status]")).to_contain_text("play history cleared")
    assert host.evaluate("localStorage.getItem('studio.song-history.v1')") is None
    host.click('.song-setup [data-group="0"]')
    host.click(".song-setup [data-category=rock]")
    expect(host.locator(".song-setup .mix-info")).to_contain_text("20 matching tracks")
    snap(host, "editor")
    host.click("#save-songs")
    expect(lead.locator("#choose-category")).to_contain_text("Classic Rock")
    for key in ("picks", "history", "library"):
        assert host.evaluate("k => localStorage.getItem(k)", f"studio.song-{key}.v1") is None
    expect(lead.locator("button[name=difficulty][value=easy]")).to_be_enabled()
    host.click("#choose-mix")
    host.click("#lineup-all")
    expect(lead.locator(".setup-card[aria-pressed=true]")).to_have_count(5)
    for total in ("25", "30"):
        party.choose("mixTotal", total)
        expect(host.locator(".setup-summary")).to_contain_text(total + " questions")
        expect(host.locator("input[name=cycles]:checked")).to_have_count(0)
    party.choose("cycles", "2")
    expect(host.locator(".setup-summary")).to_contain_text("10 questions")
    host.click("#mix-options")
    host.check("input[name=decoy-mode][value=room]")
    snap(host, "mix-options")
    host.keyboard.press("Escape")
    expect(host.locator("#start-game")).to_be_disabled()
    expect(lead.locator("#lead-start")).to_be_disabled()
    lead.click("#mix-options")
    party.choose("decoyMode", "blend")
    lead.click(".picker-dialog header button")
    expect(host.locator("#start-game")).to_be_enabled()
    snap(host, "mix-tv")
    snap(lead, "mix-phone")
    # Confirm the lead has received the intended starting screen between
    # bursts. Start alone can also be enabled for an earlier One game reply.
    mix_ready = lead.locator('.setup[data-setup="mix"][aria-busy="false"] #lead-start')
    expect(mix_ready).to_be_enabled()
    # The last settings snapshot still contains all five games. No response
    # can arrive mid-task while the lead clears and switches away and back.
    lead.evaluate("""async () => {
      for (const key of ["#lineup-clear", "#choose-one", "#choose-mix", "bluff", "music-year", "draw"]) {
        document.querySelector(key.startsWith("#") ? key : '.setup-card[value="' + key + '"]').click();
        await Promise.resolve();
      }
    }""")
    expect(host.locator('.setup-card[value="bluff"] em')).to_have_text("1")
    expect(host.locator('.setup-card[value="music-year"] em')).to_have_text("2")
    expect(host.locator('.setup-card[value="draw"] em')).to_have_text("3")
    expect(mix_ready).to_be_enabled()
    lead.click("#lineup-clear")
    expect(host.locator("#start-game")).to_be_disabled()
    lead.click("#choose-one")
    expect(host.locator("#choose-one")).to_have_attribute("aria-pressed", "true")
    expect(lead.locator('.setup[aria-busy="false"] #choose-one[aria-pressed="true"]')).to_be_enabled()
    # Deliberately give Preact a microtask between clicks, without allowing
    # even one host response to arrive before the next tap.
    lead.evaluate("""async () => {
      for (const key of ["#choose-mix", "bluff", "music-year", "draw"]) {
        document.querySelector(key.startsWith("#") ? key : '.setup-card[value="' + key + '"]').click();
        await Promise.resolve();
      }
    }""")
    expect(host.locator('.setup-card[value="bluff"] em')).to_have_text("1")
    expect(host.locator('.setup-card[value="music-year"] em')).to_have_text("2")
    expect(host.locator('.setup-card[value="draw"] em')).to_have_text("3")
    expect(mix_ready).to_be_enabled()
    lead.evaluate("""async () => {
      for (const key of ["#lineup-all", "#lineup-clear", "draw", "bluff", "draw", "rapid-fire"]) {
        document.querySelector(key.startsWith("#") ? key : '.setup-card[value="' + key + '"]').click();
        await Promise.resolve();
      }
    }""")
    expect(host.locator(".setup-card[aria-pressed=true]")).to_have_count(2)
    expect(host.locator('.setup-card[value="bluff"] em')).to_have_text("1")
    expect(host.locator('.setup-card[value="rapid-fire"] em')).to_have_text("2")
    expect(lead.locator("#lead-start")).to_be_enabled()
    expect(lead.locator(".setup-card[aria-pressed=true]")).to_have_count(2)
    host.click("#lineup-all")
    expect(lead.locator(".setup-card[aria-pressed=true]")).to_have_count(5)
    print("PASS  Fast lead taps, order, clear and host takeover")
    # A remote Clear closes an obsolete options panel on the other device.
    lead.click("#mix-options")
    host.click("#lineup-clear")
    expect(lead.locator(".picker-dialog")).to_have_count(0)
    expect(lead.locator("#lineup-clear")).to_be_disabled()
    host.click("#choose-one")
    host.check("input[name=game][value=music-year]")
    host.click("#tool-sound")
    host.locator("#player-size").fill("0")
    host.click("#sound-done")
    host.click("#edit-songs")
    host.click("[data-mix=custom]")
    host.fill(".song-setup textarea", "\n".join(
        f"199{i} https://youtu.be/fakevideo0{i} Band {i} - Title {i}" for i in range(6)))
    host.click("#add-songs")
    host.click("#save-songs")
    expect(lead.locator(".setup-summary")).to_contain_text("Ask the host to turn on the TV player.")
    expect(lead.locator("#lead-start")).to_be_disabled()
    host.click("#start-game")
    host.locator("#player-size").fill("50")
    host.click("#sound-done")
    expect(lead.locator("#lead-start")).to_be_enabled()
    expect(lead.locator(".setup-summary")).to_contain_text("TV player")
    assert not any(text in lead.inner_text("#app") for text in ("Band 0", "fakevideo", "Title 1"))
    host.click("#use-catalog")
    expect(host.locator(".setup-summary")).to_contain_text("Host audio")
    print("PASS  Remote Clear and TV availability on lead without revealing the playlist")
    party.check()
    print("PASS  TV, lead, music categories, focus return, counts, difficulty, playback editor and Mix eligibility")


def check_restore(party):
    host = party.host
    # A private audio lineup must recover the room without replaying missing
    # files or offering a text-only round after the local Files are gone.
    host.click("#start-game")
    host.wait_for_selector(".room[data-mode=music-year]")
    party.phase("identify", True)
    party.playing_song()
    host.reload()
    host.click("#continue-room")
    host.click("#resume-game")
    host.wait_for_selector(".room[data-stage=lobby]")
    expect(host.locator("#start-game")).to_be_enabled()
    expect(party.lead.locator(".setup-summary")).to_contain_text("TV player", timeout=17000)
    expect(host.locator("iframe")).to_have_count(0)
    print("PASS  Lost files return to the lobby with built-in choices and no autoplay")

    # Use games whose current round can be retained to check mid-game resume.
    host.check("input[name=game][value=rapid-fire]")
    host.check("input[name=length][value=short]")
    host.click("#choose-mix")
    if host.is_enabled("#lineup-clear"):
        host.click("#lineup-clear")
    for game in ("rapid-fire", "bluff"):
        host.click(f"button[name=lineup][value={game}]")
    host.check('input[name=cycles][value="3"]')
    host.click("#start-game")
    host.wait_for_selector(".room[data-mode=rapid-fire]")
    host.click("#tool-pause")
    host.wait_for_selector("#resume-game")
    host.wait_for_timeout(800)
    host.reload()
    host.click("#continue-room")
    host.wait_for_selector("#resume-game")
    expect(host.locator("#resume-game")).to_be_focused()
    saved = host.evaluate("JSON.parse(localStorage.getItem('studio.host.v1'))")
    assert [saved[k] for k in ("selected","lineup","cycles","length")] == ["mix","rapid-fire,bluff",3,"short"]
    host.keyboard.press("Enter")
    expect(host.locator(".room-title h1")).to_be_focused()
    host.get_by_role("button", name="End show", exact=True).click()
    host.get_by_role("button", name="Really end?", exact=True).click()
    expect(host.locator("#choose-mix")).to_have_attribute("aria-pressed","true")
    expect(host.locator("#play-again")).to_have_text("Play again")
    expect(host.locator('input[name=cycles][value="3"]')).to_be_checked()
    expect(party.lead.locator("#choose-mix")).to_have_attribute("aria-pressed","true",timeout=17000)
    party.check()
    print("PASS  Reload and continue a Mix with the same lineup, replay, keyboard focus and single-game length")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--shots", type=Path)
    parser.add_argument("--webkit-phones", action="store_true")
    parser.add_argument("--built", action="store_true")
    args = parser.parse_args()
    args.relay = False
    with server(args) as url, sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--mute-audio"])
        phones = p.webkit.launch(headless=True) if args.webkit_phones else None
        try:
            party = Party(browser, url.split("test/")[0], None, phones)
            with TemporaryDirectory(prefix="trivia-wavs-") as folder:
                check_setup(party, args.shots, Path(folder))
                check_restore(party)
        finally:
            if phones:
                phones.close()
            browser.close()


if __name__ == "__main__":
    main()
