// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { BatesPanel } from './BatesPanel';

afterEach(cleanup);

describe('BatesPanel (2.1 coupled Saint-Robert Labs)', () => {
  it('renders coupled chamber pressure, burn time, total impulse, and sparklines with Labs pill', () => {
    render(<BatesPanel />);
    expect(screen.getByText('Labs').getAttribute('data-provenance-tier')).toBe('labs');
    expect(screen.getByTestId('pressure-sparkline')).toBeTruthy();
    expect(screen.getByTestId('burn-area-sparkline')).toBeTruthy();
    const peakPc = parseFloat(screen.getByTestId('peak-chamber-pressure').textContent ?? '0');
    const burnTime = parseFloat(screen.getByTestId('burn-time').textContent ?? '0');
    const impulse = parseFloat(screen.getByTestId('total-impulse').textContent ?? '0');
    expect(peakPc).toBeGreaterThan(1.0);
    expect(peakPc).toBeLessThan(15.0);
    expect(burnTime).toBeGreaterThan(0.5);
    expect(impulse).toBeGreaterThan(500);
    expect(screen.getByTestId('full-web').textContent).toBe('18.0 mm');
  });

  it('switches propellant presets and updates coupled pressure & Isp', () => {
    render(<BatesPanel />);
    const apcpIsp = parseFloat(screen.getByTestId('delivered-isp').textContent ?? '0');
    fireEvent.click(screen.getByRole('button', { name: /KNSU/i }));
    const knsuIsp = parseFloat(screen.getByTestId('delivered-isp').textContent ?? '0');
    expect(apcpIsp).toBeGreaterThan(200);
    expect(knsuIsp).toBeGreaterThan(110);
    expect(knsuIsp).toBeLessThan(apcpIsp);
  });

  it('applies CEA recipe thermo feed (c*/gamma/density) when provided', () => {
    render(<BatesPanel recipeThermo={{ cstar: 1480.5, gamma: 1.195, density: 1810 }} />);
    fireEvent.click(screen.getByRole('button', { name: /Use recipe c\*\/γ/i }));
    expect((screen.getByLabelText('Characteristic velocity c* (m/s)') as HTMLInputElement).value).toBe('1480.5');
    expect((screen.getByLabelText('Specific heat ratio gamma') as HTMLInputElement).value).toBe('1.1950');
    expect((screen.getByLabelText('Propellant density (kg/m^3)') as HTMLInputElement).value).toBe('1810');
  });

  it('fails closed on unstable Saint-Robert exponent n >= 1 and degenerate geometry', () => {
    render(<BatesPanel />);
    fireEvent.change(screen.getByLabelText('Saint-Robert exponent n'), { target: { value: '1.05' } });
    expect(screen.getByRole('alert').textContent).toMatch(/0 <= n < 1/);
    expect(screen.queryByTestId('pressure-sparkline')).toBeNull();

    fireEvent.change(screen.getByLabelText('Saint-Robert exponent n'), { target: { value: '0.35' } });
    fireEvent.change(screen.getByLabelText('Grain core diameter (mm)'), { target: { value: '60' } });
    expect(screen.getByRole('alert').textContent).toMatch(/outerDiameter must exceed coreDiameter/);
  });
});
