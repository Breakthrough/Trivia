# /// script
# requires-python = ">=3.9"
# dependencies = ["playwright"]
# ///
"""Test the two links of the connection test page through the public brokers.

Examples:
  uv run --python 3.13 --with playwright python scripts/e2e/links_smoke.py
  uv run --python 3.13 --with playwright python scripts/e2e/links_smoke.py --built
  uv run --python 3.13 --with playwright python scripts/e2e/links_smoke.py --only both,reload --verbose

This is a live test. It needs the internet, the public PeerJS broker and the public MQTT
brokers, so it is not a part of the usual checks. The browser has no window, unless you give
--headed. The exit code is 0 when all scenarios pass and 1 when one fails.

Scenarios:
  units       The room codes, the room keys and the MQTT packet code are correct. No network.
  both        The two links open, and pings return through each link. A burst of 50 pings at
              the same moment loses no message on each link.
  reload      The host page loads again. The room code stays, and the phone connects again.
  no-ice      WebRTC finds no path on the phone. The relay link works alone.
  no-webrtc   The phone browser has no WebRTC. The relay link works alone.
  no-peerjs   No browser can reach the PeerJS broker. The relay link works alone.
  no-mqtt     No browser can reach the MQTT brokers. The WebRTC link works alone.
  failover    No browser can reach the first MQTT broker. The relay uses the second broker.
  split       Only the host cannot reach the first MQTT broker. The phone changes the broker.
  offline     The phone loses the network for some seconds. The relay link connects again.
              The network switch of the browser does not stop WebRTC, so that link stays open.
  signal      The host loses its connection to the PeerJS broker. The data channel stays open,
              the host gets its id again, and a second phone can join.
"""

import argparse
import hashlib
import hmac
import re
import socket
import statistics
import subprocess
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent.parent
SCENARIOS = ("units", "both", "reload", "no-ice", "no-webrtc", "no-peerjs", "no-mqtt", "failover", "split", "offline", "signal")

PEERJS_HOST = "0.peerjs.com"
MQTT_HOSTS = ("broker.emqx.io", "mqtt-dashboard.com")

# The page tells each violation of its policy in the console, so the test can find it.
REPORT_POLICY = """
document.addEventListener("securitypolicyviolation", (event) => {
  console.error("POLICY-VIOLATION " + event.violatedDirective + " " + event.blockedURI);
});
"""

# WebRTC gets only relayed paths, and there is no relay server. Thus it finds no path.
NO_ICE = """
const Original = window.RTCPeerConnection;
window.RTCPeerConnection = class extends Original {
  constructor(config) {
    super(Object.assign({}, config, { iceServers: [], iceTransportPolicy: "relay" }));
  }
};
"""

NO_WEBRTC = """
delete window.RTCPeerConnection;
delete window.webkitRTCPeerConnection;
delete window.RTCDataChannel;
"""


# The key derivation of site/js/shared/crypto.js. A change of these values separates new pages
# from old pages, so the test fails until the values here change too.
KDF_SALT = b"studio-live/room-keys/1"
KDF_ITERATIONS = 200000

