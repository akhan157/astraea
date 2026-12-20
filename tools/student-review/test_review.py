import tempfile
import unittest
from pathlib import Path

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

    def test_abstention(self):
        check({**self.reply, "status": "untested", "citations": []}, self.key, self.docs)


if __name__ == "__main__":
    unittest.main()
