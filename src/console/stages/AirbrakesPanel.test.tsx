// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useProjectStore } from '../../state/project';
import { AirbrakesPanel, EXAMPLE_AIRBRAKES_PRESET, parseAirbrakes } from './AirbrakesPanel';

const TABLE = '0, 0.1, 0\n0, 0.9, 0\n1, 0.1, 1.1\n1, 0.9, 1.3';

describe('air-brake panel (coverage-10pct R10)', () => {
  beforeEach(() => useProjectStore.getState().newProject());
  afterEach(cleanup);

  it('parses a full grid into levels × Mach and a schedule', () => {
    const ab = parseAirbrakes({ areaCm2: '100', table: TABLE, mode: 'schedule', schedule: '4, 0\n5, 1\n9, 0', target: '', band: '', override: false });
    expect(ab.refAreaM2).toBeCloseTo(0.01, 12);
    expect(ab.levels).toEqual([0, 1]);
    expect(ab.machs).toEqual([0.1, 0.9]);
    expect(ab.cd).toEqual([[0, 0], [1.1, 1.3]]);
    expect(ab.schedule).toEqual([[4, 0], [5, 1], [9, 0]]);
  });

  it('refuses an incomplete grid and a falling schedule with the reason', () => {
    expect(() => parseAirbrakes({ areaCm2: '100', table: '0, 0.1, 0\n1, 0.9, 1', mode: 'target', schedule: '', target: '1000', band: '', override: false })).toThrow(/every level at every Mach/);
    expect(() => parseAirbrakes({ areaCm2: '100', table: TABLE, mode: 'schedule', schedule: '5, 1\n4, 0', target: '', band: '', override: false })).toThrow(/must rise/);
  });

  it('applies a target-apogee setup to the project as one step', () => {
    render(<AirbrakesPanel />);
    fireEvent.change(screen.getByLabelText('Air-brake reference area'), { target: { value: '80' } });
    fireEvent.change(screen.getByLabelText('Air-brake CD table'), { target: { value: TABLE } });
    fireEvent.click(screen.getByLabelText('Target apogee'));
    fireEvent.change(screen.getByLabelText('Air-brake target apogee'), { target: { value: '1500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    const ab = useProjectStore.getState().project.vehicle.airbrakes;
    expect(ab?.targetApogeeM).toBe(1500);
    expect(ab?.refAreaM2).toBeCloseTo(0.008, 12);
  });

  it('populates a valid subsonic/transonic starter preset on "Load example table" and applies cleanly', () => {
    render(<AirbrakesPanel />);
    fireEvent.click(screen.getByRole('button', { name: /Load example table/i }));
    expect((screen.getByLabelText('Air-brake reference area') as HTMLInputElement).value).toBe(EXAMPLE_AIRBRAKES_PRESET.areaCm2);
    expect(screen.getByTestId('airbrakes-validation').textContent).toMatch(/Valid table: 3 levels × 4 Mach values/);

    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    const ab = useProjectStore.getState().project.vehicle.airbrakes;
    expect(ab?.levels).toEqual([0, 0.5, 1]);
    expect(ab?.machs).toEqual([0.1, 0.5, 0.85, 1.1]);
    expect(ab?.schedule).toEqual([[3.5, 0], [4, 1], [11, 1], [12, 0]]);
  });
});
