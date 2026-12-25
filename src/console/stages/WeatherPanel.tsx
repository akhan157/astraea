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
import { isPlaceholderSite, namedSiteAt, namedSiteCalled, type SiteCoordinates } from '../../state/presets';
import { parseWindProfileCsv, toManualWindTable } from '../../sim/windProfile';
import { windAtAltitude, windToENU, type WindLayer } from '../../sim/weather';
import { useProjectStore } from '../../state/project';
import { weatherLayers, weatherSnapshot } from '../../application/weatherSnapshots';
import { consoleActions, useWS } from '../store';
import { C } from '../kit/theme';
import { PlaceFinder } from './PlaceFinder';
import { Checkbox } from '../kit/Controls';
import { Button } from '../kit/Fields';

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
      text: `The launch site’s location isn’t set yet${hasLabel ? `: “${label}” is only a name` : ''}. Find the nearest town, or enter the latitude and longitude${known ? `, or use ${known.label}’s` : ''}.`,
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
    text: hasLabel
      ? `Weather for ${where}, set as ${label}. If your field is outside town, enter its own latitude and longitude.`
      : `Weather for ${where}. Check this is your launch site.`,
    suggestion: null,
    blockFetch: null,
  };
}

const PLACE_COLOR: Record<WeatherPlace['tone'], string> = { ok: C.ok, warn: C.warn, info: C.muted };

const LAYER_FIELDS: ReadonlyArray<{ field: 'altitudeM' | 'speedMs' | 'directionFromDeg'; label: string }> = [
  { field: 'altitudeM', label: 'Altitude (m MSL)' },
  { field: 'speedMs', label: 'Speed (m/s)' },
  { field: 'directionFromDeg', label: 'From (°)' },
];

const INPUT_STYLE = { background: C.sunken, border: `1px solid ${C.lineStrong}`, color: C.fg };

