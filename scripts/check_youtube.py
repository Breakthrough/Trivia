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
REGION = re.compile(r"[A-Z]{2}")
MISSING_EMBEDDING = ("unknown", "Missing embedding metadata.")


def parse(text):
    """Return an ID from a video, a playlist URL, or a Music browse link."""
    text = text.strip()
    if VIDEO.fullmatch(text) or LIST.fullmatch(text):
        return text
    try:
        url = urlsplit(text if "://" in text else "https://" + text)
    except ValueError:
        return ""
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


def as_dict(value):
    return value if isinstance(value, dict) else {}


def entries(data, strings=True):
    """Read playlist items, video metadata and game records, ignoring unrelated text."""
    if isinstance(data, list):
        for item in data:
            yield from entries(item, strings)
    elif isinstance(data, str) and strings:
        yield parse(data), {}
    elif isinstance(data, dict):
        details = as_dict(data.get("contentDetails"))
        resource = as_dict(as_dict(data.get("snippet")).get("resourceId"))
        video_id = data.get("videoId") or details.get("videoId") or resource.get("videoId")
        kind = data.get("kind")
        video = kind == "youtube#video" or (not kind and "status" in data and "id" in data)
        if not video_id and video:
            video_id = data.get("id")
        if video or kind == "youtube#playlistItem" or any("videoId" in obj for obj in (data, details, resource)):
            yield video_id if isinstance(video_id, str) else "", data
        else:
            for key, value in data.items():
                if isinstance(value, (dict, list)):
                    yield from entries(value, key in ("videos", "videoIds", "playlist", "items"))
    elif strings:
        yield "", {}


def valid_id(value):
    return (isinstance(value, str) and value != "videoseries"
            and bool(VIDEO.fullmatch(value) or LIST.fullmatch(value)))


def valid_restrictions(rules):
    if not isinstance(rules, dict) or not rules or rules.keys() - {"allowed", "blocked"}:
        return False
    for codes in rules.values():
        if not isinstance(codes, list):
            return False
        if any(not isinstance(code, str) or not REGION.fullmatch(code) for code in codes):
            return False
    return True


def collect(values):
    videos = {}
    invalid = 0
    for value in values:
        if isinstance(value, Path) or (
            isinstance(value, str) and "://" not in value and value.lower().endswith(".json")
        ):
            data = json.loads(Path(value).read_text(encoding="utf-8-sig"))
        else:
            data = value
        for video_id, item in entries(data):
            if not valid_id(video_id):
                # Keep failures distinct without retaining a URL or any query parameters.
                invalid += 1
                videos[f"(invalid {invalid})"] = {}
                continue
            record = videos.setdefault(video_id, {})
            if any(key in item and not isinstance(item[key], dict) for key in ("status", "contentDetails")):
                record["malformed"] = True
            status = as_dict(item.get("status"))
            details = as_dict(item.get("contentDetails"))
            if "regionRestriction" in details:
                record["restriction"] = details["regionRestriction"]
            for key in ("privacyStatus", "embeddable", "uploadStatus"):
                if key in status or key in item:
                    record[key] = status.get(key, item.get(key))
    return videos


def inspect(video_id, record, region):
    if not valid_id(video_id):
        return "fail", "Invalid video ID or unsupported link."
    if not VIDEO.fullmatch(video_id):
        return "unknown", "Supply a playlistItems JSON export or use /diag/youtube.html."
    if not isinstance(record, dict):
        return "unknown", "Invalid video metadata."
    if record.get("embeddable") is False:
        return "fail", "Embedding disabled."
    if record.get("privacyStatus") == "private":
        return "fail", "Private video."
    if record.get("uploadStatus") in ("deleted", "failed", "rejected"):
        return "fail", "Video unavailable."
    if "restriction" in record:
        rules = record["restriction"]
        if not valid_restrictions(rules):
            return "unknown", "Invalid region restriction metadata."
        if not region:
            return "unknown", "Region restrictions. Specify --region."
        if not isinstance(region, str) or not REGION.fullmatch(region):
            return "unknown", "Invalid region code."
        if region in rules.get("blocked", []) or ("allowed" in rules and region not in rules["allowed"]):
            return "fail", "Blocked in " + region + "."
    if (record.get("malformed") or ("embeddable" in record and not isinstance(record["embeddable"], bool))
            or ("privacyStatus" in record and record["privacyStatus"] not in ("public", "unlisted"))
            or ("uploadStatus" in record and record["uploadStatus"] not in ("uploaded", "processed"))):
        return "unknown", "Invalid video metadata."
    if record.get("embeddable") is True:
        return "ok", "Embedding enabled in supplied metadata."
    return MISSING_EMBEDDING


def oembed(video_id, timeout):
    """Check metadata for one validated video ID, never an arbitrary address."""
    params = urlencode({"format": "json", "url": "https://www.youtube.com/watch?v=" + video_id})
    try:
        with urlopen("https://www.youtube.com/oembed?" + params, timeout=timeout) as response:
            if response.status == 200 and as_dict(json.load(response)).get("type") == "video":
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
    if args.region and not REGION.fullmatch(args.region):
        parser.error("--region needs a two-letter country code")
    if args.timeout <= 0:
        parser.error("--timeout must be positive")
    try:
        videos = collect(args.videos)
    except (OSError, ValueError, AttributeError, TypeError):
        parser.error("Could not read video list. Check the file path and JSON format.")
    if not videos:
        parser.error("No video IDs found.")
    counts = Counter()
    requested = False
    for video_id, record in videos.items():
        result, message = inspect(video_id, record, args.region)
        # oEmbed can only fill in missing metadata, never resolve malformed restrictions.
        if args.online and (result, message) == MISSING_EMBEDDING:
            if requested:
                time.sleep(0.3)
            requested = True
            result, message = oembed(video_id, args.timeout)
        counts[result] += 1
        print(f"{result.upper():7}  {video_id:11}  {message}", flush=True)
    print(f"{counts['ok']} OK, {counts['fail']} failed, {counts['unknown']} unknown.")
    return 1 if counts["fail"] else 2 if counts["unknown"] else 0


if __name__ == "__main__":
    sys.exit(main())
