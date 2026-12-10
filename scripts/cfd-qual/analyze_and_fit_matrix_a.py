#!/usr/bin/env python3
"""
Complete quantitative analysis, 3-way comparison (SU2 8.5.0 vs Astraea `calibrated` vs NTRS),
and Leave-One-Geometry-Out Cross-Validation (LOGO-CV) surrogate fitting for Astraea 1.1 Track 2 Phase 3:

  1. Component-Decomposed, C1-Continuous, Strictly Monotonic Transonic Drag-Rise S-Curve:
       - Nose wave-drag S-curve `f_nose(M; delta_theta_shoulder)` on M in [0.85, 1.05]
       - Boattail drag-rise S-curve `f_bt(M; juncture_sharp)` on M in [0.80, 1.05]
       - Plus single-ramp drop-in `f_total(M; ...)` for direct comparison against current `drag_transonic.rs`
  2. Physics-Grounded Supersonic Boattail Wave/Pressure-Drag Surrogate on M in [1.05, 2.00]:
       - Axisymmetric Ackeret/Prandtl-Meyer scaling: tan(beta) * (1 - (D_B/D)^2) / sqrt(M^2 - 1 + c_m^2)
       - Distinguishing sharp conical boattails vs smooth zero-slope Karman/ogive boattails
  3. Independent Verification against:
       - NACA RM A57I09 Fig. 13 (boattail foredrag C_DF, 11 clean Machs)
       - NACA RM A57I09 Fig. 15 (trip-free boattail pressure drag C_D_BT, 11 clean Machs)
       - NACA RM A57I09 Fig. 17 (cylindrical model foredrag C_DF, M = 0.60, 1.00, 1.40)
       - Fine-mesh (70,656 quads) verification check on `vk_conical_bt8` at M = 1.20

STRICT SCIENTIFIC DISCIPLINE:
  - ZERO fitting to B1-B14 flight telemetry!
  - Trained & LOGO-CV validated strictly on SU2 8.5.0 wall-resolved RANS + verified NTRS data.
"""

from __future__ import annotations

import csv
import json
import math
import os
import re
from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

import numpy as np


INCH = 0.0254
L_BODY = 20.0 * INCH  # 0.508 m
R_MAX = 1.0 * INCH    # 0.0254 m
A_REF = math.pi * R_MAX ** 2


@dataclass(frozen=True)
class FamilyGeom:
    name: str
    nose_type: str
    f_n: float
    nose_shoulder_deg: float  # slope discontinuity at nose-cylinder juncture (0 for VK/TO, atan(1/(2 f_n)) for cone)
    bt_type: str              # "none", "karman", "conical"
    bt_angle_deg: float       # chord half-angle atan((D - D_B) / (2 L_bt))
    bt_sharp_juncture: bool   # True for conical, False for smooth tangent Karman/ogive
    db_over_d: float
    l_bt_over_d: float
    x_nose_end_m: float
    x_bt_start_m: float
    sting_over_db: float


FAMILIES: Dict[str, FamilyGeom] = {
    "rma57i09_boattail": FamilyGeom(
        name="rma57i09_boattail",
        nose_type="vonkarman",
        f_n=5.0,
        nose_shoulder_deg=0.0,
        bt_type="karman",
        bt_angle_deg=math.degrees(math.atan((1.0 - 0.575) / 4.0)),
        bt_sharp_juncture=False,
        db_over_d=0.575,
        l_bt_over_d=2.0,
        x_nose_end_m=10.0 * INCH,
        x_bt_start_m=16.0 * INCH,
        sting_over_db=0.435,
    ),
    "vk_cyl_ld10": FamilyGeom(
        name="vk_cyl_ld10",
        nose_type="vonkarman",
        f_n=5.0,
        nose_shoulder_deg=0.0,
        bt_type="none",
        bt_angle_deg=0.0,
        bt_sharp_juncture=False,
        db_over_d=1.0,
        l_bt_over_d=0.0,
        x_nose_end_m=10.0 * INCH,
        x_bt_start_m=20.0 * INCH,
        sting_over_db=0.25,
    ),
    "togive_cyl_ld10": FamilyGeom(
        name="togive_cyl_ld10",
        nose_type="tangent_ogive",
        f_n=3.0,
        nose_shoulder_deg=0.0,
        bt_type="none",
        bt_angle_deg=0.0,
        bt_sharp_juncture=False,
        db_over_d=1.0,
        l_bt_over_d=0.0,
        x_nose_end_m=6.0 * INCH,
        x_bt_start_m=20.0 * INCH,
        sting_over_db=0.25,
    ),
    "cone_cyl_ld10": FamilyGeom(
        name="cone_cyl_ld10",
        nose_type="cone",
        f_n=3.0,
        nose_shoulder_deg=math.degrees(math.atan(1.0 / 6.0)),  # 9.4623 deg
        bt_type="none",
        bt_angle_deg=0.0,
        bt_sharp_juncture=False,
        db_over_d=1.0,
        l_bt_over_d=0.0,
        x_nose_end_m=6.0 * INCH,
        x_bt_start_m=20.0 * INCH,
        sting_over_db=0.25,
    ),
    "vk_conical_bt8": FamilyGeom(
        name="vk_conical_bt8",
        nose_type="vonkarman",
        f_n=5.0,
        nose_shoulder_deg=0.0,
        bt_type="conical",
        bt_angle_deg=math.degrees(math.atan((1.0 - 0.72) / 2.0)),  # 7.9696 deg
        bt_sharp_juncture=True,
        db_over_d=0.72,
        l_bt_over_d=1.0,
        x_nose_end_m=10.0 * INCH,
        x_bt_start_m=18.0 * INCH,
        sting_over_db=0.435,
    ),
    "vk_conical_bt12": FamilyGeom(
        name="vk_conical_bt12",
        nose_type="vonkarman",
        f_n=5.0,
        nose_shoulder_deg=0.0,
        bt_type="conical",
        bt_angle_deg=12.0,
        bt_sharp_juncture=True,
        db_over_d=0.65,
        l_bt_over_d=(1.0 - 0.65) / (2.0 * math.tan(math.radians(12.0))),
        x_nose_end_m=10.0 * INCH,
        x_bt_start_m=20.0 * INCH - (1.0 - 0.65) * INCH / math.tan(math.radians(12.0)),
        sting_over_db=0.435,
    ),
}

# Verified NACA RM A57I09 wind-tunnel datasets (digitized from 300-DPI NTRS 19930089881)
NACA_FIG13_BT_CDF = {
    0.60: 0.1314, 0.80: 0.1401, 0.90: 0.1503, 0.925: 0.1588, 0.95: 0.1716,
    0.975: 0.2118, 1.00: 0.2404, 1.025: 0.2494, 1.05: 0.2403, 1.20: 0.2381, 1.40: 0.2203,
}
NACA_FIG15_BT_CDBT = {
    0.60: 0.0190, 0.80: 0.0224, 0.90: 0.0005, 0.925: 0.0190, 0.95: 0.0288,
    0.975: 0.0607, 1.00: 0.0927, 1.025: 0.1263, 1.05: 0.1246, 1.20: 0.0979, 1.40: 0.0739,
}
NACA_FIG17_CYL_CDF = {0.60: 0.1268, 1.00: 0.1661, 1.40: 0.1556}


