// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_RIC_BYTES } from '../../../formats/ricParser';
import { BatesPanel } from './BatesPanel';

const MULTI_REGIME_RIC = `data:
  config:
    ambPressure: 101325.0
  grains:
  - properties:
      coreDiameter: 0.030
      diameter: 0.098
      inhibitedEnds: Neither
      length: 0.150
    type: BATES
  nozzle:
    efficiency: 0.94
    exit: 0.060
    throat: 0.025
  propellant:
    density: 1750.0
    name: MultiTab APCP
    tabs:
    - a: 0.0000436
      cstar: 1510.0
      k: 1.21
      n: 0.35
    - a: 0.0000510
      cstar: 1510.0
      k: 1.21
      n: 0.42
`;

const SECOND_RIC = MULTI_REGIME_RIC.replace('MultiTab APCP', 'FastWin APCP').replace('length: 0.150', 'length: 0.220');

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

  it('refuses oversized .ric files BEFORE reading file bytes into memory', async () => {
    render(<BatesPanel />);
    const textSpy = vi.fn(async () => MULTI_REGIME_RIC);
    const hugeFile = {
      name: 'huge.ric',
      size: MAX_RIC_BYTES + 1,
      text: textSpy,
    } as unknown as File;
    const input = screen.getByLabelText('Import OpenMotor .ric file');
    fireEvent.change(input, { target: { files: [hugeFile] } });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/exceeds the 2 MB/i));
    expect(textSpy).not.toHaveBeenCalled();
  });

  it('displays .ric parser warnings, locks manual controls while .ric is active, and restores them via Return to manual editor', async () => {
    render(<BatesPanel />);
    const input = screen.getByLabelText('Import OpenMotor .ric file');
    const file = new File([MULTI_REGIME_RIC], 'multi.ric', { type: 'text/yaml' });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(screen.getByTestId('ric-active-banner')).toBeTruthy());
    expect(screen.getByTestId('ric-warnings').textContent).toMatch(/2 pressure-regime burn-rate tabs/i);

    const fieldset = screen.getByTestId('bates-manual-controls') as HTMLFieldSetElement;
    expect(fieldset.disabled).toBe(true);
    expect((screen.getByLabelText('Grain outer diameter (mm)') as HTMLInputElement).matches(':disabled')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: /Return to manual editor/i }));
    expect(screen.queryByTestId('ric-active-banner')).toBeNull();
    expect(fieldset.disabled).toBe(false);
    expect((screen.getByLabelText('Grain outer diameter (mm)') as HTMLInputElement).matches(':disabled')).toBe(false);
  });

  it('enforces latest-wins ordering when competing .ric uploads resolve out of order', async () => {
    render(<BatesPanel />);
    const input = screen.getByLabelText('Import OpenMotor .ric file');
    let resolveSlow!: (v: string) => void;
    const slowPromise = new Promise<string>((r) => { resolveSlow = r; });
    const slowFile = { name: 'slow.ric', size: MULTI_REGIME_RIC.length, text: () => slowPromise } as unknown as File;
    const fastFile = { name: 'fast.ric', size: SECOND_RIC.length, text: async () => SECOND_RIC } as unknown as File;

    fireEvent.change(input, { target: { files: [slowFile] } });
    fireEvent.change(input, { target: { files: [fastFile] } });

    await waitFor(() => expect(screen.getByTestId('ric-active-banner').textContent).toMatch(/fast\.ric/));
    resolveSlow(MULTI_REGIME_RIC);
    // Give microtasks a tick and verify stale slow upload did NOT overwrite fast upload
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId('ric-active-banner').textContent).toMatch(/fast\.ric/);
    expect(screen.getByTestId('ric-active-banner').textContent).not.toMatch(/slow\.ric/);
  });
});
