# R6 phase 3: transonic-similarity model rejected on its held-out set

Run under RUN-RECORD-R6-transonic-sweep.md (commit `a9e052e`). All 60
runs exited cleanly. The fit and test script is
`~/rocketry-data/cfd-r6/fit_sweep.py`. Nothing entered the engine.

## Fit (22 training points)

| k1(χ=0) | k1(0.5) | k1(1.0) | k2(0.95) | k2(1.0) |
|---:|---:|---:|---:|---:|
| 0.0627 | 0.0448 | 0.0154 | 0.821 | 0.889 |

## Held-out test (rise; relative error against max(|rise|, 0.02))

| Geometry | Body | Mach 0.95: Euler / model / error | Mach 1.0: Euler / model / error |
|---|---|---|---|
| B1F2 | tube | 0.075 / 0.065 / 13 % | 0.092 / 0.089 / 4 % |
| B1F4 | tube | 0.038 / 0.042 / 12 % | 0.077 / 0.080 / 4 % |
| B2F1 | tube | 0.008 / 0.014 / 29 % | 0.037 / 0.031 / 17 % |
| B2F3 | tube | 0.001 / 0.005 / 21 % | 0.017 / 0.019 / 12 % |
| B3F2 | 1 D boattail | 0.075 / 0.023 / 69 % | 0.094 / 0.047 / 51 % |
| B3F3 | 1 D boattail | 0.059 / 0.070 / 18 % | 0.096 / 0.090 / 6 % |
| B4F1 | 2 D boattail | −0.010 / 0.029 / 195 % | 0.004 / 0.050 / 228 % |
| B4F4 | 2 D boattail | 0.010 / 0.056 / 231 % | 0.052 / 0.104 / 97 % |
| **Mean** | | **73.5 %, FAIL** | **52.3 %, FAIL** |

k1 ≥ 0 at every knot. **The model is rejected** under its frozen rule. This
counts as a failed approach on R6.

## Reading

- **On plain-tube bodies, the model works.** Errors are 4–17 % at Mach 1.0
  and 12–29 % at Mach 0.95 (mean 8 % and 19 % over the four tube test
  shapes). Transonic similarity (τ^(5/3) scaling, χ-dependent relief)
  carries the fin-on-cylinder case.
- **Fins over a boattail are not captured.** The linear cross term predicts
  the wrong sign and size for the B4 bodies. Their Euler runs are also the
  least steady: the fins-off B3 and B4 runs at Mach 0.8 have last-500
  spreads of 7–9 %, against at most 1.3 % elsewhere. The baseline those
  rises are measured from is therefore uncertain. A boattail-fin method
  needs a better reference (finer or viscous runs) before it can be built.
- The Adventurer carries its fins on the cylindrical body tube; its tail
  cone is 38 mm long. ARCAS carries them across its boattail. A method scoped
  to fins on a constant-diameter section would therefore bear on the
  Adventurer, not on ARCAS. Scoping it now, after these test results, would
  be post hoc. It needs its own run record with geometries that have not
  been run yet (phase 4).