def nelder_mead_bounded(
    fn,
    x0: List[float],
    bounds: List[Tuple[float, float]],
    max_iter: int = 1600,
    tol: float = 1e-11,
) -> np.ndarray:
    """Zero-dependency pure-NumPy bounded Nelder-Mead optimizer."""
    lo = np.array([b[0] for b in bounds], dtype=np.float64)
    hi = np.array([b[1] for b in bounds], dtype=np.float64)
    x_init = np.clip(np.array(x0, dtype=np.float64), lo, hi)
    n = len(x_init)

    def eval_clamped(v: np.ndarray) -> float:
        vc = np.clip(v, lo, hi)
        pen = 1e4 * float(np.sum((v - vc) ** 2))
        return float(fn(vc)) + pen

    simplex = np.tile(x_init, (n + 1, 1))
    for i in range(n):
        step = 0.08 * (hi[i] - lo[i])
        simplex[i + 1, i] = min(hi[i], x_init[i] + step) if x_init[i] + step <= hi[i] else max(lo[i], x_init[i] - step)
    fvals = np.array([eval_clamped(v) for v in simplex])

    for _ in range(max_iter):
        order = np.argsort(fvals)
        simplex = simplex[order]
        fvals = fvals[order]
        if fvals[-1] - fvals[0] < tol and np.max(np.abs(simplex[-1] - simplex[0])) < 1e-8:
            break
        centroid = np.mean(simplex[:-1], axis=0)
        xr = centroid + 1.0 * (centroid - simplex[-1])
        fr = eval_clamped(xr)
        if fvals[0] <= fr < fvals[-2]:
            simplex[-1], fvals[-1] = xr, fr
        elif fr < fvals[0]:
            xe = centroid + 2.0 * (xr - centroid)
            fe = eval_clamped(xe)
            if fe < fr:
                simplex[-1], fvals[-1] = xe, fe
            else:
                simplex[-1], fvals[-1] = xr, fr
        else:
            xc = centroid + 0.5 * (simplex[-1] - centroid)
            fc = eval_clamped(xc)
            if fc < fvals[-1]:
                simplex[-1], fvals[-1] = xc, fc
            else:
                for i in range(1, n + 1):
                    simplex[i] = simplex[0] + 0.5 * (simplex[i] - simplex[0])
                    fvals[i] = eval_clamped(simplex[i])
    return np.clip(simplex[0], lo, hi)


def scurve_c1(m: np.ndarray, m0: float, m1: float, m50: float, steep_a: float) -> np.ndarray:
    """
    Exact C1-continuous, strictly monotonic rational-power S-curve on [m0, m1]:
      f(m <= m0) = 0, f(m >= m1) = 1, f'(m0) = f'(m1) = 0 (for steep_a > 1),
      f(m50) = 0.5 exactly!
    """
    m = np.asarray(m, dtype=np.float64)
    u = np.clip((m - m0) / (m1 - m0), 0.0, 1.0)
    u50 = np.clip((m50 - m0) / (m1 - m0), 0.05, 0.95)
    c = u50 / (1.0 - u50)
    ua = np.power(u, steep_a)
    va = np.power(c * (1.0 - u), steep_a)
    return np.where(u <= 0.0, 0.0, np.where(u >= 1.0, 1.0, ua / (ua + va)))


def mach_tag(m: float) -> str:
    s = f"{m:.3f}".rstrip("0").rstrip(".")
    if "." not in s:
        s += ".0"
    if len(s.split(".")[1]) == 1:
        s += "0"
    return "M" + s.replace(".", "")


def parse_forces_breakdown(path: str) -> Dict[str, float]:
    txt = open(path, "r", encoding="utf-8").read()
    idx = txt.find("Surface name: forebody")
    sub = txt[idx:] if idx >= 0 else txt
    m = re.search(
        r"Total CD\s*(?:\([^)]*\))?:\s*([-+0-9.eE]+)\s*\|\s*Pressure\s*\([^)]*\):\s*([-+0-9.eE]+)\s*\|\s*Friction\s*\([^)]*\):\s*([-+0-9.eE]+)",
        sub,
    )
    if not m:
        raise RuntimeError(f"Could not parse Total CD in {path}")
    return {"CD": float(m.group(1)), "CDp": float(m.group(2)), "CDv": float(m.group(3))}


def parse_surface_flow(path: str, geom: FamilyGeom) -> Dict[str, float]:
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
    x, y, cp, yp = arr[:, 0], arr[:, 1], arr[:, 11], arr[:, 18]
    xm = 0.5 * (x[:-1] + x[1:])
    ym = 0.5 * (y[:-1] + y[1:])
    dy = np.diff(y)
    cpm = 0.5 * (cp[:-1] + cp[1:])
    m_nose = xm <= geom.x_nose_end_m + 1e-6
    m_bt = xm >= geom.x_bt_start_m - 1e-6
    cdp_nose = float(np.sum(2.0 * math.pi * ym[m_nose] * cpm[m_nose] * dy[m_nose]) / A_REF)
    cdp_bt = float(np.sum(2.0 * math.pi * ym[m_bt] * cpm[m_bt] * dy[m_bt]) / A_REF) if geom.bt_type != "none" else 0.0
    return {
        "yplus_mean": float(yp.mean()),
        "yplus_p95": float(np.percentile(yp, 95)),
        "yplus_max": float(yp.max()),
        "CDp_nose": cdp_nose,
        "CDp_boattail": cdp_bt,
    }


def locate_su2_dir(family: str, mach: float) -> Optional[str]:
    mt = mach_tag(mach)
    cand1 = f"/tmp/su2-qual/runs/matrix_a/{family}_{mt}"
    if os.path.exists(os.path.join(cand1, "forces_breakdown.dat")):
        return cand1
    if family == "rma57i09_boattail":
        c = "/tmp/su2-qual/runs/gci_M095_medium" if abs(mach - 0.95) < 1e-6 else f"/tmp/su2-qual/runs/sweep_med_{mt}"
        if os.path.exists(os.path.join(c, "forces_breakdown.dat")):
            return c
    return None


def collect_dataset() -> List[Dict[str, object]]:
    astraea = json.load(open("/tmp/su2-qual/diag/matrix_a_astraea.json", "r", encoding="utf-8"))
    ast_lookup: Dict[Tuple[str, float], Dict[str, object]] = {}
    for fam, rows in astraea.items():
        for r in rows:
            ast_lookup[(fam, round(float(r["mach"]), 4))] = r

    mach_grid = [0.80, 0.90, 0.95, 0.975, 1.00, 1.025, 1.05, 1.20, 1.40, 2.00]
    dataset = []
    for fam, geom in FAMILIES.items():
        for m in mach_grid:
            rdir = locate_su2_dir(fam, m)
            if rdir is None:
                continue
            prof = json.load(open(os.path.join(rdir, "profile.json"), "r", encoding="utf-8"))
            fb = parse_forces_breakdown(os.path.join(rdir, "forces_breakdown.dat"))
            sf = parse_surface_flow(os.path.join(rdir, "surface_flow.dat"), geom)
            ast = ast_lookup.get((fam, round(m, 4)), {})
            pc = ast.get("parsed_components", {}) or {}
            dataset.append({
                "family": fam,
                "nose_type": geom.nose_type,
                "f_n": geom.f_n,
                "nose_shoulder_deg": round(geom.nose_shoulder_deg, 4),
                "bt_type": geom.bt_type,
                "bt_angle_deg": round(geom.bt_angle_deg, 4),
                "bt_sharp_juncture": geom.bt_sharp_juncture,
                "db_over_d": geom.db_over_d,
                "l_bt_over_d": round(geom.l_bt_over_d, 4),
                "mach": m,
                "su2_CD_fore": fb["CD"],
                "su2_CDp": fb["CDp"],
                "su2_CDv": fb["CDv"],
                "su2_CDp_nose": sf["CDp_nose"],
                "su2_CDp_boattail": sf["CDp_boattail"],
                "su2_rms_rho": prof.get("rms_rho"),
                "su2_span_pct": prof.get("cd_last500_span_pct"),
                "su2_iters": prof.get("iters"),
                "su2_wall_s": prof.get("wall_seconds"),
                "su2_yplus_max": sf["yplus_max"],
                "su2_yplus_mean": sf["yplus_mean"],
                "astraea_CD_fore": ast.get("ca_no_base"),
                "astraea_body_friction": pc.get("body_friction"),
                "astraea_nose_wave": pc.get("nose_wave"),
                "astraea_body_pressure": pc.get("body_pressure"),
                "astraea_reducer_ao": pc.get("fin_extra"),
                "astraea_body_base": ast.get("base"),
            })
    return dataset


