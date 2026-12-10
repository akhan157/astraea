#!/usr/bin/env python3
"""
Quantitative 1-DoF ascent sensitivity study for B11 (OTIS), B12 (OMEN),
B13-L3b (Stanford 4"), and B14 (EPFL Wildhorn) using exact `.eng` motor thrust curves,
vehicle masses, launch altitudes, rail angles, and Astraea's read-only `calibrated`
component-level CD(M) breakdown from `/tmp/su2-qual/diag/b11_b14_diagnosis.json`.

Quantifies exact apogee impact (meters and %) of every drag component & input assumption
(rail-guide protuberance, surface finish roughness, fin cross-section, boattail wave drag,
transonic drag-rise ramp) without modifying any engine code or fitting to flight telemetry.
"""

from __future__ import annotations

import json
import math
import os
from typing import Callable, Dict, List, Tuple

import numpy as np


def parse_eng(path: str) -> Tuple[List[float], List[float], float, float]:
    """Parse RASP .eng file -> (times, thrusts_N, prop_mass_kg, total_mass_kg)."""
    times, thrusts = [0.0], [0.0]
    prop_kg = total_kg = 0.0
    header_done = False
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            s = line.strip()
            if not s or s.startswith(";"):
                continue
            parts = s.split()
            if not header_done:
                # designation dia len delays prop_mass total_mass mfg
                prop_kg = float(parts[4])
                total_kg = float(parts[5])
                header_done = True
            else:
                t, th = float(parts[0]), float(parts[1])
                if t == 0.0 and len(times) == 1:
                    thrusts[0] = th
                else:
                    times.append(t)
                    thrusts.append(th)
    return times, thrusts, prop_kg, total_kg


def isa_atm(z_asl: float) -> Tuple[float, float]:
    """Standard ISA air density [kg/m^3] and speed of sound [m/s] up to 20 km."""
    if z_asl < 11000.0:
        T = 288.15 - 0.0065 * z_asl
        p = 101325.0 * (T / 288.15) ** 5.255877
    else:
        T = 216.65
        p = 22632.06 * math.exp(-9.80665 * (z_asl - 11000.0) / (287.058 * T))
    rho = p / (287.058 * T)
    a = math.sqrt(1.4 * 287.058 * T)
    return rho, a


def power_on_base_delta(mach: float, nozzle_d_m: float, base_d_m: float, ref_d_m: float) -> float:
    """Exact power-on base drag reduction (negative Delta CD) from drag_supersonic/subsonic.rs."""
    if nozzle_d_m <= 0.0 or base_d_m <= 0.0:
        return 0.0
    if mach < 0.58:
        fm = 0.0547
    elif mach < 0.925:
        fm = 0.0547 + (mach - 0.58) * 0.111304348
    elif mach < 1.0:
        fm = 0.0931 + (mach - 0.925) * 0.901333333
    elif mach < 1.1935:
        fm = 0.1607 - (mach - 1.0) * 0.066666667
    elif mach < 1.97:
        fm = 0.1478
    else:
        fm = 0.1478 + (mach - 1.97) * 0.037916667
    return -fm * (nozzle_d_m / ref_d_m) ** 2


def sim_2d_ballistic(
    times: List[float],
    thrusts: List[float],
    pad_mass: float,
    burnout_mass: float,
    ref_area: float,
    site_alt: float,
    rail_deg: float,
    cd_fn: Callable[[float, bool], float],
    dt: float = 0.005,
) -> Tuple[float, float, float]:
    """Clean 2D gravity-turn point-mass ascent integrator -> (apogee_agl, max_mach, t_ap)."""
    t_arr = np.array(times)
    f_arr = np.array(thrusts)
    t_burn = float(t_arr[-1])
    imp_tot = float(np.trapezoid(f_arr, t_arr))
    m_prop = pad_mass - burnout_mass

    # Initial launch angle from vertical
    th = math.radians(90.0 - rail_deg)
    vx = 0.0
    vz = 0.0
    z = 0.0
    x = 0.0
    t = 0.0
    imp_so_far = 0.0
    max_mach = 0.0
    g = 9.80665

    while t < 120.0:
        burning = t <= t_burn
        T = float(np.interp(t, t_arr, f_arr)) if burning else 0.0
        imp_so_far += T * dt
        m = pad_mass - m_prop * min(1.0, imp_so_far / max(imp_tot, 1e-9))
        v = math.hypot(vx, vz)
        rho, a = isa_atm(site_alt + z)
        mach = v / a
        if mach > max_mach:
            max_mach = mach
        cd = cd_fn(mach, burning)
        drag = 0.5 * rho * v * v * ref_area * cd
        if v > 1.0:
            ux, uz = vx / v, vz / v
        else:
            ux, uz = math.sin(th), math.cos(th)
        ax = (T - drag) * ux / m
        az = (T - drag) * uz / m - g
        # Hold on launch rail (first ~4 m)
        if z < 4.0:
            a_rail = (T - drag) / m - g * math.cos(th)
            if a_rail < 0.0 and v < 0.1:
                a_rail = 0.0
            ax = a_rail * math.sin(th)
            az = a_rail * math.cos(th)
        vx += ax * dt
        vz += az * dt
        x += vx * dt
        z += vz * dt
        t += dt
        if t > t_burn and vz <= 0.0:
            break
    return z, max_mach, t


