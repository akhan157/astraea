# Astraea 2.2 Wave 3b (Gate 1b) — Advisory Launch Window, Rail Centering Assist, Readiness Packet & Ecosystem Bridges

**Branch:** `t3/2.2-wave3b-launch-ops-bridges`  
**Provenance status:** **Strictly `Engineering model`** for advisory launch-window scoring, first-order rail centering assist, custom CSV aerodynamic tables, and recovery/dispersion summaries inside the Flight Readiness Packet.

---

## 1. Capabilities Delivered

1. **Advisory Multi-Hour Launch-Window Library (`src/sim/launchWindow.ts`):**
   - Evaluates 6–12 h forecast slices across pad surface wind, 0–3 km AGL upper-air wind shear, conservative vertical-rail crosswind incidence (`atan2(surfaceWind, railExitSpeed)`), modeled drift vs. waiver radius, and conditional waiver containment (combined waiver/drift penalty strictly capped at 25 pts).
   - Fails closed (`RangeError`) on non-finite winds or thresholds, classifies any hour exceeding the surface wind reference (default `8.9 m/s` ≈ 20 mph NAR/TRA guideline) as `elevated-risk`, exposes `upperShearMps: null` + explicit flag when no 0–3 km AGL layers are supplied, and never emits operational `"Go"` / `"No-Go"` authorization tiers.
2. **Launch-Rail Azimuth & Tilt Centering Assist Library (`src/sim/railAssist.ts`):**
   - Computes first-order ballistic rail elevation (`[75°, 90°]` hard safety clamp, floored to `0.5°` so elevation never violates `minElevationDeg`) and pointing azimuth quantized strictly outward from any prohibited spectator/flight-line sector (re-verified post-quantization, keeping rail strictly vertical if full-circle blocked).
3. **1-Click Flight Readiness Summary Packet (`src/formats/readinessPacket.ts`, HTML export wired into `src/console/stages/Verify.tsx`):**
   - Library supports XSS-escaped **HTML**, table/HTML-escaped **Markdown**, and tamper-resistant **JSON**; `Verify.tsx` wires the 1-click **Readiness packet** HTML download directly beside the PDR/FRR report buttons.
   - Reads strictly from `verification.run` (never stale `s.committed?.run`) and real flown wind provenance (`flightWindTable` / `flightWindSource` / saved `weatherSnapshot`), includes `inputs.runNote` when stale, unconditionally carries `MANDATORY_EJECTION_WARNING`, and displays the prominent non-approval banner:
     > *"Engineering simulation summary — cannot approve a flight or replace LCO/RSO/FAA waiver review."*
4. **Offline-Cached ThrustCurve.org Fallback Library (`src/propulsion/thrustcurveApi.ts`):**
   - Adds `OfflineThrustCurveCache` and `downloadMotorSimfileWithOfflineFallback` with prior-record preservation on index-write failure, strict `motorId` / canonical `profileUrl` / ISO timestamp verification on load, clean separation of network errors from storage quota errors (never discarding a fresh download on quota failure), and offline fallback restricted to transport/5xx errors.
5. **Custom CSV Aerodynamic Table Library (`src/aero/customAeroCsv.ts`):**
   - RFC-4180 quote-aware CSV parser & linear interpolator (`parseCustomAeroCsv`, `evaluateCustomAeroTable`) with strict column-count checking, BOM & `#` comment handling, physical line numbers in error messages, exact `Mach` header matching, partial optional-column rejection, duplicate Mach rejection, and explicit clamping/extrapolation flagging.

---

## 2. Verification & Honest Limitations

- **Dual independent reviews completed** by **Claude Opus 5.5 (medium)** and **GPT-6.3 Astra (medium)**; every P0, P1, and P2 finding resolved and regression-tested.
- Verified via `npx tsc --noEmit`, `src/sim/wave3bLaunchOps.test.ts`, `src/propulsion/thrustcurveApi.test.ts`, `src/console/stages/verifyRulesetSummary.test.tsx`, `src/console/stages/verifyVerdictConsistency.test.tsx`, `src/console/kit/provenanceAudit.test.ts`, `npx vite build`, and `node scripts/perf/check-landing-budget.mjs`.
- **Honest limitations:**
  - `Verify.tsx` currently wires the HTML Readiness Packet download with `hazards: []` and `forecastIssuedISO: null` (populated once Wave 3a/2 forecast cycle metadata is persisted into the project envelope); Markdown and JSON packet serializers, `launchWindow.ts`, `railAssist.ts`, `OfflineThrustCurveCache`, and `customAeroCsv.ts` are verified library modules ready for UI panels in subsequent polish.
