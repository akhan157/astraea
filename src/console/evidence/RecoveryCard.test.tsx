/**
 * RecoveryCard surface suite — derived-bay packing strip and shear-pin /
 * black-powder charge sizing (mounted in the Recovery stage).
 *
 *   1. The default bay derives from the vehicle tube; charge mass and the
 *      packing advisory read out with their provenance.
 *   2. Manual entry keeps scratch dimensions with entered provenance.
 *   3. Two chutes in one tube surface as an ambiguity rather than a guess.
 */
// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import { RecoveryCard } from './RecoveryCard';
import { consoleActions } from '../store';
import { useProjectStore } from '../../state/project';
import { resetConsoleState } from '../testFixtures';

function readKv(valueLabel: string): HTMLElement {
  const label = screen.getByText(valueLabel, { selector: 'span' });
  const row = label.closest('div') as HTMLElement;
  const value = Array.from(row.querySelectorAll('span')).find((s) => s.dataset.value !== undefined);
  if (value === undefined) {
    throw new Error(`no value span for ${valueLabel}`);
  }
  return value;
}

function readKvValue(valueLabel: string): string {
  return readKv(valueLabel).getAttribute('data-value') ?? '';
}

describe('RecoveryCard', () => {
  beforeEach(() => {
    resetConsoleState();
    useProjectStore.getState().loadPreset('estesAlpha');
    render(<RecoveryCard />);
  });

  afterEach(() => cleanup());

  it('derives the default bay from the vehicle tube and reads out charge mass plus advisories', () => {
    // Default vehicle (Estes Alpha): 0.311 m tube, 24.1 mm bore, 8 g chute
    // with no packed dims. Derived contract, not manual scratch values.
    expect(readKvValue('Bay volume')).toBe('0.0001');
    // Without a packed length, packed density and advisory are NOT CHECKED (never "LOOSE" while fit is unknown).
    expect(readKvValue('Packed density')).toBe('—');
    expect(screen.getByText('NOT CHECKED')).toBeTruthy();
    expect(screen.queryByText('LOOSE')).toBeNull();
    // No charge until the pins are entered, and none at all for pins this tube cannot take.
    expect(Number.parseFloat(readKvValue('BP mass'))).toBeNaN();
    fireEvent.change(screen.getByLabelText('Shear pin count'), { target: { value: '4' } });
    expect(Number.parseFloat(readKvValue('BP mass'))).toBeNaN();
    expect(screen.getByRole('alert').textContent).toMatch(/too strong for this tube, so no charge is given/);
    fireEvent.change(screen.getByLabelText('Shear pin preset'), { target: { value: '2-56' } });
    fireEvent.change(screen.getByLabelText('Shear pin count'), { target: { value: '1' } });
    expect(Number.parseFloat(readKvValue('BP mass'))).toBeGreaterThan(0);
    expect(screen.queryByRole('alert')).toBeNull();
    // 4F BP empirical constants, full body-tube assumption disclosure, and ground-test warning.
    expect(screen.getByText(/R 119\.2 J\/kg·K · 1837 K/)).toBeTruthy();
    expect(screen.getByText(/full body-tube length/i)).toBeTruthy();
    expect(screen.getByText(/Ground-test every ejection charge before flight/i)).toBeTruthy();
    // Chute has no packed length: the fit is unknown, never "FITS" on an
    // empty stack, and the missing input is named with a way to enter it.
    expect(readKvValue('Clearance')).toBe('UNKNOWN · 1 packed length missing');
    expect(screen.getByText(/has no packed length, so whether everything fits is unknown/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Enter packed length for/ })).toBeTruthy();
  });

  it('computes packed density from the chute packed volume once packedLengthM is entered', () => {
    const vehicle = structuredClone(useProjectStore.getState().project.vehicle);
    const chute = vehicle.components.find((c) => c.type === 'parachute');
    if (chute === undefined || chute.type !== 'parachute') throw new Error('chute missing');
    // 8 g chute packed to 60 mm in 24.1 mm bore -> vol = pi*(0.01205)^2*0.06 = 27.37 cm³ -> 8 / 27.37 = 0.292 g/cm³ (OK band!)
    chute.packedLengthM = 0.06;
    act(() => {
      consoleActions.setVehicle(vehicle, 'Set packed length');
    });
    expect(readKvValue('Packed density')).toBe('0.292');
    expect(screen.getByText('OK')).toBeTruthy();
    expect(readKvValue('Clearance')).toMatch(/^FITS · 251 mm spare$/);
  });

  it('renders the dimensioned strip with entered/assumed/missing provenance', () => {
    // Strip SVG is present and labeled with its construction. The default
    // chute has no packed length, so 0 of 1 items are placed and the fit is unknown.
    expect(screen.getByRole('img', { name: /Bay strip: .*311\.0 mm.*0 placed.*fit unknown/ })).toBeTruthy();
    // Bay dims entered from the tree; chute diameter assumed bore; chute
    // length missing (never guessed).
    expect(screen.getAllByText('ENTERED').length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText('ASSUMED')).toBeTruthy();
    expect(screen.getByText('MISSING')).toBeTruthy();
    expect(readKvValue('Bay length')).toBe('311.0 mm');
    expect(readKvValue('Bay bore')).toBe('⌀24.1 mm');
    // Fit + density are geometry-only: the reliability disclaimer is shown.
    expect(screen.getByText(/packing geometry only — not part of Verify flight checks or deployment reliability/)).toBeTruthy();
  });

  it('manual entry keeps scratch dims with entered provenance', () => {
    fireEvent.change(screen.getByLabelText('Recovery bay'), { target: { value: 'manual' } });
    // Manual inputs return; the strip notes the manual source.
    fireEvent.change(screen.getByLabelText('Bay length m'), { target: { value: '1.000' } });
    expect(screen.getByRole('img', { name: /Bay strip: manual entry/ })).toBeTruthy();
    // Nothing is known about what goes in a typed-in bay, so it never says it fits.
    expect(readKvValue('Clearance')).toMatch(/^NOT CHECKED/);
    expect(readKvValue('Bay volume')).toBe('0.0079');
    expect(screen.getByText('LOOSE')).toBeTruthy();
  });

  it('surfaces duplicate-chute ambiguity instead of guessing an order', () => {
    const vehicle = structuredClone(useProjectStore.getState().project.vehicle);
    const chute = vehicle.components.find((c) => c.type === 'parachute');
    if (chute === undefined) throw new Error('default vehicle must carry a chute');
    vehicle.components.push({ ...chute, id: 'second-chute', name: 'Second chute' });
    act(() => {
      consoleActions.setVehicle(vehicle, 'Duplicate chute');
    });
    try {
      expect(screen.getByText(/2 chutes share this tube/)).toBeTruthy();
      expect(screen.getByText(/stacking order is list order \(assumed\)/)).toBeTruthy();
    } finally {
      act(() => resetConsoleState());
    }
  });
});
