// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { WEATHER_SNAPSHOT_IDS } from '../application/weatherSnapshots';
import { useProjectStore } from '../state/project';
import { useSessionStore } from '../state/session';
import { FlightCard } from './FlightCard';
import { SmallWindowGuard } from './shared';

const BASE_PROJECT = structuredClone(useProjectStore.getState().project);

afterEach(() => {
  cleanup();
  useProjectStore.setState({ project: structuredClone(BASE_PROJECT) });
});

function loadProject(mutate?: (p: typeof BASE_PROJECT) => void) {
  const project = structuredClone(BASE_PROJECT);
  mutate?.(project);
  useProjectStore.setState({ project });
  useSessionStore.setState({ units: 'metric' });
}

describe('FlightCard', () => {
  it('shows surface wind when layered wind profile is inactive', () => {
    loadProject((p) => {
      p.workspace.windModel = undefined;
      p.workspace.launch.windSpeedMps = 4.2;
      p.workspace.launch.windAzimuthDeg = 135;
    });
    render(<FlightCard />);
    expect(screen.getByText('Wind, from').nextElementSibling?.textContent).toContain('4.2');
    expect(screen.getByText('Wind, from').nextElementSibling?.textContent).toContain('135');
  });

  it('shows active layered wind profile count instead of surface wind', () => {
    loadProject((p) => {
      p.workspace.windModel = 'profile';
      p.snapshots = [
        ...p.snapshots,
        {
          id: WEATHER_SNAPSHOT_IDS.manual,
          kind: 'weather',
          createdAt: '2026-01-01T00:00:00.000Z',
          source: 'manual',
          data: [
            { altitudeM: 0, speedMs: 3, directionFromDeg: 90, tempC: 20, pressureHpa: 1013 },
            { altitudeM: 500, speedMs: 7, directionFromDeg: 110, tempC: 17, pressureHpa: 955 },
            { altitudeM: 1500, speedMs: 12, directionFromDeg: 125, tempC: 11, pressureHpa: 846 },
          ],
        },
      ];
    });
    render(<FlightCard />);
    expect(screen.getByText('Wind, from').nextElementSibling?.textContent).toBe('Wind profile, 3 layers');
  });

  it('shows Main opens at for a single parachute with deployRole="main"', () => {
    loadProject((p) => {
      p.workspace.launch.mainDeployAltitudeM = 180;
      const nonChutes = p.vehicle.components.filter((c) => c.type !== 'parachute');
      const mainOnly = p.vehicle.components.find((c) => c.type === 'parachute')!;
      p.vehicle.components = [...nonChutes, { ...mainOnly, name: 'Solo Main', deployRole: 'main' }];
    });
    render(<FlightCard />);
    const mainLabel = screen.getByText('Main opens at');
    expect(mainLabel.nextElementSibling?.textContent).toContain('180');
  });

  it('shows Parachute opens at Apogee for a single non-main parachute', () => {
    loadProject((p) => {
      const nonChutes = p.vehicle.components.filter((c) => c.type !== 'parachute');
      const solo = p.vehicle.components.find((c) => c.type === 'parachute')!;
      p.vehicle.components = [...nonChutes, { ...solo, name: 'Apogee Chute', deployRole: undefined }];
    });
    render(<FlightCard />);
    expect(screen.getByText('Parachute opens at').nextElementSibling?.textContent).toBe('Apogee');
  });
});

describe('SmallWindowGuard', () => {
  it('renders a desktop-window summary dialog with Continue anyway escape hatch', () => {
    loadProject();
    const onContinue = vi.fn();
    render(<SmallWindowGuard onContinue={onContinue} />);
    expect(screen.getByRole('dialog', { name: 'Astraea is designed for a desktop-size window' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Continue anyway' }));
    expect(onContinue).toHaveBeenCalledTimes(1);
  });
});
