# /// script
# requires-python = ">=3.12"
# dependencies = [
#     "imageio-ffmpeg>=0.5.1",
#     "numpy>=2.0",
# ]
# ///
"""Test the script scripts/tts_generate.py with a fake API.

Examples:
  uv run tests/scripts/test_tts_generate.py              Run all tests.
  uv run tests/scripts/test_tts_generate.py key ledger   Run the tests with one of these words in the name.

The tests make no API call and cost nothing. They remove the API key from the environment and
they refuse each network connection. Each test uses a new temporary folder and its own ledger.
The exit code is 0 when all tests pass and 1 when a test fails.
"""

import base64
import contextlib
import importlib.util
import io
import json
import math
import os
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import time
import traceback
import types
import urllib.error
import urllib.request
from pathlib import Path

import numpy

sys.dont_write_bytecode = True
os.environ.pop("GEMINI_API_KEY", None)


def refuse_network(*args, **kwargs):
    raise OSError("The tests permit no network connection.")


socket.create_connection = refuse_network
socket.getaddrinfo = refuse_network
socket.socket.connect = refuse_network
socket.socket.connect_ex = refuse_network

REPO = Path(__file__).resolve().parents[2]
SCRIPT = REPO / "scripts" / "tts_generate.py"
FAKE_KEY = "FAKE-KEY-0123456789"
RATE = 24000
BASE = None      # The temporary folder of this test run.
FFMPEG = None    # The path of ffmpeg. The first copy of the script finds it.

A = {"id": "a1", "role": "announcer", "text": "Time's up! Pencils down!"}
N = {"id": "n1", "role": "narrator", "text": "Which planet has a day that lasts longer than its year?"}
SIX = [{"id": f"line-{number}", "role": "announcer", "text": f"This is the test line number {word} of the game."}
       for number, word in enumerate("one two three four five six".split())]


def expect(condition, message="the condition is false"):
    if not condition:
        raise AssertionError(message)


def expect_stop(function, *words):
    """Calls a function that must stop with an error. Returns the text of the error."""
    try:
        function()
    except Exception as error:
        text = f"{type(error).__name__}: {error}"
        for word in words:
            expect(word in text, f"{word!r} is not in {text!r}")
        return text
    raise AssertionError("the function did not stop")


