"""Check that files are ASCII text or a known binary format.

Examples:
  python check_ascii.py          Check all files that git tracks.
  python check_ascii.py _site    Check all files in the given folders.

The exit code is 0 when all files are correct and 1 when there is a finding.
"""

import subprocess
import sys
from pathlib import Path


# For each binary format: the offset of the signature and the permitted signatures.
MAGIC = {
    ".jpg": (0, (b"\xff\xd8\xff",)),
    ".png": (0, (b"\x89PNG\r\n\x1a\n",)),
    ".ico": (0, (b"\0\0\1\0",)),
    ".webp": (0, (b"RIFF",)),
    ".avif": (4, (b"ftypavif", b"ftypavis")),
    ".woff2": (0, (b"wOF2",)),
    # An MP3 file starts with an ID3 tag or with the sync bytes of an audio frame.
    ".mp3": (0, (b"ID3", b"\xff\xfb", b"\xff\xfa", b"\xff\xf3", b"\xff\xf2", b"\xff\xe3", b"\xff\xe2")),
}


def check(name, data):
    """Raises ValueError when the file is not ASCII text and not a known binary format."""
    if not name.isascii():
        raise ValueError(f"Non-ASCII filename: {name!a}")
    ext = Path(name).suffix.lower()
    if ext in MAGIC:
        offset, signatures = MAGIC[ext]
        if not any(data.startswith(signature, offset) for signature in signatures):
            raise ValueError(f"Unexpected binary format: {name}")
        if ext == ".webp" and data[8:12] != b"WEBP":
            raise ValueError(f"Unexpected binary format: {name}")
    elif not data.isascii() or b"\0" in data:
        for number, line in enumerate(data.splitlines(), 1):
            if not line.isascii() or b"\0" in line:
                raise ValueError(f"{name}:{number}: expected ASCII text")


def find_files(roots):
    """Returns the tracked files, or all files in the given folders."""
    if not roots:
        paths = subprocess.check_output(["git", "ls-files", "-z"]).decode("utf-8").split("\0")
        return [Path(name) for name in paths if name]
    return [path for root in roots for path in Path(root).rglob("*") if path.is_file()]


if __name__ == "__main__":
    files = find_files(sys.argv[1:])
    if not files:
        sys.exit("No files to check.")
    for path in files:
        if path.is_symlink():
            sys.exit(f"Unexpected symlink: {path.as_posix()!a}")
        try:
            check(path.as_posix(), path.read_bytes())
        except ValueError as error:
            sys.exit(str(error))
    print(f"Checked {len(files)} files.")
