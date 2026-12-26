# /// script
# requires-python = ">=3.9"
# dependencies = ["playwright"]
# ///
"""Exercise Afterparty on synthetic host finals without a room, audio or a server.

    uv run --offline scripts/e2e/afterparty.py
"""

import base64
import re
import struct
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

SITE = Path(__file__).resolve().parents[2] / "site"
BASE = "http://127.0.0.1/"

# Render the actual Room with short, synthetic score histories. Record text as
# it goes to the canvas, since a PNG byte search cannot detect painted words.
FIXTURE = r"""async kind => {
  const { h, render } = await import("/js/ui/lib.js");
  const { Room } = await import("/js/host/room-view.js");
  const { createAfterpartyStats } = await import("/js/host/afterparty-stats.js");
  const { AVATARS } = await import("/js/shared/avatars.js");
  const { ranks } = await import("/js/game/scoring.js");
  const roundRect = CanvasRenderingContext2D.prototype.roundRect;
  CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, ...args) {
    if (this.canvas.closest(".party-dialog") && w < 10 && y < 100 && h > 10) {
      this.canvas.barsLeft = Math.min(x, this.canvas.barsLeft ?? Infinity);
    }
    return roundRect.call(this, x, y, w, h, ...args);
  };
  const drawText = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (value, ...args) {
    if (this.canvas.closest(".party-dialog")) (this.canvas.labels ??= []).push(String(value));
    if (value === "AFTERPARTY") this.canvas.titleRight = args[0] + args[2];
    return drawText.call(this, value, ...args);
  };
  const mix = kind === "mix";
  const players = AVATARS.slice(0, mix ? 10 : 3).map(({ id }, i) => ({
    id: "PRIVATE-seat-" + i, name: mix ? "W".repeat(15) + i : ["Lee", "Sam & Jo", "<i>Alex</i>"][i],
    connected: true, avatar: id, draft: "PRIVATE-draft"
  }));
  const ids = players.map(p => p.id);
  const turns = [
    ["bluff", { reveal: [{ truth: false, text: "PRIVATE-bluff", writers: [ids[1]], pickers: [ids[0]] }],
      missedDoubles: [ids[0]] }],
    ["music-year", { title: "PRIVATE-song", streaks: Object.fromEntries(ids.map(id => [id, 1])) }],
    ["rapid-fire", { spinnerId: ids[3] }],
    ["draw", { artistId: ids[2], right: 9, ink: ["PRIVATE-sketch"] }],
    ["open-book", { reveal: [{ truth: true, text: "PRIVATE-reply", pickers: ids.slice(1) }] }]
  ].slice(0, mix ? 5 : 1);
  const show = { modes: turns.map(([id]) => ({ id })), index: 0, length: "short",
    ...(mix ? { cycles: 1, round: 1, rounds: turns.length } : {}) };
  const game = { room: "BKTR", tone: "family", paused: false, stage: "playing", phaseId: 0,
    phase: { name: "scores" }, actions: { start: true }, show, leadId: ids[0] };
  const tracker = createAfterpartyStats();
  for (const [index, [id, view]] of turns.entries()) {
    game.phaseId++;
    show.index = index;
    if (mix) show.round = index + 1;
    game.mode = { id, view: { number: 1, ...view } };
    game.seats = players.map((p, i) => ({ ...p, score: kind === "empty" ? 0 :
      index ? 1250 * index : [-500, 500, 0][i] || 0 }));
    const rank = ranks(game.seats);
    for (const seat of game.seats) seat.rank = rank[seat.id];
    if (kind !== "empty") tracker.sync(game);
  }
  Object.assign(game, { stage: "final", phase: null, mode: null, phaseId: game.phaseId + 1 });
  const recap = tracker.sync(game);
  const setup = { selected: mix ? "mix" : "bluff", lineup: turns.map(([id]) => id).join(","),
    cycles: 1, length: "short", bluffLevel: "medium", decoyMode: "blend", mix: "party",
    source: "text", targetCount: 5, guessMode: "year", difficulty: "easy" };
  const screen = { game, room: game.room, links: [], locked: false };
  const root = document.getElementById("app");
  root.textContent = "";
  render(h(Room, { screen, setup, recap, site: location.origin, flagCount: 0,
    actions: { voiceEnabled: () => false, editSongs() {} } }), root);
  return { standings: [...game.seats].sort((a, b) => a.rank - b.rank), awards: recap.awards };
}"""


