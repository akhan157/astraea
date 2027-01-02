import tempfile
import unittest
from pathlib import Path

from capture import DEFAULT_URL, launch_kwargs, resolve_ui, target_url
from review import FIELDS, brief, check


class ReviewTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.screen = self.folder / "flight.txt"
        self.screen.write_text("Target ±5%\nCurrent", encoding="utf8")
        _, self.key, self.docs = brief("A", self.folder)
        self.reply = dict.fromkeys(FIELDS, "observed")
        self.reply.update(status="completed", review_id=self.key, model="test",
                          citations=[dict(file="flight.txt", quote="Target ±5%")])

    def test_live_personas(self):
        for task in "ABCDEF":
            self.assertIn('"mode": "live"', brief(task)[0])
        self.assertNotIn("RocketPy", brief("A")[0])
        self.assertIn("RockSim", brief("C")[0])

    def test_replay(self):
        check(self.reply, self.key, self.docs)
        self.assertEqual(self.key, brief("A", self.folder)[1])

    def test_task_and_evidence_are_bound(self):
        self.assertNotEqual(self.key, brief("B", self.folder)[1])
        self.screen.write_text("new run", encoding="utf8")
        with self.assertRaises(ValueError):
            check(self.reply, *brief("A", self.folder)[1:])

    def test_unsupported_reports(self):
        for change in [dict(status="pass"), dict(limits=""), dict(citations=[]),
                       dict(citations=[dict(file="flight.txt", quote="fabricated")]),
                       dict(citations=[dict(file="other.txt", quote="Current")])]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                check({**self.reply, **change}, self.key, self.docs)

    def test_missing_evidence(self):
        self.screen.unlink()
        with self.assertRaises(ValueError):
            brief("A", self.folder)

    def test_non_regular_txt_entries_are_ignored(self):
        (self.folder / "notes.txt").mkdir()
        (self.folder / "alias.txt").symlink_to(self.screen)
        _, key, docs = brief("A", self.folder)
        self.assertEqual(list(docs), ["flight.txt"])
        self.assertEqual(key, self.key)
        self.screen.unlink()
        with self.assertRaises(ValueError):
            brief("A", self.folder)

    def test_abstention(self):
        check({**self.reply, "status": "untested", "citations": []}, self.key, self.docs)


class CaptureHelpersTest(unittest.TestCase):
    def test_uses_bundled_chromium_by_default(self):
        self.assertEqual(launch_kwargs(), {})
        self.assertEqual(launch_kwargs("/opt/chromium"), {"executable_path": "/opt/chromium"})

    def test_resolves_and_formats_ui_urls(self):
        self.assertEqual(resolve_ui(DEFAULT_URL), "classic")
        self.assertEqual(resolve_ui(DEFAULT_URL + "?ui=flightline"), "flightline")
        self.assertEqual(resolve_ui(DEFAULT_URL + "?ui=neon5"), "flightline")
        self.assertEqual(resolve_ui(DEFAULT_URL, "flightline"), "flightline")
        self.assertEqual(target_url(DEFAULT_URL, "classic"), DEFAULT_URL)
        self.assertEqual(target_url(DEFAULT_URL, "flightline"), DEFAULT_URL + "?ui=flightline")
        self.assertEqual(
            target_url(DEFAULT_URL + "?ui=flightline", "classic"),
            DEFAULT_URL + "?ui=current",
        )


if __name__ == "__main__":
    unittest.main()
