"""Check a synthetic STEP download in Gmsh's Open CASCADE reader.

Run with a STEP file and the expected solid count. Use an isolated environment
with gmsh 4.15.2 and system libGLU. No network or user profile is needed.
"""
import argparse
from math import isclose, isfinite
from pathlib import Path
from tempfile import TemporaryDirectory

import gmsh


def read_model(path, expected):
    gmsh.clear()
    gmsh.model.occ.importShapes(str(path))
    gmsh.model.occ.synchronize()
    solids = gmsh.model.getEntities(3)
    if len(solids) != expected:
        raise ValueError(f"{path.name} loaded {len(solids)} solids, expected {expected}")
    volumes = sorted(gmsh.model.occ.getMass(*entity) for entity in solids)
    if any(not isfinite(v) or v <= 0 for v in volumes):
        raise ValueError(f"{path.name} contains an invalid solid")
    bounds = gmsh.model.getBoundingBox(-1, -1)
    spans = [hi - lo for lo, hi in zip(bounds[:3], bounds[3:])]
    print(path.name, len(solids), "solids, spans in mm", spans)
    return bounds, volumes


def compare(actual, expected):
    if any(not isclose(a, b, rel_tol=1e-7, abs_tol=1e-5)
           for a, b in zip(actual, expected, strict=True)):
        raise ValueError(f"Measurement changed {actual} vs {expected}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path)
    parser.add_argument("solids", type=int)
    parser.add_argument("--spans-mm", nargs=3, type=float)
    args = parser.parse_args()
    if args.solids < 1:
        parser.error("Expect at least one solid")
    gmsh.initialize(readConfigFiles=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        bounds, volumes = read_model(args.file, args.solids)
        if args.spans_mm:
            compare([hi - lo for lo, hi in zip(bounds[:3], bounds[3:])], args.spans_mm)
        with TemporaryDirectory() as folder:
            copy = Path(folder) / "reopened.step"
            gmsh.write(str(copy))
            new_bounds, new_volumes = read_model(copy, args.solids)
            compare(new_bounds, bounds)
            compare(new_volumes, volumes)
    finally:
        gmsh.finalize()


if __name__ == "__main__":
    main()
