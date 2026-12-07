# M3 — ORK import lost every child-element attribute (fin seats)

**Defect.** `orderedNodeToLegacy` in `src/formats/orkParser.ts` read only
the first key of each preserve-order child object. fast-xml-parser puts an
element's attributes in a `:@` key beside the tag key, so every child
attribute was dropped. Consequence: `<axialoffset method="bottom|middle">`
was read as `top`, and a fin set positioned from the bottom of its tube
(the OpenRocket default for fins) imported at the **front** of that tube
(negative offsets clamp to 0). The existing round-trip test used values for
which `bottom` and the clamped `top` coincide (0.50 − 0.09 − 0.41 = 0).

**Fix.** Carry the sibling `:@` attributes into the child's scalar value.

**Effect on the DOFPro ORKs (fin leading edge from parent tube front):**

| ORK | Before | After |
|---|---:|---:|
| MiniDX3MinDiamWAvionics / StandardMiniDX3 | 0 m | 0.4139 m (= hand-built protocol model) |
| ClassAdventurer, DD/Standard Vulcanite, Emerald Streak, Top Shot | 0 or clamped | 0.578, 0.737, 0.219, 0.006 m |

Masses/CGs unchanged (overrides fix the aggregate). Development benchmark
cases do not import ORKs for geometry except via `dofproVehicle`, which
seats fins itself, so no benchmark number moves from this commit. Any app
user who imported an ORK with bottom-seated fins got a vehicle with its fins
far forward (much less stable, different drag) before this fix.

**Test:** new `seats a fin set by the file's <method> position method`
(bottom, middle, top) fails on the old parser (2 of 3) and passes now.
`vitest run`: all pass (see commit).
