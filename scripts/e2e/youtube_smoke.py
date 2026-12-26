# /// script
# requires-python = ">=3.9"
# dependencies = ["playwright"]
# ///
"""Run a silent, offline player check in Chromium.

    uv run scripts/e2e/youtube_smoke.py [--built]

All IDs, responses and player events are synthetic. No account or API key required.
"""

import argparse
import json
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright
from ui_smoke import ROOT, WATCH_POLICY, Watch, start_server

# Record the requested embed URL without navigating the frame. Keep the actual
# iframe in the document so the dock's size and visibility checks still run.
PLAYER = """
const src = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'src');
Object.defineProperty(HTMLIFrameElement.prototype, 'src', {
  get() { return this.dataset.embed || src.get.call(this); },
  set(value) { this.dataset.embed = value; },
});
window.YT = { Player: class {
  constructor(frame, { events }) {
    window.fakePlayer = this;
    this.events = events;
    this.id = '';
    this.seconds = 0;
    this.cues = [];
    this.loads = [];
    this.ids = Array.from({ length: 9 }, (_, n) => 'sample0000' + n);
    queueMicrotask(events.onReady);
  }
  state(data) { this.events.onStateChange({ data }); }
  cuePlaylist({ list }) { this.cues.push(list); queueMicrotask(() => this.state(5)); }
  getPlaylist() { return this.ids.slice(); }
  loadVideoById(options) {
    this.loads.push(options);
    this.id = options.videoId;
    this.seconds = options.startSeconds;
    queueMicrotask(() => {
      if (this.ids.slice(0, 7).includes(this.id) || (window.failFirst && this.loads.length === 1)) {
        this.events.onError({data: 150});
      }
      else this.state(1);
    });
  }
  getVideoData() { return {video_id: this.id, title: 'Sample ' + this.id, author: 'Studio'}; }
  getDuration() { return 180; }
  getCurrentTime() { return this.seconds; }
  pauseVideo() { this.state(2); }
  playVideo() { this.state(1); }
  stopVideo() { this.state(-1); }
  getVolume() { return 0; }
  isMuted() { return true; }
  setVolume() {}
  unMute() {}
  destroy() { window.fakePlayer = null; }
}};
"""


def check_exports():
    with TemporaryDirectory() as folder:
        items = Path(folder, "playlist.json")
        videos = Path(folder, "videos.json")
        items.write_text(json.dumps({"items": [
            {"contentDetails": {"videoId": "sample00000"}},
            {"snippet": {"resourceId": {"videoId": "sample00001"}}},
            {"contentDetails": {"videoId": "sample00002"}},
            {"contentDetails": {"videoId": "sample00003"}},
        ]}))
        videos.write_text(json.dumps({"items": [
            {"id": "sample00000", "status": {"embeddable": True}},
            {"id": "sample00001", "status": {"embeddable": False}},
            {"id": "sample00002", "status": {"embeddable": True},
             "contentDetails": {"regionRestriction": {"blocked": ["CA"]}}},
        ]}))
        command = [sys.executable, ROOT / "scripts" / "check_youtube.py", items, videos, "--region", "CA"]
        result = subprocess.run(command, capture_output=True, text=True)
        assert result.returncode == 1 and "1 OK, 2 failed, 1 unknown." in result.stdout, result
    print("PASS  Offline playlist metadata, embedding and regional restrictions")


