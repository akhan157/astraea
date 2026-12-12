// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useProjectStore } from '../state/project';
import { assessMounts } from '../application/caseResolver';
import { transonicPeakOf, CALIBRATED_SWEEP_MODEL, fetchEffectiveAeroCurves } from './stages/useAeroSweep';
import { SiteEditor } from './stages/SiteEditor';
import { PartInspector } from './shell/Inspector';
import { installTestEngine } from './testFixtures';
import { useSessionStore } from '../state/session';

let teardown: (() => void) | null = null;

beforeEach(() => {
  useProjectStore.getState().loadPreset('nasaStudent');
  useSessionStore.setState({ selectedId: null, units: 'metric' });
  cleanup();
});

afterEach(() => {
  cleanup();
  teardown?.();
  teardown = null;
});

describe('student trial P1 regression suite', () => {
  it('P1-2: transonicPeakOf ignores M=0.00 low-Re friction spike and finds true transonic peak', () => {
    const pts = [
      { mach: 0.0, off: 0.712, on: 0.65, cp: 2.2 },
      { mach: 0.3, off: 0.41, on: 0.38, cp: 2.2 },
      { mach: 0.9, off: 0.56, on: 0.51, cp: 2.3 },
      { mach: 1.05, off: 0.648, on: 0.60, cp: 2.35 },
      { mach: 2.0, off: 0.45, on: 0.42, cp: 2.1 },
    ];
    const peak = transonicPeakOf(pts, 0.712, 0.0);
    expect(peak.mach).toBe(1.05);
    expect(peak.cd).toBeCloseTo(0.648, 6);
  });

  it('P1-1: fetchEffectiveAeroCurves queries calibrated sweep by default and falls back to legacy on refusal', async () => {
    const seenModels: unknown[] = [];
    teardown = installTestEngine(async (cmd, args) => {
      if (cmd === 'aero_curves' || cmd === 'aero_curves_pair') {
        seenModels.push(args?.aeroModel);
        if (args?.aeroModel) throw new Error('calibrated unsupported feature: freeformfinset');
        return { dragCurves: [{ mach: 0.5, totalCd: 0.4, cp: 1.2, staticMarginCalibers: 2.0 }], maxTransonicCd: 0.5, machAtMaxCd: 1.0, subsonicCd: 0.4, supersonicCdMach2: 0.45 };
      }
      return {};
    }).teardown;

    const vehicle = useProjectStore.getState().project.vehicle;
    const [off] = await fetchEffectiveAeroCurves(vehicle, undefined);
    expect(seenModels).toEqual([CALIBRATED_SWEEP_MODEL, undefined, undefined]);
    expect(seenModels.at(-1)).toBeUndefined();
    expect(off.dragCurves).toHaveLength(1);
  });

  it('P1-3: SiteEditor rejects unphysical temperatures outside [-60, 60] °C inline', () => {
    render(<SiteEditor />);
    const altInput = screen.getByLabelText('Launch site altitude in metres above sea level');
    const tempInput = screen.getByLabelText('Launch site air temperature in degrees Celsius');
    fireEvent.change(altInput, { target: { value: '1000' } });
    fireEvent.change(tempInput, { target: { value: '-300' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply launch site' }));
    expect(screen.getByRole('alert').textContent).toContain('-60 to 60 °C');
    expect(useProjectStore.getState().project.vehicle.launchSite).toBeUndefined();

    fireEvent.change(tempInput, { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply launch site' }));
    expect(useProjectStore.getState().project.vehicle.launchSite).toEqual({ altitudeM: 1000, temperatureC: 30 });
  });

  it('P1-7: Inspector supports renaming parts, auto-updating default internal kind names, and flagging inner-tube motor mounts', () => {
    const store = useProjectStore.getState();
    const nose = store.project.vehicle.components.find((c) => c.type === 'nosecone')!;
    useSessionStore.setState({ selectedId: nose.id });
    const { rerender } = render(<PartInspector />);

    const nameInput = screen.getByLabelText('Part name') as HTMLInputElement;
    expect(nameInput.value).toBe(nose.name);
    fireEvent.change(nameInput, { target: { value: 'Custom Nose' } });
    fireEvent.blur(nameInput);
    expect(useProjectStore.getState().project.vehicle.components.find((c) => c.id === nose.id)?.name).toBe('Custom Nose');

    // Add an inner tube, switch its kind from bulkhead -> innertube, and mark it as motor mount.
    store.commitStructural('Add bulkhead', (p) => ({
      ...p,
      vehicle: {
        ...p.vehicle,
        components: [
          ...p.vehicle.components,
          { id: 'mmt-1', name: 'Bulkhead', type: 'internal', part: 'bulkhead', axialOffset: 0.5, length: 0.3, outerDiameter: 0.041, innerDiameter: 0.038, materialId: 'fiberglass' },
        ],
      },
    }));
    useSessionStore.setState({ selectedId: 'mmt-1' });
    rerender(<PartInspector />);

    const kindSelect = screen.getByLabelText('Internal part kind');
    fireEvent.change(kindSelect, { target: { value: 'innertube' } });
    const updated = useProjectStore.getState().project.vehicle.components.find((c) => c.id === 'mmt-1')!;
    expect(updated.name).toBe('Inner tube');

    rerender(<PartInspector />);
    fireEvent.click(screen.getByRole('radio', { name: 'Yes' }));
    const mounts = assessMounts(useProjectStore.getState().project.vehicle);
    expect(mounts.innerMount?.id).toBe('mmt-1');
    expect(mounts.boreM).toBeCloseTo(0.038, 6);
  });
});
