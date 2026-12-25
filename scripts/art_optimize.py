# /// script
# requires-python = ">=3.10"
# dependencies = ["pillow>=11,<13"]
# ///
"""Make the site images from the art originals that assets/art-brief.json lists.

Examples:
  uv run scripts/art_optimize.py            Write each output that is missing or not current.
  uv run scripts/art_optimize.py --all      Write all outputs again.
  python scripts/art_optimize.py --check    Write nothing. Exit with code 1 when there is a problem.

A background is a PNG original. The script writes it as a WebP file for the site.
An emblem is SVG code from a language model. The script only checks it. An emblem can have only
the plain shapes and attributes of the lists below, so it cannot run code or load a file.

The file assets/art-lock.json records the SHA-256 of each original and of its output. Git does not
keep the times of files, so the script compares these values and not the times.

The --check mode needs no packages. The other modes need Pillow, which uv installs.
"""

import argparse
import datetime
import hashlib
import json
import os
import re
import sys
import tempfile
import xml.etree.ElementTree as ElementTree
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BRIEF = ROOT / "assets" / "art-brief.json"
LOCK = ROOT / "assets" / "art-lock.json"

# For each kind: the keys of an entry, then for each path key its folder and its file extension.
KINDS = {
    "background": (
        ("id", "kind", "use", "tool", "made", "original", "output", "prompt"),
        {"original": ("assets/originals/", ".png"), "output": ("site/img/", ".webp")},
    ),
    "emblem": (
        ("id", "kind", "use", "tool", "made", "output", "prompt"),
        {"output": ("site/img/", ".svg")},
    ),
}
ID = re.compile(r"[a-z0-9]+(-[a-z0-9]+)*")
DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
# The folders that hold only art files. Each file in them must have an entry in the brief.
ART_FOLDERS = ("assets/originals", "site/img/bg", "site/img/emblems")
# A path of the brief is relative to the repository and uses "/". It has no ".." and no drive.
# A name cannot start or end with ".", because Windows reads "bg." as "bg".
PATH = re.compile(r"[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*(/[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*)*")

WEBP_QUALITY = 82
WEBP_METHOD = 6
# A change of the settings makes all outputs not current.
# Increase the version when the conversion code changes.
SETTINGS = f"version=1 webp quality={WEBP_QUALITY} method={WEBP_METHOD}"
IMAGE_MODES = ("RGB", "RGBA", "L", "LA", "P")

SVG_NAMESPACE = "{http://www.w3.org/2000/svg}"
SVG_ELEMENTS = frozenset((
    "svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon", "title", "desc",
    "defs", "linearGradient", "radialGradient", "stop", "clipPath",
))
SVG_TEXT_ELEMENTS = frozenset(("title", "desc"))
SVG_ATTRIBUTES = frozenset((
    "id", "viewBox", "width", "height", "preserveAspectRatio", "role", "aria-hidden", "aria-label",
    "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "fx", "fy", "d", "points",
    "transform", "opacity", "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width",
    "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "stroke-dasharray",
    "stroke-dashoffset", "stroke-opacity", "clip-path", "clip-rule", "clipPathUnits", "offset",
    "stop-color", "stop-opacity", "gradientUnits", "gradientTransform", "spreadMethod",
))
# A document type, an entity, a CDATA section or a processing instruction can hide code.
SVG_MARKUP = re.compile(r"<[!?](?!--)")
# Only this XML declaration is permitted. A different encoding could hide code from the check.
SVG_DECLARATION = re.compile(r'\A<\?xml version="1\.0"( encoding="(UTF-8|utf-8|US-ASCII|us-ascii)")?\s*\?>')
# A value can have a link to a part of the same file, and a colour function. A transform can have
# only the transform functions. Thus no value can load a file.
SVG_SAFE_FUNCTION = re.compile(r"(?<![A-Za-z0-9_-])(?:url\(#[A-Za-z0-9_-]+\)|(?:rgb|rgba|hsl|hsla)\([0-9.,%/\s-]*\))")
SVG_FUNCTION_NAME = re.compile(r"([A-Za-z0-9_-]*)\s*\(")
SVG_TRANSFORM_NAMES = frozenset(("matrix", "translate", "scale", "rotate", "skewX", "skewY"))
SVG_TRANSFORMS = frozenset(("transform", "gradientTransform"))
SVG_TEXT_ATTRIBUTES = frozenset(("aria-label",))
SVG_NUMBER = r"-?[0-9]+(?:\.[0-9]+)?"
SVG_VIEW_BOX = re.compile(rf"\s*{SVG_NUMBER}[\s,]+{SVG_NUMBER}[\s,]+({SVG_NUMBER})[\s,]+({SVG_NUMBER})\s*")


def sha256(path):
    """Returns the SHA-256 of a file as hexadecimal text."""
    return hashlib.sha256(path.read_bytes()).hexdigest()


