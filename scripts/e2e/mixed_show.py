# /// script
# requires-python = ">=3.8"
# dependencies = ["playwright", "pillow", "zxing-cpp"]
# ///
"""Play a rotating Mix on a muted local host and three isolated phone pages.

uv run --offline scripts/e2e/mixed_show.py
uv run --offline scripts/e2e/mixed_show.py --cycles 1

The local hub and the built-in text packs are the only sources. The test
uses real controllers and checks progress through the visible screens.
"""

import argparse
import json
import time

from playwright.sync_api import sync_playwright

from five_game import GAMES, NAMES, PACKS, Party
from session_e2e import server


ORDER = ("bluff", "music-year", "rapid-fire", "draw", "open-book")
REPLIES = ("amber kite", "cobalt lantern", "tangerine comet", "violet magnolia")

# Hold the lead's outgoing traffic on the local hub for part of one vote.
# Release the original sends in order, including retries, without reading them.
DELAY = """
() => {
  const send = WebSocket.prototype.send;
  const pending = [];
  WebSocket.prototype.send = function (...args) {
    pending.push(() => send.apply(this, args));
  };
  window.releaseTraffic = () => {
    WebSocket.prototype.send = send;
    delete window.releaseTraffic;
    for (const deliver of pending) deliver();
    return pending.length;
  };
}
"""

TRACK = """
() => {
  const turns = window.turns = [];
  new MutationObserver(() => {
    const room = document.querySelector(".room");
    if (!room) return;
    const { stage, mode, phase } = room.dataset;
    const last = turns.at(-1);
    if (!last || last.stage !== stage || last.mode !== mode || last.phase !== phase) {
      turns.push({stage, mode, phase});
    }
  }).observe(document.body, {subtree:true, childList:true, attributes:true,
    attributeFilter:["data-stage", "data-mode", "data-phase"]});
}
"""


def points(text):
    return int(text.split()[0].replace(",", "").replace("\u2212", "-"))


