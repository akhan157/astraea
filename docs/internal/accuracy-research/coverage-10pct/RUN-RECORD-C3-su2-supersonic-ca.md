# Run record: supersonic CA against SU2 Euler + friction (frozen 2026-12-04, BEFORE any solve)

This is row R7, compared against METRICS §2: "CA | SU2 Euler + documented
friction add-on | M ≥ 1.5 | MAE ≤ 15 % per body".

The conditions below are fixed before the first solve and will not be changed
after any result is seen. Before starting, no rocketry-programme timer was
scheduled and no CFD job was running (`systemctl --user list-timers`,
`pgrep`).

## Body and Mach numbers

- **Body.** ARCAS-short, using the geometry from `src/validation/arcas/arcas-vehicle.ts`:
  - tangent-ogive nose 10.6 in;
  - body 2.25 in diameter, 28.54 in long;
  - conical boattail 1.81 in long, ending at a 1.50 in diameter;
  - four double-wedge fins, x configuration: root 3.38 in, tip 2.165 in, span 2.103 in, LE sweep 1.215 in, TE unswept, 0.125 in thick.

  The mesh is the 2026-11-22 pilot's `mesh.py`, with one change: faces on the base plane (x = L) form their own marker, `base`.
- **Mach numbers.** 1.5, 2.3, 2.96 and 3.96, the ARCAS supersonic CP Machs. α = 0, half model with a symmetry plane.

## Solver

- SU2 8.6.0 (omp), Euler, Roe with MUSCL and the Venkatakrishnan limiter.
- Free stream at 101325 Pa and 288.15 K. Coefficients use the full-body reference area π(1.125 in)², with the half-model area entered in SU2.
- 2000 iterations, 16 threads.
- Meshes: wall size h = 4 mm and h = 2.67 mm. **The reported value is the 2.67 mm mesh;** the difference from 4 mm is reported as the mesh uncertainty.

## CFD axial force

CA_CFD = CA_pressure + CA_friction.

- **CA_pressure.** CFx integrated over the `wall` marker only (nose, body, boattail and fins). The `base` marker is excluded, as in TN D-4013's CA,corr.
- **CA_friction.** The documented add-on from Niskanen 2009 (OpenRocket technical documentation, eqs. 3.81 and 3.83):
  - fully turbulent, because the tunnel models were tripped;
  - Cf = 1/(1.50 ln Re_L − 5.6)², with the compressible correction Cf/(1 + 0.15 M²)^0.58;
  - Re_L = 9.8 × 10⁶ m⁻¹ × body length;
  - applied to the wetted area: the lateral area of nose, body and boattail, plus both faces of the four fins' nominal trapezoid planforms. CA_friction = Cf × A_wet / S_ref.

## Astraea side

The calibrated method's base-free power-off CA at the same Mach numbers:

- body Reynolds number matched to 9.8 × 10⁶ m⁻¹ by altitude bisection;
- `forceTurbulentFlow`, as the TN trip strips require;
- body base drag removed.

The command is `node scripts/score-arcas-calibrated.mjs --tripped`, with `ca_no_base`.

## Pass and failure handling

**Pass:** the mean over the four Mach numbers of |CA_Astraea / CA_CFD − 1| is at most 15 %.

**If a run does not converge:** that is, if the CFx spread over the last 300 iterations is more than 1 % of its mean. The run is then repeated once with 4000 iterations. A run that still fails is reported as not converged and is not replaced.