# Checks that run in the page without the network. The function returns the list of the
# checks that failed, and the values that the test compares with its own calculation.
UNITS = r"""
async () => {
  const failed = [];
  let count = 0;
  const check = (name, ok) => { count += 1; if (!ok) failed.push(name); };
  const throws = async (action) => { try { await action(); return false; } catch (error) { return true; } };
  const same = (a, b) => a.length === b.length && a.every((value, index) => value === b[index]);
  const codes = await import("../js/shared/codes.js");
  const keys = await import("../js/shared/crypto.js");
  const mqtt = await import("../js/net/mqtt-client.js");
  const link = await import("../js/net/link.js");

  // Room codes.
  check("20 different letters", new Set(codes.CODE_LETTERS).size === 20 && codes.CODE_LETTERS.length === 20);
  check("no vowels and no Y", !/[AEIOUY]/.test(codes.CODE_LETTERS) && /^[A-Z]+$/.test(codes.CODE_LETTERS));
  const made = Array.from({ length: 500 }, () => codes.makeRoomCode());
  check("made codes are room codes", made.every((code) => codes.isRoomCode(code) && code.length === 4));
  check("made codes use all letters", new Set(made.join("")).size === 20);
  check("isRoomCode accepts", codes.isRoomCode("BCDF"));
  check("isRoomCode refuses", ["ABCD", "bcdf", "BCD", "BCDFG", "BCD1", "", 1234, null, undefined].every((value) => !codes.isRoomCode(value)));
  check("cleanRoomCode", codes.cleanRoomCode(" b-c d f ") === "BCDF" && codes.cleanRoomCode("aBeCiD") === "BCD" &&
    codes.cleanRoomCode("bcdfgh") === "BCDF" && codes.cleanRoomCode(null) === "" && codes.cleanRoomCode(undefined) === "");

  // Room keys and encryption.
  const one = await keys.deriveRoomKeys("BCDF");
  const again = await keys.deriveRoomKeys("BCDF");
  const other = await keys.deriveRoomKeys("BCDG");
  check("the keys repeat", one.topicId === again.topicId && one.peerId === again.peerId);
  check("the keys depend on the code", one.topicId !== other.topicId && one.peerId !== other.peerId);
  check("the form of the ids", /^[0-9a-f]{32}$/.test(one.topicId) && /^sl[0-9a-f]{32}$/.test(one.peerId) && one.peerId.slice(2) !== one.topicId);
  check("the key cannot leave", one.key.extractable === false && await throws(() => crypto.subtle.exportKey("raw", one.key)));
  check("a wrong code is refused", await throws(() => keys.deriveRoomKeys("ABCD")) && await throws(() => keys.deriveRoomKeys("bcdf")));
  const value = { n: 1, text: "h\u00e9llo \ud83d\ude00", list: [true, null, 1.5] };
  const sealed = await keys.encryptJson(one.key, value, "h");
  const sealedAgain = await keys.encryptJson(one.key, value, "h");
  const plainBytes = new TextEncoder().encode(JSON.stringify(value)).length;
  check("the size of a sealed message", sealed.length === plainBytes + keys.SEAL_OVERHEAD_BYTES);
  check("a new nonce each time", !same(Array.from(sealed), Array.from(sealedAgain)));
  check("decrypt gives the value", JSON.stringify(await keys.decryptJson(one.key, sealed, "h")) === JSON.stringify(value));
  check("decrypt by the same code", JSON.stringify(await keys.decryptJson(again.key, sealed, "h")) === JSON.stringify(value));
  check("a different context fails", await throws(() => keys.decryptJson(one.key, sealed, "a")));
  check("a different room fails", await throws(() => keys.decryptJson(other.key, sealed, "h")));
  const changed = sealed.slice();
  changed[changed.length - 1] ^= 1;
  check("a changed message fails", await throws(() => keys.decryptJson(one.key, changed, "h")));
  check("a short message fails", await throws(() => keys.decryptJson(one.key, sealed.subarray(0, 20), "h")));

  // The MQTT packet code.
  const lengths = [[0, [0]], [127, [127]], [128, [128, 1]], [16383, [255, 127]], [16384, [128, 128, 1]],
    [2097151, [255, 255, 127]], [2097152, [128, 128, 128, 1]], [268435455, [255, 255, 255, 127]]];
  check("encodeLength", lengths.every(([length, bytes]) => same(mqtt.encodeLength(length), bytes)));
  check("encodeLength refuses", await throws(() => mqtt.encodeLength(268435456)) && await throws(() => mqtt.encodeLength(-1)));
  const sizes = [0, 1, 2, 127, 128, 129, 16383, 16384, 70000, 2097152 + 3];
  const packets = sizes.map((size, index) => {
    const body = new Uint8Array(size);
    for (let i = 0; i < size; i += 1) body[i] = (i * 31 + index) & 255;
    return { head: 0x30 + (index & 15), body, bytes: mqtt.buildPacket(0x30 + (index & 15), [body]) };
  });
  const total = packets.reduce((sum, packet) => sum + packet.bytes.length, 0);
  const stream = new Uint8Array(total);
  let offset = 0;
  for (const packet of packets) { stream.set(packet.bytes, offset); offset += packet.bytes.length; }
  const readAll = (chunkSize) => {
    const reader = new mqtt.PacketReader(4 * 1024 * 1024);
    const out = [];
    let at = 0;
    let step = 0;
    while (at < stream.length) {
      const size = typeof chunkSize === "function" ? chunkSize(step++) : chunkSize;
      out.push(...reader.push(stream.subarray(at, Math.min(stream.length, at + size))));
      at += size;
    }
    return out.length === packets.length && out.every((packet, index) =>
      packet.head === packets[index].head && same(packet.body, packets[index].body));
  };
  check("packets joined in one frame", readAll(stream.length));
  check("packets split at each byte of the first 3000 bytes", readAll((step) => (step < 3000 ? 1 : 65536)));
  check("packets split in frames of 7 bytes at the end", (() => {
    const reader = new mqtt.PacketReader(1024);
    const bytes = mqtt.buildPacket(0x30, [new Uint8Array(300).fill(9)]);
    const out = [];
    for (let at = 0; at < bytes.length; at += 7) out.push(...reader.push(bytes.subarray(at, at + 7)));
    return out.length === 1 && out[0].body.length === 300 && out[0].body.every((byte) => byte === 9);
  })());
  check("packets split in frames of 1000 bytes", readAll(1000));
  check("packets split in frames of 65537 bytes", readAll(65537));
  check("a long length field is refused", await throws(() => new mqtt.PacketReader(2 ** 40).push(new Uint8Array([0x30, 128, 128, 128, 128, 1]))));
  check("a length field of 4 bytes is accepted", new mqtt.PacketReader(2 ** 40).push(new Uint8Array([0x30, 128, 128, 128, 1])).length === 0);
  check("a large packet is refused", await throws(() => new mqtt.PacketReader(1024).push(mqtt.buildPacket(0x30, [new Uint8Array(1025)]))));

  // The tools of the links.
  const limit = link.MAX_MESSAGE_BYTES;
  check("toWireText accepts", link.toWireText({ a: 1 }) === '{"a":1}' && link.toWireText("a".repeat(limit - 2)) !== null);
  check("toWireText refuses a large message", link.toWireText("a".repeat(limit - 1)) === null);
  check("toWireText counts bytes", link.toWireText("\u00e9".repeat(limit / 2 - 1)) !== null && link.toWireText("\u00e9".repeat(limit / 2)) === null);
  const loop = {};
  loop.self = loop;
  check("toWireText refuses what JSON cannot hold", link.toWireText(loop) === null && link.toWireText(undefined) === null);
  check("peer names", link.isPeerName(link.makePeerName()) && !link.isPeerName("host") && !link.isPeerName("A".repeat(20)));
  const waits = Array.from({ length: 200 }, () => link.backoffMs(3, 400, 15000));
  check("backoffMs", waits.every((wait) => wait >= 2400 && wait <= 4000) && link.backoffMs(40, 400, 15000) <= 18750);

  return { failed, count, topicId: one.topicId, peerId: one.peerId, iterations: keys.KDF_ITERATIONS };
}
"""


