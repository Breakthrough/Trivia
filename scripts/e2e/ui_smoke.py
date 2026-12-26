# /// script
# requires-python = ">=3.8"
# dependencies = ["playwright"]
# ///
"""Play one game on the host screen and on the phone screen, in a browser that has no window.

Examples:
  uv run scripts/e2e/ui_smoke.py                 Test the files in site/.
  uv run scripts/e2e/ui_smoke.py --built         Test _site/, the output of scripts/build.py.
  uv run scripts/e2e/ui_smoke.py --out FOLDER    Save the screenshots in FOLDER.
  uv run scripts/e2e/ui_smoke.py --only phone    Run only the phone part ("host" or "phone").
  uv run scripts/e2e/ui_smoke.py --headed        Show the browser window while the test runs.

The script starts scripts/serve.py on a free port. The pages run with "demo=1", so they use the
fake session of site/js/dev/fake-session.js: the real game engine with bot players, and no
network. The pack of questions is tests/fixtures/trivia.json.

The host part opens the room, plays one full game of Rapid Fire to the final ranking, and uses
the host tools. The phone part joins, answers, spins the wheel and plays to the final ranking.
The test fails on a page error, on a console error, on a violation of the Content Security
Policy, and on text that leaves its box or the window. It saves a screenshot of each phase:
the host at 1920 x 1080 and 1280 x 720 with 10 players that have long names, and the phone at
390 x 844 and 360 x 640. The default folder for the screenshots is a folder for temporary files.

Chromium for Playwright must be installed:
  uv run --with playwright python -m playwright install chromium
"""

import argparse
import json
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
FIXTURE = ROOT / "tests" / "fixtures" / "trivia.json"
PACK_URL = "**/content/packs/trivia.json*"

HOST_SIZES = [(1920, 1080), (1280, 720)]
PHONE_SIZES = [(390, 844), (360, 640)]

# The page calls this before each other script. It records each violation of the policy.
WATCH_POLICY = """
window.__violations = [];
document.addEventListener("securitypolicyviolation", (event) => {
  window.__violations.push(event.violatedDirective + " " + (event.blockedURI || "inline") + " " + event.sourceFile + ":" + event.lineNumber);
});
"""

# Finds text that does not fit: an element that cuts its content, or that is outside the window.
FIND_OVERFLOW = """
(rootSelector) => {
  const problems = [];
  const root = document.querySelector(rootSelector);
  if (!root) return ["The element " + rootSelector + " is not on the page."];
  const page = document.documentElement;
  if (page.scrollWidth > window.innerWidth + 1) problems.push("The page is wider than the window: " + page.scrollWidth);
  for (const element of root.querySelectorAll("*")) {
    if (element.closest("svg") || element.closest(".sr-only") || element.closest("[aria-hidden='true']")) continue;
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") continue;
    const box = element.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) continue;
    const name = element.tagName.toLowerCase() + "." + String(element.className).split(" ").join(".");
    const text = (element.textContent || "").trim().slice(0, 40);
    if (box.left < -1 || box.top < -1 || box.right > window.innerWidth + 1 || box.bottom > window.innerHeight + 1) {
      if (!element.closest("[data-scrolls]")) problems.push("Outside the window: " + name + " \\"" + text + "\\"");
    }
    const cuts = style.overflowX !== "visible" || style.overflowY !== "visible";
    if (cuts && !element.hasAttribute("data-scrolls")) {
      if (element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1) {
        problems.push("Cut content: " + name + " \\"" + text + "\\" needs " + element.scrollWidth + " x " + element.scrollHeight
          + " and has " + element.clientWidth + " x " + element.clientHeight);
      }
    }
  }
  return problems;
}
"""


# Waits until the page has drawn a new window size and its short transitions have ended.
SETTLE = """
() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(async () => {
  const short = document.getAnimations().filter((animation) => {
    const timing = animation.effect && animation.effect.getComputedTiming();
    return timing && Number.isFinite(timing.endTime) && timing.endTime - (animation.currentTime || 0) < 700;
  });
  await Promise.all(short.map((animation) => animation.finished.catch(() => {})));
  requestAnimationFrame(done);
})))
"""