def check_card(page, kind, width, height):
    page.set_viewport_size({"width": width, "height": height})
    page.goto(BASE + "host/")
    fixture = page.evaluate(FIXTURE, kind)
    seats, awards = fixture["standings"], fixture["awards"]
    assert len(awards) == {"mix": 7, "standalone": 2, "empty": 0}[kind], awards
    trigger = page.get_by_role("button", name="Afterparty")
    dialog = page.get_by_role("dialog", name="Afterparty")
    expect(trigger).to_be_visible()
    trigger.focus()
    page.keyboard.press("Enter")
    expect(dialog).to_be_visible()
    page.keyboard.press("Escape")
    expect(dialog).to_have_count(0)
    expect(trigger).to_be_focused()
    trigger.click()
    expect(dialog).to_be_visible()
    canvas = dialog.locator("canvas")
    expect(canvas).to_be_visible()
    layout = dialog.evaluate("""el => {
      const section = el.querySelector("section");
      const box = el.getBoundingClientRect();
      return {
        onScreen: box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight,
        fits: el.scrollWidth <= el.clientWidth + 1 && section.scrollWidth <= section.clientWidth + 1,
        visible: section.clientHeight > 0 && section.getBoundingClientRect().bottom <= box.bottom,
        still: !el.getAnimations({subtree: true}).length
      };
    }""")
    assert all(layout.values()), (kind, width, layout)
    accessible = dialog.locator("section").text_content()
    assert canvas.evaluate("el => el.barsLeft >= el.titleRight + 12"), "waveform crowds the card title"
    labels = canvas.evaluate("el => el.labels")
    assert "P A R T Y" in labels and "LINE" in labels and any("PARTY LINE" in label for label in labels)
    for private in ("PRIVATE-", "BKTR"):
        assert private not in accessible and private not in " ".join(labels), private
    assert not dialog.locator("i").count(), "A player's name was interpreted as markup"
    assert [label for label in labels if label.startswith("#")] == ["#" + str(s["rank"]) for s in seats]
    for seat in seats:
        name = seat["name"]
        score = f"{seat['score']:,}".replace("-", "\u2212")
        count = 1 + sum(seat["id"] in a["seatIds"] for a in awards)
        assert labels.count(name) == accessible.count(name) == count, (kind, name, count)
        assert score in labels and f"{seat['rank']}. {name}, {score} points" in accessible
    assert ("AWARDS" in labels) == bool(awards)
    for award in awards:
        assert award["title"].upper() in labels and award["title"] in accessible
        assert award["detail"] in labels and award["detail"] in accessible

    with page.expect_download() as pending:
        dialog.get_by_role("button", name="Save group card").click()
    download = pending.value
    assert download.suggested_filename == "party-line-afterparty.png"
    data = download.path().read_bytes()
    assert data.startswith(b"\x89PNG\r\n\x1a\n")
    size = struct.unpack(">II", data[16:24])
    assert size[0] == (2000 if width >= 690 and awards else 1000) and size[1] >= 800, size
    assert data == base64.b64decode(canvas.evaluate("el => el.toDataURL().split(',')[1]"))
    download.delete()
    dialog.get_by_role("button", name="Done").click()
    expect(dialog).to_have_count(0)
    expect(trigger).to_be_focused()
    assert page.evaluate("localStorage.length + sessionStorage.length") == 0
    print(f"PASS  {kind} at {width}x{height}, {len(seats)} players, {len(awards)} awards, PNG {size[0]}x{size[1]}")


def main():
    # Preserve the host stylesheet order, without executing the session entry point.
    host = (SITE / "host" / "index.html").read_text(encoding="ascii")
    shell = re.sub(r"<script\b[^>]*></script>", "", host)
    types = {".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".webp": "image/webp"}
    files = {BASE + path.relative_to(SITE).as_posix(): path for folder in ("js", "css", "img")
             for path in (SITE / folder).rglob("*") if path.suffix in types}
    errors = []

    def serve(route):
        url = route.request.url
        if url == BASE + "host/":
            route.fulfill(content_type="text/html", body=shell)
        elif url in files:
            path = files[url]
            route.fulfill(content_type=types[path.suffix], path=path)
        else:
            errors.append(f"Unexpected request {url}")
            route.abort()

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--mute-audio"])
        page = browser.new_page(offline=True, service_workers="block", reduced_motion="reduce")
        page.set_default_timeout(5000)
        page.route("**/*", serve)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
        for case in [("standalone", 1024, 720), ("mix", 1280, 720), ("mix", 390, 740), ("empty", 320, 568)]:
            check_card(page, *case)
            assert not errors, errors
        browser.close()


if __name__ == "__main__":
    main()
