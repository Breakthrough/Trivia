# /// script
# requires-python = ">=3.8"
# dependencies = ["playwright"]
# ///
"""Play a full Short game of the quick test build: one host page and three phones.

Examples:
  uv run --offline scripts/e2e/quick_play.py --local
  uv run scripts/e2e/quick_play.py
  uv run scripts/e2e/quick_play.py --shots C:/path/to/folder
  uv run scripts/e2e/quick_play.py --site https://breakthrough.github.io/Trivia/ --smoke

The test builds the site, serves _site/ on 127.0.0.1 and opens the pages in Chromium without a
window. With --local, a test-only transport uses the same local hub as the five-game tests.
Without --local this uses the public MQTT brokers. Allow 2 minutes between public runs.

The plan of the game, for the phones Ann, Ben and Cal:
  1  Ann is right. Ben is wrong. Cal is right but late. Ann spins.
  2  Only Ben is right. Ben spins.
  3  All are wrong. There is no spin.
  4  All are right. Ben loads his page again during the question, before he answers.
  5  The host pauses, continues and then skips the question.
  6  Ann is wrong, Ben does not answer, Cal is right. Cal spins.
Then the host starts a new game and all players are in the lobby again.

The test fails on a page error, a console error or a broken page policy, and when the game does
not reach the final screen.
"""

import argparse
import json
import re
import socket
import subprocess
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent.parent

# The page tells each violation of its policy in the console, so the test can find it.
REPORT_POLICY = """
// Decode and time real clips without sending samples to the computer speakers.
window.speech = [];
window.effectsPlayed = [];
// The WebKit phone build on Windows does not expose Web Audio.
if (typeof AudioNode !== "undefined") {
  const connectNode = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (target, ...args) {
    if (target === this.context.destination) {
      const silent = this.context.createGain();
      silent.gain.value = 0;
      connectNode.call(silent, target);
      return connectNode.call(this, silent, ...args);
    }
    return connectNode.call(this, target, ...args);
  };
  const startSource = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...args) {
    const clip = { start: performance.now(), ms: this.buffer.duration * 1000,
      phase: document.querySelector(".room")?.dataset.phase };
    this.addEventListener("ended", () => { clip.end = performance.now(); });
    if (args.length === 3) window.effectsPlayed.push({ offset: args[1], seconds: args[2] });
    else window.speech.push(clip);
    return startSource.apply(this, args);
  };
}
document.addEventListener("securitypolicyviolation", (event) => {
  console.error("POLICY-VIOLATION " + event.violatedDirective + " " + event.blockedURI);
});
"""

NAMES = ("Ann", "Ben", "Cal")
AVATARS = ("crown", "bolt", "star")

# For each question: what each phone does. "right", "wrong", "late" (right, after 7 s), "reload"
# (load the page again, then answer right) or None (no answer).
PLAN = {
    1: ("right", "wrong", "late"),
    2: ("wrong", "right", "wrong"),
    3: ("wrong", "wrong", "wrong"),
    4: ("right", "reload", "right"),
    5: (None, None, None),
    6: ("wrong", None, "right"),
}


class Failure(Exception):
    pass


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def start_server(local=False):
    """Builds the site and serves it. Returns the process and the address."""
    subprocess.run([sys.executable, str(ROOT / "scripts" / "build.py")], check=True, stdout=subprocess.DEVNULL)
    port = free_port()
    command = [sys.executable, str(ROOT / "scripts" / "serve.py"), "--built", "--port", str(port)]
    if local:
        command = [sys.executable, str(Path(__file__).with_name("quick_hub.py")), str(port)]
    process = subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        if process.poll() is not None:
            break
        try:
            socket.create_connection(("127.0.0.1", port), timeout=0.5).close()
            return process, "http://127.0.0.1:%d" % port
        except OSError:
            time.sleep(0.2)
    process.kill()
    raise Failure("scripts/serve.py did not start.")


