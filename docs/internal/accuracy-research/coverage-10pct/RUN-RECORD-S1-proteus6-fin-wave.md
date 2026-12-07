# Frozen run record: Proteus 6 supersonic fin wave drag (high-Mach lead)

Written and committed before any solve. This is a diagnostic: it locates
the Qu8k and Proteus 6 apogee shortfall (−12.2 %), and nothing in it is
fitted.

## Why

On Proteus 6 the largest single axial term is the fin "rise" term
`fin_interference_sup`: 0.113, 0.137 and 0.143 at Mach 1.5, 2.5 and 3.2,
about a third of base-free CA. The fins are hexagonal sections with no
leading-edge radius, so the term reduces to the method's linear
thickness wave drag y0 ∝ (t/c)² × bevel factor, or its Newtonian strip
alternative. RASAero II, from the same inputs, predicts this flight within
4.2 %.

## Geometry

From `~/rocketry-data/r40-rebuild/cohort.json`
(SHA-256 `a05e1f69…`, row "Proteus6"), scaled so that D = 57.15 mm. Euler
is scale-free at fixed Mach.

- Body: conical nose 0.7239 m (the tip radius of 6.3 mm is omitted, to
  keep fin-on and fin-off identical), tube 3.5941 m, D 0.1524 m.
- Aft transition: 0.0254 m, to 0.127 m.
- Fins: three hexagonal fins with root 0.2565, tip 0.0775, LE sweep
  0.1791, span 0.2286 and t 0.0048 m. LE bevel 0.0508 m, TE bevel
  0.0254 m. Root LE 3.2385 m into the tube.
- Sting at the base radius. Fins-on and fins-off.
- Script: `~/rocketry-data/cfd-r6/mesh_generic.py P6`, with the same far
  field, solver and sizing as R6 (fins at half the body size).

## Conditions

- Mach 2.0 and 2.8 (Proteus 6 peaked at Mach 2.79). Zero incidence.
- Wall sizes 4.0 mm and 2.67 mm.
- 1,500 iterations; result = mean of the last 500, with a spread of at most
  2 %.

## Comparison (fixed now)

**Euler fin term:** ΔE = CA_p(fins on) − CA_p(fins off), wall pressure
only. It includes fin–body interference pressure.

**Astraea fin pressure term:** `fin_interference_sup`, from `arcas_aero
--calibrated` on the cohort vehicle at the same Mach. For hexagonal fins
with no leading-edge radius, this is the only fin pressure term; fin
friction is a separate term, and there is no fin base term.

**Finding rule:** if Astraea's term exceeds ΔE (fine mesh) by more than
25 % at both Mach numbers, the method's supersonic fin wave term is
implicated for thin bevelled fins. Any revision would then come from
published supersonic thin-airfoil theory (Ackeret/Busemann for the actual
section), never from these CFD numbers. It would be scored on ARCAS,
the S-cases and the flights under the usual rules. Otherwise the fin wave
term is cleared, and the shortfall is looked for elsewhere.

Raw data is under `~/rocketry-data/cfd-r6/P6_*`.
