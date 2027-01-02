/**
 * Wave 3a (Gate 1a) — Offline-Ready 3D Terrain Recovery Map & Post-Flight GPS Replay.
 *
 * Scientific honesty & fail-closed guarantees:
 * - Strictly labeled `Engineering model` (both nominal recovery map and conditional
 *   off-nominal hazard envelopes) until prospective multi-site Gate 0 confirmation
 *   passes `n >= 20`.
 * - Off-nominal hazard branches (`drogue-only`, `ballistic`, `stage2-no-light`) are
 *   NEVER relabeled from nominal landings; each branch must be computed independently
 *   via Wave 2's classified ensemble command and stays unavailable until run.
 * - Predicted touchdown coordinates, GPS residuals, and walk-out deep links strictly
 *   respect `landingAvailability(run)`, `boosterLandingAvailability(...)`, and freshness;
 *   missing or timed-out flights never default to `(0, 0)` pad coordinates.
 * - Zero OSM volunteer tile prefetching; online basemaps/DEM require explicit opt-in
 *   and use commercial-safe sources only (USGS NAIP, EOX 2016 CC-BY 4.0, AWS Terrarium).
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Compass, Download, Layers, MapPin, Play, ShieldAlert, Upload, WifiOff } from 'lucide-react';
import { C } from '../kit/theme';
import { Button } from '../kit/Fields';
import { Checkbox, Select } from '../kit/Controls';
import { ProvenancePill } from '../kit/ProvenancePill';
import { PanelHeader, Stat } from '../kit/Table';
import { ValueUnit } from '../kit/Value';
import { consoleActions, currentRunKey, useWS } from '../store';
import { useFreshness } from '../hooks';
import { useProjectStore } from '../../state/project';
import { useAnalysisStore } from '../../state/analysis';
import { stableStringify } from '../../application/caseResolver';
import { boosterLandingAvailability, landingAvailability } from '../../application/flightLanding';
import { flightStagesOf } from '../../application/staging';
import { weatherLayers, weatherSnapshot } from '../../application/weatherSnapshots';
import { blendPadAnemometer } from '../../sim/weather';
import { computeKdeContours } from '../../sim/kdeContours';
import { summarizeRejectionReasons, type HazardBranchKind, type LandingPoint } from '../../sim/monteCarlo';
import { MAX_FLIGHT_LOG_BYTES, parseFlightComputerLog, type ParsedFlightLog } from '../../io/flightLogs';
import { saveProjectTo } from '../../io/files';
import { runEnsembleClassified, runStagedEnsembleClassified } from '../../tauri/bridge';
import { sixDofOptions } from '../data/adapter';
import {
  buildLocalSyntheticDemPatch,
  buildMapLibreStyle,
  DEFAULT_PMTILES_SITE_BUDGET_MB,
  DEM_SOURCES,
  IMAGERY_SOURCES,
  INTERNAL_LOCAL_PMTILES_PREFIX,
  OfflineSiteCacheManager,
  sampleDemPatchAslM,
  selectDefaultImagerySource,
  type ImagerySourceId,
  type OfflineLaunchSitePack,
} from '../../recovery/map/terrainSources';
import {
  buildActualGpsGeoJson,
  buildAppleMapsWalkoutUrl,
  buildGoogleMapsWalkoutUrl,
  buildKdeContoursGeoJson,
  buildTrajectoryPhaseGeoJson,
  buildWaiverCircleGeoJson,
  checkAirspaceIntersections,
  comparePredictedVsActualGps,
  enuToLatLon,
  evaluateGeoPolygonContainment,
  exportRecoveryGpx,
  exportRecoveryKml,
  latLonToEnu,
  parseFaaSuaGeoJson,
  PHASE_COLORS,
  RECOVERY_MAP_DISCLAIMER,
  type FaaSuaAirspaceFeature,
  type GeoKeepOutPolygon,
  type GeoPadOrigin,
  type TrajectoryPointEnu,
} from '../../recovery/map/recoveryGeoJson';
import type { FlightEvent, FlightRun } from '../data/contract';

function classifyTelemetryPhases(run: FlightRun | undefined): TrajectoryPointEnu[] {
  if (!run || run.telemetry.length === 0) return [];
  const findEventTime = (pred: (e: FlightEvent) => boolean): number | null => {
    const ev = run.events.find(pred);
    return ev ? ev.t : null;
  };
  const burnoutT = findEventTime((e) => e.kind === 'burnout') ?? 0;
  const apogeeT = findEventTime((e) => e.kind === 'apogee_drogue') ?? Infinity;
  const mainT = findEventTime((e) => /main/i.test(e.label)) ?? Infinity;

  return run.telemetry.map((pt) => {
    let phase: TrajectoryPointEnu['phase'] = 'coast';
    if (pt.time <= burnoutT || pt.thrust > 0.5) phase = 'boost';
    else if (pt.time < apogeeT) phase = 'coast';
    else if (pt.time < mainT) phase = 'drogue';
    else phase = 'main';
    return {
      timeS: pt.time,
      eastM: pt.position.x,
      northM: pt.position.y,
      altitudeAglM: pt.altitude,
      phase,
    };
  });
}

function saveRecoveryText(filename: string, content: string, mime: string): void {
  void saveProjectTo(filename, content, mime).catch((err) => {
    console.warn(`Recovery export failed for "${filename}":`, err);
  });
}

interface BranchCloudRecord {
  inputKey: string;
  landings: LandingPoint[];
}

function kdeOf(landings: readonly LandingPoint[]) {
  if (landings.length < 5) return undefined;
  try {
    return computeKdeContours(landings.map((p) => ({ x: p.x, y: p.y })), { gridResolution: 48 });
  } catch {
    return undefined;
  }
}

export function RecoveryMapPanel() {
  const s = useWS();
  const project = useProjectStore((st) => st.project);
  const site = project.workspace.site;
  const waiverRadiusM = project.workspace.waiverRadiusM;
  const ensembleConfig = project.workspace.ensemble;
  const windModel = project.workspace.windModel;
  const mcRecord = useAnalysisStore((st) => st.records.ensemble);
  const fresh = useFreshness('flight');
  const run = s.committed?.run;
  const mc = s.mc?.partial;

  const ensembleKey = `${currentRunKey() ?? 'invalid'}|ensemble:${stableStringify(ensembleConfig)}`;
  const mcStale = mcRecord?.status === 'completed' && mcRecord.inputKey !== ensembleKey;

  const isStaged = Boolean(s.design.vehicle.staging && s.design.vehicle.staging.stages.length > 1);
  const hasDistinctDrogue = Boolean(
    s.design.vehicle.components.some((c) => c.type === 'parachute' && /drogue/i.test(c.name ?? '')),
  );

  // The vehicle's launch site is what the flight uses; the workspace copy is only a fallback.
  const padElevationM = s.design.vehicle.launchSite?.altitudeM ?? site.altitudeASLM;
  const pad: GeoPadOrigin = useMemo(
    () => ({
      latDeg: site.latDeg,
      lonDeg: site.lonDeg,
      elevationAslM: padElevationM,
      name: s.design.vehicle.name || 'Launch Pad',
    }),
    [site.latDeg, site.lonDeg, padElevationM, s.design.vehicle.name],
  );

  const [imagerySource, setImagerySource] = useState<ImagerySourceId>(() =>
    selectDefaultImagerySource(site.latDeg, site.lonDeg),
  );
  const [pmtilesUrl, setPmtilesUrl] = useState<string>('');
  const [pmtilesFile, setPmtilesFile] = useState<File | null>(null);
  const [enableTerrain3d, setEnableTerrain3d] = useState(true);
  const [liveMapConsent, setLiveMapConsent] = useState(false);
  const [mapLoadError, setMapLoadError] = useState<string | null>(null);
  const [showBooster, setShowBooster] = useState(true);
  const [showKde, setShowKde] = useState(true);
  const [hazardBranch, setHazardBranch] = useState<HazardBranchKind>('nominal');
  const [branchClouds, setBranchClouds] = useState<Partial<Record<HazardBranchKind, BranchCloudRecord>>>({});
  const [branchBusy, setBranchBusy] = useState(false);
  const [branchError, setBranchError] = useState<string | null>(null);

  const [keepOuts, setKeepOuts] = useState<GeoKeepOutPolygon[]>([]);
  const [airspaces, setAirspaces] = useState<FaaSuaAirspaceFeature[]>([]);
  const [airspaceError, setAirspaceError] = useState<string | null>(null);
  const [actualLog, setActualLog] = useState<ParsedFlightLog | null>(null);
  const [logError, setLogError] = useState<string | null>(null);
  const [anemometerSpeedMps, setAnemometerSpeedMps] = useState<string>('');
  const [anemometerFromDeg, setAnemometerFromDeg] = useState<string>('');
  const [anemometerStatus, setAnemometerStatus] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null);

  const cacheManager = useMemo(() => new OfflineSiteCacheManager(undefined, DEFAULT_PMTILES_SITE_BUDGET_MB), []);
  const siteCacheKey = `pad_${pad.latDeg.toFixed(3)}_${pad.lonDeg.toFixed(3)}`;
  const [cachedPack, setCachedPack] = useState<OfflineLaunchSitePack | null>(() =>
    cacheManager.loadSitePack(siteCacheKey),
  );
  const [cacheNotice, setCacheNotice] = useState<string | null>(null);

  useEffect(() => {
    setCachedPack(cacheManager.loadSitePack(siteCacheKey));
  }, [cacheManager, siteCacheKey]);

  // Strict nominal vs. branch-specific clouds (NEVER relabel nominal data as an off-nominal branch!)
  const [showAllTerminalDiag, setShowAllTerminalDiag] = useState(false);
  const nominalLandings = useMemo(
    () => (mcStale ? [] : mc?.eligibleEndpoints?.map((entry) => entry.point) ?? mc?.landings ?? []),
    [mc, mcStale],
  );
  // Separately labeled all-terminal diagnostic (supported + unsupported touchdowns, timeouts excluded)
  // matching the Wave 2 benchmark estimator without ever relabeling unsupported runs as eligible.
  const allTerminalDiagLandings = useMemo(
    () =>
      mcStale || !mc?.runs
        ? []
        : mc.runs
            .filter(
              (r) =>
                r.endpoint !== null &&
                r.outcome !== 'time-limit-endpoint' &&
                r.outcome !== 'computational-failure',
            )
            .map((r) => r.endpoint!),
    [mc, mcStale],
  );
  const nominalRejectionSummary = useMemo(
    () => (mcStale ? [] : summarizeRejectionReasons(mc?.runs)),
    [mc, mcStale],
  );
  const activeBranchRecord = hazardBranch === 'nominal' ? undefined : branchClouds[hazardBranch];
  const branchCloudFresh = activeBranchRecord !== undefined && activeBranchRecord.inputKey === ensembleKey;
  const activeLandings: LandingPoint[] = useMemo(() => {
    if (hazardBranch === 'nominal') {
      return showAllTerminalDiag && allTerminalDiagLandings.length > 0
        ? allTerminalDiagLandings
        : nominalLandings;
    }
    return branchCloudFresh ? activeBranchRecord!.landings : [];
  }, [hazardBranch, showAllTerminalDiag, allTerminalDiagLandings, nominalLandings, branchCloudFresh, activeBranchRecord]);

  const sustainerPoints = useMemo(() => classifyTelemetryPhases(run), [run]);
  const boosterPoints: TrajectoryPointEnu[] = useMemo(
    () =>
      (run?.boosterTrajectory?.points ?? []).map((p) => ({
        timeS: p.time,
        eastM: p.x,
        northM: p.y,
        altitudeAglM: p.altitude,
        phase: 'booster_descent',
      })),
    [run?.boosterTrajectory],
  );

  // Strict landing-availability guards (never fabricate pad (0, 0) for missing/timed-out flights!).
  const sustainerAvail = useMemo(() => (run ? landingAvailability(run) : { available: false, reason: 'No committed flight run yet.' }), [run]);
  const predictedTouchdownEnu = useMemo(() => {
    if (!run || !sustainerAvail.available || sustainerPoints.length === 0) return null;
    const last = sustainerPoints[sustainerPoints.length - 1];
    return { x: last.eastM, y: last.northM };
  }, [run, sustainerAvail.available, sustainerPoints]);

  const boosterAvail = useMemo(
    () => (run?.boosterTrajectory ? boosterLandingAvailability(run.boosterTrajectory) : { available: false, reason: '' }),
    [run?.boosterTrajectory],
  );
  const boosterTouchdownEnu = useMemo(() => {
    const b = run?.boosterTrajectory;
    if (!b || !boosterAvail.available) return null;
    return { x: b.landingPosition.x, y: b.landingPosition.y };
  }, [run?.boosterTrajectory, boosterAvail.available]);

  const nominalKde = useMemo(() => kdeOf(nominalLandings), [nominalLandings]);
  const activeKde = useMemo(
    () => (activeLandings === nominalLandings ? nominalKde : kdeOf(activeLandings)),
    [activeLandings, nominalLandings, nominalKde],
  );
  // The all-terminal diagnostic is an on-screen view only. Files leaving the app name the
  // cloud "nominal", so they carry the supported nominal cloud whatever the toggle says.
  const exportKde = hazardBranch === 'nominal' ? nominalKde : activeKde;

  const gpsComparison = useMemo(() => {
    if (!actualLog || !predictedTouchdownEnu) return null;
    const apogeeVal = typeof run?.summary.apogee.value === 'number' ? run.summary.apogee.value : null;
    // Compare GPS against the supported nominal KDE only (never a hazard branch or the diagnostic cloud).
    return comparePredictedVsActualGps(pad, predictedTouchdownEnu, apogeeVal, actualLog, nominalKde);
  }, [actualLog, pad, predictedTouchdownEnu, run?.summary.apogee.value, nominalKde]);

  const keepOutReports = useMemo(() => {
    const pts = activeLandings.map((p) => ({ x: p.x, y: p.y }));
    return keepOuts.map((ko) => evaluateGeoPolygonContainment(pad, ko, pts));
  }, [keepOuts, pad, activeLandings]);

  const airspaceConflicts = useMemo(() => {
    if (airspaces.length === 0) return [];
    const maxApogeeM = typeof run?.summary.apogee.value === 'number' ? run.summary.apogee.value : 0;
    const allPts = showBooster ? [...sustainerPoints, ...boosterPoints] : sustainerPoints;
    return checkAirspaceIntersections(pad, maxApogeeM, airspaces, allPts);
  }, [airspaces, pad, run?.summary.apogee.value, sustainerPoints, boosterPoints, showBooster]);

  const predictedLatLon = useMemo(
    () => (predictedTouchdownEnu ? enuToLatLon(pad, predictedTouchdownEnu.x, predictedTouchdownEnu.y) : null),
    [pad, predictedTouchdownEnu],
  );

  // GeoJSON payloads shared with live MapLibre sources (updated in-place via setData without map teardown!).
  const trajGeo = useMemo(
    () => buildTrajectoryPhaseGeoJson(pad, sustainerPoints, showBooster ? boosterPoints : undefined),
    [pad, sustainerPoints, boosterPoints, showBooster],
  );
  const kdeGeo = useMemo(
    () => (showKde && activeKde ? buildKdeContoursGeoJson(pad, activeKde, hazardBranch) : { type: 'FeatureCollection' as const, features: [] }),
    [pad, showKde, activeKde, hazardBranch],
  );
  const waiverGeo = useMemo(
    () =>
      waiverRadiusM && waiverRadiusM > 0
        ? { type: 'FeatureCollection' as const, features: [buildWaiverCircleGeoJson(pad, waiverRadiusM)] }
        : { type: 'FeatureCollection' as const, features: [] },
    [pad, waiverRadiusM],
  );
  const keepOutGeo = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: keepOuts.map((ko) => {
        const ring = [...ko.ringLonLat];
        if (ring.length > 0 && (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])) {
          ring.push([ring[0][0], ring[0][1]]);
        }
        return {
          type: 'Feature' as const,
          properties: { id: ko.id, name: ko.name },
          geometry: { type: 'Polygon' as const, coordinates: [ring] },
        };
      }),
    }),
    [keepOuts],
  );
  const actualGpsGeo = useMemo(
    () => (actualLog ? buildActualGpsGeoJson(actualLog, pad.elevationAslM) : { type: 'FeatureCollection' as const, features: [] }),
    [actualLog, pad.elevationAslM],
  );
  const suaGeo = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: airspaces.map((sua) => ({
        type: 'Feature' as const,
        properties: { id: sua.id, name: sua.name, typeCode: sua.typeCode },
        geometry: sua.geometry,
      })),
    }),
    [airspaces],
  );

  // Lazy MapLibre GL JS lifecycle: only recreates map when style/consent/basemap changes; updates overlays via setData.
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<{
    getSource(id: string): { setData(d: unknown): void } | undefined;
    setPaintProperty(layer: string, prop: string, val: unknown): void;
    remove(): void;
  } | null>(null);
  const [mapLoaded, setMapLoaded] = useState(false);

  useEffect(() => {
    if (!liveMapConsent || !mapContainerRef.current) {
      setMapLoaded(false);
      return;
    }
    let disposed = false;
    let maplibreglRef: { removeProtocol?: (p: string) => void } | null = null;
    let addedProtocol = false;

    (async () => {
      try {
        const localArchiveKey = pmtilesFile ? `local-file/${encodeURIComponent(pmtilesFile.name)}` : null;
        const resolvedPmtilesUrl =
          imagerySource === 'offline-pmtiles'
            ? localArchiveKey
              ? `${INTERNAL_LOCAL_PMTILES_PREFIX}${encodeURIComponent(pmtilesFile!.name)}/{z}/{x}/{y}`
              : pmtilesUrl
            : undefined;
        const style = buildMapLibreStyle({
          imagerySource,
          enableTerrain3d,
          pmtilesUrl: resolvedPmtilesUrl,
        });
        const [maplibregl, pmtiles, worker] = await Promise.all([
          import('maplibre-gl'),
          import('pmtiles'),
          // The bundler does not see MapLibre's own worker file, so name it: without it no overlay is ever drawn.
          import('maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'),
          import('maplibre-gl/dist/maplibre-gl.css'),
        ]);
        if (disposed || !mapContainerRef.current) return;
        maplibregl.setWorkerUrl(worker.default);
        maplibreglRef = maplibregl;
        const protocol = new pmtiles.Protocol();
        if (imagerySource === 'offline-pmtiles' && pmtilesFile && localArchiveKey) {
          const fileSource = new pmtiles.FileSource(pmtilesFile);
          protocol.add(
            new pmtiles.PMTiles({
              getKey: () => localArchiveKey,
              getBytes: (offset, length) => fileSource.getBytes(offset, length),
            }),
          );
        }
        try {
          maplibregl.addProtocol('pmtiles', protocol.tile);
          addedProtocol = true;
        } catch {
          // Protocol already registered.
        }
        const map = new maplibregl.Map({
          container: mapContainerRef.current,
          style: style as unknown as ConstructorParameters<typeof maplibregl.Map>[0]['style'],
          center: [pad.lonDeg, pad.latDeg],
          zoom: 12.5,
          pitch: enableTerrain3d ? 52 : 0,
          bearing: 0,
        });
        mapRef.current = map as unknown as typeof mapRef.current;
        map.on('error', (ev: { error?: { message?: string } }) => {
          if (!disposed) {
            setMapLoadError(ev?.error?.message ?? 'MapLibre tile or WebGL error');
          }
        });
        map.on('load', () => {
          if (disposed) return;
          map.addSource('astraea-sua', { type: 'geojson', data: suaGeo });
          map.addLayer({ id: 'astraea-sua-fill', type: 'fill', source: 'astraea-sua', paint: { 'fill-color': '#a855f7', 'fill-opacity': 0.12 } });
          map.addLayer({ id: 'astraea-sua-line', type: 'line', source: 'astraea-sua', paint: { 'line-color': '#a855f7', 'line-width': 1.2, 'line-dasharray': [2, 2] } });

          map.addSource('astraea-waiver', { type: 'geojson', data: waiverGeo });
          map.addLayer({ id: 'astraea-waiver-line', type: 'line', source: 'astraea-waiver', paint: { 'line-color': '#34d399', 'line-dasharray': [3, 2], 'line-width': 1.5 } });

          map.addSource('astraea-keepout', { type: 'geojson', data: keepOutGeo });
          map.addLayer({ id: 'astraea-keepout-fill', type: 'fill', source: 'astraea-keepout', paint: { 'fill-color': '#ef4444', 'fill-opacity': 0.18 } });
          map.addLayer({ id: 'astraea-keepout-line', type: 'line', source: 'astraea-keepout', paint: { 'line-color': '#ef4444', 'line-width': 1.5 } });

          map.addSource('astraea-kde', { type: 'geojson', data: kdeGeo });
          map.addLayer({ id: 'astraea-kde-fill', type: 'fill', source: 'astraea-kde', paint: { 'fill-color': '#22d3ee', 'fill-opacity': 0.16 } });
          map.addLayer({ id: 'astraea-kde-outline', type: 'line', source: 'astraea-kde', paint: { 'line-color': '#22d3ee', 'line-width': 1.5 } });

          map.addSource('astraea-trajectory', { type: 'geojson', data: trajGeo });
          map.addLayer({ id: 'astraea-trajectory-line', type: 'line', source: 'astraea-trajectory', paint: { 'line-color': ['get', 'color'], 'line-width': 3 } });

          map.addSource('astraea-actual-gps', { type: 'geojson', data: actualGpsGeo });
          map.addLayer({ id: 'astraea-actual-gps-line', type: 'line', source: 'astraea-actual-gps', paint: { 'line-color': '#ffffff', 'line-width': 2 } });
          map.addLayer({ id: 'astraea-actual-gps-pin', type: 'circle', source: 'astraea-actual-gps', filter: ['==', ['get', 'kind'], 'actual-touchdown'], paint: { 'circle-color': '#fb7185', 'circle-radius': 5, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5 } });

          setMapLoadError(null);
          setMapLoaded(true);
        });
      } catch (err) {
        if (!disposed) {
          setMapLoadError(err instanceof Error ? err.message : String(err));
          setMapLoaded(false);
        }
      }
    })();

    return () => {
      disposed = true;
      setMapLoaded(false);
      mapRef.current?.remove();
      mapRef.current = null;
      if (addedProtocol && maplibreglRef?.removeProtocol) {
        try {
          maplibreglRef.removeProtocol('pmtiles');
        } catch {
          // Ignore cleanup errors.
        }
      }
    };
  }, [liveMapConsent, imagerySource, enableTerrain3d, pmtilesUrl, pmtilesFile, pad.latDeg, pad.lonDeg]);

  // In-place GeoJSON updates when overlays or hazard branches change (zero tile re-fetch!).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    map.getSource('astraea-trajectory')?.setData(trajGeo);
    map.getSource('astraea-kde')?.setData(kdeGeo);
    map.getSource('astraea-waiver')?.setData(waiverGeo);
    map.getSource('astraea-keepout')?.setData(keepOutGeo);
    map.getSource('astraea-actual-gps')?.setData(actualGpsGeo);
    map.getSource('astraea-sua')?.setData(suaGeo);
    const color = hazardBranch === 'nominal' ? '#22d3ee' : '#f59e0b';
    map.setPaintProperty('astraea-kde-fill', 'fill-color', color);
    map.setPaintProperty('astraea-kde-outline', 'line-color', color);
  }, [mapLoaded, trajGeo, kdeGeo, waiverGeo, keepOutGeo, actualGpsGeo, suaGeo, hazardBranch]);

  const handleRunHazardBranch = async () => {
    if (hazardBranch === 'nominal') return;
    const motor = s.motor();
    if (!motor || !s.native) {
      setBranchError('Native WASM engine and valid motor are required to run off-nominal hazard branches.');
      return;
    }
    setBranchBusy(true);
    setBranchError(null);
    try {
      const baseOpts = sixDofOptions(s.design.options);
      const nRuns = Math.min(80, Math.max(20, ensembleConfig.nRuns));
      const seed = ensembleConfig.seed + 101;
      const windUvSigmaMps = (ensembleConfig.windUvSigmaMps ?? 0) > 0 ? ensembleConfig.windUvSigmaMps : undefined;
      const windGustFloorMps = (ensembleConfig.windGustFloorMps ?? 0) > 0 ? ensembleConfig.windGustFloorMps : undefined;
      const sigmas = {
        windAzimuthDegSigma: ensembleConfig.windAzimuthDegSigma,
        railAngleDegSigma: ensembleConfig.railAngleDegSigma,
        impulsePctSigma: ensembleConfig.impulsePctSigma,
        windSpeedPctSigma: ensembleConfig.windSpeedPctSigma,
        dragPctSigma: ensembleConfig.dragPctSigma,
        dryMassPctSigma: ensembleConfig.dryMassPctSigma,
        chuteCdPctSigma: ensembleConfig.chuteCdPctSigma,
        mainDeployAltSigmaM: ensembleConfig.mainDeployAltSigmaM,
        drogueDelaySigmaS: ensembleConfig.drogueDelaySigmaS,
        ...(windUvSigmaMps !== undefined ? { windUvSigmaMps } : {}),
        ...(windGustFloorMps !== undefined ? { windGustFloorMps } : {}),
        hazardBranch,
      };
      const classified = isStaged
        ? (await runStagedEnsembleClassified(flightStagesOf(s.design.vehicle, motor), baseOpts, sigmas, nRuns, seed, 'per-run-v2')).sustainer
        : await runEnsembleClassified({ vehicle: s.design.vehicle, motor, options: baseOpts }, sigmas, nRuns, seed, 'per-run-v2');
      // Collect terminal touchdowns (off-nominal ballistic / drogue-only / lockout impacts are non-nominal touchdowns, not eligible nominal runs).
      const landings = classified.runs
        .filter((r) => r.terminationReason === 'touchdown' && r.endpoint !== null)
        .map((r) => r.endpoint!);
      setBranchClouds((prev) => ({
        ...prev,
        [hazardBranch]: { inputKey: ensembleKey, landings },
      }));
    } catch (err) {
      setBranchError(err instanceof Error ? err.message : String(err));
    } finally {
      setBranchBusy(false);
    }
  };

  const handleSaveSiteMetadata = () => {
    const demPatch = buildLocalSyntheticDemPatch(pad.latDeg, pad.lonDeg, pad.elevationAslM);
    const pack: OfflineLaunchSitePack = {
      schemaVersion: 1,
      siteId: siteCacheKey,
      siteName: pad.name ?? 'Launch Site',
      padLatDeg: pad.latDeg,
      padLonDeg: pad.lonDeg,
      padElevationAslM: sampleDemPatchAslM(demPatch, pad.latDeg, pad.lonDeg),
      radiusKm: Math.max(5, Math.ceil((waiverRadiusM ?? 3000) / 1000) + 2),
      cachedAtUTC: new Date().toISOString(),
      imagerySource: selectDefaultImagerySource(pad.latDeg, pad.lonDeg),
      demPatch,
      hasVerifiedOfflineTiles: false,
      totalBytes: 0,
    };
    const check = cacheManager.saveSitePack(pack);
    if (!check.ok) {
      setCacheNotice(check.reason ?? 'Unable to save local launch-site metadata.');
      return;
    }
    const loaded = cacheManager.loadSitePack(siteCacheKey);
    setCachedPack(loaded);
    setCacheNotice(
      `Saved site metadata + flat placeholder DEM (${((loaded?.totalBytes ?? check.requestedBytes) / 1024).toFixed(1)} KB). Offline satellite/PMTiles imagery is NOT bundled; supply an offline PMTiles archive for tiled imagery.`,
    );
  };

  const handleAddSampleKeepOut = () => {
    const idx = keepOuts.length + 1;
    const c = enuToLatLon(pad, 500, (idx - 1) * 350);
    const nw = enuToLatLon(pad, 350, (idx - 1) * 350 + 150);
    const ne = enuToLatLon(pad, 650, (idx - 1) * 350 + 150);
    const se = enuToLatLon(pad, 650, (idx - 1) * 350 - 150);
    const sw = enuToLatLon(pad, 350, (idx - 1) * 350 - 150);
    setKeepOuts((prev) => [
      ...prev,
      {
        id: `keepout-${idx}`,
        name: `Keep-out zone ${idx} (${c.latDeg.toFixed(4)}, ${c.lonDeg.toFixed(4)})`,
        kind: 'keep-out',
        ringLonLat: [
          [nw.lonDeg, nw.latDeg],
          [ne.lonDeg, ne.latDeg],
          [se.lonDeg, se.latDeg],
          [sw.lonDeg, sw.latDeg],
        ],
      },
    ]);
  };

  const handleGpsFileImport = async (file: File | null) => {
    if (!file) return;
    try {
      if (file.size > MAX_FLIGHT_LOG_BYTES) {
        setLogError(`GPS log exceeds the ${MAX_FLIGHT_LOG_BYTES / (1024 * 1024)} MB size limit.`);
        setActualLog(null);
        return;
      }
      const text = await file.text();
      const parsed = parseFlightComputerLog(text);
      if (!parsed.capabilities.hasGps) {
        setLogError(
          `${file.name} (${parsed.format}) is barometric-only (no GPS coordinates). Pair a companion GPS file.`,
        );
        setActualLog(null);
        return;
      }
      setActualLog(parsed);
      setLogError(null);
    } catch (err) {
      setLogError(err instanceof Error ? err.message : String(err));
      setActualLog(null);
    }
  };

  const handleSuaFileImport = async (file: File | null) => {
    if (!file) return;
    try {
      if (file.size > MAX_FLIGHT_LOG_BYTES) {
        setAirspaceError(`Airspace GeoJSON exceeds the ${MAX_FLIGHT_LOG_BYTES / (1024 * 1024)} MB size limit.`);
        return;
      }
      const parsed = parseFaaSuaGeoJson(JSON.parse(await file.text()), pad.elevationAslM);
      if (parsed.length === 0) {
        setAirspaceError('No valid Polygon/MultiPolygon SUA features found in GeoJSON.');
        return;
      }
      setAirspaces(parsed);
      setAirspaceError(null);
    } catch (err) {
      setAirspaceError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleApplyAnemometer = () => {
    const rawSpd = anemometerSpeedMps.trim();
    const rawDeg = anemometerFromDeg.trim();
    if (!rawSpd) {
      setAnemometerStatus({ tone: 'warn', text: 'Enter a pad anemometer speed (0–15 m/s) before applying.' });
      return;
    }
    const spd = Number(rawSpd);
    if (!Number.isFinite(spd) || spd < 0 || spd > 15) {
      setAnemometerStatus({ tone: 'warn', text: 'Pad wind speed must be between 0 and 15 m/s.' });
      return;
    }
    let deg = s.design.options.windAzimuthDeg;
    if (rawDeg !== '') {
      const parsedDeg = Number(rawDeg);
      if (!Number.isFinite(parsedDeg) || parsedDeg < 0 || parsedDeg >= 360) {
        setAnemometerStatus({ tone: 'warn', text: 'Wind-from direction must be in [0, 359] degrees.' });
        return;
      }
      deg = parsedDeg;
    }

    // If layered wind profile is active, blend into the 0–400 m AGL boundary layer via Wave 2's blendPadAnemometer!
    const forecastLayers = weatherLayers(project, 'forecast');
    const manualLayers = weatherLayers(project, 'manual');
    const activeKind = forecastLayers.length > 0 ? 'forecast' : manualLayers.length > 0 ? 'manual' : null;
    if (windModel === 'profile' && activeKind) {
      const baseLayers = activeKind === 'forecast' ? forecastLayers : manualLayers;
      const blended = blendPadAnemometer(baseLayers, {
        speedMs: spd,
        directionFromDeg: deg,
        padAltitudeAslM: pad.elevationAslM,
      });
      const prevSource = weatherSnapshot(project, activeKind)?.source ?? activeKind;
      consoleActions.setWeatherProfile(
        activeKind,
        blended,
        `${prevSource} + pad anemometer (${spd.toFixed(1)} m/s @ ${Math.round(deg)}°)`,
        'Blend pad anemometer (0–400 m AGL)',
      );
      setAnemometerStatus({
        tone: 'ok',
        text: `Blended ${spd.toFixed(1)} m/s from ${Math.round(deg)}° into the 0–400 m AGL ${activeKind} profile.`,
      });
      return;
    }

    consoleActions.setOptions(
      { windSpeedSurface: spd, windAzimuthDeg: deg },
      'Pad handheld anemometer surface override',
    );
    setAnemometerStatus({
      tone: 'ok',
      text: `Updated surface wind to ${spd.toFixed(1)} m/s from ${Math.round(deg)}° (active when layered profile is off).`,
    });
  };

  const exportInput = {
    missionName: pad.name ?? 'Astraea Flight',
    pad,
    sustainerPoints,
    boosterPoints: showBooster ? boosterPoints : undefined,
    predictedTouchdownEnu,
    boosterTouchdownEnu: showBooster ? boosterTouchdownEnu : undefined,
    kde: showKde ? exportKde : undefined,
    kdeBranch: hazardBranch,
    waiverRadiusM,
    keepOuts,
    actualLog,
  };

  // Compute deterministic tactical SVG bounds so offline & fallback views always frame all active layers.
  const svgBounds = useMemo(() => {
    let maxR = Math.max(400, waiverRadiusM ?? 0);
    if (predictedTouchdownEnu) {
      maxR = Math.max(maxR, Math.hypot(predictedTouchdownEnu.x, predictedTouchdownEnu.y) * 1.25);
    }
    if (boosterTouchdownEnu) {
      maxR = Math.max(maxR, Math.hypot(boosterTouchdownEnu.x, boosterTouchdownEnu.y) * 1.2);
    }
    if (activeKde) {
      for (const lv of activeKde.levels) {
        for (const poly of lv.polygons) {
          for (const p of poly) {
            maxR = Math.max(maxR, Math.hypot(p.x, p.y) * 1.1);
          }
        }
      }
    }
    for (const ko of keepOuts) {
      for (const [lon, lat] of ko.ringLonLat) {
        const e = latLonToEnu(pad, lat, lon);
        maxR = Math.max(maxR, Math.hypot(e.eastM, e.northM) * 1.15);
      }
    }
    if (gpsComparison) {
      maxR = Math.max(
        maxR,
        Math.hypot(gpsComparison.actualTouchdownEastM, gpsComparison.actualTouchdownNorthM) * 1.2,
      );
    }
    return maxR;
  }, [waiverRadiusM, predictedTouchdownEnu, boosterTouchdownEnu, activeKde, keepOuts, pad, gpsComparison]);

  const toSvg = (eastM: number, northM: number): [number, number] => {
    const scale = 140 / svgBounds;
    return [160 + eastM * scale, 160 - northM * scale];
  };

  const showLiveMapCanvas = liveMapConsent && mapLoadError === null;

  return (
    <div className="space-y-3 p-3 text-[12px]" data-recovery-map-panel="true">
      <PanelHeader
        title="3D Terrain Recovery Map & Field Recovery"
        sub={
          <span className="inline-flex flex-wrap items-center gap-2">
            <ProvenancePill tier="engineering-model" />
            <span>
              {pad.latDeg.toFixed(5)}°, {pad.lonDeg.toFixed(5)}° · {pad.elevationAslM.toFixed(0)} m ASL
            </span>
          </span>
        }
        right={
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              small
              onClick={() => saveRecoveryText('astraea-recovery.gpx', exportRecoveryGpx(exportInput), 'application/gpx+xml')}
            >
              <Download size={12} className="mr-1 inline" />
              GPX
            </Button>
            <Button
              small
              onClick={() =>
                saveRecoveryText('astraea-recovery.kml', exportRecoveryKml(exportInput), 'application/vnd.google-earth.kml+xml')
              }
            >
              <Download size={12} className="mr-1 inline" />
              KML
            </Button>
            {predictedLatLon ? (
              <>
                <a
                  href={buildGoogleMapsWalkoutUrl(predictedLatLon.latDeg, predictedLatLon.lonDeg)}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded px-2 py-1 text-[11px] hover:bg-white/10"
                  style={{ border: `1px solid ${C.line}`, color: C.fg }}
                >
                  <Compass size={11} className="mr-1 inline" />
                  Google Maps
                </a>
                <a
                  href={buildAppleMapsWalkoutUrl(predictedLatLon.latDeg, predictedLatLon.lonDeg, 'Predicted Landing')}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded px-2 py-1 text-[11px] hover:bg-white/10"
                  style={{ border: `1px solid ${C.line}`, color: C.fg }}
                >
                  <MapPin size={11} className="mr-1 inline" />
                  Apple Maps
                </a>
              </>
            ) : (
              <span className="text-[10.5px]" data-walkout-unavailable="true" style={{ color: C.dim }}>
                Walk-out links require a landed flight
              </span>
            )}
          </div>
        }
      />

      <div
        role="note"
        data-recovery-map-disclaimer="true"
        className="rounded px-3 py-2 text-[11px]"
        style={{ background: C.sunken, border: `1px solid ${C.line}`, color: C.muted }}
      >
        {RECOVERY_MAP_DISCLAIMER}
      </div>

      {hazardBranch === 'nominal' && allTerminalDiagLandings.length > nominalLandings.length && (
        <div
          data-recovery-map-estimator-bar="true"
          className="flex flex-wrap items-center justify-between gap-2 rounded px-3 py-2 text-[11px]"
          style={{ background: C.panel, border: `1px solid ${C.line}` }}
        >
          <span style={{ color: C.muted }}>
            Nominal cloud: <b className="font-geist-mono" style={{ color: C.fg }}>{nominalLandings.length}</b> supported
            {' · '}
            <b className="font-geist-mono" style={{ color: C.fg }}>{allTerminalDiagLandings.length}</b> all-terminal (excl. timeouts)
            {nominalRejectionSummary.length > 0 && ` · top excursion: ${nominalRejectionSummary[0].reason} (${nominalRejectionSummary[0].phase}, n=${nominalRejectionSummary[0].count})`}
          </span>
          <label className="inline-flex cursor-pointer items-center gap-1.5" style={{ color: C.fg }}>
            <input
              type="checkbox"
              checked={showAllTerminalDiag}
              onChange={(e) => setShowAllTerminalDiag(e.target.checked)}
            />
            <span>All-terminal diagnostic (incl. unsupported; on screen only, not exported)</span>
          </label>
        </div>
      )}

      {(fresh.state === 'stale' || mcStale) && (
        <div
          role="status"
          data-recovery-map-stale="true"
          className="rounded px-3 py-1.5 text-[11px]"
          style={{ background: 'rgba(245,181,68,0.12)', border: `1px solid rgba(245,181,68,0.4)`, color: C.warn }}
        >
          {fresh.state === 'stale' ? 'Flight trajectory is stale relative to current edits. ' : ''}
          {mcStale ? 'Nominal Monte Carlo ensemble is stale and hidden until re-run.' : ''}
        </div>
      )}

      {/* Layer & Basemap Controls */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="space-y-2 rounded p-2.5" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: C.fg }}>
              <Layers size={13} /> Map, Airspace & Site Metadata
            </span>
            <Select
              ariaLabel="Recovery map basemap source"
              value={imagerySource}
              onChange={(value) => setImagerySource(value as ImagerySourceId)}
              style={{ background: C.panel, fontSize: 11 }}
            >
              {Object.values(IMAGERY_SOURCES).map((src) => (
                <option key={src.id} value={src.id}>
                  {src.label} ({src.region})
                </option>
              ))}
            </Select>
          </div>
          {imagerySource === 'offline-pmtiles' && (
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded px-2 py-1" style={{ background: C.panel, border: `1px solid ${C.line}`, color: C.fg }}>
                  <Upload size={11} />
                  <span>{pmtilesFile ? `Local file: ${pmtilesFile.name}` : 'Choose local .pmtiles file (offline)'}</span>
                  <input
                    aria-label="Local PMTiles archive file"
                    type="file"
                    accept=".pmtiles"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0] ?? null;
                      setPmtilesFile(f);
                      setMapLoadError(null);
                    }}
                  />
                </label>
                {pmtilesFile && (
                  <button
                    type="button"
                    className="underline"
                    style={{ color: C.muted }}
                    onClick={() => setPmtilesFile(null)}
                  >
                    Clear file
                  </button>
                )}
              </div>
              {!pmtilesFile && (
                <>
                  <input
                    aria-label="PMTiles HTTPS archive URL"
                    type="url"
                    placeholder="pmtiles://https://your-host.example/site.pmtiles"
                    value={pmtilesUrl}
                    onChange={(e) => setPmtilesUrl(e.target.value)}
                    className="w-full rounded px-2 py-1 text-[11px]"
                    style={{ background: C.panel, border: `1px solid ${C.line}`, color: C.fg }}
                  />
                  <p className="text-[10.5px]" style={{ color: C.dim }}>
                    Local .pmtiles files load offline with no network access. Remote URLs are subject to the app Content-Security-Policy (same-origin only in standard builds).
                  </p>
                </>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <Checkbox checked={enableTerrain3d} onChange={setEnableTerrain3d} style={{ gap: 4, fontSize: 11 }}>
              3D terrain
            </Checkbox>
            <Checkbox checked={showKde} onChange={setShowKde} style={{ gap: 4, fontSize: 11 }}>
              Landing areas (50/85/90/99%)
            </Checkbox>
            <Checkbox checked={showBooster} onChange={setShowBooster} style={{ gap: 4, fontSize: 11 }}>
              Booster track
            </Checkbox>
            <Button
              small
              onClick={() => {
                setMapLoadError(null);
                setLiveMapConsent((v) => !v);
              }}
            >
              {liveMapConsent ? 'Switch to offline map' : 'Load live map'}
            </Button>
            <Button small onClick={handleSaveSiteMetadata}>
              <WifiOff size={11} className="mr-1 inline" />
              Save site for offline use
            </Button>
            <label
              className="cursor-pointer rounded px-2 py-0.5 text-[11px] hover:bg-white/10"
              style={{ border: `1px solid ${C.line}`, color: C.fg }}
            >
              Import airspace (FAA GeoJSON)
              <input
                type="file"
                accept=".json,.geojson"
                className="hidden"
                aria-label="Import FAA SUA GeoJSON"
                onChange={(e) => void handleSuaFileImport(e.target.files?.[0] ?? null)}
              />
            </label>
          </div>
          {cachedPack && (
            <p className="text-[10.5px]" data-site-metadata-saved="true" style={{ color: C.muted }}>
              Saved site metadata + flat placeholder DEM · {cachedPack.radiusKm} km · {(cachedPack.totalBytes / 1024).toFixed(1)} KB
              {cachedPack.hasVerifiedOfflineTiles ? ' (verified offline tiles attached)' : ' (no offline satellite tiles cached)'}.
            </p>
          )}
          {cacheNotice && (
            <p role="status" className="text-[10.5px]" style={{ color: C.muted }}>
              {cacheNotice}
            </p>
          )}
          {airspaceError && (
            <p role="alert" className="text-[10.5px]" style={{ color: C.warn }}>
              {airspaceError}
            </p>
          )}
          {airspaceConflicts.map((c) => (
            <p key={c.airspaceId} role="status" className="text-[10.5px]" style={{ color: C.warn }}>
              {c.advisory}
            </p>
          ))}
          {mapLoadError && (
            <p role="status" className="text-[10.5px]" style={{ color: C.warn }}>
              Live map unavailable ({mapLoadError}); showing the offline map instead.
            </p>
          )}
          <p className="text-[10px]" style={{ color: C.dim }}>
            {IMAGERY_SOURCES[imagerySource].attribution}
            {enableTerrain3d && imagerySource !== 'offline-pmtiles' ? ` · ${DEM_SOURCES['aws-terrarium'].attribution}` : ''}
            {' · Map tiles load only as you view them.'}
          </p>
        </div>

        {/* Conditional Hazard Branch & Pad Anemometer */}
        <div className="space-y-2 rounded p-2.5" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: C.fg }}>
              <ShieldAlert size={13} /> What if recovery fails?
            </span>
            <ProvenancePill tier="engineering-model" />
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <Select
              ariaLabel="Hazard envelope branch"
              value={hazardBranch}
              onChange={(value) => {
                setBranchError(null);
                setHazardBranch(value as HazardBranchKind);
              }}
              style={{ background: C.panel, fontSize: 11 }}
            >
              <option value="nominal">Nominal recovery</option>
              <option value="drogue-only" disabled={!hasDistinctDrogue}>
                If the main never opens (drogue only){!hasDistinctDrogue ? ' (requires dual deploy)' : ''}
              </option>
              <option value="ballistic">If no parachute opens (ballistic)</option>
              <option value="stage2-no-light" disabled={!isStaged}>
                If the second stage does not light{!isStaged ? ' (2-stage only)' : ''}
              </option>
            </Select>
            {hazardBranch !== 'nominal' && (
              <Button small disabled={branchBusy || !s.native} onClick={() => void handleRunHazardBranch()}>
                <Play size={11} className="mr-1 inline" />
                {branchBusy ? 'Running…' : 'Run this case'}
              </Button>
            )}
            <Button small onClick={handleAddSampleKeepOut}>
              Add keep-out zone
            </Button>
            {keepOuts.length > 0 && (
              <Button small onClick={() => setKeepOuts([])}>
                Clear zones
              </Button>
            )}
          </div>
          {hazardBranch !== 'nominal' && !branchCloudFresh && (
            <p role="status" data-branch-unavailable="true" className="text-[10.5px]" style={{ color: C.warn }}>
              This case has not been run yet, so its landing areas are not shown. Click “Run this case”.
            </p>
          )}
          {branchError && (
            <p role="alert" className="text-[10.5px]" style={{ color: C.warn }}>
              {branchError}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span style={{ color: C.muted }}>
              {windModel === 'profile' ? 'Pad anemometer (blends 0–400 m AGL):' : 'Pad anemometer (surface wind):'}
            </span>
            <input
              aria-label="Pad anemometer speed m/s"
              type="number"
              min={0}
              max={15}
              step={0.5}
              placeholder="0–15 m/s"
              value={anemometerSpeedMps}
              onChange={(e) => setAnemometerSpeedMps(e.target.value)}
              className="w-20 rounded px-1.5 py-0.5 text-[11px]"
              style={{ background: C.panel, border: `1px solid ${C.line}`, color: C.fg }}
            />
            <input
              aria-label="Pad anemometer wind from degrees"
              type="number"
              min={0}
              max={359}
              step={5}
              placeholder="from °"
              value={anemometerFromDeg}
              onChange={(e) => setAnemometerFromDeg(e.target.value)}
              className="w-16 rounded px-1.5 py-0.5 text-[11px]"
              style={{ background: C.panel, border: `1px solid ${C.line}`, color: C.fg }}
            />
            <Button small onClick={handleApplyAnemometer}>
              Apply pad wind
            </Button>
          </div>
          {anemometerStatus && (
            <p
              role="status"
              data-anemometer-status={anemometerStatus.tone}
              className="text-[10.5px]"
              style={{ color: anemometerStatus.tone === 'ok' ? C.ok : C.warn }}
            >
              {anemometerStatus.text}
            </p>
          )}
        </div>
      </div>

      {/* Main Map Viewport: Live MapLibre GL 3D or Deterministic Offline Tactical SVG */}
      <div
        className="relative overflow-hidden rounded"
        style={{ background: '#0b1220', border: `1px solid ${C.line}`, minHeight: 320 }}
      >
        {showLiveMapCanvas ? (
          <div ref={mapContainerRef} className="h-[340px] w-full" data-maplibre-canvas="true" />
        ) : (
          <div className="flex flex-col items-center justify-center p-2" data-offline-tactical-map="true">
            <svg viewBox="0 0 320 320" className="h-[310px] w-[310px]" role="img" aria-label="Offline tactical recovery map">
              <rect x={0} y={0} width={320} height={320} fill="#0b1220" />
              {/* Range rings */}
              {[0.25, 0.5, 0.75, 1].map((frac) => (
                <circle
                  key={frac}
                  cx={160}
                  cy={160}
                  r={140 * frac}
                  fill="none"
                  stroke="rgba(148,163,184,0.18)"
                  strokeDasharray="3 3"
                />
              ))}
              {/* FAA SUA polygons */}
              {airspaces.map((sua) => {
                const polys = sua.geometry.type === 'Polygon' ? [sua.geometry.coordinates] : sua.geometry.coordinates;
                const d = polys
                  .flatMap((rings) =>
                    rings.map((ring) => {
                      const cmds = ring.map(([lon, lat], idx) => {
                        const enu = latLonToEnu(pad, lat, lon);
                        const [sx, sy] = toSvg(enu.eastM, enu.northM);
                        return `${idx === 0 ? 'M' : 'L'}${sx.toFixed(1)},${sy.toFixed(1)}`;
                      });
                      return `${cmds.join(' ')} Z`;
                    }),
                  )
                  .join(' ');
                return (
                  <path
                    key={sua.id}
                    d={d}
                    fill="rgba(168,85,247,0.12)"
                    fillRule="evenodd"
                    stroke="#a855f7"
                    strokeWidth={1}
                    strokeDasharray="2 2"
                  />
                );
              })}
              {/* FAA Waiver circle */}
              {waiverRadiusM && waiverRadiusM > 0 && (
                <circle
                  cx={160}
                  cy={160}
                  r={(waiverRadiusM / svgBounds) * 140}
                  fill="rgba(52,211,153,0.06)"
                  stroke="#34d399"
                  strokeWidth={1.2}
                  strokeDasharray="4 2"
                />
              )}
              {/* Keep-out polygons */}
              {keepOuts.map((ko) => (
                <polygon
                  key={ko.id}
                  data-svg-keepout={ko.id}
                  points={ko.ringLonLat
                    .map(([lon, lat]) => {
                      const enu = latLonToEnu(pad, lat, lon);
                      const [sx, sy] = toSvg(enu.eastM, enu.northM);
                      return `${sx.toFixed(1)},${sy.toFixed(1)}`;
                    })
                    .join(' ')}
                  fill="rgba(239,68,68,0.16)"
                  stroke="#ef4444"
                  strokeWidth={1.2}
                />
              ))}
              {/* KDE iso-probability contours with even-odd fillRule so holes stay transparent */}
              {showKde &&
                activeKde?.levels.map((lv) => {
                  const pathD = lv.polygons
                    .filter((poly) => poly.length >= 3)
                    .map((poly) => {
                      const cmds = poly.map((p, i) => {
                        const [sx, sy] = toSvg(p.x, p.y);
                        return `${i === 0 ? 'M' : 'L'}${sx.toFixed(1)},${sy.toFixed(1)}`;
                      });
                      return `${cmds.join(' ')} Z`;
                    })
                    .join(' ');
                  if (!pathD) return null;
                  return (
                    <path
                      key={lv.levelPct}
                      data-svg-kde-level={lv.levelPct}
                      d={pathD}
                      fill={hazardBranch === 'nominal' ? 'rgba(34,211,238,0.12)' : 'rgba(245,158,11,0.14)'}
                      fillRule="evenodd"
                      stroke={hazardBranch === 'nominal' ? '#22d3ee' : '#f59e0b'}
                      strokeWidth={lv.levelPct === 90 ? 1.6 : 0.9}
                    />
                  );
                })}
              {/* Sustainer phase-colored track */}
              {sustainerPoints.length >= 2 && (
                <polyline
                  fill="none"
                  stroke={PHASE_COLORS.main}
                  strokeWidth={2}
                  points={sustainerPoints
                    .map((p) => {
                      const [sx, sy] = toSvg(p.eastM, p.northM);
                      return `${sx.toFixed(1)},${sy.toFixed(1)}`;
                    })
                    .join(' ')}
                />
              )}
              {/* Booster track */}
              {showBooster && boosterPoints.length >= 2 && (
                <polyline
                  fill="none"
                  stroke={PHASE_COLORS.booster_descent}
                  strokeWidth={1.6}
                  strokeDasharray="3 2"
                  points={boosterPoints
                    .map((p) => {
                      const [sx, sy] = toSvg(p.eastM, p.northM);
                      return `${sx.toFixed(1)},${sy.toFixed(1)}`;
                    })
                    .join(' ')}
                />
              )}
              {/* Actual post-flight GPS track */}
              {actualLog?.gpsTrack && actualLog.gpsTrack.enuPoints.length >= 2 && (
                <polyline
                  data-svg-actual-gps="true"
                  fill="none"
                  stroke="#ffffff"
                  strokeWidth={1.5}
                  points={actualLog.gpsTrack.enuPoints
                    .map((p) => {
                      const enu = latLonToEnu(pad, p.latDeg, p.lonDeg);
                      const [sx, sy] = toSvg(enu.eastM, enu.northM);
                      return `${sx.toFixed(1)},${sy.toFixed(1)}`;
                    })
                    .join(' ')}
                />
              )}
              {/* Pad origin */}
              <circle cx={160} cy={160} r={3.5} fill="#f8fafc" />
              {/* Predicted touchdown (only when landed!) */}
              {predictedTouchdownEnu && (() => {
                const [px, py] = toSvg(predictedTouchdownEnu.x, predictedTouchdownEnu.y);
                return <circle cx={px} cy={py} r={4} fill="#38bdf8" />;
              })()}
              {/* Actual post-flight GPS touchdown */}
              {gpsComparison && (() => {
                const [ax, ay] = toSvg(gpsComparison.actualTouchdownEastM, gpsComparison.actualTouchdownNorthM);
                return <circle cx={ax} cy={ay} r={4.5} fill="#fb7185" stroke="#ffffff" strokeWidth={1} />;
              })()}
              <text x={160} y={14} fill="#94a3b8" fontSize={9} textAnchor="middle">
                N · ±{(svgBounds / 1000).toFixed(2)} km
              </text>
            </svg>
          </div>
        )}
      </div>

      {/* Summary Stats, Keep-Out Containment & Post-Flight GPS Overlay */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="space-y-2 rounded p-2.5" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
          <div className="font-medium" style={{ color: C.fg }}>
            Predicted landing{hazardBranch === 'nominal' ? '' : ' (failure case)'}
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Stat label="Landing lat/lon">
              <span className="font-geist-mono text-[11px]" data-predicted-latlon="true">
                {predictedLatLon
                  ? `${predictedLatLon.latDeg.toFixed(4)}, ${predictedLatLon.lonDeg.toFixed(4)}`
                  : 'Unavailable'}
              </span>
            </Stat>
            <Stat label="Predicted drift">
              {predictedTouchdownEnu ? (
                <ValueUnit value={Math.hypot(predictedTouchdownEnu.x, predictedTouchdownEnu.y)} kind="dist" />
              ) : (
                <span className="font-geist-mono text-[11px]" style={{ color: C.dim }}>
                  —
                </span>
              )}
            </Stat>
            <Stat label="90% landing area">
              <span className="font-geist-mono text-[11px]" data-kde-90-area="true">
                {activeKde
                  ? `${((activeKde.levels.find((l) => Math.abs(l.levelPct - 90) < 1e-6)?.areaM2 ?? 0) / 1e6).toFixed(2)} km²`
                  : hazardBranch === 'nominal'
                    ? 'Run Monte Carlo'
                    : 'Run this case'}
              </span>
            </Stat>
          </div>
          {!sustainerAvail.available && (
            <p className="text-[10.5px]" style={{ color: C.dim }}>
              Landing unavailable: {sustainerAvail.reason}
            </p>
          )}
          {keepOutReports.length > 0 && (
            <div className="space-y-1 pt-1 text-[11px]">
              {keepOutReports.map((rep) => (
                <div key={rep.polygonId} className="flex items-center justify-between gap-2">
                  <span style={{ color: C.muted }}>{rep.polygonName}</span>
                  {rep.conditionalFraction === null ? (
                    <span className="font-geist-mono" data-keepout-unavailable="true" style={{ color: C.dim }}>
                      Unavailable (0 samples)
                    </span>
                  ) : (
                    <span className="font-geist-mono" style={{ color: rep.insideCount > 0 ? C.warn : C.ok }}>
                      {rep.insideCount}/{rep.totalCount} ({(rep.conditionalFraction * 100).toFixed(1)}%, 95% CI{' '}
                      {(rep.ci95Low! * 100).toFixed(0)}–{(rep.ci95High! * 100).toFixed(0)}%)
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Post-Flight GPS Log Import */}
        <div className="space-y-2 rounded p-2.5" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: C.fg }}>
              <Upload size={13} /> Post-Flight GPS Replay
            </span>
            <label
              className="cursor-pointer rounded px-2 py-0.5 text-[11px] hover:bg-white/10"
              style={{ border: `1px solid ${C.line}`, color: C.fg }}
            >
              Import GPS log
              <input
                type="file"
                accept=".csv,.txt,.nmea,.log,.kml,.gpx"
                className="hidden"
                aria-label="Import post-flight GPS log"
                onChange={(e) => void handleGpsFileImport(e.target.files?.[0] ?? null)}
              />
            </label>
          </div>
          <p className="text-[11px]" style={{ color: C.dim }}>
            Supports Featherweight Blue Raven / GPS Ground Station, Altus Metrum TeleMetrum / TeleGPS, CATS / EuRoC GPS CSV, KML / GPX tracks, and Eggtimer CSV / NMEA `$GPGGA`.
          </p>
          {logError && (
            <p role="alert" className="text-[11px]" style={{ color: C.warn }}>
              {logError}
            </p>
          )}
          {actualLog && !predictedTouchdownEnu && (
            <p role="status" className="text-[11px]" style={{ color: C.muted }}>
              GPS log loaded ({actualLog.format}). Run a flight to touchdown to compute how far off the prediction was.
            </p>
          )}
          {gpsComparison && (
            <div className="grid grid-cols-3 gap-2 pt-1" data-gps-comparison="true">
              <Stat label="Horizontal miss">
                <ValueUnit value={gpsComparison.horizontalMissM} kind="dist" />
              </Stat>
              <Stat label="Bearing error">
                <span className="font-geist-mono">{gpsComparison.bearingErrorDeg.toFixed(0)}°</span>
              </Stat>
              <Stat label="Inside 90% area?">
                {gpsComparison.insideKde90 === null ? (
                  <span className="font-geist-mono" style={{ color: C.dim }}>
                    No Monte Carlo
                  </span>
                ) : (
                  <span className="font-geist-mono" style={{ color: gpsComparison.insideKde90 ? C.ok : C.warn }}>
                    {gpsComparison.insideKde90 ? 'Yes' : 'No'}
                  </span>
                )}
              </Stat>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
