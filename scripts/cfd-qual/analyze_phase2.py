#!/usr/bin/env python3
"""
Reproducible quantitative analysis for Astraea 1.1 Track 2 Phase 2:
  1. 3-level nested Grid Convergence Index (GCI, Roache 1998 / Celik et al. 2008) on
     NACA RM A57I09 Boattail Model at M = 0.95, Re_L = 8.0e6 (forebody CD, CDp, CDv, y+).
  2. Transonic Mach sweep 3-way comparison at exact same geometry & Re_L = 8.0e6:
       - Verified NTRS wind-tunnel base-pressure-corrected foredrag (NACA RM A57I09 Fig. 13, d/D_B=0.435)
       - SU2 8.5.0 SSTm (V1994m) axisymmetric wall-resolved RANS (forebody CD = CDp + CDv)
       - Astraea production `calibrated` solver (`ca_no_base` via `arcas_aero --calibrated`)
  3. Transonic drag-rise accuracy check (Delta CD from subsonic M=0.80 across transonic knee).
"""

from __future__ import annotations

import json
import math
import os
import re
from typing import Dict, List, Optional, Tuple

import numpy as np

# Verified NACA RM A57I09 (Lee & Summers 1957, NTRS 19930089881) Fig. 13 (p. 22)
# Boattail model (L=20 in, D=2 in, Von Karman nose 50% L, cyl 30% L, Karman boattail 20% L, D_B=1.15 in)
# Re_L = 8.0e6, AoA = 0 deg, tripped at 0.20 L with 0.032" x 0.032" brass ring,
# l/D_B > (l/D_B)_cr (zero sting-flare interference), d/D_B = 0.435 (d = 0.50 in sting).
# Digitized from 300-DPI scan with local gridline tilt calibration (+/-0.001 digitization, +/-0.005 tunnel RMS).
NACA_RMA57I09_FIG13_D0435: Dict[str, float] = {
    "0.60": 0.1314,
    "0.80": 0.1401,
    "0.90": 0.1503,
    "0.925": 0.1588,
    "0.95": 0.1716,
    "0.975": 0.2118,
    "1.00": 0.2404,
    "1.025": 0.2494,
    "1.05": 0.2403,
    "1.075": 0.2667,  # Note: inside tunnel wall-reflected shock band M in [1.06, 1.15] (p. 4)
    "1.10": 0.2576,   # Note: inside tunnel wall-reflected shock band M in [1.06, 1.15] (p. 4)
    "1.20": 0.2381,
    "1.40": 0.2203,
}

# Also record d/D_B = 0.652 and 0.870 for completeness / sting-diameter sensitivity audit
NACA_RMA57I09_FIG13_D0870: Dict[str, float] = {
    "0.60": 0.1288,
    "0.80": 0.1310,
    "0.90": 0.1468,
    "0.95": 0.1665,
    "1.00": 0.2296,
    "1.05": 0.2401,
    "1.20": 0.2387,
    "1.40": 0.2184,
}


def parse_forces_breakdown(path: str) -> Dict[str, float]:
    """Extract forebody Total CD, Pressure CDp, and Friction CDv from SU2 forces_breakdown.dat."""
    with open(path, "r", encoding="utf-8") as f:
        txt = f.read()
    # Look for "Surface name: forebody" block if present, else Total block
    idx = txt.find("Surface name: forebody")
    sub = txt[idx:] if idx >= 0 else txt
    m = re.search(
        r"Total CD\s*(?:\([^)]*\))?:\s*([-+0-9.eE]+)\s*\|\s*Pressure\s*\([^)]*\):\s*([-+0-9.eE]+)\s*\|\s*Friction\s*\([^)]*\):\s*([-+0-9.eE]+)",
        sub,
    )
    if not m:
        raise RuntimeError(f"Could not parse Total CD breakdown in {path}")
    return {
        "CD": float(m.group(1)),
        "CDp": float(m.group(2)),
        "CDv": float(m.group(3)),
    }


