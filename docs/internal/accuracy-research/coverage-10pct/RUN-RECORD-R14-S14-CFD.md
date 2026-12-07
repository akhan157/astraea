# Frozen run record for S14 sustainer pressure drag

This diagnostic follows the S14 simulator comparison. It uses an independent
steady Euler reference to locate the pressure drag difference. R14 still
uses the original apogee check.

## Conditions fixed before the first solve

- The sustainer outer mold line comes from the S14 fixture (SHA-256
  `15088ec006bf0d54d776fda1bce5ec8b2001de36ccaed97fd504b0b0a9973e5d`).
  The mesh uses a tangent ogive, a constant-diameter tube, and two visible fins
  in a half domain. The geometry is symmetric at zero incidence, so the mirror
  plane represents the other two fins. The aft end is sealed and there is no jet.
- Mach 1.7 and 2.0, zero incidence and sideslip, 101325 Pa and 288.15 K.
  Reference area entered in SU2 is half of π(0.041 m / 2)².
- Gmsh 4.15.2 tetrahedra with nominal body wall sizes 4.0 and 2.67 mm.
  On the fins use half the body target, with a quarter of the target on the
  leading and trailing faces. The fine mesh is the primary result and the
  coarse-to-fine difference is reported.
- SU2 8.6.0, Euler, Roe/MUSCL with Venkatakrishnan limiter, up to 2000 iterations.
  Report the mean of the last 300 iterations per surface. The leading-edge
  and sum of the forward-wall coefficients must each have a spread of at
  most 1% of their own mean in that window. Repeat once at 4000 iterations
  if the check fails and report any remaining nonconvergence.
- Compare the leading-edge pressure coefficient directly with the documented
  pitot estimate and the magnitude of the model's supersonic rise term.
  The model term also includes a thickness contribution, so it need not equal
  the leading-edge integral exactly. Separately compare forward-wall pressure
  (wall plus leading edge) plus the C3 Niskanen compressible turbulent
  friction prescription, evaluated at the free-stream Reynolds number, to
  Astraea power-off CA with its fin and body base terms removed. Report both
  aft markers separately because inviscid wake pressure omits viscous
  separation physics.

Run `scripts/diagnostics/s14-cfd-mesh.py WALL_SIZE_MM mesh.su2` in each mesh
directory. Run `SU2_CFD -t 12 run.cfg` in each case directory with that mesh
and a copy of `scripts/diagnostics/s14-cfd.cfg` with the prescribed Mach
number. Raw solver histories are under `~/rocketry-data/cfd-s14/`.