def smoke(browser, base):
    page = browser.new_page(viewport={"width": 1280, "height": 720}, service_workers="block")
    page.set_default_timeout(4000)
    page.add_init_script(WATCH_POLICY + PLAYER)
    watch = Watch(page, "player")
    page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(base + "/") else r.abort())
    page.goto(base + "/diag/youtube.html?auto=1&link=sample00007")
    find = page.locator
    expect(find("#link")).to_have_value("")
    for link, message in [("playlist?list=LM", "Liked videos"), ("watch?list=RDCLAK5uy_sample", "radio mix")]:
        find("#link").fill("https://music.youtube.com/" + link)
        find("#start").click()
        expect(find("#notice")).to_contain_text(message)
    find("#link").fill("https://music.youtube.com/browse/VLPLsample12345678")
    find("#check").click()
    expect(find("#notice")).to_contain_text("playlist PLsample12345678")
    expect(find("iframe")).to_have_count(0)
    watch.check()
    print("PASS  Opt-in and link checks")

    find("#start").click()
    expect(find("#host")).to_have_text("www.youtube.com")
    expect(find("#skips")).to_have_text("7")
    expect(find("#queue")).to_have_text("1 of 2")
    expect(find("#title")).to_have_text("Sample sample00007")
    expect(find("#author")).to_have_text("Studio")
    expect(find("#log li").filter(has_text="150")).to_have_count(7)
    find("#next").click()
    expect(find("#video")).to_have_text("sample00008")
    find("#prev").click()
    expect(find("#video")).to_have_text("sample00007")
    page.evaluate("fakePlayer.seconds = 42.5")
    find("#clip-link").fill("sample00009")
    find("#clip-play").click()
    expect(find("#log")).to_contain_text("Clip ready sample00009 at 30.00 s")
    page.evaluate("fakePlayer.state(0)")
    find("#resume").click()
    expect(find("#timing")).to_contain_text("ms at 42.50 s")
    assert page.evaluate("fakePlayer.cues") == ["PLsample12345678"]
    assert page.evaluate("fakePlayer.loads.at(-1)") == {"videoId": "sample00007", "startSeconds": 42.5}
    watch.check()
    print("PASS  Seven blocked tracks, queue controls, clip readiness and direct resume")

    find("#privacy").check()
    expect(find("iframe")).to_have_count(0)
    page.set_viewport_size({"width": 390, "height": 844})
    find("#link").fill("sample00008\nsample00009")
    find("#start").click()
    expect(find("#host")).to_have_text("www.youtube-nocookie.com")
    expect(find("#video")).to_have_text("sample00008")
    expect(find("#queue")).to_have_text("1 of 2")
    expect(find("iframe")).to_be_in_viewport(ratio=1)
    box = find("iframe").bounding_box()
    assert box["width"] >= 200 and box["height"] >= 200
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    find("#remove").click()
    expect(find("iframe")).to_have_count(0)
    watch.check()
    print("PASS  Privacy host, mobile layout and disconnect")
    page.close()