def astraea_linear_ramp(m_o: float, m_s: float, m: float) -> float:
    """Exact mirror of crates/astraea-core/src/calibrated/drag_transonic.rs::blend_transonic_total."""
    bp = 1.0425 * m_o
    if m <= 0.90:
        return m_o
    if m >= 1.05:
        return m_s
    if m_s < bp:
        return m_o + (m_s - m_o) * ((m - 0.90) / 0.15)
    if m <= 0.925:
        return m_o * (1.0 + 68.0 * (m - 0.90) ** 2)
    return bp + (m_s - bp) * ((m - 0.925) / 0.125)


def fit_component_transonic_surrogate(dataset: List[Dict[str, object]]) -> Dict[str, object]:
    """
    Fit & Leave-One-Geometry-Out cross-validate:
      1. Baseline: Astraea's current linear ramp on [0.90, 1.05]
      2. Component-decomposed C1 monotonic S-curve:
           CD_fore(M) = CDv_lin(M)
                      + CDp_nose(0.80) + f_nose(M; shoulder) * (CDp_nose(1.05) - CDp_nose(0.80))
                      + CDp_bt(0.80)   + f_bt(M; sharp_bt)   * (CDp_bt(1.05)   - CDp_bt(0.80))
         where:
           - f_nose(M) = scurve_c1(M, 0.85, 1.05, M50_nose(shoulder), a_nose)
           - f_bt(M)   = scurve_c1(M, 0.80, 1.05, M50_bt(sharp_bt), a_bt)
      3. Direct drop-in total-CD S-curve `blend_transonic_total` with effective geometry-weighted M50:
           w_bt = delta_CD_bt / max(delta_CD_tot, 1e-6)
           M50_eff = (1 - w_bt) * M50_nose(shoulder) + w_bt * M50_bt(sharp_bt)
    """
    by_fam: Dict[str, Dict[float, Dict[str, object]]] = {}
    for row in dataset:
        by_fam.setdefault(row["family"], {})[row["mach"]] = row

    # Evaluate on ALL transonic interior points M in {0.90, 0.95, 0.975, 1.00, 1.025} across all 6 families
    eval_machs = [0.90, 0.95, 0.975, 1.00, 1.025]
    samples = []
    for fam, mdict in by_fam.items():
        geom = FAMILIES[fam]
        r080 = mdict[0.80]
        r090 = mdict.get(0.90, r080)
        r105 = mdict[1.05]
        for m in eval_machs:
            if m not in mdict:
                continue
            rm = mdict[m]
            # Linear viscous interpolation between 0.80 and 1.05
            cdv_lin = r080["su2_CDv"] + (r105["su2_CDv"] - r080["su2_CDv"]) * (m - 0.80) / 0.25
            samples.append({
                "family": fam,
                "mach": m,
                "tan_sh": math.tan(math.radians(geom.nose_shoulder_deg)),
                "has_bt": geom.bt_type != "none",
                "sharp_bt": 1.0 if geom.bt_sharp_juncture else 0.0,
                "cd_080": r080["su2_CD_fore"],
                "cd_090": r090["su2_CD_fore"],
                "cd_105": r105["su2_CD_fore"],
                "cdp_n_080": r080["su2_CDp_nose"],
                "cdp_n_105": r105["su2_CDp_nose"],
                "cdp_bt_080": r080["su2_CDp_boattail"],
                "cdp_bt_105": r105["su2_CDp_boattail"],
                "cdv_lin": cdv_lin,
                "cd_true": rm["su2_CD_fore"],
                "cdp_n_true": rm["su2_CDp_nose"],
                "cdp_bt_true": rm["su2_CDp_boattail"],
            })

    # 1. Baseline: Astraea's current linear ramp (on SU2 0.90 -> 1.05 endpoints, AND on Astraea's own endpoints)
    base_errs_su2_ep = [astraea_linear_ramp(r["cd_090"], r["cd_105"], r["mach"]) - r["cd_true"] for r in samples]
    # Specifically at M = 0.95..1.025 (strictly inside (0.90, 1.05))
    inner = [r for r in samples if 0.90 < r["mach"] < 1.05]
    base_errs_inner = [astraea_linear_ramp(r["cd_090"], r["cd_105"], r["mach"]) - r["cd_true"] for r in inner]

    # 2. Nose-only S-curve fit on the 3 distinct nose families (vk_cyl_ld10, togive_cyl_ld10, cone_cyl_ld10)
    #    Note: Von Karman nose is identical across vk_cyl/rma57i09/bt8/bt12, so fitting on the 3 unique noses
    #    avoids weighting VK 4x!
    unique_nose_fams = ["vk_cyl_ld10", "togive_cyl_ld10", "cone_cyl_ld10"]
    nose_rows = [r for r in samples if r["family"] in unique_nose_fams and r["mach"] >= 0.90]
    smooth_nose_rows = [r for r in nose_rows if r["tan_sh"] == 0.0]

    def eval_nose_pred(p, rows):
        m50_smooth, c_sh, a_nose = p
        out = []
        for r in rows:
            m50 = m50_smooth - c_sh * r["tan_sh"]
            f = float(scurve_c1(np.array([r["mach"]]), 0.85, 1.05, m50, a_nose)[0])
            out.append(r["cdp_n_080"] + f * (r["cdp_n_105"] - r["cdp_n_080"]))
        return np.array(out)

    def fit_nose_params(rows):
        yt = np.array([r["cdp_n_true"] for r in rows])
        x0 = [0.998, 0.22, 3.8]
        bnds = [(0.97, 1.02), (0.0, 0.50), (1.5, 10.0)]
        p1 = nelder_mead_bounded(lambda p: float(np.mean((eval_nose_pred(p, rows) - yt) ** 2)), x0, bnds)
        return nelder_mead_bounded(lambda p: float(np.mean((eval_nose_pred(p, rows) - yt) ** 2)), p1.tolist(), bnds)

    p_nose_all = fit_nose_params(nose_rows)
    nose_pred_all = eval_nose_pred(p_nose_all, nose_rows)
    nose_rmse_all = float(np.sqrt(np.mean((nose_pred_all - np.array([r["cdp_n_true"] for r in nose_rows])) ** 2)))

    # Smooth-nose 2-fold LOGO-CV (VK f_n=5 <-> Tangent Ogive f_n=3, 2 parameters: m50, a_nose!)
    smooth_logo_errs = []
    for held in ["vk_cyl_ld10", "togive_cyl_ld10"]:
        tr = [r for r in smooth_nose_rows if r["family"] != held]
        te = [r for r in smooth_nose_rows if r["family"] == held]
        yt_tr = np.array([r["cdp_n_true"] for r in tr])
        def _en(p, rr):
            return np.array([r["cdp_n_080"] + float(scurve_c1(np.array([r["mach"]]), 0.85, 1.05, p[0], p[1])[0]) * (r["cdp_n_105"] - r["cdp_n_080"]) for r in rr])
        p_tr = nelder_mead_bounded(lambda p: float(np.mean((_en(p, tr) - yt_tr) ** 2)), [0.998, 3.8], [(0.96, 1.02), (1.5, 10.0)])
        smooth_logo_errs.extend((_en(p_tr, te) - np.array([r["cdp_n_true"] for r in te])).tolist())

    # 3. Boattail-only transonic S-curve fit on the 3 boattail families (rma57i09_boattail, vk_conical_bt8, vk_conical_bt12)
    bt_trans_rows = [r for r in samples if r["has_bt"]]
    bt_fams = ["rma57i09_boattail", "vk_conical_bt8", "vk_conical_bt12"]

    def eval_bt_trans_pred(p, rows, use_junc=True):
        if use_junc:
            m50_smooth, d_m50_sharp, a_bt = p
        else:
            m50_smooth, a_bt = p
            d_m50_sharp = 0.0
        out = []
        for r in rows:
            m50 = m50_smooth - d_m50_sharp * r["sharp_bt"]
            f = float(scurve_c1(np.array([r["mach"]]), 0.80, 1.05, m50, a_bt)[0])
            out.append(r["cdp_bt_080"] + f * (r["cdp_bt_105"] - r["cdp_bt_080"]))
        return np.array(out)

    def fit_bt_trans(rows, use_junc=True):
        yt = np.array([r["cdp_bt_true"] for r in rows])
        if use_junc:
            x0, bnds = [0.968, 0.025, 3.2], [(0.92, 1.00), (-0.05, 0.08), (1.2, 10.0)]
        else:
            x0, bnds = [0.955, 2.8], [(0.90, 1.00), (1.2, 10.0)]
        p1 = nelder_mead_bounded(lambda p: float(np.mean((eval_bt_trans_pred(p, rows, use_junc) - yt) ** 2)), x0, bnds)
        return nelder_mead_bounded(lambda p: float(np.mean((eval_bt_trans_pred(p, rows, use_junc) - yt) ** 2)), p1.tolist(), bnds)

    p_bt_univ = fit_bt_trans(bt_trans_rows, use_junc=False)
    p_bt_junc = fit_bt_trans(bt_trans_rows, use_junc=True)

    # 3-fold LOGO-CV for boattail transonic S-curve (universal 2-param so Karman isn't sole smooth fold!)
    bt_logo_errs = []
    bt_per_fold = {}
    for held in bt_fams:
        tr = [r for r in bt_trans_rows if r["family"] != held]
        te = [r for r in bt_trans_rows if r["family"] == held]
        p_tr = fit_bt_trans(tr, use_junc=False)
        err = eval_bt_trans_pred(p_tr, te, use_junc=False) - np.array([r["cdp_bt_true"] for r in te])
        bt_logo_errs.extend(err.tolist())
        bt_per_fold[held] = {"rmse_CD": round(float(np.sqrt(np.mean(err ** 2))), 5), "max_abs_CD": round(float(np.max(np.abs(err))), 5)}

    # 4. Strict Component-Wise LOGO-CV (uncontaminated: f_nose trained strictly on deduplicated CDp_nose,
    #    f_bt trained strictly on CDp_boattail, then recombined to predict total CD_fore!).
    all_fams = sorted(list(FAMILIES.keys()))
    smooth_fams = [f for f in all_fams if f != "cone_cyl_ld10"]

    def fit_component_wise(tr_rows):
        seen_nose = set()
        nose_tr = []
        for r in tr_rows:
            g = FAMILIES[r["family"]]
            key = (g.nose_type, g.f_n, r["mach"])
            if key not in seen_nose:
                seen_nose.add(key)
                nose_tr.append(r)
        yt_n = np.array([r["cdp_n_true"] for r in nose_tr])
        has_cone = any(r["tan_sh"] > 0.0 for r in nose_tr)
        if has_cone:
            def en(p):
                return np.array([
                    r["cdp_n_080"] + float(scurve_c1(np.array([r["mach"]]), 0.85, 1.05, p[0] - p[1] * r["tan_sh"], p[2])[0]) * (r["cdp_n_105"] - r["cdp_n_080"])
                    for r in nose_tr
                ])
            p1 = nelder_mead_bounded(lambda p: float(np.mean((en(p) - yt_n) ** 2)), [1.00, 0.22, 2.0], [(0.97, 1.02), (0.0, 0.45), (1.2, 10.0)])
            pn = nelder_mead_bounded(lambda p: float(np.mean((en(p) - yt_n) ** 2)), p1.tolist(), [(0.97, 1.02), (0.0, 0.45), (1.2, 10.0)])
        else:
            def en(p):
                return np.array([
                    r["cdp_n_080"] + float(scurve_c1(np.array([r["mach"]]), 0.85, 1.05, p[0], p[1])[0]) * (r["cdp_n_105"] - r["cdp_n_080"])
                    for r in nose_tr
                ])
            p1 = nelder_mead_bounded(lambda p: float(np.mean((en(p) - yt_n) ** 2)), [1.00, 2.0], [(0.97, 1.02), (1.2, 10.0)])
            p2 = nelder_mead_bounded(lambda p: float(np.mean((en(p) - yt_n) ** 2)), p1.tolist(), [(0.97, 1.02), (1.2, 10.0)])
            pn = np.array([p2[0], 0.0, p2[1]])

        bt_tr = [r for r in tr_rows if r["has_bt"]]
        yt_b = np.array([r["cdp_bt_true"] for r in bt_tr])
        def eb(p):
            return np.array([
                r["cdp_bt_080"] + float(scurve_c1(np.array([r["mach"]]), 0.80, 1.05, p[0], p[1])[0]) * (r["cdp_bt_105"] - r["cdp_bt_080"])
                for r in bt_tr
            ])
        pb1 = nelder_mead_bounded(lambda p: float(np.mean((eb(p) - yt_b) ** 2)), [0.95, 3.0], [(0.90, 0.995), (1.2, 10.0)])
        pb = nelder_mead_bounded(lambda p: float(np.mean((eb(p) - yt_b) ** 2)), pb1.tolist(), [(0.90, 0.995), (1.2, 10.0)])
        return pn, pb

    def pred_component_wise(pn, pb, rows):
        out = []
        for r in rows:
            fn = float(scurve_c1(np.array([r["mach"]]), 0.85, 1.05, pn[0] - pn[1] * r["tan_sh"], pn[2])[0])
            fbt = float(scurve_c1(np.array([r["mach"]]), 0.80, 1.05, pb[0], pb[1])[0]) if r["has_bt"] else 0.0
            out.append(
                r["cdv_lin"]
                + r["cdp_n_080"] + fn * (r["cdp_n_105"] - r["cdp_n_080"])
                + r["cdp_bt_080"] + fbt * (r["cdp_bt_105"] - r["cdp_bt_080"])
            )
        return np.array(out)

    pn_all, pb_all = fit_component_wise(samples)
    p_comb_5 = np.array([pn_all[0], pn_all[1], pn_all[2], pb_all[0], pb_all[1]])
    p_comb_4 = np.array([pn_all[0], pn_all[2], pb_all[0], pb_all[1]])

    # 5-fold LOGO-CV on all 5 smooth-nose geometries (VK cyl, TO cyl, Karman BT, BT8, BT12) -> 4 parameters!
    smooth_samples = [r for r in samples if r["family"] in smooth_fams]
    smooth_base_errs = [astraea_linear_ramp(r["cd_090"], r["cd_105"], r["mach"]) - r["cd_true"] for r in smooth_samples]
    logo5_errs = []
    logo5_folds = {}
    for held in smooth_fams:
        tr = [r for r in smooth_samples if r["family"] != held]
        te = [r for r in smooth_samples if r["family"] == held]
        pn_tr, pb_tr = fit_component_wise(tr)
        err = pred_component_wise(pn_tr, pb_tr, te) - np.array([r["cd_true"] for r in te])
        logo5_errs.extend(err.tolist())
        logo5_folds[held] = {
            "rmse_CD": round(float(np.sqrt(np.mean(err ** 2))), 5),
            "max_abs_CD": round(float(np.max(np.abs(err))), 5),
            "baseline_rmse_CD": round(float(np.sqrt(np.mean([(astraea_linear_ramp(r["cd_090"], r["cd_105"], r["mach"]) - r["cd_true"]) ** 2 for r in te]))), 5),
            "baseline_max_abs_CD": round(float(np.max([abs(astraea_linear_ramp(r["cd_090"], r["cd_105"], r["mach"]) - r["cd_true"]) for r in te])), 5),
        }

    # 6-fold LOGO-CV across ALL 6 geometries (unseen cone_cyl_ld10 has tan_sh unobserved when held out)
    logo6_errs = []
    logo6_folds = {}
    for held in all_fams:
        tr = [r for r in samples if r["family"] != held]
        te = [r for r in samples if r["family"] == held]
        pn_tr, pb_tr = fit_component_wise(tr)
        err = pred_component_wise(pn_tr, pb_tr, te) - np.array([r["cd_true"] for r in te])
        logo6_errs.extend(err.tolist())
        logo6_folds[held] = {
            "rmse_CD": round(float(np.sqrt(np.mean(err ** 2))), 5),
            "max_abs_CD": round(float(np.max(np.abs(err))), 5),
        }

    def eval_combined(p, rows, with_sh=True):
        return pred_component_wise(np.array([p[0], p[1] if with_sh else 0.0, p[2]]), np.array([p[3], p[4]]), rows)

    # 5. Independent validation against NACA RM A57I09 wind tunnel (BOTH Fig. 13 boattail AND Fig. 17 cylinder!)
    #    Using the 5-param component-decomposed surrogate trained ONLY on SU2!
    m50_n, c_sh, a_n, m50_bt, a_bt = p_comb_5
    # (a) NACA RM A57I09 Fig. 13 boattail drag rise (0.90, 0.925, 0.95, 0.975, 1.00, 1.025)
    #     Using the known nose vs boattail drag-rise split at M=1.05: w_n = 0.371 / (0.371 + 0.684) = 0.352, w_bt = 0.648
    r080_bt = by_fam["rma57i09_boattail"][0.80]
    r105_bt = by_fam["rma57i09_boattail"][1.05]
    dn_bt = r105_bt["su2_CDp_nose"] - r080_bt["su2_CDp_nose"]
    dbt_bt = r105_bt["su2_CDp_boattail"] - r080_bt["su2_CDp_boattail"]
    w_n_bt = dn_bt / (dn_bt + dbt_bt)
    w_bt_bt = dbt_bt / (dn_bt + dbt_bt)
    naca_bt_ms = [0.90, 0.925, 0.95, 0.975, 1.00, 1.025]
    naca_bt_errs_scurve = []
    naca_bt_errs_linear = []
    naca_bt_table = []
    for m in naca_bt_ms:
        fn = float(scurve_c1(np.array([m]), 0.85, 1.05, m50_n, a_n)[0])
        fbt = float(scurve_c1(np.array([m]), 0.80, 1.05, m50_bt, a_bt)[0])
        f_eff = w_n_bt * fn + w_bt_bt * fbt
        pred_sc = NACA_FIG13_BT_CDF[0.80] + f_eff * (NACA_FIG13_BT_CDF[1.05] - NACA_FIG13_BT_CDF[0.80])
        pred_lin = astraea_linear_ramp(NACA_FIG13_BT_CDF[0.90], NACA_FIG13_BT_CDF[1.05], m)
        truth = NACA_FIG13_BT_CDF[m]
        naca_bt_errs_scurve.append(pred_sc - truth)
        naca_bt_errs_linear.append(pred_lin - truth)
        naca_bt_table.append({"mach": m, "naca": truth, "scurve": round(pred_sc, 4), "linear": round(pred_lin, 4)})

    # (b) NACA RM A57I09 Fig. 15 boattail pressure drag (trip-free!) across M in [0.90..1.025]
    naca_f15_ms = [0.90, 0.925, 0.95, 0.975, 1.00, 1.025]
    naca_f15_errs = []
    for m in naca_f15_ms:
        fbt = float(scurve_c1(np.array([m]), 0.80, 1.05, p_bt_junc[0], p_bt_junc[2])[0])
        pred = NACA_FIG15_BT_CDBT[0.80] + fbt * (NACA_FIG15_BT_CDBT[1.05] - NACA_FIG15_BT_CDBT[0.80])
        naca_f15_errs.append(pred - NACA_FIG15_BT_CDBT[m])

    # (c) NACA RM A57I09 Fig. 17 cylindrical model at M = 1.00!
    #     Linear ramp from M=0.60 (0.1268) to M=1.05 (~0.167) vs S-curve at M=1.00
    cyl_dCD_100_naca = NACA_FIG17_CYL_CDF[1.00] - NACA_FIG17_CYL_CDF[0.60]  # +0.0393
    cyl_dCD_140_naca = NACA_FIG17_CYL_CDF[1.40] - NACA_FIG17_CYL_CDF[0.60]  # +0.0288
    cyl_dCD_140_su2 = by_fam["vk_cyl_ld10"][1.40]["su2_CD_fore"] - by_fam["vk_cyl_ld10"][0.80]["su2_CD_fore"]  # +0.0272
    cyl_dCD_105_su2 = by_fam["vk_cyl_ld10"][1.05]["su2_CD_fore"] - by_fam["vk_cyl_ld10"][0.80]["su2_CD_fore"]  # +0.0327
    fn_100 = float(scurve_c1(np.array([1.00]), 0.85, 1.05, m50_n, a_n)[0])

    return {
        "baseline_linear_all6_rmse_CD": round(float(np.sqrt(np.mean(np.square(base_errs_su2_ep)))), 5),
        "baseline_linear_all6_max_abs_CD": round(float(np.max(np.abs(base_errs_su2_ep))), 5),
        "baseline_linear_inner_rmse_CD": round(float(np.sqrt(np.mean(np.square(base_errs_inner)))), 5),
        "baseline_linear_smooth5_rmse_CD": round(float(np.sqrt(np.mean(np.square(smooth_base_errs)))), 5),
        "baseline_linear_smooth5_max_abs_CD": round(float(np.max(np.abs(smooth_base_errs))), 5),
        "nose_scurve": {
            "params_m50_csh_a": [round(float(v), 5) for v in p_nose_all],
            "all3_noses_in_sample_rmse_CDp": round(nose_rmse_all, 5),
            "smooth_noses_2fold_logo_rmse_CDp": round(float(np.sqrt(np.mean(np.square(smooth_logo_errs)))), 5),
        },
        "boattail_transonic_scurve": {
            "params_universal_m50_a": [round(float(v), 5) for v in p_bt_univ],
            "params_juncture_m50smooth_dm50sharp_a": [round(float(v), 5) for v in p_bt_junc],
            "logo_cv_3bt_universal_rmse_CDp": round(float(np.sqrt(np.mean(np.square(bt_logo_errs)))), 5),
            "per_fold": bt_per_fold,
        },
        "combined_component_surrogate": {
            "params_4_universal": [round(float(v), 5) for v in p_comb_4],
            "params_5_with_cone_shoulder": [round(float(v), 5) for v in p_comb_5],
            "in_sample_all6_5param_rmse_CD": round(float(np.sqrt(np.mean((eval_combined(p_comb_5, samples, True) - np.array([r["cd_true"] for r in samples])) ** 2))), 5),
            "in_sample_all6_5param_max_abs_CD": round(float(np.max(np.abs(eval_combined(p_comb_5, samples, True) - np.array([r["cd_true"] for r in samples])))), 5),
            "logo_cv_smooth5_4param_rmse_CD": round(float(np.sqrt(np.mean(np.square(logo5_errs)))), 5),
            "logo_cv_smooth5_4param_max_abs_CD": round(float(np.max(np.abs(logo5_errs))), 5),
            "logo_cv_smooth5_folds": logo5_folds,
            "logo_cv_all6_4param_rmse_CD": round(float(np.sqrt(np.mean(np.square(logo6_errs)))), 5),
            "logo_cv_all6_folds": logo6_folds,
        },
        "naca_independent_validation": {
            "fig13_boattail_scurve_rmse_CD": round(float(np.sqrt(np.mean(np.square(naca_bt_errs_scurve)))), 5),
            "fig13_boattail_linear_rmse_CD": round(float(np.sqrt(np.mean(np.square(naca_bt_errs_linear)))), 5),
            "fig13_boattail_table": naca_bt_table,
            "fig15_boattail_pressure_scurve_rmse_CD": round(float(np.sqrt(np.mean(np.square(naca_f15_errs)))), 5),
            "fig17_cyl_dCD_140_naca": round(cyl_dCD_140_naca, 4),
            "fig17_cyl_dCD_140_su2": round(cyl_dCD_140_su2, 4),
            "fig17_cyl_dCD_100_naca": round(cyl_dCD_100_naca, 4),
            "fig17_cyl_scurve_frac_at_M100": round(fn_100, 4),
            "fig17_cyl_dCD_100_su2": round(by_fam["vk_cyl_ld10"][1.00]["su2_CD_fore"] - by_fam["vk_cyl_ld10"][0.80]["su2_CD_fore"], 4),
        },
    }


