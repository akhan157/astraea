# Astraea 2.2 Wave 3b (Gate 1b) — Advisory Launch Window, Rail Centering Assist, Readiness Packet & Ecosystem Bridges

**Branch:** `t3/2.2-wave3b-launch-ops-bridges`  
**Provenance status:** **Strictly `Engineering model`** for advisory launch-window scoring, first-order rail centering assist, custom CSV aerodynamic tables, and recovery/dispersion summaries inside the Flight Readiness Packet.

---

## 1. Capabilities Delivered

1. **Advisory Multi-Hour Launch-Window Timeline (`src/sim/launchWindow.ts`):**
   - Evaluates 6–12 h forecast slices transparently across pad surface wind, 0–3 km AGL upper-air wind shear, rail-exit crosswind incidence angle, modeled drift vs. waiver radius, and conditional waiver containment fraction.
   - Emits strictly advisory tiers (`favorable`, `caution`, `elevated-risk`) — **never** operational `"Go"` / `"No-Go"` flight authorization — alongside `LAUNCH_WINDOW_DISCLAIMER`.
2. **Launch-Rail Azimuth & Tilt Centering Assist (`src/sim/railAssist.ts`):**
   - Computes first-order rail elevation (`[75°, 90°]` hard safety clamp, `0.5°` increments) and pointing azimuth to offset modeled recovery drift while enforcing optional prohibited spectator/flight-line azimuth sectors and warning when rail-exit speed falls below the 15.2 m/s (50 ft/s) HPR guideline.
3. **1-Click Flight Readiness Summary Packet (`src/formats/readinessPacket.ts`, wired into `src/console/stages/Verify.tsx`):**
   - Exports self-contained XSS-escaped **HTML**, **Markdown**, and **JSON** readiness packets containing vehicle mass & stability, motor designation, exact WASM SHA-256 (`run.engineIdentity`), weather forecast timestamps/lead time, ascent/Mach/max-Q/effective rail departure, per-section landing kinetic energy, dispersion/hazard summaries, mandatory black-powder ground-test warning, and the prominent non-approval banner:
     > *"Engineering simulation summary — cannot approve a flight or replace LCO/RSO/FAA waiver review."*
4. **Offline-Cached ThrustCurve.org Fallback (`src/propulsion/thrustcurveApi.ts`):**
   - Adds `OfflineThrustCurveCache` and `downloadMotorSimfileWithOfflineFallback` to persist user-downloaded ThrustCurve simfiles locally with atomic index rollback, retaining canonical `https://www.thrustcurve.org/motors/<motorId>/` profile attribution and explicit `servedFromOfflineCache` + `cachedAtISO` provenance when operating offline.
5. **Custom CSV Aerodynamic Table Bridge (`src/aero/customAeroCsv.ts`):**
   - Fail-closed parser & linear interpolator (`parseCustomAeroCsv`, `evaluateCustomAeroTable`) for university OpenVSP/VSPAERO/CFD tables (`Mach, Cd_off, [Cd_on], [CNa], [CP]`) with BOM stripping, `#` comment support, strict numeric bounds, duplicate Mach rejection, and transparent clamping/extrapolation flagging.

---

## 2. Verification & Honest Limitations

- Verified via `npx tsc --noEmit`, `src/sim/wave3bLaunchOps.test.ts`, `src/propulsion/thrustcurveApi.test.ts`, `src/console/kit/provenanceAudit.test.ts`, `npx vite build`, and `node scripts/perf/check-landing-budget.mjs`.
- **Honest limitations:**
  - `computeRailCenteringAssist` is a first-order ballistic sensitivity screen (`0.85 * H * tan(θ)`); users must confirm the final rail elevation/azimuth in full 6-DOF simulation.
  - `Verify.tsx`'s 1-click readiness packet currently populates per-section kinetic energy and weather cycle issuance timestamps when present in the project state; when absent, fields read `"Unavailable"` / `"Unknown"` cleanly rather than fabricating values.
