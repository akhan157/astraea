// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ProvenancePill } from './ProvenancePill';

afterEach(cleanup);

describe('ProvenancePill', () => {
  it('renders each canonical tier with its data attribute and label', () => {
    render(
      <div>
        <ProvenancePill tier="benchmarked" />
        <ProvenancePill tier="engineering-model" />
        <ProvenancePill tier="labs" />
      </div>,
    );
    expect(screen.getByText('Benchmarked').getAttribute('data-provenance-tier')).toBe('benchmarked');
    expect(screen.getByText('Engineering model').getAttribute('data-provenance-tier')).toBe('engineering-model');
    expect(screen.getByText('Labs').getAttribute('data-provenance-tier')).toBe('labs');
  });
});
