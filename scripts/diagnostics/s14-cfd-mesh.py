"""Write the frozen S14 sustainer half-domain mesh for SU2 using Gmsh 4.15.

Usage: python s14-cfd-mesh.py WALL_SIZE_MM OUTPUT.su2
"""

import argparse
import math

import gmsh


RADIUS = 0.0205
NOSE = 0.2
LENGTH = 1.0
FIN_START = 0.88
TIP_START = 0.94
TIP_END = 0.99
TIP_RADIUS = RADIUS + 0.07
HALF_THICKNESS = 0.0015
UPSTREAM, DOWNSTREAM, SIDE = -0.20, 1.65, 0.60


def body(occ):
    ogive_radius = (RADIUS**2 + NOSE**2) / (2 * RADIUS)
    nose = [occ.addPoint(0, 0, 0)]
    for index in range(1, 41):
        x = NOSE * (1 - math.cos(math.pi / 2 * index / 40))
        radius = math.sqrt(ogive_radius**2 - (NOSE - x)**2) + RADIUS - ogive_radius
        nose.append(occ.addPoint(x, 0, radius))
    tube_end = occ.addPoint(LENGTH, 0, RADIUS)
    axis_end = occ.addPoint(LENGTH, 0, 0)
    profile = occ.addCurveLoop([
        occ.addSpline(nose), occ.addLine(nose[-1], tube_end),
        occ.addLine(tube_end, axis_end), occ.addLine(axis_end, nose[0]),
    ])
    revolved = occ.revolve([(2, occ.addPlaneSurface([profile]))], 0, 0, 0, 1, 0, 0, 2 * math.pi)
    return [entity for entity in revolved if entity[0] == 3]


def fins(occ):
    def section(radius, start, end):
        corners = [occ.addPoint(x, y, radius) for x, y in [
            (start, -HALF_THICKNESS), (end, -HALF_THICKNESS),
            (end, HALF_THICKNESS), (start, HALF_THICKNESS),
        ]]
        return occ.addCurveLoop([occ.addLine(a, b) for a, b in zip(corners, corners[1:] + corners[:1])])

    buried_depth = 0.002
    root = section(RADIUS - buried_depth, FIN_START - 0.06 / 0.07 * buried_depth,
                   LENGTH + 0.01 / 0.07 * buried_depth)
    tip = section(TIP_RADIUS, TIP_START, TIP_END)
    template = occ.addThruSections([root, tip], makeSolid=True, makeRuled=True)
    result = []
    for angle in (-45, -135):
        fin = occ.copy(template)
        occ.rotate(fin, 0, 0, 0, 1, 0, 0, math.radians(angle))
        result.extend(fin)
    occ.remove(template, recursive=True)
    return result


def surface_groups(fluid):
    boundary = {abs(tag) for _, tag in gmsh.model.getBoundary(fluid, oriented=False)}
    groups = {name: [] for name in ('wall', 'leading_edge', 'trailing_edge', 'base', 'symmetry', 'farfield')}
    fin_faces = []

    def near(a, b):
        return abs(a - b) < 1e-5

    for tag in sorted(boundary):
        xa, ya, za, xb, yb, zb = gmsh.model.getBoundingBox(2, tag)
        if near(yb, 0):
            group = 'symmetry'
        elif near(xb, UPSTREAM) or near(xa, DOWNSTREAM) or near(ya, SIDE) or near(zb, -SIDE) or near(za, SIDE):
            group = 'farfield'
        elif near(xa, LENGTH) and near(xb, LENGTH):
            group = 'base'
        elif yb > 2 * RADIUS:
            fin_faces.append(tag)
            if near(xb, TIP_START):
                group = 'leading_edge'
            elif near(xa, TIP_END):
                group = 'trailing_edge'
            else:
                group = 'wall'
        else:
            group = 'wall'
        groups[group].append(tag)

    if len(fin_faces) != 10 or any(len(groups[name]) != 2 for name in ('leading_edge', 'trailing_edge')):
        raise ValueError(f'Unexpected fin topology: {fin_faces}, {groups}')
    for name, tags in groups.items():
        gmsh.model.addPhysicalGroup(2, tags, name=name)
    gmsh.model.addPhysicalGroup(3, [tag for _, tag in fluid], name='fluid')
    return groups, fin_faces


def mesh_sizes(groups, fin_faces, wall_size):
    field = gmsh.model.mesh.field

    def threshold(surfaces, size, distance):
        samples = field.add('Distance')
        field.setNumbers(samples, 'SurfacesList', surfaces)
        field.setNumber(samples, 'Sampling', 100)
        sizing = field.add('Threshold')
        for key, value in {'InField': samples, 'SizeMin': size, 'SizeMax': 40 * wall_size,
                           'DistMin': size, 'DistMax': distance}.items():
            field.setNumber(sizing, key, value)
        return sizing

    combined = field.add('Min')
    field.setNumbers(combined, 'FieldsList', [
        threshold(groups['wall'] + groups['base'], wall_size, 0.4),
        threshold(fin_faces, wall_size / 2, 0.10),
        threshold(groups['leading_edge'] + groups['trailing_edge'], wall_size / 4, 0.025),
    ])
    field.setAsBackgroundMesh(combined)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('wall_size_mm', type=float)
    parser.add_argument('output')
    args = parser.parse_args()
    gmsh.initialize()
    try:
        for key, value in {'General.NumThreads': 12, 'Mesh.MeshSizeExtendFromBoundary': 0,
                           'Mesh.MeshSizeFromPoints': 0, 'Mesh.MeshSizeFromCurvature': 0,
                           'Mesh.Algorithm': 6, 'Mesh.Algorithm3D': 10}.items():
            gmsh.option.setNumber(key, value)
        gmsh.model.add('S14 sustainer')
        occ = gmsh.model.occ
        rocket, _ = occ.fuse(body(occ), fins(occ))
        # Trim the buried extension of the fin roots flush with the aft plane.
        clip = occ.addBox(LENGTH, -SIDE, -SIDE, 0.05, 2 * SIDE, 2 * SIDE)
        rocket, _ = occ.cut(rocket, [(3, clip)])
        box = occ.addBox(UPSTREAM, 0, -SIDE, DOWNSTREAM - UPSTREAM, SIDE, 2 * SIDE)
        fluid, _ = occ.cut([(3, box)], rocket)
        occ.synchronize()
        groups, fin_faces = surface_groups(fluid)
        mesh_sizes(groups, fin_faces, args.wall_size_mm / 1000)
        gmsh.model.mesh.generate(3)
        gmsh.write(args.output)
        print({name: len(tags) for name, tags in groups.items()})
    finally:
        gmsh.finalize()


if __name__ == '__main__':
    main()