class Tab:
    """One page in its own browser context."""

    def __init__(self, browser, label, problems, **options):
        self.label = label
        self.context = browser.new_context(**options)
        self.context.add_init_script(REPORT_POLICY)
        self.page = self.context.new_page()
        self.console = []
        self.page.on("response", lambda response: problems.append(
            "%s: HTTP %s %s" % (label, response.status, response.url.split("?")[0]))
            if response.status >= 400 else None)
        self.page.on("pageerror", lambda error: problems.append("%s: page error: %s" % (label, error)))
        self.page.on("console", lambda message: self._console(message, problems))

    def _console(self, message, problems):
        self.console.append("%s: %s" % (message.type, message.text))
        if message.type == "error" or "POLICY-VIOLATION" in message.text:
            problems.append("%s: console: %s" % (self.label, message.text))

    def data(self, key):
        return self.page.evaluate("(key) => document.documentElement.dataset[key] || ''", key)

    @property
    def screen(self):
        return self.data("screen")

    def wait_screen(self, screen, timeout=30):
        try:
            self.page.wait_for_function("(screen) => document.documentElement.dataset.screen === screen", arg=screen, timeout=timeout * 1000)
        except Exception:
            raise Failure("%s: the screen %r did not come. The screen is %r." % (self.label, screen, self.screen))