def host_round(browser, base, mixed=False):
    context = browser.new_context(viewport={"width": 1280, "height": 720}, service_workers="block")
    context.route("**/*", lambda r: r.continue_() if r.request.url.startswith(base + "/") else r.abort())
    context.add_init_script(WATCH_POLICY + PLAYER + """
      window.AudioContext = undefined;
      HTMLMediaElement.prototype.play = () => Promise.resolve();
    """)
    page = context.new_page()
    page.set_default_timeout(7000)
    watch = Watch(page, "host")
    page.goto(base + "/host/?demo=1&bots=3&speed=1")
    page.click("#open-room")
    page.check("input[name=game][value=music-year]")
    page.click("#edit-songs")
    page.click("[data-mix=custom]")
    page.fill(".song-setup textarea", "\n".join(
        f"199{i} https://youtu.be/fakevideo0{i}?t=23 Band {i} - Title {i}" for i in range(6)))
    page.click("#add-songs")
    expect(page.locator("#save-songs")).to_have_text("Use 5 tracks")
    expect(page.locator("iframe")).to_have_count(0)
    page.locator(".check-video").first.click()
    expect(page.locator(".video-check")).to_contain_text("Playback started")
    page.locator(".video-check button").click()
    with page.expect_popup() as popup:
        page.click("#setup-dj")
    dj = popup.value
    dj_watch = Watch(dj, "DJ")
    dj.evaluate("window.failFirst = true")
    dj.click("#dj-connect")
    expect(page.locator("#setup-dj")).to_have_attribute("aria-pressed", "true")
    page.click("#save-songs")
    if mixed:
        # The default Mix starts with Rapid Fire. Lose the DJ while playing
        # a different game, and check that no song starts or times out.
        page.click("#choose-mix")
        page.click("#start-game")
        expect(page.locator(".room")).to_have_attribute("data-mode", "rapid-fire")
        dj_watch.check()
        dj.click("#disconnect")
        page.evaluate("window.__demo.setSpeed(15)")
        page.wait_for_selector(".room[data-mode=music-year][data-paused=true]", timeout=20000)
        assert page.evaluate("__demo.state().held && __demo.state().mode.data.index === -1")
        page.locator(".cover").get_by_text("Sound & music").click()
        with page.expect_popup() as again:
            page.click("#sound-dj")
        replacement = again.value
        reconnect_watch = Watch(replacement, "Mix DJ")
        replacement.click("#dj-connect")
        expect(page.locator("#sound-status")).to_contain_text("DJ connected")
        page.click("#sound-done")
        page.evaluate("window.__demo.setSpeed(2)")
        page.click("#resume-game")
        page.wait_for_selector(".room[data-phase=identify]")
        assert page.evaluate("__demo.state().mode.data.index === 0")
        expect(page.locator("iframe")).to_have_count(0)
        watch.check()
        reconnect_watch.check()
        context.close()
        print("PASS  Mix waits for a missing DJ between games and resumes on the first song")
        return
    page.click("#start-game")
    page.evaluate("window.__demo.setSpeed(4)")
    page.wait_for_selector(".room[data-phase=identify]")
    page.evaluate("window.__demo.setSpeed(0)")
    assert page.evaluate("window.__demo.state().mode.data.index") == 0
    assert page.evaluate("window.__demo.state().mode.data.playlist.length") == 5
    # Pasted songs and unused spares must stay out of the host recovery snapshot.
    assert page.evaluate("window.__demo.state().mode.items.every(item => item.privateSource)")
    assert not page.evaluate("JSON.stringify(localStorage).includes('fakevideo0')")
    expect(page.locator("iframe")).to_have_count(0)
    expect(page.locator(".song-clue")).to_contain_text("Listen closely")
    expect(dj.locator("iframe")).to_be_in_viewport(ratio=1)
    loads = dj.evaluate("fakePlayer.loads")
    assert len(loads) == 2 and loads[0]["videoId"] != loads[1]["videoId"], loads
    assert loads[1]["startSeconds"] == 23 and loads[1]["endSeconds"] >= 60, loads
    dj.click("#hold")
    expect(dj.locator("#hold")).to_have_text("Resume game")
    dj.click("#hold")
    expect(dj.locator("#hold")).to_have_text("Hold for ad")
    dj.click("#restart")
    page.evaluate("window.__demo.setSpeed(5)")
    page.wait_for_selector(".room[data-phase=input]")
    page.evaluate("window.__demo.setSpeed(0)")
    assert dj.evaluate("fakePlayer.loads.length") == 3
    expect(page.locator(".song-clue")).to_contain_text("Listen closely")
    dj.click("#skip")
    page.wait_for_selector(".room[data-phase=reading]")
    assert page.evaluate("window.__demo.state().mode.data.index") == 1
    expect(dj.locator("#mode")).to_have_text("Question clip")
    dj_watch.check()
    dj.click("#disconnect")
    page.wait_for_selector("#resume-game")
    assert page.evaluate("window.__demo.state().held")
    expect(page.locator("iframe")).to_have_count(0)
    page.locator(".cover").get_by_text("Sound & music").click()
    expect(page.locator("#sound-dj")).to_be_visible()
    with page.expect_popup() as again:
        page.click("#sound-dj")
    new_dj = again.value
    reconnected = Watch(new_dj, "reconnected DJ")
    new_dj.click("#dj-connect")
    expect(page.locator("#sound-status")).to_contain_text("DJ connected")
    page.click("#sound-done")
    page.click("#resume-game")
    expect(new_dj.locator("#mode")).to_have_text("Question clip")
    expect(page.locator("iframe")).to_have_count(0)
    watch.check()
    reconnected.check()
    context.close()
    print("PASS  Preview, DJ pairing, reserve, two blind picks, pause, restart, skip and reconnect")


