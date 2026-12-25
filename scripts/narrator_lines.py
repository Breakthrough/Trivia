"""Extract the three narrator lines for each Rapid Fire question or check the published clips."""

import argparse
import json
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
TRIVIA = ROOT / "site" / "content" / "packs" / "trivia.json"
RATINGS = {"family": "family", "mild": "cheeky", "spicy": "rated"}


def narrator_lines(items):
    """Use the minimum rating for each item so all games can share its audio."""
    if not isinstance(items, list) or not items:
        raise ValueError("Expected a nonempty list of trivia items.")
    lines = []
    seen = set()
    for index, item in enumerate(items, start=1):
        if not isinstance(item, dict) or not all(
            isinstance(item.get(field), str) and item[field].strip()
            for field in ("id", "tone", "q", "a", "fact")
        ):
            raise ValueError(f"Missing or empty fields in item {index}.")
        key = item["id"]
        if not re.fullmatch(r"tr-[0-9]{4}", key) or key in seen:
            raise ValueError(f"Invalid or duplicate item id {key!r}.")
        seen.add(key)
        if item["tone"] not in RATINGS:
            raise ValueError(f"Unknown tone for {key}.")
        rating = RATINGS[item["tone"]]
        # The host shuffles the choices. Only read the question before the reveal.
        for part in ("q", "a", "fact"):
            text = item[part]
            if part == "a":
                text = "The answer is: " + text.rstrip(".") + "."
            lines.append({"id": f"trivia.{key}.{part}.{rating}.1", "role": "narrator", "text": text})
    return lines


def check_manifest(lines, path):
    """Check the pack against the released captions and files without the TTS dependencies."""
    manifest = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(manifest, dict) or manifest.get("version") != 1 or not isinstance(manifest.get("clips"), list):
        raise ValueError("Expected a version 1 voice manifest.")
    expected = {line["id"]: line for line in lines}
    for clip in manifest["clips"]:
        if not isinstance(clip, dict) or not isinstance(clip.get("id"), str):
            raise ValueError("Each voice clip needs an id.")
        key = clip["id"]
        if key not in expected:
            raise ValueError(f"Unexpected or duplicate clip {key!r}.")
        line = expected.pop(key)
        if clip.get("role") != line["role"] or clip.get("text") != line["text"]:
            raise ValueError(f"Stale caption or role for {key}.")
        if clip.get("file") != key + ".mp3" or not (path.parent / clip["file"]).is_file():
            raise ValueError(f"Missing or incorrect file for {key}.")
        if type(clip.get("ms")) is not int or clip["ms"] <= 0:
            raise ValueError(f"Invalid duration for {key}.")
    if expected:
        raise ValueError(f"Missing {len(expected)} clips, starting with {next(iter(expected))}.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pack", type=Path, default=TRIVIA, help="the Rapid Fire JSON pack")
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--out", type=Path, help="the lines file for tts_generate.py")
    action.add_argument("--check", type=Path, help="check this manifest and its files against the pack")
    args = parser.parse_args()
    if args.out and args.pack.resolve() == args.out.resolve():
        parser.error("Use a separate output file for the voice lines.")
    try:
        lines = narrator_lines(json.loads(args.pack.read_text(encoding="utf-8")))
        if args.check:
            check_manifest(lines, args.check)
            print(f"Checked {len(lines)} narrator lines against {args.check}.")
            return
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(lines, indent=2, ensure_ascii=True) + "\n", encoding="ascii")
    except (OSError, ValueError) as error:
        parser.error(str(error))
    print(f"Wrote {len(lines)} narrator lines to {args.out}.")


if __name__ == "__main__":
    main()
