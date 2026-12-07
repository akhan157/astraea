# Run record B2–B6: quarantined public collegiate blind cohort (frozen 2026-12-06)

**Status: frozen BEFORE unsealing any outcome file.** All raw flight-data CSVs in `/home/ak/rocketry-data/quarantine/cohort-b2-b6/sealed/` were harvested with `scripts/blind-cohort/harvest-b2-b6.mjs`, set to mode `0400`, and hashed in [B2-B6-SEALED-MANIFEST.json](B2-B6-SEALED-MANIFEST.json). Zero outcome files have been opened.

## Cohort breadth (combined with B1)

Combined with [B1](RUN-RECORD-B1-und-arc-blind.md) (`UND-ARC/NASA-Student-Launch-2023`, 3 flights), this cohort brings the public blind test to **6 distinct vehicles** across **3 independent GitHub sources** (`UND-ARC`, `burnoutlabs`, `osu-bsli`), meeting the 1.0 breadth target (≥ 6 vehicles, ≥ 2 sources):

| ID | Vehicle | Source repository | Pinned commit | Primary design | Sensitivity | Motor (`.eng`) | Site (m) | Rail (m / deg) | Sealed flights |
|---|---|---|---|---|---|---|---:|---:|---|
| `B2-Hyperion-II` | Hyperion II | `burnoutlabs/Hyperion-II` | `edaa558bf3` | `hyperion_II_v3.ork` | `hyperion_II_v2.ork` | `Cesaroni_M2505.eng` (`7450M2505-P`) | 295.0 | 5.18 / 90° | 1 (Blue Raven primary + TeleMega redundant) |
| `B3-UND-SLI-2024-Full` | UND SLI 2024 Full-Scale | `UND-ARC/Nasa-SLI-2024` | `97bee76eb4` | `2024_NASA_L1420.ork` | `2024_NASA_L1420_Emergency.ork` | `AeroTech_L1420R.eng` | 254.0 (FS1) / 177.0 (NSL) | 3.05 / 85° | 2 (Launch 1 primary+sec; Huntsville) |
| `B4-UND-SLI-2024-Scale` | UND SLI 2024 Subscale | `UND-ARC/Nasa-SLI-2024` | `97bee76eb4` | `2024_NASA_L1420_Scale.ork` | `AeroTech_H219T.eng` (note: 38 mm motor refused by 29 mm mount bore) | `AeroTech_H268R.eng` | 254.0 | 3.05 / 90° | 1 (Stratologger) |
| `B5-UND-IREC-2024` | UND IREC 2024 30k | `UND-ARC/IREC-ARC-2024` | `94a991bfc6` | `2024_IREC_30k_updated.ork` | `2024_IREC_30k_V2.ork` | `AeroTech_N3300R.eng` | 1400.6 | 5.18 / 90° | 1 (Primary + Secondary) |
| `B6-OSU-BSLI-Nomad` | OSU BSLI Nomad | `osu-bsli/irec` | `4c85b4b12a` | `IREC_4.22.26.ork` | — | `WW_4.22.26_OM_.eng` (`JP O3267` custom) | 890.0 | 3.96 / 90° | 2 (2026-04-11 Test + GPS; 2026-06-17 IREC EasyMini) |

### Scope notes declared before unsealing

- All launches use `3 m/s` surface wind (with `0 m/s` and `6 m/s` sensitivities), standard ISA atmosphere, and each `.ork` file's own default motor configuration, launch site altitude (falling back to 254 m ND test site for B4 where `.ork` left site at 0 m), rail length, and rail angle (`90° − launchrodangle`).
- `B6-OSU-BSLI-Nomad` uses a `freeformfinset` (`Fins + Fin Can`) and a custom/experimental OpenMotor `O3267` curve (`WW_4.22.26_OM_.eng`); under Astraea's default policy, freeform fins fall back to the slender-body legacy drag tables. Both flights are predicted and scored transparently, and the results report both the full 6-vehicle cohort and the built-up-in-scope subset.
- Custody is automated self-custody (not an independent human custodian); every sealed file's SHA-256 is verified against `B2-B6-SEALED-MANIFEST.json` at scoring.

## Pre-unseal product defects uncovered on inputs

Running `predict-b2-b6.ts` on the quarantined `.ork`/`.eng` inputs (before touching any outcome file) exposed three general file-import defects that would affect collegiate teams:

1. **ThrustCurve duplicate burnout timestamp** (`Cesaroni_M2505.eng` ends with `3.00 85.00` followed by `3.00 0.00`): `engParser.ts` now nudges a terminal duplicate-timestamp zero by `+0.1 ms` (`< 0.01 %` impulse).
2. **OpenMotor `0 0.01` ignition floor** (`WW_4.22.26_OM_.eng` starts with `0 0.01` N on a 3 kN motor): `engParser.ts` now clamps a negligible `t=0` floor (`≤ 0.05 N` and `≤ 0.01 %` of peak thrust) to `0` while continuing to reject genuine non-zero `t=0` jumps.
3. **Zero-mass component overrides** (`IREC_4.22.26.ork` sets `<overridemass>0.0</overridemass>` on parts whose mass is weighed inside an adjacent assembly or motor): `astraea-core`, `astraea-engine`, and `src/core/mass.ts` now allow `massOverride >= 0.0` (while continuing to reject negative overrides and requiring total vehicle dry mass `> 0.0`).

Engine WASM was rebuilt after fix #3 (SHA-256 `c315f3cf2942fca9ed31d67a86174c434ddf82bfe3ef08c9761a695231fb8b72`), and `B2-B6-PREDICTIONS.json` was generated against that exact binary.

## Frozen measurement and scoring rules (`scripts/blind-cohort/score-b2-b6.mjs`)

- **Apogee:** maximum AGL altitude in the primary altimeter log (subtracting initial pre-launch median if altitude starts `> 50 m` MSL; unit detected from column header/altimeter dialect).
- **Time to apogee:** `t(apogee) − t(liftoff)` where `t(liftoff)` is the sample immediately preceding `z_agl ≥ 2 m` (or first sample if the log starts in flight).
- **Main descent rate:** least-squares slope of descending samples between `120 m` and `30 m` AGL.
- **Drift:** haversine distance between first and last valid GPS fixes wherever `lat`/`lon` columns or a companion GPS log exist.
- **Acceptance bars (from `docs/road-to-1.0.md`):**
  1. Per-vehicle median apogee error within `±10 %`.
  2. Vehicle-weighted overall bias within `±5 %`.
  3. Individual blind flights inside the calibrated 90 % interval `≥ 80 %`.
  4. Zero tuning after unsealing.