def find_exact(relative):
    """Returns True when the file exists with exactly these upper and lower case letters.

    Windows finds a file with different case letters, but the Linux computer of the workflow does not.
    """
    folder = ROOT
    for name in relative.split("/"):
        if not folder.is_dir() or name not in os.listdir(folder):
            return False
        folder = folder / name
    return folder.is_file()


def check_svg(data):
    """Returns the problems of the bytes of one SVG emblem."""
    if not data.isascii() or any(byte < 32 and byte not in (9, 10, 13) for byte in data) or 127 in data:
        return ["the emblem is not plain ASCII text"]
    text = SVG_DECLARATION.sub("", data.decode("ascii"), count=1)
    if SVG_MARKUP.search(text):
        return ["the emblem has a document type, an entity, a CDATA section or a processing instruction"]
    try:
        root = ElementTree.fromstring(text)
    except ElementTree.ParseError as error:
        return [f"the emblem is not correct XML: {error}"]
    problems = []
    if root.tag != SVG_NAMESPACE + "svg":
        problems.append("the first element of the emblem is not an svg element in the SVG namespace")
    view_box = SVG_VIEW_BOX.fullmatch(root.get("viewBox", ""))
    if not view_box or float(view_box.group(1)) <= 0 or float(view_box.group(2)) <= 0:
        problems.append("the svg element has no viewBox of four numbers with a width and a height above zero")
    for element in root.iter():
        name = element.tag[len(SVG_NAMESPACE):] if str(element.tag).startswith(SVG_NAMESPACE) else None
        if name not in SVG_ELEMENTS:
            problems.append(f"the element {element.tag} is not permitted")
            continue
        if name not in SVG_TEXT_ELEMENTS and (element.text or "").strip():
            problems.append(f"the element {name} has text")
        if element is not root and (element.tail or "").strip():
            problems.append(f"there is text after the element {name}")
        for key, value in element.attrib.items():
            if key not in SVG_ATTRIBUTES:
                problems.append(f"the attribute {key} of the element {name} is not permitted")
            elif not is_safe_value(key, value):
                problems.append(f"the attribute {key} of the element {name} has a link or a function that is not permitted")
    return problems


def is_safe_value(key, value):
    """Returns True when the value of a permitted SVG attribute can load no file."""
    if key in SVG_TEXT_ATTRIBUTES:
        return True
    if "\\" in value:
        return False
    if key in SVG_TRANSFORMS:
        return all(function in SVG_TRANSFORM_NAMES for function in SVG_FUNCTION_NAME.findall(value))
    return "(" not in SVG_SAFE_FUNCTION.sub("", value)


def is_date(text):
    """Returns True for a real date in the form 2026-12-25."""
    try:
        return bool(DATE.fullmatch(text)) and bool(datetime.date(*map(int, text.split("-"))))
    except ValueError:
        return False


def is_inside(relative, folder):
    """Returns True when the path is really in the folder. A link in the path can point elsewhere."""
    try:
        (ROOT / relative).resolve().relative_to(ROOT / folder)
        return True
    except (OSError, ValueError):
        return False


def check_entry(entry):
    """Returns the problems of one entry of the brief. It does not look at the lock file."""
    if not isinstance(entry, dict):
        return ["an entry of the brief is not an object"]
    name = entry.get("id")
    if not isinstance(name, str) or not ID.fullmatch(name):
        return [f"{name!r}: the id must have only the lower case letters a to z, digits and '-'"]
    kind = entry.get("kind")
    if not isinstance(kind, str) or kind not in KINDS:
        return [f"{name}: the kind must be one of {', '.join(sorted(KINDS))}"]
    keys, paths = KINDS[kind]
    if set(entry) != set(keys):
        return [f"{name}: the keys must be exactly {', '.join(keys)}"]
    if not all(isinstance(entry[key], str) and entry[key].strip() for key in keys):
        return [f"{name}: each value must be a text that is not empty"]
    if not is_date(entry["made"]):
        return [f"{name}: the value of made must be a date such as 2026-12-25"]
    problems = []
    for key, (folder, extension) in paths.items():
        path = entry[key]
        if not PATH.fullmatch(path) or not path.startswith(folder) or not path.endswith(extension) or not is_inside(path, folder):
            problems.append(f"{name}: the {key} must be a path in {folder} that ends with {extension}")
        elif (key == "original" or kind == "emblem") and not find_exact(path):
            problems.append(f"{name}: the file {path} does not exist with exactly this name")
    if kind == "emblem" and not problems:
        problems += [f"{name}: {problem}" for problem in check_svg((ROOT / entry["output"]).read_bytes())]
    return problems


def check_brief(entries):
    """Returns the problems of the brief as a whole."""
    if not isinstance(entries, list):
        return ["the brief must be a list of entries"]
    problems = [problem for entry in entries for problem in check_entry(entry)]
    for key in ("id", "output", "original"):
        values = [entry[key].lower() for entry in entries if isinstance(entry, dict) and isinstance(entry.get(key), str)]
        problems += [f"{value}: more than one entry has this {key}" for value in sorted(set(values)) if values.count(value) > 1]
    return problems


