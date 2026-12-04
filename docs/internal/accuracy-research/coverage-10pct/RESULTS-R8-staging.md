# R8 — serial multi-stage flight

**Engine.** `astraea_core::six_dof::simulate_staged_flight(stages, options)`:
each stage flies its own prepared vehicle (mass, CG, aero tables, canopies)
and motor on stage-local motor time; the rigid state carries through each
separation. The shared driver sees a timeline motor (all thrust curves on one
clock, knots at every ignition and separation) and the last stage's vehicle
for recovery and landing; loads come from a composite evaluator that picks
the active stage by time. A single stage with no ignition delay is the
ordinary flight, bit for bit. Events "Stage k separation" and "Stage k
ignition" are added. Command `simulate_staged_flight` (engine and WASM),
bridge `simulateStagedFlight`; calibrated drag tables come from a staged
legacy baseline pass, per stage geometry; the manifest names every stage's
drag source and the staging (`staging`).

**Import.** The ORK parser now returns its stages (`parseOrkFileWithReport(…)
.stages`: name, component ids including the stage's override point mass,
mounted motor, ignition and separation events and delays). `stagedFromOrk`
(`src/application/staging.ts`) turns them into flight stages: flight stage j
flies ORK stages 0..N−1−j, carries the unburned upper motors as named dead
mass at their mounts, and re-anchors mass parts whose reference tube was
dropped. Ignition at the lower stage's burnout/separation and separation at
burnout are modelled; other events are refused with the reason.

**Checks.** `staging.test.ts` (stages, motors and events read; stack and
sustainer-alone vehicles with masses at their stations; unmodelled event
refused; engine flight with separation at burnout + 0.2 s and ignition 0.5 s
later; one-stage staged = ordinary flight bit for bit).

Simulator agreement, case S10 (recorded before its first run): hand-written
`two-stage.ork`, booster AeroTech H128W, sustainer AeroTech G138T igniting at
booster burnout, stage overrides 0.9 kg and 0.35 kg:

| Check | Result |
|---|---|
| F0 (energy residual) | 0.10 %, pass |
| Separation and sustainer ignition at booster burnout | 1.293 s each, pass |
| Launch mass | 1.6080 kg = both stages + both loaded motors (OpenRocket 1.6036 kg: its G138T record is 4 g lighter) |
| Apogee vs OpenRocket 24.12 (≤10 %) | 1249.3 m vs 1209.2 m, +3.3 %, pass |

**Not yet:** the app's Flight stage still runs single-stage flights; a
multi-stage ORK opened in the app is still merged into one airframe (and the
import report says so). Wiring `stagedFromOrk` into the project and the
Flight run is the remaining R8 workflow item.
