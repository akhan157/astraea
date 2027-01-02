/** Goal and field-boundary fields shared between Mission, Flight and Goal & pad. */
import { useEffect, useId, useState } from 'react';
import { consoleActions, useWS } from '../store';
import { OptionalNumberField } from '../kit/Fields';
import { C } from '../kit/theme';
import { parseNumberInput } from '../kit/numberInput';
import { useProjectStore } from '../../state/project';
import { DEFAULT_APOGEE_TOLERANCE_PCT } from '../../application/mission';

export function TargetField() {
  const s = useWS();
  return (
    <OptionalNumberField ariaLabel="Target apogee" value={s.design.mission.targetApogeeM} kind="dist" min={10} max={100000} placeholder="No goal"
      onChange={(targetApogeeM) => s.setMission({ targetApogeeM }, 'Target apogee')}
      onClear={() => s.setMission({ targetApogeeM: undefined }, 'Clear target apogee')} />
  );
}

/** Optional recovery-area / waiver radius around the launch pad (m in SI; displayed in active m/ft units). */
export function FieldRadiusField() {
  const waiverRadiusM = useProjectStore((st) => st.project.workspace.waiverRadiusM);
  return (
    <OptionalNumberField
      ariaLabel="Field / recovery radius"
      value={waiverRadiusM}
      kind="dist"
      min={10}
      max={100000}
      digits={0}
      width={104}
      placeholder="No limit"
      onChange={(radiusM) => consoleActions.setWaiverRadius(radiusM, 'Field / recovery radius')}
      onClear={() => consoleActions.setWaiverRadius(undefined, 'Clear field / recovery radius')}
    />
  );
}

/** Optional apogee tolerance percentage around the target (default 5%; clearing restores default). */
export function ApogeeToleranceField() {
  const s = useWS();
  const value = s.design.mission.apogeeTolerancePct;
  const formatted = value === undefined ? '' : String(Number(value.toFixed(1)));
  const [text, setText] = useState(formatted);
  const [focus, setFocus] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();

  useEffect(() => {
    if (!focus && error === null) setText(formatted);
  }, [formatted, focus, error]);

  const commit = (raw: string) => {
    if (raw.trim() === '') {
      setError(null);
      if (value !== undefined) s.setMission({ apogeeTolerancePct: undefined }, 'Reset apogee tolerance');
      return;
    }
    const parsed = parseNumberInput(raw);
    if (parsed === null) {
      setError('Not a number');
      return;
    }
    if (parsed < 0.1 || parsed > 100) {
      setError('Must be 0.1–100 %');
      return;
    }
    setError(null);
    if (parsed !== value) {
      s.setMission({ apogeeTolerancePct: parsed }, 'Apogee tolerance');
    }
  };

  return (
    <span
      className="relative flex items-center rounded"
      style={{
        background: C.sunken,
        border: `1px solid ${error ? C.bad : focus ? `color-mix(in srgb, ${C.accent} 60%, transparent)` : C.line}`,
        width: 92,
      }}
    >
      <input
        value={text}
        inputMode="decimal"
        placeholder={String(DEFAULT_APOGEE_TOLERANCE_PCT)}
        aria-label="Apogee tolerance (%)"
        aria-describedby={error ? errorId : undefined}
        aria-invalid={error !== null || undefined}
        onFocus={(e) => { setFocus(true); e.target.select(); }}
        onBlur={() => { setFocus(false); commit(text); }}
        onChange={(e) => { setError(null); setText(e.target.value); }}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
        className="w-full min-w-0 bg-transparent px-2 py-1 text-right font-geist-mono tnum text-[12.5px] outline-none placeholder:text-[var(--c-dim)]"
        style={{ color: C.fg }}
      />
      <span className="select-none pr-2 text-[10.5px]" style={{ color: C.dim }}>%</span>
      {error && (
        <span
          id={errorId}
          role="alert"
          className="pointer-events-none absolute right-0 top-full z-10 mt-0.5 whitespace-nowrap rounded px-2 py-1 text-[10.5px]"
          style={{ background: C.raised, color: C.bad, border: `1px solid ${C.lineStrong}` }}
        >
          {error}
        </span>
      )}
    </span>
  );
}
