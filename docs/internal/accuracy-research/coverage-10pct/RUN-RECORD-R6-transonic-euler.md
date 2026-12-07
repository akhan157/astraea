# Frozen run record: transonic Euler fin increment on ARCAS-long (R6 lead 1)

Written and committed before any solve. It answers one question: does
steady Euler CFD reproduce the transonic rise of the ARCAS fin increment?
If it does, inviscid CFD on geometries other than ARCAS can serve as the
independent reference for a transonic fin-drag method. If it does not, that
route is closed for this lead.

## Geometry

- ARCAS-long outer mold line from `src/validation/arcas/arcas-vehicle.ts`
  (41.09 in tube; ogive nose 10.6 in; boattail 1.81 in to 1.5 in;
  four double-wedge fins, root 3.38 in, tip 2.165 in, semispan 2.103 in,
  t = 0.125 in, root LE 1.84 in ahead of the boattail start). This is the same
  construction as the C3 mesh script, with the tube length changed.
- Fins-off: the same body with no fins (the tunnel's long fins-off model had
  its slots faired, so its body is clean).
- A cylinder of the base radius runs from the base to the outflow plane as a
  wake/sting surrogate. Steady Euler has no model of the separated base flow,
  and the tunnel model was sting-mounted. The sting and base faces are
  excluded from the forces.
- Half model with a symmetry plane, fins in the × orientation. The box extends
  15 body lengths in every direction.

## Conditions

- Mach 0.8, 0.9, 0.95, 1.0, 1.05 and 1.2. Zero incidence, 101325 Pa, 288.15 K.
- SU2 8.6.0 Euler, Roe/MUSCL, Venkatakrishnan limiter, the C3 base
  configuration. Reference area: half of π(2.25 in / 2)².
- Gmsh tetrahedra, nominal body wall size 4.0 mm (all Mach numbers) and
  2.67 mm (Mach 0.95 and 1.0 only, as the mesh check), fins at half the body size.
- 4000 iterations. The result is the mean pressure axial coefficient on the
  body and fin walls over the last 500 iterations. A case counts as converged
  when that window's spread is at most 2 % of its mean. Any case that fails
  this check is reported as unconverged, not dropped.

## Comparison (fixed now)

Euler fin increment: ΔE(M) = CA_p(fins on) − CA_p(fins off).
Tunnel fin increment (RESULTS-C3-arcas-tripped §3, fins on − fins off,
long model): 0.119, 0.180, 0.30, 0.367 and 0.20 at Mach 0.8, 0.9, 0.95,
1.0 and 1.2.

Friction does not appear in Euler, and the tunnel increment includes it, so
the comparison uses the **rise above Mach 0.8**:
R_E(M) = ΔE(M) − ΔE(0.8), and R_T(M) = tunnel(M) − 0.119.
R_T = 0.061, 0.18, 0.248 and 0.08 at Mach 0.9, 0.95, 1.0 and 1.2.

**Acceptance:** Euler qualifies as the reference for the transonic fin rise
if R_E is within 30 % of R_T at both Mach 0.95 and 1.0 on the primary
(finest available) mesh. Mach 0.9 and 1.2 are reported but not scored.
Otherwise the Euler route for lead 1 is closed, and that counts as one
failed approach.

No Astraea parameter is taken from this run. A method built on the result
would take its constants from geometries other than ARCAS. It would then be
scored against ARCAS under METRICS §2, and against flights under the
regression rule.

Raw meshes, histories and logs: `~/rocketry-data/cfd-r6/` (mesh script
`mesh.py`, run script `run.sh`).
