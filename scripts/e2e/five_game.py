# /// script
# requires-python = ">=3.8"
# dependencies = ["playwright", "pillow", "zxing-cpp"]
# ///
"""Play each game through one real host, its QR code and three isolated phones.

uv run scripts/e2e/five_game.py
uv run scripts/e2e/five_game.py --built --game music-year --game draw
uv run scripts/e2e/five_game.py --game draw --webkit-phones

Only the local hub is allowed. Chromium stays headless and muted. Web Audio
also goes through a zero gain node. Music uses silent WAV files with catalog credits.
"""

import argparse
import base64
import io
import json
import time
import wave
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import zxingcpp
from PIL import Image
from playwright.sync_api import sync_playwright

from quick_play import AVATARS, NAMES, REPORT_POLICY
from session_e2e import ROOT, server

GAMES = ("rapid-fire", "bluff", "music-year", "draw", "open-book")
PACKS = ROOT / "site" / "content" / "packs"


def silent_wav():
    """Enough unsigned 8-bit PCM silence for reading and both voting windows."""
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as stream:
        stream.setparams((1, 1, 8000, 0, "NONE", "unused"))
        stream.writeframes(bytes([128]) * (45 * 8000))
    return buffer.getvalue()


def music_files(folder=False):
    """Use the catalog's own credit format. Cover 20 classic rock and five 1990s alternative tracks."""
    songs = json.loads((PACKS / "music-year.json").read_text(encoding="utf-8"))
    numbers = (1, 2, 7, 9, 27)
    if folder:
        numbers += (34, 35, *range(61, 74), 14, 79, 80, 121, 122)
    ids = {f"my-{n:04d}" for n in numbers}
    files = {f"{song['year']} {song['artist']} - {song['title']}.wav": song for song in songs if song["id"] in ids}
    assert len(files) == len(numbers)
    return files


# Observe which local file actually plays. Neither the question nor the game state
# needs to disclose the answer for a blind vote.
WATCH_AUDIO = """
() => {
  const files = new Map();
  const create = URL.createObjectURL;
  URL.createObjectURL = function (blob) {
    const url = create.call(this, blob);
    if (blob instanceof File) files.set(url, blob.name);
    return url;
  };
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    if (files.has(this.src)) window.track = { name: files.get(this.src), player: this };
    return play.call(this);
  };
}
"""

LOCAL_ONLY = """
localStorage.setItem("studio.auto-music", "off");
localStorage.setItem("studio.music-level", "0");
// The game must start its own silent clips even though Chromium mutes the output.
localStorage.setItem("studio.clip-level", "25");
localStorage.setItem("studio.sfx-level", "18");
window.WebSocket = class extends WebSocket {
  constructor(address, ...args) {
    const url = new URL(address);
    if (url.origin !== "ws://" + location.host || url.pathname !== "/hub") {
      throw new Error("Expected the local hub");
    }
    super(address, ...args);
  }
};
"""