def parse_surface_flow(path: str) -> Dict[str, float]:
    """Parse forebody y+ distribution and nose/boattail pressure-drag split from surface_flow.dat."""
    pts = []
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            s = line.strip()
            if not s or s[0].isalpha():
                continue
            parts = s.split()
            if len(parts) >= 19:
                try:
                    pts.append([float(v) for v in parts[:19]])
                except ValueError:
                    pass
    arr = np.array(pts, dtype=np.float64)
    arr = arr[np.argsort(arr[:, 0])]
    x, y, cp, cfx, yp = arr[:, 0], arr[:, 1], arr[:, 11], arr[:, 15], arr[:, 18]

    # Axisymmetric pressure drag split: nose (x <= 0.254 m) vs boattail (x >= 0.4064 m)
    A_ref = math.pi * (0.0254 ** 2)
    xm = 0.5 * (x[:-1] + x[1:])
    ym = 0.5 * (y[:-1] + y[1:])
    dy = np.diff(y)
    cpm = 0.5 * (cp[:-1] + cp[1:])
    cdp_nose = float(np.sum(2.0 * math.pi * ym[xm <= 0.254] * cpm[xm <= 0.254] * dy[xm <= 0.254]) / A_ref)
    cdp_bt = float(np.sum(2.0 * math.pi * ym[xm >= 0.4064] * cpm[xm >= 0.4064] * dy[xm >= 0.4064]) / A_ref)

    return {
        "n_surface_nodes": int(len(x)),
        "yplus_min": float(yp.min()),
        "yplus_mean": float(yp.mean()),
        "yplus_median": float(np.median(yp)),
        "yplus_p95": float(np.percentile(yp, 95)),
        "yplus_max": float(yp.max()),
        "yplus_max_x_over_L": float(x[int(np.argmax(yp))] / 0.508),
        "Cp_min": float(cp.min()),
        "Cp_min_x_over_L": float(x[int(np.argmin(cp))] / 0.508),
        "CDp_nose_int": cdp_nose,
        "CDp_boattail_int": cdp_bt,
    }


def load_su2_run(run_dir: str) -> Dict[str, object]:
    with open(os.path.join(run_dir, "profile.json"), "r", encoding="utf-8") as f:
        prof = json.load(f)
    forces = parse_forces_breakdown(os.path.join(run_dir, "forces_breakdown.dat"))
    surf = parse_surface_flow(os.path.join(run_dir, "surface_flow.dat"))
    return {**prof, **forces, **surf}


def compute_gci(f_coarse: float, f_med: float, f_fine: float, r: float = 2.0, fs: float = 1.25) -> Dict[str, object]:
    """
    Exact 3-level nested Grid Convergence Index (Roache 1998 / Celik et al. 2008)
    for constant refinement ratio r = h_coarse/h_med = h_med/h_fine = 2.0.
    """
    e32 = f_coarse - f_med
    e21 = f_med - f_fine
    if abs(e21) < 1e-15 or abs(e32) < 1e-15:
        return {"status": "zero_diff", "f_coarse": f_coarse, "f_med": f_med, "f_fine": f_fine}
    ratio = e32 / e21
    monotonic = ratio > 0.0
    if monotonic and ratio > 1.0:
        p_obs = math.log(ratio) / math.log(r)
        r_p = r ** p_obs
        f_ext = (r_p * f_fine - f_med) / (r_p - 1.0)
        gci_fine_pct = 100.0 * fs * abs((f_fine - f_med) / f_fine) / (r_p - 1.0)
        gci_med_pct = 100.0 * fs * abs((f_med - f_coarse) / f_med) / (r_p - 1.0)
        asym_ratio = gci_med_pct / (r_p * gci_fine_pct)
        status = "monotonic_convergent"
    else:
        # Oscillatory or sub-unity ratio: report conservative formal 1st/2nd-order GCI bounds
        p_obs = math.log(abs(ratio)) / math.log(r) if abs(ratio) > 0 else float("nan")
        f_ext = float("nan")
        gci_fine_pct = 100.0 * fs * abs((f_fine - f_med) / f_fine) / (r ** 1.0 - 1.0)
        gci_med_pct = 100.0 * fs * abs((f_med - f_coarse) / f_med) / (r ** 1.0 - 1.0)
        asym_ratio = float("nan")
        status = "oscillatory" if not monotonic else "slow_monotonic"
    return {
        "status": status,
        "f_coarse": f_coarse,
        "f_med": f_med,
        "f_fine": f_fine,
        "e32": e32,
        "e21": e21,
        "p_obs": p_obs,
        "f_ext": f_ext,
        "gci_fine_pct": gci_fine_pct,
        "gci_med_pct": gci_med_pct,
        "asymptotic_ratio": asym_ratio,
    }