def fit_supersonic_boattail_surrogate(dataset: List[Dict[str, object]]) -> Dict[str, object]:
    """
    Fit & LOGO-CV cross-validate supersonic boattail pressure drag (M >= 1.05) across all 3 boattail families:
      - rma57i09_boattail (Karman curved, beta_chord = 6.065 deg, D_B/D = 0.575, L_bt/D = 2.0)
      - vk_conical_bt8    (Conical sharp, beta_chord = 7.970 deg, D_B/D = 0.720, L_bt/D = 1.0)
      - vk_conical_bt12   (Conical sharp, beta_chord = 12.00 deg, D_B/D = 0.650, L_bt/D = 0.823)
    """
    bt_rows = [r for r in dataset if r["bt_type"] != "none" and r["mach"] >= 1.05]
    ast_errs = [r["astraea_reducer_ao"] - r["su2_CDp_boattail"] for r in bt_rows]

    # Model 1 (2-param universal Ackeret law, ZERO shape parameter):
    #   CD_bt = c1 * tan(beta_chord) * (1 - (D_B/D)^2) / sqrt(M^2 - 1 + c_m^2)
    def pred_m1(p, rows):
        c1, cm = p
        return np.array([
            c1 * math.tan(math.radians(r["bt_angle_deg"])) * (1.0 - r["db_over_d"] ** 2) / math.sqrt(r["mach"] ** 2 - 1.0 + cm * cm)
            for r in rows
        ])

    # Model 2 (3-param universal with nonlinear finite-angle Prandtl-Meyer relief):
    #   CD_bt = c1 * tan(beta_chord) * (1 - c_b * tan(beta_chord)) * (1 - (D_B/D)^2) / sqrt(M^2 - 1 + c_m^2)
    def pred_m2(p, rows):
        c1, cb, cm = p
        return np.array([
            c1 * math.tan(math.radians(r["bt_angle_deg"])) * (1.0 - cb * math.tan(math.radians(r["bt_angle_deg"])))
            * (1.0 - r["db_over_d"] ** 2) / math.sqrt(r["mach"] ** 2 - 1.0 + cm * cm)
            for r in rows
        ])

    # Model 3 (3-param physically distinct sharp-conical vs smooth-curved juncture c_m):
    #   CD_bt = c1 * tan(beta_chord) * (1 - (D_B/D)^2) / sqrt(M^2 - 1 + c_m(juncture)^2)
    #   Physically: sharp conical juncture has stronger sonic expansion peak (smaller c_m_sharp)
    #   while smooth tangent Karman/ogive juncture diffuses the sonic peak (larger c_m_smooth),
    #   and BOTH converge to the EXACT same linearized supersonic asymptote c1 / sqrt(M^2 - 1) at high M!
    def pred_m3(p, rows):
        c1, cm_sharp, cm_smooth = p
        return np.array([
            c1 * math.tan(math.radians(r["bt_angle_deg"])) * (1.0 - r["db_over_d"] ** 2)
            / math.sqrt(r["mach"] ** 2 - 1.0 + (cm_sharp if r["bt_sharp_juncture"] else cm_smooth) ** 2)
            for r in rows
        ])

    # Model 4 (4-param: Model 3 + finite-angle relief c_b):
    def pred_m4(p, rows):
        c1, cb, cm_sharp, cm_smooth = p
        return np.array([
            c1 * math.tan(math.radians(r["bt_angle_deg"])) * (1.0 - cb * math.tan(math.radians(r["bt_angle_deg"])))
            * (1.0 - r["db_over_d"] ** 2)
            / math.sqrt(r["mach"] ** 2 - 1.0 + (cm_sharp if r["bt_sharp_juncture"] else cm_smooth) ** 2)
            for r in rows
        ])

    def fit_fn(fn, rows, x0, bnds):
        yt = np.array([r["su2_CDp_boattail"] for r in rows])
        p1 = nelder_mead_bounded(lambda p: float(np.mean((fn(p, rows) - yt) ** 2)), x0, bnds)
        return nelder_mead_bounded(lambda p: float(np.mean((fn(p, rows) - yt) ** 2)), p1.tolist(), bnds)

    bt_fams = ["rma57i09_boattail", "vk_conical_bt8", "vk_conical_bt12"]
    conical_rows = [r for r in bt_rows if r["bt_sharp_juncture"]]
    naca_bt_rows = [
        {"bt_angle_deg": FAMILIES["rma57i09_boattail"].bt_angle_deg, "db_over_d": 0.575, "bt_sharp_juncture": False, "mach": m}
        for m in (1.05, 1.20, 1.40)
    ]
    naca_tr = np.array([NACA_FIG15_BT_CDBT[m] for m in (1.05, 1.20, 1.40)])

    out = {
        "astraea_baseline_rmse_CDp_bt": round(float(np.sqrt(np.mean(np.square(ast_errs)))), 5),
        "astraea_baseline_max_abs_err": round(float(np.max(np.abs(ast_errs))), 5),
        "astraea_baseline_mean_bias": round(float(np.mean(ast_errs)), 5),
        "models": {},
    }

    specs = [
        ("bt_ackeret_2param_universal", pred_m1, [1.25, 0.75], [(0.4, 3.0), (0.1, 2.0)], True),
        ("bt_ackeret_3param_relief", pred_m2, [1.35, 0.5, 0.75], [(0.4, 3.0), (-1.0, 2.5), (0.1, 2.0)], True),
        ("bt_ackeret_3param_juncture", pred_m3, [1.25, 0.65, 1.05], [(0.4, 3.0), (0.1, 2.0), (0.1, 2.5)], False),
        ("bt_ackeret_4param_juncture_relief", pred_m4, [1.40, 0.7, 0.65, 1.05], [(0.4, 3.0), (-1.0, 2.5), (0.1, 2.0), (0.1, 2.5)], False),
    ]

    for label, fn, x0, bnds, can_3fold in specs:
        p_all = fit_fn(fn, bt_rows, x0, bnds)
        pred_all = fn(p_all, bt_rows)
        yt_all = np.array([r["su2_CDp_boattail"] for r in bt_rows])
        naca_pr = fn(p_all, naca_bt_rows)

        entry: Dict[str, object] = {
            "params": [round(float(v), 5) for v in p_all],
            "in_sample_rmse_CDp_bt": round(float(np.sqrt(np.mean((pred_all - yt_all) ** 2))), 5),
            "in_sample_max_abs_err": round(float(np.max(np.abs(pred_all - yt_all))), 5),
            "naca_fig15_rmse_CD_bt": round(float(np.sqrt(np.mean((naca_pr - naca_tr) ** 2))), 5),
            "naca_fig15_preds": {str(m): round(float(v), 4) for m, v in zip((1.05, 1.20, 1.40), naca_pr)},
        }

        if can_3fold:
            logo_errs = []
            per_fold = {}
            for held in bt_fams:
                tr = [r for r in bt_rows if r["family"] != held]
                te = [r for r in bt_rows if r["family"] == held]
                p_tr = fit_fn(fn, tr, x0, bnds)
                err = fn(p_tr, te) - np.array([r["su2_CDp_boattail"] for r in te])
                logo_errs.extend(err.tolist())
                per_fold[held] = {"rmse": round(float(np.sqrt(np.mean(err ** 2))), 5), "max_abs": round(float(np.max(np.abs(err))), 5)}
            entry["logo_cv_3fold_rmse"] = round(float(np.sqrt(np.mean(np.square(logo_errs)))), 5)
            entry["logo_cv_3fold_folds"] = per_fold
        else:
            # Conical 2-fold LOGO-CV (bt8 <-> bt12; Karman is the only smooth curved geometry so its cm_smooth can't be held out blindly)
            c_errs = []
            c_folds = {}
            for held in ("vk_conical_bt8", "vk_conical_bt12"):
                tr = [r for r in bt_rows if r["family"] != held]
                te = [r for r in bt_rows if r["family"] == held]
                p_tr = fit_fn(fn, tr, x0, bnds)
                err = fn(p_tr, te) - np.array([r["su2_CDp_boattail"] for r in te])
                c_errs.extend(err.tolist())
                c_folds[held] = {"rmse": round(float(np.sqrt(np.mean(err ** 2))), 5), "max_abs": round(float(np.max(np.abs(err))), 5)}
            entry["logo_cv_conical_2fold_rmse"] = round(float(np.sqrt(np.mean(np.square(c_errs)))), 5)
            entry["logo_cv_conical_2fold_folds"] = c_folds

        out["models"][label] = entry

    # Also pure conical 2-param Ackeret 2-fold LOGO-CV (bt8 <-> bt12 without Karman in training)
    c2_errs = []
    for held in ("vk_conical_bt8", "vk_conical_bt12"):
        tr = [r for r in conical_rows if r["family"] != held]
        te = [r for r in conical_rows if r["family"] == held]
        p_tr = fit_fn(pred_m1, tr, [1.25, 0.7], [(0.4, 3.0), (0.1, 2.0)])
        c2_errs.extend((pred_m1(p_tr, te) - np.array([r["su2_CDp_boattail"] for r in te])).tolist())
    out["conical_only_2param_logo_rmse"] = round(float(np.sqrt(np.mean(np.square(c2_errs)))), 5)

    # Also check subsonic boattail pressure drag at M = 0.80: CD_bt(0.80) vs tan(beta) * (1 - (D_B/D)^2)
    sub_bt = [r for r in dataset if r["bt_type"] != "none" and abs(r["mach"] - 0.80) < 1e-6]
    out["subsonic_M080_boattail"] = [
        {
            "family": r["family"],
            "bt_angle_deg": r["bt_angle_deg"],
            "tan_beta_x_area": round(math.tan(math.radians(r["bt_angle_deg"])) * (1.0 - r["db_over_d"] ** 2), 5),
            "su2_CDp_bt_M080": round(r["su2_CDp_boattail"], 5),
            "ratio": round(r["su2_CDp_boattail"] / (math.tan(math.radians(r["bt_angle_deg"])) * (1.0 - r["db_over_d"] ** 2)), 3),
        }
        for r in sub_bt
    ]
    return out


