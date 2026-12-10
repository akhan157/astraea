#!/usr/bin/env python3
"""
Read-only component-level drag diagnosis of B11 (OTIS), B12 (OMEN), B13-L3b (Stanford 4"),
and B14 (EPFL Wildhorn) through Astraea's production `calibrated` solver (`arcas_aero --calibrated`),
plus exact read-only evaluation of all 6 Matrix A axisymmetric geometries at Re_L = 8.0e6.

Zero edits to `crates/` or `src/`. Uses the compiled read-only `arcas_aero` example binary,
supplemented by the exact closed-form `launch_lug` / `launch_lug_sup` formulas from
`crates/astraea-core/src/calibrated/drag_{sub,super}sonic.rs` where `arcas_aero`'s minimal
JSON input struct omits `launchLugDiameter`.
"""

from __future__ import annotations

import json
import math
import os
import re
import subprocess
from typing import Any, Dict, List, Optional


ARCAS_BIN = "crates/astraea-core/target/release/examples/arcas_aero"
OUT_DIR = "/tmp/su2-qual/diag"
INCH = 0.0254


def parse_components_debug(s: Optional[str]) -> Dict[str, float]:
    """Parse Rust Debug string `DragHighMachComponents { body_friction: ..., ... }`."""
    if not s:
        return {}
    out: Dict[str, float] = {}
    for m in re.finditer(r"([a-z_]+):\s*(?:Some\(([-+0-9.eE]+)\)|None|([-+0-9.eE]+))", s):
        k = m.group(1)
        v = m.group(2) if m.group(2) is not None else m.group(3)
        out[k] = float(v) if v is not None else 0.0
    return out


def isentropic_cp(m: float) -> float:
    g = (2.4 / (2.8 * m * m - 0.4)) ** 2.5 * (1.2 * m * m) ** 3.5
    return (2.0 / (1.4 * m * m)) * (g - 1.0)


def base_pressure_number(m: float) -> float:
    if m <= 1.15:
        return -0.21
    if m <= 6.0:
        return -(0.34464 - 0.14358 * m + 0.024909 * m * m - 0.0015993 * m * m * m)
    return -(0.0344 - 0.0108 * (m - 6.0))


def launch_lug_cd(m: float, lug_dia_m: float, body_dia_m: float) -> float:
    """Exact mirror of calibrated::drag_{sub,super}sonic::launch_lug[_sup]."""
    if lug_dia_m <= 0.0:
        return 0.0
    area = math.pi * (lug_dia_m / 2.0) ** 2
    ce = 3.14159 * (body_dia_m / 2.0) ** 2
    if m <= 0.90:
        return 5.75 * area / ce
    if m >= 1.05:
        val = 5.75 * area / ce
        cp = isentropic_cp(m)
        d2 = cp / 2.0
        d3 = base_pressure_number(m)
        return val + 3.0 * (d2 - d3) * (area / ce)
    # Transonic linear blend matches blend_transonic_total endpoint effect
    cd09 = launch_lug_cd(0.90, lug_dia_m, body_dia_m)
    cd105 = launch_lug_cd(1.05, lug_dia_m, body_dia_m)
    return cd09 + (cd105 - cd09) * (m - 0.90) / 0.15


def run_arcas_calibrated(
    vehicle_json: Dict[str, Any], re_per_ft: float, machs: List[float], tag: str
) -> List[Dict[str, Any]]:
    os.makedirs(OUT_DIR, exist_ok=True)
    in_path = os.path.join(OUT_DIR, f"{tag}_in.json")
    with open(in_path, "w", encoding="utf-8") as f:
        json.dump(vehicle_json, f, indent=2)
    m_arg = ",".join(f"{m:.4f}".rstrip("0").rstrip(".") for m in machs)
    cmd = [ARCAS_BIN, "--calibrated", f"{re_per_ft:.1f}", m_arg, in_path]
    out = subprocess.check_output(cmd, text=True)
    data = json.loads(out)["calibrated"]
    for row in data:
        row["parsed_components"] = parse_components_debug(row.get("components"))
    return data


