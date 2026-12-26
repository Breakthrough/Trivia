# /// script
# requires-python = ">=3.12"
# dependencies = [
#     "imageio-ffmpeg>=0.5.1",
#     "numpy>=2.0",
# ]
# ///
"""Generate the voice clips of the game with Gemini TTS.

Examples:
  uv run scripts/tts_generate.py lines.json --dry-run    Estimate the cost. Make no call.
  uv run scripts/tts_generate.py lines.json              Generate the clips that are missing.
  uv run scripts/tts_generate.py lines.json --check      Check that each line has a good clip.

The input is a JSON file with a list of lines, for example:
  {"id": "intro-1", "role": "announcer", "text": "Welcome to the show!"}
Optional keys of a line:
  "say"    The words to speak, when they must differ from the caption in "text".
  "style"  A style direction. It replaces the default style of the role.
  "voice"  A voice name. It replaces the voice of the role. Use it for a voice audition.

The output folder gets one MP3 file for each line and the file manifest.json. Use one output
folder for one lines file. When the API blocks a line or a line fails, the script writes a report
file next to the lines file. The name of the report file is the name of the lines file with the
ending .report.json.

The name of an MP3 file is a hash of the spoken text, the voice, the style, the model and the audio
settings. Thus the script generates a clip again only when one of these changes. The cache folder
keeps the audio of each API response, thus a change of the audio settings is free.

The API key comes from the environment variable GEMINI_API_KEY. The script does not print the key
and does not write the key to a file. The script sends the key only to the Gemini API host.

The script records the cost of each API call in the ledger file. The ledger file is in the home
folder of the user, thus all copies of the project use one budget. The script refuses an API call
when the total cost could become more than the budget. Only one run can use the ledger at a time.

The exit code is 0 when all lines are correct and 1 when there is a finding. The exit code is 2
when the budget, the key or an API limit stops the run, and 130 when the user stops the run. A
later run continues where the run stopped.
"""

import argparse
import base64
import binascii
import datetime
import hashlib
import http.client
import json
import math
import os
import random
import re
import shutil
import struct
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import imageio_ffmpeg
import numpy

if os.name == "nt":
    import msvcrt
else:
    import fcntl

ROOT = Path(__file__).resolve().parent.parent

# The model and the API. The model is available only in API version v1beta.
MODEL = "gemini-3.8-flash-tts"
API_HOST = "generativelanguage.googleapis.com"
API_URL = f"https://{API_HOST}/v1beta/models/{MODEL}:generateContent"

# The environment variable with the API key, and the characters that a key can have.
KEY_VARIABLE = "GEMINI_API_KEY"
KEY_PATTERN = re.compile(r"[A-Za-z0-9_-]+\Z")
BAD_KEY_MESSAGE = f"The environment variable {KEY_VARIABLE} has a character that an API key cannot have."

# The ledger is one file for the user. Thus each copy of the project uses the same budget.
DEFAULT_LEDGER = Path.home() / ".studio-live" / "tts-ledger.json"

# Prices in US dollars for one million tokens. These are the higher published prices, which apply
# from 2027-01-01. The prices until 2026-12-31 are 0.50 and 9.00.
USD_PER_MILLION_TEXT_INPUT = 1.00
USD_PER_MILLION_AUDIO_OUTPUT = 18.00
AUDIO_TOKENS_PER_SECOND = 25

# For each role: the voice, the default style, the loudness target in LUFS, and the speech rate.
# The owner selected the two voices in the audition of 2026-12-25.
# The rate is the number of spoken characters in one second of the clip. The value None keeps the
# rate that the voice gives. The style text alone cannot hold a rate. Thus the script changes the
# tempo of a clip after the API call. The pitch stays the same.
ROLES = {
    "announcer": {
        "voice": "Algenib",
        "style": "energetic live sports announcer, fast, punchy and excited",
        "lufs": -17.0,
        "rate": None,
    },
    "narrator": {
        "voice": "Schedar",
        "style": (
            "Warm, upbeat host at a game night with friends. Brisk, spontaneous conversational delivery "
            "with a smile. Vary pitch naturally, stress the key words, and keep short natural beats. "
            "Read exactly as written. No theatrical voice, drawn-out pauses or filler."
        ),
        "lufs": -19.0,
        "rate": 14.5,
    },
}

# The audio settings. A change here gives each clip a new file name.
AUDIO = {
    "format": "mp3",
    "sample_rate": 24000,
    "bitrate": "48k",
    # The limit for the true peak, in dBTP.
    "true_peak": -1.5,
    # The quiet audio that stays before and after the speech, in milliseconds.
    "margin_ms": 60,
    # The silence before and after that, in milliseconds.
    "head_ms": 20,
    "tail_ms": 100,
}

# Increase this value when a change of the code changes the bytes of an MP3 file. The value is a
# part of the hash of a clip. See pipeline_settings() for the constants that are a part also.
PIPELINE_VERSION = 2

# The safety threshold of a request, for all categories. The value "default" sends no safety
# settings. With "default", the voice changed a strong word into a milder sound in some test clips.
SAFETY_THRESHOLD = "OFF"
SAFETY_CATEGORIES = (
    "HARM_CATEGORY_HARASSMENT",
    "HARM_CATEGORY_HATE_SPEECH",
    "HARM_CATEGORY_SEXUALLY_EXPLICIT",
    "HARM_CATEGORY_DANGEROUS_CONTENT",
)
# The reasons of the API that show a block because of the content of a line.
BLOCK_REASONS = {"SAFETY", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "RECITATION"}

# The limits for the checks of a clip.
WINDOW_MS = 20                # The length of one analysis window.
SILENCE_DB = -45.0            # A window below this level is silence, in dBFS.
CUT_OFF_DB = -36.0            # Audio that ends above this level is cut off, in dBFS.
CUT_OFF_MS = 10               # The length of the end of the audio that the cut-off check uses.
MIN_CHARS_PER_SECOND = 4.0    # Speech that is slower than this is not sane.
MAX_CHARS_PER_SECOND = 18.0   # Speech that is faster than this is not sane. Possibly words are missing.
SHORTEST_SLACK_SECONDS = 0.15  # The shortest sane duration is less strict by this time.
PAUSE_TAG_SECONDS = 3.0       # The time that one inline tag can add.
# The voice speaks a number as words. These are the spoken characters for one digit: the minimum,
# the usual value and the maximum. "1,000,000" is "one million". "777" has 27 letters.
DIGIT_CHARS = (0.5, 4.0, 11.0)
LOUDNESS_TOLERANCE = 1.0      # The permitted difference from the loudness target, in LU.
LOUDNESS_STEP = 0.2           # The encoder corrects a larger difference from the target, in LU.
PEAK_TOLERANCE = 1.0          # The permitted true peak above the limit, in dB.
LIMITER_MARGIN = 1.5          # The limiter keeps the sample peaks this far below the limit, in dB.
LIMITER_ATTACK_MS = 5
LIMITER_RELEASE_MS = 50
MEASURE_MIN_SECONDS = 5.0     # A shorter clip is repeated for the loudness measurement.
ENCODE_PASSES = 4             # The maximum number of times that the encoder corrects a clip.
FADE_IN_MS = 3
FADE_OUT_MS = 15

# The limits for the change of the tempo. A factor of 1.25 makes the speech 25 percent faster.
TEMPO_MIN = 0.85
TEMPO_MAX = 1.25
TEMPO_STEP = 0.005            # A smaller difference from 1 makes no change.
TEMPO_MIN_CHARS = 20          # A shorter line keeps its tempo, because its rate is not a good measure.

# The estimates of the cost of a call, made before the call.
ESTIMATE_CHARS_PER_SECOND = 10.0
ESTIMATE_CHARS_PER_TOKEN = 3.0
# One token is one byte or more. Thus the bytes of the text and the style, plus this number for
# the parts of the request that are not text, are the upper limit of the input tokens.
MAX_EXTRA_INPUT_TOKENS = 64

RETRY_STATUS = (0, 408, 429, 500, 502, 503, 504)
FAILED_LINES_LIMIT = 3        # This number of lines that fail in a row stops the run.
REPLACE_TRIES = 5             # The tries to replace a file that a different program has open.

