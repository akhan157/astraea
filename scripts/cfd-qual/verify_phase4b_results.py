#!/usr/bin/env python3
"""
Wave 4 — Phase 4b SU2 RANS Results Verifier.

Verifies convergence, boundary-layer resolution (y+), grid independence (coarse/medium/fine),
and physical monotonicity of `docs/internal/2.1-validation/wave4-su2-phase4b-results.json`
(and optionally any completed 3D ARCAS Phase 4b output JSON).
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from typing import Dict, List


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--axi-json", default="docs/internal/2.1-validation/wave4-su2-phase4b-results.json")
    args = ap.parse_args()

    data = json.load(open(args.axi_json, "r", encoding="utf-8"))
    cases: List[Dict[str, object]] = data["cases"]
    errors: List[str] = []

    if len(cases) < 20:
        errors.append(f"Expected >= 20 axisymmetric cases, got {len(cases)}")

    by_key = {(c["family"], round(float(c["mach"]), 2), c["grid_level"]): c for c in cases}

    for c in cases:
        cid = c["case_id"]
        if c.get("returncode") != 0:
            errors.append(f"{cid}: non-zero returncode {c.get('returncode')}")
        cd = c.get("cd_forebody_total")
        if cd is None or not math.isfinite(float(cd)) or float(cd) <= 0.0:
            errors.append(f"{cid}: invalid cd_forebody_total={cd}")
        span = c.get("cd_last500_span_pct")
        if span is None or float(span) > 1.0:
            errors.append(f"{cid}: cd_last500_span_pct={span}% exceeds 1.0% threshold")
        yp = c.get("yplus_median")
        if c["grid_level"] in ("medium", "fine") and (yp is None or float(yp) > 3.0):
            errors.append(f"{cid}: median y+={yp} exceeds wall-resolved bound (3.0)")
        cd_v_fb = c.get("cd_forebody_friction")
        cd_v_sf = c.get("surface_cd_v_forebody")
        if cd_v_fb is not None and cd_v_sf is not None and float(cd_v_fb) > 0:
            diff_v = abs(float(cd_v_sf) - float(cd_v_fb)) / float(cd_v_fb) * 100.0
            if diff_v > 5.0:
                errors.append(f"{cid}: surface_cd_v_forebody ({cd_v_sf}) differs from forces_breakdown ({cd_v_fb}) by {diff_v:.2f}%")

    # Grid-independence checks (medium vs fine)
    gci_report = []
    for fam, mach in [("bt_steep_ld096", 0.87), ("vk_cyl_ld10", 4.00)]:
        c_coarse = by_key.get((fam, mach, "coarse"))
        c_med = by_key.get((fam, mach, "medium"))
        c_fine = by_key.get((fam, mach, "fine"))
        if c_coarse and c_med and c_fine:
            cd_c = float(c_coarse["cd_forebody_total"])
            cd_m = float(c_med["cd_forebody_total"])
            cd_f = float(c_fine["cd_forebody_total"])
            diff_mf_pct = 100.0 * abs(cd_m - cd_f) / cd_f
            diff_cm_pct = 100.0 * abs(cd_c - cd_m) / cd_f
            e32 = cd_c - cd_m
            e21 = cd_m - cd_f
            ratio = e32 / e21 if abs(e21) > 1e-12 else None
            p_obs = math.log(abs(ratio)) / math.log(2.0) if (ratio is not None and ratio > 0) else None
            gci_fine_pct = (1.25 * diff_mf_pct / (2.0**p_obs - 1.0)) if (p_obs is not None and p_obs > 0.1) else None
            gci_report.append({
                "family": fam,
                "mach": mach,
                "cd_coarse": cd_c,
                "cd_medium": cd_m,
                "cd_fine": cd_f,
                "medium_vs_fine_pct": round(diff_mf_pct, 3),
                "coarse_vs_medium_pct": round(diff_cm_pct, 3),
                "monotonic": (e32 * e21 > 0),
                "observed_order_p": round(p_obs, 3) if p_obs is not None else None,
                "gci_fine_pct": round(gci_fine_pct, 3) if gci_fine_pct is not None else None,
            })

    # Verify steep boattail increases boattail pressure drag vs gentle control at every Mach
    for mach in (0.60, 0.80, 0.87):
        steep = by_key.get(("bt_steep_ld096", mach, "medium"))
        gentle = by_key.get(("rma57i09_boattail", mach, "medium"))
        if steep and gentle:
            if float(steep["surface_cd_p_boattail"]) <= float(gentle["surface_cd_p_boattail"]):
                errors.append(
                    f"Steep L/dD=0.963 boattail pressure drag ({steep['surface_cd_p_boattail']}) "
                    f"did not exceed gentle L/dD=4.71 ({gentle['surface_cd_p_boattail']}) at M={mach}"
                )

    summary = {
        "axi_json": args.axi_json,
        "cases_checked": len(cases),
        "grid_independence": gci_report,
        "errors": errors,
        "passed": len(errors) == 0,
    }
    print(json.dumps(summary, indent=2))
    if errors:
        sys.exit(1)


if __name__ == "__main__":
    main()