class Failure(Exception):
    """The test found a problem."""


def find_free_port():
    """Returns a port of this computer that no program uses."""
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def start_server(built):
    """Starts scripts/serve.py and returns the process and the address of the site."""
    port = find_free_port()
    command = [sys.executable, str(ROOT / "scripts" / "serve.py"), "--port", str(port)]
    if built:
        command.append("--built")
    process = subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    end = time.time() + 15
    while time.time() < end:
        if process.poll() is not None:
            raise Failure("scripts/serve.py stopped. With --built, run scripts/build.py first.")
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.5):
                return process, "http://127.0.0.1:%d" % port
        except OSError:
            time.sleep(0.1)
    process.terminate()
    raise Failure("scripts/serve.py did not start.")


class Watch:
    """Collects the errors of a page."""

    def __init__(self, page, name):
        self.page = page
        self.name = name
        self.errors = []
        self.allowed = []
        page.on("pageerror", lambda error: self.errors.append("%s: page error: %s" % (name, error)))
        page.on("console", self.on_console)
        page.on("requestfailed", lambda request: self.on_text("request failed: " + request.url + " " + str(request.failure)))

    def on_console(self, message):
        if message.type == "error":
            self.on_text("console error: " + message.text)

    def on_text(self, text):
        if not any(part in text for part in self.allowed):
            self.errors.append("%s: %s" % (self.name, text))

    def check(self):
        """Fails when the page had an error or broke the policy."""
        violations = self.page.evaluate("window.__violations || []")
        problems = self.errors + ["%s: policy violation: %s" % (self.name, text) for text in violations]
        if problems:
            raise Failure("\n".join(problems))


class Run:
    """One part of the test: a page, its screenshots and its checks."""

    def __init__(self, browser, base, out, name, sizes, mobile=False):
        self.base = base
        self.out = out
        self.name = name
        self.sizes = sizes
        self.count = 0
        self.shots = []
        width, height = sizes[0]
        self.context = browser.new_context(
            viewport={"width": width, "height": height},
            device_scale_factor=2 if mobile else 1,
            is_mobile=mobile,
            has_touch=mobile,
            accept_downloads=True,
        )
        self.context.add_init_script(WATCH_POLICY)
        self.page = self.context.new_page()
        self.page.set_default_timeout(20000)
        self.watch = Watch(self.page, name)
        self.pack_fails = False
        self.page.route(PACK_URL, self.give_pack)

    def give_pack(self, route):
        """Gives the fixture pack to the page, or a failure when the test asks for one."""
        if self.pack_fails:
            route.fulfill(status=404, content_type="text/plain", body="No pack.")
        else:
            route.fulfill(status=200, content_type="application/json; charset=utf-8", body=FIXTURE.read_text(encoding="utf-8"))

    def open(self, path):
        self.page.goto(self.base + path)

    def see(self, selector, timeout=20000):
        """Waits until the element is on the page and visible."""
        return self.page.wait_for_selector(selector, state="visible", timeout=timeout)

    def gone(self, selector, timeout=20000):
        self.page.wait_for_selector(selector, state="detached", timeout=timeout)

    def text(self, selector):
        return (self.page.text_content(selector) or "").strip()

    def expect(self, condition, message):
        if not condition:
            raise Failure("%s: %s" % (self.name, message))

    def fits(self, root):
        """Fails when text leaves its box or the window."""
        problems = self.page.evaluate(FIND_OVERFLOW, root)
        if problems:
            size = self.page.viewport_size
            raise Failure("%s at %d x %d:\n  %s" % (self.name, size["width"], size["height"], "\n  ".join(problems[:12])))

    def shot(self, label, root=None):
        """Saves a screenshot at each size of this part, and checks that the text fits."""
        self.count += 1
        for width, height in self.sizes:
            self.page.set_viewport_size({"width": width, "height": height})
            self.page.evaluate(SETTLE)
            path = self.out / ("%s-%02d-%s-%dx%d.png" % (self.name, self.count, label, width, height))
            self.page.screenshot(path=str(path))
            self.shots.append(path)
            if root:
                self.fits(root)
        width, height = self.sizes[0]
        self.page.set_viewport_size({"width": width, "height": height})
        self.watch.check()

    def close(self):
        self.watch.check()
        self.context.close()