class Failure(Exception):
    """A scenario did not get the expected result."""


def free_port():
    """Returns a TCP port that no program uses now."""
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def start_server(built):
    """Starts scripts/serve.py on a free port. Returns the process and the address of the site."""
    port = free_port()
    command = [sys.executable, str(ROOT / "scripts" / "serve.py"), "--port", str(port)]
    if built:
        subprocess.run([sys.executable, str(ROOT / "scripts" / "build.py")], check=True, stdout=subprocess.DEVNULL)
        command.append("--built")
    process = subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise Failure("scripts/serve.py stopped at the start.")
        try:
            socket.create_connection(("127.0.0.1", port), timeout=0.5).close()
            return process, f"http://127.0.0.1:{port}"
        except OSError:
            time.sleep(0.1)
    process.terminate()
    raise Failure("scripts/serve.py did not start in time.")


class Tab:
    """One page of the test, with the problems that the browser reported for it."""

    def __init__(self, browser, label, init_scripts=(), blocked_sockets=None, held_sockets=None):
        self.label = label
        self.problems = []
        self.console = []
        self.held = []
        self.context = browser.new_context()
        self.context.add_init_script(REPORT_POLICY)
        for script in init_scripts:
            self.context.add_init_script(script)
        if blocked_sockets:
            # The page gets a socket that closes immediately, as if the server refused it.
            self.context.route_web_socket(blocked_sockets, lambda ws: ws.close())
        if held_sockets:
            # The socket goes to its server, and the test can close it later with cut_sockets.
            self.context.route_web_socket(held_sockets, self._hold)
        self.page = self.context.new_page()
        self.page.on("pageerror", lambda error: self.problems.append(f"page error: {error}"))
        self.page.on("console", self._on_console)

    def _hold(self, ws):
        ws.connect_to_server()
        self.held.append(ws)

    def cut_sockets(self):
        """Closes the sockets that the test holds, as if the network dropped them."""
        held, self.held = self.held, []
        for ws in held:
            ws.close()
        return len(held)

    def _on_console(self, message):
        text = message.text
        if "POLICY-VIOLATION" in text or "Content Security Policy" in text:
            self.problems.append(f"policy violation: {text}")
        if message.type in ("error", "warning"):
            self.console.append(f"{message.type}: {text}")

    def row(self, kind, row="link", peer=None):
        """Returns the list row of a link (row="link") or of a host end (row="host")."""
        selector = f'#links li[data-row="{row}"][data-kind="{kind}"]'
        if peer is not None:
            selector += f'[data-peer="{peer}"]'
        return self.page.locator(selector)

    def state(self, kind, row="link"):
        rows = self.row(kind, row)
        return rows.first.get_attribute("data-state") if rows.count() else "absent"

    def pongs(self, kind):
        rows = self.row(kind)
        return int(rows.first.get_attribute("data-pongs") or 0) if rows.count() else 0

    def rtt(self, kind):
        rows = self.row(kind)
        value = rows.first.get_attribute("data-rtt") if rows.count() else ""
        return int(value) if value else None

    def burst(self, kind):
        """Returns the result of the burst test as the page shows it, for example "50/50"."""
        rows = self.row(kind)
        return (rows.first.get_attribute("data-burst") or "") if rows.count() else ""

    def now_ms(self):
        """Returns the clock of the page. The log of the page uses the same clock."""
        return self.page.evaluate("performance.now()")

    def log(self):
        return self.page.locator("#log").inner_text()

    def log_time(self, pattern, after_ms=0.0):
        """Returns the time of the first log line that matches, in page milliseconds, or None."""
        for line in self.log().splitlines():
            match = re.match(r"\s*([0-9.]+)\s+(.*)", line)
            if match and float(match.group(1)) * 1000 >= after_ms and re.search(pattern, match.group(2)):
                return float(match.group(1)) * 1000
        return None

    def close(self):
        self.context.close()


