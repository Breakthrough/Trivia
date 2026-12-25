# /// script
# requires-python = ">=3.10"
# dependencies = ["pillow>=11"]
# ///
"""Make the site images from the art originals that assets/art-brief.json lists.

Examples:
  uv run scripts/art_optimize.py            Write each output that is missing or older than its original.
  uv run scripts/art_optimize.py --all      Write all outputs again.
  uv run scripts/art_optimize.py --check    Write nothing. Report the problems and exit with code 1.

A background is a PNG original. The script writes it as a WebP file for the site.
An emblem is SVG code. The script only checks it: ASCII text, a viewBox, no script and no link.
"""

import argparse
import json
import re
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
BRIEF = ROOT / "assets" / "art-brief.json"

KEYS = {
    "background": {"id", "kind", "use", "tool", "made", "original", "output", "prompt"},
    "emblem": {"id", "kind", "use", "tool", "made", "output", "prompt"},
}
WEBP_QUALITY = 82
# An emblem must not run code or load a file from a different site.
SVG_FORBIDDEN = re.compile(r"<script|\bon[a-z]+\s*=|href\s*=\s*[\"'](?!#)", re.IGNORECASE)


def check_entry(entry):
    """Returns the problems of one entry of the brief."""
    kind = entry.get("kind")
    if kind not in KEYS:
        return [f"{entry.get('id')}: the kind must be one of {', '.join(sorted(KEYS))}"]
    if set(entry) != KEYS[kind]:
        return [f"{entry['id']}: the keys must be exactly {', '.join(sorted(KEYS[kind]))}"]
    problems = []
    if kind == "background" and not (ROOT / entry["original"]).is_file():
        problems.append(f"{entry['id']}: the original {entry['original']} does not exist")
    if kind == "emblem":
        path = ROOT / entry["output"]
        if not path.is_file():
            problems.append(f"{entry['id']}: the emblem {entry['output']} does not exist")
        else:
            data = path.read_bytes()
            if not data.isascii():
                problems.append(f"{entry['id']}: the emblem is not ASCII text")
            text = data.decode("ascii", "replace")
            if "viewBox" not in text:
                problems.append(f"{entry['id']}: the emblem has no viewBox")
            if SVG_FORBIDDEN.search(text):
                problems.append(f"{entry['id']}: the emblem has a script, an event attribute or a link")
    return problems


def is_stale(original, output):
    """Returns True when the output is missing or older than the original."""
    return not output.is_file() or output.stat().st_mtime < original.stat().st_mtime


def write_background(original, output):
    """Writes the PNG original as a WebP file and returns a line for the report."""
    output.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(original) as image:
        image.convert("RGB").save(output, "WEBP", quality=WEBP_QUALITY, method=6)
        size = f"{image.width}x{image.height}"
    return f"{output.relative_to(ROOT).as_posix()}: {size}, {output.stat().st_size} bytes (original {original.stat().st_size})"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Make the site images from the art originals.")
    parser.add_argument("--all", action="store_true", help="write all outputs again")
    parser.add_argument("--check", action="store_true", help="write nothing and report the problems")
    args = parser.parse_args()

    entries = json.loads(BRIEF.read_text(encoding="utf-8"))
    problems = [problem for entry in entries for problem in check_entry(entry)]
    ids = [entry.get("id") for entry in entries]
    problems += [f"{name}: this id is in the brief more than one time" for name in set(ids) if ids.count(name) > 1]

    if not problems:
        for entry in entries:
            if entry["kind"] != "background":
                continue
            original, output = ROOT / entry["original"], ROOT / entry["output"]
            if args.check:
                if is_stale(original, output):
                    problems.append(f"{entry['id']}: the output {entry['output']} is missing or older than its original")
            elif args.all or is_stale(original, output):
                print(write_background(original, output))

    if problems:
        sys.exit("\n".join(problems))
    print(f"Checked {len(entries)} entries of the art brief.")
