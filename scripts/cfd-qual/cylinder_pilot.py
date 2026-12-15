#!/usr/bin/env python3
"""Bounded SU2 smoke test on a unit-diameter inviscid circular cylinder."""

import argparse
import csv
import hashlib
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import time


def mesh(around=64, layers=24):
    """Periodic O-grid, radii 0.5 through 20, positive cell orientation."""
    yield "NDIME= 2"
    yield f"NELEM= {around * layers}"
    for j in range(layers):
        for i in range(around):
            a = j * around + i
            b = j * around + (i + 1) % around
            yield f"9 {a} {a + around} {b + around} {b} {a}"
    yield f"NPOIN= {around * (layers + 1)}"
    for j in range(layers + 1):
        r = 0.5 * 40 ** (j / layers)
        for i in range(around):
            theta = math.tau * i / around
            yield f"{r * math.cos(theta):.16g} {r * math.sin(theta):.16g} {j * around + i}"
    yield "NMARK= 2"
    for name, offset in (("wall", 0), ("far", layers * around)):
        yield f"MARKER_TAG= {name}"
        yield f"MARKER_ELEMS= {around}"
        for i in range(around):
            a, b = offset + i, offset + (i + 1) % around
            yield f"3 {b} {a}" if name == "wall" else f"3 {a} {b}"


CONFIG = """SOLVER= EULER
MACH_NUMBER= 0.2
AOA= 0
REF_AREA= 1
MARKER_EULER= ( wall )
MARKER_FAR= ( far )
MARKER_MONITORING= ( wall )
MESH_FILENAME= cylinder.su2
CONV_NUM_METHOD_FLOW= ROE
MUSCL_FLOW= YES
TIME_DISCRE_FLOW= EULER_IMPLICIT
CFL_NUMBER= 20
ITER= 1000
CONV_FIELD= RMS_DENSITY
CONV_STARTITER= 25
CONV_RESIDUAL_MINVAL= -8
HISTORY_OUTPUT= ( ITER, RMS_RES, AERO_COEFF )
HISTORY_WRT_FREQ_INNER= 1
SCREEN_WRT_FREQ_INNER= 100
TABULAR_FORMAT= CSV
OUTPUT_FILES= ( SURFACE_CSV )
"""


def summarize(path):
    drag = []
    with path.open(newline="") as stream:
        rows = csv.DictReader(stream, skipinitialspace=True)
        for index, row in enumerate(rows):
            fields = {key.strip(): value for key, value in row.items() if key}
            residual = float(fields["rms[Rho]"])
            cd = float(fields["CD"])
            if int(fields["Inner_Iter"]) != index or not all(map(math.isfinite, (residual, cd))):
                raise ValueError(f"invalid history row {index}")
            drag.append(cd)
    if not drag:
        raise ValueError("empty history")
    tail = drag[-50:]
    return {
        "iterations": len(drag),
        "log10_rms_density": residual,
        "cd": cd,
        "negative_drag": cd < 0,
        "cd_tail_span": max(tail) - min(tail),
        "density_target_met": residual <= -8,
    }


def run(solver, directory, threads):
    directory.mkdir(parents=True, exist_ok=False)
    grid = "\n".join(mesh()) + "\n"
    (directory / "cylinder.su2").write_text(grid)
    (directory / "run.cfg").write_text(CONFIG)
    result = {
        "solver_sha256": hashlib.sha256(solver.read_bytes()).hexdigest(),
        "mesh_sha256": hashlib.sha256(grid.encode()).hexdigest(),
        "config_sha256": hashlib.sha256(CONFIG.encode()).hexdigest(),
        "threads_requested": threads,
        "status": "failed",
    }
    start = time.perf_counter()
    try:
        with (directory / "solver.log").open("w") as log:
            proc = subprocess.run(
                [str(solver), "-t", str(threads), "run.cfg"],
                cwd=directory, timeout=30, stdout=log, stderr=subprocess.STDOUT,
                env=dict(os.environ, OMP_NUM_THREADS=str(threads), OMP_DISPLAY_ENV="TRUE"),
            )
        result["returncode"] = proc.returncode
        if proc.returncode == 0:
            result.update(summarize(directory / "history.csv"))
            if result["negative_drag"]:
                result["status"] = "negative_drag"
            else:
                result["status"] = "converged" if result["density_target_met"] else "unconverged"
    except subprocess.TimeoutExpired:
        result["status"] = "timeout"
    except (OSError, ValueError, KeyError, TypeError, csv.Error) as error:
        result["error"] = str(error)
    result["wall_seconds"] = round(time.perf_counter() - start, 4)
    report = json.dumps(result, indent=2, allow_nan=False)
    (directory / "summary.json").write_text(report + "\n")
    print(report)
    return result["status"] == "converged"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="new output directory")
    parser.add_argument("--solver", default="SU2_CFD")
    parser.add_argument("--threads", type=int, choices=(1, 2, 4, 8), default=1)
    args = parser.parse_args()
    executable = shutil.which(args.solver)
    if not executable:
        parser.error("SU2_CFD unavailable, supply --solver /path/to/SU2_CFD")
    if args.directory.exists():
        parser.error("choose a new directory to avoid stale histories")
    raise SystemExit(0 if run(Path(executable).resolve(), args.directory, args.threads) else 1)