def check_files(entries):
    """Returns the problems of the files that the brief does not list. The entries must be correct."""
    listed = {entry[key] for entry in entries for key in ("original", "output") if key in entry}
    problems = []
    # An SVG file of the site that is not an emblem, such as the icon, gets the same check.
    for path in sorted(ROOT.glob("site/**/*")):
        relative = path.relative_to(ROOT).as_posix()
        if path.is_file() and path.suffix.lower() == ".svg" and relative not in listed:
            problems += [f"{relative}: {problem}" for problem in check_svg(path.read_bytes())]
    for folder in ART_FOLDERS:
        for path in sorted((ROOT / folder).glob("*")):
            relative = path.relative_to(ROOT).as_posix()
            if relative not in listed:
                problems.append(f"{relative}: the brief has no entry for this file")
    return problems


def is_current(entry, lock):
    """Returns True when the output of a background agrees with its original and with the lock."""
    record = lock.get(entry["output"])
    return (isinstance(record, dict) and record.get("settings") == SETTINGS
            and find_exact(entry["output"])
            and record.get("original") == sha256(ROOT / entry["original"])
            and record.get("output") == sha256(ROOT / entry["output"]))


def write_atomic(path, write):
    """Calls write(file) on a temporary file, then moves that file to the path.

    A failure leaves the file at the path as it was.
    """
    path.parent.mkdir(parents=True, exist_ok=True)
    handle = tempfile.NamedTemporaryFile(dir=path.parent, prefix=path.name + ".", suffix=".tmp", delete=False)
    try:
        with handle:
            write(handle)
        os.chmod(handle.name, 0o644)  # A temporary file is private. The result is a normal file.
        os.replace(handle.name, path)
    finally:
        if os.path.exists(handle.name):
            os.remove(handle.name)


def write_background(entry):
    """Writes the PNG original of a background as a WebP file. Returns the record for the lock."""
    try:
        from PIL import Image  # The --check mode must work without this package.
    except ImportError:
        raise ValueError("an output is not current, and the package Pillow is necessary to write it. Use uv run.") from None

    original, output = ROOT / entry["original"], ROOT / entry["output"]
    with Image.open(original) as image:
        if image.format != "PNG" or image.mode not in IMAGE_MODES:
            raise ValueError("the original must be a PNG file with 8 bits for each channel")
        # A picture with transparent parts keeps them.
        has_alpha = image.mode in ("RGBA", "LA") or "transparency" in image.info
        picture = image.convert("RGBA" if has_alpha else "RGB")
        options = {"icc_profile": image.info["icc_profile"]} if image.info.get("icc_profile") else {}
        write_atomic(output, lambda file: picture.save(file, "WEBP", quality=WEBP_QUALITY, method=WEBP_METHOD, **options))
        size = f"{image.width}x{image.height}"
    print(f"{entry['output']}: {size}, {output.stat().st_size} bytes (original {original.stat().st_size})")
    return {"original": sha256(original), "output": sha256(output), "settings": SETTINGS}


def read_json(path, default):
    """Returns the JSON value of a file, or the default when the file does not exist."""
    if not path.is_file():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Make the site images from the art originals.")
    parser.add_argument("--all", action="store_true", help="write all outputs again")
    parser.add_argument("--check", action="store_true", help="write nothing and report the problems")
    args = parser.parse_args()

    try:
        entries = read_json(BRIEF, None)
        lock = read_json(LOCK, {})
    except (OSError, ValueError) as error:
        sys.exit(f"The brief or the lock file is not correct JSON: {error}")
    problems = check_brief(entries)
    if not problems:
        problems = check_files(entries)
    if not isinstance(lock, dict):
        problems.append("the lock file must be an object")
    if problems:
        sys.exit("\n".join(problems))

    backgrounds = [entry for entry in entries if entry["kind"] == "background"]
    if args.check:
        problems = [f"{entry['id']}: the output {entry['output']} is missing or not current. Run the script."
                    for entry in backgrounds if not is_current(entry, lock)]
        extra = sorted(set(lock) - {entry["output"] for entry in backgrounds})
        problems += [f"{path}: the lock file has a record that the brief does not use. Run the script." for path in extra]
        if problems:
            sys.exit("\n".join(problems))
    else:
        records = {}
        for entry in backgrounds:
            current = not args.all and is_current(entry, lock)
            try:
                records[entry["output"]] = lock[entry["output"]] if current else write_background(entry)
            except (OSError, ValueError) as error:
                sys.exit(f"{entry['id']}: {error}")
        if records != lock:
            text = json.dumps(records, indent=2, sort_keys=True) + "\n"
            write_atomic(LOCK, lambda file: file.write(text.encode("ascii")))
    print(f"Checked {len(entries)} entries of the art brief.")
