/**
 * Weather and wind profiles for the launch site.
 *
 * The forecast is fetched for the workspace coordinates, so the panel first
 * says which place those are and whether that is the mission's launch site:
 * never-set placeholder coordinates block the fetch (a Seattle forecast for a
 * Huntsville launch is worse than none), coordinates of a different named
 * place warn, and coordinates Astraea cannot name say so. Times are shown in
 * local time with their zone; the stored source keeps the UTC instants.
 */
import { useMemo, useState } from 'react';
import { fetchWeatherLayers } from '../../io/net';
import { localizeIsoTimestamps } from '../../formats/localTime';
import { isPlaceholderSite, namedSiteAt, namedSiteCalled, PLACEHOLDER_SITE_COORDINATES, type SiteCoordinates } from '../../state/presets';
import { parseWindProfileCsv, toManualWindTable } from '../../sim/windProfile';
import { windAtAltitude, windToENU, type WindLayer } from '../../sim/weather';
import { useProjectStore } from '../../state/project';
import { weatherLayers, weatherSnapshot } from '../../application/weatherSnapshots';
import { consoleActions, useWS } from '../store';
import { C } from '../kit/theme';

/** "34.7304° N, 86.5861° W". */
export function formatCoordinates(site: { latDeg: number; lonDeg: number }): string {
  const lat = `${Math.abs(site.latDeg).toFixed(4)}° ${site.latDeg >= 0 ? 'N' : 'S'}`;
  const lon = `${Math.abs(site.lonDeg).toFixed(4)}° ${site.lonDeg >= 0 ? 'E' : 'W'}`;
  return `${lat}, ${lon}`;
}

