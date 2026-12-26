"""Offline checks using fictional IDs and synthetic metadata only."""

import contextlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import check_youtube as checker


class VideoCheckTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        network = patch.object(checker, "urlopen", side_effect=AssertionError("Unexpected network request"))
        network.start()
        self.addCleanup(network.stop)

    def export(self, name, rows):
        path = self.root / (name + ".json")
        path.write_text(json.dumps({"items": rows}), encoding="utf-8")
        return str(path)

    def cli(self, *args):
        output = io.StringIO()
        with patch.object(sys, "argv", ["check_youtube.py", *args]), contextlib.redirect_stdout(output):
            code = checker.main()
        return code, output.getvalue()

    def test_invalid_rows_stay_distinct_without_exposing_urls(self):
        url = "https://example.invalid/private?token=fictional"
        args = [url, url, "https://[invalid", "https://example.invalid/private.json",
                self.export("links", ["bad", {"videoId": url}, {"videoId": None}])]
        rows = checker.collect(args)
        self.assertEqual(len(rows), 7)
        code, output = self.cli(*args)
        self.assertEqual(code, 1)
        self.assertIn("0 OK, 7 failed, 0 unknown.", output)
        self.assertEqual(output.count("Invalid video ID"), 7)
        for text in ("https:", "fictional", "private", "example.invalid"):
            self.assertNotIn(text, output + repr(rows))

    def test_valid_ids_merge_across_playlist_and_metadata_exports(self):
        playlist = self.export("playlist", [
            {"contentDetails": {"videoId": "sample00001"}},
            {"snippet": {"resourceId": {"videoId": "sample00002"}}},
            {"videoId": "sample00003"},
        ])
        videos = self.export("metadata", [
            {"id": "sample00001", "status": {"embeddable": True}},
            {"id": "sample00002", "status": {"embeddable": True},
             "contentDetails": {"regionRestriction": {"blocked": ["CA"]}}},
        ])
        args = ["sample00001", "https://youtu.be/sample00001?t=9", playlist, videos]
        self.assertEqual(list(checker.collect(args)), ["sample00001", "sample00002", "sample00003"])
        code, output = self.cli(*args, "--region", "ca")
        self.assertEqual(code, 1)
        self.assertIn("1 OK, 1 failed, 1 unknown.", output)
        self.assertIn("Blocked in CA.", output)

    def test_invalid_region_metadata_never_passes_or_requests_a_lookup(self):
        restrictions = [None, 1, [], "CA", {}, {"allow": ["CA"]}, {"blocked": None},
                        {"allowed": None}, {"blocked": "CA"}, {"allowed": [None]},
                        {"allowed": ["CA", "invalid"]}, {"blocked": {"CA": True}}]
        records = [{"videoId": f"sample{i:05}", "embeddable": True,
                    "contentDetails": {"regionRestriction": rules}} for i, rules in enumerate(restrictions)]
        code, output = self.cli(self.export("invalid-rules", records), "--region", "CA", "--online")
        self.assertEqual(code, 2)
        self.assertIn(f"0 OK, 0 failed, {len(records)} unknown.", output)

    def test_region_lists_preserve_empty_allow_and_block_meanings(self):
        for rules, region, expected in [
            ({"allowed": []}, "CA", "fail"), ({"blocked": []}, "CA", "ok"),
            ({"allowed": ["CA"]}, "CA", "ok"), ({"allowed": ["US"]}, "CA", "fail"),
            ({"blocked": ["CA"]}, None, "unknown"), ({"allowed": ["CA"]}, ["CA"], "unknown"),
        ]:
            with self.subTest(rules=rules, region=region):
                record = {"embeddable": True, "restriction": rules}
                self.assertEqual(checker.inspect("sample00001", record, region)[0], expected)

    def test_malformed_metadata_is_unknown_and_explicit_denials_still_fail(self):
        rows = self.export("types", [
            {"id": "sample00001", "status": "bad"},
            {"videoId": "sample00002", "contentDetails": [], "embeddable": True},
            {"videoId": "sample00003", "status": {"privacyStatus": [], "embeddable": True}},
            {"videoId": "sample00004", "status": {"embeddable": "true"}},
            {"videoId": "sample00005", "status": {"embeddable": False}, "contentDetails": None},
            {"id": "sample00006", "status": {"privacyStatus": "private"}, "snippet": "bad"},
            {"videoId": "sample00007", "snippet": {"resourceId": 4}, "uploadStatus": "deleted"},
        ])
        code, output = self.cli(rows, "--online")
        self.assertEqual(code, 1)
        self.assertIn("0 OK, 3 failed, 4 unknown.", output)
        for value in (None, [], 42, "bad"):
            self.assertEqual(checker.inspect("sample00001", value, "CA")[0], "unknown")
            self.assertEqual(checker.inspect(value, {}, "CA")[0], "fail")

    def test_playlist_and_missing_metadata_remain_unknown(self):
        code, output = self.cli("PLsample12345678", "sample00001")
        self.assertEqual(code, 2)
        self.assertIn("0 OK, 0 failed, 2 unknown.", output)


if __name__ == "__main__":
    unittest.main()
