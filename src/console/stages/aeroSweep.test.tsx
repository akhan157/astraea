// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useProjectStore } from '../../state/project';
import * as files from '../../io/files';
import { installTestEngine, stabilityAnalysis } from '../testFixtures';
import { AeroControls } from './AeroControls';
import { aeroSweepCsvFilename, formatAeroSweepCsv, summaryMachRows, type AeroSweepPoint } from './aeroSweep';

const FULL_SWEEP_OFF = Array.from({ length: 41 }, (_, i) => {
  const mach = +(i * 0.1).toFixed(1);
  const bump = mach >= 0.8 && mach <= 1.3 ? 0.25 * Math.exp(-((mach - 1.05) ** 2) / 0.04) : 0;
  return { mach, totalCd: 0.35 + bump, cp: 1.2 + (mach > 1 ? 0.08 * Math.min(1, mach - 1) : 0) };
});
const FULL_SWEEP_ON = FULL_SWEEP_OFF.map((p) => ({ ...p, totalCd: Math.max(0.2, p.totalCd - 0.04) }));

let teardown: (() => void) | null = null;

beforeEach(() => {
  useProjectStore.getState().loadPreset('nasaStudent');
  cleanup();
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  teardown?.();
  teardown = null;
});

describe('aeroSweep CSV formatting & helpers', () => {
  it('formats the full Mach sweep to standard CSV with fixed columns', () => {
    const pts: AeroSweepPoint[] = [
      { mach: 0.0, off: 0.35, on: 0.31, cp: 1.2 },
      { mach: 1.0, off: 0.61234, on: 0.57123, cp: 1.24567 },
    ];
    const csv = formatAeroSweepCsv(pts);
    expect(csv).toBe(
      'mach,cd_power_off,cd_power_on,cp_m\n' +
      '0.000,0.35000,0.31000,1.20000\n' +
      '1.000,0.61234,0.57123,1.24567\n',
    );
  });

  it('omits CP values when cpSupported is false and includes cn_alpha when supplied', () => {
    const pts: AeroSweepPoint[] = [
      { mach: 0.5, off: 0.4, on: 0.36, cp: Number.NaN, cnAlpha: 12.3456 },
    ];
    const csv = formatAeroSweepCsv(pts, { cpSupported: false });
    expect(csv).toBe(
      'mach,cd_power_off,cd_power_on,cp_m,cn_alpha\n' +
      '0.500,0.40000,0.36000,,12.3456\n',
    );
  });

  it('derives a slugified filename and extracts the 5 summary Mach rows', () => {
    expect(aeroSweepCsvFilename('NASA Student Launch')).toBe('nasa-student-launch-aero.csv');
    expect(aeroSweepCsvFilename('')).toBe('vehicle-aero.csv');
    const full: AeroSweepPoint[] = FULL_SWEEP_OFF.map((p, i) => ({
      mach: p.mach,
      off: p.totalCd,
      on: FULL_SWEEP_ON[i].totalCd,
      cp: p.cp,
    }));
    expect(summaryMachRows(full).map((r) => r.mach)).toEqual([0.5, 0.9, 1.2, 2, 3]);
  });
});

describe('AeroControls Mach sweep workbench & CSV export', () => {
  it('renders CD(Mach) and CP(Mach) SVG charts across the full sweep alongside the 5-row summary table and exports full CSV', async () => {
    teardown = installTestEngine(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'stability') return stabilityAnalysis();
      if (cmd === 'aero_curves_pair') return [FULL_SWEEP_OFF, FULL_SWEEP_ON].map(dragCurves => ({ dragCurves }));
      if (cmd === 'aero_curves') {
        return {
          dragCurves: args?.motorBurning ? FULL_SWEEP_ON : FULL_SWEEP_OFF,
          breakdownUnavailable: false,
        };
      }
      return {};
    }).teardown;

    const saveSpy = vi.spyOn(files, 'saveProjectTo').mockResolvedValue({ via: 'browser', name: 'aero.csv' });

    render(<AeroControls />);
    const table = await screen.findByRole('table', { name: 'Aerodynamic coefficient preview' });
    // Existing 5-row summary table stays intact.
    expect(table.querySelectorAll('tbody tr').length).toBe(5);

    // Full Mach sweep SVG plots render both CD(Mach) series and CP(Mach).
    const cdChart = screen.getByRole('img', { name: /Drag coefficient CD versus Mach/i });
    const cpChart = screen.getByRole('img', { name: /Center of pressure CP/i });
    expect(cdChart.querySelector('[data-series="cd-power-off"]')?.getAttribute('d')).toContain('M');
    expect(cdChart.querySelector('[data-series="cd-power-on"]')?.getAttribute('d')).toContain('M');
    expect(cpChart.querySelector('[data-series="cp-mach"]')?.getAttribute('d')).toContain('M');
    expect(screen.getByText(/Full sweep: 41 points/i)).toBeTruthy();
    expect(document.querySelector('[data-aero-model-caption="true"]')?.textContent).toContain('Differs on steep boattails subsonically');
    expect(document.querySelector('[data-aero-model-caption="true"]')?.textContent).not.toContain('Identical ≤ M 0.80');
    expect(document.querySelector('[data-atmosphere-note="true"]')?.textContent).toContain('US76 atmosphere (0–1000 km; >100 km rarefied)');
    expect(cdChart.querySelector('[data-extrapolated-band="true"]')).not.toBeNull();

    // Pointer hover updates the live Mach/Cd/CP readout.
    vi.spyOn(cdChart, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 460,
      height: 152,
      right: 460,
      bottom: 152,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    fireEvent.pointerMove(cdChart, { clientX: 247 });
    expect(document.querySelector('[data-aero-sweep-readout]')?.textContent).toMatch(/^M 2\.00 · Cd off /);

    // 1-click CSV export writes the full 41-point sweep.
    const exportBtn = screen.getByRole('button', { name: 'Export aero CSV' });
    fireEvent.click(exportBtn);
    await waitFor(() => expect(saveSpy).toHaveBeenCalledTimes(1));
    const [filename, content, mime] = saveSpy.mock.calls[0];
    expect(filename).toMatch(/-aero\.csv$/);
    expect(mime).toBe('text/csv');
    const lines = String(content).trim().split('\n');
    expect(lines[0]).toBe('mach,cd_power_off,cd_power_on,cp_m');
    expect(lines.length).toBe(42); // header + 41 Mach points
  });
});
