#!/usr/bin/env python3
"""
Wave 4 — Analytical vs. Converged Viscous SST SU2 Phase 4b Comparison.

Reads `docs/internal/2.1-validation/wave4-su2-phase4b-results.json` and computes
exact analytical comparisons against Astraea's shipped calibrated drag equations:
  1. Subsonic steep boattail (`crates/astraea-core/src/calibrated/drag_subsonic.rs`):
     Niskanen §3.4.3 linear factor gamma(L/dD) * Hoerner forebody base pressure
     (0.029 / sqrt(ms + mt)) * annular_area_ratio vs. SU2 SST surface-integrated
     boattail pressure drag `surface_cd_p_boattail` and separation fraction.
  2. High-Mach supersonic coast (`crates/astraea-core/src/calibrated/friction.rs` &
     `drag_supersonic.rs`): turbulent flat-plate compressible skin friction
     Cf_inc / (1 + 0.144 M^2)^0.65 vs. SU2 SST viscous skin-friction drag `cd_forebody_friction`,
     plus wave pressure drag trends from M = 2.5 to M = 5.0.
"""

from __future__ import annotations

import argparse
import json
import math
from typing import Dict, List


def astraea_subsonic_boattail_model(l_over_dd: float, base_ratio: float, cd_f_forebody: float) -> Dict[str, float]:
    """Reproduce crates/astraea-core/src/calibrated/drag_subsonic.rs:365-384 (RansMatrixA)."""
    if l_over_dd <= 1.0:
        gamma = 1.0
    elif l_over_dd >= 3.0:
        gamma = 0.0
    else:
        gamma = (3.0 - l_over_dd) / 2.0
    cd_base_fore = 0.029 / math.sqrt(max(cd_f_forebody, 1e-4))
    annular_area_ratio = 1.0 - base_ratio ** 2
    cd_bt = gamma * cd_base_fore * annular_area_ratio
    return {
        "gamma": round(gamma, 4),
        "cd_base_fore": round(cd_base_fore, 5),
        "annular_area_ratio": round(annular_area_ratio, 4),
        "astraea_cd_boattail": round(cd_bt, 5),
    }


def astraea_supersonic_base_cd(mach: float, base_ratio: float, sting_ratio: float) -> float:
    """Reproduce crates/astraea-core/src/calibrated/drag_supersonic.rs:61-65 power-off base drag."""
    if mach <= 1.15:
        cp_b = -0.21
    elif mach <= 6.0:
        cp_b = -(0.34464 - 0.14358 * mach + 0.024909 * mach * mach - 0.0015993 * mach ** 3)
    else:
        cp_b = -0.0344
    # Full base area ratio vs annulus outside sting
    return -cp_b * (base_ratio ** 2 - sting_ratio ** 2)