def main() -> None:
    runs_root = "/tmp/su2-qual/runs"
    gci_dirs = {
        "coarse": os.path.join(runs_root, "gci_M095_coarse"),
        "medium": os.path.join(runs_root, "gci_M095_medium"),
        "fine": os.path.join(runs_root, "gci_M095_fine"),
    }
    gci_runs = {k: load_su2_run(v) for k, v in gci_dirs.items() if os.path.exists(os.path.join(v, "forces_breakdown.dat"))}

    gci_summary = {}
    if set(gci_runs.keys()) == {"coarse", "medium", "fine"}:
        for qty in ("CD", "CDp", "CDv"):
            gci_summary[qty] = compute_gci(
                gci_runs["coarse"][qty], gci_runs["medium"][qty], gci_runs["fine"][qty]
            )

    # Load Astraea calibrated output
    astraea_map: Dict[str, Dict[str, object]] = {}
    astraea_path = "/tmp/su2-qual/rma57i09_astraea_out.json"
    if os.path.exists(astraea_path):
        with open(astraea_path, "r", encoding="utf-8") as f:
            adata = json.load(f)
        for row in adata["calibrated"]:
            m_key = f"{row['mach']:.2f}"
            astraea_map[m_key] = row

    # Load Mach sweep runs on medium mesh
    sweep_specs = [
        ("0.80", "sweep_med_M080"),
        ("0.90", "sweep_med_M090"),
        ("0.95", "gci_M095_medium"),
        ("1.00", "sweep_med_M100"),
        ("1.05", "sweep_med_M105"),
        ("1.20", "sweep_med_M120"),
        ("1.40", "sweep_med_M140"),
    ]
    sweep_rows = []
    for m_str, dname in sweep_specs:
        rdir = os.path.join(runs_root, dname)
        if not os.path.exists(os.path.join(rdir, "forces_breakdown.dat")):
            continue
        sr = load_su2_run(rdir)
        naca_cd = NACA_RMA57I09_FIG13_D0435[m_str]
        ast = astraea_map.get(m_str, {})
        ast_cd = ast.get("ca_no_base")
        sweep_rows.append({
            "mach": float(m_str),
            "mach_str": m_str,
            "naca_cdf": naca_cd,
            "naca_cdf_d087": NACA_RMA57I09_FIG13_D0870.get(m_str),
            "su2_CD": sr["CD"],
            "su2_CDp": sr["CDp"],
            "su2_CDv": sr["CDv"],
            "su2_CDp_nose": sr["CDp_nose_int"],
            "su2_CDp_bt": sr["CDp_boattail_int"],
            "su2_iters": sr["iters"],
            "su2_rms_rho": sr["rms_rho"],
            "su2_span_pct": sr["cd_last500_span_pct"],
            "su2_yplus_max": sr["yplus_max"],
            "su2_yplus_mean": sr["yplus_mean"],
            "su2_wall_s": sr["wall_seconds"],
            "su2_rss_mib": sr["peak_rss_mib"],
            "astraea_cdf": ast_cd,
            "astraea_base": ast.get("base"),
            "astraea_total": ast.get("ca_power_off"),
            "delta_su2_minus_naca": sr["CD"] - naca_cd,
            "delta_astraea_minus_naca": (ast_cd - naca_cd) if ast_cd is not None else None,
            "delta_astraea_minus_su2": (ast_cd - sr["CD"]) if ast_cd is not None else None,
        })

    out = {
        "gci_runs": gci_runs,
        "gci_summary": gci_summary,
        "mach_sweep": sweep_rows,
    }
    out_path = "/tmp/su2-qual/phase2_summary.json"
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2)
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()
