# Evidence inventory (frozen 2026-12-03, before implementation)

Status labels (fixed now, carried into every report):

- **D — development.** Opened and used while choosing methods. Errors on D are
  in-sample.
- **E — previously exposed.** Outcome opened or published before this
  programme, or opened during this programme's diagnosis; not used to fit any
  parameter, but it informed method choice. Reported separately from D.
- **U — untouched.** Outcome never opened. Scored only against predictions
  frozen in `PREDICTIONS-FROZEN.json` before opening.

Exposure disclosure for 2026-12-03: during baseline diagnosis this programme
opened the accelerometer and barometric channels of every DOFPro G69N,
Top Shot, Emerald Streak and the two 2021-04-17 Adventurer Raven logs
(`/tmp/diag/burn.py`, `/tmp/diag/cdx.py`). Those flights are therefore **E**
from today even where earlier records called them holdout or blind.

Raw inputs: `~/rocketry-data/dofpro-mirror/` (mirror of the 96 links on
`https://dofpro.org/RCK/fltdata/FlightData.html`, fetched 2026-12-03; 93
files, three directory-style links failed) and `~/rocketry-data/bench-root/`
(benchmark layout; all 8 pinned SHA-256 values verified OK).

## A. Measured-flight airframes

| Airframe | Flights | Motor(s) | Model source | Status | Prior result | Notes |
|---|---|---|---|---|---|---|
| Madcow Mini DX3 **Modified** (min-dia, 38 mm) | 11 | AeroTech G69N | `MiniDX3MinDiamWAvionics.ork`, 344.71 g, CG 20 in | D (flight 1 in benchmark), E (2–11) | +32 % to +34 % | Accelerometer: burnout ≈180 m/s vs model 216 m/s; delivered (T−D)/m ≈ 9–16 % below model; coast CD ≈ model ±20 %. Cause (mass vs motor) not identifiable from data |
| Madcow Mini DX3 **Standard** | 3 (G77R, G79W, H128W) | AeroTech | `StandardMiniDX3WAvionics.ork` | E (legacy blind test, Oct 2026) | +7.0, +6.1, +10.2 % (legacy model) | Not re-run on current model yet |
| Estes Cosmic Cargo | 1 | Estes C6-7 | estimated fixture | D | +24.6 % | Fin shape estimated, mass disputed, no weather |
| Estes Top Shot (avionics) | 6 (+1 cato) | Estes E12-6 | `Estes_Top_Shot_Avionics.ork`, 195.5 g | D (flight 1), E (2–6) | −2.5 % (flight 1) | Freeform fins → legacy drag fallback |
| Madcow Adventurer | 2 (2021-04-17 J510W, J530) | AeroTech | `ClassAdventurer.ork` | D (J510W), E (J530) | −4.9 % (J510W) | Freeform fins → legacy fallback; peak Mach ≈1.05 |
| Estes Emerald Streak | 10 | C6-5, C6-7, D13-10W, QC6-5 | `Estes_Emerald_Streak.ork`, 70.61 g | E (BL1 blind predictions frozen; outcomes opened) | median −26.3 % (NON-BLIND dev comparison) | Freeform fins → legacy fallback; ORK stage mass/CG override refused on import |
| LOC Dual Deploy Vulcanite | 2 | I140W, J270W | `DDVulcanite.ork` | E | not scorable (logs end airborne) | GPS only |
| RocketPy round 2 (10 vehicles) | 1 each | various | RocketPy notebooks @ `9bd6ad3a` | E (predictions frozen at `31dd544` before any sample row was read; outcome headers read) | unscorable under the round-2 header rule | See §C for the per-output rule that may admit them |
| RASAero published comparison cohort (R40, 20 airframes) | 22 | various, M ≤ 3.11, apogee ≤ 22.8 km | reconstructed project files in `~/astraea-evidence` | E | MAE 5.5 / 5.4 / 6.1 % sub/trans/super (calibrated default, in-sample) | **Unavailable on this machine**: `~/astraea-evidence` absent, not on GitHub. Re-creating it requires rebuilding each airframe from public sources |

## B. Untouched pool (outcomes NOT opened; file names only)

From the DOFPro mirror, airframes with a published model:

| Airframe | Files (names only) | Model |
|---|---|---|
| Adventurer, 2022 flights | `22020609_Adv_J825R_F1_Trimmed.TXT`, `20220610_ADV_J570_Trimmed.TXT`, `20220611_Adv_J530_Trimmed.TXT` (+ xlsx duplicates) | `ClassAdventurer.ork` |
| Standard Vulcanite | `20210205_Vulcanite_G78-10G-L_trimmed.TXT`, `20210410_Vulcanite_H128W-10_Trimmed.TXT`, `20210410_Vulcanite_J270W-14A_Trimmed.TXT` | `StandardVulcaniteWAvionics.ork` |
| Mini DX3 Standard | `20210410_MiniDX3_G138T-14_Trimmed.TXT` | `StandardMiniDX3WAvionics.ork` |
| E190 prototype (Modified GoDevil 38) | H148R, J150, J354, J394, J500G, J510W, J570W Raven/BASE logs | no ORK; geometry only if a source is found before opening |
| Mini DX3 F67W (8 flights, 2019) | `20191115_DX3_F67-9W_{1..8}_GPS.TXT` | registered holdout; earlier audit found GPS NMEA only |

Rule: these files are not opened until `PREDICTIONS-FROZEN.json` is
committed. Adventurer 2022 shares an airframe with D/E flights, so it scores
transfer to new flights, not a new airframe.

## C. Reference data for non-flight acceptance

| Reference | Use | Status |
|---|---|---|
| NASA TN D-4013/4014 ARCAS wind tunnel (in repo) | CA, CP vs Mach | E (scored Oct 2026) |
| SU2 ARCAS Euler pilot (`rocket-cfd-pilot-2026-11-22`) | CP cross-check | E |
| RocketPy notebooks @ `9bd6ad3a`: NDRT2020 (stepped diameter), Valetudo2019 (team motor), Halcyon2023 & Defiance MkIV 2024 (hybrid), Camoes (air brakes), Hedy2025 & SEB liquid (liquid) | geometry/motor inputs and RocketPy reference trajectories for rows the app does not yet support | not yet fetched; RocketPy is a previously used public source |
| RASAero II / OpenRocket | simulator agreement | RASAero II: Windows-only, not installed; OpenRocket: needs Java, not installed. Availability to be resolved before criterion 3 runs |
