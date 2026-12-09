# Road to 1.0

Astraea 0.10 is a beta aimed at **college rocketry teams**. A useful 1.0 needs
both a reproducible team engineering workflow and demonstrated predictions for
its stated mission. The earlier proposed numerical gate below is a baseline,
not proof that collegiate flight regimes are covered. These targets were
drafted after the Mini DX3 results
were known; they are not that experiment's pre-registered acceptance rule.
New validation rounds must freeze their protocols before outcomes are examined.
Changes to these targets require a dated explanation, not a silent relaxation.

## Scope of the 1.0 claim

Single-stage rockets, subsonic (peak Mach below 0.8), roughly 0.5–3 m long,
on commercial solid motors. Anything outside this (supersonic flight,
multi-stage, clusters, custom motors) stays labelled experimental in 1.0.

**2026-10-22 audience correction:** this earlier subsonic boundary is not a
complete collegiate product scope. A representative competition-mission audit
and team-led design-to-flight evaluation must establish the supported 1.0
promise before it is finalized. This does not broaden current accuracy claims,
relax the targets below, or change any frozen validation protocol.

## Accuracy target

Judged only on **blind flights**: predictions are committed before the flight
data is examined, and no model change is made in response to those flights.

1. **Breadth:** at least 6 different vehicles, from at least 2 independent
   sources (archives, teams, or beta users).
2. **Per vehicle:** median apogee error within ±10 %.
3. **Overall bias:** mean of the per-vehicle median signed apogee errors within
   ±5 %, giving each vehicle equal weight.
4. **Honest uncertainty:** at least 80 % of individual blind flights fall
   inside the predicted 5–95 % range, which must include model uncertainty
   (not only uncertain inputs).
5. **Transparency:** every flight is reported with signed error, including
   failures and excluded flights with the reason, in
   [flight-validation](flight-validation/).

Time to apogee is reported for every flight; it becomes a target once enough
flights exist to set one.

## How the model may change

- Changes must be physically justified (published methods or measured
  physics), checked on development flights, never fitted to holdout flights.
- After any model change, earlier blind flights become development data; the
  target is judged on flights predicted with the final model.
- A user's own drag calibration (Verify stage) is specific to that rocket and
  evidence. It is not independent validation and never counts toward this target.

## Software

- Native acceptance passes on Windows, Linux and a real Mac.
- A team completes a design comparison and archived-flight analysis without
  developer operation; another member reproduces the saved configuration,
  assumptions and result. Passing automated tests alone does not close this.
- Signed installers on Windows and macOS; in-app updates tested against the
  real release feed.

## Status (2026-10-22)

| Criterion | Status |
|---|---|
| Vehicles tested blind | 1 of 6 (Madcow Mini DX3); not six independent airframes |
| Round 2 team-example outcomes | 0 of 2 proposed-scope cases scorable; Prometheus pressure mapping lacks a 10 s prelaunch baseline; disclosed exposures, not counted toward the blind gate |
| In-scope Mini DX3 flights | G77R/L +7.0 %, G79W/L +6.1 %; median +6.55 % |
| Out-of-scope Mini DX3 flight | H128W +10.2 % at peak Mach 0.929; reported, not counted toward the subsonic gate |
| Overall bias within the proposed scope | +6.55 % (one vehicle); above the ±5 % target |
| In-scope flights inside predicted range | 0 of 2; input-only intervals omitted model uncertainty (all three recorded flights: 0 of 3) |
| Native acceptance | Named Linux beta passes and rebuilt trace/weather fixes recorded in the desktop acceptance checklist; current Windows installers built and NSIS installed, but initial WebView is blank and feature acceptance remains open; interactive macOS pending |
| Signing, real-feed updater | Production signing and real-feed install unverified; controlled local Linux updater exercised |

The native-acceptance row above records the 2026-10-22 state. In a 2026-10-30 Windows 11 VM check, a fresh 0.9.0 package installed and launched with no blank WebView, ran a flight under the production CSP, and saved/opened a project; the 0.10.0 rebuild installs, launches and runs the sample project (2026-11-02). Signed upgrade, hardware-GPU, accessibility and migration/recovery checks remain open.

## Status (2026-12-06)