def run_host(browser, base, out):
    """Opens a room on the host screen and plays one full game with the bots."""
    run = Run(browser, base, out, "host", HOST_SIZES)
    page = run.page

    # The start screen. The 18+ mode is off, and its two choices are not on the page.
    run.open("/host/?demo=1&bots=10&names=long&seed=11")
    run.see("#open-room")
    run.expect(not page.is_checked("#adult-mode"), "the 18+ mode must be off when the page loads")
    run.expect(page.locator(".tone-card").count() == 0, "the choices of the 18+ mode must not show")
    run.expect("All ages" in run.text(".start-now"), "the rating must be All ages")
    run.shot("start", ".start")
    page.check("#adult-mode")
    run.expect(page.locator(".tone-card").count() == 2, "the 18+ mode must show two choices")
    run.expect("Cheeky" in run.text(".start-now"), "the first choice of the 18+ mode must be Cheeky")
    page.check("input[name=tone][value=rated]")
    run.expect("R-rated" in run.text(".start-now"), "the rating must be R-rated")
    run.shot("start-adult", ".start")

    # A room with the 18+ rating. Then the host closes it, and the 18+ mode is off again.
    page.click("#open-room")
    run.see(".room[data-stage=lobby]")
    run.expect("R-rated" in run.text(".room-meta .rating"), "the room must have the rating R-rated")
    run.see(".seat[data-seat=bot-2]")
    page.click(".seat[data-seat=bot-1] .seat-kick")
    page.click(".seat[data-seat=bot-1] .seat-kick")
    run.gone(".seat[data-seat=bot-1]")
    page.click(".room-tools >> text=Close the room")
    page.click(".room-tools >> text=Close the room?")
    run.see("#open-room")
    run.expect(not page.is_checked("#adult-mode"), "the 18+ mode must be off after the room closed")

    # The lobby with 10 players.
    page.click("#open-room")
    run.see(".room[data-stage=lobby]")
    run.expect("All ages" in run.text(".room-meta .rating"), "the room must have the rating All ages")
    page.wait_for_function("() => document.querySelectorAll('.seat[data-seat]').length === 10")
    room = run.text(".lobby-code")
    run.expect(len(room) == 4, "the lobby must show a room code of 4 letters")
    run.expect(page.locator("canvas.qr").is_visible(), "the lobby must show the QR code")
    run.expect("127.0.0.1" in run.text(".lobby-address"), "the lobby must show the join address")
    run.expect("Lead" in run.text(".seat[data-seat=bot-0]"), "the first player must be the lead")
    page.click(".seat[data-seat=bot-3] .seat-tool")
    page.wait_for_function("() => document.querySelector('.seat[data-seat=bot-3]').textContent.includes('Lead')")
    page.click("#tool-lock")
    run.see(".room-meta .chip-lock")
    page.click("#tool-lock")
    run.gone(".room-meta .chip-lock")
    run.shot("lobby", ".room")

    # A pack that does not load: a clear message, and the lobby stays.
    run.pack_fails = True
    run.watch.allowed = ["404", "content/packs/trivia.json"]
    page.click("#start-game")
    run.see(".notice.is-error")
    run.expect("did not load" in run.text(".notice"), "the host must see why the game did not start")
    run.expect(page.get_attribute(".room", "data-stage") == "lobby", "the lobby must stay when the pack is missing")
    run.shot("pack-error", ".room")
    page.click(".notice-ok")
    run.pack_fails = False
    run.watch.allowed = []

    # The first question, phase by phase.
    page.click("#start-game")
    run.see(".room[data-phase=intro]")
    run.shot("intro", ".room")
    run.see(".room[data-phase=reading]")
    run.expect(page.locator(".option.is-closed").count() == 4, "the answers must not show while the question is read")
    run.shot("reading", ".room")
    run.see(".room[data-phase=input]")
    page.wait_for_function("() => document.querySelectorAll('.seat.has-done').length >= 4")
    run.expect(page.locator(".option.is-right").count() == 0, "the right answer must not show before the reveal")
    run.shot("input", ".room")
    run.see(".room[data-phase=reveal]", timeout=30000)
    run.expect(page.locator(".option.is-right").count() == 1, "the reveal must show one right answer")
    run.shot("reveal", ".room")
    run.see(".room[data-phase=wheel]", timeout=30000)
    run.shot("wheel-turns")
    run.see(".wheel-stage[data-shown=true]")
    run.shot("wheel-result", ".room")
    run.see(".room[data-phase=scores]")
    run.shot("scores", ".room")

    # The second question: pause and continue, flag the question, then skip it.
    run.see(".room[data-phase=input]", timeout=30000)
    page.click("#tool-pause")
    run.see(".cover")
    run.expect(page.evaluate("document.activeElement && document.activeElement.id") == "resume-game", "the pause must put the focus on Continue")
    before = run.text(".timer-count")
    page.wait_for_timeout(1300)
    run.expect(run.text(".timer-count") == before, "the timer must stand still in a pause")
    run.shot("paused", ".cover")
    page.keyboard.press("Enter")
    run.gone(".cover")
    page.click("#tool-flag")
    page.wait_for_function("() => document.querySelector('#tool-save-flags').textContent.includes('(1)')")
    number = run.text(".room-sub")
    page.click("#tool-skip")
    page.wait_for_function("() => document.querySelector('#tool-save-flags').textContent.includes('(2)')")
    page.wait_for_function("() => document.querySelector('.room-sub').textContent.trim() !== %s" % json.dumps(number))
    with page.expect_download() as download:
        page.click("#tool-save-flags")
    saved = json.loads(Path(download.value.path()).read_text(encoding="utf-8"))
    run.expect(saved["format"] == "studio-live-flags" and len(saved["items"]) == 2, "the file must hold the two flagged questions")
    run.expect([item["reason"] for item in saved["items"]] == ["flag", "skip"], "the file must tell the reason of each flag")
    run.expect(all(item["text"].endswith("?") and item["tone"] == "family" for item in saved["items"]), "a flagged question must have its text and its tone")

    # A reload of the host page: the room continues, and the game waits for "Continue the game".
    run.see(".room[data-phase=input]", timeout=30000)
    page.reload()
    run.see("#continue-room")
    run.expect(room in run.text(".start-saved"), "the start screen must name the saved room")
    run.shot("start-saved", ".start")
    page.click("#continue-room")
    run.see(".cover")
    run.expect("Continue the game" in run.text("#resume-game"), "a loaded game must offer Continue the game")
    page.wait_for_function("() => document.querySelectorAll('.seat.is-away').length === 0")
    run.shot("reloaded", ".cover")
    page.click("#resume-game")
    run.gone(".cover")
    run.expect(page.get_attribute(".room", "data-stage") == "playing", "the game must continue after a reload")

    # A player goes away. Then the rest of the game runs fast, to the final ranking.
    page.evaluate("window.__demo.setAway(4, true)")
    run.see(".seat.is-away")
    run.see(".room[data-phase=reveal]", timeout=40000)
    run.shot("away-reveal", ".room")
    page.evaluate("window.__demo.setSpeed(40)")
    run.see(".room[data-stage=final]", timeout=90000)
    page.evaluate("window.__demo.setSpeed(1)")
    run.expect("winner" in run.text(".final-title").lower() or "tie" in run.text(".final-title").lower(), "the end must name the winner")
    ranks = page.eval_on_selector_all(".seat[data-seat] .seat-rank", "(list) => list.map((item) => item.textContent.replace('Place', '').trim())")
    run.expect("1" in ranks and len(ranks) == 10, "the final ranking must have all players")
    run.shot("final", ".room")

    # A second game in the same room, then the end of the show, then a new room.
    page.click("#play-again")
    run.see(".room[data-stage=playing]")
    page.click(".room-tools >> text=End show")
    page.click(".room-tools >> text=Really end?")
    run.see(".room[data-stage=final]")
    page.click(".room-tools >> text=New room")
    page.click(".room-tools >> text=Close this room?")
    run.see("#open-room")
    run.expect(page.locator("#continue-room").count() == 0, "a closed room must not stay saved")

    # Let the restored start screen finish loading its art before navigating
    # away, so Chromium does not cancel in-flight SVG requests from this page.
    page.evaluate("""async () => {
        // load_state can still describe the previous screen after a client-side change.
        for (const hero of document.querySelectorAll(".start-cast span")) {
            const art = getComputedStyle(hero).getPropertyValue("--art").trim();
            if (!art.startsWith("url(")) continue;
            const image = new Image();
            image.src = art.slice(4, -1).replaceAll('"', "");
            await image.decode();
        }
    }""")
    run.watch.check()
    # A second tab of the same browser cannot be the host.
    run.open("/host/?demo=1&sim=second-tab")
    page.click("#open-room")
    run.see(".start-error")
    run.shot("second-tab", ".start")
    run.close()
    return run.shots


