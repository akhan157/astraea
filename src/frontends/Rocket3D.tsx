/** The one 3D view: the design you are editing, or the flight you last ran. */
import { useEffect } from 'react';
import { C } from '../console/kit/theme';
import { Segmented } from '../console/kit/Fields';
import { show } from '../console/kit/units';
import { useUnits } from '../console/hooks';
import { useDesignCanvas } from '../console/stages/Airframe';
import { FlightPose } from '../console/stages/FlightTimeline';
import { NoFlightYet } from '../console/stages/Flight';
import { CandidateRefusalNotice } from '../console/stages/CandidateRefusalNotice';
import { compareHandled, useCompareRequest } from './compare';
import { useShownRun } from './tools';

export type RocketMode = 'design' | 'flight';

export function Rocket3D({ mode, setMode, stabilityCard, onCompare, actions }: {
  mode: RocketMode; setMode: (m: RocketMode) => void; stabilityCard?: boolean; /** A comparison was opened; a small pane can make room. */ onCompare?: () => void; actions?: React.ReactNode;
}) {
  const canvas = useDesignCanvas({ stabilityCard });
  const { run, candidate } = useShownRun();
  const units = useUnits();
  const request = useCompareRequest();
  useEffect(() => {
    if (request.id === null) return;
    compareHandled();
    setMode('design');
    canvas.compareSnapshot(request.id);
    onCompare?.();
  }, [request]); // eslint-disable-line react-hooks/exhaustive-deps
  const stab = canvas.readout.display?.stab;
  const text = (v: number, kind: 'len' | 'mass') => { const t = show(v, kind, units); return `${t.text} ${t.unit}`; };
  return (
    <section className="fe-rocket" aria-label="Rocket">
      <header className="fe-rocket-bar">
        <Segmented ariaLabel="3D view" value={mode} onChange={setMode} options={[{ value: 'design', label: 'Design' }, { value: 'flight', label: 'Flight playback' }]} />
        {mode === 'design' && <>
          <Segmented ariaLabel="Canvas view" value={canvas.view} onChange={canvas.setView} options={[{ value: '3d', label: '3D' }, { value: 'split', label: '3D and 2D' }, { value: '2d', label: '2D' }]} />
          <button type="button" className="ws-ghost fe-text-btn" aria-pressed={canvas.compareOpen} onClick={() => { if (!canvas.compareOpen) onCompare?.(); canvas.setCompareOpen(!canvas.compareOpen); }}>Compare revision</button>
          {stab && <span className="fe-rocket-facts" style={{ color: C.muted }}>{text(stab.length, 'len')} long, {text(stab.refDiameter, 'len')} wide, {text(stab.totalMass.value, 'mass')} dry</span>}
        </>}
        <span className="ml-auto flex items-center gap-1">{actions}</span>
      </header>
      {mode === 'design' && canvas.comparePanel && <div className="fe-rocket-compare thin-scroll">{canvas.comparePanel}</div>}
      <div className="fe-rocket-view">
        {mode === 'design' ? canvas.canvas
          : candidate ? <div className="p-4"><CandidateRefusalNotice title="No playback for the experimental model" message="Playback uses the standard flight model’s recorded motion." /></div>
            : run ? <FlightPose run={run} /> : <NoFlightYet />}
      </div>
    </section>
  );
}
