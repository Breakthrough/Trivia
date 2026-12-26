"""Show the questions that players skipped or flagged during a game.

The host screen saves the flagged questions as a JSON file. This script reads one or more of
those files and prints each flagged pack entry, so you can remove or revise it.

Examples:
  python scripts/show_flags.py flagged-questions-2026-12-31-20-15-00.json
  python scripts/show_flags.py --ids FILE [FILE ...]    Print only the pack and the id of each item.

The script needs no packages.
"""

import argparse
import json
import re
import sys
from collections import OrderedDict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PACKS = ROOT / "site" / "content" / "packs"
FILE_FORMAT = "studio-live-flags"


def read_flags(path):
    """Returns the flag entries of one saved file."""
    # "utf-8-sig" also reads a file that an editor saved with a byte order mark.
    data = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    if not isinstance(data, dict) or data.get("format") != FILE_FORMAT or not isinstance(data.get("items"), list):
        raise ValueError(f"{path}: this is not a file of flagged questions")
    if data.get("version") != 1:
        raise ValueError(f"{path}: the version {data.get('version')!r} is not known")
    return [item for item in data["items"] if isinstance(item, dict) and "pack" in item and "itemId" in item]


def read_pack(name, cache):
    """Returns the items of a pack by id. An unknown pack gives an empty result."""
    if not re.fullmatch(r"[a-z0-9-]{1,40}", name):
        return {}
    if name not in cache:
        path = PACKS / f"{name}.json"
        if not path.is_file() or path.resolve().parent != PACKS.resolve():
            return {}
        try:
            items = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(items, dict):
                items = items.get("items")
            if not isinstance(items, list):
                raise ValueError("expected an item list")
        except (OSError, ValueError) as error:
            print(f"Could not read {name}: {display(error)}", file=sys.stderr)
            items = []
        cache[name] = {item["id"]: item for item in items
                       if isinstance(item, dict) and isinstance(item.get("id"), str)}
    return cache[name]


def display(value):
    """Keep each field on one readable line, even in a shared report."""
    return json.dumps(str(value), ensure_ascii=True)[1:-1]


def group_flags(flags):
    """Returns the flags of each item, in the order of the first flag."""
    groups = OrderedDict()
    for flag in flags:
        groups.setdefault((str(flag["pack"]), str(flag["itemId"])), []).append(flag)
    return groups


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Show the questions that players skipped or flagged.")
    parser.add_argument("files", nargs="+", help="files that the host screen saved")
    parser.add_argument("--ids", action="store_true", help="print only the pack and the id of each item")
    args = parser.parse_args()

    try:
        flags = [flag for path in args.files for flag in read_flags(path)]
    except (OSError, ValueError) as error:
        sys.exit(display(error))

    packs = {}
    groups = group_flags(flags)
    for (pack, item_id), entries in groups.items():
        label = f"{display(pack)} {display(item_id)}"
        if args.ids:
            print(label)
            continue
        reasons = ", ".join(display(f"{entry.get('reason', '?')} in {entry.get('modeId', '?')} at {entry.get('at', '?')}")
                            for entry in entries)
        print(f"{label}: flagged {len(entries)} time(s): {reasons}")
        item = read_pack(pack, packs).get(item_id)
        if item is None:
            print(f"  This item is not in {PACKS.relative_to(ROOT).as_posix()}/{display(pack)}.json now.")
            print(f"  Text at the time of the flag: {entries[-1].get('text', '')!a}")
        else:
            print("  " + json.dumps(item, ensure_ascii=True, indent=2).replace("\n", "\n  "))
        print()
    if not args.ids:
        print(f"{len(groups)} flagged item(s) in {len(flags)} flag(s).")
