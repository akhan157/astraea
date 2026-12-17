#!/usr/bin/env python3
"""
Wave 4 — Controlled Smooth-Wall Analytical Diagnostics vs. Viscous SST SU2 Phase 4b.

Reads `docs/internal/2.1-validation/wave4-su2-phase4b-results.json` and computes
controlled analytical diagnostics against the smooth, forced-turbulent branch of
Astraea's shipped calibrated drag equations (roughness cutoffs and the laminar-
turbulent `-1700/Re` transition term in `friction.rs` are explicitly omitted so
comparisons match the smooth-wall SST boundary condition):
  1. Subsonic afterbody comparison (`drag_subsonic.rs:344-385`, `RansMatrixA`):
     compares total SU2 afterbody drag (`surface_cd_p_boattail + base_cd_annulus`)
     against Astraea's smooth forced-turbulent `mt_boattail + mr_annulus` using
     exact `ms + mt` (`mt = ms * (60 / (L/D)^3 + 0.0025 * (L/D))`).
  2. High-Mach coast diagnostic (`friction.rs:30-48` smooth forced-turbulent branch
     & `drag_supersonic.rs:61-72` power-off base pressure): compares smooth-wall
     compressible skin friction `Cf_inc / (1 + 0.144 M^2)^0.65` and sting-annulus
     base drag, plus Richardson extrapolation of the 3-level M=4.0 base sequence.
"""

from __future__ import annotations

import argparse
import json
import math
from typing import Dict, List


def astraea_smooth_forced_turb_cf(re_l: float, mach: float) -> float:
    """Smooth, forced-turbulent branch of crates/astraea-core/src/calibrated/friction.rs."""
    cf = 0.455 / (math.log10(max(re_l, 1e4)) ** 2.58)
    if mach >= 1.05:
        if mach <= 2.0:
            cf *= 1.0 - 0.256 * (mach - 1.0)
        elif mach <= 10.0:
            cf /= (1.0 + 0.144 * mach * mach) ** 0.65
        else:
            cf *= 0.1691
    return cf


def astraea_subsonic_afterbody_diagnostic(
    l_over_dd: float,
    base_ratio: float,
    sting_ratio: float,
    re_l: float,
    mach: float,
    fineness_ld: float,
    wetted_over_ref: float,
) -> Dict[str, float]:
    """Smooth forced-turbulent branch of drag_subsonic.rs:344-385 (ms + mt, mr, mt_boattail)."""
    cf = astraea_smooth_forced_turb_cf(re_l, mach)
    ms = cf * wetted_over_ref
    mt = ms * (60.0 / (fineness_ld ** 3) + 0.0025 * fineness_ld)
    ms_plus_mt = ms + mt

    if l_over_dd <= 1.0:
        gamma = 1.0
    elif l_over_dd >= 3.0:
        gamma = 0.0
    else:
        gamma = (3.0 - l_over_dd) / 2.0

    cd_base_fore = 0.029 / math.sqrt(max(ms_plus_mt, 1e-6))
    annular_bt_ratio = 1.0 - base_ratio ** 2
    mt_boattail = gamma * cd_base_fore * annular_bt_ratio
    # Full base drag mr = 0.029 * (D_B/D)^3 / sqrt(ms + mt), scaled to sting-annulus fraction
    # (1 - (d_sting / D_B)^2) for direct comparison against SU2's sting-annulus base integral.
    mr_full_base = 0.029 * (base_ratio ** 3) / math.sqrt(max(ms_plus_mt, 1e-6))
    sting_area_factor = 1.0 - (sting_ratio / base_ratio) ** 2 if base_ratio > 0 else 1.0
    mr_annulus = mr_full_base * sting_area_factor

    return {
        "ms_smooth_turb": round(ms, 5),
        "mt_body_pressure": round(mt, 5),
        "ms_plus_mt": round(ms_plus_mt, 5),
        "gamma": round(gamma, 4),
        "astraea_mt_boattail": round(mt_boattail, 5),
        "astraea_mr_full_base": round(mr_full_base, 5),
        "astraea_mr_annulus": round(mr_annulus, 5),
        "astraea_afterbody_annulus": round(mt_boattail + mr_annulus, 5),
    }


