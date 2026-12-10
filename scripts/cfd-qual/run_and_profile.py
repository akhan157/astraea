#!/usr/bin/env python3
"""Run an SU2_CFD case in a dedicated directory and report wall time, peak RSS, and convergence."""
import argparse
import csv
import json
import os
import resource
import subprocess
import time
import numpy as np


def run_case(su2_bin, cfg_template, mesh_path, run_dir, threads, overrides=None):
    os.makedirs(run_dir, exist_ok=True)
    with open(cfg_template, "r", encoding="utf-8") as f:
        cfg_txt = f.read().replace("MESH_PLACEHOLDER", mesh_path)
    if overrides:
        lines = cfg_txt.splitlines()
        remaining = dict(overrides)
        new_lines = []
        for line in lines:
            stripped = line.strip()
            matched = None
            if stripped and not stripped.startswith("%") and "=" in stripped:
                key = stripped.split("=", 1)[0].strip()
                if key in remaining:
                    matched = key
            if matched is not None:
                new_lines.append(f"{matched}= {remaining.pop(matched)}")
            else:
                new_lines.append(line)
        for k, v in remaining.items():
            new_lines.append(f"{k}= {v}")
        cfg_txt = "\n".join(new_lines) + "\n"
    cfg_path = os.path.join(run_dir, "run.cfg")
    with open(cfg_path, "w", encoding="utf-8") as f:
        f.write(cfg_txt)

    cmd = [su2_bin, "-t", str(threads), "run.cfg"]
    log_path = os.path.join(run_dir, "su2.log")

    # Spawn via a short python wrapper? No, we can read ru_maxrss before/after
    # Note: ru_maxrss is max across all children of this process, so invoke
    # run_and_profile.py once per case for exact per-case peak RSS.
    t0 = time.perf_counter()
    with open(log_path, "w", encoding="utf-8") as logf:
        proc = subprocess.run(cmd, cwd=run_dir, stdout=logf, stderr=subprocess.STDOUT)
    dt = time.perf_counter() - t0
    maxrss_kb = resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss

    # Parse history.csv
    hist_path = os.path.join(run_dir, "history.csv")
    stats = {
        "run_dir": run_dir,
        "threads": threads,
        "returncode": proc.returncode,
        "wall_seconds": round(dt, 3),
        "peak_rss_mib": round(maxrss_kb / 1024.0, 2),
    }
    if os.path.exists(hist_path):
        with open(hist_path, "r", encoding="utf-8") as f:
            reader = csv.DictReader(f)
            rows = list(reader)
        if rows:
            # Strip whitespace/quotes from headers
            def get_col(r, substr):
                for k, v in r.items():
                    if substr in k.strip().strip('"'):
                        return float(v)
                return None

            last = rows[-1]
            stats["iters"] = int(float(get_col(last, "Inner_Iter") or len(rows)))
            for key, label in [
                ("rms[Rho]", "rms_rho"),
                ("rms[k]", "rms_k"),
                ("rms[w]", "rms_w"),
                ("CL", "CL"),
                ("CD", "CD"),
                ("CDp", "CDp"),
                ("CDv", "CDv"),
                ("CD_p", "CDp_alt"),
                ("CD_v", "CDv_alt"),
            ]:
                # Exact header match after stripping quotes/spaces
                for hk, hv in last.items():
                    clean_k = hk.strip().strip('"')
                    if clean_k == key:
                        stats[label] = float(hv)
            # Compute last-500 CD span
            cd_vals = []
            for r in rows[-500:]:
                for hk, hv in r.items():
                    if hk.strip().strip('"') == "CD":
                        cd_vals.append(float(hv))
                        break
            if cd_vals:
                span = max(cd_vals) - min(cd_vals)
                final_cd = cd_vals[-1]
                stats["cd_last500_span_abs"] = span
                stats["cd_last500_span_pct"] = (
                    abs(span / final_cd) * 100.0 if abs(final_cd) > 1e-15 else 0.0
                )

    meta_path = os.path.join(run_dir, "profile.json")
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(stats, f, indent=2)
    print(json.dumps(stats, indent=2))
    return proc.returncode


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--su2", default="/tmp/su2-qual/su2-8.5.0/bin/SU2_CFD")
    ap.add_argument("--cfg", required=True)
    ap.add_argument("--mesh", required=True)
    ap.add_argument("--outdir", required=True)
    ap.add_argument("--threads", type=int, default=4)
    ap.add_argument("--set", action="append", default=[], help="KEY=VAL override")
    args = ap.parse_args()
    overrides = {}
    for item in args.set:
        k, v = item.split("=", 1)
        overrides[k.strip()] = v.strip()
    raise SystemExit(
        run_case(args.su2, args.cfg, args.mesh, args.outdir, args.threads, overrides)
    )


if __name__ == "__main__":
    main()