def public_import(browser, base):
    page = browser.new_page(viewport={"width": 1280, "height": 720}, service_workers="block")
    page.set_default_timeout(6000)
    watch = Watch(page, "public playlist")
    page.add_init_script(WATCH_POLICY + PLAYER.replace("length: 9", "length: 27")
                         .replace("'sample0000' + n", "'sample000' + String(n).padStart(2, '0')") + """
      window.AudioContext = undefined;
      HTMLMediaElement.prototype.play = () => Promise.resolve();
      window.YT.Player.prototype.loadVideoById = () => window.unexpectedPlay = true;
      window.YT.Player.prototype.playVideo = () => window.unexpectedPlay = true;
    """)
    requests = []

    def route(req):
        url = req.request.url
        if url.startswith(base + "/"):
            return req.continue_()
        requests.append(url)
        if url.startswith("https://www.youtube.com/oembed?"):
            index = len(requests)
            if index == 2:
                return req.fulfill(json={"error": "Unavailable"})
            return req.fulfill(json={"title": "Rush - Tom Sawyer" if index == 1 else "Band - Song " + str(index),
                                     "author_name": "Studio", "html": "<iframe></iframe>"})
        req.abort()

    page.route("**/*", route)
    page.goto(base + "/host/?demo=1&bots=3")
    page.click("#open-room")
    page.check("input[name=game][value=music-year]")
    page.click("#edit-songs")
    page.click("[data-mix=custom]")
    page.click(".yt-import > summary")
    page.fill("#yt-link", "https://music.youtube.com/playlist?list=PLsample12345678")
    expect(page.locator("#yt-import-link")).to_be_disabled()
    assert not requests
    page.check("#yt-consent")
    page.click("#yt-import-link")
    expect(page.locator(".song-row")).to_have_count(24)
    expect(page.locator("#yt-more")).to_have_text("Import next 2")
    expect(page.get_by_label("Release year 1", exact=True)).to_have_value("1981")
    expect(page.get_by_label("Release year 2", exact=True)).to_have_value("")
    page.click("#yt-more")
    expect(page.locator(".song-row")).to_have_count(26)
    expect(page.locator("iframe")).to_have_count(0)
    assert len(requests) == 27 and not page.evaluate("Boolean(window.unexpectedPlay)")
    watch.check()
    page.close()
    print("PASS  Public link, consent, no playback, unavailable entry, catalog years and two batches")