def astraea_supersonic_base_cd(mach: float, base_ratio: float, sting_ratio: float) -> float:
    """Reproduce crates/astraea-core/src/calibrated/drag_supersonic.rs:61-65 power-off base drag."""
    if mach <= 1.15:
        cp_b = -0.21
    elif mach <= 6.0:
        cp_b = -(0.34464 - 0.14358 * mach + 0.024909 * mach * mach - 0.0015993 * mach ** 3)
    else:
        cp_b = -0.0344
    return -cp_b * (base_ratio ** 2 - sting_ratio ** 2)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--axi-json", default="docs/internal/2.1-validation/wave4-su2-phase4b-results.json")
    ap.add_argument("--out-json", default=None)
    args = ap.parse_args()

    data = json.load(open(args.axi_json, "r", encoding="utf-8"))
    cases: List[Dict[str, object]] = data["cases"]

    # Mesh-integrated forebody wetted-area / frontal-area ratios (2*pi*y*ds / pi*R^2)
    # Note: shipped frustum/ogive approximations give ~33.413 for vk_cyl_ld10 and ~36.132 for togive_cyl_ld10.
    wetted_ratio = {
        "bt_steep_ld096": 32.92,
        "bt_steep_ld200": 32.78,
        "bt_steep_ld300": 32.66,
        "rma57i09_boattail": 31.86,
        "vk_cyl_ld10": 33.0707,
        "togive_cyl_ld10": 36.1317,
    }

    boattail_cmp = []
    high_mach_cmp = []
    by_id = {str(c["case_id"]): c for c in cases}

    for c in cases:
        fam = str(c["family"])
        m = float(c["mach"])
        re_l = float(c["reynolds_L"])
        if c["group"] == "steep_subsonic_boattail" and c["grid_level"] == "medium":
            base_r = float(c["base_diameter_ratio"])
            sting_r = 0.4347826 * base_r  # matched d_sting / D_B = 0.435 across all 4 subsonic bodies
            diag = astraea_subsonic_afterbody_diagnostic(
                l_over_dd=float(c["boattail_L_over_dD"]),
                base_ratio=base_r,
                sting_ratio=sting_r,
                re_l=re_l,
                mach=m,
                fineness_ld=float(c["length_m"]) / float(c["diameter_m"]),
                wetted_over_ref=wetted_ratio[fam],
            )
            su2_bt = float(c["surface_cd_p_boattail"])
            su2_base = float(c["base_cd_annulus"])
            su2_aft = float(c["cd_afterbody_total"])
            boattail_cmp.append({
                "case_id": c["case_id"],
                "L_over_dD": c["boattail_L_over_dD"],
                "half_angle_deg": c["boattail_half_angle_deg"],
                "mach": m,
                "rms_rho": c["rms_rho"],
                "su2_cd_forebody": c["cd_forebody_total"],
                "su2_cd_p_boattail": su2_bt,
                "su2_cd_base_annulus": su2_base,
                "su2_cd_afterbody": su2_aft,
                "su2_sep_fraction_area": c["boattail_sep_fraction_area"],
                **diag,
                "su2_minus_astraea_afterbody": round(su2_aft - diag["astraea_afterbody_annulus"], 5),
                "su2_minus_astraea_bt_only": round(su2_bt - diag["astraea_mt_boattail"], 5),
            })
        elif c["group"] == "high_mach_coast" and c["grid_level"] == "medium":
            cd_f_model = astraea_smooth_forced_turb_cf(re_l, m) * wetted_ratio[fam]
            cd_f_su2 = float(c["cd_forebody_friction"])
            sting_ratio = 0.25 * float(c["base_diameter_ratio"])
            cd_base_model = astraea_supersonic_base_cd(m, float(c["base_diameter_ratio"]), sting_ratio)
            cd_base_su2 = float(c["base_cd_annulus"])
            cd_wave_su2 = float(c["cd_forebody_pressure"])
            # Hybrid total holding SU2 wave pressure fixed (no analytical wave model compared here)
            su2_total = float(c["cd_forebody_total"]) + cd_base_su2
            hybrid_total = cd_wave_su2 + cd_f_model + cd_base_model
            high_mach_cmp.append({
                "case_id": c["case_id"],
                "family": fam,
                "mach": m,
                "wetted_over_ref": wetted_ratio[fam],
                "su2_cd_forebody": c["cd_forebody_total"],
                "su2_cd_wave_pressure": cd_wave_su2,
                "su2_cd_friction": cd_f_su2,
                "su2_cd_base_annulus": cd_base_su2,
                "astraea_smooth_turb_friction_est": round(cd_f_model, 5),
                "astraea_cd_base_annulus_est": round(cd_base_model, 5),
                "friction_diff_pct": round(100.0 * (cd_f_model / cd_f_su2 - 1.0), 2),
                "base_diff_pct": round(100.0 * (cd_base_model / cd_base_su2 - 1.0), 2),
                "hybrid_su2_wave_plus_astraea_fric_base_diff_pct": round(100.0 * (hybrid_total / su2_total - 1.0), 2),
            })

    # Richardson extrapolation for vk_cyl_ld10 @ M=4.0 base drag (coarse/medium/fine)
    vk_c = by_id.get("vk_cyl_ld10_M400_coarse")
    vk_m = by_id.get("vk_cyl_ld10_M400_medium")
    vk_f = by_id.get("vk_cyl_ld10_M400_fine")
    m4_base_richardson = None
    if vk_c and vk_m and vk_f:
        bc, bm, bf = float(vk_c["base_cd_annulus"]), float(vk_m["base_cd_annulus"]), float(vk_f["base_cd_annulus"])
        p_b = math.log((bc - bm) / (bm - bf)) / math.log(2.0)
        b_ext = bf + (bf - bm) / (2.0**p_b - 1.0)
        b_ast = astraea_supersonic_base_cd(4.0, 1.0, 0.25)
        m4_base_richardson = {
            "coarse": bc,
            "medium": bm,
            "fine": bf,
            "observed_order_p": round(p_b, 3),
            "richardson_extrapolated_base_cd": round(b_ext, 5),
            "astraea_cd_base_annulus_est": round(b_ast, 5),
            "astraea_vs_extrapolated_pct": round(100.0 * (b_ast / b_ext - 1.0), 2),
        }

    out = {
        "diagnostic_note": "Controlled smooth forced-turbulent branch of friction.rs / drag_subsonic.rs / drag_supersonic.rs; excludes roughness cutoffs and -1700/Re transition.",
        "steep_subsonic_afterbody_diagnostic": boattail_cmp,
        "high_mach_coast_diagnostic": high_mach_cmp,
        "vk_m400_base_richardson": m4_base_richardson,
    }
    if args.out_json:
        with open(args.out_json, "w", encoding="utf-8") as f:
            json.dump(out, f, indent=2)
            f.write("\n")

    print("=== Steep Subsonic Afterbody (Boattail + Base): SU2 SST vs Astraea Smooth Forced-Turb ===")
    print("| Case | L/dD | Mach | rms[Rho] | SU2 bt_p | SU2 base | SU2 aft | Ast bt | Ast aft | Aft Diff | Sep Area |")
    print("|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|")
    for r in boattail_cmp:
        print(
            f"| {r['case_id']} | {r['L_over_dD']} | {r['mach']:.2f} | {r['rms_rho']:.2f} | "
            f"{r['su2_cd_p_boattail']:.5f} | {r['su2_cd_base_annulus']:.5f} | {r['su2_cd_afterbody']:.5f} | "
            f"{r['astraea_mt_boattail']:.5f} | {r['astraea_afterbody_annulus']:.5f} | "
            f"{r['su2_minus_astraea_afterbody']:+.5f} | {100*r['su2_sep_fraction_area']:.1f}% |"
        )

    print("\n=== High-Mach Coast (M 2.5-5.0): SU2 SST vs Astraea Smooth Forced-Turb Friction & Base ===")
    print("| Case | Mach | SU2 Wave | SU2 Fric | Ast Fric | Fric Diff | SU2 Base | Ast Base | Base Diff | Hybrid Tot Diff |")
    print("|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|")
    for r in high_mach_cmp:
        print(
            f"| {r['case_id']} | {r['mach']:.2f} | {r['su2_cd_wave_pressure']:.5f} | {r['su2_cd_friction']:.5f} | "
            f"{r['astraea_smooth_turb_friction_est']:.5f} | {r['friction_diff_pct']:+.2f}% | "
            f"{r['su2_cd_base_annulus']:.5f} | {r['astraea_cd_base_annulus_est']:.5f} | {r['base_diff_pct']:+.2f}% | "
            f"{r['hybrid_su2_wave_plus_astraea_fric_base_diff_pct']:+.2f}% |"
        )
    if m4_base_richardson:
        print("\n=== vk_cyl_ld10 @ M=4.00 Base Drag Richardson Extrapolation ===")
        print(json.dumps(m4_base_richardson, indent=2))


if __name__ == "__main__":
    main()
