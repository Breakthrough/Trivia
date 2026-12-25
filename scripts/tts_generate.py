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

The output folder gets one MP3 file for each line, the file manifest.json, and the file
report.json. The report lists the lines that the API blocked and the lines that failed a check.
Use one output folder for one lines file.

The name of an MP3 file is a hash of the spoken text, the voice, the style, the model and the audio
settings. Thus the script generates a clip again only when one of these changes. The folder
.tts-cache keeps the audio of each API response, thus a change of the audio settings is free.

The API key comes from the environment variable GEMINI_API_KEY. The script does not print the key
and does not write the key to a file. The script sends the key only to the Gemini API host.

The script records the cost of each API response in the ledger file. The script refuses an API
call when the total cost could become more than the budget. Do not run two copies of the script
at the same time, because each copy writes the full ledger file.

The exit code is 0 when all lines are correct, 1 when there is a finding, and 2 when the budget or
an API limit stops the run. A later run continues where the run stopped.
"""

import argparse
import base64
import datetime
import hashlib
import http.client
import json
import math
import os
import random
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import imageio_ffmpeg
import numpy

ROOT = Path(__file__).resolve().parent.parent

# The model and the API. The model is available only in API version v1beta.
MODEL = "gemini-3.8-flash-tts"
API_HOST = "generativelanguage.googleapis.com"
API_URL = f"https://{API_HOST}/v1beta/models/{MODEL}:generateContent"

# Prices in US dollars for one million tokens. These are the higher published prices, which apply
# from 2027-01-01. The prices until 2026-12-31 are 0.50 and 9.00.
USD_PER_MILLION_TEXT_INPUT = 1.00
USD_PER_MILLION_AUDIO_OUTPUT = 18.00
AUDIO_TOKENS_PER_SECOND = 25

# For each role: the voice, the default style, and the loudness target in LUFS.
# The owner selected the two voices in the audition of 2026-12-25.
ROLES = {
    "announcer": {
        "voice": "Algenib",
        "style": "energetic live sports announcer, fast, punchy and excited",
        "lufs": -17.0,
    },
    "narrator": {
        "voice": "Schedar",
        "style": "calm, clear storyteller with dry wit, unhurried",
        "lufs": -19.0,
    },
}

# The audio settings. A change here gives each clip a new file name.
AUDIO = {
    "format": "mp3",
    "sample_rate": 24000,
    "bitrate": "48k",
    # The limit for the true peak, in dBTP.
    "true_peak": -1.5,
    # The silence before and after the speech, in milliseconds.
    "head_ms": 20,
    "tail_ms": 100,
}

# The safety threshold of a request, for all categories. The value "default" sends no safety
# settings. With "default", the voice changed a strong word into a milder sound in some test clips.
SAFETY_THRESHOLD = "OFF"
SAFETY_CATEGORIES = (
    "HARM_CATEGORY_HARASSMENT",
    "HARM_CATEGORY_HATE_SPEECH",
    "HARM_CATEGORY_SEXUALLY_EXPLICIT",
    "HARM_CATEGORY_DANGEROUS_CONTENT",
)

# The limits for the checks of a clip.
WINDOW_MS = 20                # The length of one analysis window.
SILENCE_DB = -45.0            # A window below this level is silence, in dBFS.
CUT_OFF_DB = -36.0            # Audio that ends above this level is cut off, in dBFS.
CUT_OFF_MS = 10               # The length of the end of the audio that the cut-off check uses.
MIN_CHARS_PER_SECOND = 4.0    # Speech that is slower than this is not sane.
MAX_CHARS_PER_SECOND = 32.0   # Speech that is faster than this is not sane.
PAUSE_TAG_SECONDS = 3.0       # The time that one inline tag can add.
LOUDNESS_TOLERANCE = 1.0      # The permitted difference from the loudness target, in LU.
LOUDNESS_STEP = 0.2           # The encoder corrects a larger difference from the target, in LU.
PEAK_TOLERANCE = 1.0          # The permitted true peak above the limit, in dB.
LIMITER_MARGIN = 1.5          # The limiter keeps the sample peaks this far below the limit, in dB.
MEASURE_MIN_SECONDS = 5.0     # A shorter clip is repeated for the loudness measurement.

# The estimates of the cost of a call, made before the call.
ESTIMATE_CHARS_PER_SECOND = 10.0
ESTIMATE_CHARS_PER_TOKEN = 3.0
ESTIMATE_EXTRA_INPUT_TOKENS = 30

ID_PATTERN = re.compile(r"[a-z0-9][a-z0-9._-]*\Z")
TAG_PATTERN = re.compile(r"<[^<>]*>")
HASH_FILE_PATTERN = re.compile(r"[0-9a-f]{16}\.mp3\Z")
LINE_KEYS = {"id", "role", "text", "say", "style", "voice"}
MP3_SIGNATURES = (b"ID3", b"\xff\xfb", b"\xff\xfa", b"\xff\xf3", b"\xff\xf2", b"\xff\xe3", b"\xff\xe2")


class StopRun(Exception):
    """Stops the run. The clips that are complete stay, and a later run continues."""


class BudgetError(StopRun):
    """The next call could make the total cost more than the budget."""


class ClipError(Exception):
    """A clip failed. The run continues with the next line."""


class Blocked(Exception):
    """The API gave no audio for a line because of its content."""

    def __init__(self, reason, detail):
        super().__init__(reason)
        self.reason = reason
        self.detail = detail


def write_json(path, data):
    """Writes a JSON file in one step, as ASCII text."""
    path = Path(path)
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_text(json.dumps(data, indent=2, ensure_ascii=True) + "\n", encoding="ascii", newline="\n")
    os.replace(temporary, path)


# ----- The cost ledger -----


def cost_usd(input_tokens, output_tokens):
    """Returns the cost of a call in US dollars, at the higher published prices."""
    return (input_tokens * USD_PER_MILLION_TEXT_INPUT + output_tokens * USD_PER_MILLION_AUDIO_OUTPUT) / 1e6


class Ledger:
    """The record of the cost of all API calls. The file is the single record of the spend."""

    def __init__(self, path, budget):
        self.path = Path(path)
        self.budget = budget
        if self.path.exists():
            self.data = json.loads(self.path.read_text(encoding="ascii"))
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
        self.start_total = self.total()

    def total(self):
        """Returns the total cost. A call without a response counts with its maximum cost."""
        return sum(call["cost_usd"] for call in self.data["calls"])

    def save(self):
        self.data["total_usd"] = round(self.total(), 6)
        write_json(self.path, self.data)

    def open_call(self, label, maximum):
        """Records a call before the script makes it. Refuses the call when the budget is too small."""
        total = self.total()
        if total + maximum > self.budget:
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

    def close_call(self, call, http_status, usage, audio_seconds):
        """Replaces the maximum cost of a call with the cost from the token counts of the response."""
        usage = usage or {}
        input_tokens = int(usage.get("promptTokenCount") or 0)
        total_tokens = int(usage.get("totalTokenCount") or 0)
        # All tokens that are not input tokens count as audio output, which is the higher price.
        output_tokens = max(int(usage.get("candidatesTokenCount") or 0), total_tokens - input_tokens)
        # A response with audio and without token counts costs the tokens of its duration.
        duration_tokens = math.ceil(audio_seconds * AUDIO_TOKENS_PER_SECOND)
        call.update(
            state="done",
            http=http_status,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            audio_seconds=round(audio_seconds, 3),
            cost_usd=round(cost_usd(input_tokens, max(output_tokens, duration_tokens)), 8),
        )
        self.save()


def spoken_length(spoken):
    """Returns the number of characters that the voice speaks. A digit counts as a short word."""
    words = TAG_PATTERN.sub(" ", spoken)
    return sum(4 if char.isdigit() else 1 for char in words if char.isalnum())


def duration_limits(spoken):
    """Returns the shortest and the longest sane duration of the speech, in seconds."""
    chars = spoken_length(spoken)
    tags = len(TAG_PATTERN.findall(spoken))
    return chars / MAX_CHARS_PER_SECOND, chars / MIN_CHARS_PER_SECOND + 1.5 + PAUSE_TAG_SECONDS * tags


def output_token_limit(spoken):
    """Returns the maximum number of output tokens for a line. The API stops the audio there."""
    return math.ceil((duration_limits(spoken)[1] + 1.0) * AUDIO_TOKENS_PER_SECOND)


def estimate_call(spoken, style):
    """Returns the expected cost and the maximum cost of one call, and the expected seconds."""
    seconds = spoken_length(spoken) / ESTIMATE_CHARS_PER_SECOND + 0.5
    input_tokens = (len(spoken) + len(style or "")) / ESTIMATE_CHARS_PER_TOKEN + ESTIMATE_EXTRA_INPUT_TOKENS
    expected = cost_usd(input_tokens, seconds * AUDIO_TOKENS_PER_SECOND)
    return expected, cost_usd(input_tokens, output_token_limit(spoken)), seconds


# ----- The API call -----


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """Refuses each redirect, because a redirect could send the API key to a different host."""

    def redirect_request(self, *args, **kwargs):
        return None


def post_json(url, body, key, timeout=180):
    """Sends a JSON body to the API. Returns the HTTP status, the headers and the JSON response."""
    address = urllib.parse.urlsplit(url)
    if address.scheme != "https" or address.hostname != API_HOST:
        raise ValueError("The API key must go only to the Gemini API host.")
    request = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        method="POST",
        headers={"Content-Type": "application/json", "x-goog-api-key": key},
    )
    opener = urllib.request.build_opener(NoRedirect)
    try:
        with opener.open(request, timeout=timeout) as response:
            status, headers, data = response.status, dict(response.headers.items()), response.read()
    except urllib.error.HTTPError as error:
        status, headers, data = error.code, dict(error.headers.items()), error.read()
    # A response must not bring the key into a message or into the report.
    data = data.replace(key.encode("utf-8"), b"[key]") if key else data
    try:
        payload = json.loads(data.decode("utf-8"))
    except ValueError:
        payload = {"error": {"code": status, "message": data[:300].decode("utf-8", "replace")}}
    if not isinstance(payload, dict):
        payload = {"error": {"code": status, "message": "The response is not a JSON object."}}
    return status, headers, payload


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
    """Returns the MIME type and the bytes of the audio in a response, or None."""
    for candidate in payload.get("candidates") or []:
        for part in (candidate.get("content") or {}).get("parts") or []:
            inline = part.get("inlineData") or part.get("inline_data")
            if inline and inline.get("data"):
                return inline.get("mimeType") or inline.get("mime_type") or "", base64.b64decode(inline["data"])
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


def error_text(payload):
    """Returns a short text for the error in a response."""
    error = payload.get("error") or {}
    return f"{error.get('status', '')} {error.get('message', '')}".strip()[:300]


def retry_delay(payload, headers):
    """Returns the delay in seconds that a response requests, or None."""
    for name, value in headers.items():
        if name.lower() == "retry-after" and value.strip().isdigit():
            return float(value)
    for detail in (payload.get("error") or {}).get("details") or []:
        match = re.fullmatch(r"([0-9.]+)s", str(detail.get("retryDelay", "")))
        if match:
            return float(match.group(1))
    return None


def is_daily_limit(payload):
    """Returns True when a 429 response reports a limit for each day."""
    error = payload.get("error") or {}
    text = json.dumps([error.get("message"), error.get("details")]).lower()
    return "perday" in re.sub(r"[\s_-]", "", text)


def call_api(ledger, key, label, spoken, voice, style, safety=None, retries=6):
    """Makes one TTS call. Returns the HTTP status, the headers and the response.

    The function waits and tries again after a 429 response and after a server error. Each try is
    one entry in the ledger. The token limit of the request sets the maximum cost of the try.
    """
    _, maximum, _ = estimate_call(spoken, style)
    body = request_body(spoken, voice, style, safety, output_token_limit(spoken))
    tries = 0
    while True:
        call = ledger.open_call(label, maximum)
        try:
            status, headers, payload = post_json(API_URL, body, key)
        except (OSError, http.client.HTTPException) as error:
            # The request possibly got to the API. Thus its maximum cost stays in the ledger.
            call.update(state="no response", error=type(error).__name__)
            ledger.save()
            status, headers, payload = 0, {}, {"error": {"message": f"no response, {type(error).__name__}"}}
        else:
            ledger.close_call(call, status, payload.get("usageMetadata"), audio_seconds(payload))
        if status in (401, 403):
            raise StopRun(f"The API refused the key: HTTP {status}, {error_text(payload)}")
        if status not in (0, 408, 429, 500, 502, 503, 504):
            return status, headers, payload
        if status == 429 and is_daily_limit(payload):
            raise StopRun("The API reports that the daily limit is used: " + error_text(payload))
        tries += 1
        if tries > retries:
            raise StopRun(f"The API did not accept the call after {tries} tries: HTTP {status}, {error_text(payload)}")
        delay = min(120.0, max(retry_delay(payload, headers) or 0.0, 2.0 ** tries)) + random.uniform(0.0, 1.0)
        print(f"  HTTP {status}. The script waits {delay:.0f} s and tries again.")
        time.sleep(delay)


def audio_seconds(payload):
    """Returns the duration of the audio in a response, in seconds."""
    audio = find_audio(payload)
    if audio is None:
        return 0.0
    try:
        return len(samples_from_audio(*audio)) / AUDIO["sample_rate"]
    except ClipError:
        # The audio has an unknown format. Count each two bytes as one sample.
        return len(audio[1]) / (2 * AUDIO["sample_rate"])


def block_reason(status, payload):
    """Returns the reason and the detail when a response has no audio because of its content."""
    feedback = payload.get("promptFeedback") or {}
    if feedback.get("blockReason"):
        return f"prompt:{feedback['blockReason']}", feedback
    if status != 200:
        return None
    candidates = payload.get("candidates") or []
    if candidates:
        candidate = {key: value for key, value in candidates[0].items() if key != "content"}
        return f"candidate:{candidate.get('finishReason', 'NO_AUDIO')}", candidate
    return "response:NO_CANDIDATE", without_audio(payload)


# ----- The audio -----


def samples_from_audio(mime, data):
    """Returns the samples of the audio in a response, as 16-bit mono PCM.

    The audio is a WAV file or raw PCM. The RIFF header shows which one it is. A WAV file from the
    API has a C2PA chunk after the data chunk. Thus the function reads the chunks one by one.
    """
    if data[:4] == b"RIFF" and data[8:12] == b"WAVE":
        position, fmt, pcm = 12, None, None
        while position + 8 <= len(data):
            name = data[position:position + 4]
            size = int.from_bytes(data[position + 4:position + 8], "little")
            start = position + 8
            if name == b"fmt ":
                fmt = data[start:start + size]
            elif name == b"data":
                # A stream writer can leave the size at 0 or at the maximum.
                pcm = data[start:] if size in (0, 0xFFFFFFFF) or start + size > len(data) else data[start:start + size]
                break
            position = start + size + (size & 1)
        if fmt is None or len(fmt) < 16 or pcm is None:
            raise ClipError("The WAV file has no fmt chunk or no data chunk.")
        kind = int.from_bytes(fmt[0:2], "little")
        channels = int.from_bytes(fmt[2:4], "little")
        rate = int.from_bytes(fmt[4:8], "little")
        bits = int.from_bytes(fmt[14:16], "little")
        if kind not in (1, 0xFFFE) or bits != 16 or channels != 1:
            raise ClipError(f"Unexpected WAV format: kind {kind}, {channels} channels, {bits} bits.")
    else:
        if "l16" not in mime.lower() and "pcm" not in mime.lower():
            raise ClipError(f"Unexpected audio type: {mime!r}.")
        match = re.search(r"rate=(\d+)", mime)
        rate = int(match.group(1)) if match else AUDIO["sample_rate"]
        pcm = data
    if rate != AUDIO["sample_rate"]:
        raise ClipError(f"Unexpected sample rate: {rate}.")
    return numpy.frombuffer(pcm[:len(pcm) - len(pcm) % 2], dtype="<i2")


def window_levels(samples):
    """Returns the level of each analysis window in dBFS."""
    size = AUDIO["sample_rate"] * WINDOW_MS // 1000
    count = len(samples) // size
    if count == 0:
        return numpy.zeros(0)
    windows = samples[:count * size].astype(numpy.float64).reshape(count, size) / 32768.0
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
        return [f"the speech is too short: {seconds:.2f} s for {chars} characters"]
    if seconds > longest:
        return [f"the speech is too long: {seconds:.2f} s for {chars} characters"]
    return []


def check_raw(samples, spoken, finish_reason):
    """Returns the findings for the audio of a response. An empty list means the audio is good."""
    findings = []
    if finish_reason not in (None, "STOP"):
        findings.append(f"the finish reason is {finish_reason}")
    findings += check_speech(samples, spoken)
    # Good audio ends quietly. Audio that the API cut off can end in the middle of a sound.
    end = samples[-(AUDIO["sample_rate"] * CUT_OFF_MS // 1000):].astype(numpy.float64) / 32768.0
    level = 20.0 * math.log10(max(float(numpy.sqrt((end ** 2).mean())), 1e-9)) if len(end) else 0.0
    if level > CUT_OFF_DB:
        findings.append(f"the audio ends at {level:.0f} dBFS, thus the clip is cut off")
    return findings


def trim(samples):
    """Returns the speech with a fixed silence before and after it, and with short fades."""
    rate = AUDIO["sample_rate"]
    start, end = speech_range(samples)
    clip = samples[start:end].astype(numpy.float64)
    fade_in, fade_out = min(len(clip), rate * 3 // 1000), min(len(clip), rate * 15 // 1000)
    clip[:fade_in] *= numpy.linspace(0.0, 1.0, fade_in)
    clip[len(clip) - fade_out:] *= numpy.linspace(1.0, 0.0, fade_out)
    head = numpy.zeros(rate * AUDIO["head_ms"] // 1000)
    tail = numpy.zeros(rate * AUDIO["tail_ms"] // 1000)
    return numpy.round(numpy.concatenate((head, clip, tail))).astype("<i2")


_FFMPEG = None


def ffmpeg():
    """Returns the path of the ffmpeg program. Checks that it has the MP3 encoder and the filters."""
    global _FFMPEG
    if _FFMPEG is None:
        exe = imageio_ffmpeg.get_ffmpeg_exe()
        encoders = subprocess.run([exe, "-hide_banner", "-encoders"], capture_output=True, text=True).stdout
        filters = subprocess.run([exe, "-hide_banner", "-filters"], capture_output=True, text=True).stdout
        for name, listing in (("libmp3lame", encoders), ("loudnorm", filters), ("alimiter", filters)):
            if not re.search(rf"\s{name}\s", listing):
                sys.exit(f"The ffmpeg program has no {name}.")
        _FFMPEG = exe
    return _FFMPEG


def run_ffmpeg(arguments, samples=None):
    """Runs ffmpeg with samples as its input. Returns the output bytes and the log text."""
    command = [ffmpeg(), "-hide_banner", "-nostdin", "-nostats", "-y"]
    pcm = None
    if samples is not None:
        command += ["-f", "s16le", "-ar", str(AUDIO["sample_rate"]), "-ac", "1", "-i", "pipe:0"]
        pcm = samples.astype("<i2").tobytes()
    result = subprocess.run(command + arguments, input=pcm, capture_output=True)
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
    """Returns the samples of an MP3 file."""
    output, _ = run_ffmpeg(["-i", str(path), "-f", "s16le", "-ar", str(AUDIO["sample_rate"]), "-ac", "1", "pipe:1"])
    return numpy.frombuffer(output[:len(output) - len(output) % 2], dtype="<i2")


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
    for _ in range(4):
        limited = limited or peak + gain > AUDIO["true_peak"]
        filters = [f"volume={gain:.2f}dB"]
        if limited:
            # The limiter operates on sample peaks, which are lower than the true peaks.
            filters.append(f"alimiter=limit={10.0 ** (ceiling / 20.0):.4f}:attack=5:release=50:level=disabled")
        run_ffmpeg(
            ["-af", ",".join(filters), "-ar", str(AUDIO["sample_rate"]), "-ac", "1", "-c:a", "libmp3lame",
             "-b:a", AUDIO["bitrate"], "-map_metadata", "-1", "-id3v2_version", "0", "-write_id3v1", "0",
             "-fflags", "+bitexact", "-f", "mp3", str(path)],
            samples,
        )
        out_loudness, out_peak = measure(decode_mp3(path), target)
        if out_peak > AUDIO["true_peak"] + PEAK_TOLERANCE:
            ceiling -= out_peak - AUDIO["true_peak"]
            limited = True
        elif abs(target - out_loudness) > LOUDNESS_STEP:
            gain += target - out_loudness
        else:
            break
    return {"in_lufs": loudness, "in_peak": peak, "gain_db": gain, "limited": limited}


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


def load_jobs(path, options):
    """Reads the lines file. Returns one job for each line."""
    lines = json.loads(Path(path).read_text(encoding="utf-8"))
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
        }
        speech = {
            "model": MODEL,
            "text": job["spoken"],
            "voice": job["voice"],
            "style": job["style"],
            "safety": options.safety,
        }
        # The hash of the speech names the audio of a response in the local cache.
        job["speech_hash"] = short_hash(speech)
        job["hash"] = short_hash({**speech, "audio": AUDIO, "lufs": job["lufs"]})
        job["file"] = (job["id"] if options.name_by_id else job["hash"]) + ".mp3"
        jobs.append(job)
    return jobs


class Output:
    """The output folder: the MP3 files, the manifest and the report."""

    def __init__(self, folder):
        self.folder = Path(folder)
        self.manifest_path = self.folder / "manifest.json"
        self.report_path = self.folder / "report.json"
        manifest = self.load(self.manifest_path)
        report = self.load(self.report_path)
        # The key of each record is the id of the line.
        self.clips = {clip["id"]: clip for clip in manifest.get("clips", [])}
        self.blocked = {item["id"]: item for item in report.get("blocked", [])}
        self.failed = {item["id"]: item for item in report.get("failed", [])}

    @staticmethod
    def load(path):
        return json.loads(path.read_text(encoding="ascii")) if path.exists() else {}

    def save(self, jobs):
        """Writes the manifest and the report for the given jobs, in the sequence of the lines."""
        self.folder.mkdir(parents=True, exist_ok=True)
        order = [job["id"] for job in jobs]
        write_json(self.manifest_path, {
            "version": 1,
            "model": MODEL,
            "clips": [self.clips[name] for name in order if name in self.clips],
        })
        write_json(self.report_path, {
            "version": 1,
            "blocked": [self.blocked[name] for name in order if name in self.blocked],
            "failed": [self.failed[name] for name in order if name in self.failed],
        })

    def good_clip(self, job):
        """Returns the manifest record of a job when the record and the file agree with the job."""
        clip = self.clips.get(job["id"])
        if clip and clip.get("hash") == job["hash"] and clip.get("file") == job["file"]:
            return clip if (self.folder / job["file"]).is_file() else None
        return None

    def is_blocked(self, job):
        """Returns True when the report lists the job as blocked, with its current hash."""
        return self.blocked.get(job["id"], {}).get("hash") == job["hash"]

    def unused_files(self):
        """Returns the MP3 files with a hash name that the manifest does not use."""
        used = {clip["file"] for clip in self.clips.values()}
        return sorted(
            path for path in self.folder.glob("*.mp3")
            if HASH_FILE_PATTERN.match(path.name) and path.name not in used
        )


def report_record(job, reason, detail=None):
    record = {"id": job["id"], "hash": job["hash"], "role": job["role"], "text": job["text"], "reason": reason}
    if detail:
        record["detail"] = detail
    return record


def generate(job, output, ledger, key, cache, options):
    """Makes the MP3 file of one job. Returns the facts of the result.

    The audio of a response has a random part. Thus the function tries again when a check fails.
    """
    cache_file = cache / f"{job['speech_hash']}.wav"
    blocked = None
    findings = ["no try"]
    for attempt in range(1, options.attempts + 1):
        finish_reason = None
        if cache_file.exists():
            mime, data = "audio/wav", cache_file.read_bytes()
        else:
            status, _, payload = call_api(ledger, key, job["id"], job["spoken"], job["voice"], job["style"],
                                          options.safety, options.retries)
            audio = find_audio(payload)
            if audio is None:
                blocked = block_reason(status, payload)
                if blocked is None:
                    raise ClipError(f"HTTP {status}: {error_text(payload)}")
                print(f"  try {attempt}: no audio, {blocked[0]}")
                continue
            mime, data = audio
            finish_reason = payload["candidates"][0].get("finishReason")
        blocked = None
        samples = samples_from_audio(mime, data)
        findings = check_raw(samples, job["spoken"], finish_reason)
        if findings:
            cache_file.unlink(missing_ok=True)
            print(f"  try {attempt}: " + "; ".join(findings))
            continue
        if not cache_file.exists():
            cache.mkdir(parents=True, exist_ok=True)
            cache_file.write_bytes(data)
        output.folder.mkdir(parents=True, exist_ok=True)
        path = output.folder / job["file"]
        facts = encode(trim(samples), job["lufs"], path)
        findings, result = check_mp3(path, job["spoken"], job["lufs"])
        if findings:
            path.unlink(missing_ok=True)
            raise ClipError("; ".join(findings))
        return {**facts, **result}
    if blocked:
        raise Blocked(*blocked)
    raise ClipError("; ".join(findings))


def run_generate(jobs, output, options):
    """Generates the clips that are missing. Returns the exit code."""
    key = os.environ.get("GEMINI_API_KEY", "")
    ledger = Ledger(options.ledger, options.budget)
    cache = ROOT / ".tts-cache"
    made = reused = 0
    code = 0
    try:
        for number, job in enumerate(jobs, 1):
            clip = output.good_clip(job)
            if clip:
                # The caption can change while the spoken words stay the same.
                clip.update(role=job["role"], text=job["text"])
                reused += 1
                continue
            if output.is_blocked(job) and not options.retry_blocked:
                continue
            if options.limit is not None and made >= options.limit:
                raise StopRun(f"The limit of {options.limit} new clips stops the run.")
            if not key and not (cache / f"{job['speech_hash']}.wav").exists():
                raise StopRun("The environment variable GEMINI_API_KEY is not set.")
            print(f"[{number}/{len(jobs)}] {job['id']} ({job['role']}, {job['voice']})")
            for records in (output.clips, output.blocked, output.failed):
                records.pop(job["id"], None)
            try:
                facts = generate(job, output, ledger, key, cache, options)
            except Blocked as blocked:
                output.blocked[job["id"]] = report_record(job, blocked.reason, blocked.detail)
                print(f"  blocked: {blocked.reason}")
            except ClipError as error:
                output.failed[job["id"]] = report_record(job, str(error))
                print(f"  failed: {error}")
                code = 1
            else:
                clip = {"id": job["id"], "file": job["file"], "role": job["role"], "ms": facts["ms"],
                        "text": job["text"], "hash": job["hash"]}
                output.clips[job["id"]] = clip
                made += 1
                print(f"  {facts['ms']} ms, {facts['bytes']} bytes, {facts['in_lufs']:.1f} -> {facts['lufs']:.1f} LUFS, "
                      f"peak {facts['peak']:.1f} dBTP" + (", limiter" if facts["limited"] else ""))
            output.save(jobs)
            if options.rpm:
                time.sleep(60.0 / options.rpm)
    except StopRun as stop:
        print(f"STOP: {stop}")
        code = 2
    output.save(jobs)
    unused = output.unused_files()
    if unused and options.prune:
        for path in unused:
            path.unlink()
        print(f"Deleted {len(unused)} MP3 files that the manifest does not use.")
    elif unused:
        print(f"The manifest does not use {len(unused)} MP3 files in the folder. Use --prune to delete them.")
    ids = {job["id"] for job in jobs}
    print(f"Clips: {made} new, {reused} unchanged, {len(ids & set(output.blocked))} blocked, "
          f"{len(ids & set(output.failed))} failed, {len(jobs)} lines.")
    print(f"Spend of this run: {ledger.total() - ledger.start_total:.4f} USD. "
          f"Total spend in the ledger: {ledger.total():.4f} USD of {ledger.budget:.2f} USD.")
    return code


def run_dry(jobs, output, options):
    """Prints the estimated cost of the clips that are missing. Makes no call."""
    ledger = Ledger(options.ledger, options.budget)
    expected = maximum = seconds = 0.0
    count = 0
    for job in jobs:
        if output.good_clip(job) or (output.is_blocked(job) and not options.retry_blocked):
            continue
        job_expected, job_maximum, job_seconds = estimate_call(job["spoken"], job["style"])
        expected += job_expected
        maximum += job_maximum
        seconds += job_seconds
        count += 1
    print(f"Lines: {len(jobs)}. Clips to generate: {count}.")
    print(f"Estimate: {seconds:.0f} s of audio, {expected:.4f} USD at the higher published prices.")
    print(f"Maximum, when each call uses its full token limit: {maximum:.4f} USD.")
    print(f"Total spend in the ledger: {ledger.total():.4f} USD of {ledger.budget:.2f} USD.")
    if ledger.total() + expected > ledger.budget:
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
        else:
            try:
                findings, _ = check_mp3(output.folder / clip["file"], job["spoken"], job["lufs"], clip.get("ms"))
            except ClipError as error:
                findings = [str(error)]
            if clip.get("text") != job["text"] or clip.get("role") != job["role"]:
                findings.append("the manifest has a different text or role")
        for finding in findings:
            print(f"{job['id']}: {finding}")
        bad += bool(findings)
    print(f"Checked {len(jobs)} lines: {len(jobs) - bad - blocked} good clips, {blocked} blocked, {bad} with findings.")
    return 1 if bad else 0


def main():
    parser = argparse.ArgumentParser(description="Generate the voice clips of the game with Gemini TTS.")
    parser.add_argument("lines", help="the JSON file with the lines")
    parser.add_argument("--out", default=str(ROOT / "site" / "audio"), help="the output folder")
    parser.add_argument("--budget", type=float, default=30.00, help="the maximum total spend in USD")
    parser.add_argument("--ledger", default=str(ROOT / ".tts-ledger.json"), help="the cost ledger file")
    parser.add_argument("--dry-run", action="store_true", help="estimate the cost and make no call")
    parser.add_argument("--check", action="store_true", help="check the clips and make no call")
    parser.add_argument("--name-by-id", action="store_true", help="name each file by the id of its line")
    parser.add_argument("--limit", type=int, help="the maximum number of new clips in this run")
    parser.add_argument("--retry-blocked", action="store_true", help="try the blocked lines again")
    parser.add_argument("--prune", action="store_true", help="delete the MP3 files that the manifest does not use")
    parser.add_argument("--attempts", type=int, default=3, help="the tries for one clip that fails a check")
    parser.add_argument("--retries", type=int, default=6, help="the tries after a 429 response or a server error")
    parser.add_argument("--rpm", type=float, default=0, help="the maximum number of clips in one minute")
    parser.add_argument("--safety", default=SAFETY_THRESHOLD, help="the safety threshold, or 'default' for none")
    options = parser.parse_args()

    # A console that cannot show a character must not stop the run.
    sys.stdout.reconfigure(errors="backslashreplace")
    jobs = load_jobs(options.lines, options)
    output = Output(options.out)
    if options.dry_run:
        return run_dry(jobs, output, options)
    if options.check:
        return run_check(jobs, output)
    return run_generate(jobs, output, options)


if __name__ == "__main__":
    sys.exit(main())
