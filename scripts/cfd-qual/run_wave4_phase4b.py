#!/usr/bin/env python3
"""
Wave 4 — Astraea 2.1 Phase 4b Axisymmetric Viscous SST SU2 RANS Sweep.

Runs the 20 axisymmetric viscous Menter SST (V1994m) SU2 8.6.0 cases specified in
docs/internal/2.1-track4-transonic-supersonic-audit.md sequentially (one case at a time)
plus 2 three-level (coarse/medium/fine) grid-independence studies (24 runs total):

  1. Steep subsonic boattail matrix (12 medium runs + coarse/fine on L/dD=0.963 @ M=0.87):
     - L/dD = 0.963 (27.5 deg conical, D_B/D = 0.700 matching B25-DM3)
     - L/dD = 2.00  (14.0 deg conical, D_B/D = 0.700)
     - L/dD = 3.00  (9.5 deg conical,  D_B/D = 0.700)
     - L/dD = 4.71  (NACA RM A57I09 Karman-ogive gentle control)
     - Mach = 0.60, 0.80, 0.87 at Re_L = 8.0e6
  2. High-Mach supersonic coast matrix (8 medium runs + coarse/fine on vk_cyl_ld10 @ M=4.00):
     - vk_cyl_ld10 (Von Karman fn=5 + cylinder, L/D=10)
     - togive_cyl_ld10 (Tangent-ogive fn=3 + cylinder, L/D=10)
     - Mach = 2.50, 3.00, 4.00, 5.00 at Re_L = 8.0e6

For every case, extracts forebody pressure/viscous CD from forces_breakdown.dat and integrates
surface_flow.dat directly to separate nose wave/pressure, boattail annulus pressure drag,
boattail separation onset (Cf_x < 0), base pressure drag, and boundary-layer y+.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import subprocess
import sys
import time
from typing import Dict, List, Optional, Tuple

import numpy as np

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, SCRIPT_DIR)
import mesh_axi_body as mab  # noqa: E402

INCH = 0.0254
SU2_DEFAULT = os.environ.get("SU2_CFD_BIN", os.path.expanduser("~/rocketry-data/tools/su2-8.6.0/bin/SU2_CFD"))
CFG_TEMPLATE = os.path.join(SCRIPT_DIR, "rma57i09_sstm.cfg")
RUN_PROFILE_PY = os.path.join(SCRIPT_DIR, "run_and_profile.py")


def build_wave4_bodies() -> Dict[str, mab.BodySpec]:
    """Build all 6 Phase 4b axisymmetric geometries with exact nested grids."""
    # Common B25-DM3 base diameter ratio: D_B / D = 100 / 142.9 = 0.700
    R = 1.0 * INCH
    rB_steep = 0.700 * R
    delta_D = 2.0 * (R - rB_steep)  # 0.600 in
    sting_steep = 0.4347826 * rB_steep  # matched d/D_B = 0.435 to NACA RM A57I09

    bodies: Dict[str, mab.BodySpec] = {}
    for tag, l_over_dd in [
        ("bt_steep_ld096", 0.963),
        ("bt_steep_ld200", 2.000),
        ("bt_steep_ld300", 3.000),
    ]:
        l_bt = l_over_dd * delta_D
        l_nose = 10.0 * INCH
        l_tot = 20.0 * INCH
        l_cyl = l_tot - l_nose - l_bt
        bodies[tag] = mab.BodySpec(
            name=tag,
            total_length=l_tot,
            max_radius=R,
            nose_length=l_nose,
            cyl_length=l_cyl,
            boattail_length=l_bt,
            base_radius=rB_steep,
            sting_radius=sting_steep,
            nose_type="vonkarman",
            boattail_type="conical",
        )

    bodies["rma57i09_boattail"] = mab.get_preset("rma57i09_boattail")
    bodies["vk_cyl_ld10"] = mab.get_preset("vk_cyl_ld10")
    bodies["togive_cyl_ld10"] = mab.get_preset("togive_cyl_ld10")
    return bodies


def ensure_meshes(bodies: Dict[str, mab.BodySpec], mesh_root: str) -> Dict[str, Dict[str, str]]:
    """Generate nested fine/medium/coarse SU2 meshes for each geometry if not already present."""
    paths: Dict[str, Dict[str, str]] = {}
    for name, body in bodies.items():
        outdir = os.path.join(mesh_root, name)
        os.makedirs(outdir, exist_ok=True)
        lvl_paths = {lvl: os.path.join(outdir, f"{name}_{lvl}.su2") for lvl in ("fine", "medium", "coarse")}
        if all(os.path.exists(p) for p in lvl_paths.values()):
            paths[name] = lvl_paths
            continue
        params = mab.GridParams(dy_wall_fine=5.0e-7, farfield_L=35.0)
        X0f, Y0f, X1f, Y1f, mf = mab.generate_fine_blocks(body, params)
        fine_tuple = (X0f, Y0f, X1f, Y1f)
        for lvl, stride in (("fine", 1), ("medium", 2), ("coarse", 4)):
            X0s, Y0s, X1s, Y1s, ms = mab.subsample_blocks(X0f, Y0f, X1f, Y1f, mf, stride)
            mab.check_block_quality(X0s, Y0s, f"{name}/{lvl}/block0")
            if X1s is not None:
                mab.check_block_quality(X1s, Y1s, f"{name}/{lvl}/block1")
            nest_err = mab.verify_exact_nesting(fine_tuple, (X0s, Y0s, X1s, Y1s), stride)
            if nest_err > 0.0:
                raise RuntimeError(f"Exact 2:1 nesting failed for {name}/{lvl}: {nest_err}")
            mab.write_su2_mesh(lvl_paths[lvl], X0s, Y0s, X1s, Y1s, ms, body)
        print(f"[MESH] Generated nested fine/medium/coarse for {name}", flush=True)
        paths[name] = lvl_paths
    return paths


def parse_forces_breakdown(fb_path: str) -> Dict[str, float]:
    """Parse forebody total, pressure, and friction CD from SU2 forces_breakdown.dat."""
    out: Dict[str, float] = {}
    if not os.path.exists(fb_path):
        return out
    txt = open(fb_path, "r", encoding="utf-8", errors="replace").read()
    m = re.search(
        r"Surface name:\s*forebody.*?Total CD\s*\([^)]*\):\s*([-\d.eE+]+)\s*\|\s*Pressure\s*\([^)]*\):\s*([-\d.eE+]+)\s*\|\s*Friction\s*\([^)]*\):\s*([-\d.eE+]+)",
        txt,
        re.S,
    )
    if m:
        out["cd_forebody_total"] = float(m.group(1))
        out["cd_forebody_pressure"] = float(m.group(2))
        out["cd_forebody_friction"] = float(m.group(3))
    return out


def parse_surface_flow(sf_path: str, body: mab.BodySpec) -> Dict[str, Optional[float]]:
    """Integrate Tecplot ASCII surface_flow.dat along forebody (and base if present)."""
    if not os.path.exists(sf_path):
        return {}
    lines = open(sf_path, "r", encoding="utf-8", errors="replace").readlines()
    vars_list: List[str] = []
    zones: List[Tuple[List[List[float]], List[Tuple[int, int]]]] = []
    i = 0
    while i < len(lines):
        l = lines[i].strip()
        if l.startswith("VARIABLES"):
            vars_list = re.findall(r'"([^"]+)"', l)
        elif l.startswith("ZONE"):
            m_n = re.search(r"NODES\s*=\s*(\d+)", l)
            m_e = re.search(r"ELEMENTS\s*=\s*(\d+)", l)
            n_nodes = int(m_n.group(1)) if m_n else 0
            n_elems = int(m_e.group(1)) if m_e else 0
            pts: List[List[float]] = []
            for k in range(i + 1, min(len(lines), i + 1 + n_nodes)):
                row = [float(x) for x in lines[k].split()]
                if len(row) >= len(vars_list):
                    pts.append(row)
            elems: List[Tuple[int, int]] = []
            elem_start = i + 1 + n_nodes
            for k in range(elem_start, min(len(lines), elem_start + n_elems)):
                parts = lines[k].split()
                if len(parts) >= 2:
                    a, b = int(parts[0]) - 1, int(parts[1]) - 1
                    if 0 <= a < len(pts) and 0 <= b < len(pts):
                        elems.append((a, b))
            zones.append((pts, elems))
            i += n_nodes + n_elems
        i += 1

    if not zones or not vars_list:
        return {}
    idx = {v: k for k, v in enumerate(vars_list)}
    ix = idx["x"]
    iy = idx["y"]
    icp = idx["Pressure_Coefficient"]
    icfx = idx["Skin_Friction_Coefficient_x"]
    iyp = idx["Y_Plus"]

    # SU2 writes MARKER_PLOTTING=(forebody, base) as a single FELINESEG zone.
    # Use the actual line-segment connectivity to separate forebody segments
    # from the vertical base annulus at x == total_length cleanly.
    pts, elems = zones[0]
    L = body.total_length
    R = body.max_radius
    x_bt_start = body.nose_length + body.cyl_length
    base_eps = 1e-5

    fb_segs: List[Tuple[List[float], List[float]]] = []
    base_segs: List[Tuple[List[float], List[float]]] = []
    for a, b in elems:
        pa, pb = pts[a], pts[b]
        if abs(pa[ix] - L) <= base_eps and abs(pb[ix] - L) <= base_eps:
            base_segs.append((pa, pb))
        else:
            fb_segs.append((pa, pb) if pa[ix] <= pb[ix] else (pb, pa))

    fb_segs.sort(key=lambda seg: 0.5 * (seg[0][ix] + seg[1][ix]))

    cd_p_nose = 0.0
    cd_p_cyl = 0.0
    cd_p_bt = 0.0
    cd_v_tot = 0.0
    yplus_vals: List[float] = []
    bt_sep_x: Optional[float] = None
    bt_sep_frac_seg: float = 0.0
    bt_sep_frac_area: float = 0.0
    bt_pts_total = 0
    bt_pts_sep = 0
    bt_area_total = 0.0
    bt_area_sep = 0.0

    for p0, p1 in fb_segs:
        x0, y0, cp0, cf0, yp0 = p0[ix], p0[iy], p0[icp], p0[icfx], p0[iyp]
        x1, y1, cp1, cf1 = p1[ix], p1[iy], p1[icp], p1[icfx]
        if y0 > 1e-6:
            yplus_vals.append(yp0)
        xm = 0.5 * (x0 + x1)
        ym = 0.5 * (y0 + y1)
        cpm = 0.5 * (cp0 + cp1)
        cfm = 0.5 * (cf0 + cf1)
        dx = x1 - x0
        dy = y1 - y0
        ds = math.hypot(dx, dy)
        # Axisymmetric pressure axial force / (q * pi * R^2):
        # dF_p = p_gauge * 2*pi*y*dy -> dCD_p = 2 * Cp * y * dy / R^2
        # (dy > 0 on nose -> positive drag for Cp > 0; dy < 0 on boattail -> positive drag for Cp < 0!)
        d_cdp = 2.0 * cpm * ym * dy / (R * R)
        # Viscous drag: dCD_v = 2 * Cf_x * y * ds / R^2
        d_cdv = 2.0 * cfm * ym * ds / (R * R)
        cd_v_tot += d_cdv
        if xm <= body.nose_length:
            cd_p_nose += d_cdp
        elif xm <= x_bt_start:
            cd_p_cyl += d_cdp
        else:
            cd_p_bt += d_cdp
            d_area = 2.0 * math.pi * ym * ds
            bt_pts_total += 1
            bt_area_total += d_area
            if cfm < 0.0:
                bt_pts_sep += 1
                bt_area_sep += d_area
                if bt_sep_x is None:
                    bt_sep_x = xm

    if bt_pts_total > 0:
        bt_sep_frac_seg = bt_pts_sep / bt_pts_total
    if bt_area_total > 0.0:
        bt_sep_frac_area = bt_area_sep / bt_area_total

    cp_base_area_avg: Optional[float] = None
    cd_base_annulus: Optional[float] = None
    if base_segs:
        num = 0.0
        den = 0.0
        for p0, p1 in base_segs:
            y0, cp0 = p0[iy], p0[icp]
            y1, cp1 = p1[iy], p1[icp]
            ym = 0.5 * (y0 + y1)
            dy = abs(y1 - y0)
            num += 0.5 * (cp0 + cp1) * ym * dy
            den += ym * dy
        if den > 0:
            cp_base_area_avg = num / den
            # Base drag referenced to full frontal area pi*R^2: -Cp_base * (rB^2 - r_sting^2) / R^2
            cd_base_annulus = -cp_base_area_avg * (body.base_radius ** 2 - body.sting_radius ** 2) / (R * R)

    yplus_arr = np.array(yplus_vals) if yplus_vals else np.array([0.0])
    return {
        "surface_cd_p_nose": round(cd_p_nose, 6),
        "surface_cd_p_cyl": round(cd_p_cyl, 6),
        "surface_cd_p_boattail": round(cd_p_bt, 6),
        "surface_cd_v_forebody": round(cd_v_tot, 6),
        "boattail_sep_x_over_Lbt": round((bt_sep_x - x_bt_start) / body.boattail_length, 4) if (bt_sep_x is not None and body.boattail_length > 0) else None,
        "boattail_sep_fraction_area": round(bt_sep_frac_area, 4) if body.boattail_length > 0 else None,
        "boattail_sep_fraction_segments": round(bt_sep_frac_seg, 4) if body.boattail_length > 0 else None,
        "base_cp_avg": round(cp_base_area_avg, 5) if cp_base_area_avg is not None else None,
        "base_cd_annulus": round(cd_base_annulus, 6) if cd_base_annulus is not None else None,
        "cd_afterbody_total": round(cd_p_bt + cd_base_annulus, 6) if cd_base_annulus is not None else None,
        "yplus_median": round(float(np.median(yplus_arr)), 3),
        "yplus_p95": round(float(np.percentile(yplus_arr, 95)), 3),
        "yplus_max": round(float(np.max(yplus_arr)), 3),
    }


def solver_params(family: str, mach: float, level: str) -> Tuple[int, float]:
    """Conservative CFL and iteration count tuned for SU2 8.6.0 SST stability."""
    if mach >= 2.5:
        if mach >= 4.5:
            base_iter, cfl = (8000, 1.0) if "togive" in family else (7000, 12.0)
        elif mach >= 3.5:
            base_iter, cfl = 6500, 15.0
        else:
            base_iter, cfl = 6000, 18.0
    else:
        # Subsonic steep boattails: moderate CFL avoids separation-zone limit-cycle blowup
        if "ld096" in family:
            base_iter, cfl = 7500, 10.0
        elif "ld200" in family:
            base_iter, cfl = 7000, 12.0
        else:
            base_iter, cfl = 6500, 15.0
    if level == "fine":
        base_iter = int(base_iter * 1.4)
        cfl *= 0.8
    elif level == "coarse":
        base_iter = int(base_iter * 0.85)
    return base_iter, cfl


def build_job_plan() -> List[Tuple[str, str, float, str]]:
    """Return list of (group, family, mach, grid_level)."""
    jobs: List[Tuple[str, str, float, str]] = []
    # 1. 12 steep subsonic boattail cases
    for fam in ("bt_steep_ld096", "bt_steep_ld200", "bt_steep_ld300", "rma57i09_boattail"):
        for mach in (0.60, 0.80, 0.87):
            jobs.append(("steep_subsonic_boattail", fam, mach, "medium"))
    # Grid independence check on steepest B25-like case at peak M=0.87
    jobs.append(("grid_independence", "bt_steep_ld096", 0.87, "coarse"))
    jobs.append(("grid_independence", "bt_steep_ld096", 0.87, "fine"))

    # 2. 8 high-Mach coast cases
    for fam in ("vk_cyl_ld10", "togive_cyl_ld10"):
        for mach in (2.50, 3.00, 4.00, 5.00):
            jobs.append(("high_mach_coast", fam, mach, "medium"))
    # Grid independence check on high-Mach M=4.00
    jobs.append(("grid_independence", "vk_cyl_ld10", 4.00, "coarse"))
    jobs.append(("grid_independence", "vk_cyl_ld10", 4.00, "fine"))
    return jobs


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--su2", default=SU2_DEFAULT)
    ap.add_argument("--work-root", default=os.environ.get("WAVE4_SU2_WORK_ROOT", os.path.expanduser("~/rocketry-data/wave4-su2")))
    ap.add_argument("--out-json", required=True)
    ap.add_argument("--threads", type=int, default=6)
    args = ap.parse_args()

    mesh_root = os.path.join(args.work_root, "meshes")
    runs_root = os.path.join(args.work_root, "runs_phase4b")
    os.makedirs(runs_root, exist_ok=True)

    bodies = build_wave4_bodies()
    mesh_paths = ensure_meshes(bodies, mesh_root)
    jobs = build_job_plan()

    results = []
    t_all = time.perf_counter()

    for idx_j, (group, fam, mach, level) in enumerate(jobs, 1):
        body = bodies[fam]
        m_tag = f"M{int(round(mach * 100)):03d}"
        case_id = f"{fam}_{m_tag}_{level}"
        run_dir = os.path.join(runs_root, case_id)
        prof_path = os.path.join(run_dir, "profile.json")
        fb_path = os.path.join(run_dir, "forces_breakdown.dat")
        sf_path = os.path.join(run_dir, "surface_flow.dat")

        need_run = True
        if os.path.exists(prof_path) and os.path.exists(fb_path) and os.path.exists(sf_path):
            prev = json.load(open(prof_path, "r", encoding="utf-8"))
            if (
                prev.get("returncode") == 0
                and math.isfinite(prev.get("CD", float("nan")))
                and prev.get("cd_last500_span_pct", 999.0) < 0.6
            ):
                need_run = False

        if need_run:
            max_iter, cfl = solver_params(fam, mach, level)
            cmd = [
                sys.executable,
                RUN_PROFILE_PY,
                "--su2", args.su2,
                "--cfg", CFG_TEMPLATE,
                "--mesh", mesh_paths[fam][level],
                "--outdir", run_dir,
                "--threads", str(args.threads),
                "--set", f"MACH_NUMBER={mach:.4f}",
                "--set", f"CFL_NUMBER={cfl:.1f}",
                "--set", f"ITER={max_iter}",
                "--set", "CONV_RESIDUAL_MINVAL=-7.8",
                "--set", "MARKER_PLOTTING= ( forebody, base )",
            ]
            if mach >= 4.5 and "togive" in fam:
                cmd.extend([
                    "--set", "CFL_ADAPT= YES",
                    "--set", "CFL_ADAPT_PARAM= ( 0.5, 1.05, 0.2, 8.0 )",
                    "--set", "VENKAT_LIMITER_COEFF= 0.05",
                ])
            # Retry once with half CFL if first attempt fails or exceeds force-span acceptance (0.6%)
            for attempt in (1, 2):
                if attempt == 2:
                    cmd = [c if not c.startswith("CFL_NUMBER=") else f"CFL_NUMBER={cfl * 0.5:.1f}" for c in cmd]
                    cmd = [c if not c.startswith("ITER=") else f"ITER={int(max_iter * 1.3)}" for c in cmd]
                proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
                if proc.returncode == 0 and os.path.exists(fb_path):
                    pchk = json.load(open(prof_path, "r", encoding="utf-8"))
                    if pchk.get("cd_last500_span_pct", 999.0) < 0.6 and math.isfinite(pchk.get("CD", float("nan"))):
                        break

        prof = json.load(open(prof_path, "r", encoding="utf-8")) if os.path.exists(prof_path) else {"returncode": -1}
        fb = parse_forces_breakdown(fb_path)
        sf = parse_surface_flow(sf_path, body)
        l_over_dd = (body.boattail_length / (2.0 * (body.max_radius - body.base_radius))) if body.boattail_length > 0 else None
        half_ang_deg = math.degrees(math.atan2(body.max_radius - body.base_radius, body.boattail_length)) if body.boattail_length > 0 else 0.0

        rec = {
            "case_id": case_id,
            "group": group,
            "family": fam,
            "grid_level": level,
            "mach": mach,
            "reynolds_L": 8.0e6,
            "length_m": body.total_length,
            "diameter_m": 2.0 * body.max_radius,
            "base_diameter_ratio": round(body.base_radius / body.max_radius, 4),
            "boattail_L_over_dD": round(l_over_dd, 3) if l_over_dd is not None else None,
            "boattail_half_angle_deg": round(half_ang_deg, 2),
            "returncode": prof.get("returncode"),
            "iters": prof.get("iters"),
            "wall_seconds": prof.get("wall_seconds"),
            "peak_rss_mib": prof.get("peak_rss_mib"),
            "rms_rho": prof.get("rms_rho"),
            "cd_last500_span_pct": prof.get("cd_last500_span_pct"),
            **fb,
            **sf,
            "cd_forebody_plus_base": round(fb["cd_forebody_total"] + sf["base_cd_annulus"], 6)
            if ("cd_forebody_total" in fb and sf.get("base_cd_annulus") is not None)
            else None,
        }
        results.append(rec)
        print(
            f"[{idx_j:2d}/{len(jobs)}] {case_id:28s} CD={rec.get('cd_forebody_total', float('nan')):.5f} "
            f"(p={rec.get('cd_forebody_pressure', float('nan')):.5f}, v={rec.get('cd_forebody_friction', float('nan')):.5f}, "
            f"bt_p={rec.get('surface_cd_p_boattail', 0):.5f}, base={rec.get('base_cd_annulus', float('nan')):.5f}, "
            f"sep_area={rec.get('boattail_sep_fraction_area')}) "
            f"span={rec.get('cd_last500_span_pct', 99):.2e}% y+50={rec.get('yplus_median')} t={rec.get('wall_seconds')}s",
            flush=True,
        )

    sum_solver_s = round(sum(float(r.get("wall_seconds") or 0.0) for r in results), 1)
    payload = {
        "solver": "SU2 v8.6.0 Harrier OpenMP (RANS, AXISYMMETRIC=YES, SST V1994m, HLLC, Venkatakrishnan-Wang)",
        "generatedAtUtc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "sumCaseWallSeconds": sum_solver_s,
        "collectionWallSeconds": round(time.perf_counter() - t_all, 1),
        "threadsPerCase": args.threads,
        "casesCount": len(results),
        "cases": results,
    }
    os.makedirs(os.path.dirname(os.path.abspath(args.out_json)), exist_ok=True)
    with open(args.out_json, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2)
        f.write("\n")
    print(
        f"\nWrote {args.out_json} ({len(results)} cases, sum solver wall {payload['sumCaseWallSeconds']} s, "
        f"collection {payload['collectionWallSeconds']} s)"
    )


if __name__ == "__main__":
    main()