class Game:
    def __init__(self, browser, site, shots, items):
        self.browser = browser
        self.site = site
        self.shots = shots
        self.answers = {item["q"]: item["a"] for item in items}
        self.problems = []
        self.started = time.monotonic()
        self.since = {}
        self.taken = set()
        self.host = None
        self.phones = []

    def note(self, text):
        print("  %6.1f s  %s" % (time.monotonic() - self.started, text), flush=True)

    def shot(self, tab, name, settle=0.0):
        """Saves one screenshot for each name, after the screen was there for the settle time."""
        if self.shots is None or name in self.taken:
            return
        self.since.setdefault(name, time.monotonic())
        if time.monotonic() - self.since[name] < settle:
            return
        self.taken.add(name)
        tab.page.screenshot(path=str(self.shots / (name + ".png")))

    def open(self):
        self.host = Tab(self.browser, "host", self.problems, viewport={"width": 1280, "height": 720}, accept_downloads=True)
        self.host.page.goto(self.site + "/quick/host/")
        self.host.page.get_by_role("button", name="Start a room").wait_for()
        self.shot(self.host, "host-start")
        self.host.page.get_by_role("button", name="Start a room").click()
        self.host.page.locator("#code").wait_for()
        url = self.host.page.locator("#join-url").inner_text().strip()
        code = self.host.page.locator("#code").inner_text().strip()
        if not re.fullmatch(r"[BCDFGHJKLMNPQRSTVWXZ]{4}", code) or url != self.site + "/quick/?join=" + code:
            raise Failure("The room code %r or the join link %r is not correct." % (code, url))
        self.note("room %s" % code)
        for name, avatar in zip(NAMES, AVATARS):
            phone = Tab(self.browser, name, self.problems, viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
            self.phones.append(phone)
            phone.page.goto(url)
            phone.page.locator("#name").fill(name)
            # A picture that a different player has is not available.
            if self.phones.index(phone) == 1:
                first = phone.page.locator('.avatar[data-avatar="crown"]')
                phone.page.wait_for_function("() => document.querySelector('[data-avatar=\"crown\"]').disabled", timeout=20000)
                if first.is_enabled():
                    raise Failure("The picture of the first player is still available.")
            phone.page.locator('.avatar[data-avatar="%s"]' % avatar).click()
            if self.phones.index(phone) == 1:
                self.shot(phone, "phone-join")
            phone.page.locator("#join").click()
            phone.wait_screen("lobby")
            self.note("%s joined" % name)
        self.host.page.wait_for_function("() => document.querySelectorAll('#players li').length === 3", timeout=20000)
        self.shot(self.host, "host-lobby")
        self.shot(self.phones[0], "phone-lobby-lead")
        self.shot(self.phones[1], "phone-lobby")

    def smoke(self):
        """Check the first question, then reload the host and recover all seats."""
        url = self.host.page.url
        self.host.page.locator("#start-game").click()
        self.host.wait_screen("reading")
        self.host.page.wait_for_function("() => speech.length === 1", timeout=8000)
        self.host.page.get_by_role("button", name="Pause").click()
        self.host.page.wait_for_function("() => !!speech[0].end", timeout=1500)
        self.host.page.locator("#continue").click()
        self.host.wait_screen("input")
        clips = self.host.page.evaluate("() => speech")
        if len(clips) != 2 or clips[1].get("end", 0) - clips[1]["start"] < clips[1]["ms"] - 200:
            raise Failure("The narrator did not finish before input: %s" % clips)
        self.note("voice stopped on pause and finished before answers opened")
        for phone in self.phones:
            phone.wait_screen("input")
        self.answer(self.phones[0], 1, True)
        self.host.page.locator("li.in").wait_for()
        self.host.page.reload()
        self.host.page.locator("#continue").wait_for()
        if self.host.page.url != url:
            raise Failure("The host lost its room on reload.")
        self.host.page.wait_for_function("() => document.querySelectorAll('.chips li:not(.away)').length === 3")
        for phone in self.phones:
            phone.wait_screen("input")
            phone.page.locator("p.paused").wait_for()
        self.host.page.locator("#continue").click()
        self.phones[0].page.get_by_text("Answer saved", exact=True).wait_for()
        if self.phones[0].page.locator(".chosen").count():
            raise Failure("A saved answer was visible after reconnect.")
        self.note("host reload: same room, three players and the first answer")
        for phone in self.phones[1:]:
            phone.page.locator("button.answer:enabled").first.wait_for()
            self.answer(phone, 1, False)
        self.host.wait_screen("reveal")
        self.host.page.wait_for_function("() => speech.length === 2 && !!speech[1].end")
        self.note("the voice read the answer and fact after reload")
        if any(phone.page.evaluate("() => speech.length") for phone in self.phones):
            raise Failure("A phone played a host clip.")

    def play(self):
        self.host.page.locator("#start-game").click()
        done = set()
        flags = {"paused": False, "reloaded": False, "spins": 0, "seen": set()}
        deadline = time.monotonic() + 420
        input_since = {}
        while True:
            if time.monotonic() > deadline:
                raise Failure("The game did not end. Host: %s, phones: %s." % (self.host.screen, [p.screen for p in self.phones]))
            if self.problems:
                raise Failure("The browser reported a problem.")
            screen = self.host.screen
            number = int(self.host.data("number") or 0)
            if (screen, number) not in flags["seen"]:
                flags["seen"].add((screen, number))
                self.note("host: %s, question %d" % (screen, number))
                if screen == "wheel":
                    flags["spins"] += 1
            self.shot(self.host, "host-" + screen, settle=4.9 if screen == "wheel" else 0.8)
            if number == 5 and screen == "reading" and not flags["paused"]:
                flags["paused"] = True
                self.pause_and_skip()
                continue
            for index, phone in enumerate(self.phones):
                state = phone.screen
                if index == 2 and state not in ("form", "connecting"):
                    self.shot(phone, "phone-" + state, settle=0.4)
                key = (index, int(phone.data("number") or 0))
                if state == "input" and key not in done:
                    input_since.setdefault(key, time.monotonic())
                    action = PLAN[key[1]][index]
                    if action is None or (action == "late" and time.monotonic() - input_since[key] < 7):
                        continue
                    if action == "reload":
                        self.reload_phone(phone)
                        flags["reloaded"] = True
                        action = "right"
                    self.answer(phone, key[1], action in ("right", "late"))
                    done.add(key)
                    if index == 0:
                        self.shot(phone, "phone-answered")
            if screen == "final" and all(phone.screen == "final" for phone in self.phones):
                break
            time.sleep(0.15)
        self.shot(self.host, "host-final")
        self.shot(self.phones[0], "phone-final-lead")
        self.shot(self.phones[2], "phone-final")
        if not flags["reloaded"] or not flags["paused"]:
            raise Failure("The test did not do the reload or the pause.")
        if flags["spins"] < 3:
            raise Failure("Fewer than 3 spins: %d." % flags["spins"])
        table = self.host.page.locator("table.scores tbody tr").all_inner_texts()
        self.note("final scores: " + "; ".join(" ".join(row.split()) for row in table))
        winner = self.host.page.locator("h1.winner").inner_text()
        self.note("host: " + winner)
        self.note("%d spins" % flags["spins"])

    def answer(self, phone, number, right):
        question = self.host.page.locator(".question").inner_text().strip()
        correct = self.answers.get(question)
        if correct is None:
            raise Failure("The pack has no question %r." % question)
        buttons = phone.page.locator("button.answer")
        texts = [buttons.nth(i).locator(".text").inner_text() for i in range(buttons.count())]
        if len(texts) != 4 or correct not in texts:
            raise Failure("%s: the options %r do not fit the question %r." % (phone.label, texts, question))
        position = texts.index(correct) if right else (texts.index(correct) + 1) % 4
        buttons.nth(position).click()
        phone.page.locator(".sent").wait_for(timeout=2000)

    def pause_and_skip(self):
        self.host.page.get_by_role("button", name="Pause").click()
        for phone in self.phones:
            phone.page.locator("p.paused").wait_for(timeout=10000)
        self.shot(self.host, "host-paused")
        self.shot(self.phones[0], "phone-paused")
        self.host.page.locator("#continue").click()
        self.host.page.locator("#continue").wait_for(state="detached")
        for phone in self.phones:
            phone.page.locator("p.paused").wait_for(state="detached", timeout=10000)
        self.note("host: pause and continue")
        self.host.page.get_by_role("button", name="Skip question").click()
        self.host.page.wait_for_function("() => document.documentElement.dataset.number === '6'", timeout=10000)
        with self.host.page.expect_download() as download:
            self.host.page.get_by_role("button", name="Save flagged questions (1)").click()
        saved = json.loads(Path(download.value.path()).read_text(encoding="utf-8"))
        if len(saved["items"]) != 1 or saved["items"][0]["reason"] != "skip" or not saved["items"][0]["text"]:
            raise Failure("The file of flagged questions is not correct: %r" % saved)
        self.note("host: skip, and the file of flagged questions has the question")

    def reload_phone(self, phone):
        score = phone.page.locator(".me .score").inner_text()
        phone.page.reload()
        self.note("%s loads the page again" % phone.label)
        phone.wait_screen("input", timeout=20)
        if phone.page.locator(".me .name").inner_text() != phone.label or phone.page.locator(".me .score").inner_text() != score:
            raise Failure("%s did not return to the same seat." % phone.label)
        chips = self.host.page.locator("ul.chips li")
        if chips.count() != 3 or self.host.page.locator("ul.chips li.away").count() != 0:
            raise Failure("The host does not show 3 connected players after the reload of a phone.")
        self.note("%s is back in the same seat" % phone.label)

    def new_game(self):
        self.host.page.get_by_role("button", name="New game").click()
        self.host.wait_screen("lobby")
        for phone in self.phones:
            phone.wait_screen("lobby")
        if self.host.page.locator("#players li").count() != 3:
            raise Failure("The lobby of the new game does not have the 3 players.")
        self.note("new game: all 3 players are in the lobby")

    def show_state(self):
        for tab in [self.host] + self.phones:
            if tab is None:
                continue
            try:
                print("--- %s: screen %s" % (tab.label, tab.screen))
                for line in tab.console[-25:]:
                    print("    " + line)
                if self.shots is not None:
                    tab.page.screenshot(path=str(self.shots / ("failure-%s.png" % tab.label)))
            except Exception as error:  # noqa: BLE001
                print("    (no state: %s)" % error)

    def close(self):
        for tab in [self.host] + self.phones:
            if tab is not None:
                tab.context.close()


def main():
    parser = argparse.ArgumentParser(description="Play a full game of the quick test build.")
    parser.add_argument("--local", action="store_true", help="use the local hub, no public relay")
    parser.add_argument("--shots", help="save screenshots of the host and one phone into this folder")
    parser.add_argument("--site", help="test a deployed site instead of the local build")
    parser.add_argument("--smoke", action="store_true", help="test joining, answering and host reload only")
    args = parser.parse_args()
    if args.local and args.site:
        parser.error("--local requires the local test server")
    shots = None
    if args.shots:
        shots = Path(args.shots)
        shots.mkdir(parents=True, exist_ok=True)
    items = json.loads((ROOT / "site" / "content" / "packs" / "trivia.json").read_text(encoding="utf-8"))

    server, site = (None, args.site.rstrip("/")) if args.site else start_server(args.local)
    print("Site: %s" % site, flush=True)
    passed = False
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True, args=["--mute-audio"])
            game = Game(browser, site, shots, items)
            try:
                game.open()
                if args.smoke:
                    game.smoke()
                else:
                    game.play()
                    game.new_game()
                if game.problems:
                    raise Failure("The browser reported a problem.")
                passed = True
                print("PASS in %.0f s" % (time.monotonic() - game.started))
            except Exception as error:  # noqa: BLE001
                print("FAIL: %s" % error)
                for problem in game.problems:
                    print("  " + problem)
                game.show_state()
            finally:
                game.close()
                browser.close()
    finally:
        if server:
            server.kill()
            server.wait()
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
