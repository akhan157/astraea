// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThermalPanel } from './ThermalPanel';
import { StructuralPanel } from './StructuralPanel';
import { AERO_THERMAL_DISCLAIMER } from '../../aero/thermalScreening';
import { STRUCTURAL_SCREENING_DISCLAIMER } from '../../aero/structuralLoads';
import { candidateSelection } from '../../application/candidate.fixture';
import { useProjectStore } from '../../state/project';
import { useAnalysisStore } from '../../state/analysis';
import { consoleActions, useConsoleJobs } from '../store';
import { activeTestEngine, consoleJobStub, resetConsoleState, stubEngine } from '../testFixtures';

let engine: ReturnType<typeof stubEngine> | null = null;

beforeEach(() => {
  engine = stubEngine();
  resetConsoleState();
  consoleJobStub();
});

afterEach(() => {
  cleanup();
  engine?.teardown();
  engine = null;
});

async function runCommittedFlight(): Promise<void> {
  await act(async () => {
    await useConsoleJobs.getState().run();
  });
}

describe('ThermalPanel (M 0–6 aerothermal screening UI)', () => {
  it('explicitly discloses assumed design-point Mach and default 5 mm tip radius when no committed run exists', () => {
    render(<ThermalPanel />);
    expect(screen.getByText('Engineering model')).toBeTruthy();
    expect(screen.getByText(AERO_THERMAL_DISCLAIMER)).toBeTruthy();
    expect(screen.getAllByText(/Aluminum 6061-T6/i).length).toBeGreaterThan(0);
    expect(document.querySelector('[data-thermal-assumed-condition="true"]')?.textContent).toMatch(/Assumed parametric design point/i);
    expect(document.querySelector('[data-thermal-assumed-tip-radius="true"]')?.textContent).toMatch(/5\.0 mm \(assumed default/i);
  });

  it('uses explicit nose cone tipRadius when defined on the nose component', () => {
    const nose = useProjectStore.getState().project.vehicle.components.find((c) => c.type === 'nosecone')!;
    act(() => consoleActions.setComponent(nose.id, { tipRadius: 0.012 }, 'Set nose tip radius'));
    render(<ThermalPanel />);
    expect(document.querySelector('[data-thermal-assumed-tip-radius="false"]')?.textContent).toMatch(/12\.0 mm/);
  });

  it('handles boundary Mach values (0, 3.5, 6.0, > 6.0) and fails closed on invalid overrides instead of reverting to defaults', () => {
    render(<ThermalPanel />);
    const machInput = screen.getByLabelText('Thermal screening Mach');
    const altInput = screen.getByLabelText('Thermal screening altitude ASL (m)');

    // M = 0: zero heat flux, no high-thermal warning
    fireEvent.change(machInput, { target: { value: '0' } });
    expect(document.querySelector('[data-thermal-high-warning="true"]')).toBeNull();
    expect(screen.getByText(/0\.0 kW\/m²/)).toBeTruthy();

    // M = 3.5: boundary triggers high-thermal warning
    fireEvent.change(machInput, { target: { value: '3.5' } });
    expect(document.querySelector('[data-thermal-high-warning="true"]')).toBeTruthy();

    // M = 6.0: civil ceiling accepted with warning
    fireEvent.change(machInput, { target: { value: '6.0' } });
    expect(document.querySelector('[data-thermal-high-warning="true"]')).toBeTruthy();
    expect(document.querySelector('[data-thermal-out-of-scope="true"]')).toBeNull();

    // M > 6.0: fails closed out-of-scope
    fireEvent.change(machInput, { target: { value: '6.1' } });
    expect(document.querySelector('[data-thermal-out-of-scope="true"]')).toBeTruthy();

    // Invalid Mach override (-1 or non-numeric) MUST fail closed, never silently revert to M = 2.0
    fireEvent.change(machInput, { target: { value: '-1' } });
    expect(document.querySelector('[data-thermal-invalid-input="true"]')).toBeTruthy();
    expect(screen.queryByText(/Aluminum 6061-T6/i)).toBeNull();

    fireEvent.change(machInput, { target: { value: '2.5abc' } });
    expect(document.querySelector('[data-thermal-invalid-input="true"]')).toBeTruthy();

    // Valid Mach with invalid altitude override MUST fail closed
    fireEvent.change(machInput, { target: { value: '2.0' } });
    fireEvent.change(altInput, { target: { value: '-500' } });
    expect(document.querySelector('[data-thermal-invalid-input="true"]')).toBeTruthy();
  });

  it('badges stale committed telemetry when live geometry changes after a committed run', async () => {
    await runCommittedFlight();
    render(<ThermalPanel />);
    expect(document.querySelector('[data-thermal-assumed-condition="true"]')).toBeNull();
    expect(document.querySelector('[data-thermal-stale-telemetry="true"]')).toBeNull();

    const nose = useProjectStore.getState().project.vehicle.components.find((c) => c.type === 'nosecone')!;
    act(() => consoleActions.setComponent(nose.id, { length: nose.length + 0.05 }, 'Edit nose length'));
    await waitFor(() => expect(document.querySelector('[data-thermal-stale-telemetry="true"]')).toBeTruthy());
  });

  it('refuses evaluation when the experimental candidate flight model is selected', () => {
    useProjectStore.setState({
      project: { ...useProjectStore.getState().project, flightModel: candidateSelection() },
    });
    render(<ThermalPanel />);
    expect(document.querySelector('[data-thermal-candidate-refusal="true"]')).toBeTruthy();
    expect(screen.queryByLabelText('Thermal screening Mach')).toBeNull();
  });

  it('discloses multi-stage assembly assumptions when a booster stage is attached', () => {
    act(() => consoleActions.addBoosterStage());
    render(<ThermalPanel />);
    expect(document.querySelector('[data-thermal-staged-note="true"]')).toBeTruthy();
  });

  it('labels telemetry peak as sampled peak and discloses run peak Mach when summary maxMach differs', async () => {
    await runCommittedFlight();
    render(<><ThermalPanel /><StructuralPanel /></>);
    await waitFor(() => expect(document.querySelector('[data-structural-maxq-panel="true"]')?.textContent).toContain('from sampled peak q ='));
    const thermalText = document.querySelector('[data-thermal-screening-panel="true"]')?.textContent ?? '';
    expect(thermalText).toContain('from sampled peak M 0.88');
    expect(thermalText).toContain('run peak M 0.94');
  });
});

describe('StructuralPanel (Max-Q bending & NASA SP-8007 buckling UI)', () => {
  it('renders Engineering model provenance, explicitly discloses assumed Max-Q when no run exists, and flags caution below SF 2.0', async () => {
    render(<StructuralPanel />);
    expect(screen.getByText('Engineering model')).toBeTruthy();
    expect(screen.getByText(STRUCTURAL_SCREENING_DISCLAIMER)).toBeTruthy();
    expect(document.querySelector('[data-structural-assumed-condition="true"]')).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText(/SP-8007/i).length).toBeGreaterThan(0));

    const qInput = screen.getByLabelText('Structural screening max-Q (kPa)');
    const aoaInput = screen.getByLabelText('Structural screening gust AoA (deg)');
    fireEvent.change(aoaInput, { target: { value: '20' } });
    fireEvent.change(qInput, { target: { value: '4000' } });
    await waitFor(() => expect(document.querySelector('[data-structural-caution="true"]')).toBeTruthy());
  });

  it('fails closed when stability engine is unavailable instead of substituting cna=10 / cp=1.0 m', async () => {
    const stub = activeTestEngine();
    const base = stub.invoke;
    stub.invoke = async (cmd, args, options) => {
      if (cmd === 'calculate_stability' || cmd === 'stability') {
        throw new Error('stability engine unavailable');
      }
      return base(cmd, args, options);
    };
    // Modify geometry slightly so stability cannot come from a prior test's cache key
    const nose = useProjectStore.getState().project.vehicle.components.find((c) => c.type === 'nosecone')!;
    act(() => consoleActions.setComponent(nose.id, { length: nose.length + 0.013 }, 'Cache-bust stability'));
    render(<StructuralPanel />);
    await waitFor(() => expect(document.querySelector('[data-structural-unavailable="true"]')).toBeTruthy());
    expect(screen.queryByText(/Normal load F_N/i)).toBeNull();
  });

  it('fails closed on invalid Max-Q or gust AoA overrides instead of reverting to 25 kPa / 5 deg', async () => {
    render(<StructuralPanel />);
    await waitFor(() => expect(screen.getByText(/Normal load F_N/i)).toBeTruthy());

    const qInput = screen.getByLabelText('Structural screening max-Q (kPa)');
    const aoaInput = screen.getByLabelText('Structural screening gust AoA (deg)');

    fireEvent.change(qInput, { target: { value: '-10' } });
    expect(document.querySelector('[data-structural-invalid-input="true"]')).toBeTruthy();
    expect(screen.queryByText(/Normal load F_N/i)).toBeNull();

    fireEvent.change(qInput, { target: { value: '' } });
    fireEvent.change(aoaInput, { target: { value: '45' } });
    expect(document.querySelector('[data-structural-invalid-input="true"]')).toBeTruthy();

    fireEvent.change(aoaInput, { target: { value: '' } });
    expect(document.querySelector('[data-structural-invalid-input="true"]')).toBeTruthy();
  });

  it('discloses unknown material fallback and handles thin, solid, and staged body tubes', async () => {
    const tubes = useProjectStore.getState().project.vehicle.components.filter((c) => c.type === 'bodytube');
    act(() => {
      consoleActions.setComponent(tubes[0].id, { materialId: 'mystery-unobtanium', innerDiameter: 0 }, 'Unknown solid tube');
      consoleActions.addBoosterStage();
    });
    render(<StructuralPanel />);
    await waitFor(() => expect(document.querySelector('[data-structural-material-fallback="true"]')).toBeTruthy());
    expect(document.querySelector('[data-structural-staged-note="true"]')).toBeTruthy();
    expect(screen.getByText('N/A (solid)')).toBeTruthy();
  });

  it('badges stale committed telemetry when live geometry changes after a committed run, even if a rerun fails or is running', async () => {
    await runCommittedFlight();
    render(<><ThermalPanel /><StructuralPanel /></>);
    await waitFor(() => expect(screen.getByText(/Normal load F_N/i)).toBeTruthy());
    expect(document.querySelector('[data-thermal-stale-telemetry="true"]')).toBeNull();
    expect(document.querySelector('[data-structural-stale-telemetry="true"]')).toBeNull();

    const tube = useProjectStore.getState().project.vehicle.components.find((c) => c.type === 'bodytube')!;
    act(() => consoleActions.setComponent(tube.id, { length: tube.length + 0.05 }, 'Extend body tube'));
    await waitFor(() => {
      expect(document.querySelector('[data-thermal-stale-telemetry="true"]')).toBeTruthy();
      expect(document.querySelector('[data-structural-stale-telemetry="true"]')).toBeTruthy();
    });

    // Drive useAnalysisStore.records.flight.status (what useFreshness actually reads) to
    // 'running' and then 'failed' while the prior committed run remains displayed.
    act(() => {
      const prev = useAnalysisStore.getState().records.flight!;
      useAnalysisStore.setState((s) => ({
        records: { ...s.records, flight: { ...prev, status: 'running' } },
      }));
    });
    expect(document.querySelector('[data-thermal-stale-telemetry="true"]')).toBeTruthy();
    expect(document.querySelector('[data-structural-stale-telemetry="true"]')).toBeTruthy();

    act(() => {
      const prev = useAnalysisStore.getState().records.flight!;
      useAnalysisStore.setState((s) => ({
        records: { ...s.records, flight: { ...prev, status: 'failed', error: 'rerun failed' } },
      }));
    });
    expect(document.querySelector('[data-thermal-stale-telemetry="true"]')).toBeTruthy();
    expect(document.querySelector('[data-structural-stale-telemetry="true"]')).toBeTruthy();
  });

  it('discloses omitted unknown-CNalpha components when stability reports unknown confidence', async () => {
    const nose = useProjectStore.getState().project.vehicle.components.find((c) => c.type === 'nosecone')!;
    const stub = activeTestEngine();
    const base = stub.invoke;
    stub.invoke = async (cmd, args, options) => {
      const res = await base(cmd, args, options);
      if ((cmd === 'calculate_stability' || cmd === 'stability') && res && typeof res === 'object') {
        const stab = res as { contributions?: Array<Record<string, unknown>> };
        return {
          ...stab,
          contributions: (stab.contributions ?? []).map((row) =>
            row.id === 'nc' ? { ...row, cna: undefined } : row,
          ),
        };
      }
      return res;
    };
    act(() => consoleActions.setComponent(nose.id, { length: nose.length + 0.017 }, 'Cache-bust unknown CNalpha'));
    render(<StructuralPanel />);
    await waitFor(() => expect(document.querySelector('[data-structural-unknown-cna="true"]')).toBeTruthy());
    expect(document.querySelector('[data-structural-unknown-cna="true"]')?.textContent).toContain('Nose cone');
  });

  it('refuses evaluation when the experimental candidate flight model is selected', () => {
    useProjectStore.setState({
      project: { ...useProjectStore.getState().project, flightModel: candidateSelection() },
    });
    render(<StructuralPanel />);
    expect(document.querySelector('[data-structural-candidate-refusal="true"]')).toBeTruthy();
    expect(screen.queryByLabelText('Structural screening max-Q (kPa)')).toBeNull();
  });
});