def build_matrix_a_vehicles() -> Dict[str, Dict[str, Any]]:
    """Exact Astraea vehicle JSONs matching all 6 Matrix A axisymmetric presets."""
    common = {
        "forceTurbulentFlow": True,
        "surfaceFinish": "Smooth (Zero Roughness)",
    }
    D = 2.0 * INCH  # 0.0508 m
    l_bt12 = (1.0 - 0.65) * INCH / math.tan(math.radians(12.0))
    l_cyl12 = 10.0 * INCH - l_bt12
    return {
        "rma57i09_boattail": {
            **common,
            "components": [
                {"id": "nose", "name": "VK Nose", "materialId": "aluminum", "type": "nosecone", "shape": "vonkarman", "length": 10.0 * INCH, "baseDiameter": D},
                {"id": "body", "name": "Cylinder", "materialId": "aluminum", "type": "bodytube", "length": 6.0 * INCH, "outerDiameter": D},
                {"id": "bt", "name": "Karman Boattail", "materialId": "aluminum", "type": "transition", "length": 4.0 * INCH, "foreDiameter": D, "aftDiameter": 1.15 * INCH},
            ],
        },
        "vk_cyl_ld10": {
            **common,
            "components": [
                {"id": "nose", "name": "VK Nose", "materialId": "aluminum", "type": "nosecone", "shape": "vonkarman", "length": 10.0 * INCH, "baseDiameter": D},
                {"id": "body", "name": "Cylinder", "materialId": "aluminum", "type": "bodytube", "length": 10.0 * INCH, "outerDiameter": D},
            ],
        },
        "togive_cyl_ld10": {
            **common,
            "components": [
                {"id": "nose", "name": "TO Nose", "materialId": "aluminum", "type": "nosecone", "shape": "ogive", "length": 6.0 * INCH, "baseDiameter": D},
                {"id": "body", "name": "Cylinder", "materialId": "aluminum", "type": "bodytube", "length": 14.0 * INCH, "outerDiameter": D},
            ],
        },
        "cone_cyl_ld10": {
            **common,
            "components": [
                {"id": "nose", "name": "Cone Nose", "materialId": "aluminum", "type": "nosecone", "shape": "conical", "length": 6.0 * INCH, "baseDiameter": D},
                {"id": "body", "name": "Cylinder", "materialId": "aluminum", "type": "bodytube", "length": 14.0 * INCH, "outerDiameter": D},
            ],
        },
        "vk_conical_bt8": {
            **common,
            "components": [
                {"id": "nose", "name": "VK Nose", "materialId": "aluminum", "type": "nosecone", "shape": "vonkarman", "length": 10.0 * INCH, "baseDiameter": D},
                {"id": "body", "name": "Cylinder", "materialId": "aluminum", "type": "bodytube", "length": 8.0 * INCH, "outerDiameter": D},
                {"id": "bt", "name": "Conical 8deg BT", "materialId": "aluminum", "type": "transition", "length": 2.0 * INCH, "foreDiameter": D, "aftDiameter": 0.72 * D},
            ],
        },
        "vk_conical_bt12": {
            **common,
            "components": [
                {"id": "nose", "name": "VK Nose", "materialId": "aluminum", "type": "nosecone", "shape": "vonkarman", "length": 10.0 * INCH, "baseDiameter": D},
                {"id": "body", "name": "Cylinder", "materialId": "aluminum", "type": "bodytube", "length": l_cyl12, "outerDiameter": D},
                {"id": "bt", "name": "Conical 12deg BT", "materialId": "aluminum", "type": "transition", "length": l_bt12, "foreDiameter": D, "aftDiameter": 0.65 * D},
            ],
        },
    }


