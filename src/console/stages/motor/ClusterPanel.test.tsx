// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CERTIFIED_MOTORS } from '../../../propulsion/motorDatabase';
import { useProjectStore } from '../../../state/project';
import { ClusterPanel } from './ClusterPanel';

const C6 = CERTIFIED_MOTORS.estes_c6;

describe('motor cluster tool (coverage-10pct R9)', () => {
  beforeEach(() => useProjectStore.getState().newProject());
  afterEach(cleanup);

  it('saves a symmetric cluster as one derived motor record and selects it', () => {
    render(<ClusterPanel base={C6} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save as new motor' }));
    const state = useProjectStore.getState();
    const rec = Object.values(state.motors).find((r) => r.motor.designation.startsWith('3×'));
    expect(rec?.provenance.source).toBe('derived');
    expect(rec?.motor.totalImpulse).toBeCloseTo(3 * C6.totalImpulse, 9);
  });

  it('refuses a single off-axis motor with the reason', () => {
    render(<ClusterPanel base={C6} />);
    fireEvent.change(screen.getByTestId('cluster-ring'), { target: { value: '1' } });
    fireEvent.click(screen.getByTestId('cluster-centre'));
    expect(screen.getByTestId('cluster-error').textContent).toMatch(/asymmetric/);
    expect(screen.getByRole('button', { name: 'Save as new motor' }).hasAttribute('disabled')).toBe(true);
  });
});
