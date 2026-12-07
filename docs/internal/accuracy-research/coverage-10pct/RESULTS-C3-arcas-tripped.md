# C3-ARCAS, second record: the tunnel's tripped boundary layer, and where the transonic gap sits (2026-12-04)

This follows RESULTS-C3-arcas-calibrated.md, which is left unchanged. No model
parameter was changed for this record.

## 1. Test condition corrected: tripped flow

TN D-4013 (printed p. 3) says: "In order to obtain turbulent flow over the
model, a 0.25-cm-wide strip of No. 120 carborundum grains was affixed around
the model 3.17 cm aft of the nose and 1.27 cm aft of the leading edge of each
fin."

The first record flew the method's default "Smooth (Zero Roughness)" finish,
which lets the boundary layer stay partly laminar. METRICS §2 requires the
source's own conditions. The harness therefore now sets the vehicle's
existing `forceTurbulentFlow` input:

- `arcas_aero --calibrated` accepts `forceTurbulentFlow`;
- `score-arcas-calibrated.mjs` sets it by default;
- `--smooth` reproduces the first record.

Result (`node scripts/score-arcas-calibrated.mjs`):

```
ARCAS-short  CA subsonic   n=2 MAE  1.7 % (bar 10) PASS   M0.6:0.322/0.315 M0.8:0.335/0.332
ARCAS-short  CA transonic  n=4 MAE 31.8 % (bar 15) FAIL   M0.9:0.342/0.42 M0.95:0.332/0.585 M1:0.380/0.689 M1.2:0.485/0.61
ARCAS-long   CA subsonic   n=2 MAE  7.3 % (bar 10) PASS   M0.6:0.384/0.355 M0.8:0.396/0.372
ARCAS-long   CA transonic  n=3 MAE 22.1 % (bar 15) FAIL   M0.9:0.403/0.457 M1:0.432/0.729 M1.2:0.538/0.622
```

CP results are unchanged and pass in every band.

- **Subsonic CA now passes on both bodies.**
- **Transonic CA still fails.**

## 2. Digitisation check

The repository's CA,corr values had been challenged by an older reading:
0.345 / 0.420 / 0.545 / 0.560 at M 0.9 / 0.95 / 1.0 / 1.2.

Figure 11 (PDF p. 62) and Figure 12 (p. 63) were rendered again at 300 dpi
and read off the grid, which has 0.05 Mach and 0.05 CA per line. The solid
(0° cant) curve gives 0.30, 0.33, 0.41, 0.575, 0.69 and 0.60 at M 0.6, 0.8,
0.9, 0.95, 1.0 and 1.2. This confirms the repository values to within the
stated ±0.025 reading uncertainty. The older reading is wrong.

## 3. Split into body and fins

Both figures also carry a **fins-off** curve. On the long model the slots
were faired flush with balsa, so its fins-off curve is a clean body. The
model was run with and without its fin set
(`node scripts/diagnostics/arcas-split.mjs`), tripped, at the tunnel
Reynolds number.

| M | Body, model | Body, measured | Fins, model | Fins, measured |
|---|---|---|---|---|
| 0.6 | 0.270 | 0.249 | 0.114 | 0.098 |
| 0.8 | 0.270 | 0.252 | 0.126 | 0.119 |
| 0.9 | 0.270 | 0.269 | 0.133 | 0.180 |
| 0.95 | 0.268 | 0.298 | 0.119 | 0.30 |
| 1.0 | 0.315 | 0.364 | 0.117 | 0.367 |
| 1.2 | 0.369 | 0.422 | 0.169 | 0.20 |

These are long-model values; the measured fin increment is fins on minus fins off.

- **The body is close at every Mach number:** within 8 % subsonic, and 13–14 % low at M 1.0–1.2.
- **The transonic miss is almost entirely the fins.** The measured fin increment peaks at about 3× its subsonic value near M = 1. The method's fin drag is flat through M 0.9–1.0 and dips at 0.95: it interpolates between its subsonic and supersonic fin models with no transonic peak.

The short model shows the same pattern. Its fins-off run kept the fin
anchors in the slots, which raised that body's transonic CA.

### Candidate physics checked, not adopted

- **Isolated-fin transonic wave drag** (transonic similarity, double wedge, t/c ≈ 0.044, A·τ^⅓ ≈ 0.5) gives about 0.06. That is too small.
- **The configuration's transonic area rule** at M = 1 (slender-body theory, fins on minus fins off, so the body's singular terms cancel) gives about 0.8. That is about 2.5× too large, and it drifts with the number of Fourier modes. Linear theory is known to overshoot at M = 1.

The physical reading: the fins add about 30 % of the body's cross-section
right where the boattail contracts, and the transonic area rule penalises
exactly that. Turning it into a method needs a nonlinear relief factor.
Taking that factor from ARCAS and then scoring against ARCAS would be
circular, so nothing is adopted until an independent transonic finned-body
reference is in hand.

## Flight-level check

Flights that peaked between M 0.95 and 1.3 have a mean signed apogee error
of +4.4 % (n = 5). This includes the Adventurer at +15 %. The direction fits
the missing transonic fin drag, but the evidence is weak.
