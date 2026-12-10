#!/usr/bin/env python3
"""
Parallel local ($0) runner for Astraea 1.1 Track 2 Phase 3: Matrix A Axisymmetric
Transonic & Boattail SU2 8.5.0 (SSTm V1994m, AXISYMMETRIC=YES) Surrogate Sweep.

Runs 3-4 concurrent SU2_CFD medium-mesh cases at 6 threads each (18-24 threads total,
< 0.5 GiB RAM) with strict convergence verification (rms[Rho], last-500 CD span < 0.05%),
resumable skip-if-converged support, and automatic retry with tightened CFL / higher ITER
if any transonic case fails the last-500 CD span gate.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import os
import subprocess
import sys
import time
from typing import Dict, List, Tuple


SU2_BIN = "/tmp/su2-qual/su2-8.5.0/bin/SU2_CFD"
CFG_TEMPLATE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "rma57i09_sstm.cfg")
RUN_PROFILE_PY = os.path.join(os.path.dirname(os.path.abspath(__file__)), "run_and_profile.py")

MATRIX_A_PLAN: List[Tuple[str, str, List[float]]] = [
    # (family_name, mesh_path, mach_list)
    (
        "rma57i09_boattail",
        "/tmp/su2-qual/meshes/rma57i09/rma57i09_boattail_medium.su2",
        [0.975, 1.025, 2.00],  # 0.80,0.90,0.95,1.00,1.05,1.20,1.40 already converged in Phase 2
    ),
    (
        "vk_cyl_ld10",
        "/tmp/su2-qual/meshes/matrix_a/vk_cyl_ld10_medium.su2",
        [0.80, 0.90, 0.95, 0.975, 1.00, 1.025, 1.05, 1.20, 1.40, 2.00],
    ),
    (
        "togive_cyl_ld10",
        "/tmp/su2-qual/meshes/matrix_a/togive_cyl_ld10_medium.su2",
        [0.80, 0.90, 0.95, 0.975, 1.00, 1.025, 1.05, 1.20, 1.40, 2.00],
    ),
    (
        "vk_conical_bt8",
        "/tmp/su2-qual/meshes/matrix_a/vk_conical_bt8_medium.su2",
        [0.80, 0.90, 0.95, 0.975, 1.00, 1.025, 1.05, 1.20, 1.40, 2.00],
    ),
    (
        "vk_conical_bt12",
        "/tmp/su2-qual/meshes/matrix_a/vk_conical_bt12_medium.su2",
        [0.80, 0.90, 0.95, 0.975, 1.00, 1.025, 1.05, 1.20, 1.40, 2.00],
    ),
    (
        "cone_cyl_ld10",
        "/tmp/su2-qual/meshes/matrix_a/cone_cyl_ld10_medium.su2",
        [0.80, 0.95, 0.975, 1.00, 1.025, 1.05, 1.20, 1.40],
    ),
]


def mach_tag(m: float) -> str:
    s = f"{m:.3f}".rstrip("0").rstrip(".")
    if "." not in s:
        s += ".0"
    if len(s.split(".")[1]) == 1:
        s += "0"
    return "M" + s.replace(".", "")


def default_solver_params(family: str, mach: float) -> Tuple[int, float]:
    """Return (max_iter, cfl) tuned from Phase 2 settling study + sharp-corner stability."""
    if family == "vk_conical_bt12":
        if mach >= 1.20:
            return 14000, 12.0  # sharp 12-deg conical expansion corner needs conservative CFL
        if mach <= 0.85:
            return 18000, 15.0
        if 0.94 <= mach <= 0.98:
            return 22000, 22.0
    if family == "vk_conical_bt8" and mach <= 0.85:
        return 18000, 18.0
    if family == "cone_cyl_ld10" and mach >= 1.20:
        return 12000, 20.0
    if mach >= 1.80:
        return 10000, 22.0
    if mach >= 1.20:
        return 9500, 30.0
    if mach >= 1.05:
        return 11000, 40.0
    if abs(mach - 1.0) < 1e-6:
        return 16000, 40.0
    return 13500, 40.0


def is_converged(run_dir: str) -> bool:
    prof_path = os.path.join(run_dir, "profile.json")
    fb_path = os.path.join(run_dir, "forces_breakdown.dat")
    sf_path = os.path.join(run_dir, "surface_flow.dat")
    if not (os.path.exists(prof_path) and os.path.exists(fb_path) and os.path.exists(sf_path)):
        return False
    try:
        d = json.load(open(prof_path, "r", encoding="utf-8"))
        return (
            d.get("returncode") == 0
            and d.get("cd_last500_span_pct", 999.0) < 0.05
            and d.get("rms_rho", 0.0) <= -5.0
        )
    except Exception:
        return False


def run_one(job: Tuple[str, str, float, str, int]) -> Dict[str, object]:
    family, mesh_path, mach, run_dir, threads = job
    tag = f"{family}/{mach_tag(mach)}"
    if is_converged(run_dir):
        d = json.load(open(os.path.join(run_dir, "profile.json"), "r", encoding="utf-8"))
        print(
            f"[SKIP] {tag:30s} CD={d.get('CD', 0):.5f} rms={d.get('rms_rho', 0):.2f} span={d.get('cd_last500_span_pct', 0):.2e}%",
            flush=True,
        )
        return {"tag": tag, "status": "skipped", **d}

    max_iter, cfl = default_solver_params(family, mach)
    for attempt in (1, 2):
        cmd = [
            sys.executable,
            RUN_PROFILE_PY,
            "--su2",
            SU2_BIN,
            "--cfg",
            CFG_TEMPLATE,
            "--mesh",
            mesh_path,
            "--outdir",
            run_dir,
            "--threads",
            str(threads),
            "--set",
            f"MACH_NUMBER={mach:.4f}",
            "--set",
            f"CFL_NUMBER={cfl:.1f}",
            "--set",
            f"ITER={max_iter}",
            "--set",
            "CONV_RESIDUAL_MINVAL=-7.8",
        ]
        t0 = time.perf_counter()
        proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        dt = time.perf_counter() - t0
        prof_path = os.path.join(run_dir, "profile.json")
        d = json.load(open(prof_path, "r", encoding="utf-8")) if os.path.exists(prof_path) else {"returncode": proc.returncode}
        ok = (
            d.get("returncode") == 0
            and os.path.exists(os.path.join(run_dir, "forces_breakdown.dat"))
            and d.get("cd_last500_span_pct", 999.0) < 0.05
            and d.get("rms_rho", 0.0) <= -5.0
        )
        if ok:
            print(
                f"[DONE] {tag:30s} att={attempt} it={d.get('iters', 0):5d} rms={d.get('rms_rho', 0):6.2f} "
                f"span={d.get('cd_last500_span_pct', 0):.2e}% CD={d.get('CD', 0):.5f} wall={dt:.1f}s",
                flush=True,
            )
            return {"tag": tag, "status": "ok", "attempt": attempt, **d}
        print(
            f"[RETRY] {tag:30s} att={attempt} rc={d.get('returncode')} rms={d.get('rms_rho')} "
            f"span={d.get('cd_last500_span_pct')} -> lowering CFL & increasing ITER",
            flush=True,
        )
        cfl = max(20.0, cfl * 0.65)
        max_iter = int(max_iter * 1.4)

    return {"tag": tag, "status": "failed", **d}


def main() -> None:
    ap = argparse.ArgumentParser(description="Run local parallel Matrix A SU2 8.5.0 sweep")
    ap.add_argument("--runs-root", default="/tmp/su2-qual/runs/matrix_a")
    ap.add_argument("--workers", type=int, default=4, help="Concurrent SU2 jobs")
    ap.add_argument("--threads", type=int, default=6, help="OpenMP threads per SU2 job")
    ap.add_argument("--families", default="all", help="Comma-separated subset of families or 'all'")
    args = ap.parse_args()

    os.makedirs(args.runs_root, exist_ok=True)
    selected = None if args.families == "all" else set(args.families.split(","))
    jobs: List[Tuple[str, str, float, str, int]] = []
    for fam, mesh_path, machs in MATRIX_A_PLAN:
        if selected is not None and fam not in selected:
            continue
        if not os.path.exists(mesh_path):
            raise FileNotFoundError(f"Missing mesh: {mesh_path}")
        for m in machs:
            rdir = os.path.join(args.runs_root, f"{fam}_{mach_tag(m)}")
            jobs.append((fam, mesh_path, m, rdir, args.threads))

    print(
        f"Launching {len(jobs)} Matrix A SU2 jobs ({args.workers} concurrent x {args.threads} threads)...",
        flush=True,
    )
    t_start = time.perf_counter()
    results = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as ex:
        for res in ex.map(run_one, jobs):
            results.append(res)

    dt_all = time.perf_counter() - t_start
    n_ok = sum(1 for r in results if r["status"] in ("ok", "skipped"))
    n_fail = len(results) - n_ok
    summary = {
        "total_jobs": len(results),
        "converged": n_ok,
        "failed": n_fail,
        "wall_seconds": round(dt_all, 1),
        "results": results,
    }
    sum_path = os.path.join(args.runs_root, "run_summary.json")
    with open(sum_path, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)
    print(f"Finished Matrix A sweep: {n_ok}/{len(results)} converged in {dt_all:.1f}s (summary: {sum_path})", flush=True)
    if n_fail > 0:
        sys.exit(1)


if __name__ == "__main__":
    main()