/** Great-circle distance, km (spherical Earth, mean radius 6371 km); for "how far off", not navigation. */
function distanceKm(a: { latDeg: number; lonDeg: number }, b: { latDeg: number; lonDeg: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.latDeg - a.latDeg) * rad, dLon = (b.lonDeg - a.lonDeg) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latDeg * rad) * Math.cos(b.latDeg * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface WeatherPlace {
  tone: 'ok' | 'warn' | 'info';
  text: string;
  /** Known coordinates for the mission's site label, offered when they differ from the current ones. */
  suggestion: SiteCoordinates | null;
  /** Why fetching now would ask about the wrong place; null when fetching is fine. */
  blockFetch: string | null;
}

/** Which place the weather coordinates are, measured against the mission's site label. */
export function weatherPlace(site: { latDeg: number; lonDeg: number }, missionSite: string): WeatherPlace {
  const label = missionSite.trim();
  const hasLabel = label.length > 0 && label !== 'Unspecified site';
  const known = hasLabel ? namedSiteCalled(label) : null;
  const where = formatCoordinates(site);
  if (isPlaceholderSite(site)) {
    return {
      tone: 'warn',
      text: `Coordinates never set: ${where} is Astraea’s placeholder (${PLACEHOLDER_SITE_COORDINATES.label}), not ${hasLabel ? `your launch site, “${label}”` : 'your launch site'}. Enter the site’s latitude and longitude${known ? `, or use ${known.label}’s` : ''}.`,
      suggestion: known,
      blockFetch: 'Set the launch site’s coordinates first: these are a placeholder.',
    };
  }
  const named = namedSiteAt(site);
  if (named && (!hasLabel || known?.label === named.label)) {
    return { tone: hasLabel ? 'ok' : 'info', text: `Weather for ${named.label} (${where})${hasLabel ? ', the mission’s launch site' : ''}.`, suggestion: null, blockFetch: null };
  }
  if (named) {
    return {
      tone: 'warn',
      text: `These coordinates are ${named.label} (${where}), but the mission’s site is “${label}”. Update one of them so the forecast is for where you launch.`,
      suggestion: known,
      blockFetch: null,
    };
  }
  if (known) {
    return {
      tone: 'warn',
      text: `Weather for ${where}, about ${Math.round(distanceKm(site, known)).toLocaleString('en-US')} km from ${known.label}, the mission’s site. Check these are your launch field’s coordinates.`,
      suggestion: known,
      blockFetch: null,
    };
  }
  return {
    tone: 'info',
    text: `Weather for ${where}. Astraea can’t name this place, so check it is ${hasLabel ? `“${label}”` : 'your launch site'}.`,
    suggestion: null,
    blockFetch: null,
  };
}

const PLACE_COLOR: Record<WeatherPlace['tone'], string> = { ok: C.ok, warn: C.warn, info: C.muted };

export function WeatherPanel() {
  const s = useWS();
  const site = useProjectStore((state) => state.project.workspace.site);
  const missionSite = useProjectStore((state) => state.mission.site);
  const place = weatherPlace(site, missionSite);
  // Profiles live in the project as weather snapshots, so they persist with it.
  const project = useProjectStore((state) => state.project);
  const windModel = project.workspace.windModel;
  const manual = useMemo(() => weatherLayers(project, 'manual'), [project]);
  const forecast = useMemo(() => weatherLayers(project, 'forecast'), [project]);
  const forecastSource = weatherSnapshot(project, 'forecast')?.source ?? null;
  const setManual = (layers: WindLayer[], label = 'Edit wind table') =>
    consoleActions.setWeatherProfile('manual', layers, 'manual', label);
  const setForecast = (layers: WindLayer[], source = 'open-meteo') =>
    consoleActions.setWeatherProfile('forecast', layers, source, layers.length ? 'Fetch sounding' : 'Use manual table');
  const [csv, setCsv] = useState('');
  const [probe, setProbe] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);
  const layers = forecast.length ? forecast : manual;
  const wind = useMemo(() => { try { return layers.length ? windAtAltitude(layers, probe) : null; } catch { return null; } }, [layers, probe]);
  const enu = wind ? windToENU(wind.speedMs, wind.directionFromDeg) : null;
  return <section className="space-y-3 p-4 text-[12px]">
    <h3>Weather and wind profile</h3>
    <p style={{ color: C.muted }}>
      {windModel === 'profile'
        ? 'Runs fly this profile at every altitude (the forecast sounding when saved, otherwise the manual table). Altitudes are metres above sea level.'
        : 'Runs fly the surface wind with a power-law shear. Turn on “Fly this profile in runs” to fly the layers below in the 6-DOF and Monte Carlo.'}
    </p>
    <label className="flex items-center gap-2"><input type="checkbox" aria-label="Fly this profile in runs" checked={windModel === 'profile'} onChange={(e) => consoleActions.setWindModel(e.target.checked ? 'profile' : undefined, e.target.checked ? 'Fly the saved wind profile' : 'Fly the surface wind')} />Fly this profile in runs</label>
    <div role="status" data-weather-place={place.tone} className="flex flex-wrap items-center gap-2" style={{ color: PLACE_COLOR[place.tone] }}>
      <span>{place.text}</span>
      {place.suggestion && <button className="rounded border px-2 py-0.5" style={{ color: C.fg }} onClick={() => {
        const target = place.suggestion!;
        consoleActions.setWorkspace({ site: { ...site, latDeg: target.latDeg, lonDeg: target.lonDeg } }, `Weather location: ${target.label}`);
        setStatus(`Weather location set to ${target.label} (${formatCoordinates(target)}), the place itself rather than a specific field. Undo reverts it.`);
      }}>Use {place.suggestion.label} ({formatCoordinates(place.suggestion)})</button>}
    </div>
    <div className="flex flex-wrap gap-3">{(['latDeg', 'lonDeg'] as const).map((field) => <label key={field}>{field === 'latDeg' ? 'Latitude' : 'Longitude'}<input aria-label={field === 'latDeg' ? 'Weather latitude' : 'Weather longitude'} type="number" step="any" value={site[field]} onChange={(e) => {
      if (e.target.value.trim() === '' || !Number.isFinite(e.target.valueAsNumber)) return;
      consoleActions.setWorkspace({ site: { ...site, [field]: e.target.valueAsNumber } }, 'Weather location');
    }} className="ml-2 rounded p-1" style={{ background: C.sunken, border: `1px solid ${C.line}` }} /></label>)}
      <label>Launch time (UTC)<input aria-label="Weather launch time" type="datetime-local" value={site.launchTimeISO?.slice(0, 16) ?? ''} onChange={(e) => consoleActions.setWorkspace({ site: { ...site, launchTimeISO: e.target.value ? `${e.target.value}:00Z` : null } }, 'Weather launch time')} className="ml-2 rounded p-1" style={{ background: C.sunken }} /></label>
      <button disabled={loading || place.blockFetch !== null} title={place.blockFetch ?? undefined} className="rounded border px-3 py-1" onClick={async () => {
        setLoading(true); setError(null);
        try {
          if (!site.launchTimeISO) throw new Error('Enter a launch time before fetching a forecast.');
          const result = await fetchWeatherLayers(site.latDeg, site.lonDeg, site.launchTimeISO);
          const activeSite = useProjectStore.getState().project.workspace.site;
          if (activeSite.latDeg !== site.latDeg || activeSite.lonDeg !== site.lonDeg || activeSite.launchTimeISO !== site.launchTimeISO) {
            throw new Error('Launch location or time changed; fetch the forecast again.');
          }
          const at = namedSiteAt(site)?.label ?? formatCoordinates(site);
          setForecast(result.layers, `${result.source} · at ${site.latDeg}, ${site.lonDeg} · valid ${result.forecastHourISO} · fetched ${result.fetchedAt}`);
          setStatus(localizeIsoTimestamps(`${result.layers.length} forecast layers for ${at} · nearest launch hour ${result.forecastHourISO} · ${result.source} · fetched ${result.fetchedAt}`));
        } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
        finally { setLoading(false); }
      }}>{loading ? 'Fetching…' : 'Fetch sounding'}</button>
      {forecast.length > 0 && <><span style={{ color: C.muted }}>Saved sounding: {forecast.length} layers{forecastSource ? ` · ${localizeIsoTimestamps(forecastSource)}` : ''}</span><button onClick={() => setForecast([])}>Use manual table</button></>}
    </div>
    <label className="block">Wind CSV (altitude, speed, direction from)<textarea aria-label="Wind profile CSV" value={csv} onChange={(e) => setCsv(e.target.value)} className="mt-1 block h-20 w-full rounded p-2 font-geist-mono" style={{ background: C.sunken }} /></label>
    <input aria-label="Import wind profile CSV" type="file" accept=".csv" onChange={async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try { const text = await file.text(); const parsed = toManualWindTable(parseWindProfileCsv(text)); setManual(parsed.layers, `Import ${file.name}`); setCsv(text); setError(null); setStatus(`Imported ${parsed.layers.length} manual layers from ${file.name}`); }
      catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    }} />
    <button className="rounded border px-3 py-1" onClick={() => {
      try { const parsed = toManualWindTable(parseWindProfileCsv(csv)); setManual(parsed.layers, 'Import wind CSV'); setError(null); setStatus(`Imported ${parsed.layers.length} manual layers`); }
      catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    }}>Import wind table</button>
    <button className="ml-3 rounded border px-3 py-1" onClick={() => setManual([...manual, { altitudeM: (manual[manual.length - 1]?.altitudeM ?? -100) + 100, speedMs: 0, directionFromDeg: 0, tempC: 15, pressureHpa: 1013.25 }], 'Add wind layer')}>Add wind layer</button>
    <div className="space-y-1">{manual.map((layer, i) => <div key={i} className="flex flex-wrap gap-2">{(['altitudeM', 'speedMs', 'directionFromDeg'] as const).map((field) => <label key={field}>{field}<input type="number" aria-label={`Wind layer ${i + 1} ${field}`} value={layer[field]} onChange={(e) => {
      if (!Number.isFinite(e.target.valueAsNumber) || e.target.valueAsNumber < 0) return;
      setManual(manual.map((row, j) => i === j ? { ...row, [field]: e.target.valueAsNumber } : row));
    }} className="ml-1 w-24 rounded p-1" style={{ background: C.sunken }} /></label>)}<button onClick={() => setManual(manual.filter((_, j) => i !== j), 'Remove wind layer')}>Remove layer {i + 1}</button></div>)}</div>
    <label>Probe altitude (m MSL)<input aria-label="Wind probe altitude" type="number" value={probe} onChange={(e) => { if (Number.isFinite(e.target.valueAsNumber)) setProbe(e.target.valueAsNumber); }} className="ml-2 rounded p-1" style={{ background: C.sunken }} /></label>
    {wind && enu && <p>Wind {wind.speedMs.toFixed(2)} m/s from {wind.directionFromDeg.toFixed(1)}° · East {enu.east.toFixed(2)}, North {enu.north.toFixed(2)} m/s · {forecast.length ? 'forecast takes precedence' : 'manual'}</p>}
    {layers.length > 0 && <button className="rounded border px-3 py-2" onClick={() => {
      const surface = windAtAltitude(layers, s.design.vehicle.launchSite?.altitudeM ?? 0);
      s.setOptions({ windSpeedSurface: surface.speedMs, windAzimuthDeg: surface.directionFromDeg }, 'Use surface weather');
    }}>Apply profile surface wind to runs</button>}
    {status && <p role="status">{status}</p>}{error && <p role="alert" style={{ color: C.bad }}>{error}</p>}
  </section>;
}