ID_PATTERN = re.compile(r"[a-z0-9][a-z0-9._-]*\Z")
# Windows uses these names for devices. A file cannot have such a name.
DEVICE_NAMES = {"con", "prn", "aux", "nul", *(f"{name}{digit}" for name in ("com", "lpt") for digit in "123456789")}
TAG_PATTERN = re.compile(r"<[^<>]*>")
NUMBER_PATTERN = re.compile(r"\d+(?:,\d{3})*(?:\.\d+)?")
HASH_FILE_PATTERN = re.compile(r"[0-9a-f]{16}\.mp3\Z")
LINE_KEYS = {"id", "role", "text", "say", "style", "voice"}
MP3_SIGNATURES = (b"ID3", b"\xff\xfb", b"\xff\xfa", b"\xff\xf3", b"\xff\xf2", b"\xff\xe3", b"\xff\xe2")
# The sub-format of PCM audio in an extensible WAV header.
PCM_SUBFORMAT = bytes.fromhex("0100000000001000800000aa00389b71")

ONES = ("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen "
        "fifteen sixteen seventeen eighteen nineteen").split()
TENS = "zero ten twenty thirty forty fifty sixty seventy eighty ninety".split()
SCALES = ("", " thousand", " million", " billion", " trillion")


class StopRun(Exception):
    """Stops the run. The clips that are complete stay, and a later run continues."""


class BudgetError(StopRun):
    """The next call could make the total cost more than the budget."""


class ClipError(Exception):
    """A clip failed. The run continues with the next line.

    The value paid is True when the API gave audio and the audio failed a check. A later run does
    not try such a line again, because each try costs money.
    """

    def __init__(self, message, paid=False):
        super().__init__(message)
        self.paid = paid


class FormatError(ClipError):
    """The audio has a format that the script cannot read."""


class Blocked(Exception):
    """The API gave no audio for a line because of its content."""

    def __init__(self, reason, detail):
        super().__init__(reason)
        self.reason = reason
        self.detail = detail


# ----- The files -----


def remove(path):
    """Deletes a file. A file that is missing or in use is not an error."""
    try:
        Path(path).unlink(missing_ok=True)
    except OSError:
        pass


def replace_file(source, target):
    """Moves a file over a different file. Tries again when a different program has the file open."""
    for number in range(REPLACE_TRIES):
        try:
            os.replace(source, target)
            return
        except PermissionError:
            if number == REPLACE_TRIES - 1:
                raise
            time.sleep(0.1 * 2 ** number)


def write_file(path, data):
    """Writes a file in one step. A stop in the middle leaves the old file as it was."""
    path = Path(path)
    temporary = path.with_name(path.name + ".tmp")
    try:
        temporary.write_bytes(data)
        replace_file(temporary, path)
    finally:
        remove(temporary)


def write_json(path, data):
    """Writes a JSON file in one step, as ASCII text."""
    text = json.dumps(data, indent=2, ensure_ascii=True, allow_nan=False) + "\n"
    write_file(path, text.encode("ascii"))


# ----- The API key -----


def read_key():
    """Returns the API key from the environment, or an empty text when there is no key.

    A key with a wrong character stops the run. The message does not contain the key.
    """
    key = os.environ.get(KEY_VARIABLE, "").strip()
    if key and not KEY_PATTERN.match(key):
        raise StopRun(BAD_KEY_MESSAGE)
    return key


def check_key(key):
    """Stops the run when there is no key or when the key has a wrong character."""
    if not key:
        raise StopRun(f"The environment variable {KEY_VARIABLE} is not set.")
    if not KEY_PATTERN.match(key):
        raise StopRun(BAD_KEY_MESSAGE)


def scrub(value, key):
    """Returns a copy of a response in which a note replaces each copy of the API key."""
    if isinstance(value, str):
        return value.replace(key, "[key]")
    if isinstance(value, list):
        return [scrub(item, key) for item in value]
    if isinstance(value, dict):
        return {scrub(name, key): scrub(item, key) for name, item in value.items()}
    return value


def child_environment():
    """Returns the environment for a child process. The API key is not in it."""
    return {name: value for name, value in os.environ.items() if name.upper() != KEY_VARIABLE}


# ----- The cost ledger -----


def is_amount(value):
    """Returns True when a value is a number that is finite and not negative."""
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and value >= 0


def cost_usd(input_tokens, output_tokens):
    """Returns the cost of a call in US dollars, at the higher published prices."""
    return (input_tokens * USD_PER_MILLION_TEXT_INPUT + output_tokens * USD_PER_MILLION_AUDIO_OUTPUT) / 1e6


def take_lock(path):
    """Takes the lock of the ledger for this run. Returns the open lock file.

    The operating system holds the lock on the lock file. It releases the lock when the run ends,
    also when the run stops with an error. Thus the lock file can stay in the folder.
    """
    handle = open(path, "a+b")
    try:
        if os.name == "nt":
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        handle.close()
        raise StopRun(f"A different run of the script uses the ledger now. The lock file is {path}.") from None
    return handle


class Ledger:
    """The record of the cost of all API calls. The file is the single record of the spend."""

    def __init__(self, path, budget, create=False, lock=True):
        self.path = Path(path)
        self.budget = budget
        self.lock = None
        if not is_amount(budget):
            raise StopRun("The budget must be a number that is not negative.")
        if not self.path.exists() and not create:
            raise StopRun(
                f"The ledger file {self.path} is missing. The ledger is the record of the money that the "
                "project spent. Use --ledger to give the correct file, or use --new-ledger to start a new ledger."
            )
        if lock:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            self.lock = take_lock(self.path.with_name(self.path.name + ".lock"))
        if self.path.exists():
            self.data = self.read()
        else:
            self.data = {
                "version": 1,
                "currency": "USD",
                "usd_per_million_tokens": {
                    "text_input": USD_PER_MILLION_TEXT_INPUT,
                    "audio_output": USD_PER_MILLION_AUDIO_OUTPUT,
                },
                "total_usd": 0.0,
                "calls": [],
            }
            self.save()
        self.start_total = self.total()

    def read(self):
        """Reads the ledger file and checks it. A file that is not correct stops the run."""

        def refuse(name):
            raise ValueError(f"the value {name} is not a number")

        try:
            data = json.loads(self.path.read_text(encoding="ascii"), parse_constant=refuse)
            if not isinstance(data, dict) or not isinstance(data.get("calls"), list):
                raise ValueError("the file has no list of calls")
            for call in data["calls"]:
                if not isinstance(call, dict) or not is_amount(call.get("cost_usd")):
                    raise ValueError("a call has no correct cost")
            total = sum(call["cost_usd"] for call in data["calls"])
            if not is_amount(data.get("total_usd")) or abs(data["total_usd"] - total) > 2e-6:
                raise ValueError("the total does not agree with the calls")
        except (OSError, ValueError) as error:
            self.close()
            raise StopRun(f"The ledger file {self.path} is not correct: {error}. Repair the file.") from None
        return data

    def close(self):
        """Releases the lock of the ledger."""
        if self.lock is not None:
            self.lock.close()
            self.lock = None

    def total(self):
        """Returns the total cost. A call without a response counts with its maximum cost."""
        return sum(call["cost_usd"] for call in self.data["calls"])

    def save(self):
        self.data["total_usd"] = round(self.total(), 6)
        write_json(self.path, self.data)

    def open_call(self, label, maximum):
        """Records a call before the script makes it. Refuses the call when the budget is too small."""
        total = self.total()
        if not is_amount(maximum) or not total + maximum <= self.budget:
            raise BudgetError(
                f"The budget stops the call for {label!r}: the total is {total:.4f} USD, "
                f"the call can cost {maximum:.4f} USD and the budget is {self.budget:.2f} USD."
            )
        call = {
            "time": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
            "label": label,
            "model": MODEL,
            "state": "pending",
            "maximum_usd": round(maximum, 8),
            "cost_usd": round(maximum, 8),
        }
        self.data["calls"].append(call)
        self.save()
        return call

    def no_response(self, call, error_name):
        """Records that a call got no response. The maximum cost of the call stays in the ledger."""
        call.update(state="no response", error=error_name)
        self.save()

    def close_call(self, call, http_status, usage, audio_seconds):
        """Replaces the maximum cost of a call with the cost from the token counts of the response.

        The maximum cost stays when the response does not show what the API did. Thus the total in
        the ledger is never less than the real spend. A cost above the maximum stops the run.
        """
        usage = usage if isinstance(usage, dict) else {}
        names = ("promptTokenCount", "candidatesTokenCount", "totalTokenCount")
        tokens = {name: int(usage[name]) if is_amount(usage.get(name)) else 0 for name in names}
        input_tokens = tokens["promptTokenCount"]
        # All tokens that are not input tokens count as audio output, which is the higher price.
        output_tokens = max(tokens["candidatesTokenCount"], tokens["totalTokenCount"] - input_tokens)
        # A response with audio and without token counts costs the tokens of its duration.
        duration_tokens = math.ceil(audio_seconds * AUDIO_TOKENS_PER_SECOND)
        cost = cost_usd(input_tokens, max(output_tokens, duration_tokens))
        state = "done"
        # The API refuses a request with a 4xx status before it makes audio. A different response
        # without token counts and without audio does not show the cost.
        refused = 400 <= http_status < 500 and http_status != 408
        shows_cost = http_status == 200 and (any(tokens.values()) or audio_seconds > 0)
        if not refused and not shows_cost:
            cost = max(cost, call["maximum_usd"])
            state = "cost not known"
        call.update(
            state=state,
            http=http_status,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            audio_seconds=round(audio_seconds, 3),
            cost_usd=round(cost, 8),
        )
        self.save()
        if call["cost_usd"] > call["maximum_usd"] + 1e-9:
            raise StopRun(
                f"The call for {call['label']!r} cost {call['cost_usd']:.6f} USD. This is more than its "
                f"maximum of {call['maximum_usd']:.6f} USD. Thus the maximum is not a safe limit."
            )


