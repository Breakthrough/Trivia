"""Tests of scripts/art_optimize.py: SVG code and brief entries that the script must refuse.

Usage: python tests/scripts/test_art_optimize.py

The tests need no packages.
"""
import importlib.util
import os
import sys
import tempfile
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent.parent.parent / "scripts" / "art_optimize.py"
spec = importlib.util.spec_from_file_location("art", SCRIPT)
art = importlib.util.module_from_spec(spec)
spec.loader.exec_module(art)

NS = 'xmlns="http://www.w3.org/2000/svg"'
GIF = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"
BAD = {
    "prefixed script": f'<svg {NS} xmlns:s="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><s:script>alert(1)</s:script></svg>',
    "xhtml script src": f'<svg {NS} xmlns:h="http://www.w3.org/1999/xhtml" viewBox="0 0 64 64"><h:script src="https://evil.example/x.js"/></svg>',
    "attlist": f'<!DOCTYPE svg [<!ATTLIST svg onload CDATA "alert(1)">]><svg {NS} viewBox="0 0 64 64"/>',
    "entity script": f'<!DOCTYPE svg [<!ENTITY e "&#60;script&#62;alert(1)&#60;/script&#62;">]>\n<svg {NS} viewBox="0 0 64 64">&e;</svg>',
    "entity onload": f'<!DOCTYPE svg [<!ENTITY e "&#x3c;svg onload&#x3d;\'alert(1)\'/&#x3e;">]><svg {NS} viewBox="0 0 64 64">&e;</svg>',
    "set href": f'<svg {NS} viewBox="0 0 64 64"><a><set attributeName="href" to="https://evil.example/"/><rect width="64" height="64"/></a></svg>',
    "style import": f'<svg {NS} viewBox="0 0 64 64"><style>@import url("https://evil.example/a.css");</style></svg>',
    "fill url": f'<svg {NS} viewBox="0 0 64 64"><rect width="64" height="64" fill="url(https://example.com/p.svg#g)"/></svg>',
    "fill URL upper": f'<svg {NS} viewBox="0 0 64 64"><rect width="64" height="64" fill="URL(https://example.com/p.svg#g)"/></svg>',
    "fill url space": f'<svg {NS} viewBox="0 0 64 64"><rect width="64" height="64" fill="url( https://example.com/p.svg#g )"/></svg>',
    "fill escape": f'<svg {NS} viewBox="0 0 64 64"><rect width="64" height="64" fill="u\\72l(https://example.com/p.svg#g)"/></svg>',
    "fill image-set": f'<svg {NS} viewBox="0 0 64 64"><rect width="64" height="64" fill="image-set(&quot;https://example.com/a.png&quot; 1x)"/></svg>',
    "style attribute": f'<svg {NS} viewBox="0 0 64 64" style="background-image:url({GIF})"/>',
    "image set data": f'<svg {NS} viewBox="0 0 64 64"><image width="64" height="64"><set attributeName="href" to="{GIF}"/></image></svg>',
    "foreignObject div": f'<svg {NS} viewBox="0 0 64 64"><foreignObject width="64" height="64"><div xmlns="http://www.w3.org/1999/xhtml">HTML</div></foreignObject></svg>',
    "foreignObject iframe": f'<svg {NS} viewBox="0 0 64 64"><foreignObject width="64" height="64"><iframe xmlns="http://www.w3.org/1999/xhtml" src="https://example.com/"/></foreignObject></svg>',
    "plain script": f'<svg {NS} viewBox="0 0 64 64"><script>alert(1)</script></svg>',
    "onload": f'<svg {NS} viewBox="0 0 64 64" onload="alert(1)"/>',
    "image data": f'<svg {NS} viewBox="0 0 64 64"><image href="{GIF}" width="1" height="1"/></svg>',
    "xlink href": f'<svg {NS} xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 64 64"><use xlink:href = "https://example.com/a.svg#b"/></svg>',
    "use local": f'<svg {NS} viewBox="0 0 64 64"><use href="#a"/></svg>',
    "markdown fence": f'```svg\n<svg {NS} viewBox="0 0 64 64"/>\n```',
    "prose first": f'Here is the SVG emblem:\n<svg {NS} viewBox="0 0 64 64"/>',
    "cut off": f'<svg {NS} viewBox="0 0 64 64"><path d="M0 0L10',
    "no namespace": '<svg viewBox="0 0 64 64"><rect width="64" height="64"/></svg>',
    "viewBox in comment": f'<svg {NS}><!-- viewBox --></svg>',
    "only the word": 'viewBox',
    "viewBox three numbers": f'<svg {NS} viewBox="0 0 64"/>',
    "cdata": f'<svg {NS} viewBox="0 0 64 64"><title><![CDATA[<script>]]></title></svg>',
    "stylesheet instruction": f'<?xml-stylesheet href="https://example.com/a.css"?><svg {NS} viewBox="0 0 64 64"/>',
    "late declaration": f'<svg {NS} viewBox="0 0 64 64"><?php x ?></svg>',
    "text in g": f'<svg {NS} viewBox="0 0 64 64"><g>hello</g></svg>',
    "text after element": f'<svg {NS} viewBox="0 0 64 64"><g/>hello</svg>',
    "animate": f'<svg {NS} viewBox="0 0 64 64"><rect width="1" height="1"><animate attributeName="x" to="5"/></rect></svg>',
    "class attribute": f'<svg {NS} viewBox="0 0 64 64"><rect class="a" width="1" height="1"/></svg>',
    "bad declaration": f'<?xml bogus?><svg {NS} viewBox="0 0 64 64"/>',
    "declaration version 2": f'<?xml version="2.0"?><svg {NS} viewBox="0 0 64 64"/>',
    "declaration utf-7": f'<?xml version="1.0" encoding="UTF-7"?><svg {NS} viewBox="0 0 64 64"><title>+ADw-script+AD4-</title></svg>',
    "viewBox of zeros": f'<svg {NS} viewBox="0 0 0 0"/>',
    "viewBox negative size": f'<svg {NS} viewBox="0 0 -64 -64"/>',
    "transform with image-set": f'<svg {NS} viewBox="0 0 64 64"><g transform="image-set(&quot;https://example.com/a.png&quot; 1x)"/></svg>',
    "transform with url": f'<svg {NS} viewBox="0 0 64 64"><g transform="url(https://example.com/a.png)"/></svg>',
    "fill with prefix before rgb": f'<svg {NS} viewBox="0 0 64 64"><rect width="1" height="1" fill="x-rgb(https://example.com/a.png)"/></svg>',
    "fill rgb with a link inside": f'<svg {NS} viewBox="0 0 64 64"><rect width="1" height="1" fill="rgb(url(https://example.com/a.png))"/></svg>',
}
BAD_BYTES = {
    "utf-16 without mark": f'<svg {NS} viewBox="0 0 64 64"><script>alert(1)</script></svg>'.encode("utf-16-le"),
    "nul byte": f'<svg {NS} viewBox="0 0 64 64">'.encode() + b"\x00</svg>",
    "not ascii": f'<svg {NS} viewBox="0 0 64 64"><title>caf\u00e9</title></svg>'.encode("utf-8"),
}
GOOD = {
    "plain": f'<svg {NS} viewBox="0 0 64 64">\n  <rect width="64" height="64" rx="8" fill="#0b0f17"/>\n</svg>\n',
    "declaration first": f'<?xml version="1.0" encoding="UTF-8"?>\n<svg {NS} viewBox="0 0 64 64"><path d="M0 0L10 10z" fill="#fff"/></svg>',
    "gradient": f'<svg {NS} viewBox="0 0 64 64"><defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs><rect width="64" height="64" fill="url(#g)"/></svg>',
    "transform and rgb": f'<svg {NS} viewBox="0 0 64 64"><g transform="translate(4 4) rotate(45)"><circle cx="1" cy="1" r="1" fill="rgb(255, 193, 69)"/></g></svg>',
    "title and label": f'<svg {NS} viewBox="0 0 64 64" role="img" aria-label="Pin (map)"><title>A pin on a line</title><!-- note --><line x1="0" y1="0" x2="1" y2="1" stroke="#fff"/></svg>',
    "viewBox with commas": f'<svg {NS} viewBox="0,0,64.5,64"/>',
}