def check_fine_bt8() -> Optional[Dict[str, object]]:
    fdir = "/tmp/su2-qual/runs/matrix_a/vk_conical_bt8_M120_fine"
    if not os.path.exists(os.path.join(fdir, "forces_breakdown.dat")):
        return None
    prof = json.load(open(os.path.join(fdir, "profile.json"), "r", encoding="utf-8"))
    fb = parse_forces_breakdown(os.path.join(fdir, "forces_breakdown.dat"))
    sf = parse_surface_flow(os.path.join(fdir, "surface_flow.dat"), FAMILIES["vk_conical_bt8"])
    mdir = locate_su2_dir("vk_conical_bt8", 1.20)
    mfb = parse_forces_breakdown(os.path.join(mdir, "forces_breakdown.dat"))
    msf = parse_surface_flow(os.path.join(mdir, "surface_flow.dat"), FAMILIES["vk_conical_bt8"])
    return {
        "fine": {**prof, **fb, **sf},
        "medium": {**mfb, **msf},
        "delta_CD_pct": round(100.0 * (fb["CD"] - mfb["CD"]) / fb["CD"], 3),
        "delta_CDp_bt_pct": round(100.0 * (sf["CDp_boattail"] - msf["CDp_boattail"]) / sf["CDp_boattail"], 3),
    }


