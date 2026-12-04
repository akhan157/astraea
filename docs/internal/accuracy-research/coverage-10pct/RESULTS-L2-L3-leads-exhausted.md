# Leads 2 and 3: both exhausted, no engine change

This continues the goal opened after `db2a866`. Lead 1 is in
[RESULTS-L1-soundings](RESULTS-L1-soundings.md). These are diagnostics:
nothing here entered the engine, and no flight was scored.

## Lead 2: site anomaly confined to the boundary layer

Lead 2 is exhausted without a run, because it cannot close any remaining
failure.

- **Qu8k and Proteus 6.** A boundary-layer-confined anomaly is a model of
  the air that the launch-day soundings measure. L1 flew both rockets through
  the measured column itself, with four variants: station, launch time, 12Z
  only and 00Z only. Every variant left them at −11.9 % to −13.4 %. A model
  of the measurement cannot beat the measurement.
- **Adventurer E/U, G69N and Thunder & Lightning.** These apogees are
  0.2–1.1 km AGL. The site-anchored column and a boundary-layer-confined one
  differ only above the boundary layer, so the effect on these flights is
  well under 1 point.

## Lead 3: per-panel swept-wing transonic drag rise

The script is `~/rocketry-data/cfd-r6/lead3/dev_korn.py`. Its development
set is the existing Euler fin-rise data:
ΔCA(fins on − off) at Mach 0.95 and 1.0, minus the Mach 0.8 value, over 25
shapes.

The method is the Korn equation per spanwise strip,
M_dd = κ_A/cos Λ − (t/c)/cos² Λ, with
M_cr = M_dd − (0.1/80)^(1/3) and Lock's rise ΔC_d = 20 (M − M_cr)^4 on
panel area. It fails at the first validation stage for two independent
reasons.

### 1. Body invariance

A per-panel method sees the fin panel and, through DATCOM-type
interference factors, the ratio of body radius to semispan. Nothing else.
Bodies B1 to B4 share the radius, so the same fin set must get the same
predicted rise on all of them. Euler shows it does not:

| Fin set F1 on | Euler rise at Mach 1.0 |
|---|---:|
| B1, plain tube | 0.038 |
| B3, boattail with fins on the contraction | 0.094 |
| B4, long boattail | 0.004 |

The rise depends on where the fins sit on the body's area distribution,
which is the finding from phases 2–4. No per-panel method can represent it.

### 2. Magnitude on plain tubes, even under the most generous conditions

The test was restricted to tube bodies only (B1, B2, G1, G2: 16 shapes),
with a single scale factor taken from the Euler data and fitted leave one
shape out. Eight variants were tried:

- κ_A = 0.87 or 0.95;
- sweep taken at the leading edge or at mid-chord;
- Lock's law uncapped, or capped at M_dd.

| Variant (κ_A, sweep line, cap) | LOO MAE, Mach 0.95 | LOO MAE, Mach 1.0 |
|---|---:|---:|
| 0.87, LE, no cap | 77.3 % | 112.9 % |
| 0.87, LE, cap | 52.0 % | 49.6 % |
| 0.87, mid, no cap | 60.6 % | 48.1 % |
| 0.87, mid, cap | 96.8 % | 94.8 % |
| 0.95, LE, no cap | 72.7 % | 110.7 % |
| 0.95, LE, cap | 56.0 % | 87.7 % |
| 0.95, mid, no cap | 60.7 % | 67.1 % |
| 0.95, mid, cap | 58.1 % | 53.4 % |

The bar is 25 %, the same as phases 3 and 4.

- **Best variant, chosen with hindsight:** 48–50 %. It fails.
- **Rank order:** the rank correlation with Euler reaches +0.86, but the
  magnitude ratio still spans 2.4 to 18×.
- **Sweep and thickness:** the unswept rectangular fin (F7) is
  over-predicted by about 18×. The thick swept 4-fin set F4 is ranked above
  F2, where Euler puts it below.

These eight variants are more than five consecutive failed approaches, so
lead 3's stop rule has fired. Sweep and fin count are handled by DATCOM's
transonic wing charts, but those rest on transonic similarity, which phases
3 and 4 already rejected.

## State of every lead

| Lead | Result |
|---|---|
| 1. Soundings | Method accepted (held-out gate passed); targets still fail |
| 2. Boundary-layer anomaly | Exhausted: it cannot beat the measured air from lead 1 |
| 3. Per-panel transonic theory | Exhausted: body invariance, and LOO MAE ≥ 48 % against a 25 % bar |

The goal's stop condition, "every lead is exhausted", has fired.

## What could still move these failures (not started; owner's call)

- **Transonic fins (Adventurer E/U, R6, R16): a much larger Euler campaign.**
  The correlation would have to carry the fins' position on the body's area
  distribution, and it would need a fresh held-out set.
  - Size: about 50 new shapes.
  - Cost: about 10 minutes each at the 4 mm mesh, so about 9 hours of
    16-thread compute.
  - Caveat: the 4 mm mesh is not grid-converged; going to 2.67 mm changes
    the rise by up to about 14 %.
  - This is a data-driven method built from CFD on non-flight shapes. The
    goal's boundaries allow that, but it is a new lead outside the three
    listed.
- **Qu8k and Proteus 6 (supersonic): the evidence now points to the
  measurement or the vehicle inputs, not the physics.**
  - Measured launch-day air rules out the atmosphere.
  - The aero, thrust and mass match RASAero II term for term.
  - Both apogees come from integrated accelerometers. On Kinsel A-601 (Note 8 on
    the RASAero II comparison page), the integrated accelerometer read 5 %
    above GPS.
  - Any allowance for that would be a change to the acceptance criteria,
    which is the owner's decision.