failures = []


def expect(name, condition):
    if not condition:
        failures.append(name)


for name, text in BAD.items():
    expect(f"bad svg rejected: {name}", art.check_svg(text.encode("ascii")))
for name, data in BAD_BYTES.items():
    expect(f"bad bytes rejected: {name}", art.check_svg(data))
for name, text in GOOD.items():
    problems = art.check_svg(text.encode("ascii"))
    expect(f"good svg accepted: {name} {problems}", not problems)

# The SVG files of the repository.
for path in sorted(art.ROOT.glob("site/**/*.svg")):
    problems = art.check_svg(path.read_bytes())
    expect(f"repository svg accepted: {path.name} {problems}", not problems)

# Entries of the brief.
BASE = {"id": "rapid-fire-bg", "kind": "background", "use": "u", "tool": "t", "made": "2026-12-25",
        "original": "assets/originals/rapid-fire-bg.png", "output": "site/img/bg/rapid-fire-bg.webp", "prompt": "p"}
expect("base entry accepted", not art.check_entry(BASE))
BAD_ENTRIES = {
    "output leaves the repository": {"output": "../outside.webp"},
    "output inside with dots": {"output": "site/img/../../outside.webp"},
    "output absolute posix": {"output": "/tmp/outside.webp"},
    "output absolute drive": {"output": "C:/temp/outside.webp"},
    "output backslash": {"output": "site\\img\\bg\\rapid-fire-bg.webp"},
    "output is the original": {"output": "assets/originals/rapid-fire-bg.png"},
    "output is the script": {"output": "scripts/art_optimize.py"},
    "output wrong case folder": {"output": "site/IMG/bg/rapid-fire-bg.webp"},
    "output wrong extension": {"output": "site/img/bg/rapid-fire-bg.png"},
    "output empty": {"output": ""},
    "output null": {"output": None},
    "original leaves the repository": {"original": "../outside.png"},
    "original wrong case": {"original": "assets/originals/Rapid-Fire-bg.png"},
    "original missing": {"original": "assets/originals/none.png"},
    "original number": {"original": 5},
    "kind list": {"kind": ["background"]},
    "kind unknown": {"kind": "photo"},
    "id list": {"id": ["a"]},
    "id empty": {"id": ""},
    "id upper": {"id": "Rapid"},
    "use null": {"use": None},
    "tool number": {"tool": 3},
    "prompt list": {"prompt": []},
    "made not a date": {"made": "yesterday"},
    "made not a real date": {"made": "2026-99-99"},
    "output folder name ends with a dot": {"output": "site/img/bg./rapid-fire-bg.webp"},
    "output name starts with a dot": {"output": "site/img/bg/.hidden.webp"},
    "extra key": {"extra": "x"},
}
for name, change in BAD_ENTRIES.items():
    expect(f"bad entry rejected: {name}", art.check_entry({**BASE, **change}))
