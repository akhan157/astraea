# Astraea 2.2 Wave 2 (Gate 0) — Forecast-Led Ensemble Winds, Dual-Stage Monte Carlo, 2D KDE Contours, Log Parsers & Development GPS Audit

**Branch:** `t3/2.2-wave2-forecast-mc-kde-parsers`  
**WASM SHA-256:** `eaf20ff92247e3a6bda8e38bea9952259e0d59de9fe02c790e7cdea37c147c93`  
**Evidence artifact:** [`wave2-dev-gps-kde.json`](./wave2-dev-gps-kde.json)  
**Gate 0 Prospective Pilot Status:** **NOT RUN YET (`0/10` unseen prospective tracks collected; development RAOB benchmark FAILS both the `>= 9/10` capture rule and `<= 0.50×` sharpness target).**  
**Provenance & Wave 3a Decision:** **`Monte Carlo` and `Recovery` remain strictly labeled `Engineering model`.** Under the user's explicit autonomous `/goal` ownership grant and `docs/internal/2.2-frontier-plan.md:100`'s fallback path, Wave 3a proceeds **strictly labeled `Engineering model`** (never `pilot-tested` or `Benchmarked`) until `n = 10` unseen multi-site prospective flights (`B32–B41`) with `T − 3 h` forecast-lead archives are collected and scored.

---

## 1. Wave 2 Capabilities Implemented

1. **Pluggable Forecast-Led Upper-Air & Ensemble Weather Pipeline (`src/sim/weather.ts`, `src/sim/weatherEnsemble.test.ts`, `src-tauri/tauri.conf.json`, `public/_headers`):**
   - Regional open-NWP model selector (`selectRegionalForecastModel`): `ncep_hrrr_conus` (CONUS 3 km) + `gfs_seamless` ensemble, `icon_d2` (Central Europe) + `ecmwf_ifs025`, and `ecmwf_ifs025` globally.
   - Pluggable provider config (`open-meteo-noncommercial`, `open-meteo-commercial-byo`, `noaa-hrrr-s3-archive` — which **fails closed** on live fetch to prevent hindsight leakage and points to `buildNoaaHrrrArchiveDescriptor` with floored UTC launch-hour selection so `12:45 UTC` selects `09:00 UTC` at `>= 3 h` lead).
   - Fail-closed explicit location-sharing consent (`assertLocationConsent`), honest staleness evaluation (returning `issuedAtUTC: null` + stale warning when upstream cycle time is unavailable rather than substituting fetch time), Open-Meteo ensemble member + control parsing with altitude interpolation across all 25 deterministic levels, explicit `ensembleFallbackWarning` on HTTP/member failure, separate raw `uEnsembleSigmaMps` / `vEnsembleSigmaMps` (preventing gust-floor double-counting), C¹ smoothstep `0–400 m` AGL pad anemometer vector blending with an explicit `pad + 400 m` knot, and matching desktop + web CSP `connect-src` updates.
2. **Vertically Correlated `(u(z), v(z))` Wind Perturbations & Dual-Stage Monte Carlo (`crates/astraea-core/src/{monte_carlo.rs,six_dof.rs}`, `crates/astraea-engine/src/{models.rs,commands.rs,lib.rs}`, `src/sim/monteCarlo.ts`, `src/tauri/bridge.ts`):**
   - 2-mode unit-marginal-variance vertical correlation kernel (`L_z = 2500 m`, `w^2 + (1-w^2) = 1`) matching `six_dof.rs`'s exact `v·(h/2)^0.14` profile up to `25 km` when no wind table is supplied (zero mean bias), triggered whenever `windUvSigmaMps > 0`, `windGustFloorMps > 0`, or non-empty `windLayerSpreads` is provided, and drawn strictly after all `2.1` sigmas so legacy ensembles replay bit-for-bit.
   - Added `run_staged_ensemble_classified` (`runStagedEnsembleClassified`) executing `simulate_staged_flight_with_forced_lockout` with staging delay jitter (`separationDelaySigmaS`, `ignitionDelaySigmaS`), complete fail-closed outcome accounting for **Sustainer** (`supported`, `unsupported`, `non-nominal`, `time-limit`, `computational-failure`) AND **Booster** (`boosterOutcomeCounts: { requested, touchedDown, timedOut, missingOrFailed }`), terminal-only `allEndpointsStatistics` (excluding mid-air timeouts), `hazardBranch` carried on both single- and dual-stage DTOs, unconditional forced lockout on `"stage2-no-light"` (even at exact `0.0°` tilt), and fail-closed refusal of `"drogue-only"` on single-deploy vehicles.
3. **2D Anisotropic Gaussian KDE Iso-Probability Contours, Variance Attribution & Conditional Polygon Containment (`src/sim/kdeContours.ts`, `src/sim/kdeContours.test.ts`):**
   - Scott's-rule anisotropic 2D KDE (`50% / 85% / 90% / 99%` marching-squares closed polygons) with **even-odd ring parity** in `isPointInKdeContour` and **nesting-depth hole area subtraction** (`netContourAreaM2`), Mahalanobis & circular R90 diagnostic comparison, exact Clopper–Pearson binomial 95% CI & 80% one-sided lower bound, marginal R² variance attribution (`unclampedSumShares` exposed transparently), and conditional waiver/keep-out polygon containment with explicit non-approval disclaimer.