class Run:
    """The state of one test run: the site, the options and the results."""

    def __init__(self, site, timeout_s, verbose, soak_s):
        self.site = site
        self.timeout_s = timeout_s
        self.verbose = verbose
        self.soak_s = soak_s
        self.measures = []

    def note(self, scenario, text):
        line = f"  [{scenario}] {text}"
        self.measures.append(line)
        print(line, flush=True)

    def wait(self, what, check, timeout_s=None):
        """Waits until check() is true. Returns the waiting time in milliseconds."""
        started = time.monotonic()
        deadline = started + (timeout_s or self.timeout_s)
        while time.monotonic() < deadline:
            if check():
                return (time.monotonic() - started) * 1000
            time.sleep(0.05)
        raise Failure(f"Timeout: {what}")

    def open_host(self, browser, query="", **tab_options):
        """Opens the start page, hosts a new room and returns the tab and the room code."""
        tab = Tab(browser, "host", **tab_options)
        tab.page.goto(self.site + "/diag/" + query)
        tab.page.get_by_role("button", name="Host a test room").click()
        tab.page.wait_for_url(re.compile(r"[?&]host=[A-Z]{4}"))
        self.wait("the host page shows the room", lambda: tab.page.locator("html[data-ready]").count() == 1)
        code = tab.page.locator("#room-code").inner_text().strip()
        if not re.fullmatch(r"[BCDFGHJKLMNPQRSTVWXZ]{4}", code):
            raise Failure(f"The room code {code!r} is not correct.")
        return tab, code

    def open_phone(self, browser, code, typed=False, **tab_options):
        """Opens the phone page for the room. With typed=True the test types the code."""
        tab = Tab(browser, "phone", **tab_options)
        if typed:
            tab.page.goto(self.site + "/diag/")
            tab.page.get_by_role("textbox", name="Room code").fill(code.lower())
            tab.page.get_by_role("button", name="Join a test room").click()
            tab.page.wait_for_url(re.compile(r"[?&]join=" + code))
        else:
            tab.page.goto(f"{self.site}/diag/?join={code}")
        self.wait("the phone page shows the room", lambda: tab.page.locator("html[data-ready]").count() == 1)
        return tab

    def wait_pings(self, scenario, tab, kind, count=2):
        """Waits for the link to open and for pings to return. Notes the times."""
        opened = self.wait(f"{tab.label}: the {kind} link opens", lambda: tab.state(kind) == "open")
        before = tab.pongs(kind)
        self.wait(f"{tab.label}: pings return through the {kind} link", lambda: tab.pongs(kind) >= before + count)
        self.note(scenario, f"{tab.label}: {kind} open after {opened:.0f} ms more, ping {tab.rtt(kind)} ms")

    def sample_rtt(self, scenario, tabs, kinds, seconds):
        """Collects the ping times that the pages show, and notes the median of each link."""
        samples = {(tab.label, kind): [] for tab in tabs for kind in kinds}
        seen = {key: -1 for key in samples}
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            for tab in tabs:
                for kind in kinds:
                    count = tab.pongs(kind)
                    if count != seen[(tab.label, kind)]:
                        seen[(tab.label, kind)] = count
                        value = tab.rtt(kind)
                        if value is not None:
                            samples[(tab.label, kind)].append(value)
            time.sleep(0.2)
        for (label, kind), values in samples.items():
            if not values:
                raise Failure(f"{label}: no ping time for the {kind} link")
            self.note(scenario, f"{label}: {kind} ping median {statistics.median(values):.0f} ms, "
                                f"min {min(values)} ms, max {max(values)} ms, {len(values)} samples")

    def check_clean(self, scenario, tabs):
        """Fails when a page had an error or broke its policy."""
        problems = [f"{tab.label}: {problem}" for tab in tabs for problem in tab.problems]
        if problems:
            raise Failure("The browser reported: " + "; ".join(problems))
        self.note(scenario, "no page error and no policy violation")

    def show_logs(self, tabs):
        for tab in tabs:
            print(f"--- log of the {tab.label} page ---")
            try:
                print(tab.log())
            except Exception as error:  # noqa: BLE001
                print(f"(no log: {error})")
            for line in tab.console:
                print("console " + line)


