# Collegiate Team Pilot & Independent Custody Kit

**Audience:** Binghamton University rocketry team (first collegiate pilot partner) and any collegiate/HPR team evaluating Astraea independently.
**Related:** [First-session usability study](reviews/integrated-draft/beginner-study.md) · [How-to guide](https://astraea-5e2.pages.dev/guide/) · [What we need from a team](team-data-request.md) · [Auditing a prediction cohort](validation-audit.md) · [Accuracy & limits](accuracy.md)

**Goal:** Put Astraea (`v2.4.0+`) into a real team's hands **without a developer driving**, measure where the workflow breaks or confuses new members, and establish an **independent-custody** pipeline so real team launches cleanly feed Gates 0–3 validation.

---

## Part 1 — 10-Minute Novice First-Session Check (5 Participants)

Run the protocol in [beginner-study.md](reviews/integrated-draft/beginner-study.md) with 5 new members (at least 2 who have never used OpenRocket or RASAero):

- Fresh browser profile at `https://astraea-5e2.pages.dev/app/` (or signed desktop installer).
- Give the participant only the prompt from `beginner-study.md` — **do not name controls** (keep the captioned [How-to guide](https://astraea-5e2.pages.dev/guide/) and the **Flightline** layout toggle for *after* the unaided baseline run, or split participants cleanly between `/app/?ui=current` and `/app/?ui=flightline`).
- Record: first click, time to complete guided example, whether they correctly distinguish current vs. stale results, whether they save and reopen their own copy, and any confusion about temporary vs. durable storage.
- Target: **4/5 finish unaided within 5 minutes**, zero mistaken beliefs that unsaved work is persisted.

---

## Part 2 — 30-Minute Collegiate Team Rocket Walkthrough (Real Team Vehicle)

Ask 2–3 subteam leads (Airframe, Recovery, Propulsion/Flight) to take **one of their own actual rockets** through the full loop in one session:

1. **Import & Inspect (`Design`):**
   - Import the team's `.ork` or `.rkt` file (or build from the 30-part Commercial Parts Library).
   - Check mass & CG overrides, rail buttons, and motor mount fit. Note anything that imported differently from OpenRocket/RASAero or was refused.
2. **Check Canopy Diameter Basis (`Recovery`):**
   - Open `Recovery` and verify whether each chute's diameter/Cd is entered on a **laid-flat nominal (`D₀`)** or **projected/inflated (`Dₚ`)** basis using the Canopy Diameter Basis helper (note: Astraea never silently rescales raw `.ork` chutes).
3. **Branch & Compare a Design Trade (`Design → Revisions`):**
   - Save a checkpoint (`Baseline`), branch a named variant (e.g., different motor, fin span, or main parachute), and open side-by-side comparison. Verify changed inputs, apogee, stability, and rule-check deltas.
4. **6-DOF Flight, Upper-Air Winds & Dispersion (`Flight`):**
   - Set the launch field using **place-name launch site search** (type the nearest town to populate coordinates, elevation, map, and weather together), fetch or enter a layered wind profile (`Weather`), enable **Fly the saved wind profile**, and run 6-DOF.
   - Run **Monte Carlo** (e.g., 100 flights) with engineering dispersions + optional vector wind σ / gust floor. Inspect outcome counts and any **Unsupported-run excursion breakdown**.
   - Open the **3D Terrain Recovery Map**: inspect KDE 50/85/90/99% contours, waiver/keep-out polygons, and GPX/KML walk-out export.
   - *(Optional layout check):* Switch to **Flightline** (`Try Flightline` in the status bar, or `/app/?ui=flightline`) on the same open rocket and note whether the step-by-step layout helps or hinders the subteam workflow.
5. **Competition Verification (`Verify` & `Build`):**
   - Select **IREC 10k / 30k** or **NASA Student Launch** (or **Tripoli L1–L3**), inspect per-section landing energy and rail-exit checks, and export a **PDR/FRR verification report** + a **portable project archive** (`.astraea.json`).
   - Have a **second team member** open that archive on another machine and confirm they reproduce the exact same numbers.
6. **Post-Flight Evidence (`Verify → Flight history`):**
   - Import a real flight-computer log (Blue Raven, TeleMetrum/TeleMega, RRC3, PerfectFlite, CATS, Eggtimer, or GPS track), link it to the flown revision, and inspect the phase-by-phase residual summary.

---

## Part 3 — Independent Custody Protocol for Gates 0–3 (Real Launches)

To upgrade Astraea's `Engineering model` panels (`Recovery`, `Monte Carlo / Recovery Map`, `Drag Calibration`, and multi-class/high-Mach apogee) to `Benchmarked`, predictions must be **sealed before outcomes are opened** under **external custody**:

1. **Before Launch (or Before Sending Past Logs):**
   - **Team / Custodian** holds the raw flight-computer logs (and GPS tracks) privately — **do not send outcome logs yet**.
   - Team sends **inputs only**: as-built `.ork`/`.astraea.json` (weighed dry mass, motor designation + `.eng`/`.rse`, chute diameter basis, launch site lat/lon/elevation, rail length/upper button offset, and scheduled launch window).
   - For **Gate 0 (Prospective GPS/KDE)**: archive the **`T − 3 h` forecast run** before launch (never post-launch reanalysis).
2. **Freeze & Seal Predictions (Astraea Maintainer):**
   - Run the outcome-blind intake check: `node scripts/blind-cohort/validate-prereg-intake.mjs ...`
   - Run the pinned release WASM binary, record exact engine SHA-256 + input SHA-256s in `plan.json`, and run `node scripts/validation-audit.mjs seal plan.json`.
   - Send the sealed `plan.json` + SHA-256 digest to the **external custodian** (team lead / mentor) *before* receiving any flight logs.
3. **Unseal & Score:**
   - Custodian verifies receipt timestamp + digest, then releases the raw flight logs.
   - Score untouched first-pass results (`node scripts/validation-audit.mjs score ...`), then record any reviewed parser/sensor corrections separately alongside all misses and exclusions.

---

## Part 4 — Pilot Observation & Defect Sheet

| Area | Task | Completed unaided? (Y/N) | Time (min) | Friction / Confusion / Disagreement vs. Other Tools | Severity (P0/P1/P2) |
|---|---|---:|---:|---|---|
| Onboarding | Guided example + save & reopen | | | | |
| Design / Import | `.ork`/`.rkt` import & mass/CG overrides | | | | |
| Recovery | Canopy basis check & dual-deploy setup | | | | |
| Revisions | Branch variant + side-by-side compare | | | | |
| Flight / MC | 6-DOF + layered wind + MC + 3D Recovery Map | | | | |
| Verify / Build | Ruleset check + report export + teammate reopen | | | | |
| Evidence | Real flight log import & residual overlay | | | | |
| Desktop Install | macOS / Windows install, Gatekeeper/SmartScreen, update | | | | |

**Submitting notes:** Participants can also press **Feedback** in the top or bottom bar of Astraea to open a pre-filled GitHub feedback form or copy structured notes locally (no rocket files or launch coordinates are attached).

**Top 3 things the team would change before adopting Astraea as their primary tool:**
1.
2.
3.