def spoken_length(spoken, digit=DIGIT_CHARS[1]):
    """Returns the number of characters that the voice speaks. A digit counts as some letters."""
    words = TAG_PATTERN.sub(" ", spoken)
    return sum(digit if char.isdigit() else 1 for char in words if char.isalnum())


def duration_limits(spoken):
    """Returns the shortest and the longest sane duration of the speech, in seconds."""
    tags = len(TAG_PATTERN.findall(spoken))
    shortest = spoken_length(spoken, DIGIT_CHARS[0]) / MAX_CHARS_PER_SECOND - SHORTEST_SLACK_SECONDS
    longest = spoken_length(spoken, DIGIT_CHARS[2]) / MIN_CHARS_PER_SECOND + 1.5 + PAUSE_TAG_SECONDS * tags
    return max(0.0, shortest), longest


def output_token_limit(spoken):
    """Returns the maximum number of output tokens for a line. The API stops the audio there."""
    return math.ceil((duration_limits(spoken)[1] + 1.0) * AUDIO_TOKENS_PER_SECOND)


def input_token_limit(spoken, style):
    """Returns a number of input tokens that a request cannot exceed."""
    return len(spoken.encode("utf-8")) + len((style or "").encode("utf-8")) + MAX_EXTRA_INPUT_TOKENS


def estimate_call(spoken, style):
    """Returns the expected cost and the maximum cost of one call, and the expected seconds."""
    seconds = spoken_length(spoken) / ESTIMATE_CHARS_PER_SECOND + 0.5
    limit = input_token_limit(spoken, style)
    expected = cost_usd(limit / ESTIMATE_CHARS_PER_TOKEN, seconds * AUDIO_TOKENS_PER_SECOND)
    return expected, cost_usd(limit, output_token_limit(spoken)), seconds


