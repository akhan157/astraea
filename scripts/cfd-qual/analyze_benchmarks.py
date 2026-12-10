#!/usr/bin/env python3
"""Quantitative post-processing for Astraea 1.1 SU2 8.5.0 qualification benchmarks."""
import csv
import json
import os
import re
import numpy as np


def load_tecplot_zones(path: str):
    """Parse simple 2-column or multi-column Tecplot ASCII files with 'zone, t=...' headers."""
    zones = {}
    cur_name = None
    cur_rows = []
    with open(path, "r", encoding="utf-8", errors="ignore") as f:
        for line in f:
            s = line.strip()
            if not s or s.startswith("#") or s.lower().startswith(("title", "variables")):
                continue
            if s.lower().startswith("zone"):
                if cur_name is not None and cur_rows:
                    zones[cur_name] = np.array(cur_rows, dtype=np.float64)
                m = re.search(r't\s*=\s*"([^"]+)"', s, re.I)
                cur_name = m.group(1) if m else f"zone_{len(zones)}"
                cur_rows = []
                continue
            parts = s.split()
            try:
                cur_rows.append([float(p) for p in parts])
            except ValueError:
                continue
    if cur_name is not None and cur_rows:
        zones[cur_name] = np.array(cur_rows, dtype=np.float64)
    return zones


