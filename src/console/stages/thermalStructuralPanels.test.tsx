// @vitest-environment jsdom
import { describe, expect, it, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ThermalPanel } from './ThermalPanel';
import { StructuralPanel } from './StructuralPanel';
import { AERO_THERMAL_DISCLAIMER } from '../../aero/thermalScreening';
import { STRUCTURAL_SCREENING_DISCLAIMER } from '../../aero/structuralLoads';

afterEach(cleanup);

describe('ThermalPanel (M 0–6 aerothermal screening UI)', () => {
  it('renders Engineering model provenance, material table, high-thermal warning at M=4.0, and fails closed above M=6.0', () => {
    render(<ThermalPanel />);
    expect(screen.getByText('Engineering model')).toBeTruthy();
    expect(screen.getByText(AERO_THERMAL_DISCLAIMER)).toBeTruthy();
    expect(screen.getAllByText(/Aluminum 6061-T6/i).length).toBeGreaterThan(0);

    const machInput = screen.getByLabelText('Thermal screening Mach');
    fireEvent.change(machInput, { target: { value: '4.0' } });
    expect(document.querySelector('[data-thermal-high-warning="true"]')).toBeTruthy();

    fireEvent.change(machInput, { target: { value: '6.5' } });
    expect(document.querySelector('[data-thermal-out-of-scope="true"]')).toBeTruthy();
  });
});

describe('StructuralPanel (Max-Q bending & NASA SP-8007 buckling UI)', () => {
  it('renders Engineering model provenance, buckling table, and shows caution banner under extreme Max-Q', () => {
    render(<StructuralPanel />);
    expect(screen.getByText('Engineering model')).toBeTruthy();
    expect(screen.getByText(STRUCTURAL_SCREENING_DISCLAIMER)).toBeTruthy();
    expect(screen.getAllByText(/SP-8007/i).length).toBeGreaterThan(0);

    const qInput = screen.getByLabelText('Structural screening max-Q (kPa)');
    const aoaInput = screen.getByLabelText('Structural screening gust AoA (deg)');
    fireEvent.change(aoaInput, { target: { value: '20' } });
    fireEvent.change(qInput, { target: { value: '4000' } });
    expect(document.querySelector('[data-structural-caution="true"]')).toBeTruthy();
  });
});