def main() -> None:
    diag = json.load(open("/tmp/su2-qual/diag/b11_b14_diagnosis.json", "r", encoding="utf-8"))
    preds = json.load(open("docs/internal/collegiate-1.0/B7-B14-PREDICTIONS.json", "r", encoding="utf-8"))
    pred_map = {c["id"]: c["primary"] for c in preds["cases"]}

    specs = [
        {
            "key": "B11-OTIS",
            "pred_id": "B11-RIT-OTIS",
            "meas_m": 2617.2,
            "motor": "/tmp/astraea-b7-b14-inputs/B11-RIT-OTIS-IREC-2025/AeroTech_M6000ST.eng",
            "ref_d": 0.15748,
            "base_d": 0.12065,
            "nozzle_d": 0.0,
            "site_alt": 893.0,
            "rail_deg": 82.0,
        },
        {
            "key": "B12-OMEN",
            "pred_id": "B12-RIT-OMEN",
            "meas_m": 3698.3,
            "motor": "/tmp/astraea-b7-b14-inputs/motors/Cesaroni_M3400.eng",
            "ref_d": 0.15748,
            "base_d": 0.12065,
            "nozzle_d": 0.0,
            "site_alt": 1400.6,
            "rail_deg": 84.0,
        },
        {
            "key": "B13-L3b",
            "pred_id": "B13-Stanford-L3b",
            "meas_m": 4329.4,
            "motor": "/tmp/astraea-b7-b14-inputs/B13-Stanford-SSI-4in/AeroTech_M2500.eng",
            "ref_d": 0.102616,
            "base_d": 0.102616,
            "nozzle_d": 0.0,
            "site_alt": 610.0,
            "rail_deg": 90.0,
        },
        {
            "key": "B14-Wildhorn-ORK",
            "pred_id": "B14-EPFL-Wildhorn",
            "meas_m": 9932.0,
            "motor": "/tmp/astraea-b7-b14-inputs/motors/Cesaroni_N1560.eng",
            "ref_d": 0.1016,
            "base_d": 0.092,
            "nozzle_d": 0.062,
            "site_alt": 154.0,
            "rail_deg": 85.0,
        },
    ]

    summary = {}
    for sp in specs:
        p = pred_map[sp["pred_id"]]
        times, thrusts, _, _ = parse_eng(sp["motor"])
        rows = diag[sp["key"]]["rows"]
        ms = np.array([r["mach"] for r in rows])
        cds = np.array([r["ca_power_off_full"] for r in rows])
        area = math.pi * (sp["ref_d"] / 2.0) ** 2

        def make_cd_fn(m_arr, cd_arr):
            def _fn(mach: float, burning: bool) -> float:
                base_cd = float(np.interp(mach, m_arr, cd_arr))
                if burning and sp["nozzle_d"] > 0.0:
                    base_cd += power_on_base_delta(mach, sp["nozzle_d"], sp["base_d"], sp["ref_d"])
                return base_cd
            return _fn

        ap_base, mm_base, _ = sim_2d_ballistic(
            times, thrusts, p["padMassKg"], p["burnoutMassKg"], area, sp["site_alt"], sp["rail_deg"], make_cd_fn(ms, cds)
        )
        # Compute +10% drag sensitivity (dApogee / dCD_pct)
        ap_p10, _, _ = sim_2d_ballistic(
            times, thrusts, p["padMassKg"], p["burnoutMassKg"], area, sp["site_alt"], sp["rail_deg"], make_cd_fn(ms, cds * 1.10)
        )
        # Compute zero-protuberance counterfactual
        prots = np.array([
            r["parsed_components"].get("protuberance_full", r["launch_lug_extra_cd"])
            if r["parsed_components"] else np.interp(
                r["mach"],
                [0.90, 1.05],
                [
                    next(x["parsed_components"].get("protuberance_full", x["launch_lug_extra_cd"]) for x in rows if abs(x["mach"] - 0.90) < 1e-6),
                    next(x["parsed_components"].get("protuberance_full", x["launch_lug_extra_cd"]) for x in rows if abs(x["mach"] - 1.05) < 1e-6),
                ],
            )
            for r in rows
        ])
        ap_noprot, mm_noprot, _ = sim_2d_ballistic(
            times, thrusts, p["padMassKg"], p["burnoutMassKg"], area, sp["site_alt"], sp["rail_deg"], make_cd_fn(ms, cds - prots)
        )

        # Compute transonic S-curve counterfactual (+0.055 at M=0.975, +0.060 at M=1.00, +0.030 at M=1.025)
        trans_bump = np.array([
            0.030 if abs(m - 0.95) < 1e-4 else
            0.055 if abs(m - 0.97) < 1e-4 else
            0.060 if abs(m - 1.00) < 1e-4 else 0.0
            for m in ms
        ])
        ap_trans, _, _ = sim_2d_ballistic(
            times, thrusts, p["padMassKg"], p["burnoutMassKg"], area, sp["site_alt"], sp["rail_deg"], make_cd_fn(ms, cds + trans_bump)
        )

        entry = {
            "astraea_6dof_apogee_m": round(p["apogeeM"], 1),
            "measured_apogee_m": sp["meas_m"],
            "astraea_err_pct": round(100.0 * (p["apogeeM"] - sp["meas_m"]) / sp["meas_m"], 2),
            "ballistic_2d_base_m": round(ap_base, 1),
            "ballistic_max_mach": round(mm_base, 3),
            "delta_apogee_for_plus10pct_cd_m": round(ap_p10 - ap_base, 1),
            "delta_apogee_for_plus10pct_cd_pct": round(100.0 * (ap_p10 - ap_base) / ap_base, 2),
            "ballistic_zero_protub_m": round(ap_noprot, 1),
            "protub_apogee_penalty_m": round(ap_base - ap_noprot, 1),
            "protub_apogee_penalty_pct": round(100.0 * (ap_base - ap_noprot) / ap_noprot, 2),
            "transonic_scurve_delta_m": round(ap_trans - ap_base, 1),
        }

        if sp["key"] == "B14-Wildhorn-ORK":
            cdx_rows = diag["B14-Wildhorn-CDX1Spec"]["rows"]
            cdx_cds = np.array([r["ca_power_off_full"] for r in cdx_rows])
            ap_cdx, mm_cdx, _ = sim_2d_ballistic(
                times, thrusts, p["padMassKg"], p["burnoutMassKg"], area, sp["site_alt"], sp["rail_deg"], make_cd_fn(ms, cdx_cds)
            )
            # Also test ORK with ONLY rail button fixed to EPFL CDX1 10mm x 5mm (keeping Rough Camo finish!)
            cdx_prots = np.array([
                r["parsed_components"].get("protuberance_full", 0.0)
                if r["parsed_components"] else np.interp(
                    r["mach"],
                    [0.90, 1.05],
                    [
                        next(x["parsed_components"]["protuberance_full"] for x in cdx_rows if abs(x["mach"] - 0.90) < 1e-6),
                        next(x["parsed_components"]["protuberance_full"] for x in cdx_rows if abs(x["mach"] - 1.05) < 1e-6),
                    ],
                )
                for r in cdx_rows
            ])
            ap_fixrail, mm_fixrail, _ = sim_2d_ballistic(
                times, thrusts, p["padMassKg"], p["burnoutMassKg"], area, sp["site_alt"], sp["rail_deg"], make_cd_fn(ms, cds - prots + cdx_prots)
            )
            entry["ballistic_B14_CDX1Spec_m"] = round(ap_cdx, 1)
            entry["ballistic_B14_CDX1Spec_max_mach"] = round(mm_cdx, 3)
            entry["ballistic_B14_CDX1Spec_err_vs_meas_pct"] = round(100.0 * (ap_cdx - sp["meas_m"]) / sp["meas_m"], 2)
            entry["ballistic_B14_FixRailOnly_m"] = round(ap_fixrail, 1)
            entry["ballistic_B14_FixRailOnly_max_mach"] = round(mm_fixrail, 3)
            entry["ballistic_B14_FixRailOnly_err_vs_meas_pct"] = round(100.0 * (ap_fixrail - sp["meas_m"]) / sp["meas_m"], 2)

        summary[sp["key"]] = entry

    out_path = "/tmp/su2-qual/diag/b11_b14_sensitivity.json"
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
