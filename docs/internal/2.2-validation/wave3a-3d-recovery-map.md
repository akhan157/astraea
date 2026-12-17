# Astraea 2.2 Wave 3a (Gate 1a) — Offline-Ready 3D Terrain Recovery Map & Post-Flight GPS Replay

**Branch:** `t3/2.2-wave3a-3d-recovery-map`  
**Provenance status:** **Strictly `Engineering model`** (both the nominal recovery map / KDE contours and conditional off-nominal hazard envelopes remain `Engineering model` pending `n >= 20` multi-site prospective Gate 0 confirmation).

---

## 1. Capabilities Delivered

1. **License-Clean Imagery, 3D Terrain DEM & Offline PMTiles Site-Pack Manager (`src/recovery/map/terrainSources.ts`):**
   - Commercial-safe open tile catalog only: **USGS National Map Imagery (NAIP)** (US public domain), **EOX Sentinel-2 Cloudless** (global CC-BY 4.0, attribution retained), **AWS Open Data Terrarium RGB DEM** (USGS 3DEP / SRTM / Copernicus GLO-30), and **Protomaps / PMTiles** (`BSD-3-Clause`) offline archives.
   - Fail-closed `assertCommercialSafeTileUrl` rejects `tile.openstreetmap.org` (and subdomains) and insecure HTTP endpoints so volunteer OSM tile servers are never prefetched or scraped.
   - Deterministic Terrarium RGB encoder/decoder (`decodeTerrariumRgb`), bilinear `sampleDemPatchAslM`, and direct `demPatchToEngineTerrainGrid` bridge feeding Wave 1's local ENU `TerrainGrid`.
   - `OfflineSiteCacheManager` enforces an explicit per-site MB budget (`64 MB` default, `256 MB` max) and fails closed on storage quota errors for airplane-mode desert launches.
2. **WGS-84 Recovery GeoJSON, Turf.js Containment, Airspace Overlay & Crew Handoff (`src/recovery/map/recoveryGeoJson.ts`):**
   - Exact WGS-84 meridian/prime-vertical local ENU ↔ geodetic conversion (`enuToLatLon`, `latLonToEnu`, `< 1 cm` round-trip at `20 km`).
   - 3D phase-segmented GeoJSON tracks for both **Sustainer** (`boost`, `coast`, `drogue`, `main`) and jettisoned **Booster** (`booster_descent`).
   - Terrain-draped 2D KDE `50/85/90/99%` polygons (`buildKdeContoursGeoJson`) with `@turf/area` geodesic areas and per-branch `engineering-model` provenance metadata.
   - FAA Part 101 waiver circles (`@turf/circle`), user keep-out polygon containment (`@turf/boolean-point-in-polygon` + Clopper–Pearson 95% CI), advisory FAA NASR / SUA airspace intersection checks, post-flight GPS track overlay & residual comparison (`comparePredictedVsActualGps` consuming Wave 2 `ParsedFlightLog`), XML-escaped **GPX 1.1** & **KML 2.2** exports, and validated **Google Maps / Apple Maps** crew walk-out deep links.
3. **Recovery Map Console Panel (`src/console/stages/RecoveryMapPanel.tsx`, wired into `src/console/stages/Flight.tsx`):**
   - Secondary `Recovery map` tab inside the Flight dock (zero disturbance to existing 1280×800 Monte Carlo or timeline layouts).
   - Lazy-loaded **MapLibre GL JS** (`BSD-3-Clause`) + `pmtiles` (`BSD-3-Clause`) isolated into a dedicated `entriesAware: true` Vite chunk (`maplibre`) so landing-page & initial app bundle budgets stay unaffected; defaults to an instant zero-network offline tactical SVG map until the user explicitly opts into live 3D tiles.
   - Carries two explicit `<ProvenancePill tier="engineering-model" />` badges (nominal recovery map + conditional off-nominal hazard layer), pinned in `src/console/kit/provenanceAudit.test.ts` (12 audited production call sites total).
   - Updated desktop (`src-tauri/tauri.conf.json`) and web (`public/_headers`) CSP `img-src` / `connect-src` allowlists strictly for commercial-safe map/DEM endpoints (`basemap.nationalmap.gov`, `tiles.maps.eox.at`, `s3.amazonaws.com`, `epqs.nationalmap.gov`).

---

## 2. Verification & Honest Limitations

- **Verified offline:** `npx tsc --noEmit`, `src/recovery/map/recoveryMap.test.ts`, `src/console/stages/recoveryMapPanel.test.tsx`, `src/console/kit/provenanceAudit.test.ts`, `npx vite build`, `node scripts/perf/check-landing-budget.mjs`, and `node scripts/browser-smoke.mjs`.
- **Honest limitations:**
  - Online MapLibre tile rendering requires explicit user click (`Load live 3D MapLibre tiles`) and network reachability; in airplane mode or headless CI, the offline tactical SVG map and cached DEM site-pack workflow remain fully functional.
  - Real PMTiles vector/raster binary tile-pyramid downloading from a hosted Protomaps bucket is configured via user/site PMTiles URLs (no volunteer OSM scraping); local offline caching persists the site metadata and local DEM patch immediately.
  - Real Tauri packaged desktop airplane-mode QA on signed Windows/macOS installers remains tracked under the v2.2.0 Release Gate.