def scenario_both_and_reload(run, browser, with_reload):
    """The two links open. Then the host page loads again."""
    tabs = []
    try:
        started = time.monotonic()
        host, code = run.open_host(browser)
        tabs.append(host)
        for kind in ("rtc", "relay"):
            run.wait(f"host: the {kind} host end opens", lambda kind=kind: host.state(kind, "host") == "open")
            run.note("both", f"host: {kind} host end open {1000 * (time.monotonic() - started):.0f} ms after the click")
        joined = time.monotonic()
        phone = run.open_phone(browser, code, typed=True)
        tabs.append(phone)
        for kind in ("rtc", "relay"):
            run.wait(f"phone: the {kind} link opens", lambda kind=kind: phone.state(kind) == "open")
            opened_at = phone.log_time(r"^" + kind + r"\s+link open")
            detail = f", {opened_at:.0f} ms after the page load" if opened_at is not None else ""
            run.note("both", f"phone: {kind} open {1000 * (time.monotonic() - joined):.0f} ms after the join{detail}")
        for tab in (phone, host):
            for kind in ("rtc", "relay"):
                run.wait_pings("both", tab, kind)
        run.sample_rtt("both", (phone, host), ("rtc", "relay"), run.soak_s)
        for tab in (phone, host):
            for kind in ("rtc", "relay"):
                if tab.state(kind) != "open":
                    raise Failure(f"{tab.label}: the {kind} link is not open at the end of the measurement")
            lost = len(re.findall(r"a ping got no answer", tab.log()))
            again = len(re.findall(r"link (open|connecting)|phone \w+ (open|connecting)", tab.log())) - 2
            run.note("both", f"{tab.label}: {lost} pings lost and {max(again, 0)} changes of state in {run.soak_s:.0f} s")
        path = phone.log_time(r"^rtc\s+path: ")
        if path is None:
            raise Failure("phone: the log has no WebRTC path")
        run.note("both", "phone: WebRTC " + re.search(r"path: .*", phone.log()).group(0))
        for tab in (phone, host):
            # The public brokers drop messages from a page that publishes too fast.
            # The relay link must put the burst into a small number of publishes.
            tab.page.get_by_role("button", name="Send 50 pings at once").click()
            for kind in ("rtc", "relay"):
                run.wait(f"{tab.label}: all answers of the burst return through the {kind} link",
                         lambda tab=tab, kind=kind: tab.burst(kind) == "50/50")
                took = re.search(r"Burst: 50 of 50 in (\d+) ms", tab.row(kind).first.inner_text())
                run.note("both", f"{tab.label}: {kind} burst of 50 pings, all answers in {took.group(1) if took else '?'} ms")
        run.check_clean("both", tabs)

        if with_reload:
            before = {kind: phone.pongs(kind) for kind in ("rtc", "relay")}
            mark = phone.now_ms()
            reload_started = time.monotonic()
            host.page.reload()
            run.wait("the host page shows the room again", lambda: host.page.locator("html[data-ready]").count() == 1)
            code_after = host.page.locator("#room-code").inner_text().strip()
            if code_after != code:
                raise Failure(f"The room code changed from {code} to {code_after} at the reload.")
            if "continue the room" not in host.log():
                raise Failure("The host page did not continue the room.")
            run.note("reload", f"host: the room code is {code_after} again")
            for kind in ("rtc", "relay"):
                run.wait(f"host: the {kind} host end opens again", lambda kind=kind: host.state(kind, "host") == "open")
                run.note("reload", f"host: {kind} host end open {1000 * (time.monotonic() - reload_started):.0f} ms after the reload")
            for kind in ("rtc", "relay"):
                # Two more answers than before prove that the new host page answers.
                run.wait(f"phone: pings return through the {kind} link after the reload",
                         lambda kind=kind: phone.state(kind) == "open" and phone.pongs(kind) >= before[kind] + 2)
                lost = phone.log_time(r"^" + kind + r"\s+link connecting", mark)
                back = phone.log_time(r"^" + kind + r"\s+link open", mark)
                if lost is None or back is None:
                    raise Failure(f"phone: the {kind} link did not report that it connected again")
                run.note("reload", f"phone: {kind} lost {lost - mark:.0f} ms and open again {back - mark:.0f} ms after the reload")
            for kind in ("rtc", "relay"):
                run.wait_pings("reload", host, kind)
            run.check_clean("reload", tabs)
    except Failure:
        run.show_logs(tabs)
        raise
    finally:
        if run.verbose:
            run.show_logs(tabs)
        for tab in tabs:
            tab.close()