def build_b11_b14_vehicles() -> Dict[str, Dict[str, Any]]:
    """
    Exact geometries parsed from B11-B14 `.ork` files matching `predict-b7-b14.ts` primary configs,
    plus `B14-CDX1-ref` (EPFL's own RASAero .CDX1 airfoil/rail/finish config) for surgical contrast!
    """
    return {
        "B11-OTIS": {
            "meta": {"peak_mach": 0.86, "apogee_err_pct": +12.0, "re_per_ft": 5.5e6, "launch_lug_d_m": 0.0, "body_d_m": 0.15748},
            "vehicle": {
                "forceTurbulentFlow": False,
                "surfaceFinish": "Smooth (Zero Roughness)",  # orkParser: 'finishpolished' falls through -> default smooth
                "components": [
                    {"id": "n", "name": "Nose", "materialId": "fiberglass", "type": "nosecone", "shape": "ogive", "length": 0.508, "baseDiameter": 0.15748},
                    {
                        "id": "b", "name": "Body", "materialId": "fiberglass", "type": "bodytube",
                        "length": 0.1524 + 0.8001 + 0.5588 + 0.9144, "outerDiameter": 0.15748,
                        "railGuideDiameter": 0.015748, "railGuideHeight": 0.0114173 + 0.003175 + 0.003175,
                    },
                    {
                        "id": "f", "name": "Fins", "materialId": "carbon", "type": "trapezoidfinset",
                        "finCount": 4, "rootChord": 0.300, "tipChord": 0.0553, "span": 0.127,
                        "sweepLength": 0.1714, "thickness": 0.0047625, "crossSection": "rounded",
                        "axialOffset": (0.1524 + 0.8001 + 0.5588 + 0.9144) - 0.300,
                    },
                    {"id": "bt", "name": "BoatTail", "materialId": "fiberglass", "type": "transition", "length": 0.2032, "foreDiameter": 0.15748, "aftDiameter": 0.12065},
                ],
            },
        },
        "B12-OMEN": {
            "meta": {"peak_mach": 0.97, "apogee_err_pct": -1.9, "re_per_ft": 5.5e6, "launch_lug_d_m": 0.010, "body_d_m": 0.15748},
            "vehicle": {
                "forceTurbulentFlow": False,
                "surfaceFinish": "Rough Camouflage Paint",  # orkParser: 'normal' -> Rough Camouflage Paint (30.5 um)
                "components": [
                    {"id": "n", "name": "Nose", "materialId": "fiberglass", "type": "nosecone", "shape": "ogive", "length": 0.5588, "baseDiameter": 0.15748},
                    {"id": "b", "name": "Body", "materialId": "fiberglass", "type": "bodytube", "length": 0.0889 + 0.19685 + 0.9652 + 0.889, "outerDiameter": 0.15748},
                    {
                        "id": "f", "name": "Fins", "materialId": "carbon", "type": "trapezoidfinset",
                        "finCount": 4, "rootChord": 0.3048, "tipChord": 0.1016, "span": 0.14986,
                        "sweepLength": 0.12954, "thickness": 0.0047625, "crossSection": "rounded",
                        "axialOffset": (0.0889 + 0.19685 + 0.9652 + 0.889) - 0.3048,
                    },
                    {"id": "bt", "name": "BoatTail", "materialId": "fiberglass", "type": "transition", "length": 0.1524, "foreDiameter": 0.15748, "aftDiameter": 0.12065},
                ],
            },
        },
        "B13-L3b": {
            "meta": {"peak_mach": 1.26, "apogee_err_pct": +10.1, "re_per_ft": 6.0e6, "launch_lug_d_m": 0.016002, "body_d_m": 0.102616},
            "vehicle": {
                "forceTurbulentFlow": False,
                "surfaceFinish": "Rough Camouflage Paint",  # orkParser: mixed ('normal' most common)
                "components": [
                    {"id": "n", "name": "Nose", "materialId": "carbon", "type": "nosecone", "shape": "parabolic", "length": 0.394208, "baseDiameter": 0.102616},
                    {"id": "b", "name": "Body", "materialId": "carbon", "type": "bodytube", "length": 0.2413 + 1.19634 + 1.4605, "outerDiameter": 0.102616},
                    {
                        "id": "f", "name": "Fins", "materialId": "carbon", "type": "trapezoidfinset",
                        "finCount": 3, "rootChord": 0.254, "tipChord": 0.0508, "span": 0.08128,
                        "sweepLength": 0.1778, "thickness": 0.003175, "crossSection": "square",
                        "axialOffset": (0.2413 + 1.19634 + 1.4605) - 0.254,
                    },
                ],
            },
        },
        "B14-Wildhorn-ORK": {
            "meta": {"peak_mach": 1.44, "apogee_err_pct": -21.1, "re_per_ft": 7.0e6, "launch_lug_d_m": 0.0, "body_d_m": 0.1016},
            "vehicle": {
                "forceTurbulentFlow": False,
                "surfaceFinish": "Rough Camouflage Paint",  # orkParser: 'normal' -> Rough Camouflage Paint (30.5 um)
                "components": [
                    {"id": "n", "name": "Nose", "materialId": "carbon", "type": "nosecone", "shape": "powerlaw", "length": 0.530, "baseDiameter": 0.1016},
                    {
                        "id": "b", "name": "Body", "materialId": "carbon", "type": "bodytube",
                        "length": 0.34 + 0.018 + 0.772 + 0.15 + 1.255, "outerDiameter": 0.1016,
                        "railGuideDiameter": 0.020, "railGuideHeight": 0.01425 + 0.002 + 0.002,  # orkParser sums height+baseheight+flangeheight!
                    },
                    {
                        "id": "f", "name": "Fins", "materialId": "carbon", "type": "trapezoidfinset",
                        "finCount": 4, "rootChord": 0.300, "tipChord": 0.050, "span": 0.095,
                        "sweepLength": 0.230, "thickness": 0.003, "crossSection": "airfoil",  # -> SubsonicNaca!
                        "axialOffset": (0.34 + 0.018 + 0.772 + 0.15 + 1.255) - 0.300,
                    },
                    {"id": "bt", "name": "BoatTail", "materialId": "steel", "type": "transition", "length": 0.069, "foreDiameter": 0.1016, "aftDiameter": 0.092},
                ],
            },
        },
        "B14-Wildhorn-NoRail": {
            "meta": {"peak_mach": 1.44, "apogee_err_pct": None, "re_per_ft": 7.0e6, "launch_lug_d_m": 0.0, "body_d_m": 0.1016},
            "vehicle": {
                "forceTurbulentFlow": False,
                "surfaceFinish": "Rough Camouflage Paint",
                "components": [
                    {"id": "n", "name": "Nose", "materialId": "carbon", "type": "nosecone", "shape": "powerlaw", "length": 0.530, "baseDiameter": 0.1016},
                    {"id": "b", "name": "Body", "materialId": "carbon", "type": "bodytube", "length": 2.535, "outerDiameter": 0.1016},
                    {
                        "id": "f", "name": "Fins", "materialId": "carbon", "type": "trapezoidfinset",
                        "finCount": 4, "rootChord": 0.300, "tipChord": 0.050, "span": 0.095,
                        "sweepLength": 0.230, "thickness": 0.003, "crossSection": "airfoil",
                        "axialOffset": 2.535 - 0.300,
                    },
                    {"id": "bt", "name": "BoatTail", "materialId": "steel", "type": "transition", "length": 0.069, "foreDiameter": 0.1016, "aftDiameter": 0.092},
                ],
            },
        },
        "B14-Wildhorn-CDX1Spec": {
            "meta": {"peak_mach": 1.44, "apogee_err_pct": None, "re_per_ft": 7.0e6, "launch_lug_d_m": 0.0, "body_d_m": 0.1016},
            "vehicle": {
                "forceTurbulentFlow": True,
                "surfaceFinish": "Smooth Paint",
                "components": [
                    {"id": "n", "name": "Nose", "materialId": "carbon", "type": "nosecone", "shape": "powerlaw", "length": 0.530, "baseDiameter": 0.1016},
                    {
                        "id": "b", "name": "Body", "materialId": "carbon", "type": "bodytube",
                        "length": 2.535, "outerDiameter": 0.1016,
                        "railGuideDiameter": 0.394 * INCH, "railGuideHeight": 0.19685 * INCH,  # EPFL CDX1 values (10mm x 5mm)
                    },
                    {
                        "id": "f", "name": "Fins", "materialId": "carbon", "type": "trapezoidfinset",
                        "finCount": 4, "rootChord": 0.300, "tipChord": 0.050, "span": 0.095,
                        "sweepLength": 0.230, "thickness": 0.003, "crossSection": "double_wedge",
                        "airfoilSection": "Hexagonal", "leadingEdgeBevel": 0.9843 * INCH, "trailingEdgeBevel": 0.9843 * INCH,
                        "axialOffset": 2.535 - 0.300,
                    },
                    {"id": "bt", "name": "BoatTail", "materialId": "steel", "type": "transition", "length": 0.069, "foreDiameter": 0.1016, "aftDiameter": 0.092},
                ],
            },
        },
    }