def astraea_supersonic_friction(mach: float, re_l: float, wetted_over_ref: float) -> float:
    """Reproduce crates/astraea-core/src/calibrated/friction.rs turbulent compressible Cf."""
    # Prandtl-Schlichting incompressible turbulent Cf for smooth body at Re_L:
    cf_inc = 0.455 / (math.log10(re_l) ** 2.58)
    # Barrowman/RASAero compressibility factor in friction.rs above M 2:
    comp = (1.0 + 0.144 * mach * mach) ** (-0.65)
    return cf_inc * comp * wetted_over_ref


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--axi-json", default="docs/internal/2.1-validation/wave4-su2-phase4b-results.json")
    ap.add_argument("--out-json", default=None)
    args = ap.parse_args()

    data = json.load(open(args.axi_json, "r", encoding="utf-8"))
    cases: List[Dict[str, object]] = data["cases"]

    boattail_cmp = []
    high_mach_cmp = []

    # Exact mesh-integrated forebody wetted-area / frontal-area ratios (2*pi*y*ds / pi*R^2):
    # vk_cyl_ld10: 33.0707 (Von Karman fn=5 + 5D cylinder); togive_cyl_ld10: 36.1317 (3:1 tangent ogive + 7D cylinder).
    wetted_ratio = {"vk_cyl_ld10": 33.0707, "togive_cyl_ld10": 36.1317}

    for c in cases:
        if c["group"] == "steep_subsonic_boattail" and c["grid_level"] == "medium":
            model = astraea_subsonic_boattail_model(
                float(c["boattail_L_over_dD"]),
                float(c["base_diameter_ratio"]),
                float(c["cd_forebody_friction"]),
            )
            su2_bt = float(c["surface_cd_p_boattail"])
            delta = su2_bt - model["astraea_cd_boattail"]
            boattail_cmp.append({
                "case_id": c["case_id"],
                "L_over_dD": c["boattail_L_over_dD"],
                "half_angle_deg": c["boattail_half_angle_deg"],
                "mach": c["mach"],
                "su2_cd_forebody": c["cd_forebody_total"],
                "su2_cd_p_boattail": su2_bt,
                "su2_sep_fraction": c["boattail_sep_fraction"],
                **model,
                "su2_minus_astraea_bt": round(delta, 5),
                "ratio_su2_over_astraea": round(su2_bt / model["astraea_cd_boattail"], 3) if model["astraea_cd_boattail"] > 1e-6 else None,
            })
        elif c["group"] == "high_mach_coast" and c["grid_level"] == "medium":
            fam = str(c["family"])
            m = float(c["mach"])
            re_l = float(c["reynolds_L"])
            cd_f_model = astraea_supersonic_friction(m, re_l, wetted_ratio[fam])
            cd_f_su2 = float(c["cd_forebody_friction"])
            # vk_cyl_ld10 and togive_cyl_ld10 both have base_ratio=1.0, sting_ratio=0.25 (annulus area ratio = 0.9375)
            sting_ratio = 0.25 * float(c["base_diameter_ratio"])
            cd_base_model = astraea_supersonic_base_cd(m, float(c["base_diameter_ratio"]), sting_ratio)
            ann_ratio = float(c["base_diameter_ratio"]) ** 2 - sting_ratio ** 2
            su2_minus_cp_b = -float(c["base_cp_avg"]) if c.get("base_cp_avg") is not None else None
            astraea_minus_cp_b = cd_base_model / ann_ratio if ann_ratio > 0 else None
            high_mach_cmp.append({
                "case_id": c["case_id"],
                "family": fam,
                "mach": m,
                "wetted_over_ref": wetted_ratio[fam],
                "su2_cd_forebody": c["cd_forebody_total"],
                "su2_cd_wave_pressure": c["cd_forebody_pressure"],
                "su2_cd_friction": cd_f_su2,
                "su2_cd_base_annulus": c["base_cd_annulus"],
                "su2_minus_cp_base": round(su2_minus_cp_b, 5) if su2_minus_cp_b is not None else None,
                "astraea_cd_base_annulus_est": round(cd_base_model, 5),
                "astraea_minus_cp_base": round(astraea_minus_cp_b, 5) if astraea_minus_cp_b is not None else None,
                "astraea_cd_friction_est": round(cd_f_model, 5),
                "friction_diff_pct": round(100.0 * (cd_f_model / cd_f_su2 - 1.0), 2) if cd_f_su2 > 0 else None,
                "base_diff_pct": round(100.0 * (cd_base_model / float(c["base_cd_annulus"]) - 1.0), 2) if c.get("base_cd_annulus") else None,
            })

    out = {
        "steep_subsonic_boattail_comparison": boattail_cmp,
        "high_mach_coast_comparison": high_mach_cmp,
    }
    if args.out_json:
        with open(args.out_json, "w", encoding="utf-8") as f:
            json.dump(out, f, indent=2)
            f.write("\n")

    print("=== Steep Subsonic Boattail: SU2 Viscous SST vs Astraea RansMatrixA ===")
    print("| Case | L/dD | Angle | Mach | SU2 CD_tot | SU2 bt_p | Sep% | Astraea bt_p | Diff | Ratio |")
    print("|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|")
    for r in boattail_cmp:
        sep = f"{100*r['su2_sep_fraction']:.1f}%" if r["su2_sep_fraction"] is not None else "—"
        rat = f"{r['ratio_su2_over_astraea']:.2f}x" if r["ratio_su2_over_astraea"] is not None else "inf"
        print(f"| {r['case_id']} | {r['L_over_dD']} | {r['half_angle_deg']}° | {r['mach']:.2f} | {r['su2_cd_forebody']:.5f} | {r['su2_cd_p_boattail']:.5f} | {sep} | {r['astraea_cd_boattail']:.5f} | {r['su2_minus_astraea_bt']:+.5f} | {rat} |")

    print("\n=== High-Mach Coast (M 2.5–5.0): SU2 Viscous SST vs Astraea Compressible Friction & Base ===")
    print("| Case | Mach | SU2 CD_tot | SU2 Wave | SU2 Friction | Astraea Cf Est | Fric Diff | SU2 Base Ann | Astraea Base Ann | Base Diff |")
    print("|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|")
    for r in high_mach_cmp:
        bd = f"{r['su2_cd_base_annulus']:.5f}" if r["su2_cd_base_annulus"] is not None else "—"
        bdiff = f"{r['base_diff_pct']:+.2f}%" if r["base_diff_pct"] is not None else "—"
        print(f"| {r['case_id']} | {r['mach']:.2f} | {r['su2_cd_forebody']:.5f} | {r['su2_cd_wave_pressure']:.5f} | {r['su2_cd_friction']:.5f} | {r['astraea_cd_friction_est']:.5f} | {r['friction_diff_pct']:+.2f}% | {bd} | {r['astraea_cd_base_annulus_est']:.5f} | {bdiff} |")


if __name__ == "__main__":
    main()
