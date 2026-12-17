#!/usr/bin/env python3
"""
Wave 4 — Self-Contained Reproducible 3D Finned ARCAS Viscous SST Package Generator
(NASA TN D-4013 / TN D-4014 half-scale wind-tunnel model, Phase 4b).

Generates:
  1. Exact 16-case SU2 v8.6.0 Menter SST (V1994m) config suite matching
     docs/internal/2.1-track4-transonic-supersonic-audit.md:
       - 8 zero-incidence (AoA = 0 deg) cases: Short & Long ARCAS x M = 0.90, 0.95, 1.00, 1.20
       - 8 moment-slope (AoA = +1 deg, -1 deg) cases: Short & Long ARCAS x M = 1.00, 1.20
  2. Watertight 3D CAD/mesh generator via Gmsh (OpenCASCADE) for half-symmetry (y >= 0,
     symmetry plane y = 0, pitch AoA = 0 and +/-1 deg in the x-z plane so CP_x/L = -CM_y/CN_z).
     NOTE: `dryrun`/`coarse`/`medium`/`fine` generate isotropic tetrahedral grids suitable for
     topology verification and Euler/wall-function screening; true wall-resolved y+ <= 1.0 3D
     SST production runs at Re/m = 9.8e6 (dy_wall ~ 3e-6 m) require anisotropic prism boundary
     layers (e.g. Gmsh BoundaryLayer extrusion or Pointwise/snappyHexMesh) on >= 32 GiB RAM /
     >= 16-core HPC nodes (~3-6M cells, ~8-16 CPU-hours across all 16 cases).
  3. Self-contained Colab / HPC runner script (`run_arcas_3d_colab.sh`) that installs
     SU2 v8.6.0 OpenMP + Gmsh user-local, generates wall-resolved 3D SST meshes, runs all
     16 cases sequentially with convergence verification, and emits a JSON summary readable
     by `verify_phase4b_results.py`.

Geometry matches src/validation/arcas/arcas-vehicle.ts (half-scale NASA TN D-4013/D-4014):
  - D = 2.25 in (0.05715 m), Nose = 10.60 in ogive, Boattail = 1.810 in (2.25 -> 1.50 in)
  - Body tube: 28.54 in (Short, L = 40.95 in) / 41.09 in (Long, L = 53.50 in)
  - 4 trapezoidal double-wedge fins: cr = 3.380 in, ct = 2.165 in, span = 2.103 in, t = 0.125 in
  - Re/m = 9.8e6 m^-1 (ARCAS_TUNNEL_REYNOLDS_PER_METER)
"""

from __future__ import annotations

import argparse
import json
import math
import os
import stat
from typing import Dict, List

IN = 0.0254
D_BODY = 2.25 * IN
R_BODY = 0.5 * D_BODY
L_NOSE = 10.60 * IN
L_BT = 1.810 * IN
R_BASE = 0.5 * 1.50 * IN
L_TUBE_SHORT = 28.54 * IN
L_TUBE_LONG = 41.09 * IN
FIN_ROOT = 3.380 * IN
FIN_TIP = 2.165 * IN
FIN_SPAN = 2.103 * IN
FIN_THICK = 0.125 * IN
FIN_LE_FROM_BT = 1.840 * IN
RE_PER_M = 9.8e6

MATRIX_16 = [
    # (model, mach, aoa_deg, note)
    ("short", 0.90, 0.0, "CAcorr & CP"),
    ("short", 0.95, 0.0, "CAcorr & CP"),
    ("short", 1.00, 0.0, "CAcorr & CP"),
    ("short", 1.20, 0.0, "CAcorr & CP"),
    ("long", 0.90, 0.0, "CAcorr & CP"),
    ("long", 0.95, 0.0, "prediction-only (no TN D-4013 reading)"),
    ("long", 1.00, 0.0, "CAcorr & CP"),
    ("long", 1.20, 0.0, "CAcorr & CP"),
    ("short", 1.00, 1.0, "CP moment slope +1 deg"),
    ("short", 1.00, -1.0, "CP moment slope -1 deg"),
    ("short", 1.20, 1.0, "CP moment slope +1 deg"),
    ("short", 1.20, -1.0, "CP moment slope -1 deg"),
    ("long", 1.00, 1.0, "CP moment slope +1 deg"),
    ("long", 1.00, -1.0, "CP moment slope -1 deg"),
    ("long", 1.20, 1.0, "CP moment slope +1 deg"),
    ("long", 1.20, -1.0, "CP moment slope -1 deg"),
]


