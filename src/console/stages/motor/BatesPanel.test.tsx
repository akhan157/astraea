// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { BatesPanel } from './BatesPanel';

afterEach(cleanup);

describe('BatesPanel (2.0 geometry-only Labs)', () => {
  it('renders burn area, full web, and progressivity with a Labs pill and no fake Pc', () => {
    render(<BatesPanel />);
    expect(screen.getByText('Labs').getAttribute('data-provenance-tier')).toBe('labs');
    expect(screen.getByTestId('burn-area-sparkline')).toBeTruthy();
    expect(parseFloat(screen.getByTestId('peak-burn-area').textContent ?? '0')).toBeGreaterThan(0);
    expect(screen.getByTestId('full-web').textContent).toBe('18.0 mm');
    expect(screen.queryByTestId('peak-chamber-pressure')).toBeNull();
    expect(screen.getByText(/Geometry-only trace/)).toBeTruthy();
  });

  it('rejects degenerate geometry where core >= outer diameter', () => {
    render(<BatesPanel />);
    fireEvent.change(screen.getByLabelText('Grain core diameter (mm)'), { target: { value: '60' } });
    expect(screen.getByRole('alert').textContent).toMatch(/outerDiameter must exceed coreDiameter/);
    expect(screen.queryByTestId('burn-area-sparkline')).toBeNull();
  });
});
