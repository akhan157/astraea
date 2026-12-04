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

**App workflow.** A vehicle may carry `staging` (stages top first, each with
its component ids, delays, and — for upper stages — its own motor record, so
the project is self-contained). Opening a multi-stage ORK keeps the stages
when every upper-stage motor is in the motor catalog and its events are
modelled ("Kept 2 stages: Sustainer over Booster. The motor you select flies
the first stage …"); otherwise it merges them and says which motor or event
stopped it. The project file validates and keeps `staging`; `runFlight`
(`console/data/adapter.ts`) flies a staged vehicle through
`simulateStagedFlightRecorded(flightStagesOf(vehicle, motor))`, with the
selected motor on the bottom stage. Test: `staging.test.ts` (app import →
project file round trip → staged run with sustainer ignition).

**Defect found on the way (R5).** A stage override point mass was anchored to
the last body tube in the list, so a sustainer's override in a stacked
vehicle got a negative offset that the project file refuses: such an import
could not be saved. It is now inserted after the tube whose span contains its
station (or before the first tube, from the nose); masses and CGs of all
seven DOFPro ORKs are unchanged and no benchmark flight moved.

All row checks with every reference: 45 of 45 pass.
