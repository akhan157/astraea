# Astraea 2.2 Wave 2 (Gate 0) — Forecast-Led Ensemble Winds, Dual-Stage Monte Carlo, 2D KDE Contours, Log Parsers & Development GPS Audit

**WASM Binary SHA-256:** `c22456bfff9beae10193ea14977f010ec16f8e2b5763ada60efc21e3e1423b0a`  
**Branch:** `t3/2.2-wave2-forecast-mc-kde-parsers`  
**Evidence artifact:** [`wave2-dev-gps-kde.json`](./wave2-dev-gps-kde.json)  
**Gate 0 Prospective Pilot Status:** **DEFERRED (EXPLICIT TIME-BOX / FAIL-PATH EXERCISED)** — `n = 10` unseen multi-site prospective GPS tracks (`B32–B39`) with archived `T − 3 h` forecast-lead HRRR/Open-Meteo winds require a multi-month/spring launch collection campaign (`2.2-frontier-plan.md:96`). Per `2.2-frontier-plan.md:100`, **`Monte Carlo` remains strictly labeled `Engineering model`**, and **Wave 3a (3D Terrain Recovery Map)** is unlocked strictly under the `Engineering model` tier.

---

## 1. Wave 2 Capabilities Implemented

1. **Pluggable Forecast-Led Upper-Air & Ensemble Weather Pipeline (`src/sim/weather.ts`, `src/sim/weatherEnsemble.test.ts`):**
   - Regional open-NWP model selector (`selectRegionalForecastModel`): `ncep_hrrr_conus` (CONUS 3 km) + `gfs_ensemble`, `icon_d2` (Central Europe) + `ecmwf_ifs025_ensemble`, and `ecmwf_ifs025` globally.
   - Pluggable provider config (`open-meteo-noncommercial`, `open-meteo-commercial-byo`, `noaa-hrrr-s3-archive`), fail-closed explicit location-sharing consent (`assertLocationConsent`), forecast-age/lead staleness warnings (`evaluateForecastStaleness`), live ensemble member `(uSigmaMps, vSigmaMps)` parser (`parseOpenMeteoEnsembleSpread` / `fetchForecastEnsembleProfile`), C¹ smoothstep `0–400 m` AGL pad handheld-anemometer vector blending (`blendPadAnemometer`), and `T − 3 h` / `T − 6 h` NOAA AWS Open Data HRRR S3 archive descriptors (`buildNoaaHrrrArchiveDescriptor`).
2. **Vertically Correlated `(u(z), v(z))` Wind Perturbations & Dual-Stage Monte Carlo (`crates/astraea-core/src/monte_carlo.rs`, `crates/astraea-engine/src/{models.rs,commands.rs,lib.rs}`, `src/sim/monteCarlo.ts`, `src/tauri/bridge.ts`):**
   - Added stationary 2-mode vertically correlated ENU wind vector perturbations (`L_z = 2500 m`, exact unit marginal variance at every altitude) with per-layer `[altAslM, uSigmaMps, vSigmaMps]` ensemble spread and irreducible local gust floor (`windGustFloorMps`), drawn strictly after all `2.1` sigmas so legacy ensembles replay bit-for-bit.
   - Added `run_staged_ensemble_classified` (`runStagedEnsembleClassified` in `bridge.ts`) executing `simulate_staged_flight` with staging delay jitter (`separationDelaySigmaS`, `ignitionDelaySigmaS`), complete fail-closed outcome accounting for **Sustainer** (both strict `supported` statistics and `allEndpointsStatistics` so high-Mach unsupported runs like `B24` never silently collapse footprints), independent **Booster** landings & statistics (`boosterLandings`, `boosterStatistics`), `lockedOutRuns` count, and separate conditional unweighted `Engineering model` off-nominal hazard branches (`"nominal"`, `"drogue-only"`, `"ballistic"`, `"stage2-no-light"`).
3. **2D Anisotropic Gaussian KDE Iso-Probability Contours, Variance Attribution & Conditional Polygon Containment (`src/sim/kdeContours.ts`, `src/sim/kdeContours.test.ts`):**
   - Scott's-rule anisotropic 2D KDE (`50% / 85% / 90% / 99%` marching-squares closed polygons, multi-lobe support, exact polygon area `m²`/`km²`, point-in-contour evaluation), Mahalanobis & circular R90 diagnostic comparison, exact Clopper–Pearson binomial 95% CI & 80% one-sided lower bound, linear-regression first-order variance attribution (`computeVarianceAttribution`), and waiver/keep-out conditional containment with explicit non-approval disclaimer.
4. **Native Flight-Computer Log Parsers (`src/io/flightLogs/index.ts`, `src/io/flightLogs/flightLogs.test.ts`):**
   - Auto-detecting parsers (with UTF-8 BOM stripping and chronological sorting) for Featherweight Blue Raven / GPS Tracker, Altus Metrum TeleMetrum / EasyMega / TeleMega / TeleGPS, Eggtimer CSV & NMEA `$GPGGA`, Missile Works RRC3, and Jolly Logic AltimeterTwo/Three.
   - Explicit `SensorCapabilities` detection (baro-only vs. GPS-capable, fail-closed airborne truncation detection) and `pairCompanionGpsTrack(baroLog, gpsLog)`.