def private_import(browser, base):
    """Exercise the host dialog against a synthetic identity service and a tiny private list."""
    page = browser.new_page(viewport={"width": 1280, "height": 720}, service_workers="block")
    watch = Watch(page, "private import")
    page.set_default_timeout(6500)
    page.add_init_script(WATCH_POLICY + """
      window.AudioContext = undefined;
      HTMLMediaElement.prototype.play = () => Promise.resolve();
    """)
    calls = []
    fixture = "TESTLIST1234567"
    song = "TESTSONG007"
    identity = """
      window.google = {accounts: {oauth2: {
        initTokenClient({scope, callback}) {
          if (scope !== 'https://www.googleapis.com/auth/youtube.readonly') throw Error('Unexpected scope');
          return {requestAccessToken: () => callback({scope, access_token: 'test-only', expires_in: 3600})};
        },
        revoke(_, done) { window.fixtureDisconnected = true; done({successful: true}); }
      }}};
    """

    def route(req):
        url = req.request.url
        if url.startswith(base + "/"):
            return req.continue_()
        if url == "https://accounts.google.com/gsi/client":
            calls.append("identity")
            return req.fulfill(content_type="application/javascript", body=identity)
        if not url.startswith("https://youtube.googleapis.com/youtube/v3/"):
            return req.abort()
        method = url.split("?")[0].split("/")[-1]
        calls.append(method)
        data = {
            "playlists": [{"id": fixture, "snippet": {"title": "Test account list"}}],
            "playlistItems": [{"contentDetails": {"videoId": song}}],
            "videos": [{"id": song, "snippet": {"title": "Test Artist - Fiction Fixture", "categoryId": "10",
                        "channelTitle": "Test Artist - Topic"}, "contentDetails": {"duration": "PT3M"},
                        "status": {"embeddable": True, "privacyStatus": "public"}}],
        }
        req.fulfill(json={"items": data[method]})

    def editor():
        page.click("#edit-songs")
        page.click("[data-mix=custom]")
        page.click(".yt-import > summary")

    page.route("**/*", route)
    page.goto(base + "/host/?demo=1&bots=3")
    page.click("#open-room")
    page.check("input[name=game][value=music-year]")
    editor()
    page.fill("#yt-client", "fixture.apps.googleusercontent.com")
    assert calls == []
    page.check("#yt-consent")
    page.click("#yt-connect")
    expect(page.locator("#yt-playlists")).to_have_value(fixture)
    page.click("#yt-import-playlist")
    expect(page.locator(".song-row")).to_have_count(1)
    expect(page.locator(".song-row input").first).to_have_value("Fiction Fixture")
    page.click("[data-guess=title]")
    page.click("#keep-songs")
    page.click("#save-songs")
    expect(page.locator(".song-setup")).to_have_count(0)
    assert calls == ["identity", "playlists", "playlistItems", "videos"], calls
    for value in [fixture, song, "Fiction Fixture", "test-only", "fixture.apps.googleusercontent.com"]:
        assert not page.evaluate("v => JSON.stringify(window.localStorage).includes(v)", value)
    editor()
    expect(page.locator(".song-row")).to_have_count(1)
    page.click("#yt-disconnect")
    expect(page.locator(".song-row")).to_have_count(0)
    assert page.evaluate("window.fixtureDisconnected === true")
    expect(page.locator("iframe")).to_have_count(0)
    watch.check()
    page.close()
    print("PASS  Synthetic Google consent, owned list, Title without year, private storage and disconnect")