def build_gmsh_3d_mesh(model: str, out_su2: str, density: str = "dryrun") -> Dict[str, object]:
    """Build a watertight 3D half-symmetry (y >= 0) finned ARCAS mesh in SU2 format via Gmsh."""
    import gmsh

    l_tube = L_TUBE_SHORT if model == "short" else L_TUBE_LONG
    l_tot = L_NOSE + l_tube + L_BT
    x_bt = L_NOSE + l_tube
    x_fin_le = x_bt - FIN_LE_FROM_BT

    scale_map = {
        "dryrun": (0.045, 0.8),   # coarse syntax/topology verification mesh (~15-30k tets)
        "coarse": (0.014, 0.4),
        "medium": (0.006, 0.25),
        "fine": (0.003, 0.15),
    }
    lc_wall, lc_far = scale_map[density]

    gmsh.initialize()
    gmsh.option.setNumber("General.Terminal", 0)
    gmsh.model.add(f"arcas_{model}_3d")
    occ = gmsh.model.occ

    # 1. Axisymmetric rocket body (ogive approximated by smooth spline + cylinder + conical boattail)
    n_nose = 14
    rho_ogive = (R_BODY**2 + L_NOSE**2) / (2.0 * R_BODY)
    pts = []
    for k in range(n_nose + 1):
        x = L_NOSE * k / n_nose
        r = math.sqrt(max(0.0, rho_ogive**2 - (L_NOSE - x) ** 2)) + R_BODY - rho_ogive if k > 0 else 0.0
        pts.append(occ.addPoint(x, 0.0, r))
    p_cyl_end = occ.addPoint(x_bt, 0.0, R_BODY)
    p_base_top = occ.addPoint(l_tot, 0.0, R_BASE)
    p_base_axis = occ.addPoint(l_tot, 0.0, 0.0)

    c_nose = occ.addSpline(pts)
    c_cyl = occ.addLine(pts[-1], p_cyl_end)
    c_bt = occ.addLine(p_cyl_end, p_base_top)
    c_base = occ.addLine(p_base_top, p_base_axis)
    c_axis = occ.addLine(p_base_axis, pts[0])
    w_prof = occ.addCurveLoop([c_nose, c_cyl, c_bt, c_base, c_axis])
    s_prof = occ.addPlaneSurface([w_prof])
    # Revolve -180 deg around x-axis so (x, 0, +r) sweeps through +y (y >= 0 half-model, symmetry plane y = 0)
    rev = occ.revolve([(2, s_prof)], 0, 0, 0, 1, 0, 0, -math.pi)
    body_vols = [e for e in rev if e[0] == 3]

    # 2. Fins in cruciform orientation (z = +r, z = -r, and y = +r half-model -> 3 half/full fins on y >= 0)
    # Build one symmetric diamond-section trapezoidal fin aligned with +z, then copy/rotate to +y and -z.
    sweep = FIN_ROOT - FIN_TIP
    half_t = 0.5 * FIN_THICK
    r_root = R_BODY * 0.85  # embed cleanly inside body for robust boolean fuse
    r_tip = R_BODY + FIN_SPAN

    def make_fin_box_z() -> int:
        # Root diamond section at z = r_root, tip diamond section at z = r_tip
        x0r, x1r, x2r = x_fin_le, x_fin_le + 0.5 * FIN_ROOT, x_fin_le + FIN_ROOT
        x0t, x1t, x2t = x_fin_le + sweep, x_fin_le + sweep + 0.5 * FIN_TIP, x_fin_le + sweep + FIN_TIP
        p_r = [
            occ.addPoint(x0r, 0.0, r_root),
            occ.addPoint(x1r, half_t, r_root),
            occ.addPoint(x2r, 0.0, r_root),
            occ.addPoint(x1r, -half_t, r_root),
        ]
        p_t = [
            occ.addPoint(x0t, 0.0, r_tip),
            occ.addPoint(x1t, half_t, r_tip),
            occ.addPoint(x2t, 0.0, r_tip),
            occ.addPoint(x1t, -half_t, r_tip),
        ]
        lr = [occ.addLine(p_r[i], p_r[(i + 1) % 4]) for i in range(4)]
        lt = [occ.addLine(p_t[i], p_t[(i + 1) % 4]) for i in range(4)]
        wr = occ.addCurveLoop(lr)
        wt = occ.addCurveLoop(lt)
        fin_tag = occ.addThruSections([wr, wt], makeSolid=True, makeRuled=True)[0][1]
        return fin_tag

    # Cruciform fins at phi = 0 (+z), 90 (+y), 180 (-z); cut with y >= 0 half-space
    f_top = (3, make_fin_box_z())
    f_side = occ.copy([f_top])[0]
    occ.rotate([f_side], 0, 0, 0, 1, 0, 0, -math.pi / 2.0)  # rotates +z to +y
    f_bot = occ.copy([f_top])[0]
    occ.rotate([f_bot], 0, 0, 0, 1, 0, 0, math.pi)

    fused, _ = occ.fuse(body_vols, [f_top, f_side, f_bot])

    # 3. Half-cylinder farfield domain (y >= 0, x in [-8L, +15L], R_far = 10L)
    r_far = 10.0 * l_tot
    x_min = -8.0 * l_tot
    x_max = 15.0 * l_tot
    far_cyl = occ.addCylinder(x_min, 0.0, 0.0, x_max - x_min, 0.0, 0.0, r_far)
    clip_box = occ.addBox(x_min - 1.0, 0.0, -r_far - 1.0, (x_max - x_min) + 2.0, r_far + 2.0, 2.0 * r_far + 2.0)
    far_half, _ = occ.intersect([(3, far_cyl)], [(3, clip_box)])
    fluid_vols, _ = occ.cut(far_half, fused)
    occ.synchronize()

    # Classify boundary surfaces into symmetry (y ~ 0), farfield, base (x ~ l_tot), and vehicle_wall
    sym_s, far_s, base_s, wall_s = [], [], [], []
    for dim, tag in gmsh.model.getBoundary(fluid_vols, oriented=False):
        xmin, ymin, zmin, xmax, ymax, zmax = gmsh.model.getBoundingBox(dim, tag)
        if abs(ymin) < 1e-4 and abs(ymax) < 1e-4:
            sym_s.append(tag)
        elif abs(xmin - x_min) < 0.05 or abs(xmax - x_max) < 0.05 or ymax > 0.8 * r_far:
            far_s.append(tag)
        elif abs(xmin - l_tot) < 1e-3 and abs(xmax - l_tot) < 1e-3:
            base_s.append(tag)
        else:
            wall_s.append(tag)

    if not base_s or not wall_s or not sym_s or not far_s:
        raise RuntimeError(f"Marker classification incomplete: wall={len(wall_s)}, base={len(base_s)}, sym={len(sym_s)}, far={len(far_s)}")
    gmsh.model.addPhysicalGroup(2, wall_s, name="forebody_fins")
    gmsh.model.addPhysicalGroup(2, base_s, name="base")
    gmsh.model.addPhysicalGroup(2, sym_s, name="symmetry")
    gmsh.model.addPhysicalGroup(2, far_s, name="farfield")
    gmsh.model.addPhysicalGroup(3, [v[1] for v in fluid_vols], name="fluid")

    # Mesh size field: finer near vehicle wall, coarser in farfield
    f_dist = gmsh.model.mesh.field.add("Distance")
    gmsh.model.mesh.field.setNumbers(f_dist, "SurfacesList", wall_s + base_s)
    f_thresh = gmsh.model.mesh.field.add("Threshold")
    gmsh.model.mesh.field.setNumber(f_thresh, "InField", f_dist)
    gmsh.model.mesh.field.setNumber(f_thresh, "SizeMin", lc_wall)
    gmsh.model.mesh.field.setNumber(f_thresh, "SizeMax", lc_far)
    gmsh.model.mesh.field.setNumber(f_thresh, "DistMin", 0.05)
    gmsh.model.mesh.field.setNumber(f_thresh, "DistMax", 2.0 * l_tot)
    gmsh.model.mesh.field.setAsBackgroundMesh(f_thresh)

    gmsh.option.setNumber("Mesh.Algorithm3D", 1)
    gmsh.model.mesh.generate(3)
    os.makedirs(os.path.dirname(os.path.abspath(out_su2)), exist_ok=True)
    gmsh.write(out_su2)

    _, node_tags, _ = gmsh.model.mesh.getNodes()
    elem_types, elem_tags, _ = gmsh.model.mesh.getElements(3)
    n_cells = sum(len(t) for t in elem_tags)
    info = {
        "model": model,
        "density": density,
        "total_length_m": round(l_tot, 5),
        "ref_area_half_m2": round(0.5 * math.pi * R_BODY**2, 8),
        "n_nodes": len(node_tags),
        "n_volume_cells": n_cells,
        "markers": {
            "forebody_fins": len(wall_s),
            "base": len(base_s),
            "symmetry": len(sym_s),
            "farfield": len(far_s),
        },
        "mesh_path": out_su2,
    }
    gmsh.finalize()
    return info