def run_phone(browser, base, out):
    """Joins a room on the phone screen, answers, watches the wheel and plays to the final ranking."""
    run = Run(browser, base, out, "phone", PHONE_SIZES, mobile=True)
    page = run.page
    run.open("/?demo=1&seed=17&bots=4")
    run.see("#code")
    run.shot("start", ".home")
    page.fill("#code", "w z-3hk")
    run.expect(page.input_value("#code") == "WZHK", "the room code must use four letters")
    page.click("#find-room")
    run.see("#name")
    run.expect("room=WZHK" in page.url, "the address must remember the room")
    run.expect("All ages" in run.text(".rating"), "the phone must show the room rating")
    run.expect(page.locator(".avatar:disabled").count() == 4, "the phone must mark all taken avatars")
    run.expect(page.is_disabled("#join"), "a seat needs a name")
    page.fill("#name", "Tessa")
    page.locator(".avatar:enabled").last.click()
    run.shot("join", ".join")
    page.click("#join")
    run.see("#lead-start")
    run.expect("Tessa" in run.text(".profile"), "the phone must show the player name")
    run.shot("lobby", ".controller")
    page.evaluate("window.__demo.setAway(true)")
    run.see(".warning")
    run.expect(page.is_disabled("#lead-start"), "a disconnected lead cannot start")
    run.shot("away", ".controller")
    page.evaluate("window.__demo.setAway(false)")
    run.gone(".warning")
    page.click("#lead-start")

    def phase(name):
        run.see(".controller[data-phase=%s]" % name, timeout=30000)

    phase("intro")
    run.shot("intro", ".controller")
    phase("reading")
    run.expect(page.locator(".answer:enabled").count() == 0, "answers must stay closed while reading")
    run.shot("reading", ".controller")
    phase("input")
    run.expect(page.locator(".answer:enabled").count() == 4, "the player must have four options")
    run.shot("input", ".controller")
    right = page.evaluate("window.__demo.rightOption()")
    page.click(".answer[data-option='%d']" % right)
    run.see(".answer.selected")
    run.expect("saved" in run.text(".response"), "the phone must confirm the player's answer")
    run.see(".answer-saved")
    run.expect(page.locator(".answer").count() == 0, "the preview must hide all answer options")
    run.shot("answered", ".controller")
    page.wait_for_function("() => Number(document.querySelector('.timer-count')?.innerText || 99) <= 10", timeout=3800)
    phase("reveal")
    run.expect("Correct" in run.text(".response"), "the player must see the right result")
    run.shot("reveal", ".controller")
    phase("wheel")
    run.expect(page.locator("#spin").count() == 0, "the wheel must start automatically")
    run.shot("wheel", ".controller")
    phase("scores")
    run.expect(run.text(".score") != "0 pts", "the question must award points")
    run.shot("scores", ".controller")

    phase("reading")
    page.click("#lead-pause")
    run.see("#lead-resume")
    run.shot("pause", ".controller")
    page.click("#lead-resume")
    page.click("#lead-flag")
    run.expect("Sent" in run.text("#lead-flag"), "the lead can flag an item")
    page.click("#lead-skip")
    page.click("#lead-skip")
    page.wait_for_function("() => window.__demo.state().mode.data.index === 2")
    page.evaluate("window.__demo.setSpeed(50)")
    run.see(".controller[data-stage=final]", timeout=60000)
    run.shot("final", ".controller")
    page.evaluate("window.__demo.kick()")
    run.see("[data-screen=closed]")
    run.expect("removed" in run.text("[role=alert]"), "the phone must explain a kick")
    run.shot("kick", ".phone")

    for state in ("name", "avatar", "full", "locked", "version"):
        run.open("/?demo=1&room=WZHK&lead=0&sim=" + state)
        page.fill("#name", "Tessa")
        page.click("#join")
        run.see("[role=alert]")
        run.shot(state, ".phone")
        if state in ("name", "avatar"):
            page.fill("#name", "Taylor")
            page.locator(".avatar:enabled").last.click()
            page.click("#join")
            run.see(".controller[data-stage=lobby]")
            run.expect(page.locator("#lead-start").count() == 0, "only the lead gets the start button")
            page.evaluate("window.__demo.closeRoom()")
            run.see("[data-screen=closed]")
            run.expect("closed" in run.text("[role=alert]"), "the phone must explain that the room closed")
    run.open("/?demo=1&room=WZHK&sim=noroom")
    run.see("[data-screen=connecting]")
    page.get_by_text("Still looking", exact=False).wait_for()
    run.shot("no-room", ".phone")
    page.get_by_role("button", name="Change room").click()
    run.see("#code")
    run.close()
    return run.shots