def main() -> None:
    os.makedirs(OUT_DIR, exist_ok=True)

    # 1. Matrix A Astraea read-only calibrated baseline at Re_L = 8.0e6 (Re/ft = 4.8e6)
    mat_a_machs = [0.60, 0.80, 0.90, 0.925, 0.95, 0.975, 1.00, 1.025, 1.05, 1.20, 1.40, 2.00]
    mat_a_out = {}
    for name, v in build_matrix_a_vehicles().items():
        mat_a_out[name] = run_arcas_calibrated(v, 4_800_000.0, mat_a_machs, f"matA_{name}")
    with open(os.path.join(OUT_DIR, "matrix_a_astraea.json"), "w", encoding="utf-8") as f:
        json.dump(mat_a_out, f, indent=2)
    print(f"Saved Matrix A Astraea calibrated baselines: {os.path.join(OUT_DIR, 'matrix_a_astraea.json')}")

    # 2. B11-B14 surgical component breakdown across M = 0.50 - 1.50
    b_machs = [0.50, 0.70, 0.80, 0.86, 0.90, 0.95, 0.97, 1.00, 1.05, 1.15, 1.26, 1.35, 1.44, 1.50]
    b_out = {}
    for name, spec in build_b11_b14_vehicles().items():
        meta = spec["meta"]
        rows = run_arcas_calibrated(spec["vehicle"], meta["re_per_ft"], b_machs, f"diag_{name}")
        # Add exact launch-lug increment where arcas_aero minimal CLI omits launchLugDiameter
        for r in rows:
            lug_cd = launch_lug_cd(r["mach"], meta["launch_lug_d_m"], meta["body_d_m"])
            r["launch_lug_extra_cd"] = lug_cd
            r["ca_power_off_full"] = r["ca_power_off"] + lug_cd
            if r["parsed_components"]:
                r["parsed_components"]["protuberance_full"] = r["parsed_components"].get("protuberance", 0.0) + lug_cd
        b_out[name] = {"meta": meta, "rows": rows}

    diag_path = os.path.join(OUT_DIR, "b11_b14_diagnosis.json")
    with open(diag_path, "w", encoding="utf-8") as f:
        json.dump(b_out, f, indent=2)

    # Print crisp component breakdown tables at key Mach numbers
    for name in ("B11-OTIS", "B12-OMEN", "B13-L3b", "B14-Wildhorn-ORK", "B14-Wildhorn-NoRail", "B14-Wildhorn-CDX1Spec"):
        print(f"\n==================== {name} ====================")
        print(f"{'Mach':>5} {'CD_tot':>7} {'b_fric':>7} {'n_wav/bp':>8} {'b_base':>7} {'bt_ao':>7} {'f_fp':>7} {'f_int':>7} {'f_sup':>7} {'f_bas':>7} {'protub':>7} {'prot%':>6}")
        for r in b_out[name]["rows"]:
            m = r["mach"]
            if m not in (0.50, 0.80, 0.86, 0.90, 1.05, 1.26, 1.44, 1.50):
                continue
            c = r["parsed_components"]
            tot = r["ca_power_off_full"]
            bf = c.get("body_friction", 0.0)
            nw = c.get("nose_wave", 0.0) + c.get("body_pressure", 0.0)
            bb = c.get("body_base", 0.0)
            bt = c.get("fin_extra", 0.0)  # reducer_pressure_ao + expansion_pressure_an
            ffp = c.get("fin_friction_pressure", 0.0) + c.get("fin_friction_pressure_sup", 0.0)
            fi = c.get("fin_interference", 0.0)
            fis = c.get("fin_interference_sup", 0.0)
            fb = c.get("fin_base", 0.0)
            pr = c.get("protuberance_full", r["launch_lug_extra_cd"])
            pct = (100.0 * pr / tot) if tot > 0 else 0.0
            print(f"{m:5.2f} {tot:7.4f} {bf:7.4f} {nw:8.4f} {bb:7.4f} {bt:7.4f} {ffp:7.4f} {fi:7.4f} {fis:7.4f} {fb:7.4f} {pr:7.4f} {pct:5.1f}%")


if __name__ == "__main__":
    main()
