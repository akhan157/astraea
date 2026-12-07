/**
 * Motor cluster tool (coverage-10pct row R9), in the Motor stage.
 *
 * Builds a symmetric cluster of identical copies of the motor selected in the
 * catalog and saves it as one `derived` motor record, bound as one undoable
 * step. The cluster model (`propulsion/cluster`) sums thrust, impulse and
 * masses; the record's diameter is the pattern's envelope so the mount-fit
 * check applies to the whole pattern. Mixed motors, asymmetric patterns and
 * airstarts are not offered because they need an off-axis thrust moment the
 * engine does not model.
 */
import { useMemo, useState } from 'react';
import type { MotorSpec } from '../../../propulsion/motorDatabase';
import { clusterCount, clusterMotor, MAX_CLUSTER_RING } from '../../../propulsion/cluster';
import { consoleActions } from '../../store';
import { C } from '../../kit/theme';
import { Button } from '../../kit/Fields';
import { Stat } from '../../kit/Table';

const FIELD = 'w-[70px] rounded px-2 py-1 font-geist-mono text-[12.5px] outline-none';
const FIELD_STYLE = { background: C.sunken, border: `1px solid ${C.line}`, color: C.fg } as const;

export function ClusterPanel({ base }: { base: MotorSpec }) {
  const [ring, setRing] = useState('3');
  const [centre, setCentre] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const built = useMemo(() => {
    try {
      return { ok: true as const, motor: clusterMotor(base, { ring: Number(ring), centre }) };
    } catch (err) {
      return { ok: false as const, message: (err as Error).message.replace(/^cluster: /, '') };
    }
  }, [base, ring, centre]);

  const save = () => {
    if (!built.ok) return;
    const n = clusterCount({ ring: Number(ring), centre });
    const key = consoleActions.addMotor(built.motor, {
      source: 'derived',
      note: `symmetric cluster of ${n}× ${base.designation}, all ignited together`,
      importedAt: new Date().toISOString(),
    });
    setSaved(`Saved ${built.motor.designation} as ${key} and selected it for this vehicle. Undo reverts the save.`);
  };

  return (
    <div className="flex flex-col gap-2 p-3 text-[12px]" data-testid="cluster-panel" style={{ color: C.fg }}>
      <p style={{ color: C.muted }}>
        Copies of {base.designation} fired together: a ring around the axis, with or without one motor on the axis.
        All copies ignite at once.
      </p>
      <div className="flex items-center gap-3">
        <label className="flex items-center gap-2">Motors on the ring
          <input className={FIELD} style={FIELD_STYLE} type="number" min={0} max={MAX_CLUSTER_RING} step={1}
            value={ring} onChange={(e) => { setRing(e.target.value); setSaved(null); }} data-testid="cluster-ring" />
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={centre} onChange={(e) => { setCentre(e.target.checked); setSaved(null); }} data-testid="cluster-centre" />
          One on the axis
        </label>
      </div>
      {built.ok ? (
        <div className="flex flex-wrap gap-4">
          <Stat label="Total impulse">{`${built.motor.totalImpulse.toFixed(1)} N·s (${built.motor.impulseClass})`}</Stat>
          <Stat label="Peak thrust">{`${built.motor.maxThrust.toFixed(1)} N`}</Stat>
          <Stat label="Loaded mass">{`${(built.motor.totalMass * 1000).toFixed(0)} g`}</Stat>
          <Stat label="Pattern width">{`${(built.motor.diameter * 1000).toFixed(1)} mm`}</Stat>
        </div>
      ) : (
        <p data-testid="cluster-error" style={{ color: C.bad }}>{built.message}</p>
      )}
      <p className="text-[11px]" style={{ color: C.dim }}>
        Not modelled: mixed motors, uneven patterns, staggered ignition or a motor that fails to light.
        These need an off-axis thrust moment.
      </p>
      <div><Button onClick={save} disabled={!built.ok}>Save as new motor</Button></div>
      {saved && <p style={{ color: C.muted }}>{saved}</p>}
    </div>
  );
}