def editor_sources(browser, base):
    """Exercise selection and cancellation without a real account, popup or player."""
    page = browser.new_page(viewport={"width": 1280, "height": 720}, service_workers="block")
    page.set_default_timeout(4000)
    watch = Watch(page, "song sources")
    catalog = [
        {"id": "my-9001", "title": "Amber Fixture", "artist": "Test Alpha", "year": 1987,
         "mix": "rock", "tone": "family", "src": "https://example.invalid/a"},
        {"id": "my-9002", "title": "Indigo Fixture", "artist": "Test Beta", "year": 2016,
         "mix": "modern", "tone": "family", "src": "https://example.invalid/b"},
    ]

    def route(req):
        url = req.request.url.split("?")[0]
        if not url.startswith(base + "/"):
            return req.abort()
        if url == base + "/":
            return req.fulfill(content_type="text/html", body="<!doctype html><title>Editor</title>")
        if url.endswith("/music-year.json"):
            return req.fulfill(json=catalog)
        if url.endswith("/yt-import.js"):
            return req.fulfill(content_type="application/javascript", body="""
                import { html } from "../ui/lib.js";
                export function YouTubeImport({onDisconnect}) {
                  return html`<button id="yt-disconnect" onClick=${onDisconnect}>Disconnect</button>`;
                }
            """)
        return req.continue_()

    page.route("**/*", route)
    page.goto(base + "/")
    js = page.evaluate
    js("""async catalog => {
      const {editSongs, songDefaults, changeGuessMode} = await import("/js/host/music-setup.js");
      window.privateRow = {...catalog[0], videoId:"private0001", youtubeAccount:true};
      window.publicRow = {...catalog[1], videoId:"public00002"};
      window.reset = (library, paired=true) => {
        window.songs = {...songDefaults(), mix:"custom", guessMode:"title", library};
        window.paired = paired;
      };
      window.edit = () => editSongs(songs, saved => { window.songs = saved; }, {
        dj:{connected:()=>window.paired, open:()=>true},
        preview:()=>{throw Error("No previews allowed");}
      });
      window.toYear = () => changeGuessMode(songs, "year");
    }""", catalog)
    dialog = page.locator(".song-setup")
    for mixed in (False, True):
        js("reset([privateRow, publicRow]); edit()" if mixed else "reset([privateRow]); edit()")
        page.click("[data-mix=party]")
        page.get_by_role("button", name="My videos").click()
        page.click("#save-songs")
        expect(dialog).to_have_count(0)
        assert js("songs.dj && songs.pool.some(t => t.youtubeAccount) && songs.tracks.some(t => t.youtubeAccount)")
        js("edit()")
        page.click("[data-mix=custom]")
        page.click("#yt-disconnect")
        page.click(".song-setup header button")
        expect(dialog).to_have_count(0)
        assert not js("JSON.stringify(songs).includes('private0001')")
        if mixed:
            assert js("songs.dj && [songs.library, songs.tracks, songs.pool].every(rows => rows.length === 1 && rows[0].videoId === publicRow.videoId)")
        else:
            assert js("!songs.dj && songs.source === 'text' && songs.mix === 'party' && songs.pool === null && !songs.tracks.length")

    js("reset([]); edit()")
    page.fill("textarea", "1992 Test Gamma - Silver Fixture")
    page.click("#add-songs")
    expect(page.locator("#setup-dj")).to_have_count(0)
    page.click("#save-songs")
    expect(dialog).to_have_count(0)
    assert js("!songs.dj && songs.tracks.length === 1 && !songs.tracks[0].videoId")

    # Revocation can remove the last eligible video without clearing the playlist.
    js("reset([...songs.library, privateRow]); edit()")
    page.click("#save-songs")
    expect(dialog).to_have_count(0)
    assert js("songs.dj && songs.tracks.length === 2")
    js("edit()")
    page.click("#yt-disconnect")
    page.click(".song-setup header button")
    expect(dialog).to_have_count(0)
    assert js("!songs.dj && songs.source === 'text' && songs.mix === 'custom' && songs.tracks.length === 1")

    # An undated video is eligible for Title but only the text row survives Date.
    js("reset([...songs.library, {...publicRow,year:null}], false); edit()")
    page.click("#setup-dj")
    expect(page.locator("#save-songs")).to_be_disabled()
    page.click("[data-guess=year]")
    expect(page.locator("#setup-dj")).to_have_count(0)
    page.click("#save-songs")
    expect(dialog).to_have_count(0)
    assert js("!songs.dj && songs.source === 'text' && songs.tracks.length === 1 && songs.library.length === 2")
    js("reset(songs.library); edit()")
    page.click("#save-songs")
    expect(dialog).to_have_count(0)
    assert js("songs.dj && songs.tracks.length === 2 && !toYear().dj && toYear().source === 'text' && toYear().tracks.length === 1")
    expect(page.locator("iframe, audio, video")).to_have_count(0)
    watch.check()
    page.close()
    print("PASS  Disconnect + Cancel clears private matches and text-only rounds ignore DJ state")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--built", action="store_true", help="test the output of scripts/build.py")
    args = parser.parse_args()
    check_exports()
    process, base = start_server(args.built)
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True, args=["--mute-audio"])
            try:
                smoke(browser, base)
                host_round(browser, base)
                host_round(browser, base, mixed=True)
                public_import(browser, base)
                private_import(browser, base)
                editor_sources(browser, base)
            finally:
                browser.close()
    finally:
        process.terminate()
        process.wait()


if __name__ == "__main__":
    main()
