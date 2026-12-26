"""Test narrator line extraction and manifest checks without a network or a voice model."""

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from narrator_lines import check_manifest, narrator_lines


ITEM = {
    "id": "tr-0001", "tone": "family", "q": "Which planet spins on its side?",
    "a": "Uranus", "w": ["Mars", "Earth", "Jupiter"], "fact": "It has a tilt of about 98 degrees.",
}


class TestNarrator(unittest.TestCase):
    def test_three_parts(self):
        lines = narrator_lines([ITEM])
        self.assertEqual([line["text"] for line in lines], [ITEM["q"], "The answer is: Uranus.", ITEM["fact"]])
        self.assertEqual([line["id"] for line in lines],
                         [f"trivia.tr-0001.{part}.family.1" for part in ("q", "a", "fact")])
        self.assertTrue(all(line["role"] == "narrator" for line in lines))

    def test_each_item_uses_only_its_minimum_rating(self):
        for tag, rating in (("family", "family"), ("mild", "cheeky"), ("spicy", "rated")):
            lines = narrator_lines([dict(ITEM, tone=tag)])
            self.assertEqual(len(lines), 3)
            self.assertTrue(all(line["id"].endswith(f".{rating}.1") for line in lines))

    def test_bluff_reads_the_blank_and_only_reveals_the_truth_later(self):
        item = {
            "id": "bl-0030", "tone": "family", "prompt": "The last part of the name is ____.",
            "truth": "Ha! Ha!", "lies": ["Oops!"], "fact": "The name has two exclamation marks.",
        }
        question, answer, fact = narrator_lines([item], "bluff")
        self.assertEqual(question["id"], "bluff.bl-0030.q.family.1")
        self.assertEqual(question["text"], item["prompt"])
        self.assertEqual(question["say"], "The last part of the name is blank.")
        self.assertEqual(answer["text"], "The truth is: Ha! Ha!")
        self.assertEqual(fact["text"], item["fact"])
        for line in (question, answer, fact):
            self.assertIn("without a sigh, laugh or filler", line["style"])
        for prompt in ("No blank.", "____ or ____.", "_____"):
            with self.subTest(prompt=prompt), self.assertRaises(ValueError):
                narrator_lines([dict(item, prompt=prompt)], "bluff")

    def test_bad_packs(self):
        for items in ([], [ITEM, ITEM], [dict(ITEM, id="bad")], [dict(ITEM, tone="all")], [dict(ITEM, fact=" ")]):
            with self.subTest(items=items), self.assertRaises(ValueError):
                narrator_lines(items)

    def test_manifest(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "manifest.json"
            lines = narrator_lines([ITEM])
            clips = [dict(line, file=line["id"] + ".mp3", ms=1234) for line in lines]
            for clip in clips:
                (path.parent / clip["file"]).touch()

            def check(entries):
                path.write_text(json.dumps({"version": 1, "clips": entries}), encoding="utf-8")
                check_manifest(lines, path)

            check(list(reversed(clips)))
            with self.assertRaisesRegex(ValueError, "Missing"):
                check(clips[:-1])
            with self.assertRaisesRegex(ValueError, "duplicate"):
                check(clips + [clips[0]])
            for patch in ({"role": "announcer"}, {"text": "Jupiter"}, {"ms": 0}, {"file": "../other.mp3"}):
                with self.subTest(patch=patch), self.assertRaises(ValueError):
                    check([dict(clips[0], **patch), *clips[1:]])
            (path.parent / clips[-1]["file"]).unlink()
            with self.assertRaisesRegex(ValueError, "Missing"):
                check(clips)


if __name__ == "__main__":
    unittest.main()