def scenario_one_link(run, browser, scenario, works, fails, phone_options=None, host_options=None):
    """One kind of link works alone. The other kind must stay away without a page error."""
    tabs = []
    try:
        host, code = run.open_host(browser, **(host_options or {}))
        tabs.append(host)
        run.wait(f"host: the {works} host end opens", lambda: host.state(works, "host") == "open")
        phone = run.open_phone(browser, code, **(phone_options or {}))
        tabs.append(phone)
        joined = time.monotonic()
        run.wait(f"phone: the {works} link opens", lambda: phone.state(works) == "open")
        run.note(scenario, f"phone: {works} open {1000 * (time.monotonic() - joined):.0f} ms after the page load")
        for tab in (phone, host):
            run.wait_pings(scenario, tab, works, count=3)
        state = phone.state(fails)
        if state == "open":
            raise Failure(f"phone: the {fails} link is open, but the scenario blocks it")
        run.note(scenario, f"phone: {fails} is {state}, as expected")
        run.check_clean(scenario, tabs)
        return host, phone
    except Failure:
        run.show_logs(tabs)
        raise
    finally:
        if run.verbose:
            run.show_logs(tabs)
        for tab in tabs:
            tab.close()


def scenario_relay_broker(run, browser, scenario, host_options=None):
    """The relay must work through the second broker. The log must show the second broker."""
    tabs = []
    try:
        host, code = run.open_host(browser, query="?rtc=0", **(host_options or {}))
        tabs.append(host)
        run.wait("host: the relay host end opens", lambda: host.state("relay", "host") == "open")
        phone = run.open_phone(browser, code + "&rtc=0")
        tabs.append(phone)
        joined = time.monotonic()
        run.wait("phone: the relay link opens", lambda: phone.state("relay") == "open")
        run.note(scenario, f"phone: relay open {1000 * (time.monotonic() - joined):.0f} ms after the page load")
        for tab in (phone, host):
            run.wait_pings(scenario, tab, "relay", count=3)
        if not re.search(MQTT_HOSTS[1].replace(".", r"\.") + r": connected", phone.log()):
            raise Failure("phone: the log does not show a connection to the second broker")
        run.note(scenario, f"phone: the relay uses {MQTT_HOSTS[1]}")
        run.check_clean(scenario, tabs)
    except Failure:
        run.show_logs(tabs)
        raise
    finally:
        if run.verbose:
            run.show_logs(tabs)
        for tab in tabs:
            tab.close()


