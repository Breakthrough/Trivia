# /// script
# requires-python = ">=3.8"
# dependencies = ["playwright"]
# ///
"""Play Rapid Fire through the session API in four headless browser contexts.

uv run scripts/e2e/session_e2e.py            Uses the local hub, with no public broker.
uv run scripts/e2e/session_e2e.py --built    Uses a built copy of the site in _site/.
uv run scripts/e2e/session_e2e.py --relay    Uses the real public relay. Run sparingly.
"""

import argparse
import re
import subprocess
import sys
import time
from contextlib import contextmanager
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]


@contextmanager
def server(args):
    command = [sys.executable, str(ROOT / "scripts" / "serve.py"), "--port", "0", "--session-test"]
    if args.built:
        subprocess.run([sys.executable, str(ROOT / "scripts" / "build.py")], check=True)
        command.append("--built")
    if not args.relay:
        command.append("--hub")
    process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    try:
        line = process.stdout.readline()
        address = re.search(r"http://127\.0\.0\.1:\d+/", line.replace("http://localhost:", "http://127.0.0.1:"))
        if not address:
            raise RuntimeError("The local server did not start.")
        yield address.group(0) + "test/" + ("" if args.relay else "?hub=1")
    finally:
        process.terminate()
        process.wait()


OPEN = """async () => {
  const { modes } = await import("/js/game/modes/index.js");
  const { savedHostRoom, openHostRoom } = await import("/js/net/host-room.js");
  window.saved = savedHostRoom;
  try {
    window.host = await openHostRoom({ modes });
  } catch (error) {
    if (error.code === "second-tab") return error.code;
    throw error;
  }
  window.game = () => host.screen().game;
  host.onEffect((effect) => {
    if (effect.type === "say" && effect.phaseId !== null) {
      host.dispatch({ type: "narrationDone", phaseId: effect.phaseId, played: false });
    }
  });
  return host.room;
}"""

START = """() => {
  const items = Array.from({ length: 6 }, (_, i) => ({
    id: "test-" + i, topic: "Test", tone: "family", level: 1, q: "Select the right answer " + i,
    a: "Right " + i, w: ["Wrong A", "Wrong B", "Wrong C"], fact: "This is a test.", src: "https://example.com/"
  }));
  host.dispatch({ type: "startShow", modes: ["rapid-fire"], length: "short",
    lastIsFull: false, items: { "rapid-fire": items } });
}"""

CONNECT = """async (room) => {
  const { joinRoom } = await import("/js/net/player-room.js");
  window.phone = joinRoom({ room });
  window.view = () => phone.view();
}"""


def run(browser, url):
    errors = []
    sockets = []

    def tab(name, context=None):
        page = (context or browser.new_context()).new_page()
        page.on("pageerror", lambda error: errors.append("%s: %s" % (name, error)))
        page.on("console", lambda msg: errors.append("%s: %s" % (name, msg.text)) if msg.type == "error" else None)
        page.on("websocket", lambda ws: sockets.append(ws.url.split("?")[0]))
        page.goto(url)
        return page

    host = tab("host")
    room = host.evaluate(OPEN)
    host.wait_for_function("() => host.screen().links.some(link => link.state === 'open')")
    second = tab("second tab", host.context)
    assert second.evaluate(OPEN) == "second-tab"
    second.close()
    phones = []
    for name, avatar in (("Lee", "crown"), ("Jo", "bolt"), ("Max", "star")):
        phone = tab(name)
        phone.evaluate(CONNECT, room)
        phone.wait_for_function("() => phone.status().state === 'ready'")
        phone.evaluate("profile => phone.join(profile)", {"name": name, "avatar": avatar})
        phone.wait_for_function("() => phone.status().state === 'joined'")
        phones.append(phone)
    host.wait_for_function("() => game().seats.length === 3")
    print("PASS: one host tab and three phone seats", flush=True)
    host.evaluate(START)
    for number in range(1, 7):
        for index, phone in enumerate(phones):
            phone.wait_for_function("""number => view()?.phase?.name === "input" &&
                view().mode.view.number === number""", arg=number, timeout=45000)
            assert phone.evaluate("() => view().mode.view.correct === null")
            assert phone.evaluate("""right => phone.intent('answer',
                view().mode.view.options.findIndex(text => text.startsWith(right ? 'Right' : 'Wrong')))""",
                                  index == 0)
            if number == 1 and index == 0:
                host.wait_for_function("() => game().mode.view.answered.length === 1")
                host.evaluate("() => host.dispatch({type:'pause'})")
                phone.wait_for_function("() => view().paused && view().mode.view.answer !== null")
                answer = phone.evaluate("() => view().mode.view.answer")
                seat = phone.evaluate("() => view().seat.id")
                host.reload()
                assert host.evaluate(OPEN) == room
                assert host.evaluate("() => saved().room === host.room && host.screen().resumed && game().paused")
                host.wait_for_function("() => game().seats.every(seat => seat.connected)")
                phone.reload()
                phone.evaluate(CONNECT, room)
                phone.wait_for_function("() => phone.status().state === 'joined'")
                assert phone.evaluate("() => [view().seat.id, view().mode.view.answer]") == [seat, answer]
                host.evaluate("() => host.dispatch({type:'resume'})")
                for other in phones:
                    other.wait_for_function("() => !view().paused")
                print("PASS: host and phone reload, answer restored", flush=True)
        host.wait_for_function("() => game().phase?.name === 'wheel'")
        phones[0].wait_for_function("() => view().phase?.name === 'wheel' && view().mode.view.isSpinner")
        assert not phones[0].evaluate("() => view().mode.view.canSpin")
        print("PASS: question %d and automatic spin" % number, flush=True)
    host.wait_for_function("() => game().stage === 'final'")
    scores = host.evaluate("() => game().seats")
    assert scores[0]["score"] >= 3000 and scores[0]["rank"] == 1
    for phone in phones:
        phone.wait_for_function("() => view().stage === 'final'")
        assert phone.evaluate("() => view().seats") == scores
    host.evaluate("() => host.close({forget:true})")
    for phone in phones:
        phone.wait_for_function("() => phone.status().reason === 'closed'")
    assert host.evaluate("() => saved() === null")
    if "hub=1" in url:
        assert sockets and all(ws.startswith("ws://127.0.0.1:") and ws.endswith("/hub") for ws in sockets)
    else:
        assert sockets and all(ws.startswith("wss://") and ws.endswith("/mqtt") for ws in sockets)
    assert not errors, "\n".join(errors)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--built", action="store_true")
    parser.add_argument("--relay", action="store_true")
    args = parser.parse_args()
    started = time.monotonic()
    with server(args) as url, sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True, args=["--mute-audio"])
        try:
            run(browser, url)
        finally:
            browser.close()
    print("PASS: final scores agree, room closed, %.1f seconds" % (time.monotonic() - started))


if __name__ == "__main__":
    main()
