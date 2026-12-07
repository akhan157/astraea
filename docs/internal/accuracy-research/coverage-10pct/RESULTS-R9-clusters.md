# R9 — motor clusters

**Capability.** `src/propulsion/cluster.ts` builds one motor record for a
symmetric cluster of identical motors (a ring of 2–8, optionally plus one on
the axis), all ignited together: thrust, impulse, propellant and casing mass
× N; diameter = the pattern's touching envelope, so the existing bore-fit
check covers the whole pattern. App workflow: Motor stage → **Cluster** tab →
"Save as new motor" registers it as a `derived` record (note names the
pattern) and selects it, one undoable step; the run then goes through the
normal preflight and engine path unchanged.

**Refused, with a reason, not approximated:** one motor off the axis, mixed
motors, uneven patterns, staggered ignition/airstarts, motor-out — each needs
an off-axis thrust moment or asymmetric mass the engine does not model.
Approximation recorded: pitch inertia uses the engine's uniform cylinder of
the envelope diameter, not the exact cluster inertia.

**Subsystem check (COVERAGE R9)** — `src/propulsion/cluster.test.ts`: thrust
equals N × member thrust at every curve sample; impulse and masses × N;
envelope geometry exact; asymmetric/degenerate patterns refused. UI:
`ClusterPanel.test.tsx` (saves a derived record; refuses a single off-axis
motor).

**Full-run check** — `node scripts/run-coverage-rows.mjs <SimModels>`:

| Check | Result |
|---|---|
| 2× C6 pattern clears the Standard Mini DX3 bore | 36.0 mm vs 38.6 mm, pass |
| Run reaches touchdown | pass |
| Cluster vs independently scaled single motor (≤0.5 %) | 70.88 m vs 70.88 m, 0.0000 %, pass |
| Cluster changes the flight | 70.9 m vs 11.3 m single C6, pass |

The F0 energy-bookkeeping check is not yet implemented for any row; it is
tracked as an open item for the acceptance report.
