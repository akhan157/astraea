// @vitest-environment jsdom
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RecoveryMapPanel } from './RecoveryMapPanel';
import { useProjectStore } from '../../state/project';
import { MAX_FLIGHT_LOG_BYTES } from '../../io/flightLogs';

describe('Wave 3a — RecoveryMapPanel offline UI, fail-closed landing & branch honesty', () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders offline tactical recovery map with strictly Engineering model provenance, suppresses unavailable landing, and validates anemometer & hazard branch', () => {
    const initialWind = useProjectStore.getState().project.workspace.launch.windSpeedMps;
    render(<RecoveryMapPanel />);

    expect(screen.getByText('3D Terrain Recovery Map & Field Recovery')).toBeTruthy();
    expect(document.querySelector('[data-offline-tactical-map="true"]')).not.toBeNull();
    expect(document.querySelector('[data-recovery-map-disclaimer="true"]')?.textContent).toMatch(
      /Engineering model/i,
    );

    // Strictly Engineering model — never Benchmarked
    const text = document.body.textContent ?? '';
    expect(text).toContain('Engineering model');
    expect(text).not.toContain('Benchmarked');

    // No landed flight yet -> predicted lat/lon must read Unavailable (NOT pad 0,0) and walk-out links must be withheld
    expect(document.querySelector('[data-predicted-latlon="true"]')?.textContent).toBe('Unavailable');
    expect(document.querySelector('[data-walkout-unavailable="true"]')).not.toBeNull();

    // Switching to an uncomputed off-nominal hazard branch must show unavailable notice (never relabeling nominal data)
    const branchSelect = screen.getByLabelText('Hazard envelope branch');
    fireEvent.change(branchSelect, { target: { value: 'ballistic' } });
    expect(document.querySelector('[data-branch-unavailable="true"]')).not.toBeNull();
    expect(document.querySelector('[data-kde-90-area="true"]')?.textContent).toBe('Run this case');

    // Clicking Apply pad wind with empty fields must fail closed with validation warning and NOT zero the wind!
    const applyWindBtn = screen.getByRole('button', { name: /Apply pad wind/i });
    fireEvent.click(applyWindBtn);
    expect(document.querySelector('[data-anemometer-status="warn"]')).not.toBeNull();
    expect(useProjectStore.getState().project.workspace.launch.windSpeedMps).toBe(initialWind);

    // Save site metadata & local DEM reference honestly (no fake "airplane-mode ready" satellite tile claim)
    const saveMetaBtn = screen.getByRole('button', { name: /Save site for offline use/i });
    fireEvent.click(saveMetaBtn);
    expect(document.querySelector('[data-site-metadata-saved="true"]')?.textContent).toMatch(
      /no offline satellite tiles cached/i,
    );

    // Adding a keep-out zone with 0 ensemble samples must report Unavailable (0 samples), not green 0.0%
    const addKoBtn = screen.getByRole('button', { name: /Add keep-out zone/i });
    fireEvent.click(addKoBtn);
    expect(document.querySelector('[data-keepout-unavailable="true"]')?.textContent).toMatch(/0 samples/i);
    expect(document.querySelector('[data-svg-keepout="keepout-1"]')).not.toBeNull();
  });

  it('rejects oversized FAA SUA GeoJSON uploads before reading file contents', async () => {
    render(<RecoveryMapPanel />);
    const input = screen.getByLabelText('Import FAA SUA GeoJSON') as HTMLInputElement;
    const textSpy = vi.fn(async () => '{}');
    const oversized = {
      name: 'huge-sua.geojson',
      size: MAX_FLIGHT_LOG_BYTES + 1,
      text: textSpy,
    } as unknown as File;

    fireEvent.change(input, { target: { files: [oversized] } });

    await waitFor(() => {
      expect(screen.getByText(/Airspace GeoJSON exceeds the 16 MB size limit/i)).toBeTruthy();
    });
    expect(textSpy).not.toHaveBeenCalled();
  });

  it('offers local offline .pmtiles file selection when offline-pmtiles imagery is chosen', () => {
    render(<RecoveryMapPanel />);
    const basemap = screen.getByLabelText('Recovery map basemap source');
    fireEvent.change(basemap, { target: { value: 'offline-pmtiles' } });
    expect(screen.getByLabelText('Local PMTiles archive file')).toBeTruthy();
  });

  it('renders cleanly when globalThis.localStorage throws SecurityError', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
    try {
      expect(() => render(<RecoveryMapPanel />)).not.toThrow();
      expect(screen.getByText('3D Terrain Recovery Map & Field Recovery')).toBeTruthy();
    } finally {
      if (original) Object.defineProperty(globalThis, 'localStorage', original);
    }
  });
});