---

## 2. Development GPS 2D KDE Benchmark (`n = 8` Complete Tracks — Development Data Only)

Executed `node scripts/run-wave2-gps-kde.mjs --out docs/internal/2.2-validation/wave2-dev-gps-kde.json --n-runs 120` on the 8 complete Wave 2 GPS tracks across 6 airframes using archived NOAA/IEM RAOB soundings (140–260 km away from pad) and vertically correlated `(u, v)` synoptic wind uncertainty (`windUvSigmaMps = 4.0 m/s`, `windGustFloorMps = 1.5 m/s`). `DDVulcanite-J270` was excluded fail-closed (log ends airborne at `91.7 m` AGL).

> **Important statistical caveat:** These 8 tracks across 6 airframes are **development data only** (not exchangeable, previously used to diagnose Wave 1/2 physics, and `n = 8` cannot produce a finite 90% split-conformal quantile since `ceil((8+1)×0.9) = 9 > 8`).

| Track | Site (RAOB) | Nominal Error (m) | Bearing Error | Supported / Unsup. (`n=120`) | Circ R90 (km²) | KDE 1.0 90% (km²) | KDE 1.5 90% (km²) |
| --- | --- | ---: | ---: | --- | --- | --- | --- |
| `Adventurer-J510W` | Lucerne, CA (`KVEF` 185 km) | `762 m` | `146°` | `72 / 48` | **HIT** (`3.51`) | **HIT** (`3.94`) | **HIT** (`4.82`) |
| `Adventurer-J530` | Lucerne, CA (`KVEF` 185 km) | `1,479 m` | `124°` | `68 / 52` | MISS (`3.30`) | MISS (`3.71`) | MISS (`4.58`) |
| `MiniDX3-G77R` | Lucerne, CA (`KVEF` 185 km) | `921 m` | `180°` | `51 / 69` | MISS (`2.52`) | **HIT** (`3.11`) | **HIT** (`3.90`) |
| `B10-NUSTARS-FT1` | Three Oaks, MI (`KDTX` 260 km) | `446 m` | `13°` | `68 / 52` | **HIT** (`3.63`) | **HIT** (`4.07`) | **HIT** (`5.02`) |
| `B10-NUSTARS-Midland` | Midland, TX (`KMAF` 150 km) | `955 m` | `69°` | `53 / 67` | **HIT** (`3.71`) | **HIT** (`4.28`) | **HIT** (`5.24`) |
| `B9-Reserve-FS3` | Monterey, VA (`KRNK` 140 km) | `859 m` | `40°` | `43 / 77` | MISS (`1.31`) | MISS (`1.55`) | MISS (`1.94`) |
| `B24-UTRGV-Itzamina` | Seymour, TX (`KFWD` 195 km) | `2,957 m` | `77°` | `19 / 101` | MISS (`4.93`) | MISS (`5.76`) | MISS (`7.15`) |
| `B27-BYU-FAR` | FAR Mojave, CA (`KVEF` 245 km) | `4,182 m` | `103°` | `114 / 6` | MISS (`16.13`) | MISS (`20.17`) | MISS (`24.87`) |

### Summary Metrics & Root-Cause Interpretation
- **Median nominal landing error:** `938 m`; **median bearing error:** `90°` (driven by 140–260 km distant 12-hourly RAOB soundings crossing mountain/basin topography — e.g., `KVEF` Las Vegas vs. Lucerne/Mojave shows `103°–180°` bearing reversals).
- **90% KDE contour capture (development RAOB tracks):** **`4/8` (`50%`, exact Clopper–Pearson 95% CI `[15.7%, 84.3%]`, 80% one-sided lower bound `30.3%`)** vs. `2.1` baseline `0/7` default / `0/8` recommended / `1/8` synoptic circular R90.
- **Complete outcome accounting verified:** `B24-UTRGV-Itzamina` accounted for all `120/120` finite endpoints (`19` supported + `101` unsupported nominal touchdowns) instead of silently collapsing to `0–14/100`.
- **Sharpness honesty:** Under isotropic `4.0 m/s` RAOB `(u, v)` spread (`kWiden = 1.0`), median 90% KDE area is `1.16×` the matched circular R90 area (`pi * R90^2`) because Scott's smoothing kernel slightly expands isotropic clouds; the `< 0.50×` area advantage of 2D KDE over circular R90 manifests specifically under elongated mesoscale wind-shear profiles (verified in `kdeContours.test.ts`), not isotropic RAOB uncertainty.

---

## 3. Gate 0 Decision & Path to Wave 3a
- Because prospective `T − 3 h` forecast-lead HRRR/Open-Meteo validation on `n = 10` unseen multi-site flights (`B32–B39`) requires external launch-season data collection not present in the local archive, **Gate 0 is NOT claimed passed**.
- Following `docs/internal/2.2-frontier-plan.md:100`, **Wave 3a** proceeds strictly with `Recovery` and `Monte Carlo` labeled **`Engineering model`** (never `Benchmarked` or `pilot-tested`).