4. **Native Flight-Computer Log Parsers (`src/io/flightLogs/index.ts`, `src/io/flightLogs/flightLogs.test.ts`):**
   - Auto-detecting parsers (with UTF-8 BOM stripping, strict blank-cell rejection, prime-meridian/equatorial WGS-84 coordinate support, monotonic NMEA midnight-UTC rollover unwrapping, and fail-closed ground-plateau touchdown detection) for Featherweight Blue Raven / GPS Tracker, Altus Metrum TeleMetrum/EasyMega/TeleMega/TeleGPS, Eggtimer CSV & NMEA `$GPGGA`, Missile Works RRC3, and Jolly Logic AltimeterTwo/Three, plus `pairCompanionGpsTrack`.

---

## 2. Development GPS 2D KDE Benchmark (`n = 8` Complete Tracks — Development Data Only)

Executed `node scripts/run-wave2-gps-kde.mjs --out docs/internal/2.2-validation/wave2-dev-gps-kde.json --n-runs 120` on the 8 complete Wave 2 GPS tracks across 6 airframes using archived NOAA/IEM RAOB soundings (140–260 km from pad) and vertically correlated `(u, v)` wind uncertainty (`windUvSigmaMps = 4.0 m/s`, `windGustFloorMps = 1.5 m/s`). `DDVulcanite-J270` was excluded fail-closed (log ends airborne at `91.7 m` AGL).

> **Full disclosure of ensemble inputs & failure against Gate 0 criteria:**
> 1. These 8 tracks across 6 airframes are **development data only** (not exchangeable, previously used to diagnose physics, and `n = 8` cannot produce a finite 90% split-conformal quantile since `ceil((8+1)×0.9) = 9 > 8`).
> 2. **Out-of-envelope majority:** Every contour below is built from **all `n = 120` finite terminal endpoints** (supported + unsupported nominal touchdowns). Unsupported runs are the **majority on 5 of 8 tracks** (e.g., `B24: 101/120`, `B9: 77/120`, `MiniDX3-G77R: 69/120` where `4.0 m/s` surface wind perturbations push low-rail-speed exit AoA past the `30°` envelope).
> 3. **Both Gate 0 numerical targets FAIL on this RAOB dataset:** KDE-90 capture is **`4/8` (`50%`, Clopper–Pearson 95% CI `[15.7%, 84.3%]`, 80% one-sided lower bound `30.3%`)** vs. the `>= 9/10` target, and the KDE-90 area ratio against the matched same-cloud circular R90 is **`1.12–1.25×` (median `1.16×`)** vs. the `<= 0.50×` sharpness target.
> 4. **Fair comparator:** Against the **same-cloud circular R90 (`3/8`)**, KDE-90 (`4/8`) gains one hit (`MiniDX3-G77R`) via a `1.24×` larger area (`3.11 vs. 2.52 km²`). Note that `2.1`'s `0/7–1/8` figures used different wind sigmas and are not a controlled comparator. Synthetic unit tests in `kdeContours.test.ts` demonstrate `< 0.50×` area reduction on elongated shear clouds, but that is **not** field evidence.

| Track | Site (RAOB) | Nominal Error (m) | Bearing Error | Supported / Unsup. (`n=120`) | Same-Cloud Circ R90 (km²) | KDE 1.0 90% (km²) | KDE 1.5 90% (km²) |
| --- | --- | ---: | ---: | --- | --- | --- | --- |
| `Adventurer-J510W` | Lucerne, CA (`KVEF` 185 km) | `762 m` | `146°` | `72 / 48` | **HIT** (`3.51`) | **HIT** (`3.94`) | **HIT** (`4.82`) |
| `Adventurer-J530` | Lucerne, CA (`KVEF` 185 km) | `1,479 m` | `124°` | `68 / 52` | MISS (`3.30`) | MISS (`3.71`) | MISS (`4.58`) |
| `MiniDX3-G77R` | Lucerne, CA (`KVEF` 185 km) | `921 m` | `180°` | `51 / 69` | MISS (`2.52`) | **HIT** (`3.11`) | **HIT** (`3.90`) |
| `B10-NUSTARS-FT1` | Three Oaks, MI (`KDTX` 260 km) | `446 m` | `13°` | `68 / 52` | **HIT** (`3.63`) | **HIT** (`4.07`) | **HIT** (`5.02`) |
| `B10-NUSTARS-Midland` | Midland, TX (`KMAF` 150 km) | `955 m` | `69°` | `53 / 67` | **HIT** (`3.71`) | **HIT** (`4.28`) | **HIT** (`5.24`) |
| `B9-Reserve-FS3` | Monterey, VA (`KRNK` 140 km) | `859 m` | `40°` | `43 / 77` | MISS (`1.31`) | MISS (`1.55`) | MISS (`1.94`) |
| `B24-UTRGV-Itzamina` | Seymour, TX (`KFWD` 195 km) | `2,957 m` | `77°` | `19 / 101` | MISS (`4.93`) | MISS (`5.76`) | MISS (`7.15`) |
| `B27-BYU-FAR` | FAR Mojave, CA (`KVEF` 245 km) | `4,182 m` | `103°` | `114 / 6` | MISS (`16.13`) | MISS (`20.17`) | MISS (`24.87`) |

- **Median nominal error:** `938 m`; **median bearing error:** `90°` (driven by 140–260 km distant 12-hourly RAOB soundings crossing basin topography).
- **Complete outcome accounting verified:** All 8 tracks reconcile `120/120` outcomes cleanly (zero silent drops on `B24`).
