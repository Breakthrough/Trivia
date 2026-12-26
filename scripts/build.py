"""Build the site for GitHub Pages: copy site/ to _site/ and add a build id to the links.

Examples:
  python scripts/build.py          Build into _site.
  python scripts/build.py OUT      Build into the folder OUT.

GitHub Pages lets a browser keep a file for ten minutes. The build id changes when a file of
the site changes. Each link to a script, a style sheet or an image gets the build id, so a
browser does not mix the files of two builds. The script needs no packages.
"""

import hashlib
import json
import re
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "site"

# The build does not change the files in these folders. Their checksums must stay correct.
KEEP_AS_IS = ("js/vendor/",)

LINKED = r"js|css|json|svg|png|jpg|ico|webp|avif|woff2|webmanifest"
NOT_LOCAL = r"(?![a-zA-Z][a-zA-Z0-9+.-]*:|//|#)"

# A static or dynamic import of a local module: from "./a.js", import "./a.js", import("./a.js").
JS_IMPORT = re.compile(r"""(\bfrom\s*|\bimport\s*\(?\s*)(["'])(\.{1,2}/[^"'?#\s]+\.js)\2""")
# A src or href attribute with a local file.
HTML_LINK = re.compile(r"""(\b(?:src|href)\s*=\s*)(["'])""" + NOT_LOCAL + r"""([^"'?#\s]+\.(?:""" + LINKED + r"""))\2""")
# A url() value with a local file.
CSS_URL = re.compile(r"""(url\(\s*)(["']?)""" + NOT_LOCAL + r"""(?!data:)([^"')?#\s]+)\2(\s*\))""")
# The tag that tells a page which build it is.
BUILD_META = re.compile(r"""(<meta\s+name="build"\s+content=")[^"]*(")""")


def find_build_id(source):
    """Returns an id that changes when the name or the contents of a site file change."""
    digest = hashlib.sha256()
    # Windows sorts Path objects without regard to case. Match the order on Pages.
    for path in sorted(source.rglob("*"), key=lambda item: item.parts):
        if path.is_file():
            digest.update(path.relative_to(source).as_posix().encode("utf-8"))
            digest.update(b"\0")
            digest.update(path.read_bytes())
            digest.update(b"\0")
    return digest.hexdigest()[:10]


def add_build_id(text, kind, build_id):
    """Returns the text of an HTML, JS or CSS file with the build id in its local links."""
    tail = "?v=" + build_id
    if kind == ".js":
        return JS_IMPORT.sub(lambda m: m.group(1) + m.group(2) + m.group(3) + tail + m.group(2), text)
    if kind == ".css":
        return CSS_URL.sub(lambda m: m.group(1) + m.group(2) + m.group(3) + tail + m.group(2) + m.group(4), text)
    text = HTML_LINK.sub(lambda m: m.group(1) + m.group(2) + m.group(3) + tail + m.group(2), text)
    return BUILD_META.sub(lambda m: m.group(1) + build_id + m.group(2), text)


def write_text(path, text):
    """Writes the text with LF line ends on all systems."""
    with open(path, "w", encoding="utf-8", newline="\n") as file:
        file.write(text)


def output_folder(source, target):
    """Only replace an empty directory or a recognizable previous site build."""
    source = source.resolve()
    out = target.resolve()
    if target.is_symlink() or out != target.parent.resolve() / target.name:
        raise ValueError("Choose a real output directory rather than a link or junction.")
    if out == source or source in out.parents or out in source.parents:
        raise ValueError("The output folder cannot overlap the site source.")
    if not out.exists() or (out.is_dir() and not any(out.iterdir())):
        return out
    marker = out / "build.json"
    home = out / "index.html"
    if out.is_dir() and marker.is_file() and home.is_file() and not marker.is_symlink() and not home.is_symlink():
        try:
            metadata = json.loads(marker.read_text(encoding="utf-8"))
            prior = metadata.get("build") if isinstance(metadata, dict) else None
            page = home.read_text(encoding="utf-8")
            if isinstance(prior, str) and re.fullmatch("[a-f0-9]{10}", prior) and (
                    f'<meta name="build" content="{prior}"' in page):
                return out
        except (OSError, ValueError):
            pass
    raise ValueError(f"Refusing to replace {out}. Choose an empty folder or a previous STUDIO LIVE build.")


def build(source, target):
    """Prepare the entire site before replacing any previous output."""
    target = output_folder(source, target)
    build_id = find_build_id(source)
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".studio-build-", dir=target.parent) as staging:
        ready = Path(staging) / "site"
        shutil.copytree(source, ready)
        stamp(ready, build_id)
        if target.exists():
            output_folder(source, target)
            shutil.rmtree(target)
        ready.rename(target)
    return build_id


def stamp(target, build_id):
    """Rewrite local references and record the build identifier."""
    for path in sorted(target.rglob("*")):
        name = path.relative_to(target).as_posix()
        if path.is_file() and path.suffix in (".html", ".js", ".css") and not name.startswith(KEEP_AS_IS):
            text = path.read_text(encoding="utf-8")
            write_text(path, add_build_id(text, path.suffix, build_id))
    write_text(target / "build.json", json.dumps({"build": build_id}) + "\n")


if __name__ == "__main__":
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "_site"
    try:
        print(f"Built {out.resolve()} with the build id {build(SOURCE, out)}.")
    except (OSError, ValueError) as error:
        sys.exit(str(error))
