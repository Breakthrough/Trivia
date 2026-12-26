# /// script
# requires-python = ">=3.9"
# dependencies = ["playwright>=1.45"]
# ///
"""Offline phone privacy and answer changes. No real room, media or network.

uv run --offline scripts/e2e/phone_privacy.py
"""
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

SITE = Path(__file__).resolve().parents[2] / "site"
BASE = "http://127.0.0.1/"
CHOICES = ["Hidden lion", "Hidden tiger", "Hidden horse", "Hidden duck"]

CHANNEL = """
export function createRelayLink() {
  return {state:"open", onState(fn){}, onMessage(fn){window.receive = fn;},
          send(data){if(data.t==="intent") {calls.push([data.kind,data.value]);packets.push(data);} return true;},
          open(){}, close(){}};
}
"""

SETUP = """async ([choices, quick]) => {
  const seat = {id:"me",name:"Max",rank:1,avatar:"star",score:0,connected:true};
  const other = {...seat,id:"other",name:"Guest",avatar:"ace"};
  const app = document.querySelector("#app");
  const {Controller} = await import("/js/player/controller.js");
  const {html, render} = await import("/js/ui/lib.js");
  window.calls = [];
  window.packets = [];
  let game, phaseId = 0;
  const session = {view:()=>game, intent(kind,value){calls.push([kind,value]);return true;}};
  if (quick) {
    localStorage.setItem("quick.seat.BLFF",JSON.stringify({name:seat.name,avatar:seat.avatar,seat:"a".repeat(32)}));
    await import("/js/quick/phone.js");
  }
  const draw = (away=false) => {
    if (quick) return window.receive({t:"view",view:game});
    render(html`<${Controller} game=${game} session=${session} away=${away} />`, app);
  };
  window.fresh = (id,name,fields={},ms=12000) => {
    const view = {number:1,count:3,question:"Pick one",prompt:"Your reply",options:choices,
      answer:null,correct:null,canChange:true,canPick:true,canGuess:true,open:true,
      choices,artistId:"other",subjectId:"other",role:"guesser",...fields};
    game = {stage:"playing",room:"BLFF",seat,seats:[seat, other],can:{},paused:false,
      phaseId:++phaseId,phase:{name,id:phaseId,totalMs:12000,remainingMs:ms},mode:{id,view}};
    draw();
  };
  window.update = (fields={},clock={},paused=false,away=false) => {
    game = {...game,paused,phase:{...game.phase,...clock},
      mode:{...game.mode,view:{...game.mode.view,...fields}}};
    draw(away);
  };
  window.remount = () => {render(null, app);draw();};
  window.echo = (ack, answer, locked, paused = false) => receive({
    t:"view",answerAck:ack,view:{...game,paused,phase:{...game.phase,locked,remainingMs:locked ? 0 : 250},
      mode:{...game.mode,view:{...game.mode.view,answer}}}
  });
  window.tap = selector => {
    const button = document.querySelector(selector);
    if (!button || button.disabled) throw Error("Unavailable " + selector + " on " + app.innerText);
    button.focus();
    button.click();
  };
}"""


