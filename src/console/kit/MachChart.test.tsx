// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { MachChart } from './MachChart';

afterEach(cleanup);

const reference = {
  id: 'ref', label: 'Reference', color: 'gray', dash: true,
  points: [{ x: 0, y: 7.5 }, { x: 0.8, y: 7.5 }],
};

it('fits the reference, reads its interior and stops at its actual endpoint', () => {
  const props = { series: [reference], ariaLabel: 'Slope', onHoverMach: () => {} };
  const { rerender } = render(<MachChart {...props} hoverMach={0.4} />);
  expect(screen.getByText('Mach')).toBeTruthy();
  expect(screen.getByText('0.8')).toBeTruthy();
  expect(screen.getByText('7.50', { selector: 'span' })).toBeTruthy();
  expect(screen.queryByText('M 3.11')).toBeNull();
  rerender(<MachChart {...props} xMax={6} hoverMach={1.4} />);
  expect(screen.getByText('M 3.11')).toBeTruthy();
  expect(screen.queryByText('7.50', { selector: 'span' })).toBeNull();
});

it('includes later samples regardless of point order without filling gaps', () => {
  const samples = { id: 'run', label: 'Run', color: 'blue', dots: true,
    points: [{ x: 4, y: 8 }, { x: 0.2, y: 7 }] };
  render(<MachChart series={[samples, reference]} hoverMach={2} ariaLabel="Slope" onHoverMach={() => {}} />);
  expect(screen.getByText('M 3.11')).toBeTruthy();
  expect(screen.getByRole('img').querySelectorAll('circle')).toHaveLength(2);
  expect(screen.getByText('4')).toBeTruthy();
});
