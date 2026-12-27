/** One page for the launch table: what is flying, how it is set up, and what to expect. */
import { useEffect, useState, type ReactNode } from 'react';
import { runName, useWS } from '../console/store';
import { useFreshness, useLiftoffStability, useStability } from '../console/hooks';
import { ResultValue, ValueUnit } from '../console/kit/Value';
import { Button } from '../console/kit/Fields';
import { useVerificationVerdict } from '../console/stages/VerificationSummary';
import { RunScopeNotes } from '../console/stages/Flight';
import { isCandidateFlightModel, resolveFlightModel } from '../application/flightModel';
import { flightWindTable } from '../application/flightWind';
import { useProjectStore } from '../state/project';

function Line({ label, children }: { label: string; children: ReactNode }) {
  return <div className="fe-card-line"><dt>{label}</dt><dd>{children}</dd></div>;
}

export function printOnly(what: 'card' | 'logbook'): void {
  const html = document.documentElement;
  html.dataset.print = what;
  const done = () => { delete html.dataset.print; window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
}

export function FlightCard({ passTitle }: { passTitle?: string } = {}) {
  const s = useWS();
  const fresh = useFreshness('flight');
  const stab = useStability();
  const liftoff = useLiftoffStability();
  const { verdict, entries } = useVerificationVerdict();
  const candidate = isCandidateFlightModel(resolveFlightModel(s.design.flightModel));
  const run = candidate ? undefined : s.committed?.run;
  const current = run !== undefined && fresh.state === 'current';
  const motor = s.motor();
  const o = s.design.options;
  const windModel = useProjectStore((p) => p.project.workspace.windModel);
  const snapshots = useProjectStore((p) => p.project.snapshots);
  const windLayers = flightWindTable({ windModel }, snapshots);
  const chutes = s.design.vehicle.components.filter((c) => c.type === 'parachute');
  const open = entries.filter((e) => !['pass', 'info', 'n/a'].includes(e.status));
  const [printedAt, setPrintedAt] = useState('');
  useEffect(() => {
    const stamp = () => setPrintedAt(new Date().toLocaleString());
    stamp();
    window.addEventListener('beforeprint', stamp);
    return () => window.removeEventListener('beforeprint', stamp);
  }, []);
  return (
    <div className="p-3">
      <div className="mb-3"><Button primary onClick={() => printOnly('card')}>Print flight card</Button></div>
      <article className="fe-card" data-flight-card>
        <header>
          <h3>{s.design.vehicle.name}</h3>
          <p>{current ? `Predictions from ${runName(run)}` : run ? 'The design changed after the last run. Run again before using the predictions.' : candidate ? 'An experimental flight model is selected, so no predictions are shown.' : 'Not run yet.'}</p>
        </header>
        <div className="fe-card-cols">
          <dl>
            <Line label="Motor">{motor?.designation ?? 'None selected'}</Line>
            <Line label="Dry mass">{stab ? <ResultValue r={stab.totalMass} /> : 'Unavailable'}</Line>
            <Line label="Liftoff mass">{stab && motor ? <ValueUnit value={stab.totalMass.value + motor.totalMass} kind="mass" /> : 'Unavailable'}</Line>
            <Line label="Balance point, from nose, motor loaded">{liftoff ? <ResultValue r={liftoff.loadedCg} kind="len" /> : 'Unavailable'}</Line>
            <Line label="Stability at liftoff">{liftoff ? <ResultValue r={liftoff.margin} /> : 'Unavailable'}</Line>
          </dl>
          <dl>
            <Line label="Rail length"><ValueUnit value={o.railLength} kind="dist" digits={2} /></Line>
            <Line label="Rail angle, direction"><ValueUnit value={o.railElevationDeg} kind="angle" />, <ValueUnit value={o.railAzimuthDeg} kind="angle" /></Line>
            <Line label="Wind, from">{windLayers ? `Wind profile, ${windLayers.length} ${windLayers.length === 1 ? 'layer' : 'layers'}` : <><ValueUnit value={o.windSpeedSurface} kind="speed" />, <ValueUnit value={o.windAzimuthDeg} kind="angle" /></>}</Line>
            <Line label="Parachutes">{chutes.length ? chutes.map((c) => c.name).join(', ') : 'None'}</Line>
            {chutes.length > 1 || (chutes.length === 1 && chutes[0].deployRole === 'main')
              ? <Line label="Main opens at"><ValueUnit value={o.mainDeployAltitudeAGL} kind="dist" /></Line>
              : chutes.length === 1 && <Line label="Parachute opens at">Apogee</Line>}
          </dl>
          {current && (
            <dl>
              <Line label="Apogee"><ResultValue r={run.summary.apogee} /></Line>
              <Line label="Time to apogee"><ResultValue r={run.summary.apogeeTime} /></Line>
              <Line label="Rail exit speed"><ResultValue r={run.summary.railExitSpeed} /></Line>
              <Line label={run.summary.descentRate ? 'Descent rate at touchdown' : 'Touchdown speed'}><ResultValue r={run.summary.descentRate ?? run.summary.landingSpeed} /></Line>
              <Line label="Drift from the pad"><ResultValue r={run.summary.drift} /></Line>
            </dl>
          )}
        </div>
        {current && <div className="fe-card-notes"><RunScopeNotes run={run} /></div>}
        <section>
          <h4>Checks: {verdict.kind === 'pass' ? passTitle ?? verdict.title : verdict.title}</h4>
          {open.length > 0 && <ul>{open.map((e) => <li key={e.key}>{e.label}: {e.status === 'needs-run' ? 'needs a run' : e.status}</li>)}</ul>}
        </section>
        <section className="fe-card-sign">
          <span>Prepared by</span><span>Range safety</span><span>Actual apogee</span>
        </section>
        <footer>Printed {printedAt}. A prediction, not a clearance to fly.</footer>
      </article>
    </div>
  );
}
