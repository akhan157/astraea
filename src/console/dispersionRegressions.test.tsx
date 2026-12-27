// @vitest-environment jsdom
import { Tooltip } from 'radix-ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { parseWorkspace, toMcEnsembleInput } from '../application/workspace';
import { withWeatherProfile } from '../application/weatherSnapshots';
import { exportableProject, useProjectStore } from '../state/project';
import { useAnalysisStore } from '../state/analysis';
import { toFlightRun } from './data/adapter';
import { consoleActions, currentRunKey, designOf, useConsoleJobs, type FlightPayload } from './store';
import { RecoveryStage } from './stages/Recovery';
import { RecoveryMapPanel } from './stages/RecoveryMapPanel';
import { activeTestEngine, chunkLandings, consoleJobStub, flightResult, resetConsoleState, stubEngine } from './testFixtures';

let teardown: () => void;
beforeEach(() => {
  teardown = stubEngine().teardown;
  resetConsoleState();
  useAnalysisStore.getState().reset();
  consoleJobStub();
});
afterEach(() => { cleanup(); teardown(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const ensemble = () => useProjectStore.getState().project.workspace.ensemble;

describe('vector-wind dispersion settings', () => {
  beforeEach(() => consoleActions.setWorkspace({ ensemble: { ...ensemble(), windUvSigmaMps: 2, windGustFloorMps: 1.5 } }, 'wind'));

  it('survive saving and reopening, and reach the case identity', () => {
    const stored = JSON.parse(JSON.stringify(exportableProject().workspace));
    expect(parseWorkspace(stored).ensemble).toMatchObject({ windUvSigmaMps: 2, windGustFloorMps: 1.5 });
    stored.ensemble.windGustFloorMps = -1;
    expect(() => parseWorkspace(stored)).toThrow(/windGustFloorMps/);
    const wind = { probeAltitudeM: 0, windRows: [], soundingStatus: 'idle' as const, soundingLayers: [] };
    expect(toMcEnsembleInput(ensemble(), wind)).toMatchObject({ windUvSigmaMps: 2, windGustFloorMps: 1.5 });
  });

  it('reach the engine once when a layered wind profile is flown', async () => {
    const layers = [0, 1000, 3000].map((altitudeM) => ({ altitudeM, speedMs: 6, directionFromDeg: 270, tempC: 15, pressureHpa: 1000 }));
    useProjectStore.setState((st) => ({ project: withWeatherProfile(st.project, 'manual', layers, 'manual', '2026-12-05T00:00:00.000Z') }));
    consoleActions.setWindModel('profile', 'wind');
    const sent: Array<Record<string, any>> = [];
    const base = activeTestEngine().invoke;
    activeTestEngine().invoke = (cmd, args, options) => {
      if (cmd === 'run_ensemble_chunk') sent.push((args as { req: Record<string, any> }).req);
      return base(cmd, args, options);
    };
    useConsoleJobs.getState().runMonteCarlo(25);
    await waitFor(() => expect(sent.length).toBeGreaterThan(0));
    expect(sent[0].options.windTable?.length).toBeGreaterThan(0);
    expect(sent[0].sigmas).toMatchObject({ windUvSigmaMps: 2, windGustFloorMps: 1.5 });
    // The engine adds per-layer spreads to these scalars in quadrature.
    expect(sent[0].sigmas).not.toHaveProperty('windLayerSpreads');
  });
});

describe('canopy diameter-basis converter', () => {
  it('works for canopies of a metre and more, and converts only once', () => {
    const run = toFlightRun(flightResult(), useProjectStore.getState().project.vehicle, undefined, currentRunKey()!, 2, 1);
    const s = useProjectStore.getState();
    const token = useAnalysisStore.getState().start('flight', run.inputKey);
    useAnalysisStore.getState().resolve('flight', token, { run, previous: null, design: designOf(s.project, s.mission, s.shearPa) } satisfies FlightPayload);
    const main = s.project.vehicle.components.find((c) => c.type === 'parachute' && c.diameter > 1)!;
    const chute = () => useProjectStore.getState().project.vehicle.components.find((c) => c.id === main.id) as unknown as { diameter: number; cd: number };
    const before = chute();
    render(<Tooltip.Provider><RecoveryStage /></Tooltip.Provider>);
    fireEvent.click(screen.getByText(main.name, { selector: '[role="cell"]' }));
    expect(Number((screen.getByLabelText('Vendor canopy diameter') as HTMLInputElement).value)).toBeCloseTo(before.diameter * 1000, 1);
    const apply = () => screen.getByRole('button', { name: 'Apply laid-flat equivalent' }) as HTMLButtonElement;
    expect(apply().disabled).toBe(false);
    fireEvent.change(screen.getByLabelText('Canopy diameter basis'), { target: { value: 'projected-inflated' } });
    fireEvent.click(apply());
    const once = { ...chute() };
    expect(once.diameter).toBeCloseTo(before.diameter / 0.67, 3);
    fireEvent.click(apply());
    expect(chute().diameter).toBeCloseTo(once.diameter, 3);
    expect(chute().cd).toBeCloseTo(once.cd, 2);
  });
});

describe('recovery map diagnostic cloud', () => {
  it('never leaves the app labeled nominal', async () => {
    const base = activeTestEngine().invoke;
    activeTestEngine().invoke = async (cmd, args, options) => {
      if (cmd !== 'run_ensemble_chunk') return base(cmd, args, options);
      const { runStart, runEnd } = (args as { req: { runStart: number; runEnd: number } }).req;
      const chunk = chunkLandings(runStart, runEnd);
      chunk.runs = chunk.runs!.map((r) => (r.runIndex % 2 === 0 ? r : {
        ...r, outcome: 'unsupported-nominal-touchdown' as const, validity: 'UNKNOWN', offNominalExcursion: true,
        endpoint: { x: r.endpoint!.x * 20, y: r.endpoint!.y * 20 },
      }));
      const odd = chunk.runs.filter((r) => r.outcome !== 'supported-nominal-terminal').length;
      chunk.landings = chunk.runs.map((r) => r.endpoint!);
      chunk.counts = { ...chunk.counts!, supportedNominalTerminal: chunk.runs.length - odd, unsupportedNominalTouchdown: odd };
      return chunk as never;
    };
    useConsoleJobs.getState().runMonteCarlo(ensemble().nRuns);
    await waitFor(() => expect(useConsoleJobs.getState().jobs.mc?.state).toBe('done'));

    const files: Blob[] = [];
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => { files.push(b); return 'blob:x'; }, revokeObjectURL: () => {} }));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(<Tooltip.Provider><RecoveryMapPanel /></Tooltip.Provider>);
    const area = () => document.querySelector('[data-kde-90-area="true"]')!.textContent;
    const exportAll = async () => {
      files.length = 0;
      fireEvent.click(screen.getByRole('button', { name: /KML/ }));
      fireEvent.click(screen.getByRole('button', { name: /GPX/ }));
      await waitFor(() => expect(files).toHaveLength(2));
      return Promise.all(files.map((f) => new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).replace(/<time>.*?<\/time>/g, ''));
        reader.readAsText(f);
      })));
    };
    const nominalArea = area();
    const nominal = await exportAll();
    expect(nominal).toHaveLength(2);
    expect(nominal[0]).toContain('#kde_nominal');
    fireEvent.click(screen.getByLabelText(/All-terminal diagnostic/));
    expect(area()).not.toBe(nominalArea);
    expect(await exportAll()).toEqual(nominal);
  });
});
