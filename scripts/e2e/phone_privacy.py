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
  window.joins = [];
  window.leaves = [];
  return {state:"open", onState(fn){window.reopen = () => fn("open");}, onMessage(fn){window.receive = fn;},
          send(data){
            if(data.t==="intent") {calls.push([data.kind,data.value]);packets.push(data);}
            if(data.t==="join") joins.push(data);
            if(data.t==="leave") leaves.push(data);
            return true;
          },
          open(){reopen();}, close(){}};
}
"""

HOST_CHANNEL = """
export function createRelayHost() {
  return {
    onState(fn) { this.state = fn; }, open() { this.state("open"); },
    onLink(add) {
      window.seat = (name, avatar, reclaim=false) => {
        const link = { state:"open", out:[], send(m){this.out.push(m);return true;},
          onMessage(fn){this.receive=fn;}, onState(fn){this.change=fn;},
          disconnect(){this.state="closed";this.change(this.state);} };
        add(link);
        link.receive({t:"join",seat:name.repeat(32),name,avatar,reclaim});
        return link;
      };
    }
  };
}
"""

SETUP = """async ([choices, quick]) => {
  const seat = {id:"me",name:"Max",rank:1,avatar:"star",score:0,connected:true};
  const other = {...seat,id:"other",name:"Guest",avatar:"ace"};
  const app = document.querySelector("#app");
  // Match player/main.js before mounting the real controller.
  if (!quick) app.textContent = "";
  const {Controller} = await import("/js/player/controller.js");
  const {html, render} = await import("/js/ui/lib.js");
  window.calls = [];
  window.packets = [];
  let game, phaseId = 0;
  const session = {view:()=>game, intent(kind,value){calls.push([kind,value]);return true;},
    pending:(id,kind)=>id===game.phaseId && kind===window.unacked};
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
  window.lobby = () => receive({t:"view",view:{...game,phaseId:++phaseId,stage:"lobby",phase:null,mode:null}});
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


def check_choice_layout(page):
    """Wait for the first timer number. Check the last button and whole words."""
    start = page.viewport_size
    page.emulate_media(reduced_motion="reduce")
    for w, h in [(320, 568), (360, 740)]:
        page.set_viewport_size({"width": w, "height": h})
        page.clock.run_for(50)
        for question, label in [
            ("Who traditionally sings out the winning numbers in Spain's Christmas lottery?", "Schoolchildren"),
            ("Wrestlers in sturdy shorts grapple in a ring of sawdust. Which country calls this sport Schwingen?",
             "Liechtenstein")
        ]:
            page.evaluate("""([question, label]) => fresh('rapid-fire', 'input',
                {question, options: ['One', 'Two', 'Three', label]})""", [question, label])
            page.clock.run_for(80)
            answer = page.locator(".answer-text").last
            result = answer.evaluate("""el => {
                const text = document.createRange();
                text.selectNodeContents(el);
                return [text.getClientRects().length, el.parentElement.getBoundingClientRect().bottom,
                        document.documentElement.scrollWidth];
            }""")
            assert result[0] == 1 and result[1] <= h + 1 and result[2] <= w + 1, (w, h, label, result)
    page.set_viewport_size(start)
    page.emulate_media(reduced_motion="no-preference")
    page.clock.run_for(50)
    print("PASS  Whole answers and four visible buttons on small phones with reduced motion")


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
        # A stale pause cannot reopen a real lock.
        js("update({}, {remainingMs:1700}, true); update()")
        assert not page.locator("#change-answer").count()
        # An on-time host pause received after local zero can restore the
        # remaining time, including delivery of an in-flight edit.
        js("fresh('rapid-fire','input',{},250)")
        choose(1)
        wait(1300)
        covered(False, sending=True)
        count = js("packets.length")
        js("update({}, {remainingMs:1200}, true)")
        wait(2000)
        assert js("packets.length") == count
        js("update()")
        assert js("packets.length") > count
        covered(sending=True)
        js("tap('#change-answer')")
        choose(2)
        js("fresh('rapid-fire','input',{},250)")
        wait(1300)
        js("update({}, {remainingMs:1200}, true); update()")
        choose(1)
        print("PASS  Quick preview, replacement, privacy, stale replies, delayed pause, cutoff and reveal")
        js("lobby(); reopen()")
        assert js("joins.at(-1).reclaim")
        js("receive({t:'refused',reason:'removed'}); lobby(); reopen()")
        assert js("!localStorage.getItem('quick.seat.BLFF')")
        assert "host removed" in page.inner_text("#app") and page.locator("#join").is_visible()
        count = js("joins.length")
        wait(3000)
        assert js("joins.length") == count
        js("tap('[data-avatar=bolt]'); tap('#join'); lobby()")
        assert js("!joins.at(-1).reclaim && joins.at(-1).seat!==joins[0].seat")
        assert js("localStorage.getItem('quick.profile') && localStorage.getItem('quick.seat.BLFF')")
        js("tap('button.quiet-button'); tap('#forget-name'); lobby(); reopen()")
        assert js("leaves.at(-1).seat===joins.at(-1).seat && !localStorage.getItem('quick.profile') && !localStorage.getItem('quick.seat.BLFF')")
        assert page.input_value("#name") == "" and not page.locator(".avatar[aria-pressed=true]").count()
        assert js("joins.length") == count + 1
        page.reload()
        js("async () => {await import('/js/quick/phone.js')}")
        wait(3500)
        assert js("joins.length") == 0 and page.input_value("#name") == ""
        print("PASS  Quick removal, explicit rejoin, Forget, late view and reload")
        return

    check_choice_layout(page)
    for mode, phase, fields in [
        ("rapid-fire", "input", {}),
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
        js("window.unacked = 'answer'")
        choose(2, art)
        choose(1, art)
        assert "Sending..." in page.inner_text("#app") and "Answer saved" not in page.inner_text("#app")
        wait(1010)
        covered(sending=True)
        js("update({}, {}, true); update()")
        covered(sending=True)
        js("remount()")
        covered(sending=True)
        js("window.unacked = null; update()")
        covered()
        js("tap('#change-answer')")
        choose(3, art)
        js("update({answer:3},{remainingMs:3000})")
        wait(1100)
        covered()
        wait(1910)
        covered(False)
    print("PASS  Rapid Fire, Music Title, Year and both picks, Fine Line and local countdown")

    js("fresh('draw','draw',{role:'draw',target:0,ack:0,open:false})")
    wait(100)
    assert "guesses open" in page.inner_text("#app")
    js("""() => {
      const canvas = document.querySelector("canvas");
      canvas.setPointerCapture = () => { throw Error("capture unavailable"); };
      for (const pointerId of [1,2]) {
        canvas.dispatchEvent(new PointerEvent("pointerdown",{pointerId}));
        document.body.dispatchEvent(new PointerEvent("pointerup",{pointerId,bubbles:true}));
      }
    }""")
    js("tap('#fl-undo'); update({open:true})")
    assert page.locator("#fl-undo").is_enabled(), "second stroke blocked after capture failure"
    js("tap('#fl-clear')")
    js("tap('#fl-clear')")
    assert page.locator("#fl-undo").is_disabled() and "guesses open" not in page.inner_text("#app")
    print("PASS  Fine Line outside release after capture failure and Clear after guesses open")

    options = [{"id": f"a{i}", "text": text} for i, text in enumerate(CHOICES, 1)]
    for mode, phase, option, button in [
        ("bluff", "pick", ".bluff-option", "#send-pick"),
        ("open-book", "guess", ".ob-option", "#ob-lock")]:
        # An unlocked tap counts at zero. Preserve the status, never its text.
        js("args => fresh(...args)", [mode, phase, {"options": options, "selection": ""}, 650])
        js(f"tap('{option}')")
        assert "Sending..." in page.inner_text("#app")
        js("update({selection:'a1'},{remainingMs:600})")
        assert "Saved for timeout" in page.inner_text("#app")
        if mode == "bluff":
            js("tap('#double')")
            assert "Standard pick at timeout" in page.inner_text("#app")
        wait(700)
        covered(False)
        js("remount(); update({}, {locked:true,remainingMs:0})")
        covered(False)

        # Tap A, B, A again. The prior echo of A cannot confirm the new tap.
        js("args => fresh(...args)", [mode, phase, {"options": options, "selection": "a1"}])
        js("window.unacked = 'hold'")
        js(f"tap('{option}[data-id=a2]')")
        js(f"tap('{option}[data-id=a1]')")
        assert "Sending..." in page.inner_text("#app") and "Saved for timeout" not in page.inner_text("#app")
        js("update({}, {locked:true,remainingMs:0})")
        covered(False, sending=True)
        js("window.unacked = null; update({selection:'a2'})")
        covered(False, sending=True)
        js("update({selection:'a1'})")
        covered(False)

        js("args => fresh(...args)", [mode, phase, {"options": options, "selection": ""}, 0])
        assert "Time's up" in page.inner_text("#app") and "Hidden" not in page.inner_text("#app")
        js("args => fresh(...args)", [mode, phase, {"options": options, "selection": ""}])
        js(f"tap('{option}')")
        wait(1200)
        assert page.locator(f"{option}[aria-pressed=true]").count() == 1
        js(f"tap('{button}')")
        assert js("calls.at(-1)")[0] == phase
        wait(280)
        js("tap('#change-answer')")
        assert not page.locator(f"{option}[aria-pressed=true]").count()
        count = js("calls.length")
        js(f"tap('{option}[data-id=a2]')")
        assert "Lock in to change" in page.inner_text("#app") and js("calls.length") == count
        js(f"tap('{button}')")
        assert js("calls.at(-1)")[1]["id"] == "a2"
        wait(1020)
        covered(sending=True)
        js("update({pick:{id:'a1'},selection:'a1',locked:true})")
        covered(sending=True)
        js("update({pick:{id:'a2',double:false},selection:'a2',locked:true})")
        covered()
        js("kind => window.unacked = kind", phase)
        for next_id in ("a1", "a2"):
            js("tap('#change-answer')")
            js(f"tap('{option}[data-id={next_id}]')")
            js(f"tap('{button}')")
        wait(1010)
        covered(sending=True)
        js("update({pick:{id:'a1',double:false},selection:'a1'}); window.unacked = null; update()")
        covered(sending=True)
        js("update({pick:{id:'a2',double:false},selection:'a2'})")
        covered()
        js("tap('#change-answer')")
        assert not page.locator(f"{option}[aria-pressed=true]").count()
        js("update({}, {}, false, true)")
        covered(False)
        js("update()")
        covered()

    for cutoff in ("local", "host"):
        js("fresh('bluff','write',{draft:'Ol'},200)")
        start = js("calls.length")
        page.fill("#lie", "  Ottawa   ")
        wait(40)
        if cutoff == "host":
            js("update({}, {locked:true,remainingMs:0})")
        wait(200)
        assert not page.locator("#lie").count() and "Ottawa" not in page.inner_text("#app")
        js("update({draft:'Ol'}, {locked:true,remainingMs:0})")
        wait(500)
        assert js("start => calls.slice(start)", start) == [["draft", "Ottawa"]], cutoff
        covered(False, "Ottawa", sending=True)
        js("window.unacked='draft'; update({draft:'Ottawa'})")
        covered(False, "Ottawa", sending=True)
        js("window.unacked=null; update()")
        covered(False, "Ottawa")

    # A draft can be cleared before the first edit has reached the host.
    js("fresh('bluff','write',{draft:''})")
    start = js("calls.length")
    page.fill("#lie", "Hidden draft")
    wait(550)
    page.fill("#lie", "")
    js("update({}, {locked:true,remainingMs:0})")
    wait(500)
    assert js("start => calls.slice(start)", start) == [["draft", "Hidden draft"], ["draft", ""]]
    assert "Time's up" in page.inner_text("#app")

    js("fresh('bluff','write',{draft:''})")
    start = js("calls.length")
    page.fill("#lie", "New edit")
    js("update({}, {}, true); update()")
    assert page.input_value("#lie") == "New edit"
    js("tap('#send-lie'); update({}, {locked:true,remainingMs:0})")
    wait(500)
    assert js("start => calls.slice(start)", start) == [["write", "New edit"]]
    print("PASS  Final draft flush at host and phone cutoff, clearing, pause and final submission")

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
    js("fresh('open-book','reading',{role:'subject',mine:'Hidden secret',canWithdraw:true})")
    js("tap('#ob-withdraw')")
    js("tap('#ob-withdraw')")
    assert js("calls.at(-1)[0]") == "withdraw"
    assert "Withdrawing..." in page.inner_text("#app")
    js("fresh('open-book','guess',{role:'subject',mine:'Hidden secret',canWithdraw:true,withdrawing:true})")
    assert "Withdrawing..." in page.inner_text("#app") and page.locator("#ob-withdraw").is_disabled()
    js("fresh('open-book','guess',{role:'subject',mine:'Hidden secret',canWithdraw:true})")
    assert "Hidden secret" not in page.locator("#app").inner_html()
    assert page.locator("#ob-withdraw").is_enabled()
    js("window.unacked='consent'; fresh('open-book','consent',{consent:null}); tap('#ob-in')")
    wait(1200)
    assert page.locator("#ob-out").is_enabled() and "Sending..." in page.inner_text("#app")
    js("update({consent:false},{},true); update(); tap('#ob-out')")
    assert js("calls.at(-1)") == ["consent", False]
    js("window.unacked=null; update({consent:false})")
    assert js("document.querySelector('#ob-out').getAttribute('aria-pressed')==='true'")
    js("update({consent:true})")
    assert js("document.querySelector('#ob-in').getAttribute('aria-pressed')==='true'")
    js("""window.spot = (phase,number=1) => fresh('open-book',phase,
          {role:'subject',subjectId:'me',canWithdraw:true,decoyMode:'forge',number});
          spot('reading'); tap('#ob-withdraw')""")
    js("spot('forge'); spot('guess')")
    assert "Tap again" in page.inner_text("#ob-withdraw")
    count = js("calls.length")
    js("tap('#ob-withdraw')")
    assert js("calls.length") == count + 1 and js("calls.at(-1)[0]") == "withdraw"
    js("spot('reading'); tap('#ob-withdraw')")
    js("spot('forge',2)")
    assert "Tap again" not in page.inner_text("#ob-withdraw")
    print("PASS  Votes, prior selections, drafts, private submissions, withdrawal and consent")
    js("""async () => {
      const {html, render} = await import("/js/ui/lib.js");
      const {JoinForm} = await import("/js/player/join.js");
      const session = {join(){}, leave(){sessionStorage.cancelled="yes";}};
      localStorage.setItem("quick.profile",JSON.stringify({avatar:"star"}));
      const game = {room:"BLFF",seats:[],can:{join:true},tone:"family"};
      window.form = (state,key=1) => render(html`<${JoinForm} key=${key} game=${game} session=${session}
        status=${{state}} onJoin=${()=>{}} />`,document.querySelector("#app"));
      form("ready");
    }""")
    js("tap('#forget-name')")
    assert js("!localStorage.getItem('quick.profile')")
    js("localStorage.setItem('quick.profile',JSON.stringify({name:'Sam',avatar:'star'})); form('ready',2)")
    assert page.input_value("#name") == "Sam"
    js("tap('#join'); form('away',2)")
    wait(200)
    assert page.locator("#name").is_disabled() and page.locator("#cancel-join").is_enabled()
    assert page.locator("#forget-name").is_disabled()
    with page.expect_navigation():
        js("tap('#cancel-join')")
    assert js("sessionStorage.cancelled") == "yes"
    print("PASS  Avatar-only Forget, pending join interruption and explicit cancellation")


def check_quick_host(page):
    """Real Quick host and engine. Substitute the relay and both audio devices."""
    def module(path, body):
        page.route(BASE + path, lambda route: route.fulfill(content_type="text/javascript", body=body))

    module("js/net/relay-link.js", HOST_CHANNEL)
    module("js/host/audio-director.js", """
        export function createAudioDirector() {
          return {unlock(){},handle(){},isEnabled(){return true;},setEnabled(){}};
        }""")
    module("js/host/sound-panel.js", """
        export function createSoundPanel() {
          window.activationCount=0;
          return {open(){},activate(){activationCount++;},syncGame(view){window.synced=view;}};
        }""")
    js = page.evaluate
    page.goto(BASE + "quick/host/")
    page.wait_for_function("!!document.querySelector('button.start')", polling=50)
    js("document.querySelector('button.start').click()")
    page.wait_for_function("window.synced?.stage==='lobby'", polling=50)
    assert js("activationCount>0")
    js("window.a=seat('a','star'); a.disconnect()")
    page.clock.run_for(3200)
    js("document.querySelector('#players button').click()")
    assert js("!synced.seats.length && !JSON.parse(localStorage['quick.host']).seats.length")
    page.reload()
    page.wait_for_function("window.synced?.stage==='lobby'", polling=50)
    assert js("seat('a','star',true).out.at(-1).reason==='removed' && !synced.seats.length")
    js("seat('b','star'); seat('c','ace'); document.querySelector('#start-game').click()")
    assert js("activationCount>0 && synced.stage==='playing' && !synced.paused")
    js("Array.from(document.querySelectorAll('#controls button')).find(b=>b.textContent==='Pause').click()")
    assert js("synced.paused")
    js("document.querySelector('#continue').click()")
    assert js("activationCount>1 && !synced.paused")
    print("PASS  Quick host removal across reload, stale reclaim refusal and background sound lifecycle")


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
        elif path == "/quick/host/":
            route.fulfill(path=SITE / "quick/host/index.html")
        elif path == "/js/net/relay-link.js":
            route.fulfill(content_type="text/javascript", body=CHANNEL)
        elif path == "/js/shared/crypto.js":
            route.fulfill(content_type="text/javascript", body="export async function deriveRoomKeys(code){return {code}}")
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
            if quick:
                check_quick_host(page)
            assert not errors, errors
            page.close()
        browser.close()


if __name__ == "__main__":
    main()