def evaluate_end_to_end_astraea(
    dataset: List[Dict[str, object]],
    trans_res: Dict[str, object],
    bt_res: Dict[str, object],
) -> Dict[str, object]:
    """
    Compare Astraea's ACTUAL current `calibrated` forebody CD against a drop-in prototype
    combining:
      1. Proposed supersonic boattail Ackeret surrogate (3-param juncture-aware)
      2. Proposed subsonic M=0.80 boattail pressure drag baseline (0.48 * tan(beta) * A_bt for conical, 0.26 * ... for curved)
      3. Proposed component-decomposed C1 transonic S-curve (f_nose + f_bt)
    against SU2 8.5.0 across all 58 Matrix A points (keeping Astraea's unchanged body_friction and nose_wave_fit!).
    """
    m50_n, c_sh, a_n, m50_bt, a_bt = trans_res["combined_component_surrogate"]["params_5_with_cone_shoulder"]
    c1, cm_sharp, cm_smooth = bt_res["models"]["bt_ackeret_3param_juncture"]["params"]

    by_fam: Dict[str, Dict[float, Dict[str, object]]] = {}
    for r in dataset:
        by_fam.setdefault(r["family"], {})[r["mach"]] = r

    def bt_sup(geom: FamilyGeom, m: float) -> float:
        if geom.bt_type == "none":
            return 0.0
        cm = cm_sharp if geom.bt_sharp_juncture else cm_smooth
        return c1 * math.tan(math.radians(geom.bt_angle_deg)) * (1.0 - geom.db_over_d ** 2) / math.sqrt(m * m - 1.0 + cm * cm)

    def bt_sub080(geom: FamilyGeom) -> float:
        if geom.bt_type == "none":
            return 0.0
        k_sub = 0.47 if geom.bt_sharp_juncture else 0.265
        return k_sub * math.tan(math.radians(geom.bt_angle_deg)) * (1.0 - geom.db_over_d ** 2)

    cur_errs_all, prop_errs_all = [], []
    cur_errs_bt, prop_errs_bt = [], []
    cur_errs_trans, prop_errs_trans = [], []
    per_fam = {}
    for fam, mdict in sorted(by_fam.items()):
        geom = FAMILIES[fam]
        r080 = mdict[0.80]
        r105 = mdict[1.05]
        fe_cur, fe_prop = [], []
        for m, r in sorted(mdict.items()):
            cur_cd = r["astraea_CD_fore"]
            if m <= 0.80:
                prop_cd = cur_cd + bt_sub080(geom)
            elif m >= 1.05:
                prop_cd = cur_cd - (r["astraea_reducer_ao"] or 0.0) + bt_sup(geom, m)
            else:
                # Component-decomposed C1 S-curve between Astraea's own M=0.80 and M=1.05 endpoints!
                tan_sh = math.tan(math.radians(geom.nose_shoulder_deg))
                fn = float(scurve_c1(np.array([m]), 0.85, 1.05, m50_n - c_sh * tan_sh, a_n)[0])
                fbt = float(scurve_c1(np.array([m]), 0.80, 1.05, m50_bt, a_bt)[0]) if geom.bt_type != "none" else 0.0
                # Linearly interpolate Astraea body_friction between 0.80 and 1.05
                bf_lin = r080["astraea_body_friction"] + (r105["astraea_body_friction"] - r080["astraea_body_friction"]) * (m - 0.80) / 0.25
                bp_080 = r080["astraea_body_pressure"] or 0.0
                nw_105 = r105["astraea_nose_wave"] or 0.0
                bt0 = bt_sub080(geom)
                bt1 = bt_sup(geom, 1.05)
                prop_cd = bf_lin + bp_080 + fn * max(0.0, nw_105 - bp_080) + bt0 + fbt * (bt1 - bt0)

            ec = cur_cd - r["su2_CD_fore"]
            ep = prop_cd - r["su2_CD_fore"]
            fe_cur.append(ec)
            fe_prop.append(ep)
            cur_errs_all.append(ec)
            prop_errs_all.append(ep)
            if geom.bt_type != "none":
                cur_errs_bt.append(ec)
                prop_errs_bt.append(ep)
            if 0.90 <= m <= 1.05:
                cur_errs_trans.append(ec)
                prop_errs_trans.append(ep)

        per_fam[fam] = {
            "current_astraea_rmse": round(float(np.sqrt(np.mean(np.square(fe_cur)))), 5),
            "current_astraea_max_abs": round(float(np.max(np.abs(fe_cur))), 5),
            "proposed_surrogate_rmse": round(float(np.sqrt(np.mean(np.square(fe_prop)))), 5),
            "proposed_surrogate_max_abs": round(float(np.max(np.abs(fe_prop))), 5),
        }
    return {
        "all_58_pts_current_rmse": round(float(np.sqrt(np.mean(np.square(cur_errs_all)))), 5),
        "all_58_pts_proposed_rmse": round(float(np.sqrt(np.mean(np.square(prop_errs_all)))), 5),
        "all_58_pts_current_max_abs": round(float(np.max(np.abs(cur_errs_all))), 5),
        "all_58_pts_proposed_max_abs": round(float(np.max(np.abs(prop_errs_all))), 5),
        "boattail_30_pts_current_rmse": round(float(np.sqrt(np.mean(np.square(cur_errs_bt)))), 5),
        "boattail_30_pts_proposed_rmse": round(float(np.sqrt(np.mean(np.square(prop_errs_bt)))), 5),
        "transonic_35_pts_current_rmse": round(float(np.sqrt(np.mean(np.square(cur_errs_trans)))), 5),
        "transonic_35_pts_proposed_rmse": round(float(np.sqrt(np.mean(np.square(prop_errs_trans)))), 5),
        "per_family": per_fam,
    }


