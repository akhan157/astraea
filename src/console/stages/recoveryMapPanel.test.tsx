// @vitest-environment jsdom
import { describe, expect, it, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { RecoveryMapPanel } from './RecoveryMapPanel';

describe('Wave 3a — RecoveryMapPanel offline UI & provenance contract', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('renders offline tactical recovery map with strictly Engineering model provenance & caches site pack', () => {
    render(<RecoveryMapPanel />);

    expect(screen.getByText('3D Terrain Recovery Map & Field Recovery')).toBeTruthy();
    expect(document.querySelector('[data-offline-tactical-map="true"]')).not.toBeNull();
    expect(document.querySelector('[data-recovery-map-disclaimer="true"]')?.textContent).toMatch(
      /Engineering model/i,
    );

    // Must render two Engineering model provenance pills (nominal + conditional hazard) and zero Benchmarked pills
    const text = document.body.textContent ?? '';
    expect(text).toContain('Engineering model');
    expect(text).not.toContain('Benchmarked');

    // Cache launch site offline and confirm airplane-mode readiness banner appears
    const cacheBtn = screen.getByRole('button', { name: /Cache site offline/i });
    fireEvent.click(cacheBtn);
    expect(document.querySelector('[data-offline-pack-ready="true"]')).not.toBeNull();

    // Add keep-out zone and verify UI updates cleanly
    const addKoBtn = screen.getByRole('button', { name: /Add keep-out zone/i });
    fireEvent.click(addKoBtn);
    expect(screen.getByText(/Keep-out zone 1/i)).toBeTruthy();
  });
});
