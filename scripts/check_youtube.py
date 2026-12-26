"""Inspect authorized video sets and playlist exports for embedding restrictions.

  python scripts/check_youtube.py playlist-items.json videos.json --region CA
  python scripts/check_youtube.py --online VIDEO_ID_OR_LINK ...

Works offline by default. Supply a list of links/IDs, game JSON with videoId
fields, or YouTube Data API playlistItems.list and videos.list response files.
Multiple files are joined by video ID. A playlist URL alone has no video IDs.
Use the playlist's JSON export or check it manually at /diag/youtube.html.

--online sends only unresolved video IDs to YouTube oEmbed for a preliminary
metadata check. No videos are loaded. Neither check guarantees actual playback.
Exit 0 for positive results, 1 for blocked or invalid entries, 2 for unknowns.
"""

import argparse
import json
import re
import sys
import time
from collections import Counter
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import urlopen

VIDEO = re.compile(r"[a-zA-Z0-9_-]{11}")
LIST = re.compile(r"(?:PL|OLAK5uy_)[a-zA-Z0-9_-]{4,62}")


def parse(text):
    """Return an ID from a video, a playlist URL, or a Music browse link."""
    text = text.strip()
    if VIDEO.fullmatch(text) or LIST.fullmatch(text):
        return text
    url = urlsplit(text if "://" in text else "https://" + text)
    host = re.sub(r"^(www|music|m)\.", "", url.hostname or "")
    if url.scheme not in ("http", "https"):
        return ""
    if host == "youtu.be":
        return url.path.strip("/").split("/")[0]
    if host not in ("youtube.com", "youtube-nocookie.com"):
        return ""
    query = parse_qs(url.query)
    match = re.match(r"/(?:embed|shorts|live|v|e)/([^/]+)", url.path)
    if match and match[1] != "videoseries":
        return match[1]
    if url.path.startswith("/browse/VL"):
        return url.path[10:].rstrip("/")
    return (query.get("v") or query.get("list") or [""])[0]


def entries(data, strings=True):
    """Read playlist items, video metadata and game records, ignoring unrelated text."""
    if isinstance(data, list):
        for item in data:
            yield from entries(item, strings)
    elif isinstance(data, str) and strings:
        yield parse(data), {}
    elif isinstance(data, dict):
        details = data.get("contentDetails") or {}
        resource = (data.get("snippet") or {}).get("resourceId") or {}
        video_id = data.get("videoId") or details.get("videoId") or resource.get("videoId")
        if not video_id and (data.get("kind") == "youtube#video" or "status" in data):
            video_id = data.get("id")
        if isinstance(video_id, str):
            yield video_id, data
        else:
            for key, value in data.items():
                if isinstance(value, (dict, list)):
                    yield from entries(value, key in ("videos", "videoIds", "playlist", "items"))


def collect(values):
    videos = {}
    for value in values:
        if value.lower().endswith(".json"):
            data = json.loads(Path(value).read_text(encoding="utf-8-sig"))
        else:
            data = value
        for video_id, item in entries(data):
            status = item.get("status") or {}
            restriction = (item.get("contentDetails") or {}).get("regionRestriction")
            record = videos.setdefault(video_id, {})
            if restriction:
                record["restriction"] = restriction
            for key in ("privacyStatus", "embeddable", "uploadStatus"):
                if key in status or key in item:
                    record[key] = status.get(key, item.get(key))
    return videos


def inspect(video_id, record, region):
    if LIST.fullmatch(video_id) and not VIDEO.fullmatch(video_id):
        return "unknown", "Supply a playlistItems JSON export or use /diag/youtube.html."
    if not VIDEO.fullmatch(video_id) or video_id == "videoseries":
        return "fail", "Invalid video ID or unsupported link."
    if record.get("embeddable") is False:
        return "fail", "Embedding disabled."
    if record.get("privacyStatus") == "private":
        return "fail", "Private video."
    if record.get("uploadStatus") in ("deleted", "failed", "rejected"):
        return "fail", "Video unavailable."
    rules = record.get("restriction", {})
    if rules and not region:
        return "unknown", "Region restrictions. Specify --region."
    if region in rules.get("blocked", []) or ("allowed" in rules and region not in rules["allowed"]):
        return "fail", "Blocked in " + region + "."
    if record.get("embeddable") is True:
        return "ok", "Embedding enabled in supplied metadata."
    return "unknown", "Missing embedding metadata."


def oembed(video_id, timeout):
    """Check metadata for one validated video ID, never an arbitrary address."""
    params = urlencode({"format": "json", "url": "https://www.youtube.com/watch?v=" + video_id})
    try:
        with urlopen("https://www.youtube.com/oembed?" + params, timeout=timeout) as response:
            if response.status == 200 and json.load(response).get("type") == "video":
                return "ok", "oEmbed provided video metadata."
    except HTTPError as error:
        if error.code in (400, 401, 403, 404):
            return "fail", f"Video unavailable through oEmbed (HTTP {error.code})."
        return "unknown", f"oEmbed returned HTTP {error.code}."
    except (OSError, ValueError):
        pass
    return "unknown", "No usable oEmbed response."


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("videos", nargs="+", help="video ID, video URL or JSON file")
    parser.add_argument("--online", action="store_true", help="query YouTube oEmbed for authorized IDs")
    parser.add_argument("--timeout", type=float, default=10, help="seconds per online check")
    parser.add_argument("--region", type=str.upper, help="two-letter country code for region restrictions")
    args = parser.parse_args()
    if args.region and not re.fullmatch("[A-Z]{2}", args.region):
        parser.error("--region needs a two-letter country code")
    if args.timeout <= 0:
        parser.error("--timeout must be positive")
    try:
        videos = collect(args.videos)
    except (OSError, ValueError, AttributeError, TypeError) as error:
        parser.error(f"Could not read video list: {error}")
    if not videos:
        parser.error("No video IDs found.")
    counts = Counter()
    requested = False
    for video_id, record in videos.items():
        result, message = inspect(video_id, record, args.region)
        if args.online and result == "unknown" and VIDEO.fullmatch(video_id) and (args.region or not record.get("restriction")):
            if requested:
                time.sleep(0.3)
            requested = True
            result, message = oembed(video_id, args.timeout)
        counts[result] += 1
        label = video_id if VIDEO.fullmatch(video_id) or LIST.fullmatch(video_id) else "(invalid)"
        print(f"{result.upper():7}  {label:11}  {message}", flush=True)
    print(f"{counts['ok']} OK, {counts['fail']} failed, {counts['unknown']} unknown.")
    return 1 if counts["fail"] else 2 if counts["unknown"] else 0


if __name__ == "__main__":
    sys.exit(main())