function WindProfileSparkline({ layers, probeAltitudeM }: { layers: WindLayer[]; probeAltitudeM: number }) {
  const sorted = useMemo(() => [...layers].sort((a, b) => a.altitudeM - b.altitudeM), [layers]);
  if (sorted.length < 2) return null;
  const W = 320, H = 92, PL = 42, PR = 12, PT = 14, PB = 20;
  const altMin = sorted[0].altitudeM;
  const altMax = Math.max(altMin + 1, sorted[sorted.length - 1].altitudeM);
  const spdMax = Math.max(1, ...sorted.map((l) => l.speedMs));
  const sx = (alt: number) => PL + ((alt - altMin) / (altMax - altMin)) * (W - PL - PR);
  const sy = (spd: number) => H - PB - (spd / spdMax) * (H - PT - PB);
  const path = sorted.map((l, i) => `${i ? 'L' : 'M'}${sx(l.altitudeM).toFixed(1)} ${sy(l.speedMs).toFixed(1)}`).join('');
  const area = `${path} L${sx(sorted[sorted.length - 1].altitudeM).toFixed(1)} ${(H - PB).toFixed(1)} L${sx(sorted[0].altitudeM).toFixed(1)} ${(H - PB).toFixed(1)} Z`;
  const probeInRange = probeAltitudeM >= altMin && probeAltitudeM <= altMax;
  return (
    <div className="rounded-md p-2" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
      <div className="mb-1 flex items-center justify-between text-[10.5px]" style={{ color: C.dim }}>
        <span>Wind speed vs altitude</span>
        <span className="font-geist-mono">Peak {spdMax.toFixed(1)} m/s · {sorted.length} layers</span>
      </div>
      <svg width="100%" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Wind speed versus altitude profile" data-wind-sparkline>
        <line x1={PL} y1={H - PB} x2={W - PR} y2={H - PB} stroke={C.line} />
        <line x1={PL} y1={PT} x2={PL} y2={H - PB} stroke={C.line} />
        <text x={PL - 5} y={PT + 3} textAnchor="end" fill={C.dim} fontSize={8}>{spdMax.toFixed(1)} m/s</text>
        <text x={PL - 5} y={H - PB} textAnchor="end" fill={C.dim} fontSize={8}>0</text>
        <text x={PL} y={H - 5} fill={C.dim} fontSize={8}>{altMin.toFixed(0)} m</text>
        <text x={W - PR} y={H - 5} textAnchor="end" fill={C.dim} fontSize={8}>{altMax.toFixed(0)} m MSL</text>
        <path d={area} fill={`color-mix(in srgb, ${C.accent} 12%, transparent)`} />
        <path d={path} fill="none" stroke={C.accent} strokeWidth={1.6} />
        {sorted.map((l, i) => <circle key={i} cx={sx(l.altitudeM)} cy={sy(l.speedMs)} r={2} fill={C.accent} />)}
        {probeInRange && (
          <line x1={sx(probeAltitudeM)} y1={PT} x2={sx(probeAltitudeM)} y2={H - PB} stroke={C.warn} strokeDasharray="3 2" strokeWidth={1} />
        )}
      </svg>
    </div>
  );
}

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
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-[13px] font-medium">Weather and wind profile</h2>
      <Checkbox ariaLabel="Fly this profile in runs" checked={windModel === 'profile'} onChange={(on) => consoleActions.setWindModel(on ? 'profile' : undefined, on ? 'Fly the saved wind profile' : 'Fly the surface wind')}>Fly this profile in runs</Checkbox>
    </div>
    <p style={{ color: C.muted }}>
      {windModel === 'profile'
        ? 'Runs fly this profile at every altitude (the forecast sounding when saved, otherwise the manual table). Altitudes are metres above sea level.'
        : 'Runs fly the surface wind with a power-law shear. Turn on “Fly this profile in runs” to fly the layers below in the 6-DOF and Monte Carlo.'}
    </p>
    <div role="status" data-weather-place={place.tone} className="flex flex-wrap items-center gap-2 rounded-md px-2.5 py-2" style={{ color: PLACE_COLOR[place.tone], background: C.sunken, border: `1px solid color-mix(in srgb, ${PLACE_COLOR[place.tone]} 30%, ${C.line})` }}>
      <span>{place.text}</span>
      {place.suggestion && <Button small onClick={() => {
        const target = place.suggestion!;
        consoleActions.setWorkspace({ site: { ...site, latDeg: target.latDeg, lonDeg: target.lonDeg } }, `Weather location: ${target.label}`);
        setStatus(`Weather location set to ${target.label} (${formatCoordinates(target)}), the place itself rather than a specific field. Undo reverts it.`);
      }}>Use {place.suggestion.label} ({formatCoordinates(place.suggestion)})</Button>}
    </div>
    {place.blockFetch !== null && <PlaceFinder />}
    <div className="flex flex-wrap items-end gap-3">{(['latDeg', 'lonDeg'] as const).map((field) => <label key={field} className="flex flex-col gap-0.5 text-[11.5px]" style={{ color: C.muted }}>{field === 'latDeg' ? 'Latitude' : 'Longitude'}<input aria-label={field === 'latDeg' ? 'Weather latitude' : 'Weather longitude'} type="number" step="any" value={site[field]} onChange={(e) => {
      if (e.target.value.trim() === '' || !Number.isFinite(e.target.valueAsNumber)) return;
      consoleActions.setWorkspace({ site: { ...site, [field]: e.target.valueAsNumber } }, 'Weather location');
    }} className="w-28 rounded px-2 py-1 font-geist-mono text-[12px] outline-none" style={INPUT_STYLE} /></label>)}
      <label className="flex flex-col gap-0.5 text-[11.5px]" style={{ color: C.muted }}>Launch time (UTC)<input aria-label="Weather launch time" type="datetime-local" value={site.launchTimeISO?.slice(0, 16) ?? ''} onChange={(e) => consoleActions.setWorkspace({ site: { ...site, launchTimeISO: e.target.value ? `${e.target.value}:00Z` : null } }, 'Weather launch time')} className="rounded px-2 py-1 font-geist-mono text-[12px] outline-none" style={INPUT_STYLE} /></label>
      <Button small primary disabled={loading || place.blockFetch !== null} title={place.blockFetch ?? undefined} onClick={async () => {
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
      }}>{loading ? 'Fetching…' : 'Fetch sounding'}</Button>
      {forecast.length > 0 && <div className="flex flex-wrap items-center gap-2"><span style={{ color: C.muted }}>Saved sounding: {forecast.length} layers{forecastSource ? ` · ${localizeIsoTimestamps(forecastSource)}` : ''}</span><Button small onClick={() => setForecast([])}>Use manual table</Button></div>}
    </div>
    <WindProfileSparkline layers={layers} probeAltitudeM={probe} />
    <label className="block text-[11.5px]" style={{ color: C.muted }}>Wind CSV (altitude, speed, direction from)<textarea aria-label="Wind profile CSV" value={csv} onChange={(e) => setCsv(e.target.value)} className="mt-1 block h-20 w-full rounded p-2 font-geist-mono text-[11.5px] outline-none" style={INPUT_STYLE} /></label>
    <div className="flex flex-wrap items-center gap-2">
      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded px-2 py-1 text-[11.5px] hover:bg-white/5" style={{ border: `1px solid ${C.lineStrong}`, color: C.fg, background: C.raised }}>
        Choose CSV
        <input aria-label="Import wind profile CSV" type="file" accept=".csv" className="sr-only" onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          try { const text = await file.text(); const parsed = toManualWindTable(parseWindProfileCsv(text)); setManual(parsed.layers, `Import ${file.name}`); setCsv(text); setError(null); setStatus(`Imported ${parsed.layers.length} manual layers from ${file.name}`); }
          catch (err) { setError(err instanceof Error ? err.message : String(err)); }
        }} />
      </label>
      <Button small onClick={() => {
        try { const parsed = toManualWindTable(parseWindProfileCsv(csv)); setManual(parsed.layers, 'Import wind CSV'); setError(null); setStatus(`Imported ${parsed.layers.length} manual layers`); }
        catch (err) { setError(err instanceof Error ? err.message : String(err)); }
      }}>Import wind table</Button>
      <Button small onClick={() => setManual([...manual, { altitudeM: (manual[manual.length - 1]?.altitudeM ?? -100) + 100, speedMs: 0, directionFromDeg: 0, tempC: 15, pressureHpa: 1013.25 }], 'Add wind layer')}>Add wind layer</Button>
    </div>
    {manual.length > 0 && (
      <div className="overflow-x-auto rounded-md" style={{ border: `1px solid ${C.line}` }}>
        <table className="w-full text-left text-[11.5px]">
          <thead>
            <tr style={{ color: C.dim, borderBottom: `1px solid ${C.line}`, background: C.sunken }}>
              <th className="px-2 py-1 font-medium">#</th>
              {LAYER_FIELDS.map((f) => <th key={f.field} className="px-2 py-1 font-medium whitespace-nowrap">{f.label}</th>)}
              <th className="px-2 py-1" />
            </tr>
          </thead>
          <tbody>
            {manual.map((layer, i) => (
              <tr key={i} style={{ borderTop: i > 0 ? `1px solid ${C.line}` : undefined }}>
                <td className="px-2 py-1 font-geist-mono" style={{ color: C.dim }}>{i + 1}</td>
                {LAYER_FIELDS.map(({ field }) => (
                  <td key={field} className="px-2 py-1">
                    <input
                      type="number"
                      aria-label={`Wind layer ${i + 1} ${field}`}
                      value={layer[field]}
                      onChange={(e) => {
                        if (!Number.isFinite(e.target.valueAsNumber) || e.target.valueAsNumber < 0) return;
                        setManual(manual.map((row, j) => i === j ? { ...row, [field]: e.target.valueAsNumber } : row));
                      }}
                      className="w-24 rounded px-1.5 py-0.5 font-geist-mono tabular-nums outline-none"
                      style={INPUT_STYLE}
                    />
                  </td>
                ))}
                <td className="px-2 py-1 whitespace-nowrap">
                  <Button small onClick={() => setManual(manual.filter((_, j) => i !== j), 'Remove wind layer')}>Remove layer {i + 1}</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
    <div className="flex flex-wrap items-center gap-3">
      <label className="inline-flex items-center gap-2 text-[11.5px]" style={{ color: C.muted }}>Probe altitude (m MSL)<input aria-label="Wind probe altitude" type="number" value={probe} onChange={(e) => { if (Number.isFinite(e.target.valueAsNumber)) setProbe(e.target.valueAsNumber); }} className="w-24 rounded px-2 py-1 font-geist-mono text-[12px] outline-none" style={INPUT_STYLE} /></label>
      {layers.length > 0 && <Button small onClick={() => {
        const surface = windAtAltitude(layers, s.design.vehicle.launchSite?.altitudeM ?? 0);
        s.setOptions({ windSpeedSurface: surface.speedMs, windAzimuthDeg: surface.directionFromDeg }, 'Use surface weather');
      }}>Apply profile surface wind to runs</Button>}
    </div>
    {wind && enu && <p className="font-geist-mono text-[11.5px]" style={{ color: C.muted }}>Wind {wind.speedMs.toFixed(2)} m/s from {wind.directionFromDeg.toFixed(1)}° · East {enu.east.toFixed(2)}, North {enu.north.toFixed(2)} m/s · {forecast.length ? 'forecast takes precedence' : 'manual'}</p>}
    {status && <p role="status" style={{ color: C.muted }}>{status}</p>}{error && <p role="alert" style={{ color: C.bad }}>{error}</p>}
  </section>;
}