class MixedParty(Party):
    def configure(self, cycles):
        host, lead = self.host, self.lead
        host.click("#choose-mix")
        lead.click("#lineup-all")
        for game in GAMES:
            host.wait_for_selector(f'[name=lineup][value="{game}"][aria-pressed=true]')
        host.click("#lineup-clear")
        lead.wait_for_selector("#lead-start:disabled")
        assert host.is_disabled("#start-game")
        for index, game in enumerate(ORDER):
            card = f'.setup-card[name=lineup][value="{game}"]'
            lead.click(card)
            lead.wait_for_selector(card + "[aria-pressed=true]")
            host.wait_for_selector(card + "[aria-pressed=true]")
            for page in (lead, host):
                assert page.text_content(card + " em") == str(index + 1)
            if not index:
                assert lead.is_disabled("#lead-start") and host.is_disabled("#start-game")
        other = 1 if cycles != 1 else 2
        host.check(f'input[name=cycles][value="{other}"]')
        lead.wait_for_selector(f'button[name=cycles][value="{other}"][aria-pressed=true]')
        self.choose("cycles", str(cycles))
        host.wait_for_selector(f'input[name=cycles][value="{cycles}"]:checked')
        for phone in self.phones[1:]:
            assert not phone.locator("#choose-mix, #lead-start, [name=lineup]").count()
        host.evaluate(TRACK)
        lead.click("#lead-start")
        host.wait_for_selector(f'.room[data-stage="playing"][data-mode="{ORDER[0]}"]')
        print("PASS Mix choices, ordered games and cycle count synchronized", flush=True)

    def scores(self):
        rows = self.host.locator(".seat[data-seat]").evaluate_all("""rows => rows.map(row => [
            row.querySelector(".seat-name").textContent,
            row.querySelector(".seat-score").textContent
        ])""")
        board = {name: points(value) for name, value in rows}
        phones = {name: points(page.inner_text(".profile .score")) for page, name in zip(self.phones, NAMES)}
        assert board == phones, (board, phones)
        return [board[name] for name in NAMES]

    def trivia(self, delayed):
        self.phase("input", True)
        clue = self.lead.text_content("#question")
        rows = json.loads((PACKS / "trivia.json").read_text(encoding="utf-8"))
        labels = self.lead.locator(".answer-text").all_text_contents()
        right = next(row["a"] for row in rows if row["q"] == clue and row["a"] in labels)
        index = labels.index(right)
        # The lead first saves a wrong answer. No other player chooses the right one.
        self.lead.click(f'.answer[data-option="{(index + 1) % 4}"]')
        self.lead.wait_for_selector("#change-answer")
        self.lead.wait_for_selector('.answer-saved h1:text-is("Answer saved")')
        assert not self.lead.locator(".answer").count()
        self.lead.click("#change-answer")
        assert not self.lead.locator(".answer[aria-pressed=true]").count()
        for offset, page in enumerate(self.phones[1:], 2):
            page.click(f'.answer[data-option="{(index + offset) % 4}"]')
        if delayed:
            self.host.wait_for_function("() => document.querySelector('.timer-count')?.textContent === '2'")
            self.lead.evaluate(DELAY)
        try:
            self.lead.click(f'.answer[data-option="{index}"]')
            if delayed:
                self.host.wait_for_function("() => document.querySelector('.timer-count')?.textContent === '0'")
                self.lead.wait_for_function("""() => document.querySelector('.answer-saved .timer-count')?.textContent === '0'
                    && !document.querySelector('#change-answer')""")
                # Cross another full 100 ms host tick after both interpolated clocks hit zero.
                self.lead.wait_for_timeout(150)
                assert self.lead.text_content(".answer-saved h1") == "Sending..."
                assert self.host.is_visible('.room[data-phase="input"] .question[data-revealed="false"]')
        finally:
            if delayed:
                assert self.lead.evaluate("releaseTraffic()") > 0
        self.phase("reveal", True)
        assert self.lead.text_content(".answer.right[aria-pressed=true] .answer-text") == right
        self.phase("wheel", True)
        assert "You were fastest!" in self.lead.text_content(".controller")
        if delayed:
            print("PASS final pick arrived during the zero-second lock and earned the spin", flush=True)

    def music(self):
        rows = json.loads((PACKS / "music-year.json").read_text(encoding="utf-8"))
        self.host.wait_for_selector('.room[data-phase="identify"], .room[data-phase="input"]', timeout=30000)
        both = self.host.get_attribute(".room", "data-phase") == "identify"
        song = None
        for phase in ("identify", "input") if both else ("input",):
            self.phase(phase, True)
            clue = self.lead.text_content("#question")
            labels = self.lead.locator(".answer-text").all_text_contents()
            assert len(set(labels)) == 4
            if song is None:
                song = next(row for row in rows if (row["artist"] == clue and row["title"] in labels)
                            or row["title"] + " / " + row["artist"] == clue)
            year = song["year"]
            right = next(label for label in (song["title"], str(year), f"{year // 10 * 10}s") if label in labels)
            for offset, page in enumerate(self.phones):
                assert page.locator(".answer-text").all_text_contents() == labels
                page.click(f'.answer[data-option="{(labels.index(right) + offset) % 4}"]')
        self.phase("reveal", True)
        assert self.lead.text_content(".answer.right .answer-text") == right
        return 2000 if both else 1000

    def spotlight(self, cycle, cycles):
        if cycle == 0:
            self.phase("consent", True)
            self.lead.click("#ob-in")
            for page in self.phones[1:]:
                page.click("#ob-out")
            self.phase("answers", True)
            for reply in REPLIES[:cycles]:
                self.lead.fill("#ob-answer", reply)
                self.lead.click("#ob-next")
            self.lead.click("#ob-submit")
        self.phase("reading", True)
        for page in [self.host] + self.phones:
            shown = page.inner_text("body").casefold()
            assert not any(reply in shown for reply in REPLIES)
        self.phase("guess", True)
        assert not self.lead.locator(".ob-option").count()
        for page in self.phones[1:]:
            page.locator(".ob-option").filter(has_text=REPLIES[cycle]).click()
            page.click("#ob-lock")
        self.phase("reveal", True)
        answer = self.host.inner_text('.ob-choice[data-truth="true"] .ob-choice-text')
        assert answer.casefold() == REPLIES[cycle]

    def mix(self, cycles):
        self.configure(cycles)
        previous = [0] * len(NAMES)
        for cycle in range(cycles):
            for offset, game in enumerate(ORDER, 1):
                self.host.wait_for_selector(f'.room[data-mode="{game}"][data-stage="playing"]')
                turn, total = cycle * len(ORDER) + offset, cycles * len(ORDER)
                progress = self.host.inner_text(f'.room-sub[data-mix-round="{turn}"]')
                assert f"{turn}/{total}" in progress, progress
                assert ("Last turn" if turn == total else "Next up") in progress, progress
                if game == "bluff":
                    self.bluff()
                elif game == "music-year":
                    award = self.music()
                elif game == "rapid-fire":
                    self.trivia(delayed=cycle == 0)
                elif game == "draw":
                    self.draw()
                else:
                    self.spotlight(cycle, cycles)
                self.phase("scores", True)
                current = self.scores()
                changes = [after - before for after, before in zip(current, previous)]
                if game == "bluff":
                    assert changes == [0, 500, 500], changes
                elif game == "music-year":
                    assert changes == [award, 0, 0], changes
                elif game == "open-book":
                    assert changes == [1500, 1500, 1500], changes
                elif game == "draw":
                    assert min(changes) > 0, changes
                else:
                    assert changes[0] > 0, changes
                previous = current
                print(f"PASS cycle {cycle + 1} {game} and shared scores {current}", flush=True)
        self.host.wait_for_selector('.room[data-stage="final"]')
        for page in self.phones:
            page.wait_for_selector('.controller[data-stage="final"]')
        assert self.scores() == previous
        history = self.host.evaluate("turns")
        assert all(row["stage"] != "between" for row in history)
        assert [row["mode"] for row in history if row["phase"] == "scores"] == list(ORDER) * cycles
        assert [row["mode"] for row in history if row["phase"] == "intro"] == list(ORDER)
        assert sum(row["phase"] == "consent" for row in history) == 1
        assert set(self.sockets) == {self.base.replace("http:", "ws:") + "hub"}
        self.check()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cycles", type=int, choices=range(1, 5), default=2)
    parser.add_argument("--built", action="store_true", help="Build and serve _site")
    args = parser.parse_args()
    args.relay = False
    started = time.monotonic()
    with server(args) as url, sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True, args=["--mute-audio"])
        try:
            party = MixedParty(browser, url.split("test/")[0], None)
            party.join()
            party.mix(args.cycles)
        finally:
            browser.close()
    print(f"PASS automatic Mix through final standings in {time.monotonic() - started:.1f}s")


if __name__ == "__main__":
    main()