def load():
    """Returns a new copy of the script as a module."""
    global FFMPEG
    spec = importlib.util.spec_from_file_location("tts_generate", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    if FFMPEG is None:
        FFMPEG = mod.ffmpeg()
    mod._FFMPEG = FFMPEG
    return mod


# ----- Fake audio and fake responses -----


def speech(seconds, level=0.25, lead=0.05, trail=0.05, seed=1):
    """Returns samples that are like speech: a voiced tone with syllables, and quiet ends."""
    rng = numpy.random.default_rng(seed)
    count = int(seconds * RATE)
    t = numpy.arange(count) / RATE
    tone = sum(numpy.sin(2 * numpy.pi * 130 * k * t + rng.uniform(0, 6.28)) / k for k in range(1, 12))
    body = tone * (0.55 + 0.45 * numpy.sin(2 * numpy.pi * 4.3 * t) ** 2)
    fade = int(0.08 * RATE)
    body[:fade] *= numpy.linspace(0, 1, fade)
    body[-fade:] *= numpy.linspace(1, 0, fade)
    body = body / numpy.abs(body).max() * level
    parts = (rng.normal(0, 0.00005, int(lead * RATE)), body, rng.normal(0, 0.00005, int(trail * RATE)))
    return numpy.round(numpy.concatenate(parts) * 32767).astype("<i2")


def chunk(name, payload):
    return name + struct.pack("<I", len(payload)) + payload + (b"\0" if len(payload) & 1 else b"")


def wav(samples, before=(), after=(), rate=RATE, channels=1, bits=16, kind=1, fmt_extra=b""):
    """Returns a WAV file. The API puts a C2PA chunk after the data chunk."""
    fmt = struct.pack("<HHIIHH", kind, channels, rate, rate * channels * bits // 8, channels * bits // 8, bits)
    body = b"WAVE" + chunk(b"fmt ", fmt + fmt_extra) + b"".join(chunk(name, payload) for name, payload in before)
    body += chunk(b"data", samples.astype("<i2").tobytes()) + b"".join(chunk(name, payload) for name, payload in after)
    return b"RIFF" + struct.pack("<I", len(body)) + body


C2PA = (b"C2PA", b"\x01\x7f" * 2001 + b"\x55")


def response(audio, mime="audio/wav", finish="STOP", usage=True):
    """Returns a 200 response with audio, as post_json gives it."""
    seconds = len(audio) / (2 * RATE)
    payload = {"candidates": [{"content": {"parts": [{"inlineData": {"mimeType": mime, "data": base64.b64encode(audio).decode()}}]},
                               "finishReason": finish}]}
    if usage:
        tokens = math.ceil(seconds * 25)
        payload["usageMetadata"] = {"promptTokenCount": 12, "candidatesTokenCount": tokens, "totalTokenCount": 12 + tokens}
    return 200, {}, payload


def no_audio(reason, where="candidate"):
    usage = {"promptTokenCount": 12, "totalTokenCount": 12}
    if where == "prompt":
        return 200, {}, {"promptFeedback": {"blockReason": reason}, "usageMetadata": usage}
    return 200, {}, {"candidates": [{"finishReason": reason}], "usageMetadata": usage}


def error(status, state, message, details=None):
    body = {"code": status, "status": state, "message": message}
    if details:
        body["details"] = details
    return status, {}, {"error": body}


def cut_off(text):
    """A response with audio that stops in the middle of a sound."""
    return response(wav(speech(2.0)[:int(1.2 * RATE)]))


class Run:
    """One test folder, and one copy of the script with a fake API."""

    def __init__(self, mode="wav"):
        self.mod = load()
        self.work = Path(tempfile.mkdtemp(prefix="run-", dir=BASE))
        self.mod.ROOT = self.work
        self.mod.DEFAULT_LEDGER = self.work / "home" / ".studio-live" / "tts-ledger.json"
        self.out = self.work / "out"
        self.ledger = self.work / "ledger.json"
        self.cache = self.work / "cache"
        self.mode = mode
        self.calls = []       # The spoken text of each API call.
        self.keys = []        # The key of each API call.
        self.script = []      # The next responses, for any text.
        self.answers = {}     # The next responses for one spoken text.
        self.sleeps = []
        self.mod.post_json = self.post_json
        self.mod.time = types.SimpleNamespace(sleep=self.sleeps.append)

    def audio_for(self, text):
        seconds = max(0.5, self.mod.spoken_length(text) / 12.0)
        samples = speech(seconds, seed=len(text))
        if self.mode == "wav":
            return response(wav(samples, after=[C2PA]))
        return response(samples.tobytes(), "audio/L16;codec=pcm;rate=24000")

    def post_json(self, url, body, key, timeout=180):
        text = body["contents"][0]["parts"][0]["text"]
        self.calls.append(text)
        self.keys.append(key)
        expect(url == self.mod.API_URL and body["generationConfig"]["maxOutputTokens"] > 0)
        queue = self.answers.get(text) or self.script
        if not queue:
            return self.audio_for(text)
        item = queue.pop(0)
        if isinstance(item, BaseException):
            raise item
        return item(text) if callable(item) else item

    def lines(self, lines, name="lines.json"):
        path = self.work / name
        path.write_text(json.dumps(lines), encoding="ascii")
        return path

    def main(self, lines_path, *args, key=FAKE_KEY, new_ledger=True, ledger=True):
        """Runs the main function of the script. Returns the exit code, the text and the number of API calls."""
        argv = ["tts_generate.py", str(lines_path), "--out", str(self.out), "--cache", str(self.cache)]
        argv += ["--ledger", str(self.ledger)] if ledger else []
        argv += ["--new-ledger"] if new_ledger else []
        before = len(self.calls)
        buffer = io.TextIOWrapper(io.BytesIO(), encoding="utf-8", write_through=True)
        old_argv = sys.argv
        sys.argv = argv + list(args)
        if key is not None:
            os.environ["GEMINI_API_KEY"] = key
        try:
            with contextlib.redirect_stdout(buffer), contextlib.redirect_stderr(buffer):
                code = self.mod.main()
        except SystemExit as stop:
            code = stop.code
        finally:
            sys.argv = old_argv
            os.environ.pop("GEMINI_API_KEY", None)
        text = buffer.buffer.getvalue().decode("utf-8")
        print(text.rstrip())
        print(f"--> exit {code!r}, API calls {len(self.calls) - before}")
        return code, text, len(self.calls) - before

    def manifest(self):
        return json.loads((self.out / "manifest.json").read_text(encoding="ascii"))["clips"]

    def ledger_calls(self):
        return json.loads(self.ledger.read_text(encoding="ascii"))["calls"]

    def mp3_files(self):
        return sorted(path.name for path in self.out.glob("*.mp3"))

    def cache_files(self):
        return sorted(self.cache.glob("*.wav")) if self.cache.exists() else []

    def temporary_files(self):
        return sorted(path.name for path in self.work.rglob("*.tmp"))


# ----- A. The key -----


def test_key_with_line_end():
    """A key that ends with CR LF works. The script removes the line end."""
    run = Run()
    code, text, calls = run.main(run.lines([A]), key=FAKE_KEY + "\r\n")
    expect(code == 0 and calls == 1 and run.keys == [FAKE_KEY])
    expect(FAKE_KEY not in text)


def test_key_with_bad_character():
    """A key with a wrong character stops the run before a call. No message shows the key."""
    run = Run()
    bad = 'FAKE KEY "0123"'
    code, text, calls = run.main(run.lines([A]), key=bad)
    expect(code == 2 and calls == 0 and "STOP" in text)
    expect(bad not in text and "0123" not in text and not run.ledger.exists())


def test_key_post_json():
    """The real post_json refuses a bad key and a wrong host. It hides the key in each error and response."""
    mod = load()
    for url in ("https://example.com/v1beta/models/x:generateContent", "http://generativelanguage.googleapis.com/x",
                "https://generativelanguage.googleapis.com.evil.example/x"):
        expect_stop(lambda url=url: mod.post_json(url, {}, FAKE_KEY), "ValueError")
    for suffix in ("\n", "\r\n", " ", "\t", '"'):
        text = expect_stop(lambda suffix=suffix: mod.post_json(mod.API_URL, {"a": 1}, FAKE_KEY + suffix), "StopRun")
        expect(FAKE_KEY not in text)
    expect_stop(lambda: mod.post_json(mod.API_URL, {}, ""), "StopRun", "not set")
    expect(mod.NoRedirect().redirect_request(None, None, 302, "Found", {}, "https://example.com/") is None)

    class FakeResponse(io.BytesIO):
        status = 400
        headers = {"X-Echo": f"key={FAKE_KEY}"}

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    class FakeOpener:
        def __init__(self, result):
            self.result = result

        def open(self, request, timeout=None):
            expect(request.get_header("X-goog-api-key") == FAKE_KEY and request.host == mod.API_HOST)
            if isinstance(self.result, Exception):
                raise self.result
            return FakeResponse(self.result)

    real = urllib.request.build_opener
    try:
        # The http.client module puts the header value into this error text.
        urllib.request.build_opener = lambda *handlers: FakeOpener(ValueError(f"Invalid header value b'{FAKE_KEY}'"))
        try:
            mod.post_json(mod.API_URL, {}, FAKE_KEY)
            raise AssertionError("the function did not stop")
        except mod.StopRun as stop:
            expect(FAKE_KEY not in "".join(traceback.format_exception(stop)), "the traceback shows the key")
        # A response with the key as plain text and with a JSON escape.
        body = b'{"error": {"message": "bad key ' + FAKE_KEY.encode() + b" and \\u0046" + FAKE_KEY[1:].encode()
        body += b'", "status": "INVALID_ARGUMENT"}, "' + FAKE_KEY.encode() + b'": 1}'
        urllib.request.build_opener = lambda *handlers: FakeOpener(body)
        status, headers, payload = mod.post_json(mod.API_URL, {}, FAKE_KEY)
        expect(status == 400 and "[key]" in payload["error"]["message"])
        expect(FAKE_KEY not in json.dumps([headers, payload]), "the response shows the key")
        # A response that is not JSON.
        urllib.request.build_opener = lambda *handlers: FakeOpener(b"<html>" + FAKE_KEY.encode())
        status, headers, payload = mod.post_json(mod.API_URL, {}, FAKE_KEY)
        expect(FAKE_KEY not in json.dumps(payload) and "error" in payload)
    finally:
        urllib.request.build_opener = real


def test_resource_limits():
    """Overlong replies and a stuck encoder stop without an unbounded read or wait."""
    mod = load()
    mod.RESPONSE_LIMIT = 5
    expect(mod.read_body(io.BytesIO(b"hello")) == b"hello")
    stream = io.BytesIO(b"excess data")
    expect_stop(lambda: mod.read_body(stream), "StopRun", "size limit")
    expect(stream.tell() == 6)

    def timeout(command, **options):
        expect(0 < options["timeout"] <= 90)
        raise subprocess.TimeoutExpired(command, options["timeout"])

    mod.subprocess = types.SimpleNamespace(run=timeout, TimeoutExpired=subprocess.TimeoutExpired,
                                            DEVNULL=subprocess.DEVNULL)
    expect_stop(lambda: mod.run_ffmpeg(["-version"]), "ClipError", "90 seconds")
    mod._FFMPEG = None
    expect_stop(mod.ffmpeg, "StopRun", "list its capabilities")


def test_key_not_in_child_environment():
    """The ffmpeg processes get an environment without the key."""
    mod = load()
    seen = []

    def record(command, **options):
        seen.append(options.get("env"))
        return subprocess.run(command, **options)

    mod.subprocess = types.SimpleNamespace(run=record, DEVNULL=subprocess.DEVNULL)
    mod._FFMPEG = None
    os.environ["GEMINI_API_KEY"] = FAKE_KEY
    try:
        mod.measure(speech(1.0), -17.0)
        expect("GEMINI_API_KEY" not in mod.child_environment() and "PATH" in {name.upper() for name in mod.child_environment()})
    finally:
        os.environ.pop("GEMINI_API_KEY", None)
    expect(len(seen) == 3 and all(env is not None and "GEMINI_API_KEY" not in env for env in seen))


def test_key_missing_and_bad_cache():
    """With no key, a cache file that fails makes no request with an empty key."""
    run = Run()
    path = run.lines([A])
    run.main(path)
    (run.out / run.mp3_files()[0]).unlink()
    run.cache_files()[0].write_bytes(wav(speech(0.1)))
    code, text, calls = run.main(path, key=None)
    expect(code == 2 and calls == 0 and "GEMINI_API_KEY is not set" in text)
    code, text, calls = run.main(path, key=None)
    expect(code == 2 and calls == 0)


# ----- B. The budget -----


def test_ledger_missing():
    """A missing ledger file stops the run, unless --new-ledger is given. The default is in the home folder."""
    run = Run()
    path = run.lines([A])
    code, text, calls = run.main(path, new_ledger=False)
    expect(code == 2 and calls == 0 and "is missing" in text and not run.ledger.exists())
    code, text, calls = run.main(path, "--dry-run", new_ledger=False)
    expect(code == 2 and "is missing" in text)
    code, text, calls = run.main(path, "--ledger", str(run.work / "new" / "folder" / "ledger.json"))
    expect(code == 0 and calls == 1 and (run.work / "new" / "folder" / "ledger.json").exists())
    home = run.mod.DEFAULT_LEDGER
    expect(home.parent.name == ".studio-live" and not home.exists())
    code, text, calls = run.main(run.lines([N], "more.json"), "--out", str(run.work / "out2"), ledger=False)
    expect(code == 0 and calls == 1 and len(json.loads(home.read_text())["calls"]) == 1)
    # The real default is in the home folder of the user, not in the copy of the project.
    expect(load().DEFAULT_LEDGER == Path.home() / ".studio-live" / "tts-ledger.json")


def test_ledger_lock():
    """Only one run can use the ledger. A run that was killed leaves no lock."""
    run = Run()
    path = run.lines([A])
    run.main(path)
    one = run.mod.Ledger(run.ledger, 1.0)
    expect_stop(lambda: run.mod.Ledger(run.ledger, 1.0), "StopRun", "different run")
    code, text, calls = run.main(run.lines([A, N], "more.json"))
    expect(code == 2 and calls == 0 and "different run" in text)
    one.close()
    run.mod.Ledger(run.ledger, 1.0).close()
    # A different process holds the lock.
    child_code = (
        "import importlib.util, sys\n"
        "spec = importlib.util.spec_from_file_location('tts_generate', sys.argv[1])\n"
        "mod = importlib.util.module_from_spec(spec)\n"
        "spec.loader.exec_module(mod)\n"
        "ledger = mod.Ledger(sys.argv[2], 1.0)\n"
        "print('locked', flush=True)\n"
        "sys.stdin.readline()\n"
    )
    child = subprocess.Popen([sys.executable, "-B", "-c", child_code, str(SCRIPT), str(run.ledger)],
                             stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    try:
        expect(child.stdout.readline().strip() == "locked")
        code, text, calls = run.main(run.work / "more.json")
        expect(code == 2 and calls == 0 and "different run" in text)
    finally:
        child.kill()
        child.wait()
    code, text, calls = run.main(run.work / "more.json")
    expect(code == 0 and calls == 1)


def test_ledger_budget_values():
    """The budget must be a finite number that is not negative."""
    run = Run()
    path = run.lines([A])
    for value in ("nan", "inf", "-1", "-inf", "x"):
        code, text, calls = run.main(path, "--budget", value)
        expect(code == 2 and calls == 0 and "usage:" in text, f"--budget {value}")
    for value in (float("nan"), float("inf"), -1.0, "30", True):
        expect_stop(lambda value=value: run.mod.Ledger(run.work / "b.json", value, create=True), "StopRun")
    expect(not (run.work / "b.json").exists())
    ledger = run.mod.Ledger(run.work / "b.json", 0.01, create=True)
    expect_stop(lambda: ledger.open_call("x", float("nan")), "BudgetError")
    expect_stop(lambda: ledger.open_call("x", 0.011), "BudgetError")
    ledger.close()


def test_ledger_file_checks():
    """A ledger file that is not correct stops the run. The script does not replace it."""
    run = Run()
    path = run.work / "ledger.json"
    good = {"version": 1, "total_usd": 0.5, "calls": [{"cost_usd": 0.25}, {"cost_usd": 0.25}]}
    path.write_text(json.dumps(good))
    ledger = run.mod.Ledger(path, 1.0)
    expect(ledger.total() == 0.5)
    ledger.close()
    bad = ["", "{", "{}", "[]", '{"calls": [{"cost_usd": "1"}], "total_usd": 1}', '{"calls": [{}], "total_usd": 0}',
           '{"calls": [{"cost_usd": -5}], "total_usd": -5}', '{"calls": [{"cost_usd": NaN}], "total_usd": 0}',
           '{"calls": [{"cost_usd": true}], "total_usd": 1}', '{"calls": [], "total_usd": 29.99}',
           '{"calls": [{"cost_usd": 1}], "total_usd": 0}', '{"calls": [{"cost_usd": Infinity}], "total_usd": Infinity}',
           '{"calls": [{"cost_usd": 1}]}']
    for text in bad:
        path.write_text(text)
        expect_stop(lambda: run.mod.Ledger(path, 1.0), "StopRun", "not correct")
        expect_stop(lambda: run.mod.Ledger(path, 1.0, create=True), "StopRun", "not correct")
        expect(path.read_text() == text, "the script changed the ledger file")
    code, text, calls = run.main(run.lines([A]))
    expect(code == 2 and calls == 0 and "not correct" in text)


def test_ledger_cost_rules():
    """The ledger keeps the maximum cost when a response does not show its cost."""
    run = Run()
    mod = run.mod
    ledger = mod.Ledger(run.ledger, 1.0, create=True)

    def close(status, usage, seconds, maximum=0.01):
        call = ledger.open_call("x", maximum)
        ledger.close_call(call, status, usage, seconds)
        return call["cost_usd"], call["state"]

    for status in (500, 502, 503, 504, 408):
        expect(close(status, None, 0.0) == (0.01, "cost not known"), f"HTTP {status}")
    expect(close(503, {"promptTokenCount": 10, "totalTokenCount": 10}, 0.0)[0] == 0.01)
    expect(close(200, None, 0.0) == (0.01, "cost not known"))
    expect(close(200, {"promptTokenCount": "x", "totalTokenCount": float("nan")}, 0.0) == (0.01, "cost not known"))
    expect(close(200, {"promptTokenCount": 30, "totalTokenCount": 30}, 0.0) == (0.00003, "done"))
    for status in (400, 401, 403, 404, 429):
        expect(close(status, None, 0.0) == (0.0, "done"), f"HTTP {status}")
    expect(close(200, None, 4.0)[0] == round(mod.cost_usd(0, 100), 8))
    usage = {"promptTokenCount": 20, "candidatesTokenCount": 100, "thoughtsTokenCount": 50, "totalTokenCount": 170}
    expect(close(200, usage, 4.0)[0] == round(mod.cost_usd(20, 150), 8))
    # A cost above the maximum stops the run. The ledger has the real cost.
    usage = {"promptTokenCount": 20, "candidatesTokenCount": 15000, "totalTokenCount": 15020}
    expect_stop(lambda: close(200, usage, 600.0, 0.003), "StopRun", "more than its maximum")
    ledger.close()
    last = run.ledger_calls()[-1]
    expect(last["cost_usd"] == round(mod.cost_usd(20, 15000), 8) and last["state"] == "done")
    # The total in the file agrees with the calls.
    mod.Ledger(run.ledger, 1.0).close()


def test_ledger_input_limit():
    """The input estimate is an upper limit. These are the token counts of real responses."""
    mod = load()
    real = [("Time's up!", 6), ("<laugh>", 4), ("Correct!", 3), ("Have a wonderful day!", 6),
            ("Holy shit! Rocket just crushed that question!", 10),
            ("And Rocket takes the lead with two questions to go! What a comeback!", 16)]
    for text, tokens in real:
        expect(len(text.encode("utf-8")) >= tokens and mod.input_token_limit(text, "") >= tokens, text)
    text = "Caf\u00e9 \u00e0 la cr\u00e8me \u2014 \U0001F600"
    expect(mod.input_token_limit(text, "calm") == len(text.encode("utf-8")) + 4 + mod.MAX_EXTRA_INPUT_TOKENS)
    expected, maximum, seconds = mod.estimate_call("Time's up! Pencils down!", "calm")
    expect(0 < expected < maximum and seconds > 0)
    expect(maximum >= mod.cost_usd(mod.input_token_limit("Time's up! Pencils down!", "calm"), 0))


def test_ledger_server_errors_in_a_run():
    """A 503 response and a 200 response that is not JSON keep their maximum cost in the ledger."""
    run = Run()
    not_json = (200, {}, {"error": {"code": 200, "message": "<html>"}})
    run.script = [error(503, "UNAVAILABLE", "overloaded"), not_json]
    code, text, calls = run.main(run.lines([A]))
    expect(code == 0 and calls == 3 and len(run.sleeps) == 1)
    entries = run.ledger_calls()
    expect([entry["state"] for entry in entries] == ["cost not known", "cost not known", "done"])
    expect(entries[0]["cost_usd"] == entries[0]["maximum_usd"] > 0 and entries[1]["cost_usd"] == entries[1]["maximum_usd"])
    expect(0 < entries[2]["cost_usd"] < entries[2]["maximum_usd"])


def test_ledger_save_fails_after_a_response():
    """The audio is in the cache before the ledger closes the call. A later run does not pay again."""
    run = Run()
    path = run.lines([A])
    real_save = run.mod.Ledger.save
    count = [0]

    def flaky(self):
        count[0] += 1
        if count[0] == 3:      # 1: the new ledger. 2: the open call. 3: the closed call.
            raise PermissionError(13, "Access is denied")
        return real_save(self)

    run.mod.Ledger.save = flaky
    code, text, calls = run.main(path)
    expect(code == 2 and calls == 1 and "STOP" in text)
    expect(len(run.cache_files()) == 1, "the audio is not in the cache")
    entries = run.ledger_calls()
    expect(len(entries) == 1 and entries[0]["state"] == "pending" and entries[0]["cost_usd"] == entries[0]["maximum_usd"])
    run.mod.Ledger.save = real_save
    code, text, calls = run.main(path)
    expect(code == 0 and calls == 0 and len(run.manifest()) == 1)


def test_ledger_replace_tries():
    """The script tries again when a different program has a file open."""
    mod = load()
    sleeps = []
    mod.time = types.SimpleNamespace(sleep=sleeps.append)
    work = Path(tempfile.mkdtemp(prefix="run-", dir=BASE))
    target = work / "held.json"
    mod.write_json(target, {"a": 1})
    real = os.replace
    fails = [2]

    def flaky(source, destination):
        if fails[0] > 0:
            fails[0] -= 1
            raise PermissionError(13, "Access is denied")
        return real(source, destination)

    os.replace = flaky
    try:
        mod.write_json(target, {"a": 2})
        expect(json.loads(target.read_text()) == {"a": 2} and len(sleeps) == 2)
        fails[0] = 100
        expect_stop(lambda: mod.write_json(target, {"a": 3}), "PermissionError")
        expect(len(sleeps) == 2 + mod.REPLACE_TRIES - 1)
    finally:
        os.replace = real
    expect(json.loads(target.read_text()) == {"a": 2} and sorted(path.name for path in work.iterdir()) == ["held.json"])


def test_stop_after_three_failed_lines():
    """Three lines in a row that fail stop the run."""
    run = Run()
    path = run.lines(SIX)
    run.script = [cut_off] * 100
    code, text, calls = run.main(path)
    expect(code == 2 and calls == 9 and "3 lines in a row failed" in text)
    report = json.loads((run.work / "lines.report.json").read_text())
    expect([item["id"] for item in report["failed"]] == ["line-0", "line-1", "line-2"])
    expect(all(item["retry"] is False for item in report["failed"]))
    # The limit counts each API call. The run does not try the failed lines again.
    code, text, calls = run.main(path, "--limit", "1")
    expect(code == 2 and calls == 1 and "limit of 1" in text and run.calls[-1] == SIX[3]["text"])


def test_limit_counts_each_call():
    """The limit counts an API call for a clip that fails, and a clip from the cache."""
    run = Run()
    path = run.lines(SIX)
    run.script = [cut_off] * 100
    code, text, calls = run.main(path, "--limit", "1")
    expect(code == 2 and calls == 1 and len(run.ledger_calls()) == 1)
    run.script = []
    code, text, calls = run.main(path, "--limit", "4")
    expect(code == 2 and calls == 4 and len(run.manifest()) == 4)
    code, text, calls = run.main(path)
    expect(code == 0 and calls == 2)
    for name in run.mp3_files():
        (run.out / name).unlink()
    code, text, calls = run.main(path, "--limit", "2")
    expect(code == 2 and calls == 0 and len(run.mp3_files()) == 2)


def test_limit_and_rpm_include_retries():
    """A retry uses one call and waits for both the rate limit and the server delay."""
    run = Run()
    path = run.lines([A])
    busy = error(503, "UNAVAILABLE", "overloaded")
    slow = error(429, "RESOURCE_EXHAUSTED", "slow down", [{"retryDelay": "12.5s"}])
    run.script = [busy, slow, TimeoutError()]
    code, text, calls = run.main(path, "--limit", "3", "--rpm", "6")
    expect(code == 2 and calls == 3 and "limit of 3" in text)
    expect([entry["state"] for entry in run.ledger_calls()] == ["cost not known", "done", "no response"])
    expect(len(run.sleeps) == 2 and run.sleeps[0] == 10 and 12.5 <= run.sleeps[1] <= 13.5)
    code, text, calls = run.main(path, "--limit", "1")
    expect(code == 0 and calls == 1 and len(run.ledger_calls()) == 4)


def test_failed_line_is_not_paid_again():
    """A line with audio that failed gets a new try only with --retry-failed."""
    run = Run()
    path = run.lines([A, N])
    silent = response(wav(numpy.zeros(RATE, dtype="<i2")))
    run.answers[A["text"]] = [silent] * 3
    code, text, calls = run.main(path)
    expect(code == 1 and calls == 4 and "Failed: a1: the clip is silent" in text and "--retry-failed" in text)
    code, text, calls = run.main(path)
    expect(code == 1 and calls == 0 and "Failed: a1" in text)
    code, text, calls = run.main(path, "--dry-run")
    expect(code == 0 and "Clips to generate: 0." in text)
    run.answers[A["text"]] = [silent]
    code, text, calls = run.main(path, "--retry-failed")
    expect(code == 0 and calls == 2 and not (run.work / "lines.report.json").exists())
    # New words for the line give a new try without the option.
    run.answers[A["text"]] = [silent] * 3
    run.out.joinpath(run.manifest()[0]["file"]).unlink()
    for cache_file in run.cache_files():
        cache_file.unlink()
    code, text, calls = run.main(path)
    expect(code == 1 and calls == 3)
    code, text, calls = run.main(run.lines([dict(A, text="Time is up! Pencils down!"), N]))
    expect(code == 0 and calls == 1)


def test_number_line():
    """A number with many zeros is short when spoken. The duration check permits it."""
    run = Run()
    big = {"id": "big", "role": "announcer", "text": "1,000,000,000,000"}
    run.script = [response(wav(speech(0.9, seed=5)))]
    code, text, calls = run.main(run.lines([big]))
    expect(code == 0 and calls == 1)
    shortest, longest = run.mod.duration_limits("777,777")
    expect(shortest < 0.1 and longest > 62 / 12.0)


def test_unexpected_audio_format_stops():
    """Audio in a new format stops the run after one call."""
    for make in (lambda text: response(wav(speech(2.0), rate=48000)),
                 lambda text: response(wav(numpy.repeat(speech(2.0), 2), channels=2)),
                 lambda text: response(speech(2.0).tobytes(), "audio/ogg")):
        run = Run()
        run.script = [make] * 100
        code, text, calls = run.main(run.lines(SIX))
        expect(code == 2 and calls == 1 and "format" in text and not run.cache_files())
        expect(not (run.work / "lines.report.json").exists())


# ----- C. The audio -----


def test_cache_has_wav_for_raw_pcm():
    """The cache has a WAV file also when the API gives raw PCM. A new audio setting costs nothing."""
    for mode in ("wav", "pcm"):
        run = Run(mode)
        path = run.lines([A, N])
        code, text, calls = run.main(path)
        expect(code == 0 and calls == 2)
        for cache_file in run.cache_files():
            data = cache_file.read_bytes()
            expect(data[:4] == b"RIFF" and data[8:16] == b"WAVEfmt " and b"C2PA" not in data and len(data) % 2 == 0)
        expect(len(run.cache_files()) == 2 and not run.temporary_files())
        old = run.mp3_files()
        run.mod.AUDIO["tail_ms"] = 150
        code, text, calls = run.main(path)
        expect(code == 0 and calls == 0 and len(run.mp3_files()) == 4 and not set(old) & {clip["file"] for clip in run.manifest()})
        code, text, calls = run.main(path, "--check")
        expect(code == 0)


def test_cache_file_that_fails():
    """The script deletes a cache file that fails and calls the API."""
    run = Run()
    path = run.lines([N])
    two_parts = numpy.concatenate((speech(1.6, seed=3, trail=0.4), speech(1.6, seed=4)))
    run.script = [response(wav(two_parts))]
    run.main(path)
    cache_file = run.cache_files()[0]
    whole = cache_file.read_bytes()
    cut = 44 + int(2.1 * RATE) * 2
    cases = {
        "an empty file": b"",
        "a file that stops in a pause": whole[:cut],
        "a complete file with the first part only": run.mod.wav_bytes(two_parts[:int(2.1 * RATE)]),
        "not a WAV file": b"not a WAV file",
    }
    for name, data in cases.items():
        (run.out / run.manifest()[0]["file"]).unlink()
        cache_file.write_bytes(data)
        run.script = [response(wav(two_parts))]
        code, text, calls = run.main(path)
        expect(code == 0 and calls == 1 and "the audio in the cache fails" in text, name)
        expect(cache_file.read_bytes() == whole, name)
    code, text, calls = run.main(path, "--check")
    expect(code == 0)


def test_wav_parser():
    """The parser reads the audio of the API and refuses a file that is not complete or not PCM."""
    mod = load()
    samples = speech(1.0)
    plain = wav(samples)
    with_c2pa = wav(samples, after=[C2PA])
    at = with_c2pa.index(b"data")
    extensible = b"\x16\0" + b"\x10\0" + b"\x04\0\0\0"
    good = {
        "plain": ("audio/wav", plain),
        "C2PA chunk after the data": ("audio/wav", with_c2pa),
        "odd LIST chunk before the data": ("audio/wav", wav(samples, before=[(b"LIST", b"abc")])),
        "odd C2PA chunk before the data": ("audio/wav", wav(samples, before=[C2PA])),
        "fmt chunk of 18 bytes": ("audio/wav", wav(samples, fmt_extra=b"\0\0")),
        "extensible PCM": ("audio/wav", wav(samples, kind=0xFFFE, fmt_extra=extensible + mod.PCM_SUBFORMAT)),
        "raw PCM": ("audio/L16;codec=pcm;rate=24000", samples.tobytes()),
        "raw PCM, upper case": ("Audio/L16; RATE=24000", samples.tobytes()),
        "raw PCM, bitrate before rate": ("audio/L16;bitrate=48000;rate=24000;channels=1", samples.tobytes()),
        "raw PCM, audio/pcm": ("audio/pcm;rate=24000", samples.tobytes()),
        "the wrong MIME type with a WAV file": ("application/octet-stream", plain),
    }
    for name, (mime, data) in good.items():
        result = mod.samples_from_audio(mime, data)
        expect(len(result) == len(samples) and bool((result == samples).all()), name)
    float_guid = bytes.fromhex("0300000000001000800000aa00389b71")
    bad = {
        "data size 0 before a C2PA chunk": ("audio/wav", with_c2pa[:at + 4] + struct.pack("<I", 0) + with_c2pa[at + 8:], False),
        "data size FFFFFFFF": ("audio/wav", with_c2pa[:at + 4] + struct.pack("<I", 0xFFFFFFFF) + with_c2pa[at + 8:], False),
        "cut at 60 percent": ("audio/wav", plain[:int(len(plain) * 0.6)], False),
        "cut in the header": ("audio/wav", plain[:20], False),
        "cut in a chunk before the data": ("audio/wav", wav(samples, before=[C2PA])[:1000], False),
        "data chunk before the fmt chunk": ("audio/wav", plain[:12] + plain[36:] + plain[12:36], False),
        "odd data length": ("audio/L16;rate=24000", samples.tobytes() + b"\x01", False),
        "no data": ("audio/L16;rate=24000", b"", False),
        "extensible without the PCM sub-format": ("audio/wav", wav(samples, kind=0xFFFE, fmt_extra=extensible + float_guid), True),
        "extensible with a short header": ("audio/wav", wav(samples, kind=0xFFFE, fmt_extra=b"\x16\0" + b"\0" * 6), True),
        "raw PCM as audio/wav": ("audio/wav", samples.tobytes(), True),
        "empty bytes as audio/wav": ("audio/wav", b"", True),
        "rate 22050": ("audio/L16;rate=22050", samples.tobytes(), True),
        "rate 48000 in a WAV file": ("audio/wav", wav(samples, rate=48000), True),
        "no rate": ("audio/L16;codec=pcm", samples.tobytes(), True),
        "2 channels in the MIME type": ("audio/L16;rate=24000;channels=2", samples.tobytes(), True),
        "2 channels in a WAV file": ("audio/wav", wav(samples, channels=2), True),
        "float audio": ("audio/wav", wav(samples, kind=3), True),
        "8 bits": ("audio/wav", wav(samples, bits=8), True),
        "a different codec": ("audio/L16;codec=opus;rate=24000", samples.tobytes(), True),
    }
    for name, (mime, data, is_format) in bad.items():
        try:
            mod.samples_from_audio(mime, data)
            raise AssertionError(f"the parser accepted: {name}")
        except mod.ClipError as failure:
            expect(isinstance(failure, mod.FormatError) == is_format, f"{name}: {type(failure).__name__}: {failure}")
    again = mod.samples_from_audio("audio/wav", mod.wav_bytes(samples))
    expect(bool((again == samples).all()) and len(mod.wav_bytes(samples)) == 44 + 2 * len(samples))


def test_mp3_file_is_complete_or_absent():
    """A stop in the middle of the encode leaves the old MP3 file as it was, and no temporary file."""
    run = Run()
    path = run.lines([N])
    run.main(path, "--name-by-id")
    target = run.out / "n1.mp3"
    good = target.read_bytes()
    run.mod.AUDIO["tail_ms"] = 150
    real_encode = run.mod.encode

    def stop_in_encode(samples, lufs, out):
        out.write_bytes(good[:len(good) // 3])
        raise KeyboardInterrupt()

    run.mod.encode = stop_in_encode
    code, text, calls = run.main(path, "--name-by-id")
    expect(code == 130 and calls == 0 and "The user stopped the run" in text and "Spend of this run" in text)
    expect(target.read_bytes() == good and not run.temporary_files() and run.mp3_files() == ["n1.mp3"])
    run.mod.encode = real_encode
    code, text, calls = run.main(path, "--name-by-id")
    expect(code == 0 and calls == 0 and target.read_bytes() != good)
    code, text, calls = run.main(path, "--name-by-id", "--check")
    expect(code == 0)


def test_mp3_file_after_an_ffmpeg_error():
    """An error of ffmpeg leaves no MP3 file. The audio stays in the cache, and a later run is free."""
    run = Run()
    path = run.lines([A])
    real = run.mod.run_ffmpeg
    count = [0]

    def fail_late(arguments, samples=None):
        result = real(arguments, samples)
        count[0] += 1
        if count[0] == 3:      # 1: the measurement. 2: the encode. 3: the decode of the MP3 file.
            raise run.mod.ClipError("ffmpeg failed: a test error")
        return result

    run.mod.run_ffmpeg = fail_late
    code, text, calls = run.main(path)
    expect(code == 1 and calls == 1 and "Failed: a1: ffmpeg failed" in text)
    expect(not run.mp3_files() and not run.temporary_files() and run.manifest() == [] and len(run.cache_files()) == 1)
    expect(json.loads((run.work / "lines.report.json").read_text())["failed"][0]["retry"] is True)
    code, text, calls = run.main(path)
    expect(code == 0 and calls == 0 and len(run.mp3_files()) == 1)


def test_duration_limits():
    """A clip with half of its words fails the duration check. Natural speech passes."""
    mod = load()
    text = N["text"]
    chars = mod.spoken_length(text)
    expect(chars == 44)
    for rate, good in ((7.5, True), (10.0, True), (15.9, True), (19.5, False), (24.0, False), (3.0, False)):
        findings = mod.check_speech(speech(chars / rate, lead=0.2, trail=0.2), text)
        expect((findings == []) == good, f"{rate} characters per second: {findings}")
    # These are the fastest real clips: 7 characters in 0.44 s and 43 characters in 2.74 s.
    expect(mod.check_speech(speech(0.44), "Correct!") == [])
    expect(mod.check_speech(speech(2.74), "What the fuck was that? Did you even read the question?") == [])
    # The last sentence of 99 characters is missing.
    answer = ("The answer is Venus. One day there lasts two hundred and forty-three Earth days, "
              "which is a long time to wait for the weekend.")
    expect(mod.check_speech(speech(1.5), answer) != [] and mod.check_speech(speech(10.74), answer) == [])
    expect(mod.check_speech(numpy.zeros(RATE, dtype="<i2"), "Hello") == ["the clip is silent"])
    expect(any("cut off" in finding for finding in mod.check_raw(speech(2.0)[:int(1.2 * RATE)], "Time's up! Pencils down!", "STOP")))
    expect(any("MAX_TOKENS" in finding for finding in mod.check_raw(speech(1.5), "Time's up! Pencils down!", "MAX_TOKENS")))


def test_margin_keeps_soft_ends():
    """The clip keeps the soft audio before and after the speech."""
    mod = load()
    rng = numpy.random.default_rng(7)
    soft_level = 10 ** (-50 / 20) * 32768
    body = speech(1.0, lead=0.0, trail=0.0).astype(numpy.float64)
    quiet = rng.normal(0, 1.5, int(0.3 * RATE))
    parts = (quiet, rng.normal(0, soft_level, int(0.08 * RATE)), body, rng.normal(0, soft_level, int(0.12 * RATE)), quiet)
    clip, factor = mod.render(numpy.round(numpy.concatenate(parts)).astype("<i2"), "Half of both", None)
    expect(factor == 1.0)
    start, end = mod.speech_range(clip)

    def level(first, last):
        part = clip[first:last].astype(numpy.float64) / 32768
        return 20 * math.log10(max(float(numpy.sqrt((part ** 2).mean())), 1e-9))

    ms = RATE // 1000
    expect(level(start - 50 * ms, start - 10 * ms) > -53, "the soft start is missing")
    expect(level(end + 5 * ms, end + 35 * ms) > -53, "the soft end is missing")
    expect(level(0, 15 * ms) < -100 and level(len(clip) - 95 * ms, len(clip)) < -100, "the silence is missing")
    margin = mod.AUDIO["margin_ms"]
    expect(abs(len(clip) / ms - (mod.AUDIO["head_ms"] + mod.AUDIO["tail_ms"] + 2 * margin + 1000)) <= 40)


def test_encode_facts_are_for_the_file():
    """The facts of the encode give the gain of the file, also after the last correction."""
    mod = load()
    gains = []
    results = [(-20.0, -6.0)]

    def fake_ffmpeg(arguments, samples=None):
        if "-af" in arguments and "volume" in arguments[arguments.index("-af") + 1]:
            gains.append(float(arguments[arguments.index("-af") + 1].split("volume=")[1].split("dB")[0]))
        return b"", ""

    mod.run_ffmpeg = fake_ffmpeg
    mod.decode_mp3 = lambda path: numpy.zeros(RATE, dtype="<f4")
    # Each MP3 file is 1 LU below the target. Thus the function corrects the gain in each pass.
    mod.measure = lambda samples, target: results.pop(0) if results else (target - 1.0, -6.0)
    facts = mod.encode(speech(1.0), -17.0, Path("unused.mp3"))
    expect(gains == [3.0, 4.0, 5.0, 6.0] and len(gains) == mod.ENCODE_PASSES, str(gains))
    expect(facts["gain_db"] == gains[-1], f"the facts give {facts['gain_db']}, the file has {gains[-1]}")


def test_decode_keeps_peaks_above_full_scale():
    """The decode of an MP3 file does not cut a peak above full scale."""
    mod = load()
    work = Path(tempfile.mkdtemp(prefix="run-", dir=BASE))
    t = numpy.arange(RATE) / RATE
    sine = (numpy.sin(2 * numpy.pi * 300 * t) * 0.9 * 32767).astype("<i2")
    mod.run_ffmpeg(["-af", "aformat=sample_fmts=flt,volume=6dB", "-c:a", "libmp3lame", "-b:a", "48k", "-f", "mp3",
                    str(work / "loud.mp3")], sine)
    decoded = mod.decode_mp3(work / "loud.mp3")
    expect(decoded.dtype.kind == "f" and float(numpy.abs(decoded).max()) > 1.0, "the decode cut the peaks")
    loudness, peak = mod.measure(decoded, -17.0)
    expect(peak > 0.5, f"the true peak is {peak}")
    expect(mod.check_speech(decoded, "one two three four") == [])


def test_audio_that_gives_a_bad_mp3():
    """Audio that gives an MP3 file with a finding leaves the cache, and the next try gets new audio."""
    run = Run()
    path = run.lines([A])
    real = run.mod.check_mp3
    count = [0]

    def first_fails(*args, **kwargs):
        count[0] += 1
        return (["the loudness is wrong"], {}) if count[0] == 1 else real(*args, **kwargs)

    run.mod.check_mp3 = first_fails
    code, text, calls = run.main(path)
    expect(code == 0 and calls == 2 and "try 1: the loudness is wrong" in text)
    expect(len(run.cache_files()) == 1 and len(run.mp3_files()) == 1 and not run.temporary_files())


# ----- D. The cache, the hash and the manifest -----


def test_wrong_lines_file():
    """A run with a different lines file does not empty the manifest."""
    run = Run()
    game = run.lines([A, N], "game.json")
    other = run.lines([{"id": "x1", "role": "announcer", "text": "Hello there, players!"}], "other.json")
    run.main(game)
    before = (run.out / "manifest.json").read_bytes()
    for key in (FAKE_KEY, None):
        code, text, calls = run.main(other, key=key)
        expect(code == 2 and calls == 0 and "does not have" in text and "--prune" in text)
        expect((run.out / "manifest.json").read_bytes() == before and len(run.mp3_files()) == 2)
    code, text, calls = run.main(game, "--prune", key=None)
    expect(code == 0 and calls == 0 and len(run.mp3_files()) == 2)
    code, text, calls = run.main(other, "--prune")
    expect(code == 0 and calls == 1 and [clip["id"] for clip in run.manifest()] == ["x1"] and len(run.mp3_files()) == 1)


def test_existing_file_with_the_hash():
    """The script uses a good file that the folder has. It pays nothing and writes no file again."""
    run = Run()
    path = run.lines([A, N])
    run.main(path)
    shutil.rmtree(run.cache)       # A new clone has the MP3 files and the manifest, not the cache.
    files = {name: (run.out / name).stat().st_mtime_ns for name in run.mp3_files()}
    first = run.manifest()
    renamed = run.lines([dict(A, id="a1-renamed"), N, dict(A, id="a2")], "renamed.json")
    code, text, calls = run.main(renamed, "--prune")
    expect(code == 0 and calls == 0 and "the folder has a good file" in text)
    clips = run.manifest()
    expect([clip["id"] for clip in clips] == ["a1-renamed", "n1", "a2"])
    expect(clips[0]["file"] == clips[2]["file"] == first[0]["file"] and clips[0]["ms"] == clips[2]["ms"] == first[0]["ms"])
    expect(files == {name: (run.out / name).stat().st_mtime_ns for name in run.mp3_files()}, "a file changed")
    expect(len(run.ledger_calls()) == 2)
    # The manifest is lost. The files have a hash name, thus the script uses them.
    (run.out / "manifest.json").unlink()
    code, text, calls = run.main(renamed)
    expect(code == 0 and calls == 0 and len(run.manifest()) == 3)
    # A file that fails the check is made again, and each record of the file gets the new duration.
    damaged = run.out / clips[0]["file"]
    damaged.write_bytes(damaged.read_bytes()[:2000])
    (run.out / "manifest.json").unlink()
    run.script = [response(wav(speech(2.2, seed=9)))]
    code, text, calls = run.main(renamed)
    clips = run.manifest()
    expect(code == 0 and calls == 1 and clips[0]["ms"] == clips[2]["ms"] != first[0]["ms"])
    code, text, calls = run.main(renamed, "--check")
    expect(code == 0)


def test_same_words_with_file_names_by_id():
    """Two lines with the same words and --name-by-id get two files from one call."""
    run = Run()
    path = run.lines([A, dict(A, id="a2")])
    code, text, calls = run.main(path, "--name-by-id")
    expect(code == 0 and calls == 1 and run.mp3_files() == ["a1.mp3", "a2.mp3"])
    expect((run.out / "a1.mp3").read_bytes() == (run.out / "a2.mp3").read_bytes() and "the folder has a good file" in text)


def test_blocked_line_and_new_audio_settings():
    """A blocked line stays blocked when only the audio settings change."""
    run = Run()
    path = run.lines([A, N])
    run.answers[A["text"]] = [no_audio("SAFETY")] * 3
    code, text, calls = run.main(path)
    expect(code == 0 and calls == 4 and "Blocked: a1: candidate:SAFETY" in text and "--retry-blocked" in text)
    run.mod.AUDIO["tail_ms"] = 150
    run.mod.ROLES["announcer"]["lufs"] = -18.0
    code, text, calls = run.main(path)
    expect(code == 0 and calls == 0 and "Blocked: a1" in text)
    code, text, calls = run.main(path, "--check")
    expect(code == 0 and "1 blocked" in text)
    code, text, calls = run.main(path, "--retry-blocked")
    expect(code == 0 and calls == 1 and "Blocked" not in text and not (run.work / "lines.report.json").exists())


def test_prune_in_the_same_run():
    """The option --prune deletes the file of a removed line in the same run."""
    run = Run()
    both = run.lines([A, N], "both.json")
    one = run.lines([A], "one.json")
    run.main(both)
    (run.out / "notes.mp3").write_bytes(b"\xff\xf3 a file of the user")
    code, text, calls = run.main(one, "--prune")
    expect(code == 0 and calls == 0 and "Deleted 1 MP3 files" in text)
    expect(len(run.mp3_files()) == 2 and [clip["id"] for clip in run.manifest()] == ["a1"])
    # With file names by id, the file of the removed line goes also.
    run = Run()
    both = run.lines([A, N], "both.json")
    one = run.lines([A], "one.json")
    run.main(both, "--name-by-id")
    code, text, calls = run.main(one, "--name-by-id", "--prune")
    expect(code == 0 and run.mp3_files() == ["a1.mp3"])


def test_stop_keeps_the_old_records():
    """A run that stops keeps the old records and the old files."""
    run = Run()
    path = run.lines([A, N])
    run.answers[A["text"]] = [no_audio("SAFETY")] * 3
    run.main(path)
    report = (run.work / "lines.report.json").read_bytes()
    code, text, calls = run.main(path, "--retry-blocked", "--budget", "0")
    expect(code == 2 and calls == 0 and "budget stops the call" in text)
    expect((run.work / "lines.report.json").read_bytes() == report, "the blocked record is lost")
    # A line gets new words. The budget stops the run before the new clip exists.
    old = run.manifest()
    changed = run.lines([A, dict(N, text="Which planet has the longest day?")], "changed.json")
    shutil.copyfile(run.work / "lines.report.json", run.work / "changed.report.json")
    code, text, calls = run.main(changed, "--prune", "--budget", "0")
    expect(code == 2 and calls == 0 and run.manifest() == old and run.mp3_files() == [old[0]["file"]])
    # A line that fails keeps its old clip also.
    run.answers["Which planet has the longest day?"] = [error(400, "INVALID_ARGUMENT", "Request contains an invalid argument.")]
    code, text, calls = run.main(changed, "--prune")
    expect(code == 1 and calls == 1 and run.manifest() == old and run.mp3_files() == [old[0]["file"]])
    code, text, calls = run.main(changed, "--prune")
    expect(code == 0 and calls == 1 and run.manifest()[0]["text"] == "Which planet has the longest day?")
    expect(run.mp3_files() == [run.manifest()[0]["file"]] != [old[0]["file"]])


def test_interrupt_preserves_removed_report_entries():
    """Save new clips as usual but discard old report entries only when the run finishes."""
    run = Run()
    path = run.lines([A, N])
    run.script = [no_audio("SAFETY")] * 3 + [error(400, "INVALID_ARGUMENT", "bad line")]
    expect(run.main(path)[0] == 1)
    report = run.work / "lines.report.json"
    old = report.read_bytes()
    path = run.lines(SIX[:2])
    run.answers[SIX[1]["text"]] = [KeyboardInterrupt()]
    code, text, calls = run.main(path)
    expect(code == 130 and calls == 2 and len(run.manifest()) == 1)
    expect(report.exists() and report.read_bytes() == old)
    code, text, calls = run.main(path)
    expect(code == 0 and calls == 1 and not report.exists())


def test_hash_of_a_clip():
    """Each value that changes the MP3 bytes changes the hash of the clip, and not the hash of the speech."""
    options = types.SimpleNamespace(safety="OFF", name_by_id=False)
    work = Path(tempfile.mkdtemp(prefix="run-", dir=BASE))
    path = work / "lines.json"
    path.write_text(json.dumps([A, N]))

    def hashes(change=None):
        mod = load()
        if change:
            change(mod)
        return [(job["speech_hash"], job["hash"]) for job in mod.load_jobs(path, options)]

    base = hashes()
    changes = {
        "PIPELINE_VERSION": lambda mod: setattr(mod, "PIPELINE_VERSION", 99),
        "SILENCE_DB": lambda mod: setattr(mod, "SILENCE_DB", -55.0),
        "WINDOW_MS": lambda mod: setattr(mod, "WINDOW_MS", 10),
        "FADE_OUT_MS": lambda mod: setattr(mod, "FADE_OUT_MS", 30),
        "LIMITER_MARGIN": lambda mod: setattr(mod, "LIMITER_MARGIN", 2.0),
        "LIMITER_RELEASE_MS": lambda mod: setattr(mod, "LIMITER_RELEASE_MS", 80),
        "LOUDNESS_STEP": lambda mod: setattr(mod, "LOUDNESS_STEP", 0.1),
        "TEMPO_MAX": lambda mod: setattr(mod, "TEMPO_MAX", 1.3),
        "TEMPO_MIN_CHARS": lambda mod: setattr(mod, "TEMPO_MIN_CHARS", 40),
        "margin_ms": lambda mod: mod.AUDIO.update(margin_ms=80),
        "bitrate": lambda mod: mod.AUDIO.update(bitrate="64k"),
    }
    for name, change in changes.items():
        new = hashes(change)
        expect([pair[0] for pair in new] == [pair[0] for pair in base], f"{name} changed the hash of the speech")
        expect(all(new[index][1] != base[index][1] for index in range(2)), f"{name} did not change the hash of the clip")
    new = hashes(lambda mod: mod.ROLES["narrator"].update(rate=13.0))
    expect(new[0] == base[0] and new[1][0] == base[1][0] and new[1][1] != base[1][1])
    new = hashes(lambda mod: mod.ROLES["narrator"].update(voice="Charon"))
    expect(new[0] == base[0] and new[1][0] != base[1][0])


# ----- E. Errors -----


def test_blocked_and_failed():
    """Only a content reason is a block. A different response without audio is a failure with a new try later."""
    run = Run()
    lines = SIX[:4]
    path = run.lines(lines)
    run.answers[lines[0]["text"]] = [no_audio("SAFETY")] * 3
    run.answers[lines[1]["text"]] = [no_audio("OTHER")] * 3
    run.answers[lines[2]["text"]] = [no_audio("PROHIBITED_CONTENT", "prompt")] * 3
    run.answers[lines[3]["text"]] = [no_audio("OTHER", "prompt"), (200, {}, {"candidates": "x"}), (200, {}, {})]
    code, text, calls = run.main(path)
    expect(code == 1 and calls == 12)
    report = json.loads((run.work / "lines.report.json").read_text())
    expect([(item["id"], item["reason"]) for item in report["blocked"]]
           == [("line-0", "candidate:SAFETY"), ("line-2", "prompt:PROHIBITED_CONTENT")])
    expect([(item["id"], item["retry"]) for item in report["failed"]] == [("line-1", True), ("line-3", True)])
    expect("Blocked: line-0: candidate:SAFETY" in text and "Blocked: line-2: prompt:PROHIBITED_CONTENT" in text)
    expect("Failed: line-1: the response has no audio, candidate:OTHER" in text and not (run.out / "report.json").exists())
    expect(all(entry["state"] == "done" or entry["cost_usd"] == entry["maximum_usd"] for entry in run.ledger_calls()))
    # The next run tries the failed lines again and not the blocked lines.
    code, text, calls = run.main(path)
    expect(code == 0 and calls == 2 and [clip["id"] for clip in run.manifest()] == ["line-1", "line-3"])
    code, text, calls = run.main(path, "--check")
    expect(code == 0 and "2 good clips, 2 blocked, 0 with findings" in text)


def test_key_that_the_api_refuses():
    """An invalid key and an unknown model stop the run after one call."""
    details = [{"@type": "type.googleapis.com/google.rpc.ErrorInfo", "reason": "API_KEY_INVALID", "domain": "googleapis.com"}]
    answers = {
        "the key": error(400, "INVALID_ARGUMENT", "API key not valid. Please pass a valid API key.", details),
        "the key, no details": error(400, "INVALID_ARGUMENT", "API key not valid. Please pass a valid API key."),
        "the key, 403": error(403, "PERMISSION_DENIED", "Method doesn't allow unregistered callers"),
        "the model": error(404, "NOT_FOUND", "Model is not found: models/gemini-3.8-flash-tts for api version v1"),
    }
    for name, answer in answers.items():
        run = Run()
        run.script = [answer] * 10
        code, text, calls = run.main(run.lines(SIX))
        expect(code == 2 and calls == 1 and "STOP: The API" in text, name)
        expect(not (run.work / "lines.report.json").exists() and run.ledger_calls()[0]["cost_usd"] == 0.0, name)
    # A different 400 response is a failure of one line.
    run = Run()
    run.script = [error(400, "INVALID_ARGUMENT", "Request contains an invalid argument.")]
    code, text, calls = run.main(run.lines([A, N]))
    expect(code == 1 and calls == 2 and "Failed: a1: HTTP 400" in text and len(run.manifest()) == 1)


def test_bad_base64():
    """Audio data that is not base64 text is a failure of the line, not a crash."""
    run = Run()
    bad = (200, {}, {"candidates": [{"content": {"parts": [{"inlineData": {"mimeType": "audio/wav", "data": "@@not base64@@"}}]},
                                     "finishReason": "STOP"}],
                     "usageMetadata": {"promptTokenCount": 12, "candidatesTokenCount": 50, "totalTokenCount": 62}})
    odd = (200, {}, {"candidates": [{"content": {"parts": [{"inlineData": {"mimeType": "audio/wav", "data": 12345}}]}}]})
    run.answers[A["text"]] = [bad, odd, bad]
    code, text, calls = run.main(run.lines([A, N]))
    expect(code == 1 and calls == 4 and "Failed: a1: The audio data in the response is not correct base64 text." in text)
    entries = run.ledger_calls()
    expect([entry["state"] for entry in entries] == ["done", "cost not known", "done", "done"])
    expect(entries[0]["cost_usd"] == round(run.mod.cost_usd(12, 50), 8) and entries[1]["cost_usd"] == entries[1]["maximum_usd"])


def test_ctrl_c():
    """Ctrl+C saves the complete clips, prints the spend and gives the exit code 130."""
    run = Run()
    path = run.lines([A, N])
    run.answers[N["text"]] = [KeyboardInterrupt()]
    code, text, calls = run.main(path)
    expect(code == 130 and calls == 2 and "The user stopped the run" in text and "Spend of this run" in text)
    expect([clip["id"] for clip in run.manifest()] == ["a1"] and not run.temporary_files())
    entries = run.ledger_calls()
    expect(entries[1]["state"] == "pending" and entries[1]["cost_usd"] == entries[1]["maximum_usd"])
    run.mod.Ledger(run.ledger, 1.0).close()
    code, text, calls = run.main(path)
    expect(code == 0 and calls == 1)


def test_argument_values():
    """The script refuses option values that are not sane."""
    run = Run()
    path = run.lines([A])
    for args in (["--attempts", "0"], ["--attempts", "-2"], ["--rpm", "0"], ["--rpm", "-1"], ["--rpm", "nan"],
                 ["--retries", "-1"], ["--limit", "0"], ["--limit", "1.5"], ["--budget", "nan"]):
        code, text, calls = run.main(path, *args)
        expect(code == 2 and calls == 0 and "usage:" in text and not run.ledger.exists(), " ".join(args))
    code, text, calls = run.main(path, "--attempts", "1", "--rpm", "120", "--retries", "0", "--limit", "1", "--budget", "0.5")
    expect(code == 0 and calls == 1 and run.sleeps == [0.5])


def test_report_file():
    """The report is next to the lines file, and only when it has a record. The output folder has no report."""
    run = Run()
    path = run.lines([A, N], "game.json")
    report = run.work / "game.report.json"
    run.answers[A["text"]] = [error(400, "INVALID_ARGUMENT", "Request contains an invalid argument.")]
    code, text, calls = run.main(path)
    expect(code == 1 and report.exists() and str(report) in text)
    expect(sorted(item.name for item in run.out.iterdir()) == sorted(["manifest.json", *run.mp3_files()]))
    data = json.loads(report.read_text())
    expect(data["blocked"] == [] and data["failed"][0]["id"] == "a1" and len(data["failed"][0]["speech_hash"]) == 16)
    code, text, calls = run.main(path)
    expect(code == 0 and calls == 1 and not report.exists())
    elsewhere = run.work / "reports" / "voices.json"
    run.answers[A["text"]] = [no_audio("SAFETY")] * 3
    (run.out / run.manifest()[0]["file"]).unlink()
    shutil.rmtree(run.cache)
    code, text, calls = run.main(path, "--report", str(elsewhere))
    expect(code == 0 and calls == 3 and elsewhere.exists() and not report.exists())


def test_lines_file():
    """The script reads a lines file with a byte order mark, and refuses lines that are not correct."""
    run = Run()
    path = run.work / "bom.json"
    path.write_bytes(b"\xef\xbb\xbf" + json.dumps([A]).encode())
    code, text, calls = run.main(path, "--dry-run")
    expect(code == 0 and "Clips to generate: 1." in text)
    for name in ("con", "aux", "nul", "com1", "lpt9", "con.1", "prn.mp3"):
        path = run.lines([dict(A, id=name)])
        code, text, calls = run.main(path, "--name-by-id", "--dry-run")
        expect(isinstance(code, str) and "device" in code, name)
        code, text, calls = run.main(path, "--dry-run")
        expect(code == 0, name)
    for line in (dict(A, id="Bad Id"), dict(A, role="singer"), dict(A, text=" "), dict(A, extra="x"), "text", dict(A, say=5)):
        code, text, calls = run.main(run.lines([line]), "--dry-run")
        expect(isinstance(code, str) and code.startswith("Line 1"), str(line))
    code, text, calls = run.main(run.lines([A, A]), "--dry-run")
    expect(isinstance(code, str) and code.startswith("Line 2"))
    code, text, calls = run.main(run.work / "missing.json", "--dry-run")
    expect(isinstance(code, str) and "cannot read the lines file" in code)


def test_check_rejects_bad_manifest_records():
    """A missing or invalid duration and a duplicate clip id fail without modifying the manifest."""
    run = Run()
    path = run.lines([A])
    expect(run.main(path)[0] == 0)
    clip = run.manifest()[0]
    manifest = run.out / "manifest.json"
    for ms in ("1200", 0, -2, True, None, clip["ms"] + 0.5, math.nan):
        data = json.dumps({"clips": [dict(clip, ms=ms)]})
        manifest.write_text(data)
        code, text, calls = run.main(path, "--check", key=None)
        expect(code == 1 and calls == 0 and "duration" in text and manifest.read_text() == data)
    data = json.dumps({"clips": [clip, clip]})
    manifest.write_text(data)
    code, text, calls = run.main(path, "--check", key=None)
    expect(isinstance(code, str) and "duplicate" in code and "a1" in code and calls == 0)
    expect(manifest.read_text() == data)
    del clip["ms"]
    manifest.write_text(json.dumps({"clips": [clip]}))
    expect(run.main(path, "--check", key=None)[0] == 1)


def test_run_flow():
    """A run with blocked lines, failed lines, raw PCM, a cut clip and a caption that differs from the words."""
    run = Run()
    text = "And Rocket takes the lead with two questions to go! What a comeback!"
    names = ["a-prompt-block", "b-candidate-block", "c-bad-request", "d-cut-then-good", "e-raw-pcm", "f-silent", "g-good"]
    lines = [{"id": name, "role": "announcer", "text": f"{name}. {text}"} for name in names]
    lines[6]["say"] = lines[6]["text"]
    lines[6]["text"] = "Caf\u00e9 caption that differs from the spoken words"
    words = {name: line.get("say", line["text"]) for name, line in zip(names, lines, strict=True)}
    good = speech(5.0, seed=2)
    bad_request = error(400, "INVALID_ARGUMENT", "Request contains an invalid argument.")
    silent = response(wav(numpy.zeros(2 * RATE, dtype="<i2")))
    run.answers = {
        words["a-prompt-block"]: [no_audio("PROHIBITED_CONTENT", "prompt")] * 3,
        words["b-candidate-block"]: [no_audio("SAFETY")] * 3,
        words["c-bad-request"]: [bad_request],
        words["d-cut-then-good"]: [response(wav(good[:int(2.2 * RATE)]), finish="MAX_TOKENS"), response(wav(good, after=[C2PA]))],
        words["e-raw-pcm"]: [response(good.tobytes(), "audio/L16;codec=pcm;rate=24000")],
        words["f-silent"]: [silent] * 3,
    }
    path = run.work / "lines.json"
    path.write_text(json.dumps(lines), encoding="utf-8")
    report = run.work / "lines.report.json"
    code, output, calls = run.main(path)
    expect(code == 1 and calls == 3 + 3 + 1 + 2 + 1 + 3 + 1)
    data = json.loads(report.read_text())
    expect([item["id"] for item in data["blocked"]] == names[:2])
    expect([(item["id"], item["retry"]) for item in data["failed"]] == [("c-bad-request", True), ("f-silent", False)])
    clips = run.manifest()
    expect([clip["id"] for clip in clips] == ["d-cut-then-good", "e-raw-pcm", "g-good"])
    expect(clips[2]["text"] == lines[6]["text"] and (run.out / "manifest.json").read_bytes().isascii())
    expect(sorted(clips[0]) == ["file", "hash", "id", "ms", "role", "text"])
    # The second run tries the line with the HTTP error again. It does not pay again for the silent line.
    run.answers[words["c-bad-request"]] = [bad_request]
    code, output, calls = run.main(path)
    expect(code == 1 and calls == 1)
    code, output, calls = run.main(path, "--check")
    expect(code == 1 and "3 good clips, 2 blocked, 2 with findings" in output)
    run.answers[words["b-candidate-block"]] = [no_audio("SAFETY")] * 3
    code, output, calls = run.main(path, "--retry-blocked", "--retry-failed")
    expect(code == 0 and calls == 1 + 3 + 1 + 1)
    code, output, calls = run.main(path, "--check")
    expect(code == 0 and "6 good clips, 1 blocked, 0 with findings" in output)
    # A file that is not complete and a file that is not an MP3 file fail the check.
    target = run.out / run.manifest()[0]["file"]
    data = target.read_bytes()
    target.write_bytes(data[:len(data) // 3])
    expect(run.main(path, "--check")[0] == 1)
    target.write_bytes(b"not an mp3 file")
    expect(run.main(path, "--check")[0] == 1)
    target.write_bytes(data)
    # New words make one new clip. The option --prune deletes the old file.
    lines[3]["text"] = "d-cut-then-good. And Rocket takes the lead with two questions to go! What a win!"
    path.write_text(json.dumps(lines), encoding="utf-8")
    code, output, calls = run.main(path)
    expect(code == 0 and calls == 1 and "does not use 1 MP3 files" in output and len(run.mp3_files()) == 7)
    code, output, calls = run.main(path, "--prune")
    expect(code == 0 and calls == 0 and len(run.mp3_files()) == 6)
    # A new caption with the same spoken words changes the manifest and makes no call.
    lines[6]["text"] = "A new caption"
    path.write_text(json.dumps(lines), encoding="utf-8")
    code, output, calls = run.main(path)
    expect(code == 0 and calls == 0 and run.manifest()[-1]["text"] == "A new caption")
    expect(run.main(path, "--check")[0] == 0)
    expect(FAKE_KEY not in output and not run.temporary_files())


def test_malformed_retry_delay():
    """An invalid hint falls back to normal backoff or the next valid hint."""
    run = Run()
    details = [{"retryDelay": value} for value in ("1.2.3s", ".s", "2..s", "-2s", "9" * 400 + "s")]
    busy = error(503, "UNAVAILABLE", "busy", details)
    run.script = [busy]
    code, text, calls = run.main(run.lines([A]))
    expect(code == 0 and calls == 2 and 2 <= run.sleeps[0] <= 3)
    details.append({"retryDelay": "7.25s"})
    expect(run.mod.retry_delay(busy[2], {"Retry-After": "\u00b2"}) == 7.25)


def test_network_errors():
    """The call waits and tries again after a network error, a 429 response and a server error."""
    run = Run()
    mod = run.mod
    ledger = mod.Ledger(run.ledger, 1.0, create=True)
    usage_only = (200, {}, {"usageMetadata": {"promptTokenCount": 5, "candidatesTokenCount": 50, "totalTokenCount": 55}})
    run.script = [urllib.error.URLError("down"), mod.http.client.IncompleteRead(b""), TimeoutError(),
                  (429, {"Retry-After": "7"}, {"error": {"status": "RESOURCE_EXHAUSTED", "message": "slow down"}}),
                  (429, {}, {"error": {"status": "RESOURCE_EXHAUSTED", "message": "slow down",
                                       "details": [{"@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": "41s"}]}}),
                  error(503, "UNAVAILABLE", "overloaded"), usage_only]
    status, _, _ = mod.call_api(ledger, FAKE_KEY, "x", "Hello there.", "Algenib", "calm")
    states = [call["state"] for call in ledger.data["calls"]]
    expect(status == 200 and states == ["no response"] * 3 + ["done", "done", "cost not known", "done"])
    _, maximum, _ = mod.estimate_call("Hello there.", "calm")
    expect(abs(ledger.total() - (4 * round(maximum, 8) + mod.cost_usd(5, 50))) < 1e-9)
    expect(len(run.sleeps) == 6 and 16 <= run.sleeps[3] <= 17 and 41 <= run.sleeps[4] <= 42)
    daily = error(429, "RESOURCE_EXHAUSTED", "You exceeded your current quota.",
                  [{"@type": "type.googleapis.com/google.rpc.QuotaFailure",
                    "violations": [{"quotaId": "GenerateRequestsPerDayPerProjectPerModel"}]}])
    for answer, word in ((daily, "daily limit"), (error(403, "PERMISSION_DENIED", "API key not valid"), "refused the key")):
        run.script = [answer]
        expect_stop(lambda: mod.call_api(ledger, FAKE_KEY, "x", "Hello there.", "Algenib", "calm"), "StopRun", word)
    run.script = [error(500, "INTERNAL", "error")] * 3
    expect_stop(lambda: mod.call_api(ledger, FAKE_KEY, "x", "Hello there.", "Algenib", "calm", retries=2), "StopRun", "3 tries")
    before = len(run.calls)
    expect_stop(lambda: mod.call_api(ledger, "", "x", "Hello there.", "Algenib", "calm"), "StopRun", "not set")
    expect_stop(lambda: mod.call_api(ledger, FAKE_KEY + "\n", "x", "Hello there.", "Algenib", "calm"), "StopRun")
    expect(len(run.calls) == before)
    ledger.close()


# ----- F. The speech rate -----


def test_pace_length():
    """The length for the speech rate is the length of the text. A number counts with its words."""
    mod = load()
    expect(mod.pace_length(N["text"]) == len(N["text"]) == 55)
    cases = {
        "In 1969.": "In nineteen sixty-nine.",
        "It has 243 days.": "It has two hundred and forty-three days.",
        "1,000,000": "one million",
        "1,000,000,000,000": "one trillion",
        "In 2005 and 2024.": "In two thousand five and twenty twenty-four.",
        "In 1900 and 1905.": "In nineteen hundred and nineteen oh five.",
        "About 3.5 or 12,500.": "About three point five or twelve thousand five hundred.",
        "The 7 of 20.": "The seven of twenty.",
        "Code 007.": "Code zero zero seven.",
        "<laugh> Yes! <short pause> No.": "Yes! No.",
    }
    for text, words in cases.items():
        expect(mod.pace_length(text) == len(words), f"{text}: {mod.pace_length(text)} is not {len(words)}")
    expect(mod.number_words(0) == "zero" and mod.number_words(1001) == "one thousand one")
    expect(mod.number_words(999999999999999).count(" ") > 20 and mod.pace_length("1" * 30) == len(" ".join(["one"] * 30)))


def test_pace_of_the_narrator():
    """The narrator gets the rate of its role. The announcer and a short line keep their tempo."""
    mod = load()
    text = N["text"]

    def rate_of(clip, words=text):
        return mod.pace_length(words) * RATE / len(clip)

    for seconds in (4.0, 4.6, 5.3):
        clip, factor = mod.render(speech(seconds, lead=0.0, trail=0.03), text, 12.0)
        expect(11.9 <= rate_of(clip) <= 12.001, f"{seconds} s: the rate is {rate_of(clip):.3f}, the factor is {factor:.3f}")
        expect(mod.TEMPO_MIN < factor < mod.TEMPO_MAX and factor != 1.0)
        start, end = mod.speech_range(clip)
        expect(abs((end - start) / RATE - seconds / factor) < 0.08, "the tempo of the speech is not correct")
    # The limits of the factor.
    clip, factor = mod.render(speech(7.0, lead=0.0, trail=0.03), text, 12.0)
    expect(factor == mod.TEMPO_MAX and 9.0 < rate_of(clip) < 10.0)
    clip, factor = mod.render(speech(3.0, lead=0.0, trail=0.03), text, 12.0)
    expect(factor == mod.TEMPO_MIN and 14.0 < rate_of(clip) < 16.5)
    # No rate, a short line, and a rate that is correct already.
    expect(mod.render(speech(5.3), text, None)[1] == 1.0)
    short = "It is Venus."
    expect(len(short) < mod.TEMPO_MIN_CHARS and mod.render(speech(1.6), short, 12.0)[1] == 1.0)
    exact = speech(55 / 12.0 - 0.12 - 0.03, lead=0.0, trail=0.03)
    expect(mod.render(exact, text, 12.0)[1] == 1.0)
    # The pitch stays the same: the strongest frequency of the speech is 130 Hz before and after.
    for factor_rate in (None, 12.0):
        clip, factor = mod.render(speech(5.3, lead=0.0, trail=0.03), text, factor_rate)
        spectrum = numpy.abs(numpy.fft.rfft(clip.astype(numpy.float64)))
        peak = numpy.argmax(spectrum[1:]) + 1
        expect(abs(peak * RATE / len(clip) - 130.0) < 2.0, f"the pitch moved to {peak * RATE / len(clip):.1f} Hz")


def test_pace_in_a_run():
    """A new rate makes each narrator clip again from the cache, at no cost."""
    run = Run()
    path = run.lines([A, N])
    run.answers[N["text"]] = [response(wav(speech(4.0, lead=0.0, trail=0.03), after=[C2PA]))]
    code, text, calls = run.main(path)
    expect(code == 0 and calls == 2 and "tempo " in text and "characters per second" in text)
    first = run.manifest()
    expect(14.4 <= len(N["text"]) * 1000 / first[1]["ms"] <= 14.51)
    announcer_ms = first[0]["ms"]
    run.mod.ROLES["narrator"]["rate"] = 13.0
    code, text, calls = run.main(path)
    clips = run.manifest()
    expect(code == 0 and calls == 0 and clips[0] == first[0] and clips[1]["file"] != first[1]["file"])
    expect(12.9 <= len(N["text"]) * 1000 / clips[1]["ms"] <= 13.01 and clips[0]["ms"] == announcer_ms)
    expect(run.main(path, "--check")[0] == 0 and len(run.ledger_calls()) == 2)


def main():
    global BASE
    words = sys.argv[1:]
    tests = [(name, function) for name, function in globals().items()
             if name.startswith("test_") and callable(function) and (not words or any(word in name for word in words))]
    failed = []
    started = time.time()
    with tempfile.TemporaryDirectory(prefix="tts-test-") as folder:
        BASE = folder
        for name, function in tests:
            buffer = io.StringIO()
            start = time.time()
            try:
                with contextlib.redirect_stdout(buffer):
                    function()
                print(f"ok    {name} ({time.time() - start:.1f} s)")
            except BaseException:
                failed.append(name)
                print(f"FAIL  {name} ({time.time() - start:.1f} s)")
                print("      " + (buffer.getvalue() + traceback.format_exc()).rstrip().replace("\n", "\n      "))
            sys.stdout.flush()
    print(f"{len(tests) - len(failed)} of {len(tests)} tests passed in {time.time() - started:.0f} s.")
    if failed:
        print("Failed: " + ", ".join(failed))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
