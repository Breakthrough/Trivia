# /// script
# requires-python = ">=3.9"
# dependencies = ["playwright"]
# ///
"""Check Bluff answer sizes in the real host and phone views, with no live room.

    uv run --offline scripts/e2e/answer_type.py
"""

import re
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

SITE = Path(__file__).resolve().parents[2] / "site"
BASE = "http://127.0.0.1/"

PICK = r"""async ({ phone, full }) => {
  const { h, render } = await import("/js/ui/lib.js");
  const { createGame, reduce, hostView, seatView } = await import("/js/game/engine.js");
  const { modes } = await import("/js/game/modes/index.js");
  const { AVATARS } = await import("/js/shared/avatars.js");
  const lies = ["TEACHER", "US AMBASSADOR TO FRANCE", "EDITOR OF TIME MAGAZINE",
    "A MEMBER OF PARLIAMENT", "SECRETARY OF WAR PROCUREMENT", "MAYOR OF PRINCETON",
    "DIRECTOR OF UNESCO", "PRESIDENT OF HARVARD", "HEAD OF THE RED CROSS", "UN SECRETARY-GENERAL"];
  const item = { id: "test", tone: "family", truth: "PRESIDENT OF ISRAEL", lies: [],
    prompt: "In 1952, a diplomat asked Albert Einstein if he would be willing to serve as ____. Einstein declined." };
  let state = createGame("BKTR", 234);
  const send = event => { state = reduce(state, event, modes).state; };
  for (const [i, avatar] of AVATARS.slice(0, full ? 10 : 6).entries()) {
    send({ type: "seatJoined", seat: { id: "p" + i, name: avatar.name, avatar: avatar.id } });
  }
  const lineup = ["rapid-fire", "music-year", "bluff", "draw", "open-book"];
  const items = Object.fromEntries(lineup.map(id => [id, [item, item]]));
  items["rapid-fire"] = Array(2).fill({ ...item, q: "First", a: "A", w: ["B", "C", "D"] });
  items["music-year"] = Array(2).fill({ ...item, year: 2001, title: "Second", artist: "Artist" });
  send({ type: "startShow", modes: lineup, items, cycles: 2, length: "short" });
  for (let i = 0; i < 4; i++) send({ type: "skipQuestion" });
  const tick = { type: "tick", ms: 60000 };
  send(tick);
  send(tick);
  for (const [i, value] of lies.slice(0, full ? 10 : 5).entries()) {
    send({ type: "intent", phaseId: state.phase.id, seatId: "p" + i, kind: "write", value });
  }
  send(tick);
  if (state.phase.name !== "pick") throw Error(state.phase.name);
  const root = document.getElementById("app");
  root.textContent = "";
  if (phone) {
    const { Controller } = await import("/js/player/controller.js");
    const game = seatView(state, modes, full ? "p9" : "p5");
    render(h(Controller, { game, session: {}, away: false }), root);
  } else {
    const { Room } = await import("/js/host/room-view.js");
    const screen = { room: state.room, links: [], game: hostView(state, modes) };
    render(h(Room, { screen, site: location.origin, flagCount: 0, actions: { voiceEnabled: () => false } }), root);
  }
  return [item.truth, ...lies.slice(0, full ? (phone ? 9 : 10) : 5)];
}"""

MEASURE = r"""async phone => {
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const list = document.querySelector(phone ? ".pick-list" : ".bluff-options");
  list.scrollTop = 0;
  const selector = phone ? ".bluff-option bdi" : ".bluff-options bdi";
  const labels = Array.from(document.querySelectorAll(selector), label => {
    const cell = label.parentElement;
    const box = cell.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(label.firstChild);
    const lines = Array.from(range.getClientRects());
    const fits = lines.every(r => r.left >= box.left - 1 && r.right <= box.right + 1 &&
      r.top >= box.top - 1 && r.bottom <= box.bottom + 1);
    const block = label.getBoundingClientRect();
    const centered = Math.abs(block.top + block.bottom - box.top - box.bottom) < 3 &&
      lines.every(r => Math.abs(r.left + r.right - box.left - box.right) < 3);
    return { text: label.textContent, size: getComputedStyle(label).fontSize, lines: lines.length, fits, centered };
  });
  const sub = document.querySelector(".room-sub");
  const gap = sub && document.querySelector(".timer").getBoundingClientRect().top - sub.getBoundingClientRect().bottom;
  const bounds = list.getBoundingClientRect();
  if (phone) list.scrollTop = list.scrollHeight;
  const last = list.lastElementChild.getBoundingClientRect();
  const reachable = list.scrollWidth <= list.clientWidth + 1 && last.top >= bounds.top - 1 &&
    last.bottom <= bounds.bottom + 1 && last.bottom <= innerHeight + 1;
  list.scrollTop = 0;
  return { labels, gap, sub: sub?.textContent, reachable };
}"""


def main():
    out = Path(tempfile.mkdtemp(prefix="studio-answer-type-"))
    print("Screenshots in", out, flush=True)
    types = {".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".webp": "image/webp"}
    files = {BASE + path.relative_to(SITE).as_posix(): path for folder in ("js", "css", "img")
             for path in (SITE / folder).rglob("*") if path.suffix in types}
    errors = []

    def serve(route):
        url = route.request.url
        if url in (BASE, BASE + "host/"):
            html = (SITE / url[len(BASE):] / "index.html").read_text(encoding="ascii")
            route.fulfill(content_type="text/html", body=re.sub(r"<script\b[^>]*></script>", "", html))
        elif url in files:
            route.fulfill(content_type=types[files[url].suffix], path=files[url])
        else:
            errors.append("Unexpected request " + url)
            route.abort()

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--mute-audio"])
        page = browser.new_page(offline=True, service_workers="block", reduced_motion="reduce")
        page.route("**/*", serve)
        page.on("pageerror", lambda error: errors.append(str(error)))
        for phone in (False, True):
            for full in (False, True):
                page.goto(BASE if phone else BASE + "host/")
                expected = page.evaluate(PICK, {"phone": phone, "full": full})
                sizes = [(390, 844), (320, 568)] if phone else [(1920, 1080), (1280, 720), (1024, 620)]
                for width, height in sizes:
                    page.set_viewport_size({"width": width, "height": height})
                    result = page.evaluate(MEASURE, phone)
                    labels = result["labels"]
                    name = f"{'phone' if phone else 'host'}-{width}-{len(expected)}"
                    page.screenshot(path=str(out / (name + ".png")))
                    assert sorted(row["text"] for row in labels) == sorted(expected), name
                    assert result["reachable"], name
                    assert len({row["size"] for row in labels}) == 1, (name, labels)
                    assert any(row["lines"] == 2 for row in labels), (name, labels)
                    for row in labels:
                        assert row["fits"] and row["centered"], (name, row)
                    if not phone:
                        assert result["sub"] == "Mix 3/10 \u00b7 Up next Fine Line" and result["gap"] > 0, (name, result)
                    print("PASS", name, labels[0]["size"], "gap", result.get("gap"), flush=True)
        browser.close()
    assert not errors, errors


if __name__ == "__main__":
    main()