class Party:
    def __init__(self, browser, base, shots, phone_browser=None):
        self.errors = []
        self.sockets = []
        self.base = base
        self.shots = shots
        self.webkit_phones = phone_browser is not None
        self.host = self.tab(browser, "TV", False)
        self.phones = [self.tab(phone_browser or browser, name, True) for name in NAMES]
        self.lead = self.phones[0]

    def tab(self, browser, label, phone):
        mobile = {"width": 360, "height": 780} if label == NAMES[-1] else {"width": 390, "height": 844}
        page = browser.new_page(viewport=mobile if phone else {"width": 1280, "height": 720},
                                is_mobile=phone, has_touch=phone, service_workers="block",
                                color_scheme="dark", device_scale_factor=2 if phone else 1)
        page.set_default_timeout(10000)
        page.add_init_script(REPORT_POLICY)
        page.add_init_script(LOCAL_ONLY)

        def restrict(route):
            url = route.request.url
            if not url.startswith(self.base) or (phone and urlsplit(url).path.startswith("/audio/")):
                self.errors.append(label + " unexpected request to " + urlsplit(url).path)
                route.abort()
            else:
                route.continue_()

        page.route("**/*", restrict)
        page.on("websocket", lambda ws: self.sockets.append(ws.url.split("?")[0]))
        page.on("pageerror", lambda error: self.errors.append(label + " " + str(error)))
        page.on("console", lambda msg: self.errors.append(label + " " + msg.text) if msg.type == "error" else None)
        return page

    def check(self):
        assert not self.errors, "\n".join(self.errors)
        for page in self.phones:
            assert page.evaluate("speech.length + effectsPlayed.length") == 0, "A phone tried to play sound"

    def join(self):
        host = self.host
        host.goto(self.base + "host/?hub=1")
        host.click("#open-room")
        code = host.inner_text(".lobby-code").strip()
        qr = zxingcpp.read_barcode(Image.open(io.BytesIO(host.locator(".qr").screenshot())))
        assert qr and qr.text.startswith(self.base + "?"), "QR code should point at this host"
        self.join_url = qr.text
        query = parse_qs(urlsplit(qr.text).query)
        assert query.get("room") == [code] and query.get("hub") == ["1"]
        for page, name, avatar in zip(self.phones, NAMES, AVATARS):
            page.goto(qr.text)
            page.fill("#name", name)
            page.click('[data-avatar="%s"]' % avatar)
            page.click("#join")
            page.wait_for_selector('.controller[data-stage="lobby"]')
            if page is self.lead:
                page.wait_for_selector("button[name=selected]")
                assert page.is_disabled("#lead-start")
            else:
                assert page.locator("button[name=selected],#lead-start").count() == 0
        self.lead.wait_for_selector("#lead-start:enabled")
        assert len(self.sockets) >= 4 and set(self.sockets) == {self.base.replace("http:", "ws:") + "hub"}
        self.check()
        print("PASS local QR, three players and lead-only settings", flush=True)

    def show_qr(self):
        self.host.click("#tool-qr")
        image = self.host.locator("#room-qr-panel canvas").screenshot()
        code = zxingcpp.read_barcode(Image.open(io.BytesIO(image)))
        assert code and code.text == self.join_url
        self.host.keyboard.press("Escape")
        self.host.wait_for_selector("#room-qr-panel", state="detached")
        assert self.host.evaluate("document.activeElement.id") == "tool-qr"

    def choose(self, field, value):
        button = 'button[name="%s"][value="%s"]' % (field, value)
        self.lead.click(button)
        self.lead.wait_for_selector(button + '[aria-pressed="true"]', state="attached")

    def add_audio(self, folder=None):
        host = self.host
        host.click("#edit-songs")
        self.lead.wait_for_selector("#lead-start:disabled")
        self.files = music_files(folder is not None)
        silence = silent_wav()
        if folder is not None:
            host.click("[data-mix=party]")
            host.wait_for_selector("#match-folder:enabled")
            for name in self.files:
                (folder / name).write_bytes(silence)
            host.set_input_files("#mix-folder", folder)
            host.get_by_text(f"{len(self.files)} unique tracks matched", exact=False).wait_for()
        else:
            host.click("[data-mix=audio]")
            host.set_input_files("#local-songs", [
                {"name": name, "mimeType": "audio/wav", "buffer": silence} for name in self.files
            ])
            host.wait_for_selector(".ready-count")
        host.click("#save-songs")
        host.wait_for_selector(".song-setup[open]", state="detached")
        self.lead.wait_for_selector("#lead-start:enabled")
        lead_text = self.lead.inner_text("#app")
        assert not any(song["title"] in lead_text for song in self.files.values())
        host.evaluate(WATCH_AUDIO)

    def playing_song(self):
        self.host.wait_for_function("""() => {
            const audio = window.track?.player;
            return audio && !audio.paused && !audio.muted && audio.volume > 0 && audio.currentTime > 0;
        }""", timeout=3000)
        return self.files[self.host.evaluate("track.name")]

    def start(self, game):
        if game in ("rapid-fire", "draw"):
            radio = 'input[name=game][value="%s"]' % game
            self.host.click(radio)
            self.host.check('input[name=length][value="short"]')
            self.lead.wait_for_selector('button[name=selected][value="%s"][aria-pressed=true]' % game, state="attached")
            self.lead.wait_for_selector('button[name=length][value=short][aria-pressed=true]')
            self.host.click("#start-game, #play-again")
        else:
            self.choose("selected", game)
            if game == "music-year":
                self.add_audio()
                self.choose("guessMode", "title")
                self.choose("targetCount", "5")
            else:
                if game == "open-book":
                    self.choose("decoyMode", "blend")
                self.choose("length", "short")
            self.host.wait_for_selector('input[name=game][value="%s"]:checked' % game, state="attached")
            self.lead.click("#lead-start")
        self.host.wait_for_selector('.room[data-mode="%s"][data-stage="playing"]' % game)

    def phase(self, name, phones=False):
        self.host.wait_for_selector('.room[data-phase="%s"]' % name, timeout=65000)
        if phones:
            for page in self.phones:
                page.wait_for_selector('.controller[data-phase="%s"]' % name)
            game = self.host.get_attribute(".room", "data-mode")
            for page, label in zip([self.host] + self.phones, ["host", *NAMES]):
                extra = page.evaluate("document.documentElement.scrollWidth - innerWidth")
                assert extra <= 1, "%s %s %s overflows by %dpx" % (game, name, label, extra)
                # WebKit screenshots inject an inline stylesheet blocked by this site's CSP.
                if self.shots and (page is self.host or not self.webkit_phones):
                    page.screenshot(caret="initial", path=str(self.shots / ("%s-%s-%s.png" % (game, name, label))))
        assert not self.errors, "\n".join(self.errors)

    def choices(self, music):
        if music:
            manifest = ROOT / "site" / "audio" / "music" / "manifest.json"
            clips = json.loads(manifest.read_text(encoding="utf-8"))["clips"]
            intros = [clip["text"] for clip in clips if clip["id"].startswith("music.opentitle.")]
            self.host.wait_for_function(
                "lines => lines.includes(document.querySelector('.event-caption')?.textContent.trim())",
                arg=intros, timeout=4000)
            cues = self.host.evaluate("effectsPlayed.length")
        self.phase("input", True)
        if music:
            self.host.wait_for_function(
                "start => effectsPlayed.slice(start).some(cue => cue.offset === 1.95)", arg=cues, timeout=3000)
            assert self.host.locator(".event-caption:visible").count() == 0
        else:
            self.lead.click("#lead-pause")
            self.host.wait_for_selector('.room[data-paused="true"]')
            self.show_qr()
            self.lead.click("#lead-resume")
            self.host.wait_for_selector('.room[data-paused="false"]')
        clue = self.lead.text_content("#question")
        labels = self.lead.locator(".answer-text").all_text_contents()
        assert len(set(labels)) == 4
        if music:
            song = self.playing_song()
            assert clue == "Listen closely" and all(" / " in label for label in labels)
            right = song["title"] + " / " + song["artist"]
            assert right in labels, (right, labels)
        else:
            rows = json.loads((PACKS / "trivia.json").read_text(encoding="utf-8"))
            right = next(row["a"] for row in rows if row["q"] == clue and row["a"] in labels)
        for i, page in enumerate(self.phones):
            assert page.locator(".answer-text").all_text_contents() == labels
            page.click('button.answer[data-option="%d"]' % ((labels.index(right) + i) % 4))
        self.phase("reveal", True)
        assert self.lead.locator(".answer.right .answer-text").text_content() == right
        if music:
            assert right in self.lead.text_content("#question")
        else:
            self.phase("wheel", True)
            assert "You were fastest!" in self.lead.text_content(".controller")
            assert all(phone.locator("#spin").count() == 0 for phone in self.phones)

    def bluff(self):
        self.phase("write", True)
        lies = ["a tin of pears", "blue boots", "a flying piano"]
        for page, lie in zip(self.phones, lies):
            page.fill("#lie", lie)
            page.click("#send-lie")
        self.phase("pick", True)
        assert self.host.locator(".bluff-options li").count() == 6
        for index, page in enumerate(self.phones):
            assert page.locator(".bluff-option").count() == 5
            assert lies[index] not in page.inner_text(".pick-list").casefold()
            if index == 0:
                page.locator(".bluff-option").filter(has_text=lies[2]).click()
                page.click("#change-answer")
                page.check("#double")
            page.locator(".bluff-option").filter(has_text=lies[(index + 1) % 3]).click()
        self.phase("lies")
        self.phase("reveal")

    def draw(self):
        self.phase("brief", True)
        artists = [page for page in self.phones if page.is_visible("#fl-ready")]
        assert len(artists) == 1
        artist = artists[0]
        guests = [page for page in self.phones if page is not artist]
        word = artist.text_content(".fl-target bdi")
        assert self.host.text_content(".fl-artist-name") == artist.text_content(".profile .name")
        assert self.host.locator(".fl-choice.is-right").count() == 0
        artist.click("#fl-ready")
        self.phase("draw", True)
        for page in guests:
            assert page.locator(".fl-pick:disabled").count() == 6
        paper = artist.locator('.fl-paper[data-ready="true"] canvas')
        paper.scroll_into_view_if_needed()
        box = paper.bounding_box()
        assert box and box["width"] > 100 and box["height"] > 100
        # A real pointer gesture on the artist's phone must put ink on the TV.
        def point(x, y):
            return box["x"] + x * box["width"], box["y"] + y * box["height"]

        artist.mouse.move(*point(.2, .7))
        artist.mouse.down()
        for x, y in [(.5, .2), (.8, .7), (.2, .7)]:
            artist.mouse.move(*point(x, y), steps=8)
        artist.mouse.up()
        # Wait for the bottom edge to reach the TV before reloading the phone.
        # Earlier points can arrive while the last chunk is still in flight.
        has_triangle = """selector => {
            const canvas = document.querySelector(selector);
            if (!canvas) return false;
            const side = canvas.width;
            const ctx = canvas.getContext("2d");
            const paper = ctx.getImageData(2, 2, 1, 1).data;
            if (paper[3] !== 255 || Math.min(...paper.slice(0, 3)) < 235) return false;
            const ink = (x, y, margin = .04) => ctx.getImageData(
                (x - margin) * side, (y - margin) * side, side * margin * 2, side * margin * 2
            ).data.some((v, i) => i % 4 === 0 && v < 60);
            return ink(.235, .7, .01) && ink(.5, .2) && ink(.77, .67);
        }"""
        self.host.wait_for_function(has_triangle, arg=".fl-canvas")
        artist.reload()
        artist.wait_for_function(has_triangle, arg='.fl-paper[data-ready="true"] canvas')
        assert artist.text_content(".fl-word bdi") == word
        if self.shots:
            self.host.screenshot(caret="initial", path=str(self.shots / "draw-ink-host.png"))
            if self.webkit_phones:
                png = paper.evaluate("canvas => canvas.toDataURL().split(',')[1]")
                (self.shots / "draw-ink-paper.png").write_bytes(base64.b64decode(png))
            else:
                artist.screenshot(caret="initial", path=str(self.shots / "draw-ink-artist.png"))
        for page in guests:
            choices = page.locator(".fl-pick-word").all_text_contents()
            assert len(set(choices)) == 6 and word in choices
            page.locator(".fl-pick").nth(choices.index(word)).click()
        self.phase("reveal", True)
        assert self.host.text_content(".fl-choice.is-right .fl-choice-word") == word
        for page in self.phones:
            assert page.text_content(".fl-answer") == word

    def book(self):
        # One volunteer, two guess-only players. Use a synthetic reply, never personal data.
        self.phase("consent", True)
        self.lead.click("#ob-in")
        for page in self.phones[1:]:
            page.click("#ob-out")
        self.phase("answers", True)
        withdrawn, answer = "forest comet", "tangerine lantern"
        for text in (withdrawn, answer):
            self.lead.fill("#ob-answer", text)
            self.lead.click("#ob-next")
        for _ in range(2):
            self.lead.click("#ob-pass")
        self.lead.click("#ob-submit")
        self.phase("reading", True)
        assert "Answer saved" in self.lead.text_content(".ob-mine")
        assert withdrawn not in self.lead.inner_text("body").casefold()
        self.lead.click("#ob-withdraw")
        self.lead.click("#ob-withdraw")
        self.phase("closed", True)
        for page in [self.host] + self.phones:
            assert withdrawn not in page.inner_text("body").casefold()
        self.phase("reading", True)
        for page in [self.host] + self.phones[1:]:
            assert answer not in page.inner_text("body").casefold()
        self.phase("guess", True)
        assert self.lead.locator(".ob-option").count() == 0
        assert self.host.locator(".ob-choice[data-truth]").count() == 0
        first = self.phones[1]
        first.locator(".ob-option").filter(has_not_text=answer).first.click()
        first.click("#change-answer")
        for page in self.phones[1:]:
            page.locator(".ob-option").filter(has_text=answer).click()
        self.phase("reveal", True)
        assert self.host.inner_text('.ob-choice[data-truth="true"] .ob-choice-text').casefold() == answer

    def play(self, game):
        self.start(game)
        if game == "bluff":
            self.bluff()
        elif game == "draw":
            self.draw()
        elif game == "open-book":
            self.book()
        else:
            self.choices(game == "music-year")
        self.phase("scores", True)
        scores = [page.inner_text(".profile .score") for page in self.phones]
        if game == "music-year":
            assert "".join(filter(str.isdigit, scores[0])) == "1000"
        if game == "open-book":
            assert all("".join(filter(str.isdigit, score)) == "1500" for score in scores)
        if game == "draw":
            assert all(int("".join(filter(str.isdigit, score))) > 0 for score in scores)
        self.host.get_by_role("button", name="End show", exact=True).click()
        self.host.get_by_role("button", name="Really end?", exact=True).click()
        self.host.wait_for_selector('.room[data-stage="final"]')
        self.show_qr()
        for page, score in zip(self.phones, scores):
            page.wait_for_selector('.controller[data-stage="final"]')
            assert page.inner_text(".profile .score") == score
        self.check()
        print("PASS %s through scores and final standings" % game, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--built", action="store_true", help="Build and serve _site")
    parser.add_argument("--webkit-phones", action="store_true", help="Run dark-mode mobile controllers in WebKit")
    parser.add_argument("--game", choices=GAMES, action="append", help="Run only this game, repeat as needed")
    parser.add_argument("--shots", type=Path, help="Optional folder for host and phone screenshots")
    args = parser.parse_args()
    args.relay = False
    started = time.monotonic()
    with server(args) as url, sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True, args=["--mute-audio"])
        phones = playwright.webkit.launch(headless=True) if args.webkit_phones else None
        party = None
        try:
            party = Party(browser, url.split("test/")[0], args.shots, phones)
            party.join()
            for game in args.game or GAMES:
                party.play(game)
        except Exception:
            if party:
                for page in [party.host] + party.phones:
                    print(page.locator("body").inner_text()[:450].encode("ascii", "replace"))
                print(party.errors)
            raise
        finally:
            if phones:
                phones.close()
            browser.close()
    print("PASS in %.1fs" % (time.monotonic() - started))


if __name__ == "__main__":
    main()