def number_words(value):
    """Returns a whole number in English words."""
    if value < 20:
        return ONES[value]
    if value < 100:
        return TENS[value // 10] + (f"-{ONES[value % 10]}" if value % 10 else "")
    if value < 1000:
        return f"{ONES[value // 100]} hundred" + (f" and {number_words(value % 100)}" if value % 100 else "")
    groups = []
    for scale in SCALES:
        value, group = divmod(value, 1000)
        if group:
            groups.insert(0, number_words(group) + scale)
    return " ".join(groups)


def words_for_number(match):
    """Returns the words that the voice possibly speaks for a number in the text."""
    whole, _, fraction = match.group().replace(",", "").partition(".")
    value = int(whole)
    if len(whole) > 15 or (len(whole) > 1 and whole[0] == "0"):
        words = " ".join(ONES[int(char)] for char in whole)
    elif "," not in match.group() and len(whole) == 4 and 1100 <= value <= 2099 and not 2000 <= value <= 2009:
        # The number is possibly a year. The voice speaks a year as two pairs of digits.
        pair = value % 100
        words = number_words(value // 100) + " " + ("hundred" if pair == 0 else ("oh " if pair < 10 else "") + number_words(pair))
    else:
        words = number_words(value)
    if fraction:
        words += " point " + " ".join(ONES[int(char)] for char in fraction)
    return words


def pace_length(spoken):
    """Returns the number of characters of the spoken words, for the speech rate.

    For a text with no inline tag and no number, this is the length of the text. A number counts
    with the length of its words, because the voice speaks the words.
    """
    words = NUMBER_PATTERN.sub(words_for_number, TAG_PATTERN.sub(" ", spoken))
    return len(" ".join(words.split()))


# ----- The API call -----


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """Refuses each redirect, because a redirect could send the API key to a different host."""

    def redirect_request(self, *args, **kwargs):
        return None


# A 12 MiB JSON body holds more than three minutes of base64, mono, 24 kHz PCM.
# A single game cue should be only a few seconds.
RESPONSE_LIMIT = 12 * 1024 * 1024


def read_body(stream):
    data = stream.read(RESPONSE_LIMIT + 1)
    if len(data) > RESPONSE_LIMIT:
        raise StopRun("The speech response exceeded the size limit. Check the run before trying again.")
    return data


def post_json(url, body, key, timeout=180):
    """Sends a JSON body to the API. Returns the HTTP status, the headers and the JSON response."""
    address = urllib.parse.urlsplit(url)
    if address.scheme != "https" or address.hostname != API_HOST:
        raise ValueError("The API key must go only to the Gemini API host.")
    check_key(key)
    request = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        method="POST",
        headers={"Content-Type": "application/json", "x-goog-api-key": key},
    )
    opener = urllib.request.build_opener(NoRedirect)
    try:
        with opener.open(request, timeout=timeout) as response:
            status, headers, data = response.status, dict(response.headers.items()), read_body(response)
    except urllib.error.HTTPError as error:
        status, headers, data = error.code, dict(error.headers.items()), read_body(error)
    except ValueError:
        # The text of this error can contain a header value, and the key is a header value.
        raise StopRun("The script could not send the request, because a value in the request is not correct.") from None
    # A response must not bring the key into a message or into the report.
    data = data.replace(key.encode("ascii"), b"[key]")
    try:
        payload = json.loads(data.decode("utf-8"))
    except ValueError:
        payload = {"error": {"code": status, "message": data[:300].decode("utf-8", "replace")}}
    if not isinstance(payload, dict):
        payload = {"error": {"code": status, "message": "The response is not a JSON object."}}
    # The JSON text can have the key with escapes. Thus the script looks at the decoded values also.
    return status, scrub(headers, key), scrub(payload, key)


def request_body(spoken, voice, style, safety=None, max_output_tokens=None):
    """Returns the body of a generateContent request for one voice.

    The API speaks the text word for word. The style goes in speech_metadata, not in the text.
    """
    part = {"text": spoken}
    if style:
        part["speech_metadata"] = {"style": style}
    config = {
        "responseModalities": ["AUDIO"],
        "speechConfig": {"voiceConfig": {"voice": voice}},
    }
    if max_output_tokens:
        config["maxOutputTokens"] = max_output_tokens
    body = {"contents": [{"role": "user", "parts": [part]}], "generationConfig": config}
    if safety and safety != "default":
        body["safetySettings"] = [{"category": name, "threshold": safety} for name in SAFETY_CATEGORIES]
    return body


def find_audio(payload):
    """Returns the MIME type, the bytes and the finish reason of the audio in a response, or None."""
    candidates = payload.get("candidates")
    for candidate in candidates if isinstance(candidates, list) else []:
        content = candidate.get("content") if isinstance(candidate, dict) else None
        parts = content.get("parts") if isinstance(content, dict) else None
        for part in parts if isinstance(parts, list) else []:
            inline = (part.get("inlineData") or part.get("inline_data")) if isinstance(part, dict) else None
            if isinstance(inline, dict) and inline.get("data"):
                try:
                    data = base64.b64decode(inline["data"], validate=True)
                except (binascii.Error, TypeError, ValueError):
                    raise ClipError("The audio data in the response is not correct base64 text.") from None
                return str(inline.get("mimeType") or inline.get("mime_type") or ""), data, candidate.get("finishReason")
    return None


def without_audio(payload):
    """Returns a copy of a response in which a short note replaces the audio data."""
    if isinstance(payload, dict):
        return {
            key: f"<{len(value)} base64 characters>" if key == "data" and isinstance(value, str) else without_audio(value)
            for key, value in payload.items()
        }
    if isinstance(payload, list):
        return [without_audio(item) for item in payload]
    return payload


def error_of(payload):
    """Returns the error object of a response, or an empty object."""
    error = payload.get("error")
    return error if isinstance(error, dict) else {}


def error_text(payload):
    """Returns a short text for the error in a response."""
    error = error_of(payload)
    return f"{error.get('status', '')} {error.get('message', '')}".strip()[:300]


def retry_delay(payload, headers):
    """Returns the delay in seconds that a response requests, or None."""
    for name, value in headers.items():
        if name.lower() == "retry-after" and re.fullmatch(r"[0-9]+", str(value).strip()):
            delay = float(str(value).strip())
            if math.isfinite(delay):
                return delay
    details = error_of(payload).get("details")
    for detail in details if isinstance(details, list) else []:
        if not isinstance(detail, dict):
            continue
        match = re.fullmatch(r"([0-9]+(?:\.[0-9]+)?)s", str(detail.get("retryDelay", "")))
        if match:
            delay = float(match.group(1))
            if math.isfinite(delay):
                return delay
    return None


def stop_reason(status, payload):
    """Returns a message when a response shows a problem that each later call has also, or None."""
    error = error_of(payload)
    text = json.dumps([error.get("message"), error.get("details")], default=str).lower()
    if status in (401, 403) or (status == 400 and ("api_key_invalid" in text or "api key not valid" in text)):
        return f"The API refused the key: HTTP {status}, {error_text(payload)}"
    if status == 404:
        return f"The API does not know the model or the method: HTTP 404, {error_text(payload)}"
    if status == 429 and "perday" in re.sub(r"[\s_-]", "", text):
        return "The API reports that the daily limit is used: " + error_text(payload)
    return None


def call_api(ledger, key, label, spoken, voice, style, safety=None, retries=6, keep=None, count_try=None, rpm=None):
    """Makes one TTS call. Returns the HTTP status, the headers and the response.

    The function waits and tries again after a 429 response and after a server error. Each try is
    one entry in the ledger. The token limit of the request sets the maximum cost of the try.
    The function keep gets each response before the ledger closes the call. It stores the audio.
    """
    check_key(key)
    _, maximum, _ = estimate_call(spoken, style)
    body = request_body(spoken, voice, style, safety, output_token_limit(spoken))
    tries = 0
    interval = 60.0 / rpm if rpm else 0.0
    retry = None
    while True:
        # Check the run limit before waiting or reserving the cost of another request.
        if count_try is not None:
            count_try()
        if retry is not None:
            status, delay = retry
            print(f"  HTTP {status}. The script waits {delay:.0f} s and tries again.")
            time.sleep(delay)
        call = ledger.open_call(label, maximum)
        try:
            status, headers, payload = post_json(API_URL, body, key)
        except (OSError, http.client.HTTPException) as error:
            # The request possibly got to the API. Thus its maximum cost stays in the ledger.
            ledger.no_response(call, type(error).__name__)
            status, headers, payload = 0, {}, {"error": {"message": f"no response, {type(error).__name__}"}}
        else:
            try:
                if keep is not None:
                    keep(payload)
            finally:
                ledger.close_call(call, status, payload.get("usageMetadata"), audio_seconds(payload))
        stop = stop_reason(status, payload)
        if stop:
            raise StopRun(stop)
        if status not in RETRY_STATUS:
            if interval:
                time.sleep(interval)
            return status, headers, payload
        tries += 1
        if tries > retries:
            raise StopRun(f"The API did not accept the call after {tries} tries: HTTP {status}, {error_text(payload)}")
        delay = min(120.0, max(retry_delay(payload, headers) or 0.0, 2.0 ** min(tries, 7)))
        retry = status, max(interval, delay + random.uniform(0.0, 1.0))


def audio_seconds(payload):
    """Returns the duration of the audio in a response, in seconds."""
    try:
        audio = find_audio(payload)
    except ClipError:
        return 0.0
    if audio is None:
        return 0.0
    try:
        return len(samples_from_audio(audio[0], audio[1])) / AUDIO["sample_rate"]
    except ClipError:
        # The audio has an unknown format. Count each two bytes as one sample.
        return len(audio[1]) / (2 * AUDIO["sample_rate"])


def no_audio_reason(payload):
    """Returns why a response has no audio: the reason, the detail, and True for a content reason."""
    feedback = payload.get("promptFeedback")
    if isinstance(feedback, dict) and feedback.get("blockReason"):
        reason = str(feedback["blockReason"])
        return f"prompt:{reason}", feedback, reason in BLOCK_REASONS
    candidates = payload.get("candidates")
    if isinstance(candidates, list) and candidates and isinstance(candidates[0], dict):
        candidate = {key: value for key, value in candidates[0].items() if key != "content"}
        reason = str(candidate.get("finishReason", "NO_AUDIO"))
        return f"candidate:{reason}", candidate, reason in BLOCK_REASONS
    return "response:NO_CANDIDATE", without_audio(payload), False


# ----- The audio -----


def pcm_parameters(mime):
    """Returns the type and the parameters of a MIME type, in lower case."""
    kind, _, rest = mime.partition(";")
    parameters = {}
    for item in rest.split(";"):
        name, _, value = item.partition("=")
        parameters[name.strip().lower()] = value.strip().strip('"').lower()
    return kind.strip().lower(), parameters


def samples_from_audio(mime, data):
    """Returns the samples of the audio in a response, as 16-bit mono PCM.

    The audio is a WAV file or raw PCM. The RIFF header shows which one it is. A WAV file from the
    API has a C2PA chunk after the data chunk. Thus the function reads the chunks one by one. It
    uses the size of each chunk as it is, and it refuses a chunk that is longer than the file.
    """
    if data[:4] == b"RIFF" and data[8:12] == b"WAVE":
        position, fmt, pcm = 12, None, None
        while position + 8 <= len(data):
            name = data[position:position + 4]
            size = int.from_bytes(data[position + 4:position + 8], "little")
            start = position + 8
            if start + size > len(data):
                raise ClipError(f"The WAV file is not complete: the chunk {name!r} is shorter than its size.")
            if name == b"fmt ":
                fmt = data[start:start + size]
            elif name == b"data":
                if fmt is None:
                    raise ClipError("The WAV file has its data chunk before its fmt chunk.")
                pcm = data[start:start + size]
                break
            position = start + size + (size & 1)
        if fmt is None or len(fmt) < 16 or pcm is None:
            raise ClipError("The WAV file has no fmt chunk or no data chunk.")
        kind, channels, rate, _, _, bits = struct.unpack("<HHIIHH", fmt[:16])
        if kind == 0xFFFE and (len(fmt) < 40 or fmt[24:40] != PCM_SUBFORMAT):
            raise FormatError("Unexpected WAV format: the extensible header does not show PCM audio.")
        if kind not in (1, 0xFFFE) or bits != 16 or channels != 1:
            raise FormatError(f"Unexpected WAV format: kind {kind}, {channels} channels, {bits} bits.")
    else:
        kind, parameters = pcm_parameters(mime)
        if kind not in ("audio/l16", "audio/pcm") or parameters.get("codec", "pcm") != "pcm":
            raise FormatError(f"Unexpected audio type: {mime!r}.")
        if parameters.get("channels", "1") != "1":
            raise FormatError(f"Unexpected number of channels: {mime!r}.")
        if not parameters.get("rate", "").isdigit():
            raise FormatError(f"The audio type gives no sample rate: {mime!r}.")
        rate = int(parameters["rate"])
        pcm = data
    if rate != AUDIO["sample_rate"]:
        raise FormatError(f"Unexpected sample rate: {rate}.")
    if len(pcm) == 0 or len(pcm) % 2:
        raise ClipError(f"The audio data has {len(pcm)} bytes, which is not a correct length.")
    return numpy.frombuffer(pcm, dtype="<i2")


def wav_bytes(samples):
    """Returns a WAV file with the samples. The file has only the header and the data chunk."""
    data = samples.astype("<i2").tobytes()
    rate = AUDIO["sample_rate"]
    header = struct.pack("<4sI4s4sIHHIIHH4sI", b"RIFF", 36 + len(data), b"WAVE", b"fmt ", 16, 1, 1, rate, rate * 2, 2, 16,
                         b"data", len(data))
    return header + data


def keep_audio(payload, cache_file):
    """Writes the audio of a response to the cache, before the ledger closes the call.

    Thus a failure after the call does not lose audio that has a cost. The function keeps only
    audio that the API completed. The cache always has a WAV file, also when the API gave raw PCM.
    """
    try:
        audio = find_audio(payload)
        if audio is None or audio[2] not in (None, "STOP"):
            return
        samples = samples_from_audio(audio[0], audio[1])
    except ClipError:
        return
    cache_file.parent.mkdir(parents=True, exist_ok=True)
    write_file(cache_file, wav_bytes(samples))


def as_float(samples):
    """Returns samples as numbers from -1 to 1. The input has 16-bit numbers or such numbers."""
    if samples.dtype.kind == "f":
        return samples.astype(numpy.float64)
    return samples.astype(numpy.float64) / 32768.0


def window_levels(samples):
    """Returns the level of each analysis window in dBFS."""
    size = AUDIO["sample_rate"] * WINDOW_MS // 1000
    count = len(samples) // size
    if count == 0:
        return numpy.zeros(0)
    windows = as_float(samples[:count * size]).reshape(count, size)
    rms = numpy.sqrt((windows ** 2).mean(axis=1))
    return 20.0 * numpy.log10(numpy.maximum(rms, 1e-9))


def speech_range(samples):
    """Returns the first and the last sample index of the speech, or None for a silent clip."""
    loud = numpy.nonzero(window_levels(samples) > SILENCE_DB)[0]
    if len(loud) == 0:
        return None
    size = AUDIO["sample_rate"] * WINDOW_MS // 1000
    return int(loud[0]) * size, min(len(samples), (int(loud[-1]) + 1) * size)


def check_speech(samples, spoken):
    """Returns the findings for the speech in a clip. An empty list means the speech is good."""
    found = speech_range(samples)
    if found is None:
        return ["the clip is silent"]
    seconds = (found[1] - found[0]) / AUDIO["sample_rate"]
    shortest, longest = duration_limits(spoken)
    chars = spoken_length(spoken)
    if seconds < shortest:
        return [f"the speech is too short: {seconds:.2f} s for {chars:.0f} characters"]
    if seconds > longest:
        return [f"the speech is too long: {seconds:.2f} s for {chars:.0f} characters"]
    return []


def check_raw(samples, spoken, finish_reason):
    """Returns the findings for the audio of a response. An empty list means the audio is good."""
    findings = []
    if finish_reason not in (None, "STOP"):
        findings.append(f"the finish reason is {finish_reason}")
    findings += check_speech(samples, spoken)
    # Good audio ends quietly. Audio that the API cut off can end in the middle of a sound.
    end = as_float(samples[-(AUDIO["sample_rate"] * CUT_OFF_MS // 1000):])
    level = 20.0 * math.log10(max(float(numpy.sqrt((end ** 2).mean())), 1e-9)) if len(end) else 0.0
    if level > CUT_OFF_DB:
        findings.append(f"the audio ends at {level:.0f} dBFS, thus the clip is cut off")
    return findings


def tempo_factor(length, spoken, rate):
    """Returns the factor for the tempo of the speech, so that the clip gets the rate of its role.

    The rate is the number of spoken characters divided by the full duration of the clip. The
    length is the number of samples of the speech before the change.
    """
    chars = pace_length(spoken)
    if not rate or chars < TEMPO_MIN_CHARS:
        return 1.0
    silence = AUDIO["sample_rate"] * (AUDIO["head_ms"] + AUDIO["tail_ms"]) // 1000
    wanted = chars / rate * AUDIO["sample_rate"] - silence
    factor = min(TEMPO_MAX, max(TEMPO_MIN, length / max(wanted, 1.0)))
    return 1.0 if abs(factor - 1.0) < TEMPO_STEP else factor


def render(samples, spoken, rate):
    """Returns the samples of a clip before the encode, and the tempo factor.

    The clip has the speech with a margin of quiet audio, short fades, and a fixed silence before
    and after it. The margin keeps a soft start and a soft end of the speech.
    """
    hertz = AUDIO["sample_rate"]
    start, end = speech_range(samples)
    margin = hertz * AUDIO["margin_ms"] // 1000
    speech = samples[max(0, start - margin):min(len(samples), end + margin)]
    factor = tempo_factor(len(speech), spoken, rate)
    missing = 0
    if factor != 1.0:
        # The filter atempo changes the tempo and keeps the pitch.
        wanted = round(len(speech) / factor)
        output, _ = run_ffmpeg(["-af", f"atempo={factor:.5f}", "-f", "s16le", "-ar", str(hertz), "-ac", "1", "pipe:1"],
                               speech)
        speech = numpy.frombuffer(output[:len(output) - len(output) % 2], dtype="<i2")
        # The filter gives up to 25 ms more or less than the exact length. The script adds silence
        # to a result that is too short. It does not cut a result that is too long, because the
        # cut could remove the end of the speech. Thus the rate can be 0.5 percent below the target.
        missing = max(0, wanted - len(speech))
    clip = speech.astype(numpy.float64)
    fade_in, fade_out = min(len(clip), hertz * FADE_IN_MS // 1000), min(len(clip), hertz * FADE_OUT_MS // 1000)
    clip[:fade_in] *= numpy.linspace(0.0, 1.0, fade_in)
    clip[len(clip) - fade_out:] *= numpy.linspace(1.0, 0.0, fade_out)
    head = numpy.zeros(hertz * AUDIO["head_ms"] // 1000)
    tail = numpy.zeros(hertz * AUDIO["tail_ms"] // 1000 + missing)
    return numpy.round(numpy.concatenate((head, clip, tail))).astype("<i2"), factor


_FFMPEG = None


def ffmpeg():
    """Returns the path of the ffmpeg program. Checks that it has the MP3 encoder and the filters."""
    global _FFMPEG
    if _FFMPEG is None:
        exe = imageio_ffmpeg.get_ffmpeg_exe()
        listing = {}
        for option in ("-encoders", "-filters"):
            try:
                result = subprocess.run([exe, "-hide_banner", option], stdin=subprocess.DEVNULL, capture_output=True,
                                        env=child_environment(), timeout=30)
            except subprocess.TimeoutExpired:
                raise StopRun("ffmpeg took too long to list its capabilities.") from None
            listing[option] = result.stdout.decode("utf-8", "replace")
        for name, option in (("libmp3lame", "-encoders"), ("loudnorm", "-filters"), ("alimiter", "-filters"),
                             ("atempo", "-filters")):
            if not re.search(rf"\s{name}\s", listing[option]):
                sys.exit(f"The ffmpeg program has no {name}.")
        _FFMPEG = exe
    return _FFMPEG


def run_ffmpeg(arguments, samples=None):
    """Runs ffmpeg with samples as its input. Returns the output bytes and the log text."""
    command = [ffmpeg(), "-hide_banner", "-nostdin", "-nostats", "-y"]
    pcm = None
    if samples is not None:
        # The samples are 16-bit numbers, or 32-bit float numbers from an MP3 file.
        kind = "f32le" if samples.dtype.kind == "f" else "s16le"
        command += ["-f", kind, "-ar", str(AUDIO["sample_rate"]), "-ac", "1", "-i", "pipe:0"]
        pcm = samples.astype("<f4" if kind == "f32le" else "<i2").tobytes()
    try:
        result = subprocess.run(command + arguments, input=pcm, capture_output=True, env=child_environment(), timeout=90)
    except subprocess.TimeoutExpired:
        raise ClipError("ffmpeg took longer than 90 seconds to process a cue.") from None
    log = result.stderr.decode("utf-8", "replace")
    if result.returncode != 0:
        raise ClipError("ffmpeg failed: " + (log.strip().splitlines() or ["no message"])[-1][:200])
    return result.stdout, log


def measure(samples, target):
    """Returns the integrated loudness in LUFS and the true peak in dBTP.

    The measurement needs some seconds of audio. Thus the function repeats a short clip.
    """
    rate = AUDIO["sample_rate"]
    repeats = max(1, math.ceil(MEASURE_MIN_SECONDS * rate / max(1, len(samples))))
    loudnorm = f"loudnorm=I={target}:TP={AUDIO['true_peak']}:LRA=11:print_format=json"
    _, log = run_ffmpeg(["-af", loudnorm, "-f", "null", "-"], numpy.tile(samples, repeats))
    try:
        values = json.loads(log[log.rindex("{"):log.rindex("}") + 1])
        loudness, peak = float(values["input_i"]), float(values["input_tp"])
    except (ValueError, KeyError) as error:
        raise ClipError("The loudness measurement gave no result.") from error
    if not math.isfinite(loudness) or not math.isfinite(peak):
        raise ClipError("The loudness measurement gave no value.")
    return loudness, peak


def decode_mp3(path):
    """Returns the samples of an MP3 file as float numbers. A peak above full scale stays as it is."""
    output, _ = run_ffmpeg(["-i", str(path), "-f", "f32le", "-ar", str(AUDIO["sample_rate"]), "-ac", "1", "pipe:1"])
    return numpy.frombuffer(output[:len(output) - len(output) % 4], dtype="<f4")


def encode(samples, target, path):
    """Writes the MP3 file with the target loudness. Returns the facts of the result.

    The first pass measures the loudness. The second pass applies one fixed gain to the full clip.
    A fixed gain cannot distort a short clip. A limiter operates only when the gain would make the
    peak more than the limit. The MP3 encoder changes the loudness and the peaks a small amount.
    Thus the function measures the MP3 file and corrects the gain or the limiter.
    """
    loudness, peak = measure(samples, target)
    gain = target - loudness
    ceiling = AUDIO["true_peak"] - LIMITER_MARGIN
    limited = False
    facts = {}
    for _ in range(ENCODE_PASSES):
        limited = limited or peak + gain > AUDIO["true_peak"]
        filters = [f"volume={gain:.2f}dB"]
        if limited:
            # The limiter operates on sample peaks, which are lower than the true peaks.
            filters.append(f"alimiter=limit={10.0 ** (ceiling / 20.0):.4f}:attack={LIMITER_ATTACK_MS}"
                           f":release={LIMITER_RELEASE_MS}:level=disabled")
        run_ffmpeg(
            ["-af", ",".join(filters), "-ar", str(AUDIO["sample_rate"]), "-ac", "1", "-c:a", "libmp3lame",
             "-b:a", AUDIO["bitrate"], "-map_metadata", "-1", "-id3v2_version", "0", "-write_id3v1", "0",
             "-fflags", "+bitexact", "-f", "mp3", str(path)],
            samples,
        )
        # These are the values of the file on the disk. A later correction changes them only
        # together with a new file.
        facts = {"in_lufs": loudness, "in_peak": peak, "gain_db": gain, "limited": limited}
        out_loudness, out_peak = measure(decode_mp3(path), target)
        if out_peak > AUDIO["true_peak"] + PEAK_TOLERANCE:
            ceiling -= out_peak - AUDIO["true_peak"]
            limited = True
        elif abs(target - out_loudness) > LOUDNESS_STEP:
            gain += target - out_loudness
        else:
            break
    return facts


def check_mp3(path, spoken, target, ms=None):
    """Checks an MP3 file. Returns the findings and the facts of the clip.

    An empty list of findings means the clip is good.
    """
    if not path.read_bytes().startswith(MP3_SIGNATURES):
        return ["the file is not an MP3 file"], {}
    samples = decode_mp3(path)
    findings = check_speech(samples, spoken)
    if findings:
        return findings, {}
    facts = {"ms": round(len(samples) * 1000 / AUDIO["sample_rate"]), "bytes": path.stat().st_size}
    if ms is not None and abs(facts["ms"] - ms) > 50:
        findings.append(f"the duration is {facts['ms']} ms, but the manifest has {ms} ms")
    facts["lufs"], facts["peak"] = measure(samples, target)
    if abs(facts["lufs"] - target) > LOUDNESS_TOLERANCE:
        findings.append(f"the loudness is {facts['lufs']:.1f} LUFS, but the target is {target:.1f} LUFS")
    if facts["peak"] > AUDIO["true_peak"] + PEAK_TOLERANCE:
        findings.append(f"the true peak is {facts['peak']:.1f} dBTP")
    return findings, facts


# ----- The lines and the files -----


def short_hash(data):
    text = json.dumps(data, sort_keys=True, ensure_ascii=True)
    return hashlib.sha256(text.encode("ascii")).hexdigest()[:16]


def pipeline_settings():
    """Returns all values of the script that change the bytes of an MP3 file.

    The hash of a clip contains these values. Thus a change of one value makes each clip again
    from the audio in the cache, which is free.
    """
    return {
        "version": PIPELINE_VERSION,
        "audio": AUDIO,
        "window_ms": WINDOW_MS,
        "silence_db": SILENCE_DB,
        "fade_ms": [FADE_IN_MS, FADE_OUT_MS],
        "limiter": [LIMITER_MARGIN, LIMITER_ATTACK_MS, LIMITER_RELEASE_MS],
        "loudness": [LOUDNESS_STEP, PEAK_TOLERANCE, MEASURE_MIN_SECONDS, ENCODE_PASSES],
        "tempo": [TEMPO_MIN, TEMPO_MAX, TEMPO_STEP, TEMPO_MIN_CHARS],
    }


def load_jobs(path, options):
    """Reads the lines file. Returns one job for each line."""
    try:
        # A text editor on Windows can put a byte order mark at the start of the file.
        lines = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as error:
        sys.exit(f"The script cannot read the lines file: {error}")
    if isinstance(lines, dict):
        lines = lines.get("lines")
    if not isinstance(lines, list):
        sys.exit("The lines file must contain a list of lines.")
    jobs, seen = [], set()
    for number, line in enumerate(lines, 1):
        where = f"Line {number}"
        if not isinstance(line, dict) or not LINE_KEYS.issuperset(line):
            sys.exit(f"{where}: a line is an object with the keys {sorted(LINE_KEYS)}.")
        for key in LINE_KEYS.intersection(line) | {"id", "role", "text"}:
            if not isinstance(line.get(key), str) or not line[key].strip():
                sys.exit(f"{where}: the key {key!r} must be a text that is not empty.")
        if not ID_PATTERN.match(line["id"]) or line["id"] in seen:
            sys.exit(f"{where}: the id {line['id']!a} is not permitted, or a different line has it.")
        if options.name_by_id and line["id"].split(".")[0] in DEVICE_NAMES:
            sys.exit(f"{where}: the id {line['id']!a} is the name of a device on Windows. It cannot be a file name.")
        if line["role"] not in ROLES:
            sys.exit(f"{where}: the role must be one of {sorted(ROLES)}.")
        seen.add(line["id"])
        role = ROLES[line["role"]]
        job = {
            "id": line["id"],
            "role": line["role"],
            "text": line["text"],
            "spoken": line.get("say", line["text"]),
            "voice": line.get("voice", role["voice"]),
            "style": line.get("style", role["style"]),
            "lufs": role["lufs"],
            "rate": role["rate"],
        }
        speech = {
            "model": MODEL,
            "text": job["spoken"],
            "voice": job["voice"],
            "style": job["style"],
            "safety": options.safety,
        }
        # The hash of the speech names the audio of a response in the cache. It names a blocked
        # line and a failed line in the report also, because the request decides these results.
        job["speech_hash"] = short_hash(speech)
        job["hash"] = short_hash({**speech, "lufs": job["lufs"], "rate": job["rate"], "pipeline": pipeline_settings()})
        job["file"] = (job["id"] if options.name_by_id else job["hash"]) + ".mp3"
        jobs.append(job)
    return jobs


class Output:
    """The output folder with the MP3 files and the manifest, and the report file."""

    def __init__(self, folder, report_path):
        self.folder = Path(folder)
        self.manifest_path = self.folder / "manifest.json"
        self.report_path = Path(report_path)
        manifest = self.load(self.manifest_path)
        report = self.load(self.report_path)
        # The key of each record is the id of the line.
        self.clips = self.records(self.manifest_path, manifest.get("clips", []), ("id", "file", "hash"))
        self.blocked = self.records(self.report_path, report.get("blocked", []), ("id",))
        self.failed = self.records(self.report_path, report.get("failed", []), ("id",))
        for clip in self.clips.values():
            # A file name from the manifest must not point out of the output folder.
            if Path(clip["file"]).name != clip["file"] or not clip["file"].endswith(".mp3"):
                sys.exit(f"The file {self.manifest_path} has a file name that is not permitted: {clip['file']!a}")

    @staticmethod
    def load(path):
        if not path.exists():
            return {}
        try:
            data = json.loads(path.read_text(encoding="ascii"))
        except (OSError, ValueError) as error:
            sys.exit(f"The script cannot read the file {path}: {error}")
        return data if isinstance(data, dict) else {}

    @staticmethod
    def records(path, items, keys):
        """Returns the records of a list, with the id of the line as the key."""
        if not isinstance(items, list) or not all(
                isinstance(item, dict) and all(isinstance(item.get(key), str) for key in keys) for item in items):
            sys.exit(f"The file {path} has a record that is not correct.")
        records = {}
        for item in items:
            if item["id"] in records:
                sys.exit(f"The file {path} has a duplicate id: {item['id']!a}")
            records[item["id"]] = item
        return records

    def save(self, jobs, *, complete=False):
        """Writes the manifest and the report. The records are in the sequence of the lines.

        The records of lines that are not in the lines file stay in the manifest, after the other
        records. The function drop_removed removes them. The report keeps those lines until
        the run finishes, in case a partial run used a shorter lines file.
        """
        self.folder.mkdir(parents=True, exist_ok=True)
        order = [job["id"] for job in jobs]
        known = set(order)
        clips = [self.clips[name] for name in order if name in self.clips]
        clips += [clip for name, clip in self.clips.items() if name not in known]
        write_json(self.manifest_path, {"version": 1, "model": MODEL, "clips": clips})
        blocked = [self.blocked[name] for name in order if name in self.blocked]
        failed = [self.failed[name] for name in order if name in self.failed]
        if not complete:
            blocked.extend(record for name, record in self.blocked.items() if name not in known)
            failed.extend(record for name, record in self.failed.items() if name not in known)
        if blocked or failed:
            self.report_path.parent.mkdir(parents=True, exist_ok=True)
            write_json(self.report_path, {"version": 1, "blocked": blocked, "failed": failed})
        else:
            remove(self.report_path)

    def good_clip(self, job):
        """Returns the manifest record of a job when the record and the file agree with the job."""
        clip = self.clips.get(job["id"])
        if clip and clip.get("hash") == job["hash"] and clip.get("file") == job["file"]:
            return clip if (self.folder / job["file"]).is_file() else None
        return None

    def is_blocked(self, job):
        """Returns True when the report lists the job as blocked, with its current request."""
        return self.blocked.get(job["id"], {}).get("speech_hash") == job["speech_hash"]

    def is_failed(self, job):
        """Returns True when the report lists the job as failed, and a new try costs money."""
        record = self.failed.get(job["id"], {})
        return record.get("speech_hash") == job["speech_hash"] and not record.get("retry")

    def adopt(self, job):
        """Returns a new record for a job when the folder has a good file with the hash of the job.

        This occurs when a line gets a new id, when two lines have the same words, and when the
        manifest is lost. The script then makes no call and writes no file again.
        """
        path = self.folder / job["file"]
        source = path if path.is_file() and job["file"] == job["hash"] + ".mp3" else None
        for clip in self.clips.values():
            if source is None and clip.get("hash") == job["hash"] and (self.folder / clip["file"]).is_file():
                source = self.folder / clip["file"]
        if source is None:
            return None
        try:
            findings, facts = check_mp3(source, job["spoken"], job["lufs"])
        except ClipError:
            return None
        if findings:
            return None
        if source != path:
            temporary = path.with_name(path.name + ".tmp")
            try:
                shutil.copyfile(source, temporary)
                replace_file(temporary, path)
            finally:
                remove(temporary)
        return self.record(job, facts["ms"])

    def record(self, job, ms):
        """Puts the record of a new clip into the manifest. Returns the record."""
        clip = {"id": job["id"], "file": job["file"], "role": job["role"], "ms": ms, "text": job["text"],
                "hash": job["hash"]}
        self.clips[job["id"]] = clip
        self.blocked.pop(job["id"], None)
        self.failed.pop(job["id"], None)
        for other in self.clips.values():
            # Two lines with the same words use one file.
            if other["file"] == clip["file"]:
                other["ms"] = ms
        return clip

    def drop_removed(self, jobs):
        """Removes the records of the lines that the lines file does not have. Returns their files."""
        known = {job["id"] for job in jobs}
        files = [self.folder / clip["file"] for name, clip in self.clips.items() if name not in known]
        self.clips = {name: clip for name, clip in self.clips.items() if name in known}
        return files

    def unused_files(self, dropped=()):
        """Returns the MP3 files that the manifest does not use.

        These are the files with a hash name, and the files of the records that drop_removed removed.
        """
        used = {clip["file"] for clip in self.clips.values()}
        found = {path for path in self.folder.glob("*.mp3") if HASH_FILE_PATTERN.match(path.name)}
        found.update(path for path in dropped if path.is_file())
        return sorted(path for path in found if path.name not in used)


def report_record(job, reason, detail=None, retry=None):
    """Returns a record for the report. The value retry is True when a later run tries the line again."""
    record = {"id": job["id"], "speech_hash": job["speech_hash"], "role": job["role"], "text": job["text"],
              "reason": reason}
    if detail:
        record["detail"] = detail
    if retry is not None:
        record["retry"] = retry
    return record


def cached_samples(cache_file, spoken):
    """Returns the samples of the audio in the cache, or None. Deletes a cache file that fails."""
    if not cache_file.is_file():
        return None
    try:
        samples = samples_from_audio("audio/wav", cache_file.read_bytes())
        findings = check_raw(samples, spoken, None)
    except ClipError as error:
        findings = [str(error)]
    if not findings:
        return samples
    print("  the audio in the cache fails: " + "; ".join(findings))
    remove(cache_file)
    return None


def generate(job, output, ledger, key, cache, options, count_try):
    """Makes the MP3 file of one job. Returns the facts of the result.

    The audio of a response has a random part. Thus the function tries again when a check fails.
    The function count_try counts each API call for the limit of the run.
    """
    cache_file = cache / f"{job['speech_hash']}.wav"
    path = output.folder / job["file"]
    temporary = path.with_name(path.name + ".tmp")
    no_audio = None
    findings = ["no try"]
    paid = False
    for attempt in range(1, options.attempts + 1):
        samples = cached_samples(cache_file, job["spoken"])
        if samples is None:
            status, _, payload = call_api(ledger, key, job["id"], job["spoken"], job["voice"], job["style"],
                                          options.safety, options.retries, lambda response: keep_audio(response, cache_file),
                                          count_try=count_try, rpm=options.rpm)
            no_audio = None
            try:
                audio = find_audio(payload)
            except ClipError as error:
                findings = [str(error)]
                print(f"  try {attempt}: {error}")
                continue
            if audio is None:
                if status != 200:
                    raise ClipError(f"HTTP {status}: {error_text(payload)}")
                no_audio = no_audio_reason(payload)
                findings = [f"the response has no audio, {no_audio[0]}"]
                print(f"  try {attempt}: no audio, {no_audio[0]}")
                continue
            try:
                samples = samples_from_audio(audio[0], audio[1])
                findings = check_raw(samples, job["spoken"], audio[2])
            except FormatError as error:
                # Each later response has the same format. Thus each later call would be a loss.
                raise StopRun(f"The API gave audio in a format that the script cannot read. {error}") from None
            except ClipError as error:
                findings = [str(error)]
            if findings:
                paid = True
                remove(cache_file)
                print(f"  try {attempt}: " + "; ".join(findings))
                continue
            if not cache_file.is_file():
                cache.mkdir(parents=True, exist_ok=True)
                write_file(cache_file, wav_bytes(samples))
        output.folder.mkdir(parents=True, exist_ok=True)
        try:
            clip, tempo = render(samples, job["spoken"], job["rate"])
            facts = encode(clip, job["lufs"], temporary)
            findings, result = check_mp3(temporary, job["spoken"], job["lufs"])
            if not findings:
                # The file gets its name only when it is complete and good.
                replace_file(temporary, path)
                return {**facts, **result, "tempo": tempo}
        finally:
            remove(temporary)
        # This audio gives a clip that fails. Different audio can give a good clip.
        paid = True
        remove(cache_file)
        print(f"  try {attempt}: " + "; ".join(findings))
    if no_audio and no_audio[2]:
        raise Blocked(no_audio[0], no_audio[1])
    raise ClipError("; ".join(findings), paid=paid)


def run_generate(jobs, output, options):
    """Generates the clips that are missing. Returns the exit code."""
    removed = sorted(set(output.clips) - {job["id"] for job in jobs})
    if removed and not options.prune:
        print(f"STOP: The manifest in {output.folder} has {len(removed)} lines that the lines file does not have, "
              f"for example {removed[0]!a}. Make sure that the lines file and the output folder are correct. "
              "Use --prune to remove these lines from the manifest.")
        return 2
    cache = Path(options.cache)
    ledger = None
    made = found = unchanged = used = failures = 0
    code = 0

    def count_try():
        nonlocal used
        if options.limit is not None and used >= options.limit:
            raise StopRun(f"The limit of {options.limit} stops the run.")
        used += 1

    try:
        key = read_key()
        ledger = Ledger(options.ledger, options.budget, create=options.new_ledger)
        # A run that stopped with an error possibly left temporary files.
        for path in output.folder.glob("*.mp3.tmp"):
            remove(path)
        for number, job in enumerate(jobs, 1):
            clip = output.good_clip(job)
            if clip:
                # The caption can change while the spoken words stay the same.
                clip.update(role=job["role"], text=job["text"])
                output.blocked.pop(job["id"], None)
                output.failed.pop(job["id"], None)
                unchanged += 1
                continue
            if output.is_blocked(job) and not options.retry_blocked:
                continue
            if output.is_failed(job) and not options.retry_failed:
                continue
            if options.limit is not None and used >= options.limit:
                raise StopRun(f"The limit of {options.limit} stops the run.")
            print(f"[{number}/{len(jobs)}] {job['id']} ({job['role']}, {job['voice']})")
            clip = output.adopt(job)
            if clip:
                found += 1
                failures = 0
                print(f"  the folder has a good file for these words: {clip['file']}, {clip['ms']} ms")
                output.save(jobs)
                continue
            if not key and not (cache / f"{job['speech_hash']}.wav").is_file():
                check_key(key)
            before = used
            try:
                facts = generate(job, output, ledger, key, cache, options, count_try)
            except Blocked as blocked:
                # The old clip of the line stays in the manifest until a new clip exists.
                output.blocked[job["id"]] = report_record(job, blocked.reason, blocked.detail)
                output.failed.pop(job["id"], None)
                print(f"  blocked: {blocked.reason}")
            except ClipError as error:
                output.failed[job["id"]] = report_record(job, str(error), retry=not error.paid)
                output.blocked.pop(job["id"], None)
                print(f"  failed: {error}")
                failures += 1
            else:
                output.record(job, facts["ms"])
                made += 1
                failures = 0
                # A clip from the cache counts for the limit also.
                if used == before:
                    used += 1
                rate = pace_length(job["spoken"]) * 1000 / facts["ms"]
                print(f"  {facts['ms']} ms, {facts['bytes']} bytes, {facts['in_lufs']:.1f} -> {facts['lufs']:.1f} LUFS, "
                      f"peak {facts['peak']:.1f} dBTP" + (", limiter" if facts["limited"] else "")
                      + (f", tempo {facts['tempo']:.3f}" if facts["tempo"] != 1.0 else "")
                      + f", {rate:.1f} characters per second")
            output.save(jobs)
            if failures >= FAILED_LINES_LIMIT:
                raise StopRun(f"{failures} lines in a row failed. Find the cause before the next run.")
    except StopRun as stop:
        print(f"STOP: {stop}")
        code = 2
    except KeyboardInterrupt:
        print("STOP: The user stopped the run.")
        code = 130
    except OSError as error:
        print(f"STOP: A file operation failed. {type(error).__name__}: {error}")
        code = 2
    if ledger is None:
        return code
    try:
        # A run that stopped keeps all old records and all files. A later run continues.
        dropped = output.drop_removed(jobs) if options.prune and not code else []
        output.save(jobs, complete=not code)
        unused = output.unused_files(dropped)
        if unused and options.prune and not code:
            for path in unused:
                path.unlink()
            print(f"Deleted {len(unused)} MP3 files that the manifest does not use.")
        elif unused:
            print(f"The manifest does not use {len(unused)} MP3 files in the folder. Use --prune to delete them.")
        ids = [job["id"] for job in jobs]
        blocked = [output.blocked[name] for name in ids if name in output.blocked]
        failed = [output.failed[name] for name in ids if name in output.failed]
        print(f"Clips: {made} new, {found} found in the folder, {unchanged} unchanged, {len(blocked)} blocked, "
              f"{len(failed)} failed, {len(jobs)} lines.")
        for title, records in (("Blocked", blocked), ("Failed", failed)):
            for record in records:
                print(f"{title}: {record['id']}: {record['reason']}")
        if blocked:
            print("The script tries a blocked line again only with --retry-blocked, or when its words change.")
        if any(not record.get("retry") for record in failed):
            print("The script tries a failed line with audio that has a cost again only with --retry-failed.")
        if blocked or failed:
            print(f"The report is in {output.report_path}.")
        print(f"Spend of this run: {ledger.total() - ledger.start_total:.4f} USD. "
              f"Total spend in the ledger: {ledger.total():.4f} USD of {ledger.budget:.2f} USD.")
        return code or (1 if failed else 0)
    finally:
        ledger.close()


def run_dry(jobs, output, options):
    """Prints the estimated cost of the clips that are missing. Makes no call."""
    cache = Path(options.cache)
    expected = maximum = seconds = 0.0
    calls = free = 0
    for job in jobs:
        if output.good_clip(job) or (output.is_blocked(job) and not options.retry_blocked):
            continue
        if output.is_failed(job) and not options.retry_failed:
            continue
        if (cache / f"{job['speech_hash']}.wav").is_file():
            free += 1
            continue
        job_expected, job_maximum, job_seconds = estimate_call(job["spoken"], job["style"])
        expected += job_expected
        maximum += job_maximum
        seconds += job_seconds
        calls += 1
    print(f"Lines: {len(jobs)}. Clips to generate: {calls + free}. The cache has the audio for {free} of them.")
    print(f"Estimate for {calls} API calls: {seconds:.0f} s of audio, {expected:.4f} USD at the higher published prices.")
    print(f"Maximum, when each call uses its full token limit: {maximum:.4f} USD.")
    if options.new_ledger and not Path(options.ledger).exists():
        # A dry run writes no file. A new ledger starts with no spend.
        total = 0.0
    else:
        try:
            total = Ledger(options.ledger, options.budget, lock=False).total()
        except StopRun as stop:
            print(f"STOP: {stop}")
            return 2
    print(f"Total spend in the ledger: {total:.4f} USD of {options.budget:.2f} USD.")
    if total + expected > options.budget:
        print("The budget is too small for these clips.")
        return 2
    return 0


def run_check(jobs, output):
    """Checks that each line has a good clip or is in the list of blocked lines."""
    bad = blocked = 0
    for job in jobs:
        if output.is_blocked(job):
            blocked += 1
            continue
        clip = output.good_clip(job)
        if clip is None:
            findings = ["there is no clip for the current text, voice, style and audio settings"]
        elif type(clip.get("ms")) is not int or clip["ms"] <= 0:
            findings = ["the manifest duration must be a positive integer in milliseconds"]
        else:
            try:
                findings, _ = check_mp3(output.folder / clip["file"], job["spoken"], job["lufs"], clip["ms"])
            except (ClipError, OSError) as error:
                findings = [str(error)]
            if clip.get("text") != job["text"] or clip.get("role") != job["role"]:
                findings.append("the manifest has a different text or role")
        for finding in findings:
            print(f"{job['id']}: {finding}")
        bad += bool(findings)
    print(f"Checked {len(jobs)} lines: {len(jobs) - bad - blocked} good clips, {blocked} blocked, {bad} with findings.")
    return 1 if bad else 0


def number_option(kind, minimum, more=False):
    """Returns a function that reads the number of a command line option and checks its limit."""

    def read(text):
        try:
            value = kind(text)
        except ValueError:
            raise argparse.ArgumentTypeError(f"{text!r} is not a number") from None
        if not math.isfinite(value) or value < minimum or (more and value == minimum):
            raise argparse.ArgumentTypeError(f"the value must be {'more than' if more else 'at least'} {minimum}")
        return value

    return read


def main():
    parser = argparse.ArgumentParser(description="Generate the voice clips of the game with Gemini TTS.")
    parser.add_argument("lines", help="the JSON file with the lines")
    parser.add_argument("--out", default=str(ROOT / "site" / "audio"), help="the output folder")
    parser.add_argument("--report", help="the report file; the default is next to the lines file")
    parser.add_argument("--cache", default=str(ROOT / ".tts-cache"), help="the folder with the audio of the responses")
    parser.add_argument("--budget", type=number_option(float, 0), default=30.00, help="the maximum total spend in USD")
    parser.add_argument("--ledger", default=str(DEFAULT_LEDGER), help="the cost ledger file")
    parser.add_argument("--new-ledger", action="store_true", help="start a new ledger when the ledger file is missing")
    parser.add_argument("--dry-run", action="store_true", help="estimate the cost and make no call")
    parser.add_argument("--check", action="store_true", help="check the clips and make no call")
    parser.add_argument("--name-by-id", action="store_true", help="name each file by the id of its line")
    parser.add_argument("--limit", type=number_option(int, 1),
                        help="the maximum number of clips in this run; each API call counts as one clip")
    parser.add_argument("--retry-blocked", action="store_true", help="try the blocked lines again")
    parser.add_argument("--retry-failed", action="store_true", help="try the failed lines again")
    parser.add_argument("--prune", action="store_true",
                        help="remove the lines that the lines file does not have, and delete the MP3 files without a line")
    parser.add_argument("--attempts", type=number_option(int, 1), default=3, help="the tries for one clip that fails a check")
    parser.add_argument("--retries", type=number_option(int, 0), default=6,
                        help="the tries after a 429 response or a server error")
    parser.add_argument("--rpm", type=number_option(float, 0, more=True), help="the maximum number of API calls in one minute")
    parser.add_argument("--safety", default=SAFETY_THRESHOLD, help="the safety threshold, or 'default' for none")
    options = parser.parse_args()

    # A console that cannot show a character must not stop the run.
    sys.stdout.reconfigure(errors="backslashreplace")
    jobs = load_jobs(options.lines, options)
    lines_path = Path(options.lines)
    output = Output(options.out, options.report or lines_path.with_name(lines_path.stem + ".report.json"))
    if options.dry_run:
        return run_dry(jobs, output, options)
    if options.check:
        return run_check(jobs, output)
    return run_generate(jobs, output, options)


if __name__ == "__main__":
    sys.exit(main())
