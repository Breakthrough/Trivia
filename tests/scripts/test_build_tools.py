"""Offline checks for building the site and reading flagged questions."""
import contextlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import build
import serve
import show_flags


class ServeTest(unittest.TestCase):
    def test_phone_urls_only_show_private_addresses_once(self):
        addresses = ("127.0.0.1", "192.168.1.20", "172.31.0.8", "172.32.1.1",
                     "192.168.1.20", "10.0.0.1", "192.0.2.15")
        rows = [(None, None, None, "", (ip, 0)) for ip in addresses]
        with patch.object(serve.socket, "getaddrinfo", return_value=rows):
            urls = ["http://10.0.0.1:8123/", "http://172.31.0.8:8123/", "http://192.168.1.20:8123/"]
            self.assertEqual(serve.phone_urls(8123), urls)
            self.assertEqual(serve.phone_urls(8123, hub=True), [url + "?hub=1" for url in urls])

    def test_no_network(self):
        with patch.object(serve.socket, "getaddrinfo", side_effect=OSError):
            self.assertEqual(serve.phone_urls(8000), [])


class BuildTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()
        self.site = self.root / "site"
        self.site.mkdir()
        self.page = self.site / "index.html"
        self.page.write_text('<meta name="build" content="local">', encoding="utf-8")
        self.out = self.root / "out"

    def test_empty_directory_and_rebuild(self):
        self.out.mkdir()
        first = build.build(self.site, self.out)
        self.assertIn(first, (self.out / "index.html").read_text())
        (self.site / "file.txt").write_text("New item")
        second = build.build(self.site, self.out)
        self.assertNotEqual(first, second)
        self.assertEqual(json.loads((self.out / "build.json").read_text()), {"build": second})
        self.assertEqual(second, build.build(self.site, self.out))

    def test_unknown_directory_and_source_overlap_preserved(self):
        self.out.mkdir()
        saved = self.out / "notes.txt"
        saved.write_text("Keep me")
        for name in (self.site, self.root, self.site / "build", self.out, saved):
            with self.assertRaises(ValueError):
                build.build(self.site, name)
        for text in ('{"build":"a123456789"}', "[]", "broken"):
            (self.out / "build.json").write_text(text)
            (self.out / "index.html").write_text("Unrelated site")
            with self.assertRaises(ValueError):
                build.build(self.site, self.out)
        self.assertEqual(saved.read_text(), "Keep me")
        self.assertTrue(self.page.exists())

    def test_unreadable_input_preserves_last_good_build(self):
        first = build.build(self.site, self.out)
        self.page.write_bytes(b"\xff")
        with self.assertRaises(ValueError):
            build.build(self.site, self.out)
        self.assertIn(first, (self.out / "index.html").read_text())

    def test_flag_reports_use_named_packs_and_escape_control_characters(self):
        with patch.object(show_flags, "PACKS", self.site):
            data = json.dumps({"items": [{"id": "tr-0001", "q": "Test"}]})
            (self.site / "trivia.json").write_text(data)
            self.assertEqual(show_flags.read_pack("trivia", {})["tr-0001"]["q"], "Test")
            self.assertEqual(show_flags.read_pack("bad name", {}), {})
            (self.site / "trivia.json").write_text("broken")
            err = io.StringIO()
            with contextlib.redirect_stderr(err):
                self.assertEqual(show_flags.read_pack("trivia", {}), {})
            self.assertIn("Could not read trivia", err.getvalue())
            self.assertEqual(show_flags.display("abc\n\td"), r"abc\n\td")


if __name__ == "__main__":
    unittest.main()
