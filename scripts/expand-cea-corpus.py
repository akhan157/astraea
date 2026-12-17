#!/usr/bin/env python3
"""
Wave 5 helper: Runs compiled official NASA-Glenn FCEA2 (May 21, 2004) to append 13 additional
full 3-station (chamber + throat + exit) frozen-expansion cases across all propellant families
(AP/HTPB, AN/HTPB, KP/HTPB, KNSB, KNDX, KNSU, APCP, AP/Al/HTPB/Fe2O3) to scripts/cea-propellant-corpus.json,
bringing full 3-station frozen-exit verification from 3/14 -> 16/27 while preserving all 14 original cases untouched.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import tempfile

FCEA2_DEFAULT = os.environ.get("FCEA2_BIN", "FCEA2")
CEA_LIB_DEFAULT = os.environ.get("CEA_LIB_DIR", ".")


def fmt_formula(fdict):
    return " ".join(f"{el} {val}" for el, val in fdict.items())


def parse_nums(s):
    out = []
    for tok in s.split():
        tok = re.sub(r"(\d)([+-]\d+)$", r"\1e\2", tok)
        try:
            out.append(float(tok))
        except ValueError:
            pass
    return out


def parse_section(text, include_species=False):
    res = {}
    keys = [
        ("p_bar", r"^\s*P,\s*BAR\s+(.*)$"),
        ("t", r"^\s*T,\s*K\s+(.*)$"),
        ("m", r"^\s*M,\s*\(1/n\)\s+(.*)$"),
        ("cp", r"^\s*Cp,\s*KJ/\(KG\)\(K\)\s+(.*)$"),
        ("gamma", r"^\s*GAMMAs\s+(.*)$"),
        ("son", r"^\s*SON VEL,M/SEC\s+(.*)$"),
        ("mach", r"^\s*MACH NUMBER\s+(.*)$"),
        ("ae_at", r"^\s*Ae/At\s+(.*)$"),
        ("cstar", r"^\s*CSTAR,\s*M/SEC\s+(.*)$"),
        ("cf", r"^\s*CF\s+(.*)$"),
        ("ivac", r"^\s*Ivac,\s*M/SEC\s+(.*)$"),
        ("isp", r"^\s*Isp,\s*M/SEC\s+(.*)$"),
    ]
    for k, pat in keys:
        m = re.search(pat, text, re.M)
        if m:
            res[k] = parse_nums(m.group(1))
    if include_species:
        species = {}
        in_mf = False
        for line in text.splitlines():
            if "MOLE FRACTIONS" in line:
                in_mf = True
                continue
            if in_mf:
                if not line.strip():
                    if species:
                        break
                    continue
                if line.strip().startswith("*"):
                    continue
                m = re.match(r"^\s*([*A-Za-z0-9()_+-]+)\s+([-0-9.+eE ]+)$", line)
                if m:
                    sp = m.group(1).lstrip("*")
                    vals = parse_nums(m.group(2))
                    if vals:
                        species[sp] = vals
        res["species"] = species
    return res


def run_fcea2(ing, name, recipe, pc_pa, exit_spec, fcea2_bin, cea_lib_dir, lib_path=None):
    pc_bar = pc_pa / 1e5
    if "pressure_pa" in exit_spec:
        pip = pc_pa / exit_spec["pressure_pa"]
        ex_line = f"  p,bar={pc_bar:.6f} pi/p={pip:.6f}"
    else:
        ex_line = f"  p,bar={pc_bar:.6f} sup={exit_spec['area_ratio']:.6f}"
    reac_lines = []
    for k, wt in recipe.items():
        d = ing[k]
        hf_kj = d["hf_j_per_mol"] / 1000.0
        reac_lines.append(
            f"  name={k[:15]} wt%={wt:.6f} h,kj/mol={hf_kj:.4f} t(k)=298.15\n    {fmt_formula(d['formula'])}"
        )
    inp = (
        f"prob case={re.sub(r'[^A-Za-z0-9]', '', name)[:15]} ro equilibrium frozen nfz=1\n"
        f"{ex_line}\nreac\n"
        + "\n".join(reac_lines)
        + "\noutput short\nend\n"
    )
    with tempfile.TemporaryDirectory() as td:
        for fn in ("thermo.lib", "trans.lib"):
            os.symlink(os.path.join(cea_lib_dir, fn), os.path.join(td, fn))
        with open(os.path.join(td, "case.inp"), "w", encoding="utf-8") as f:
            f.write(inp)
        env = os.environ.copy()
        if lib_path:
            env["LD_LIBRARY_PATH"] = lib_path + ":" + env.get("LD_LIBRARY_PATH", "")
        proc = subprocess.run([fcea2_bin], input="case\n", text=True, cwd=td, capture_output=True, env=env)
        if proc.returncode != 0:
            raise RuntimeError(f"FCEA2 failed on {name}: {proc.stderr}")
        out = open(os.path.join(td, "case.out"), encoding="utf-8").read()
    parts = out.split("THEORETICAL ROCKET PERFORMANCE ASSUMING FROZEN COMPOSITION")
    if len(parts) < 2:
        raise RuntimeError(f"No frozen section in FCEA2 output for {name}")
    eq = parse_section(parts[0], include_species=True)
    fz = parse_section(parts[1], include_species=False)
    if len(fz.get("t", [])) < 3:
        raise RuntimeError(f"{name}: expected 3 frozen stations, got {len(fz.get('t', []))}")
    return {
        "name": name,
        "recipe": recipe,
        "pc_pa": pc_pa,
        "exit": exit_spec,
        "equilibrium": eq,
        "frozen": fz,
    }


NEW_CASES = [
    ("AP/HTPB 84/16", {"ammonium_perchlorate": 84, "htpb": 16}, 6894757.293168, {"pressure_pa": 101325.0}),
    ("AP/HTPB 75/25", {"ammonium_perchlorate": 75, "htpb": 25}, 6894757.293168, {"pressure_pa": 101325.0}),
    ("AP/HTPB 80/20 eps 8", {"ammonium_perchlorate": 80, "htpb": 20}, 6894757.293168, {"area_ratio": 8.0}),
    ("AP/HTPB 80/20 low Pc", {"ammonium_perchlorate": 80, "htpb": 20}, 3447378.646584, {"pressure_pa": 101325.0}),
    ("AN/HTPB 85/15", {"ammonium_nitrate": 85, "htpb": 15}, 6894757.293168, {"pressure_pa": 101325.0}),
    ("AN/HTPB 75/25", {"ammonium_nitrate": 75, "htpb": 25}, 6894757.293168, {"pressure_pa": 101325.0}),
    ("AN/HTPB 80/20 eps 6", {"ammonium_nitrate": 80, "htpb": 20}, 6894757.293168, {"area_ratio": 6.0}),
    ("KP/HTPB 80/20 eps 6", {"potassium_perchlorate": 80, "htpb": 20}, 6894757.293168, {"area_ratio": 6.0}),
    ("KNSB 65/35 eps 2", {"potassium_nitrate": 65, "sorbitol": 35}, 6894757.293168, {"area_ratio": 2.0}),
    ("KNDX 65/35 eps 3", {"potassium_nitrate": 65, "dextrose": 35}, 6894757.293168, {"area_ratio": 3.0}),
    ("KNSU 65/35 eps 3", {"potassium_nitrate": 65, "sucrose": 35}, 6894757.293168, {"area_ratio": 3.0}),
    ("APCP 70/18/12 eps 3", {"ammonium_perchlorate": 70, "aluminum": 18, "htpb": 12}, 6894757.293168, {"area_ratio": 3.0}),
    ("AP/Al/HTPB/Fe2O3 eps 3", {"ammonium_perchlorate": 68, "aluminum": 18, "htpb": 12, "iron_oxide": 2}, 6894757.293168, {"area_ratio": 3.0}),
]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True)
    ap.add_argument("--dst", required=True)
    ap.add_argument("--fcea2", default=FCEA2_DEFAULT)
    ap.add_argument("--cea-lib-dir", default=CEA_LIB_DEFAULT)
    ap.add_argument("--ld-library-path", default=None)
    args = ap.parse_args()
    base = json.load(open(args.src, encoding="utf-8"))
    existing_names = {c["name"] for c in base["cases"]}
    added = 0
    for name, rec, pc, ex in NEW_CASES:
        if name in existing_names:
            continue
        base["cases"].append(run_fcea2(base["ingredients"], name, rec, pc, ex, args.fcea2, args.cea_lib_dir, args.ld_library_path))
        added += 1
    fcea2_sha = hashlib.sha256(open(args.fcea2, "rb").read()).hexdigest() if os.path.isfile(args.fcea2) else None
    thermo_path = os.path.join(args.cea_lib_dir, "thermo.lib")
    thermo_sha = hashlib.sha256(open(thermo_path, "rb").read()).hexdigest() if os.path.isfile(thermo_path) else None
    base["source"] = (
        "Original 14 cases: NASA CEA2 (Glenn, 2002) via RocketCEA (preserved verbatim); "
        "13 added 3-station frozen-exit cases: compiled NASA-Glenn FCEA2 (May 21, 2004)"
    )
    base["wave5ExpansionProvenance"] = {
        "addedCaseNames": [c[0] for c in NEW_CASES],
        "fcea2BinarySha256": fcea2_sha,
        "thermoLibSha256": thermo_sha,
    }
    with open(args.dst, "w", encoding="utf-8") as f:
        json.dump(base, f, indent=1)
        f.write("\n")
    fz3 = sum(1 for c in base["cases"] if len(c["frozen"]["t"]) >= 3)
    print(f"Wrote {args.dst}: {len(base['cases'])} total cases (+{added}), {fz3} with full 3-station frozen exit.")


if __name__ == "__main__":
    main()