def main() -> None:
    dataset = collect_dataset()
    print(f"Collected {len(dataset)} converged Matrix A SU2 runs across {len({r['family'] for r in dataset})} geometries.")

    trans_res = fit_component_transonic_surrogate(dataset)
    bt_res = fit_supersonic_boattail_surrogate(dataset)
    e2e_res = evaluate_end_to_end_astraea(dataset, trans_res, bt_res)
    fine_bt8 = check_fine_bt8()

    repo_dir = os.path.dirname(os.path.abspath(__file__))
    csv_path = os.path.join(repo_dir, "matrix_a_dataset.csv")
    if dataset:
        keys = list(dataset[0].keys())
        with open(csv_path, "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=keys)
            w.writeheader()
            for r in dataset:
                w.writerow({k: (round(v, 6) if isinstance(v, float) else v) for k, v in r.items()})

    summary = {
        "n_runs": len(dataset),
        "n_geometries": len({r["family"] for r in dataset}),
        "naca_rma57i09_fig13_bt_cdf": NACA_FIG13_BT_CDF,
        "naca_rma57i09_fig15_bt_cdbt": NACA_FIG15_BT_CDBT,
        "naca_rma57i09_fig17_cyl_cdf": NACA_FIG17_CYL_CDF,
        "transonic_scurve": trans_res,
        "boattail_surrogate": bt_res,
        "end_to_end_astraea_impact": e2e_res,
        "fine_verification_bt8_M120": fine_bt8,
    }
    json_path = os.path.join(repo_dir, "matrix_a_surrogate_summary.json")
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)

    print("\n=== END-TO-END ASTRAEA IMPACT (58 Matrix A points vs SU2 8.5.0) ===")
    print(json.dumps(e2e_res, indent=2))
    if fine_bt8:
        print("\n=== FINE MESH VERIFICATION (vk_conical_bt8 M=1.20) ===")
        print(json.dumps(fine_bt8, indent=2))


if __name__ == "__main__":
    main()