def hkdf_sha256(secret, info, length):
    """Returns the output of HKDF-SHA-256 with an empty salt, for a length up to 32 bytes."""
    key = hmac.new(b"\0" * 32, secret, hashlib.sha256).digest()
    return hmac.new(key, info + b"\x01", hashlib.sha256).digest()[:length]


def scenario_units(run, browser):
    """The pure code is correct, and the room keys are equal to a calculation in Python."""
    tab = Tab(browser, "units")
    try:
        tab.page.goto(run.site + "/diag/")
        result = tab.page.evaluate(UNITS)
        if result["failed"]:
            raise Failure("Checks failed in the page: " + "; ".join(result["failed"]))
        if result["iterations"] != KDF_ITERATIONS:
            raise Failure(f"The page uses {result['iterations']} PBKDF2 rounds. The test expects {KDF_ITERATIONS}.")
        secret = hashlib.pbkdf2_hmac("sha256", b"BCDF", KDF_SALT, KDF_ITERATIONS, 32)
        if result["topicId"] != hkdf_sha256(secret, b"topic", 16).hex():
            raise Failure("The topic id of the page is different from the calculation in Python.")
        if result["peerId"] != "sl" + hkdf_sha256(secret, b"peer", 16).hex():
            raise Failure("The peer id of the page is different from the calculation in Python.")
        run.note("units", f"{result['count']} checks passed in the page")
        run.note("units", "the ids of the room BCDF are equal to the calculation in Python")
        run.check_clean("units", [tab])
    finally:
        tab.close()


def scenario_offline(run, browser):
    """The phone loses the network and gets it back."""
    tabs = []
    try:
        host, code = run.open_host(browser)
        tabs.append(host)
        phone = run.open_phone(browser, code)
        tabs.append(phone)
        for kind in ("rtc", "relay"):
            run.wait_pings("offline", phone, kind)
        phone.context.set_offline(True)
        lost = run.wait("phone: the relay link reports the loss", lambda: phone.state("relay") != "open")
        run.note("offline", f"phone: relay left the open state {lost:.0f} ms after the loss of the network")
        run.wait("host: the relay link of the phone reports the loss", lambda: host.state("relay") != "open")
        time.sleep(3)
        mark = phone.now_ms()
        phone.context.set_offline(False)
        back = run.wait("phone: the relay link opens again", lambda: phone.state("relay") == "open")
        run.note("offline", f"phone: relay open again {back:.0f} ms after the network came back")
        if phone.log_time(r"^relay\s+link open", mark) is None:
            raise Failure("phone: the log does not show that the relay link opened again")
        for tab in (phone, host):
            for kind in ("rtc", "relay"):
                run.wait_pings("offline", tab, kind)
        run.check_clean("offline", tabs)
    except Failure:
        run.show_logs(tabs)
        raise
    finally:
        if run.verbose:
            run.show_logs(tabs)
        for tab in tabs:
            tab.close()


def scenario_signal(run, browser):
    """The host loses the PeerJS broker and gets its id again."""
    tabs = []
    try:
        peerjs_socket = re.compile(r"^wss://" + PEERJS_HOST.replace(".", r"\."))
        host, code = run.open_host(browser, query="?relay=0", held_sockets=peerjs_socket)
        tabs.append(host)
        phone = run.open_phone(browser, code + "&relay=0")
        tabs.append(phone)
        run.wait_pings("signal", phone, "rtc")
        mark = host.now_ms()
        if host.cut_sockets() != 1:
            raise Failure("The test did not hold the one socket of the host to the PeerJS broker.")
        lost = run.wait("host: the rtc host end reports the loss", lambda: host.state("rtc", "host") != "open")
        back = run.wait("host: the rtc host end opens again", lambda: host.state("rtc", "host") == "open")
        opened = host.log_time(r"^rtc\s+WebRTC open", mark)
        if opened is None:
            raise Failure("host: the log does not show that the host end opened again")
        run.note("signal", f"host: rtc host end lost after {lost:.0f} ms and open again {opened - mark:.0f} ms after the cut ({back:.0f} ms more)")
        before = phone.pongs("rtc")
        run.wait("phone: pings return after the cut", lambda: phone.pongs("rtc") >= before + 2)
        if phone.log_time(r"^rtc\s+link connecting") is not None:
            raise Failure("phone: the data channel did not stay open")
        run.note("signal", "phone: the data channel stayed open")
        second = run.open_phone(browser, code + "&relay=0")
        second.label = "phone 2"
        tabs.append(second)
        run.wait_pings("signal", second, "rtc")
        run.check_clean("signal", tabs)
    except Failure:
        run.show_logs(tabs)
        raise
    finally:
        if run.verbose:
            run.show_logs(tabs)
        for tab in tabs:
            tab.close()


