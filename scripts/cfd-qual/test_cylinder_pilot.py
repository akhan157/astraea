import json
import contextlib
import io
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import cylinder_pilot as pilot


class PilotTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def test_grid_seam_and_boundaries(self):
        lines = list(pilot.mesh(8, 2))
        self.assertEqual(lines[1], "NELEM= 16")
        self.assertEqual(lines[9], "9 7 15 8 0 7")
        self.assertEqual(lines[18], "NPOIN= 24")
        self.assertIn("3 0 7", lines)
        self.assertEqual(lines[-1], "3 23 16")

    def history(self, rows):
        path = self.root / "history.csv"
        path.write_text('"Inner_Iter",   "rms[Rho]"   , "CD"  \n' + rows)
        return pilot.summarize(path)

    def test_density_and_tail_are_distinct(self):
        report = self.history("0,-1,100\n" + "".join(f"{i},-8,-1\n" for i in range(1, 51)))
        self.assertTrue(report["density_target_met"])
        self.assertEqual(report["cd_tail_span"], 0)
        self.assertEqual(report["iterations"], 51)
        self.assertFalse(self.history("0,-4,0\n")["density_target_met"])

    def test_invalid_history(self):
        for rows in ("", "0,nan,1", "0,-9,inf", "1,-9,0"):
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                self.history(rows)

    @patch("cylinder_pilot.subprocess.run")
    def test_failure_modes(self, invoke):
        for name, effect in [
            ("timeout", subprocess.TimeoutExpired("solver", 30)),
            ("nonzero", subprocess.CompletedProcess([], 1)),
            ("missing", subprocess.CompletedProcess([], 0)),
        ]:
            invoke.side_effect = [effect]
            with self.subTest(name=name), contextlib.redirect_stdout(io.StringIO()):
                self.assertFalse(pilot.run(Path(__file__), self.root / name, 1))
                self.assertTrue((self.root / name / "summary.json").exists())

    def test_reject_existing_directory(self):
        with self.assertRaises(FileExistsError):
            pilot.run(Path(__file__), self.root, 1)

    @patch("cylinder_pilot.subprocess.run")
    def test_convergence_alone_cannot_pass_negative_drag(self, invoke):
        for cd, status in [(-0.07043, "negative_drag"), (0.0, "converged")]:
            def solve(*args, cwd, **kwargs):
                (cwd / "history.csv").write_text(f"Inner_Iter,rms[Rho],CD\n0,-9,{cd}\n")
                return subprocess.CompletedProcess([], 0)

            invoke.side_effect = solve
            output = self.root / status
            with self.subTest(cd=cd), contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(pilot.run(Path(__file__), output, 1), cd >= 0)
                report = json.loads((output / "summary.json").read_text())
                self.assertTrue(report["density_target_met"])
                self.assertEqual(report["status"], status)