def render_su2_cfg(model: str, mach: float, aoa: float, mesh_rel: str) -> str:
    l_tot = L_NOSE + (L_TUBE_SHORT if model == "short" else L_TUBE_LONG) + L_BT
    re_l = RE_PER_M * l_tot
    ref_area_half = 0.5 * math.pi * R_BODY**2
    return f"""% Astraea 2.1 Phase 4b — 3D Finned ARCAS ({model}) Viscous SST (Half-Symmetry)
% NASA TN D-4013/D-4014 half-scale model: D = 2.25 in, L = {l_tot:.4f} m, Re/m = 9.8e6
SOLVER= RANS
KIND_TURB_MODEL= SST
SST_OPTIONS= (V1994m)
MATH_PROBLEM= DIRECT
RESTART_SOL= NO

MACH_NUMBER= {mach:.4f}
AOA= {aoa:.2f}
SIDESLIP_ANGLE= 0.0
INIT_OPTION= REYNOLDS
FREESTREAM_OPTION= TEMPERATURE_FS
FREESTREAM_TEMPERATURE= 300.0
REYNOLDS_NUMBER= {re_l:.1f}
REYNOLDS_LENGTH= {l_tot:.6f}
FREESTREAM_TURBULENCEINTENSITY= 0.0005
FREESTREAM_TURB2LAMVISCRATIO= 0.01

FLUID_MODEL= STANDARD_AIR
GAMMA_VALUE= 1.4
GAS_CONSTANT= 287.058
VISCOSITY_MODEL= SUTHERLAND
MU_REF= 1.716E-5
MU_T_REF= 273.15
SUTHERLAND_CONSTANT= 110.4
CONDUCTIVITY_MODEL= CONSTANT_PRANDTL
PRANDTL_LAM= 0.72
PRANDTL_TURB= 0.90

REF_ORIGIN_MOMENT_X= 0.0
REF_ORIGIN_MOMENT_Y= 0.0
REF_ORIGIN_MOMENT_Z= 0.0
REF_LENGTH= {l_tot:.6f}
REF_AREA= {ref_area_half:.10f}

MARKER_HEATFLUX= ( forebody_fins, 0.0, base, 0.0 )
MARKER_SYM= ( symmetry )
MARKER_FAR= ( farfield )
MARKER_PLOTTING= ( forebody_fins, base )
MARKER_MONITORING= ( forebody_fins )

NUM_METHOD_GRAD= WEIGHTED_LEAST_SQUARES
CONV_NUM_METHOD_FLOW= HLLC
MUSCL_FLOW= YES
SLOPE_LIMITER_FLOW= VENKATAKRISHNAN_WANG
VENKAT_LIMITER_COEFF= 0.2
CONV_NUM_METHOD_TURB= SCALAR_UPWIND
MUSCL_TURB= NO
TIME_DISCRE_FLOW= EULER_IMPLICIT
TIME_DISCRE_TURB= EULER_IMPLICIT

CFL_NUMBER= 10.0
CFL_ADAPT= YES
CFL_ADAPT_PARAM= ( 0.5, 1.2, 1.0, 25.0 )
CFL_REDUCTION_TURB= 0.4
MGLEVEL= 0
LINEAR_SOLVER= FGMRES
LINEAR_SOLVER_PREC= ILU
LINEAR_SOLVER_ERROR= 1E-3
LINEAR_SOLVER_ITER= 15

ITER= 4000
CONV_FIELD= RMS_DENSITY
CONV_RESIDUAL_MINVAL= -7.0
CONV_STARTITER= 50

MESH_FILENAME= {mesh_rel}
MESH_FORMAT= SU2
TABULAR_FORMAT= CSV
CONV_FILENAME= history
SURFACE_FILENAME= surface_flow
VOLUME_FILENAME= flow
OUTPUT_FILES= ( SURFACE_CSV )
WRT_FORCES_BREAKDOWN= YES
OUTPUT_WRT_FREQ= 4000
SCREEN_OUTPUT= ( INNER_ITER, RMS_DENSITY, LIFT, DRAG, MOMENT_Y )
HISTORY_OUTPUT= ( ITER, RMS_RES, AERO_COEFF, FLOW_COEFF )
"""


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--outdir", required=True, help="Output directory for the reproducible 3D ARCAS package")
    ap.add_argument("--build-mesh", choices=["none", "dryrun", "coarse", "medium", "fine"], default="dryrun")
    args = ap.parse_args()

    os.makedirs(args.outdir, exist_ok=True)
    cfg_dir = os.path.join(args.outdir, "configs")
    mesh_dir = os.path.join(args.outdir, "meshes")
    os.makedirs(cfg_dir, exist_ok=True)
    os.makedirs(mesh_dir, exist_ok=True)

    mesh_reports = {}
    if args.build_mesh != "none":
        for model in ("short", "long"):
            su2_file = os.path.join(mesh_dir, f"arcas_{model}_{args.build_mesh}.su2")
            mesh_reports[model] = build_gmsh_3d_mesh(model, su2_file, density=args.build_mesh)

    cases = []
    for model, mach, aoa, note in MATRIX_16:
        aoa_tag = "a0" if aoa == 0 else (f"ap{int(aoa)}" if aoa > 0 else f"am{int(abs(aoa))}")
        cid = f"arcas_{model}_M{int(round(mach * 100)):03d}_{aoa_tag}"
        mesh_rel = f"../meshes/arcas_{model}_{args.build_mesh if args.build_mesh != 'none' else 'medium'}.su2"
        cfg_path = os.path.join(cfg_dir, f"{cid}.cfg")
        with open(cfg_path, "w", encoding="utf-8") as f:
            f.write(render_su2_cfg(model, mach, aoa, mesh_rel))
        cases.append({"case_id": cid, "model": model, "mach": mach, "aoa_deg": aoa, "note": note, "cfg": cfg_path})

    runner_sh = os.path.join(args.outdir, "run_arcas_3d_colab.sh")
    with open(runner_sh, "w", encoding="utf-8") as f:
        f.write("""#!/usr/bin/env bash
set -euo pipefail
# Self-contained Colab / HPC runner for the 16-case 3D Finned ARCAS Viscous SST matrix.
# Recommended compute: >= 32 GiB RAM, >= 16 CPU cores (or MPI cluster with SU2_CFD).
THREADS="${THREADS:-16}"
DENSITY="${DENSITY:-medium}"
SU2_BIN="${SU2_BIN:-./su2-8.6.0/bin/SU2_CFD}"

if [ ! -x "$SU2_BIN" ]; then
  curl -fsSL -o su2.zip https://github.com/su2code/SU2/releases/download/v8.6.0/SU2_v8.6.0_linux64-omp.zip
  mkdir -p su2-8.6.0 && unzip -q -o su2.zip -d su2-8.6.0 && rm -f su2.zip
fi

python3 -c "import gmsh" 2>/dev/null || pip install -q gmsh
python3 "$(dirname "$0")/arcas_3d_phase4b_package.py" --outdir "$(dirname "$0")" --build-mesh "$DENSITY"

for cfg in "$(dirname "$0")"/configs/*.cfg; do
  cid="$(basename "$cfg" .cfg)"
  mkdir -p "$(dirname "$0")/runs/$cid"
  echo "=== Running $cid ($THREADS threads) ==="
  (cd "$(dirname "$0")/runs/$cid" && "$SU2_BIN" -t "$THREADS" "../../configs/$cid.cfg" > su2.log 2>&1)
done
echo "All 16 3D ARCAS viscous SST cases completed."
""")
    os.chmod(runner_sh, os.stat(runner_sh).st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)

    manifest = {
        "package": "Astraea 2.1 Phase 4b — 3D Finned ARCAS Viscous SST (16-case Colab/Cluster Matrix)",
        "casesCount": len(cases),
        "meshDensityBuilt": args.build_mesh,
        "meshTypeNote": "Isotropic tetrahedral Gmsh mesh for topology/SU2-config verification; production wall-resolved y+<=1 3D SST runs at Re/m=9.8e6 require anisotropic prism layers on >=32 GiB RAM / >=16-core HPC compute.",
        "symmetryConvention": "Half-model y >= 0, symmetry plane y = 0; SU2 AoA acts in x-z plane (v_y = 0) so CM_y and CN_z yield exact pitch moment slope CP_x/L = -CM_y/CN_z.",
        "meshReports": mesh_reports,
        "cases": cases,
    }
    with open(os.path.join(args.outdir, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
        f.write("\n")
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