def load_su2_csv(path: str):
    with open(path, "r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        cols = {}
        for row in reader:
            for k, v in row.items():
                ck = k.strip().strip('"')
                cols.setdefault(ck, []).append(float(v))
    return {k: np.array(v, dtype=np.float64) for k, v in cols.items()}


def load_su2_surface_tecplot(path: str):
    """Parse SU2 SURFACE_TECPLOT_ASCII surface_flow.dat into dict of numpy arrays."""
    var_names = []
    rows = []
    n_nodes = None
    with open(path, "r", encoding="utf-8", errors="ignore") as f:
        for line in f:
            s = line.strip()
            if not s or s.startswith("TITLE"):
                continue
            if s.startswith("VARIABLES"):
                var_names = re.findall(r'"([^"]+)"', s)
                continue
            if s.startswith("ZONE"):
                m = re.search(r"NODES\s*=\s*(\d+)", s)
                if m:
                    n_nodes = int(m.group(1))
                continue
            if n_nodes is not None and len(rows) >= n_nodes:
                break
            parts = s.split()
            if len(parts) == len(var_names):
                rows.append([float(p) for p in parts])
    arr = np.array(rows, dtype=np.float64)
    return {name: arr[:, i] for i, name in enumerate(var_names)}


def parse_forces_breakdown(path: str):
    """Extract CL, CD, CDp, CDv from SU2 forces_breakdown.dat."""
    out = {}
    if not os.path.exists(path):
        return out
    txt = open(path, "r", encoding="utf-8", errors="ignore").read()
    m_cl = re.search(
        r"Total\s+CL:\s*([+-]?\d+\.\d+(?:[eE][+-]?\d+)?)\s*\|\s*Pressure[^:]*:\s*([+-]?\d+\.\d+(?:[eE][+-]?\d+)?)\s*\|\s*Friction[^:]*:\s*([+-]?\d+\.\d+(?:[eE][+-]?\d+)?)",
        txt,
    )
    if m_cl:
        out["CL"] = float(m_cl.group(1))
        out["CLp"] = float(m_cl.group(2))
        out["CLv"] = float(m_cl.group(3))
    m_cd = re.search(
        r"Total\s+CD:\s*([+-]?\d+\.\d+(?:[eE][+-]?\d+)?)\s*\|\s*Pressure[^:]*:\s*([+-]?\d+\.\d+(?:[eE][+-]?\d+)?)\s*\|\s*Friction[^:]*:\s*([+-]?\d+\.\d+(?:[eE][+-]?\d+)?)",
        txt,
    )
    if m_cd:
        out["CD"] = float(m_cd.group(1))
        out["CDp"] = float(m_cd.group(2))
        out["CDv"] = float(m_cd.group(3))
    return out


def analyze_bump(runs_root="/tmp/su2-qual/runs", tmr_root="/tmp/su2-qual/tmr/bump"):
    force_ref = load_tecplot_zones(os.path.join(tmr_root, "force_convergence_sst.dat"))
    cf_conv_ref = load_tecplot_zones(os.path.join(tmr_root, "cf_convergence_sst.dat"))
    cp_ref = load_tecplot_zones(os.path.join(tmr_root, "cp_bump_sst.dat"))
    cf_ref = load_tecplot_zones(os.path.join(tmr_root, "cf_bump_sst.dat"))

    # Fine-grid CFL3D & FUN3D references (row 0 = 1409x641, N=901120)
    cfl3d_fine = force_ref["CFL3D"][0]  # [N, h^2, h, CL, CD, CDp, CDv]
    fun3d_fine = force_ref["FUN3D"][0]
    cfl3d_cp = cp_ref["CFL3D"]
    cfl3d_cf = cf_ref["CFL3D"]

    grids = [
        ("89x41", 3520),
        ("177x81", 14080),
        ("353x161", 56320),
        ("705x321", 225280),
    ]
    results = {
        "cfl3d_1409x641": {
            "CL": float(cfl3d_fine[3]),
            "CD": float(cfl3d_fine[4]),
            "CDp": float(cfl3d_fine[5]),
            "CDv": float(cfl3d_fine[6]),
            "Cf_0.75": float(cf_conv_ref["CFL3D, x=0.75"][0, 3]),
        },
        "fun3d_1409x641": {
            "CL": float(fun3d_fine[3]),
            "CD": float(fun3d_fine[4]),
            "CDp": float(fun3d_fine[5]),
            "CDv": float(fun3d_fine[6]),
            "Cf_0.75": float(cf_conv_ref["FUN3D, x=0.75"][0, 3]),
        },
        "grids": {},
    }

    for gname, ncells in grids:
        rdir = os.path.join(runs_root, f"bump_{gname}")
        surf_p = os.path.join(rdir, "surface_flow.dat")
        hist_p = os.path.join(rdir, "history.csv")
        prof_p = os.path.join(rdir, "profile.json")
        if not (os.path.exists(surf_p) and os.path.exists(hist_p)):
            continue
        prof = json.load(open(prof_p)) if os.path.exists(prof_p) else {}
        hist = load_su2_csv(hist_p)
        surf = load_su2_surface_tecplot(surf_p)
        bd = parse_forces_breakdown(os.path.join(rdir, "forces_breakdown.dat"))

        order = np.argsort(surf["x"])
        x = surf["x"][order]
        cp = surf["Pressure_Coefficient"][order]
        cfx = surf["Skin_Friction_Coefficient_x"][order]
        cfy = surf["Skin_Friction_Coefficient_y"][order]
        cf_mag = np.hypot(cfx, cfy) * np.sign(cfx)
        yplus = surf["Y_Plus"][order]

        # Compare Cp and Cf on interior [0.05, 1.45] to avoid x=0 leading-edge singularity
        mask = (x >= 0.05) & (x <= 1.45)
        cp_ref_interp = np.interp(x[mask], cfl3d_cp[:, 0], cfl3d_cp[:, 1])
        cf_ref_interp = np.interp(x[mask], cfl3d_cf[:, 0], cfl3d_cf[:, 1])
        cp_rmse = float(np.sqrt(np.mean((cp[mask] - cp_ref_interp) ** 2)))
        cf_rmse = float(np.sqrt(np.mean((cf_mag[mask] - cf_ref_interp) ** 2)))

        # Cf at exact NASA TMR monitoring stations
        cf_075 = float(np.interp(0.75, x, cf_mag))
        cf_0632 = float(np.interp(0.6321975, x, cf_mag))
        cf_0868 = float(np.interp(0.8678025, x, cf_mag))
        cf_peak = float(np.max(cf_mag[(x >= 0.3) & (x <= 1.2)]))

        # Matched-grid CFL3D & FUN3D references
        def match_row(arr, n):
            idx = np.argmin(np.abs(arr[:, 0] - n))
            return arr[idx]

        cfl_m = match_row(force_ref["CFL3D"], ncells)
        fun_m = match_row(force_ref["FUN3D"], ncells)

        cd_arr = hist["CD"]
        last500 = cd_arr[-500:] if len(cd_arr) >= 500 else cd_arr
        cd_span_abs = float(np.max(last500) - np.min(last500))
        cd_final = float(cd_arr[-1])
        cd_span_pct = abs(cd_span_abs / cd_final) * 100.0

        # Extract CDp and CDv if in history or breakdown
        cdp = bd.get("CDp")
        cdv = bd.get("CDv")
        # Integrate surface pressure and skin friction directly as independent check
        # In 2D bump: F_p,x = integral p * n_x ds, F_v,x = integral tau_x ds; ref area = 1.5
        dx = np.diff(x)
        y = surf["y"][order]
        dy = np.diff(y)
        ds = np.hypot(dx, dy)
        # Outward wall normal into fluid is (-dy/ds, +dx/ds); force on wall is -p*n_fluid = (+p*dy/ds, -p*dx/ds)
        cdp_int = float(np.sum(0.5 * (cp[:-1] + cp[1:]) * dy) / 1.5)
        cdv_int = float(np.sum(0.5 * (cfx[:-1] + cfx[1:]) * ds) / 1.5)
        cl_int = float(-np.sum(0.5 * (cp[:-1] + cp[1:]) * dx) / 1.5)

        results["grids"][gname] = {
            "ncells": ncells,
            "iters": int(hist["Inner_Iter"][-1]) if "Inner_Iter" in hist else len(cd_arr),
            "rms_rho": float(hist["rms[Rho]"][-1]),
            "rms_k": float(hist["rms[k]"][-1]) if "rms[k]" in hist else None,
            "rms_w": float(hist["rms[w]"][-1]) if "rms[w]" in hist else None,
            "CL": float(hist["CL"][-1]),
            "CD": cd_final,
            "CDp": cdp if cdp is not None else cdp_int,
            "CDv": cdv if cdv is not None else cdv_int,
            "CDp_int": cdp_int,
            "CDv_int": cdv_int,
            "CL_int": cl_int,
            "cd_last500_span_abs": cd_span_abs,
            "cd_last500_span_pct": cd_span_pct,
            "yplus_max": float(np.max(yplus)),
            "yplus_mean": float(np.mean(yplus)),
            "Cf_0.75": cf_075,
            "Cf_0.632": cf_0632,
            "Cf_0.868": cf_0868,
            "Cf_bump_peak": cf_peak,
            "Cp_rmse_vs_cfl3d_fine": cp_rmse,
            "Cf_rmse_vs_cfl3d_fine": cf_rmse,
            "cfl3d_same_grid": {
                "CL": float(cfl_m[3]),
                "CD": float(cfl_m[4]),
                "CDp": float(cfl_m[5]),
                "CDv": float(cfl_m[6]),
            },
            "fun3d_same_grid": {
                "CL": float(fun_m[3]),
                "CD": float(fun_m[4]),
                "CDp": float(fun_m[5]),
                "CDv": float(fun_m[6]),
            },
            "wall_seconds": prof.get("wall_seconds"),
            "peak_rss_mib": prof.get("peak_rss_mib"),
            "threads": prof.get("threads"),
        }
    return results


def find_zero_crossings(x, y, xmin=0.4, xmax=1.5):
    mask = (x >= xmin) & (x <= xmax)
    xs, ys = x[mask], y[mask]
    crossings = []
    for i in range(len(xs) - 1):
        if ys[i] == 0.0:
            crossings.append((float(xs[i]), "exact"))
        elif ys[i] * ys[i + 1] < 0.0:
            xc = xs[i] - ys[i] * (xs[i + 1] - xs[i]) / (ys[i + 1] - ys[i])
            direction = "sep" if ys[i] > 0 else "reatt"
            crossings.append((float(xc), direction))
    return crossings


def find_shock_x(x, cp, xmin=0.50, xmax=0.80):
    mask = (x >= xmin) & (x <= xmax)
    xs, cps = x[mask], cp[mask]
    dcp_dx = np.gradient(cps, xs)
    idx = int(np.argmax(dcp_dx))
    return float(xs[idx]), float(np.min(cps))


def analyze_axibump(runs_root="/tmp/su2-qual/runs", tmr_root="/tmp/su2-qual/tmr/axibump"):
    exp_zones = load_tecplot_zones(os.path.join(tmr_root, "cp.exp.dat"))
    exp_cp = list(exp_zones.values())[0]  # [x/c, cp]
    cfl_cp = list(load_tecplot_zones(os.path.join(tmr_root, "axibump_cfl3d_cp_sst.dat")).values())[0]
    cfl_cf = list(load_tecplot_zones(os.path.join(tmr_root, "axibump_cfl3d_cf_sst.dat")).values())[0]

    exp_shock_x, exp_cp_min = find_shock_x(exp_cp[:, 0], exp_cp[:, 1])
    cfl_shock_x, cfl_cp_min = find_shock_x(cfl_cp[:, 0], cfl_cp[:, 1])
    cfl_cross = find_zero_crossings(cfl_cf[:, 0], cfl_cf[:, 1])
    cfl_at_exp = np.interp(exp_cp[:, 0], cfl_cp[:, 0], cfl_cp[:, 1])
    cfl_exp_rmse = float(np.sqrt(np.mean((cfl_at_exp - exp_cp[:, 1]) ** 2)))
    cfl_exp_max = float(np.max(np.abs(cfl_at_exp - exp_cp[:, 1])))

    results = {
        "experiment": {
            "x_shock_est": exp_shock_x,
            "cp_min": exp_cp_min,
            "x_sep_oilflow": 0.70,
            "x_reatt_oilflow": 1.10,
            "n_cp_points": int(len(exp_cp)),
            "x_range": [float(exp_cp[:, 0].min()), float(exp_cp[:, 0].max())],
        },
        "cfl3d_721x321": {
            "x_shock": cfl_shock_x,
            "cp_min": cfl_cp_min,
            "cf_crossings": cfl_cross,
            "cp_rmse_vs_exp": cfl_exp_rmse,
            "cp_max_err_vs_exp": cfl_exp_max,
        },
        "grids": {},
    }

    for gname in ["181x81", "361x161", "721x321"]:
        rdir = os.path.join(runs_root, f"axibump_{gname}")
        surf_p = os.path.join(rdir, "surface_flow.dat")
        hist_p = os.path.join(rdir, "history.csv")
        prof_p = os.path.join(rdir, "profile.json")
        if not (os.path.exists(surf_p) and os.path.exists(hist_p)):
            continue
        prof = json.load(open(prof_p)) if os.path.exists(prof_p) else {}
        hist = load_su2_csv(hist_p)
        surf = load_su2_surface_tecplot(surf_p)

        order = np.argsort(surf["x"])
        x = surf["x"][order]
        cp = surf["Pressure_Coefficient"][order]
        cfx = surf["Skin_Friction_Coefficient_x"][order]
        cfy = surf["Skin_Friction_Coefficient_y"][order]
        # Signed streamwise skin friction along wall tangent
        y = surf["y"][order]
        dx = np.gradient(x)
        dy = np.gradient(y)
        ds = np.hypot(dx, dy)
        cf_t = (cfx * dx + cfy * dy) / ds
        yplus = surf["Y_Plus"][order]

        x_shock, cp_min = find_shock_x(x, cp)
        cross = find_zero_crossings(x, cf_t)

        # Cp comparison at experimental x/c stations
        su2_at_exp = np.interp(exp_cp[:, 0], x, cp)
        err_exp = su2_at_exp - exp_cp[:, 1]
        cp_rmse_exp = float(np.sqrt(np.mean(err_exp ** 2)))
        cp_max_exp = float(np.max(np.abs(err_exp)))
        cp_max_exp_x = float(exp_cp[int(np.argmax(np.abs(err_exp))), 0])

        # Cp and Cf comparison against CFL3D SST on bump region x/c in [-0.5, 1.5]
        m_cfl = (cfl_cp[:, 0] >= -0.5) & (cfl_cp[:, 0] <= 1.5)
        su2_at_cfl = np.interp(cfl_cp[m_cfl, 0], x, cp)
        cp_rmse_cfl = float(np.sqrt(np.mean((su2_at_cfl - cfl_cp[m_cfl, 1]) ** 2)))

        m_cf = (cfl_cf[:, 0] >= -0.5) & (cfl_cf[:, 0] <= 1.5)
        su2_cf_at_cfl = np.interp(cfl_cf[m_cf, 0], x, cf_t)
        cf_rmse_cfl = float(np.sqrt(np.mean((su2_cf_at_cfl - cfl_cf[m_cf, 1]) ** 2)))

        cd_arr = hist["CD"]
        last500 = cd_arr[-500:] if len(cd_arr) >= 500 else cd_arr
        cd_span_abs = float(np.max(last500) - np.min(last500))
        cd_final = float(cd_arr[-1])
        cd_span_pct = abs(cd_span_abs / cd_final) * 100.0

        results["grids"][gname] = {
            "iters": int(hist["Inner_Iter"][-1]) if "Inner_Iter" in hist else len(cd_arr),
            "rms_rho": float(hist["rms[Rho]"][-1]),
            "rms_k": float(hist["rms[k]"][-1]) if "rms[k]" in hist else None,
            "rms_w": float(hist["rms[w]"][-1]) if "rms[w]" in hist else None,
            "CD": cd_final,
            "cd_last500_span_abs": cd_span_abs,
            "cd_last500_span_pct": cd_span_pct,
            "yplus_max": float(np.max(yplus)),
            "yplus_mean": float(np.mean(yplus)),
            "yplus_bump_max": float(np.max(yplus[(x >= -0.2) & (x <= 1.2)])),
            "x_shock": x_shock,
            "cp_min": cp_min,
            "cf_crossings": cross,
            "cp_rmse_vs_exp": cp_rmse_exp,
            "cp_max_err_vs_exp": cp_max_exp,
            "cp_max_err_x": cp_max_exp_x,
            "cp_rmse_vs_cfl3d": cp_rmse_cfl,
            "cf_rmse_vs_cfl3d": cf_rmse_cfl,
            "wall_seconds": prof.get("wall_seconds"),
            "peak_rss_mib": prof.get("peak_rss_mib"),
            "threads": prof.get("threads"),
        }
    return results


if __name__ == "__main__":
    out = {
        "bump_2d": analyze_bump(),
        "axibump": analyze_axibump(),
    }
    print(json.dumps(out, indent=2))
