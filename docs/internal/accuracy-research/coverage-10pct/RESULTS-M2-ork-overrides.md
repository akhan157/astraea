# M2 — ORK mass/CG override import (row R5)

**Change.** `src/formats/orkParser.ts` no longer refuses OpenRocket mass/CG
overrides on stages and component groups. OpenRocket semantics are kept:
an override with `overridesubcomponents*` (or any stage/pod override)
replaces the total of the group, motors excluded. After the parse, each
group override is realised as one named point mass (`<group> mass/CG
override`) sized and placed so the group's total mass and CG equal the file
values exactly. A component's own `overridecg` becomes its `cgOverride`.
The import report names every realised override.

Still refused, with a reason: a rocket-level override; a group target
lighter than its parsed parts; a CG-only group override (moving the CG
without mass is not representable by a point mass).

Known limit: the point mass carries no rotational inertia of its own, so
pitch/yaw inertia differs from a distributed mass. Recorded, not modelled.

**Subsystem check (COVERAGE R5):** imported group mass and CG equal the
override to 1e-9 (unit test); all seven DOFPro ORKs import:

| ORK | Mass | CG | Before |
|---|---:|---:|---|
| ClassAdventurer | 2040.00 g | 0.92075 m | refused |
| DDVulcanite | 1055.20 g | 0.73977 m | refused |
| Estes_Emerald_Streak | 71.61 g | 0.31496 m | refused |
| Estes_Top_Shot_Avionics | 195.50 g | 0.63500 m | refused |
| MiniDX3MinDiamWAvionics | 344.71 g | 0.50800 m | refused |
| StandardMiniDX3WAvionics | 333.55 g | 0.48260 m | refused |
| StandardVulcaniteWAvionics | 1055.92 g | 0.73977 m | refused |

Reproduce: `node scripts/diagnostics/ork-import.mjs ~/rocketry-data/dofpro-mirror/SimModels/*.ork`.

**Observation for later rows.** Without an override, the importer drops
inner tubes, couplers, bulkheads and centering rings together with their
mass (it says so). Imports of ORKs without a stage override can therefore be
light; the import report already lists every dropped part.

**Suites:** `pnpm exec tsc --noEmit` exit 0; `vitest run` 206 files, 2,357 tests pass.
