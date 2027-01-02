import { useEffect, useId, useState } from 'react';
import { describeLaunchSite } from '../../application/caseResolver';
import { useWS } from '../store';
import { C } from '../kit/theme';
import { Button, FieldRow, TextField } from '../kit/Fields';

const FT_PER_M = 3.28084;
const MIN_TEMP_C = -60;
const MAX_TEMP_C = 60;
/** Round a converted value for an input box without losing what was stored in SI. */
const tidy = (v: number): string => String(Number(v.toFixed(2)));

export function SiteEditor() {
  const uid = useId();
  const vehicle = useWS((s) => s.design.vehicle);
  const setVehicle = useWS((s) => s.setVehicle);
  const units = useWS((s) => s.units);
  const imperial = units === 'imperial';
  const altUnit = imperial ? 'ft' : 'm';
  const tempUnit = imperial ? '°F' : '°C';
  const toAlt = (m: number): string => tidy(imperial ? m * FT_PER_M : m);
  const toTemp = (c: number): string => tidy(imperial ? c * 9 / 5 + 32 : c);
  const site = vehicle.launchSite;
  const [altitude, setAltitude] = useState(site ? toAlt(site.altitudeM) : '');
  const [temperature, setTemperature] = useState(site?.temperatureC === undefined ? '' : toTemp(site.temperatureC));
  const [error, setError] = useState<string | null>(null);
  const dirty = altitude !== (site ? toAlt(site.altitudeM) : '') || temperature !== (site?.temperatureC === undefined ? '' : toTemp(site.temperatureC));
  useEffect(() => {
    setAltitude(site ? toAlt(site.altitudeM) : '');
    setTemperature(site?.temperatureC === undefined ? '' : toTemp(site.temperatureC));
    setError(null);
  }, [site, imperial]); // eslint-disable-line react-hooks/exhaustive-deps
  return <form data-site-editor className="min-w-0 overflow-hidden rounded-md px-3 py-2.5" style={{ border: `1px solid ${C.line}`, background: C.panel }} onSubmit={(e) => {
    e.preventDefault();
    const typed = Number(altitude);
    if (altitude.trim() === '' || !Number.isFinite(typed)) {
      setError('Enter a finite altitude, or clear the launch site.');
      return;
    }
    const altitudeM = imperial ? typed / FT_PER_M : typed;
    // Pad elevation is limited to 0–20,000 m ASL; flight atmosphere runs 7-layer US76 to 86 km.
    if (altitudeM < 0 || altitudeM > 20000) {
      setError(`Enter an altitude from 0 to ${imperial ? '65,617 ft' : '20,000 m'} ASL pad elevation; flight atmosphere runs 7-layer US76 to 86 km.`);
      return;
    }
    const blankTemperature = temperature.trim() === '';
    const typedTemperature = Number(temperature);
    if (!blankTemperature && !Number.isFinite(typedTemperature)) {
      setError(`Enter a finite temperature in ${tempUnit}, or leave it empty.`);
      return;
    }
    const temperatureC = imperial ? (typedTemperature - 32) * 5 / 9 : typedTemperature;
    if (!blankTemperature && (temperatureC < MIN_TEMP_C || temperatureC > MAX_TEMP_C)) {
      setError(`Enter a pad temperature from ${imperial ? '-76 to 140 °F' : '-60 to 60 °C'}, or leave it empty for standard atmosphere.`);
      return;
    }
    // The site is one object: altitude and temperature are committed together,
    // so a temperature can never be dropped by an altitude edit.
    setVehicle({ launchSite: { altitudeM, ...(blankTemperature ? {} : { temperatureC }) } }, 'Launch site');
    setError(null);
  }}>
    <div className="mb-1.5 text-[10.5px] tracking-[0.12em] uppercase" style={{ color: C.dim }}>Launch site</div>
    <div className="space-y-1.5">
      <FieldRow label={`Altitude (${altUnit} ASL)`}>
        <TextField
          id={`${uid}-altitude`}
          ariaLabel={`Launch site altitude in ${imperial ? 'feet' : 'metres'} above sea level`}
          value={altitude}
          onChange={setAltitude}
          width={92}
          invalid={error !== null}
        />
      </FieldRow>
      <FieldRow label={`Temperature (${tempUnit})`}>
        <TextField
          id={`${uid}-temperature`}
          ariaLabel={`Launch site air temperature in degrees ${imperial ? 'Fahrenheit' : 'Celsius'}`}
          value={temperature}
          onChange={setTemperature}
          width={92}
          invalid={error !== null}
        />
      </FieldRow>
      <div className="flex flex-wrap gap-1.5 pt-1">
        <Button primary={dirty} small type="submit">Apply launch site</Button>
        <Button small type="button" onClick={() => setVehicle({ launchSite: undefined }, 'Clear launch site')}>Clear launch site</Button>
      </div>
    </div>
    <p className="mt-1.5 text-[11.5px]" style={{ color: C.muted }}>{site ? (imperial ? `${toAlt(site.altitudeM)} ft above sea level${site.temperatureC === undefined ? '' : `, ${toTemp(site.temperatureC)} °F`}` : describeLaunchSite(vehicle)) : 'Not set · sea level standard day assumed'}</p>
    <p className="text-[11px]" style={{ color: C.dim }}>Pad elevation (0 to {imperial ? '65,617 ft' : '20,000 m'} ASL) and temperature ({imperial ? '-76 to 140 °F' : '-60 to 60 °C'}) feed every run; flight atmosphere runs 7-layer US76 to 86 km. Leave temperature empty for the standard atmosphere.</p>
    {error && <p role="alert" className="mt-1 text-[12px]" style={{ color: C.bad }}>{error}</p>}
  </form>;
}
