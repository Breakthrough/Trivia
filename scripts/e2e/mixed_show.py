# /// script
# requires-python = ">=3.8"
# dependencies = ["playwright", "pillow", "zxing-cpp"]
# ///
"""Play a rotating Mix on a muted local host and three isolated phone pages.

uv run --offline scripts/e2e/mixed_show.py
uv run --offline scripts/e2e/mixed_show.py --cycles 1 --reconnect

The test uses real controllers on the local hub, with silent WAV fixtures
for the host's blind music rounds.
"""

import argparse
import json
import time
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from five_game import GAMES, NAMES, PACKS, ROOT, Party
from session_e2e import server


ORDER = ("bluff", "music-year", "rapid-fire", "draw", "open-book")
LABELS = {"bluff": "Hogwash", "music-year": "Music", "rapid-fire": "Rapid Fire", "draw": "Fine Line", "open-book": "Open Book"}
CUES = {"bluff": "mixlies", "music-year": "mixmusic", "rapid-fire": "mixtrivia", "draw": "mixdraw", "open-book": "mixbook"}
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
    def tab(self, browser, label, phone):
        page = super().tab(browser, label, phone)

        def check_response(response):
            if response.status >= 400:
                self.errors.append(f"{label} HTTP {response.status} {urlsplit(response.url).path}")

        page.on("response", check_response)
        return page

    def configure(self, cycles):
        host, lead = self.host, self.lead
        self.choose("selected", "music-year")
        self.add_audio()
        self.choose("guessMode", "both")
        host.click("#choose-mix")
        lead.click("#lineup-all")
        for game in GAMES:
            host.wait_for_selector(f'[name=lineup][value="{game}"][aria-pressed=true]')
        host.click("#lineup-clear")
        lead.wait_for_selector("#lineup-clear:disabled")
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
        for phase in ("identify", "input"):
            self.phase(phase, True)
            clue = self.lead.text_content("#question")
            labels = self.lead.locator(".answer-text").all_text_contents()
            assert len(set(labels)) == 4
            if phase == "identify":
                song = self.playing_song()
                assert clue == "Listen closely" and all(" / " in label for label in labels)
                right = song["title"] + " / " + song["artist"]
            else:
                assert self.playing_song() == song
                assert song["title"] not in clue and song["artist"] not in clue
                year = song["year"]
                right = str(year) if str(year) in labels else f"{year // 10 * 10}s"
            assert right in labels, (right, labels)
            for offset, page in enumerate(self.phones):
                assert page.locator(".answer-text").all_text_contents() == labels
                page.click(f'.answer[data-option="{(labels.index(right) + offset) % 4}"]')
        self.phase("reveal", True)
        assert self.lead.text_content(".answer.right .answer-text") == right
        assert song["title"] + " / " + song["artist"] in self.lead.text_content("#question")
        return 2000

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
        cues = {}
        for folder, prefix in (("music", ""), ("cohost", "Rae \u00b7 ")):
            manifest = json.loads((ROOT / "site/audio" / folder / "manifest.json").read_text(encoding="utf-8"))
            cues.update({prefix + clip["text"]: clip["id"].split(".")[1] for clip in manifest["clips"]})
        previous = [0] * len(NAMES)
        for cycle in range(cycles):
            for offset, game in enumerate(ORDER, 1):
                self.host.wait_for_selector(f'.room[data-mode="{game}"][data-stage="playing"]')
                turn, total = cycle * len(ORDER) + offset, cycles * len(ORDER)
                progress = self.host.inner_text(f'.room-sub[data-mix-round="{turn}"]')
                assert f"{turn}/{total}" in progress, progress
                assert ("Last turn" if turn == total else "Up next") in progress, progress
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
                headline = self.host.inner_text(".mix-next strong")
                if turn < total:
                    following = ORDER[offset % len(ORDER)]
                    assert headline == LABELS[following], (turn, headline, following)
                    self.host.wait_for_function("document.querySelector('.event-caption')?.textContent?.length > 0", timeout=2500)
                    line = cues[self.host.text_content(".event-caption")]
                    assert not line.startswith("mix") or line == CUES[following], (turn, line, following)
                    assert line not in ("last", "half", "final", "next"), (turn, line)
                    assert self.host.evaluate("speech.at(-1)?.phase === 'scores'")
                else:
                    assert headline == "Final scores coming up", headline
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
        self.host.wait_for_function("document.querySelector('.event-caption')?.textContent?.length > 0", timeout=2500)
        final = cues[self.host.text_content(".event-caption")]
        assert final == ("tie" if previous.count(max(previous)) > 1 else "mixfinish"), final
        assert self.host.evaluate("speech.filter(clip => clip.phase === 'scores').length") == total - 1
        print("PASS voiced Mix transitions, correct next game and final sign-off", flush=True)
        history = self.host.evaluate("turns")
        assert all(row["stage"] != "between" for row in history)
        assert [row["mode"] for row in history if row["phase"] == "scores"] == list(ORDER) * cycles
        assert [row["mode"] for row in history if row["phase"] == "intro"] == list(ORDER)
        assert sum(row["phase"] == "consent" for row in history) == 1
        assert set(self.sockets) == {self.base.replace("http:", "ws:") + "hub"}
        self.check()

    def reconnect(self):
        """Start again from final scores, then leave the game short of one player."""
        host, third = self.host, self.phones[2]
        host.click("#lineup-clear")
        host.click("button[name=lineup][value=rapid-fire]")
        host.click("button[name=lineup][value=bluff]")
        host.check('input[name=cycles][value="2"]')
        host.click("#play-again")
        host.wait_for_selector(".room[data-mode=rapid-fire]")
        host.click("#tool-pause")
        host.wait_for_selector("#resume-game")
        # Leave the hub while keeping this tab's seat for a normal reconnect.
        third.goto(self.base + "img/icon.svg")
        host.wait_for_selector(".seat.is-away", timeout=18000)
        host.click("#resume-game")
        host.get_by_role("button", name="Skip game", exact=True).click()
        host.get_by_role("button", name="Really skip?", exact=True).click()
        host.wait_for_selector(".room[data-stage=between]")
        resume = host.get_by_role("button", name="Continue mix", exact=True)
        assert resume.is_disabled() and "3" in host.inner_text(".between-line")
        print("PASS waiting for a third player instead of ending the Mix", flush=True)
        third.goto(self.join_url)
        third.wait_for_selector(".controller[data-stage=between]")
        host.wait_for_selector(".body-actions .btn-primary:enabled")
        resume.click()
        host.wait_for_selector(".room[data-mode=bluff]")
        self.phase("intro", True)
        assert self.scores() == [0, 0, 0]
        print("PASS phone rejoined and the host continued the same Mix", flush=True)
        host.get_by_role("button", name="End show", exact=True).click()
        host.get_by_role("button", name="Really end?", exact=True).click()
        host.wait_for_selector(".room[data-stage=final]")
        host.click("#play-again")
        host.wait_for_selector(".room[data-mode=rapid-fire]")
        self.phase("intro", True)
        assert self.scores() == [0, 0, 0] and "1/4" in host.inner_text(".room-sub")
        self.check()
        print("PASS early end and replay with the same order and fresh scores", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--cycles", type=int, choices=range(1, 5), default=2, help="Questions per game (default 2)")
    parser.add_argument("--reconnect", action="store_true", help="Also test a wait for players and replay")
    args = parser.parse_args()
    args.relay = args.built = False
    started = time.monotonic()
    with server(args) as url, sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True, args=["--mute-audio"])
        try:
            party = MixedParty(browser, url.split("test/")[0], None)
            party.join()
            party.mix(args.cycles)
            if args.reconnect:
                party.reconnect()
        finally:
            browser.close()
    print(f"PASS automatic Mix through final standings in {time.monotonic() - started:.1f}s")


if __name__ == "__main__":
    main()
