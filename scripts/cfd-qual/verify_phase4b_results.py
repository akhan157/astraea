#!/usr/bin/env python3
"""
Wave 4 — Phase 4b SU2 RANS Results Verifier.

Verifies completeness (all 24 expected unique cases), finite mandatory fields,
surface-vs-forces_breakdown consistency for BOTH pressure and friction (< 1%),
last-500-iteration force stability (< 1%), wall-resolution metrics (median and max y+),
residual summary (distinguishing force stability from rms[Rho] residual target),
and complete 3-level grid-refinement studies (forebody, base, afterbody, and combined).
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from typing import Dict, List, Optional, Tuple


EXPECTED_CASES: List[Tuple[str, float, str]] = [
    ("bt_steep_ld096", 0.60, "medium"),
    ("bt_steep_ld096", 0.80, "medium"),
    ("bt_steep_ld096", 0.87, "medium"),
    ("bt_steep_ld200", 0.60, "medium"),
    ("bt_steep_ld200", 0.80, "medium"),
    ("bt_steep_ld200", 0.87, "medium"),
    ("bt_steep_ld300", 0.60, "medium"),
    ("bt_steep_ld300", 0.80, "medium"),
    ("bt_steep_ld300", 0.87, "medium"),
    ("rma57i09_boattail", 0.60, "medium"),
    ("rma57i09_boattail", 0.80, "medium"),
    ("rma57i09_boattail", 0.87, "medium"),
    ("bt_steep_ld096", 0.87, "coarse"),
    ("bt_steep_ld096", 0.87, "fine"),
    ("vk_cyl_ld10", 2.50, "medium"),
    ("vk_cyl_ld10", 3.00, "medium"),
    ("vk_cyl_ld10", 4.00, "medium"),
    ("vk_cyl_ld10", 5.00, "medium"),
    ("togive_cyl_ld10", 2.50, "medium"),
    ("togive_cyl_ld10", 3.00, "medium"),
    ("togive_cyl_ld10", 4.00, "medium"),
    ("togive_cyl_ld10", 5.00, "medium"),
    ("vk_cyl_ld10", 4.00, "coarse"),
    ("vk_cyl_ld10", 4.00, "fine"),
]

MANDATORY_FINITE_FIELDS = [
    "cd_forebody_total",
    "cd_forebody_pressure",
    "cd_forebody_friction",
    "surface_cd_p_nose",
    "surface_cd_p_cyl",
    "surface_cd_p_boattail",
    "surface_cd_v_forebody",
    "base_cp_avg",
    "base_cd_annulus",
    "cd_afterbody_total",
    "cd_forebody_plus_base",
    "rms_rho",
    "cd_last500_span_pct",
    "yplus_median",
    "yplus_max",
]


def triple_metrics(val_c: float, val_m: float, val_f: float) -> Dict[str, Optional[float]]:
    e32 = val_c - val_m
    e21 = val_m - val_f
    diff_mf_pct = 100.0 * abs(e21) / abs(val_f) if abs(val_f) > 1e-12 else None
    diff_cm_pct = 100.0 * abs(e32) / abs(val_f) if abs(val_f) > 1e-12 else None
    ratio = e32 / e21 if abs(e21) > 1e-12 else None
    monotonic_same_sign = (e32 * e21 > 0.0)
    p_obs = math.log(ratio) / math.log(2.0) if (ratio is not None and ratio > 0.0) else None
    asymptotic = bool(monotonic_same_sign and p_obs is not None and p_obs > 0.1)
    gci_fine_pct = (1.25 * diff_mf_pct / (2.0**p_obs - 1.0)) if (asymptotic and diff_mf_pct is not None and p_obs is not None) else None
    rich_extrap = (val_f + (val_f - val_m) / (2.0**p_obs - 1.0)) if (asymptotic and p_obs is not None) else None
    return {
        "coarse": round(val_c, 6),
        "medium": round(val_m, 6),
        "fine": round(val_f, 6),
        "coarse_vs_medium_pct": round(diff_cm_pct, 3) if diff_cm_pct is not None else None,
        "medium_vs_fine_pct": round(diff_mf_pct, 3) if diff_mf_pct is not None else None,
        "monotonic_same_sign": monotonic_same_sign,
        "observed_order_p": round(p_obs, 3) if p_obs is not None else None,
        "asymptotic_gci_valid": asymptotic,
        "gci_fine_pct": round(gci_fine_pct, 3) if gci_fine_pct is not None else None,
        "richardson_extrapolated": round(rich_extrap, 6) if rich_extrap is not None else None,
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--axi-json", default="docs/internal/2.1-validation/wave4-su2-phase4b-results.json")
    args = ap.parse_args()

    data = json.load(open(args.axi_json, "r", encoding="utf-8"))
    cases: List[Dict[str, object]] = data["cases"]
    errors: List[str] = []

    by_key: Dict[Tuple[str, float, str], Dict[str, object]] = {}
    for c in cases:
        key = (str(c["family"]), round(float(c["mach"]), 2), str(c["grid_level"]))
        if key in by_key:
            errors.append(f"Duplicate case key {key}")
        by_key[key] = c

    expected_set = set(EXPECTED_CASES)
    actual_set = set(by_key.keys())
    missing = sorted(expected_set - actual_set)
    extra = sorted(actual_set - expected_set)
    if missing:
        errors.append(f"Missing {len(missing)} expected cases: {missing[:5]}")
    if extra:
        errors.append(f"Unexpected extra cases: {extra[:5]}")

    max_p_diff_pct = 0.0
    max_v_diff_pct = 0.0
    rms_vals: List[float] = []
    yp_med_vals: List[float] = []
    yp_max_vals: List[float] = []

    for c in cases:
        cid = str(c["case_id"])
        if c.get("returncode") != 0:
            errors.append(f"{cid}: non-zero returncode {c.get('returncode')}")
        for field in MANDATORY_FINITE_FIELDS:
            val = c.get(field)
            if val is None or not math.isfinite(float(val)):
                errors.append(f"{cid}: missing or non-finite {field}={val}")

        if errors and any(e.startswith(cid) for e in errors):
            continue

        cd = float(c["cd_forebody_total"])
        if cd <= 0.0:
            errors.append(f"{cid}: non-positive cd_forebody_total={cd}")

        span = float(c["cd_last500_span_pct"])
        if span > 1.0:
            errors.append(f"{cid}: cd_last500_span_pct={span}% exceeds 1.0% threshold")

        yp_med = float(c["yplus_median"])
        yp_max = float(c["yplus_max"])
        yp_med_vals.append(yp_med)
        yp_max_vals.append(yp_max)
        if c["grid_level"] in ("medium", "fine") and yp_med > 2.0:
            errors.append(f"{cid}: median y+={yp_med} exceeds 2.0")

        rms_vals.append(float(c["rms_rho"]))

        # Verify BOTH pressure and friction surface integrals against forces_breakdown.dat (< 1.0%)
        cd_v_fb = float(c["cd_forebody_friction"])
        cd_v_sf = float(c["surface_cd_v_forebody"])
        diff_v = abs(cd_v_sf - cd_v_fb) / abs(cd_v_fb) * 100.0 if abs(cd_v_fb) > 1e-9 else 0.0
        max_v_diff_pct = max(max_v_diff_pct, diff_v)
        if diff_v > 1.0:
            errors.append(f"{cid}: surface friction {cd_v_sf} differs from forces_breakdown {cd_v_fb} by {diff_v:.3f}%")

        cd_p_fb = float(c["cd_forebody_pressure"])
        cd_p_sf = float(c["surface_cd_p_nose"]) + float(c["surface_cd_p_cyl"]) + float(c["surface_cd_p_boattail"])
        diff_p = abs(cd_p_sf - cd_p_fb) / abs(cd_p_fb) * 100.0 if abs(cd_p_fb) > 1e-9 else 0.0
        max_p_diff_pct = max(max_p_diff_pct, diff_p)
        if diff_p > 1.0:
            errors.append(f"{cid}: surface pressure sum {cd_p_sf:.6f} differs from forces_breakdown {cd_p_fb:.6f} by {diff_p:.3f}%")

    # Complete 3-level grid-refinement studies (forebody, base, afterbody, combined)
    gci_report = []
    for fam, mach in [("bt_steep_ld096", 0.87), ("vk_cyl_ld10", 4.00)]:
        c_coarse = by_key.get((fam, mach, "coarse"))
        c_med = by_key.get((fam, mach, "medium"))
        c_fine = by_key.get((fam, mach, "fine"))
        if not (c_coarse and c_med and c_fine):
            errors.append(f"Incomplete 3-level grid triple for {fam} @ M={mach}")
            continue
        gci_report.append({
            "family": fam,
            "mach": mach,
            "forebody_cd": triple_metrics(float(c_coarse["cd_forebody_total"]), float(c_med["cd_forebody_total"]), float(c_fine["cd_forebody_total"])),
            "base_cd_annulus": triple_metrics(float(c_coarse["base_cd_annulus"]), float(c_med["base_cd_annulus"]), float(c_fine["base_cd_annulus"])),
            "afterbody_cd": triple_metrics(float(c_coarse["cd_afterbody_total"]), float(c_med["cd_afterbody_total"]), float(c_fine["cd_afterbody_total"])),
            "forebody_plus_base_cd": triple_metrics(float(c_coarse["cd_forebody_plus_base"]), float(c_med["cd_forebody_plus_base"]), float(c_fine["cd_forebody_plus_base"])),
        })

    # Verify steep L/dD=0.963 afterbody (boattail + base) exceeds gentle control at every Mach
    for mach in (0.60, 0.80, 0.87):
        steep = by_key.get(("bt_steep_ld096", mach, "medium"))
        gentle = by_key.get(("rma57i09_boattail", mach, "medium"))
        if not (steep and gentle):
            errors.append(f"Missing steep/gentle comparison pair at M={mach}")
        elif float(steep["cd_afterbody_total"]) <= float(gentle["cd_afterbody_total"]):
            errors.append(
                f"Steep L/dD=0.963 afterbody CD ({steep['cd_afterbody_total']}) "
                f"did not exceed gentle L/dD=4.71 ({gentle['cd_afterbody_total']}) at M={mach}"
            )

    summary = {
        "axi_json": args.axi_json,
        "cases_checked": len(cases),
        "surface_vs_breakdown_max_diff_pct": {
            "pressure": round(max_p_diff_pct, 4),
            "friction": round(max_v_diff_pct, 4),
        },
        "residual_and_wall_summary": {
            "cases_meeting_rms_rho_target_minus_7_8": sum(1 for r in rms_vals if r <= -7.8),
            "rms_rho_min": round(min(rms_vals), 3) if rms_vals else None,
            "rms_rho_max": round(max(rms_vals), 3) if rms_vals else None,
            "yplus_median_max": round(max(yp_med_vals), 3) if yp_med_vals else None,
            "yplus_max_overall": round(max(yp_max_vals), 3) if yp_max_vals else None,
        },
        "grid_refinement": gci_report,
        "errors": errors,
        "passed": len(errors) == 0,
    }
    print(json.dumps(summary, indent=2))
    if errors:
        sys.exit(1)


if __name__ == "__main__":
    main()