def main():
    parser = argparse.ArgumentParser(description="Test the two links through the public brokers.")
    parser.add_argument("--built", action="store_true", help="build the site and test _site/")
    parser.add_argument("--only", default="", help="scenarios to run, with commas between them: " + ", ".join(SCENARIOS))
    parser.add_argument("--headed", action="store_true", help="show the browser window")
    parser.add_argument("--verbose", action="store_true", help="print the log of each page")
    parser.add_argument("--timeout", type=float, default=45, help="the time limit of one step, in seconds")
    parser.add_argument("--soak", type=float, default=13, help="how long the scenario both measures the ping times, in seconds")
    args = parser.parse_args()
    wanted = [name for name in args.only.split(",") if name] or list(SCENARIOS)
    unknown = [name for name in wanted if name not in SCENARIOS]
    if unknown:
        parser.error("unknown scenario: " + ", ".join(unknown))

    server, site = start_server(args.built)
    run = Run(site, args.timeout, args.verbose, args.soak)
    failures = []
    print(f"Site: {site} ({'_site' if args.built else 'site'})", flush=True)

    def launch(playwright, blocked_hosts=()):
        """Starts a browser. It cannot find the address of the blocked hosts."""
        options = []
        if blocked_hosts:
            options.append("--host-resolver-rules=" + ", ".join(f"MAP {host} ~NOTFOUND" for host in blocked_hosts))
        return playwright.chromium.launch(headless=not args.headed, args=options)

    def attempt(name, blocked_hosts, action):
        """Runs one scenario in a new browser and records a failure."""
        print(f"Scenario {name}:", flush=True)
        started = time.monotonic()
        browser = None
        try:
            browser = launch(playwright, blocked_hosts)
            action(browser)
            print(f"  [{name}] PASS in {time.monotonic() - started:.0f} s", flush=True)
        except Exception as error:  # noqa: BLE001
            failures.append(name)
            print(f"  [{name}] FAIL: {error}", flush=True)
        finally:
            if browser:
                browser.close()

    emqx_socket = re.compile(r"^wss://" + MQTT_HOSTS[0].replace(".", r"\."))
    try:
        with sync_playwright() as playwright:
            if "units" in wanted:
                attempt("units", (), lambda browser: scenario_units(run, browser))
            if "both" in wanted or "reload" in wanted:
                name = "both+reload" if "reload" in wanted else "both"
                attempt(name, (), lambda browser: scenario_both_and_reload(run, browser, "reload" in wanted))
            if "no-ice" in wanted:
                attempt("no-ice", (), lambda browser: scenario_one_link(
                    run, browser, "no-ice", "relay", "rtc", phone_options={"init_scripts": (NO_ICE,)}))
            if "no-webrtc" in wanted:
                attempt("no-webrtc", (), lambda browser: scenario_one_link(
                    run, browser, "no-webrtc", "relay", "rtc", phone_options={"init_scripts": (NO_WEBRTC,)}))
            if "no-peerjs" in wanted:
                attempt("no-peerjs", (PEERJS_HOST,), lambda browser: scenario_one_link(
                    run, browser, "no-peerjs", "relay", "rtc"))
            if "no-mqtt" in wanted:
                attempt("no-mqtt", MQTT_HOSTS, lambda browser: scenario_one_link(
                    run, browser, "no-mqtt", "rtc", "relay"))
            if "failover" in wanted:
                attempt("failover", MQTT_HOSTS[:1], lambda browser: scenario_relay_broker(run, browser, "failover"))
            if "split" in wanted:
                attempt("split", (), lambda browser: scenario_relay_broker(
                    run, browser, "split", host_options={"blocked_sockets": emqx_socket}))
            if "offline" in wanted:
                attempt("offline", (), lambda browser: scenario_offline(run, browser))
            if "signal" in wanted:
                attempt("signal", (), lambda browser: scenario_signal(run, browser))
    finally:
        server.terminate()

    print("Measured:")
    for line in run.measures:
        print(line)
    if failures:
        print("FAILED: " + ", ".join(failures))
        return 1
    print("All scenarios passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