expect("bad entry rejected: no id", art.check_entry({key: value for key, value in BASE.items() if key != "id"}))
expect("bad entry rejected: a string", art.check_entry("text"))
expect("bad brief rejected: an object", art.check_brief({"a": 1}))
expect("bad brief rejected: two same outputs", art.check_brief([BASE, {**BASE, "id": "other"}]))
expect("bad brief rejected: two same ids", art.check_brief([BASE, BASE]))
expect("bad brief rejected: two entries with no id give no crash", art.check_brief([{"kind": "x"}, {"kind": "x"}]))

# A failed write keeps the old file and leaves no temporary file.
with tempfile.TemporaryDirectory() as folder:
    target = Path(folder) / "out.webp"
    target.write_bytes(b"old")

    def fail(file):
        file.write(b"half")
        raise ValueError("stop")

    try:
        art.write_atomic(target, fail)
    except ValueError:
        pass
    expect("failed write keeps the old file", target.read_bytes() == b"old")
    expect("failed write leaves no temporary file", os.listdir(folder) == ["out.webp"])
    art.write_atomic(target, lambda file: file.write(b"new"))
    expect("good write replaces the file", target.read_bytes() == b"new" and os.listdir(folder) == ["out.webp"])

print("All checks passed." if not failures else f"{len(failures)} checks failed.")
for failure in failures:
    print("FAILED:", failure)
sys.exit(1 if failures else 0)
