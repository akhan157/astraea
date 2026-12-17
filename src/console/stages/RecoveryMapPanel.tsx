/**
 * Wave 3a (Gate 1a) — Offline-Ready 3D Terrain Recovery Map & Post-Flight GPS Replay.
 *
 * Strictly labeled `Engineering model` (both nominal recovery map and conditional
 * off-nominal hazard envelopes) until prospective multi-site Gate 0 confirmation
 * passes `n >= 20`. Never fetches `tile.openstreetmap.org`; online basemaps/DEM
 * require explicit opt-in so offline desert launches and privacy defaults stay intact.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Compass, Download, Layers, MapPin, ShieldAlert, Upload, WifiOff } from 'lucide-react';
import { C } from '../kit/theme';
import { Button } from '../kit/Fields';
import { ProvenancePill } from '../kit/ProvenancePill';
import { PanelHeader, Stat } from '../kit/Table';
import { ValueUnit } from '../kit/Value';
import { consoleActions, useWS } from '../store';
import { useProjectStore } from '../../state/project';
import { computeKdeContours } from '../../sim/kdeContours';
import type { HazardBranchKind } from '../../sim/monteCarlo';
import { parseFlightComputerLog, type ParsedFlightLog } from '../../io/flightLogs';
import {
  buildLocalSyntheticDemPatch,
  buildMapLibreStyle,
  DEFAULT_PMTILES_SITE_BUDGET_MB,
  IMAGERY_SOURCES,
  OfflineSiteCacheManager,
  sampleDemPatchAslM,
  selectDefaultImagerySource,
  type ImagerySourceId,
  type OfflineLaunchSitePack,
} from '../../recovery/map/terrainSources';
import {
  buildAppleMapsWalkoutUrl,
  buildGoogleMapsWalkoutUrl,
  buildKdeContoursGeoJson,
  buildTrajectoryPhaseGeoJson,
  buildWaiverCircleGeoJson,
  comparePredictedVsActualGps,
  enuToLatLon,
  evaluateGeoPolygonContainment,
  exportRecoveryGpx,
  exportRecoveryKml,
  PHASE_COLORS,
  RECOVERY_MAP_DISCLAIMER,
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

function downloadText(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function RecoveryMapPanel() {
  const s = useWS();
  const site = useProjectStore((st) => st.project.workspace.site);
  const waiverRadiusM = useProjectStore((st) => st.project.workspace.waiverRadiusM);
  const run = s.committed?.run;
  const mc = s.mc?.partial;
  const mcLandings = useMemo(
    () => mc?.eligibleEndpoints?.map((entry) => entry.point) ?? mc?.landings ?? [],
    [mc],
  );

  const pad: GeoPadOrigin = useMemo(
    () => ({
      latDeg: site.latDeg,
      lonDeg: site.lonDeg,
      elevationAslM: site.altitudeASLM,
      name: s.design.vehicle.name || 'Launch Pad',
    }),
    [site.latDeg, site.lonDeg, site.altitudeASLM, s.design.vehicle.name],
  );

  const [imagerySource, setImagerySource] = useState<ImagerySourceId>(() =>
    selectDefaultImagerySource(site.latDeg, site.lonDeg),
  );
  const [enableTerrain3d, setEnableTerrain3d] = useState(true);
  const [liveMapConsent, setLiveMapConsent] = useState(false);
  const [mapLoadError, setMapLoadError] = useState<string | null>(null);
  const [showBooster, setShowBooster] = useState(true);
  const [showKde, setShowKde] = useState(true);
  const [hazardBranch, setHazardBranch] = useState<HazardBranchKind>('nominal');
  const [keepOuts, setKeepOuts] = useState<GeoKeepOutPolygon[]>([]);
  const [actualLog, setActualLog] = useState<ParsedFlightLog | null>(null);
  const [logError, setLogError] = useState<string | null>(null);
  const [anemometerSpeedMps, setAnemometerSpeedMps] = useState<string>('');
  const [anemometerFromDeg, setAnemometerFromDeg] = useState<string>('');

  const cacheManager = useMemo(() => new OfflineSiteCacheManager(undefined, DEFAULT_PMTILES_SITE_BUDGET_MB), []);
  const siteCacheKey = `pad_${pad.latDeg.toFixed(3)}_${pad.lonDeg.toFixed(3)}`;
  const [cachedPack, setCachedPack] = useState<OfflineLaunchSitePack | null>(() =>
    cacheManager.loadSitePack(siteCacheKey),
  );
  const [cacheNotice, setCacheNotice] = useState<string | null>(null);

  useEffect(() => {
    setCachedPack(cacheManager.loadSitePack(siteCacheKey));
  }, [cacheManager, siteCacheKey]);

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

  const predictedTouchdownEnu = useMemo(() => {
    if (sustainerPoints.length > 0) {
      const last = sustainerPoints[sustainerPoints.length - 1];
      return { x: last.eastM, y: last.northM };
    }
    if (mc?.mean) return { x: mc.mean.x, y: mc.mean.y };
    return { x: 0, y: 0 };
  }, [sustainerPoints, mc?.mean]);

  const boosterTouchdownEnu = useMemo(() => {
    const b = run?.boosterTrajectory;
    return b ? { x: b.landingPosition.x, y: b.landingPosition.y } : undefined;
  }, [run?.boosterTrajectory]);

  const kde = useMemo(() => {
    if (mcLandings.length < 5) return undefined;
    try {
      return computeKdeContours(
        mcLandings.map((p) => ({ x: p.x, y: p.y })),
        { gridResolution: 48 },
      );
    } catch {
      return undefined;
    }
  }, [mcLandings]);

  const gpsComparison = useMemo(() => {
    if (!actualLog) return null;
    const apogeeVal = typeof run?.summary.apogee.value === 'number' ? run.summary.apogee.value : null;
    return comparePredictedVsActualGps(pad, predictedTouchdownEnu, apogeeVal, actualLog, kde);
  }, [actualLog, pad, predictedTouchdownEnu, run?.summary.apogee.value, kde]);

  const keepOutReports = useMemo(() => {
    const pts = mcLandings.map((p) => ({ x: p.x, y: p.y }));
    return keepOuts.map((ko) => evaluateGeoPolygonContainment(pad, ko, pts));
  }, [keepOuts, pad, mcLandings]);

  const predictedLatLon = useMemo(
    () => enuToLatLon(pad, predictedTouchdownEnu.x, predictedTouchdownEnu.y),
    [pad, predictedTouchdownEnu.x, predictedTouchdownEnu.y],
  );

  // Optional lazy-loaded MapLibre GL JS 3D terrain canvas (only activated on explicit user consent).
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!liveMapConsent || !mapContainerRef.current) return;
    let disposed = false;
    let mapInstance: { remove(): void } | null = null;

    (async () => {
      try {
        const [maplibregl, pmtiles] = await Promise.all([
          import('maplibre-gl'),
          import('pmtiles'),
        ]);
        if (disposed || !mapContainerRef.current) return;
        const protocol = new pmtiles.Protocol();
        try {
          maplibregl.addProtocol('pmtiles', protocol.tile);
        } catch {
          // Protocol may already be registered in this session.
        }
        const style = buildMapLibreStyle({ imagerySource, enableTerrain3d });
        const map = new maplibregl.Map({
          container: mapContainerRef.current,
          style: style as unknown as ConstructorParameters<typeof maplibregl.Map>[0]['style'],
          center: [pad.lonDeg, pad.latDeg],
          zoom: 12.5,
          pitch: enableTerrain3d ? 52 : 0,
          bearing: 0,
        });
        mapInstance = map;
        map.on('load', () => {
          if (disposed) return;
          const trajGeo = buildTrajectoryPhaseGeoJson(
            pad,
            sustainerPoints,
            showBooster ? boosterPoints : undefined,
          );
          map.addSource('astraea-trajectory', { type: 'geojson', data: trajGeo });
          map.addLayer({
            id: 'astraea-trajectory-line',
            type: 'line',
            source: 'astraea-trajectory',
            paint: { 'line-color': ['get', 'color'], 'line-width': 3 },
          });
          if (showKde && kde) {
            const kdeGeo = buildKdeContoursGeoJson(pad, kde, hazardBranch);
            map.addSource('astraea-kde', { type: 'geojson', data: kdeGeo });
            map.addLayer({
              id: 'astraea-kde-fill',
              type: 'fill',
              source: 'astraea-kde',
              paint: {
                'fill-color': hazardBranch === 'nominal' ? '#22d3ee' : '#f59e0b',
                'fill-opacity': 0.16,
              },
            });
            map.addLayer({
              id: 'astraea-kde-outline',
              type: 'line',
              source: 'astraea-kde',
              paint: {
                'line-color': hazardBranch === 'nominal' ? '#22d3ee' : '#f59e0b',
                'line-width': 1.5,
              },
            });
          }
          if (waiverRadiusM && waiverRadiusM > 0) {
            map.addSource('astraea-waiver', {
              type: 'geojson',
              data: buildWaiverCircleGeoJson(pad, waiverRadiusM),
            });
            map.addLayer({
              id: 'astraea-waiver-line',
              type: 'line',
              source: 'astraea-waiver',
              paint: { 'line-color': '#34d399', 'line-dasharray': [3, 2], 'line-width': 1.5 },
            });
          }
        });
        setMapLoadError(null);
      } catch (err) {
        if (!disposed) {
          setMapLoadError(err instanceof Error ? err.message : String(err));
        }
      }
    })();

    return () => {
      disposed = true;
      mapInstance?.remove();
    };
  }, [
    liveMapConsent,
    imagerySource,
    enableTerrain3d,
    pad,
    sustainerPoints,
    boosterPoints,
    showBooster,
    showKde,
    kde,
    hazardBranch,
    waiverRadiusM,
  ]);

  const handleCacheSiteOffline = () => {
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
      imagerySource: 'offline-pmtiles',
      demPatch,
      totalBytes: 0,
    };
    const check = cacheManager.saveSitePack(pack);
    if (!check.ok) {
      setCacheNotice(check.reason ?? 'Unable to save offline launch-site pack.');
      return;
    }
    const loaded = cacheManager.loadSitePack(siteCacheKey);
    setCachedPack(loaded);
    setCacheNotice(
      `Cached offline site pack (${((loaded?.totalBytes ?? check.requestedBytes) / 1024).toFixed(1)} KB of ${DEFAULT_PMTILES_SITE_BUDGET_MB} MB budget). Airplane-mode ready.`,
    );
  };

  const handleAddSampleKeepOut = () => {
    // Adds a 300 m × 300 m keep-out box centered 500 m east of the pad for quick range-safety screening.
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

  const handleApplyAnemometer = () => {
    const spd = Number(anemometerSpeedMps);
    const deg = Number(anemometerFromDeg);
    if (!Number.isFinite(spd) || spd < 0 || spd > 25) return;
    const patch: { windSpeedSurface: number; windAzimuthDeg?: number } = { windSpeedSurface: spd };
    if (Number.isFinite(deg)) {
      patch.windAzimuthDeg = ((deg % 360) + 360) % 360;
    }
    consoleActions.setOptions(patch, 'Pad handheld anemometer override');
  };

  const exportInput = {
    missionName: pad.name ?? 'Astraea Flight',
    pad,
    sustainerPoints,
    boosterPoints: showBooster ? boosterPoints : undefined,
    predictedTouchdownEnu,
    boosterTouchdownEnu: showBooster ? boosterTouchdownEnu : undefined,
    kde: showKde ? kde : undefined,
    waiverRadiusM,
    keepOuts,
    actualLog,
  };

  // Compute deterministic tactical SVG bounds so offline & headless views always render cleanly.
  const svgBounds = useMemo(() => {
    let maxR = Math.max(400, waiverRadiusM ?? 0, Math.hypot(predictedTouchdownEnu.x, predictedTouchdownEnu.y) * 1.25);
    if (boosterTouchdownEnu) {
      maxR = Math.max(maxR, Math.hypot(boosterTouchdownEnu.x, boosterTouchdownEnu.y) * 1.2);
    }
    if (kde) {
      for (const lv of kde.levels) {
        for (const poly of lv.polygons) {
          for (const p of poly) {
            maxR = Math.max(maxR, Math.hypot(p.x, p.y) * 1.1);
          }
        }
      }
    }
    if (gpsComparison) {
      maxR = Math.max(
        maxR,
        Math.hypot(gpsComparison.actualTouchdownEastM, gpsComparison.actualTouchdownNorthM) * 1.2,
      );
    }
    return maxR;
  }, [waiverRadiusM, predictedTouchdownEnu, boosterTouchdownEnu, kde, gpsComparison]);

  const toSvg = (eastM: number, northM: number): [number, number] => {
    const scale = 140 / svgBounds;
    return [160 + eastM * scale, 160 - northM * scale];
  };

  const googleMapsUrl = buildGoogleMapsWalkoutUrl(predictedLatLon.latDeg, predictedLatLon.lonDeg);
  const appleMapsUrl = buildAppleMapsWalkoutUrl(predictedLatLon.latDeg, predictedLatLon.lonDeg, 'Predicted Landing');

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
              onClick={() => downloadText('astraea-recovery.gpx', exportRecoveryGpx(exportInput), 'application/gpx+xml')}
            >
              <Download size={12} className="mr-1 inline" />
              GPX
            </Button>
            <Button
              small
              onClick={() =>
                downloadText('astraea-recovery.kml', exportRecoveryKml(exportInput), 'application/vnd.google-earth.kml+xml')
              }
            >
              <Download size={12} className="mr-1 inline" />
              KML
            </Button>
            <a
              href={googleMapsUrl}
              target="_blank"
              rel="noreferrer"
              className="rounded px-2 py-1 text-[11px] hover:bg-white/10"
              style={{ border: `1px solid ${C.line}`, color: C.fg }}
            >
              <Compass size={11} className="mr-1 inline" />
              Google Maps
            </a>
            <a
              href={appleMapsUrl}
              target="_blank"
              rel="noreferrer"
              className="rounded px-2 py-1 text-[11px] hover:bg-white/10"
              style={{ border: `1px solid ${C.line}`, color: C.fg }}
            >
              <MapPin size={11} className="mr-1 inline" />
              Apple Maps
            </a>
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

      {/* Layer & Basemap Controls */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="space-y-2 rounded p-2.5" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: C.fg }}>
              <Layers size={13} /> Map & Offline Desert Cache
            </span>
            <select
              aria-label="Recovery map basemap source"
              value={imagerySource}
              onChange={(e) => setImagerySource(e.target.value as ImagerySourceId)}
              className="rounded px-2 py-1 text-[11px]"
              style={{ background: C.panel, border: `1px solid ${C.line}`, color: C.fg }}
            >
              {Object.values(IMAGERY_SOURCES).map((src) => (
                <option key={src.id} value={src.id}>
                  {src.label} ({src.region})
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <label className="inline-flex items-center gap-1">
              <input
                type="checkbox"
                checked={enableTerrain3d}
                onChange={(e) => setEnableTerrain3d(e.target.checked)}
              />
              3D DEM Terrain
            </label>
            <label className="inline-flex items-center gap-1">
              <input type="checkbox" checked={showKde} onChange={(e) => setShowKde(e.target.checked)} />
              KDE 50/85/90/99%
            </label>
            <label className="inline-flex items-center gap-1">
              <input
                type="checkbox"
                checked={showBooster}
                onChange={(e) => setShowBooster(e.target.checked)}
              />
              Booster Track
            </label>
            <Button small onClick={() => setLiveMapConsent((v) => !v)}>
              {liveMapConsent ? 'Switch to offline tactical view' : 'Load live 3D MapLibre tiles'}
            </Button>
            <Button small onClick={handleCacheSiteOffline}>
              <WifiOff size={11} className="mr-1 inline" />
              Cache site offline ({DEFAULT_PMTILES_SITE_BUDGET_MB} MB max)
            </Button>
          </div>
          {cachedPack && (
            <p className="text-[10.5px]" data-offline-pack-ready="true" style={{ color: C.ok }}>
              Offline site pack ready · {cachedPack.radiusKm} km radius · {(cachedPack.totalBytes / 1024).toFixed(1)} KB
              cached at {cachedPack.cachedAtUTC.slice(0, 16).replace('T', ' ')} UTC.
            </p>
          )}
          {cacheNotice && (
            <p role="status" className="text-[10.5px]" style={{ color: C.muted }}>
              {cacheNotice}
            </p>
          )}
          {mapLoadError && (
            <p role="status" className="text-[10.5px]" style={{ color: C.warn }}>
              Live MapLibre tiles unavailable ({mapLoadError}); showing offline tactical canvas.
            </p>
          )}
          <p className="text-[10px]" style={{ color: C.dim }}>
            {IMAGERY_SOURCES[imagerySource].attribution} · Zero OSM volunteer tile prefetching.
          </p>
        </div>

        {/* Conditional Hazard Branch & Pad Anemometer */}
        <div className="space-y-2 rounded p-2.5" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: C.fg }}>
              <ShieldAlert size={13} /> Conditional Hazard Layer
            </span>
            <ProvenancePill tier="engineering-model" />
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <select
              aria-label="Hazard envelope branch"
              value={hazardBranch}
              onChange={(e) => setHazardBranch(e.target.value as HazardBranchKind)}
              className="rounded px-2 py-1 text-[11px]"
              style={{ background: C.panel, border: `1px solid ${C.line}`, color: C.fg }}
            >
              <option value="nominal">Nominal recovery</option>
              <option value="drogue-only">Conditional off-nominal: Drogue-only</option>
              <option value="ballistic">Conditional off-nominal: Ballistic</option>
              <option value="stage2-no-light">Conditional off-nominal: Stage-2 No-Light</option>
            </select>
            <Button small onClick={handleAddSampleKeepOut}>
              Add keep-out zone
            </Button>
            {keepOuts.length > 0 && (
              <Button small onClick={() => setKeepOuts([])}>
                Clear zones
              </Button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span style={{ color: C.muted }}>Pad anemometer:</span>
            <input
              aria-label="Pad anemometer speed m/s"
              type="number"
              min={0}
              max={25}
              step={0.5}
              placeholder="m/s"
              value={anemometerSpeedMps}
              onChange={(e) => setAnemometerSpeedMps(e.target.value)}
              className="w-16 rounded px-1.5 py-0.5 text-[11px]"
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
        </div>
      </div>

      {/* Main Map Viewport: Live MapLibre GL 3D or Deterministic Offline Tactical SVG */}
      <div
        className="relative overflow-hidden rounded"
        style={{ background: '#0b1220', border: `1px solid ${C.line}`, minHeight: 320 }}
      >
        {liveMapConsent ? (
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
              {/* KDE iso-probability contours */}
              {showKde &&
                kde?.levels.map((lv) =>
                  lv.polygons.map((poly, idx) => (
                    <polygon
                      key={`${lv.levelPct}-${idx}`}
                      points={poly
                        .map((p) => {
                          const [sx, sy] = toSvg(p.x, p.y);
                          return `${sx.toFixed(1)},${sy.toFixed(1)}`;
                        })
                        .join(' ')}
                      fill={hazardBranch === 'nominal' ? 'rgba(34,211,238,0.12)' : 'rgba(245,158,11,0.14)'}
                      stroke={hazardBranch === 'nominal' ? '#22d3ee' : '#f59e0b'}
                      strokeWidth={lv.levelPct === 90 ? 1.6 : 0.9}
                    />
                  )),
                )}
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
              {/* Pad origin */}
              <circle cx={160} cy={160} r={3.5} fill="#f8fafc" />
              {/* Predicted touchdown */}
              {(() => {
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
            Predicted Landing & Contour Summary
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Stat label="Sustainer lat/lon">
              <span className="font-geist-mono text-[11px]">
                {predictedLatLon.latDeg.toFixed(4)}, {predictedLatLon.lonDeg.toFixed(4)}
              </span>
            </Stat>
            <Stat label="Predicted drift">
              <ValueUnit value={Math.hypot(predictedTouchdownEnu.x, predictedTouchdownEnu.y)} kind="dist" />
            </Stat>
            <Stat label="KDE 90% area">
              <span className="font-geist-mono text-[11px]">
                {kde
                  ? `${((kde.levels.find((l) => Math.abs(l.levelPct - 90) < 1e-6)?.areaM2 ?? 0) / 1e6).toFixed(2)} km²`
                  : 'Run MC'}
              </span>
            </Stat>
          </div>
          {keepOutReports.length > 0 && (
            <div className="space-y-1 pt-1 text-[11px]">
              {keepOutReports.map((rep) => (
                <div key={rep.polygonId} className="flex items-center justify-between gap-2">
                  <span style={{ color: C.muted }}>{rep.polygonName}</span>
                  <span className="font-geist-mono" style={{ color: rep.insideCount > 0 ? C.warn : C.ok }}>
                    {rep.insideCount}/{rep.totalCount} ({(rep.conditionalFraction * 100).toFixed(1)}%)
                  </span>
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
                accept=".csv,.txt,.nmea,.log"
                className="hidden"
                aria-label="Import post-flight GPS log"
                onChange={(e) => void handleGpsFileImport(e.target.files?.[0] ?? null)}
              />
            </label>
          </div>
          <p className="text-[11px]" style={{ color: C.dim }}>
            Supports Featherweight Blue Raven / GPS, Altus Metrum TeleMetrum / TeleGPS, and Eggtimer CSV / NMEA `$GPGGA`.
          </p>
          {logError && (
            <p role="alert" className="text-[11px]" style={{ color: C.warn }}>
              {logError}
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
              <Stat label="KDE 90% capture">
                <span className="font-geist-mono" style={{ color: gpsComparison.insideKde90 ? C.ok : C.warn }}>
                  {gpsComparison.insideKde90 ? 'INSIDE' : 'OUTSIDE'}
                </span>
              </Stat>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