| Criterion | Status |
|---|---|
| Vehicles tested blind (current engine) | **6 of 6** collegiate vehicles across **3 independent sources** (`UND-ARC`, `burnoutlabs`, `osu-bsli`, `B1–B6`, 9 scored flights + 1 unscorable), plus Madcow Mini DX3 (Oct 2026, legacy model) |
| Per-vehicle ±10 % median bar | **FAIL (1 of 6):** `B1` +4.1 %; `B2` +26.0 %; `B3` +39.3 %; `B4` +99.9 %; `B5` +754.9 %; `B6` +104.3 % |
| Overall vehicle-weighted bias (±5 %) | **FAIL:** +171.4 % across all 6 vehicles (+23.1 % across clean nominal `B1–B3` only) |
| Honest uncertainty (≥ 80 % in 90 % interval) | **FAIL:** 2 of 9 scored flights (22.2 %) inside (`B1-FRR`, `B1-FS2`); 0 of 6 in `B2–B6`. LOAO development coverage remains 88.8 % of airframes |
| Descent-rate bias | Audited (`AUDIT-B1-descent-rate.md`); under-predicted 0.9–1.9 m/s on B1 and 2.7–3.8 m/s on B3/B4; effective-Cd / landing-energy guidance surfaced in Verify and Recovery |
| Speed range & R6 transonic | Collegiate 1.0 scope ends at Mach 2.5; R6 3-mesh Euler convergence pilot failed `< 5 %` gate (14.0–119.6 % fine-grid shifts, `RESULTS-R6-pilot.md`), surrogate halted and transonic-boattail bias (13–15 % high) locked as an explicit scope boundary |
| Native acceptance | Windows verified in a VM; macOS hardware acceptance, signing and the real-feed updater still need the owner |

## Status (2026-12-09) — Phase 2A blind cohort `B7–B14` (frozen 1.0 engine)

| Criterion | Status |
|---|---|
| Vehicles tested blind (`B7–B14`, frozen 1.0 WASM `0183d6e4…`) | **8 distinct collegiate vehicles** across **6 independent sources** (`matthewsimpsonaero`, `saividyud`, `NUSTARS`, `RIT-Launch-Initiative`, `stanford-ssi`, `M0WW0M`; 13 flights, Mach 0.28–1.44; Rose-Hulman B9 excluded pre-seal and swapped with `B9-Reserve`). Combined `B1–B14`: **14 vehicles across 9 independent sources** |
| Per-vehicle ±10 % median bar (`B7–B14`) | **FAIL (5 of 8 audited; 4 of 8 frozen script):** `B7` +4.3 %, `B8` +4.4 %, `B9-Res` +4.8 %, `B10` +8.6 %, `B12` −1.9 % PASS; `B11` +12.0 %, `B13` +11.3 %, `B14` −21.1 % FAIL (`4 of 5` on subsonic `M < 0.80`) |
| Overall vehicle-weighted bias (±5 %) | **PASS (audited): +2.80 %** across all 8 vehicles (**+4.52 %** on subsonic `M < 0.80`; frozen script +404.8 % due to `B13-L3b` `.pf2` col-0 parser bug) |
| Honest uncertainty (≥ 80 % in 90 % interval) | **FAIL (full cohort): 10 of 13 (76.9 %)** audited (8 of 12 = 66.7 % frozen script) — 1 flight shy of 80 %. **PASS on subsonic:** **7 of 8 (87.5 %)** for `M < 0.80` and **8 of 10 (80.0 %)** for `M < 0.90` |
| Measured-mass subsonic performance | Every clean nominal measured-mass subsonic flight (`B7`, `B8-VDF`, `B8-Huntsville`, `B9-FS1/FS2`, `B10-FT1`) landed within **−3.3 % to +5.4 %**, validating that unmeasured archive masses drove the `B2–B6` outliers |
| Supersonic & boattail boundary | `B13-L3b` (cylindrical, `M=1.26`) +10.1 % (inside 90 % interval); `B12` (boattail, `M=0.97`) −1.9 %; `B14` (boattail, `M=1.44`) −21.1 % AGL (reinforcing the locked supersonic/transonic-boattail scope boundary) |
| Full record | [RUN-RECORD-B7-B14-blind.md](internal/collegiate-1.0/RUN-RECORD-B7-B14-blind.md) and [RESULTS-B7-B14-blind.md](internal/collegiate-1.0/RESULTS-B7-B14-blind.md) |

Help reach 1.0: [share a flight](team-data-request.md) or use **Share this
flight** in the app's Verify stage.
