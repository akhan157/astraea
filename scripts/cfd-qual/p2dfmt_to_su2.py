#!/usr/bin/env python3
"""Convert NASA TMR structured 2D Plot2D (.p2dfmt) grids to SU2 (.su2) format.

Supports:
  - 2D Bump-in-Channel (bump): splits j=0 at x=0 and x=1.5 into
    sym_fore, wall, sym_aft; top j=nj-1 -> sym_top; i=0 -> inlet; i=ni-1 -> outlet.
  - Bachalo-Johnson Axisymmetric Transonic Bump (axibump):
    j=0 -> wall; i=0, i=ni-1, j=nj-1 -> farfield (axis y=0, r=y>=0.375).
"""
import argparse
import os
import numpy as np


def read_p2dfmt(path: str):
    with open(path, "r", encoding="utf-8") as f:
        tokens = f.read().split()
    nblocks = int(tokens[0])
    if nblocks != 1:
        raise ValueError(f"Expected 1 block, found {nblocks}")
    ni, nj = int(tokens[1]), int(tokens[2])
    vals = np.array([float(t) for t in tokens[3:]], dtype=np.float64)
    if len(vals) != 2 * ni * nj:
        raise ValueError(f"Expected {2*ni*nj} coordinates, got {len(vals)}")
    x = vals[: ni * nj].reshape((nj, ni)).T
    y = vals[ni * nj :].reshape((nj, ni)).T
    return x, y


def write_su2(x: np.ndarray, y: np.ndarray, case: str, out_path: str):
    ni, nj = x.shape
    npoin = ni * nj
    nelem = (ni - 1) * (nj - 1)

    def idx(i, j):
        return j * ni + i

    # Build marker edge lists
    markers = {}
    if case == "bump":
        i_start = int(np.argmin(np.abs(x[:, 0] - 0.0)))
        i_end = int(np.argmin(np.abs(x[:, 0] - 1.5)))
        if abs(x[i_start, 0] - 0.0) > 1e-8 or abs(x[i_end, 0] - 1.5) > 1e-8:
            raise ValueError(
                f"Could not locate exact x=0 ({x[i_start,0]}) and x=1.5 ({x[i_end,0]})"
            )
        markers["sym_fore"] = [(idx(i, 0), idx(i + 1, 0)) for i in range(0, i_start)]
        markers["wall"] = [(idx(i, 0), idx(i + 1, 0)) for i in range(i_start, i_end)]
        markers["sym_aft"] = [(idx(i, 0), idx(i + 1, 0)) for i in range(i_end, ni - 1)]
        markers["sym_top"] = [
            (idx(i + 1, nj - 1), idx(i, nj - 1)) for i in range(ni - 1)
        ]
        markers["inlet"] = [(idx(0, j + 1), idx(0, j)) for j in range(nj - 1)]
        markers["outlet"] = [
            (idx(ni - 1, j), idx(ni - 1, j + 1)) for j in range(nj - 1)
        ]
    elif case == "axibump":
        markers["wall"] = [(idx(i, 0), idx(i + 1, 0)) for i in range(ni - 1)]
        far_edges = []
        far_edges.extend([(idx(0, j + 1), idx(0, j)) for j in range(nj - 1)])
        far_edges.extend(
            [(idx(ni - 1, j), idx(ni - 1, j + 1)) for j in range(nj - 1)]
        )
        far_edges.extend(
            [(idx(i + 1, nj - 1), idx(i, nj - 1)) for i in range(ni - 1)]
        )
        markers["farfield"] = far_edges
    else:
        raise ValueError(f"Unknown case: {case}")

    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        f.write("NDIME= 2\n")
        f.write(f"NELEM= {nelem}\n")
        eid = 0
        for j in range(nj - 1):
            for i in range(ni - 1):
                n0 = idx(i, j)
                n1 = idx(i + 1, j)
                n2 = idx(i + 1, j + 1)
                n3 = idx(i, j + 1)
                f.write(f"9 {n0} {n1} {n2} {n3} {eid}\n")
                eid += 1
        f.write(f"NPOIN= {npoin}\n")
        pid = 0
        for j in range(nj):
            for i in range(ni):
                f.write(f"{x[i, j]:.16e} {y[i, j]:.16e} {pid}\n")
                pid += 1
        f.write(f"NMARK= {len(markers)}\n")
        for mname, edges in markers.items():
            f.write(f"MARKER_TAG= {mname}\n")
            f.write(f"MARKER_ELEMS= {len(edges)}\n")
            for a, b in edges:
                f.write(f"3 {a} {b}\n")

    print(
        f"Wrote {out_path}: {ni}x{nj} ({nelem} quads, {npoin} nodes, markers={list(markers.keys())})"
    )


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--output", required=True)
    ap.add_argument("--case", choices=["bump", "axibump"], required=True)
    args = ap.parse_args()
    x, y = read_p2dfmt(args.input)
    write_su2(x, y, args.case, args.output)


if __name__ == "__main__":
    main()
