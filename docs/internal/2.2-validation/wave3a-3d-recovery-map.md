# Astraea 2.2 Wave 3a (Gate 1a) — Offline-Ready 3D Terrain Recovery Map & Post-Flight GPS Replay

**Branch:** `t3/2.2-wave3a-3d-recovery-map`  
**Provenance status:** **Strictly `Engineering model`** (both nominal recovery maps / KDE contours and conditional off-nominal hazard envelopes remain `Engineering model` pending `n >= 20` multi-site prospective Gate 0 confirmation).

---

## 1. Capabilities Delivered

1. **License-Clean Imagery, 3D Terrain DEM & Site Metadata Storage (`src/recovery/map/terrainSources.ts`):**
   - Commercial-safe open tile catalog only: **USGS National Map Imagery (NAIP)** (US public domain), **EOX Sentinel-2 Cloudless 2016** (`s2cloudless_3857`, CC-BY 4.0 commercial-safe — 2018+ CC-BY-NC-SA layers are expressly blocked), **AWS Open Data Terrarium RGB DEM** (`elevation-tiles-prod/terrarium`), and user-supplied HTTPS **Protomaps / PMTiles** (`BSD-3-Clause`) archives.
   - Fail-closed `assertCommercialSafeTileUrl` rejects OpenStreetMap volunteer tile servers (including trailing-dot hostnames, `tile.osm.org`, regional mirrors, and nested `pmtiles://http://...` or `pmtiles://https://tile.openstreetmap.org/...` URLs), insecure HTTP endpoints, and EOX 2018+ noncommercial mosaics.
   - Deterministic Terrarium RGB encoder/decoder (`decodeTerrariumRgb`), single-pass validated bilinear `sampleDemPatchAslM`, and direct `demPatchToEngineTerrainGrid` bridge feeding Wave 1's local ENU `TerrainGrid`.
   - `OfflineSiteCacheManager` enforces an explicit per-site MB budget (`64 MB` default, `256 MB` max), rolls back item writes if index persistence fails, counts `pmtiles.sizeBytes`, and explicitly distinguishes saved site metadata + flat placeholder DEM (`hasVerifiedOfflineTiles: false`) from real cached offline tiles.
2. **Exact WGS-84 ECEF ↔ ENU GeoJSON, Hole-Preserving KDE Contours, Turf.js Containment, Airspace Check & Exports (`src/recovery/map/recoveryGeoJson.ts`):**
   - Exact WGS-84 ellipsoidal ECEF ↔ ENU conversion (`enuToLatLon`, `latLonToEnu`, eliminating flat-plane curvature drift at 20 km).
   - 3D phase-segmented GeoJSON tracks for both **Sustainer** (`boost`, `coast`, `drogue`, `main`) and jettisoned **Booster** (`booster_descent`).
   - Hole-preserving 2D KDE `50/85/90/99%` polygons (`buildKdeContoursGeoJson`): groups nested marching-squares rings into GeoJSON `[outer, ...holes]` with hole-subtracted `@turf/area`, KML `<innerBoundaryIs>`, SVG `<path fillRule="evenodd">`, and per-branch `engineering-model` provenance.
   - FAA Part 101 waiver circles (`@turf/circle`), keep-out polygon containment (`@turf/boolean-point-in-polygon` + Clopper–Pearson 95% CI, returning `null` on `0` samples), advisory FAA NASR / SUA `Polygon`/`MultiPolygon` 3D trajectory intersection checks (normalizing FT/M/FL and MSL/AGL), post-flight GPS track overlay & residual comparison (`comparePredictedVsActualGps`, returning `null` KDE capture when no KDE exists), XML-sanitized **GPX 1.1** & **KML 2.2** exports (with proper `aabbggrr` phase styles and branch labels), and validated **Google Maps / Apple Maps** crew walk-out deep links.
3. **Recovery Map Console Panel (`src/console/stages/RecoveryMapPanel.tsx`, wired into `src/console/stages/Flight.tsx`):**
   - Secondary `Recovery map` tab inside the Flight dock (zero disturbance to existing 1280×800 layouts).
   - **Zero cross-branch relabeling:** off-nominal hazard branches (`drogue-only`, `ballistic`, `stage2-no-light`) stay unavailable until explicitly computed via Wave 2's classified ensemble commands (`runEnsembleClassified` / `runStagedEnsembleClassified`), and unavailable branches (e.g., `drogue-only` on single-deploy or `stage2-no-light` on single-stage) are disabled.
   - **Fail-closed landing availability & freshness:** enforces `landingAvailability(run)`, `boosterLandingAvailability(...)`, flight freshness, and ensemble freshness; missing or timed-out flights never default to `(0, 0)` pad coordinates or generate walk-out links.
   - **Wave 2 pad anemometer integration:** validates non-empty `[0, 15]` m/s and `[0, 359]`° readings and routes through `blendPadAnemometer` (`0–400 m` AGL C¹ smoothstep) when a layered weather profile is active.
   - Lazy-loaded **MapLibre GL JS** (`BSD-3-Clause`) + `pmtiles` (`BSD-3-Clause`) isolated into a dedicated `entriesAware: true` Vite chunk (`maplibre`), updating GeoJSON layers in-place via `setData` and falling back automatically to the offline tactical SVG canvas on WebGL/tile errors.
   - Carries two explicit `<ProvenancePill tier="engineering-model" />` badges pinned in `src/console/kit/provenanceAudit.test.ts` (12 audited production call sites total).
   - Updated desktop (`src-tauri/tauri.conf.json`) and web (`public/_headers`) CSP `img-src` / `connect-src` allowlists strictly scoped to `https://basemap.nationalmap.gov`, `https://tiles.maps.eox.at`, and `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/`.

---

## 2. Verification & Honest Limitations

- **Dual independent reviews completed** by **Claude Opus 5.5 (medium)** and **GPT-6.3 Astra (medium)**; every P0, P1, and P2 finding resolved and regression-tested.
- **Verified offline:** `npx tsc --noEmit`, `src/recovery/map/recoveryMap.test.ts`, `src/console/stages/recoveryMapPanel.test.tsx`, `src/console/kit/provenanceAudit.test.ts`, `npx vite build`, `node scripts/perf/check-landing-budget.mjs`, `node --test scripts/desktop-release-checks.mjs`, and `node scripts/browser-smoke.mjs`.
- **Honest limitations:**
  - The local site save button persists site metadata + a flat synthetic DEM reference (`hasVerifiedOfflineTiles: false`) — it does **not** bundle or download offline satellite/PMTiles tile pyramids; tiled offline imagery requires a user-configured PMTiles archive URL.
  - Real packaged Windows/macOS desktop airplane-mode QA remains tracked under the v2.2.0 Release Gate.