def check(page, quick=False):
    js = page.evaluate
    wait = page.clock.run_for
    js(SETUP, [CHOICES, quick])
    if quick:
        page.wait_for_function("() => Boolean(window.receive)")

    def covered(change=True, secret="Hidden", sending=False):
        content = page.locator("#app").inner_html()
        expected = "Sending..." if sending else "Answer saved"
        assert expected in content and secret not in content, content
        assert ("Answer saved" not in content) == sending, content
        assert page.locator("#change-answer").count() == int(change), content
        assert not page.locator(".answer, .fl-pick, .bluff-option, .ob-option, [aria-pressed=true]").count(), content
        assert not js("() => document.activeElement.matches('.answer, .fl-pick, .bluff-option, .ob-option, input')")
        assert page.locator("[role=timer], [data-countdown]").count() == 1, content
        assert js("() => document.documentElement.scrollWidth <= innerWidth")
        assert secret not in page.locator("#app").aria_snapshot()

    def choose(index, art=False):
        selector = f".fl-pick:nth-child({index + 1})" if art else f".answer[data-option='{index}']"
        js("selector => tap(selector)", selector)
        assert js("calls.at(-1)") == ["answer", index]

    js("fresh('rapid-fire','input')")
    choose(0)
    wait(600)
    js("update({answer:0},{remainingMs:11400})")
    choose(2)
    wait(650)
    js("update({answer:0},{remainingMs:10750})")
    assert "Hidden horse" in page.locator(".selected, .chosen").inner_text()
    assert "Sending..." in page.inner_text("#app")
    wait(360)
    covered(sending=True)
    js("update({}, {}, true); update()")
    covered(sending=True)
    js("update({answer:2})")
    covered()
    js("tap('#change-answer')")
    assert page.locator(".selected, .chosen, .answer[aria-pressed=true]").count() == 0
    choose(3)
    js("update({answer:3})")
    if not quick:
        js("remount()")
    else:
        js("update({}, {}, true); update()")
    covered()
    js("tap('#change-answer'); update({}, {locked:true,remainingMs:0})")
    covered(False)
    js("update({answer:3},{remainingMs:2000,locked:false})")
    covered(False)
    js("fresh('rapid-fire','reveal',{answer:2,correct:2,points:250})")
    assert "Hidden horse" in page.inner_text("#app")
    js("fresh('rapid-fire','input',{answer:1,canChange:false})")
    covered(False)
    if quick:
        js("fresh('rapid-fire','input',{},250)")
        choose(1)
        js("window.first = packets.at(-1).i; echo(first,1,false)")
        choose(2)
        choose(1)
        js("window.last = packets.at(-1).i; echo(first,1,true)")
        covered(False, sending=True)
        wait(650)
        assert js("last > first && packets.at(-1).i === last && packets.filter(p=>p.i===last).length > 1")
        # Matching values on two different picks must not acknowledge the later one.
        js("echo(last,1,true); echo(first,2,false,true)")
        count = js("packets.length")
        wait(800)
        assert js("packets.length") == count and not page.locator(".paused").count()
        covered(False)
        print("PASS  Quick preview, replacement, privacy, stale replies, pause, cutoff and reveal")
        return

    for mode, phase, fields in [
        ("music-year", "input", {"titleOnly": True}),
        ("music-year", "input", {}),
        ("music-year", "identify", {"twoPicks": True}),
        ("music-year", "input", {"twoPicks": True, "songAnswer": 2, "songOptions": ["Private song"] * 4}),
        ("draw", "draw", {})]:
        js("args => fresh(...args)", [mode, phase, fields])
        assert "Private song" not in page.locator("#app").inner_html()
        art = mode == "draw"
        choose(1, art)
        wait(1010)
        covered(sending=True)
        js("update({answer:1})")
        covered()
        js("tap('#change-answer')")
        assert page.locator("[aria-pressed=true]").count() == 0
        choose(3, art)
        js("update({answer:3},{remainingMs:3000})")
        wait(1100)
        covered()
        wait(1910)
        covered(False)
    print("PASS  Rapid Fire, Music Title, Year and both picks, Fine Line and local countdown")

    options = [{"id": f"a{i}", "text": text} for i, text in enumerate(CHOICES, 1)]
    for mode, phase, option, button in [
        ("bluff", "pick", ".bluff-option", "#send-pick"),
        ("open-book", "guess", ".ob-option", "#ob-lock")]:
        js("args => fresh(...args)", [mode, phase, {"options": options, "selection": ""}])
        js(f"tap('{option}')")
        wait(1200)
        assert page.locator(f"{option}[aria-pressed=true]").count() == 1
        js(f"tap('{button}')")
        assert js("calls.at(-1)")[0] == phase
        wait(280)
        js("tap('#change-answer')")
        assert not page.locator(f"{option}[aria-pressed=true]").count()
        js(f"tap('{option}[data-id=a2]')")
        js(f"tap('{button}')")
        assert js("calls.at(-1)")[1]["id"] == "a2"
        wait(1020)
        covered(sending=True)
        js("update({pick:{id:'a1'},selection:'a1',locked:true})")
        covered(sending=True)
        js("update({pick:{id:'a2',double:false},selection:'a2',locked:true})")
        covered()
        js("tap('#change-answer')")
        assert not page.locator(f"{option}[aria-pressed=true]").count()
        js("update({}, {}, false, true)")
        covered(False)
        js("update()")
        covered()

    js("fresh('bluff','write',{draft:'Hidden draft'})")
    wait(1200)
    assert page.input_value("#lie") == "Hidden draft"
    js("tap('#send-lie'); update({submitted:true})")
    wait(1010)
    covered(False)
    js("update({matchedTruth:true})")
    wait(1050)
    assert "500" in page.inner_text("#app") and "Hidden draft" not in page.locator("#app").inner_html()
    js("fresh('bluff','pick',{matchedTruth:true,draft:'Hidden draft'})")
    assert "Sit out" in page.inner_text("#app") and "500" in page.inner_text("#app")
    assert "Hidden draft" not in page.locator("#app").inner_html()
    assert not page.locator("#change-answer").count()
    js("fresh('open-book','forge',{fake:'Hidden forgery',consent:true})")
    js("tap('#ob-forge'); update({forged:true})")
    wait(1010)
    covered(False)
    js("fresh('open-book','answers',{consent:true,sheet:['Hidden secret'],prompts:['Prompt']})")
    js("tap('#ob-submit')")
    wait(1010)
    covered(False, sending=True)
    js("update({submitted:true})")
    covered(False)
    js("fresh('open-book','guess',{role:'subject',mine:'Hidden secret',canWithdraw:true})")
    assert "Hidden secret" not in page.locator("#app").inner_html()
    assert page.locator("#ob-withdraw").is_enabled()
    js("fresh('open-book','consent',{consent:null}); tap('#ob-in')")
    wait(1200)
    assert page.locator("#ob-out").is_enabled()
    print("PASS  Votes, prior selections, drafts, private submissions, withdrawal and consent")


def main():
    errors = []

    def serve(route):
        url = route.request.url
        path = urlsplit(url).path
        if not url.startswith(BASE) or ".." in path:
            errors.append(url)
            route.abort()
        elif path == "/":
            route.fulfill(content_type="text/html", body=html)
        elif path == "/js/net/relay-link.js":
            route.fulfill(content_type="text/javascript", body=CHANNEL)
        elif path == "/js/shared/crypto.js":
            route.fulfill(content_type="text/javascript", body="export async function deriveRoomKeys(){return {}}")
        else:
            route.fulfill(path=SITE / path.lstrip("/"))

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--mute-audio"])
        for quick in (False, True):
            page = browser.new_page(viewport={"width": 360, "height": 760})
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.route("**/*", serve)
            start = datetime(2026, 1, 1, tzinfo=timezone.utc)
            page.clock.install(time=start)
            page.clock.pause_at(start + timedelta(seconds=1))
            html = (SITE / ("quick/index.html" if quick else "index.html")).read_text(encoding="utf-8")
            html = html.replace('<script type="module"', '<script type="application/json"').replace("../", "/")
            page.goto(BASE + "?join=BLFF")
            check(page, quick)
            assert not errors, errors
            page.close()
        browser.close()


if __name__ == "__main__":
    main()