def main():
    parser = argparse.ArgumentParser(description="Play one game on the host screen and on the phone screen.")
    parser.add_argument("--built", action="store_true", help="test _site/ and not site/")
    parser.add_argument("--out", help="the folder for the screenshots (default: a folder for temporary files)")
    parser.add_argument("--only", choices=["host", "phone"], help="run only this part")
    parser.add_argument("--headed", action="store_true", help="show the browser window")
    args = parser.parse_args()

    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        sys.exit("The package playwright is missing. Use: uv run scripts/e2e/ui_smoke.py")

    out = Path(args.out).resolve() if args.out else Path(tempfile.gettempdir()) / "studio-live-ui-smoke"
    if out == ROOT or ROOT in out.parents:
        sys.exit("The folder for the screenshots must not be in the repository.")
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("*.png"):
        old.unlink()

    shots = []
    failure = None
    process = None
    try:
        process, base = start_server(args.built)
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(headless=not args.headed, args=["--mute-audio"])
            except Exception as error:
                sys.exit("Chromium did not start: %s\nInstall it with: uv run --with playwright python -m playwright install chromium" % error)
            try:
                for name, part in (("host", run_host), ("phone", run_phone)):
                    if args.only in (None, name):
                        start = time.time()
                        shots += part(browser, base, out)
                        print("PASS  %s screen (%d s)" % (name, time.time() - start))
            finally:
                browser.close()
    except Failure as error:
        failure = str(error)
    except Exception as error:  # A timeout of Playwright, for example.
        failure = "%s: %s" % (type(error).__name__, error)
    finally:
        if process:
            process.terminate()
            process.wait()

    print("%d screenshots in %s" % (len(list(out.glob("*.png"))), out))
    if failure:
        print("FAIL  " + failure)
        sys.exit(1)
    print("The screens passed.")


if __name__ == "__main__":
    main()
