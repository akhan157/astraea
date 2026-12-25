/** Sets the launch site from a place name: coordinates for weather and maps, elevation for the flight, and the site label. */
import { useState } from 'react';
import { searchPlaces, type PlaceMatch } from '../../io/net';
import { consoleActions, useWS } from '../store';
import { C } from '../kit/theme';
import { Button } from '../kit/Fields';
import { show } from '../kit/units';

export function PlaceFinder() {
  const units = useWS((s) => s.units);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<PlaceMatch[] | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const elevation = (m: number) => { const v = show(m, 'dist', units, 0); return `${v.text} ${v.unit}`; };

  const search = async () => {
    setBusy(true); setMessage(null); setFound(null);
    try {
      const places = await searchPlaces(query);
      if (places.length === 0) setMessage({ tone: 'bad', text: `No place found for “${query.trim()}”. Try the nearest town.` });
      else setFound(places);
    } catch (err) {
      setMessage({ tone: 'bad', text: err instanceof Error ? err.message : String(err) });
    } finally { setBusy(false); }
  };

  const use = (place: PlaceMatch) => {
    consoleActions.setLaunchPlace(place);
    setFound(null); setQuery('');
    setMessage({ tone: 'ok', text: `Launch site set to ${place.label}${place.elevationM === undefined ? '' : `, ${elevation(place.elevationM)} above sea level`}. This is the town, so adjust it if your field is far away or at a different height.` });
  };

  return (
    <div data-place-finder className="mb-2 rounded-md px-3 py-2.5 text-[12px]" style={{ border: `1px solid ${C.line}`, background: C.panel }}>
      <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void search(); }}>
        <label className="flex min-w-0 flex-1 flex-col gap-1" style={{ color: C.muted }}>Find the launch site
          <input aria-label="Find the launch site by town" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Nearest town, e.g. Huntsville, AL"
            className="w-full min-w-0 rounded px-2 py-1 text-[12.5px] outline-none" style={{ background: C.sunken, border: `1px solid ${C.lineStrong}`, color: C.fg }} />
        </label>
        <Button small type="submit" disabled={busy || query.trim().length < 2}>{busy ? 'Searching…' : 'Find'}</Button>
      </form>
      {found && (
        <ul aria-label="Matching places" className="mt-2 space-y-1">
          {found.map((p) => (
            <li key={`${p.latDeg},${p.lonDeg}`}>
              <button type="button" onClick={() => use(p)} className="flex w-full items-baseline justify-between gap-2 rounded px-2 py-1 text-left hover:bg-[var(--c-hover)]" style={{ color: C.fg, border: `1px solid ${C.line}` }}>
                <span className="min-w-0 truncate">{p.label}</span>
                {p.elevationM !== undefined && <span className="shrink-0 font-geist-mono text-[11px]" style={{ color: C.dim }}>{elevation(p.elevationM)}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {message && <p role="status" className="mt-1.5 leading-snug" style={{ color: message.tone === 'ok' ? C.ok : C.bad }}>{message.text}</p>}
      <p className="mt-1.5 text-[11px]" style={{ color: C.dim }}>Sends only the town name to Open-Meteo.</p>
    </div>
  );
}
