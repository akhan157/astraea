// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { FlightRun, Result } from '../data/contract';
import { FlightPose, FlightTimeline } from './FlightTimeline';
import { designOf, type FlightPayload } from '../store';
import {
  STANDARD_GRAVITY,
  flightCsvFilename,
  flightSvgFilename,
  formatFlightCsv,
  formatFlightSvg,
} from './flightExport';
import { WithDock } from './common';
import * as files from '../../io/files';
import { useProjectStore } from '../../state/project';
import { useAnalysisStore } from '../../state/analysis';
import { useSessionStore } from '../../state/session';
import { stubEngine } from '../testFixtures';

const r = (value: number, unit: string): Result => ({ value, unit, confidence: 'modeled' });
const ch = (values: number[], unit: string): Result<number[]> => ({ value: values, unit, confidence: 'modeled' });

function sampleRun(): FlightRun {
  const t = [0, 0.25, 1.0, 2.5, 10.0, 25.0];
  const altitude = [0, 2.5, 48, 220, 547, 0];
  const airspeed = [0, 21, 95, 130, 0.4, 5.2];
  const mach = [0, 0.06, 0.28, 0.38, 0.001, 0.015];
  const accel = [0, 88.26, 78.45, -9.81, -9.81, 0];
  const q = [0, 270, 5500, 10200, 0.1, 16];
  const aoa = [0, 0.5, 1.2, 0.8, 3.1, 0];
  return {
    rev: 1,
    runNumber: 3,
    at: 1700000000000,
    inputKey: 'test-key',
    durationMs: 12,
    manifest: {},
    gates: [],
    terminationReason: 'touchdown',
    summary: {
      validity: 'PASS',
      enveloped: true,
      offNominalExcursion: false,
      apogee: r(547, 'm'),
      apogeeTime: r(10.0, 's'),
      maxSpeed: r(130, 'm/s'),
      maxMach: r(0.38, '1'),
      maxAccelG: r(9.0, 'g'),
      maxQ: r(10200, 'Pa'),
      railExitSpeed: r(21, 'm/s'),
      burnoutAltitude: r(220, 'm'),
      landingSpeed: r(5.2, 'm/s'),
      landingEnergy: r(40, 'J'),
      drift: r(85, 'm'),
      flightTime: r(25.0, 's'),
      weathercockAngleDeg: r(1.2, 'deg'),
      landingNominal: true,
    },
    events: [
      { t: 0, kind: 'ignition', label: 'Ignition', altitude: 0, velocity: 0 },
      { t: 0.25, kind: 'rail_exit', label: 'Rail exit', altitude: 2.5, velocity: 21 },
      { t: 2.5, kind: 'burnout', label: 'Burnout', altitude: 220, velocity: 130 },
      { t: 10.0, kind: 'apogee_drogue', label: 'Apogee', altitude: 547, velocity: 0.4 },
      { t: 25.0, kind: 'touchdown', label: 'Touchdown', altitude: 0, velocity: 5.2 },
    ],
    telemetry: t.map((time, i) => ({
      time,
      position: { x: i * 17, y: i * 5, z: altitude[i] },
      velocity: { x: 3, y: 1, z: airspeed[i] },
      speed: airspeed[i],
      mach: mach[i],
      altitude: altitude[i],
      acceleration: accel[i],
      angularVelocity: { p: 0, q: 0, r: 0 },
      angleOfAttackDeg: aoa[i],
      q: { w: 1, x: 0, y: 0, z: 0 },
      pitchDeg: 90,
      rollDeg: 0,
      yawDeg: 0,
      drag: [0, 2, 18, 42, 0.1, 35][i] ?? 0,
      thrust: [0, 450, 420, 0, 0, 0][i] ?? 0,
      mass: [5.2, 5.1, 4.7, 4.2, 4.2, 4.2][i] ?? 4.2,
      dynamicPressure: q[i],
    })),
    series: {
      t,
      channels: {
        altitude: ch(altitude, 'm'),
        airspeed: ch(airspeed, 'm/s'),
        mach: ch(mach, '1'),
        accel: ch(accel, 'm/s²'),
        q: ch(q, 'Pa'),
        aoa: ch(aoa, 'deg'),
        thrust: ch([0, 450, 420, 0, 0, 0], 'N'),
        drag: ch([0, 2, 18, 42, 0.1, 35], 'N'),
        mass: ch([5.2, 5.1, 4.7, 4.2, 4.2, 4.2], 'kg'),
      },
      attitude: t.map(() => ({ w: 1, x: 0, y: 0, z: 0 })),
      position: t.map(() => ({ x: 0, y: 0, z: 0 })),
    },
  };
}

let teardown: () => void;

beforeEach(() => {
  teardown = stubEngine().teardown;
  useProjectStore.getState().loadPreset('nasaStudent');
  useSessionStore.getState().setConsole({ scrubT: null, units: 'metric', theme: 'dark' });
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  teardown();
});

describe('flight telemetry export helpers', () => {
  it('builds deterministic filenames', () => {
    expect(flightCsvFilename('NASA Student Launch', 3)).toBe('nasa-student-launch-flight-run3.csv');
    expect(flightSvgFilename('NASA Student Launch', 3)).toBe('nasa-student-launch-flight-run3.svg');
    expect(flightCsvFilename('', undefined)).toBe('vehicle-flight.csv');
  });

  it('formats CSV with standard gravity G conversion and all channels', () => {
    const run = sampleRun();
    const csv = formatFlightCsv(run);
    const lines = csv.trim().split('\n');
    expect(lines[0]).toBe('time_s,altitude_m,airspeed_m_s,mach,accel_g,dynamic_pressure_pa,aoa_deg,thrust_n,drag_n,mass_kg');
    expect(lines).toHaveLength(run.series.t.length + 1);
    const secondRow = lines[2].split(',');
    expect(Number(secondRow[0])).toBeCloseTo(0.25, 3);
    expect(Number(secondRow[4])).toBeCloseTo(88.26 / STANDARD_GRAVITY, 2);
  });

  it('generates standalone vector SVG with resolved hex colors (no CSS var())', () => {
    const svg = formatFlightSvg(sampleRun(), {
      units: 'metric',
      channels: ['altitude', 'airspeed', 'mach', 'accel'],
      theme: 'light',
      vehicleName: 'Test & Rocket',
    });
    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('Test &amp; Rocket');
    expect(svg).toContain('Acceleration');
    expect(svg).toContain('Ignition 0.0s');
    expect(svg).toContain('Burnout 2.5s');
    expect(svg).not.toContain('var(--');
  });
});

describe('FlightTimeline interactive telemetry workbench', () => {
  it('renders non-overlapping inline events and toggles extra telemetry channels', () => {
    const run = sampleRun();
    render(<FlightTimeline run={run} />);

    // Non-overlapping inline event strip renders every event as an accessible button
    const strip = document.querySelector('[data-event-strip="inline"]');
    expect(strip).not.toBeNull();
    expect(screen.getByRole('button', { name: /Ignition/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Rail exit/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Burnout/ })).toBeTruthy();

    // Default 5 panes: altitude, speed, mach, dynamic pressure, aoa (5 × 64 + 24 = 344 px)
    expect(document.querySelectorAll('[data-pane-id]')).toHaveLength(5);

    // Toggle Accel (G) on (6 panes) and Dynamic pressure / AoA off (4 panes)
    const accelBtn = screen.getByRole('button', { name: /Accel \(G\)/ });
    const qBtn = screen.getByRole('button', { name: /Dynamic pressure/ });
    const aoaBtn = screen.getByRole('button', { name: /AoA/ });
    expect(accelBtn.getAttribute('aria-pressed')).toBe('false');
    expect(qBtn.getAttribute('aria-pressed')).toBe('true');
    expect(aoaBtn.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(accelBtn);
    expect(accelBtn.getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('[data-pane-id="accel"]')).not.toBeNull();
    expect(document.querySelectorAll('[data-pane-id]')).toHaveLength(6);

    fireEvent.click(qBtn);
    fireEvent.click(aoaBtn);
    expect(document.querySelectorAll('[data-pane-id]')).toHaveLength(4);

    // Clicking an event scrubs the cursor and updates the inline readout
    fireEvent.click(screen.getByRole('button', { name: /Burnout/ }));
    expect(useSessionStore.getState().scrubT).toBe(2.5);
    const readout = document.querySelector('[data-flight-readout="true"]');
    expect(readout?.textContent).toContain('t = 2.50 s');
    expect(readout?.textContent).toContain('220');
  });

  it('exports flight CSV and SVG via saveProjectTo', async () => {
    const saveSpy = vi.spyOn(files, 'saveProjectTo').mockResolvedValue({ via: 'browser', name: 'flight.csv' });
    render(<FlightTimeline run={sampleRun()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Export flight CSV' }));
    await waitFor(() => expect(saveSpy).toHaveBeenCalledTimes(1));
    expect(saveSpy.mock.calls[0][0]).toMatch(/-flight-run3\.csv$/);
    expect(saveSpy.mock.calls[0][1]).toContain('time_s,altitude_m,airspeed_m_s');
    expect(saveSpy.mock.calls[0][2]).toBe('text/csv');

    saveSpy.mockResolvedValueOnce({ via: 'browser', name: 'flight.svg' });
    fireEvent.click(screen.getByRole('button', { name: 'Export flight SVG' }));
    await waitFor(() => expect(saveSpy).toHaveBeenCalledTimes(2));
    expect(saveSpy.mock.calls[1][0]).toMatch(/-flight-run3\.svg$/);
    expect(saveSpy.mock.calls[1][1]).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(saveSpy.mock.calls[1][2]).toBe('image/svg+xml');
  });

  it('shades both S1 and S2 burns, labels multi-stage events, exports booster altitude in SVG, and filters descent events', () => {
    const base = sampleRun();
    const staged: FlightRun = {
      ...base,
      events: [
        { t: 0, kind: 'ignition', label: 'Ignition', altitude: 0, velocity: 0 },
        { t: 1.0, kind: 'burnout', label: 'Burnout', altitude: 48, velocity: 95 },
        { t: 1.2, kind: 'stage_separation', label: 'Stage separation', altitude: 65, velocity: 90 },
        { t: 1.5, kind: 'stage_ignition', label: 'Stage ignition', altitude: 92, velocity: 85 },
        { t: 2.5, kind: 'burnout', label: 'Burnout', altitude: 220, velocity: 130 },
        { t: 10.0, kind: 'apogee_drogue', label: 'Apogee · drogue', altitude: 547, velocity: 0.4 },
        { t: 25.0, kind: 'touchdown', label: 'Touchdown', altitude: 0, velocity: 5.2 },
      ],
      boosterTrajectory: {
        separationTime: 1.2,
        separationAltitude: 65,
        apogeeAltitude: 110,
        apogeeTime: 3.1,
        landingPosition: { x: 20, y: 10, z: 0 },
        landingDistance: 22.4,
        landingVelocity: 18.0,
        impactTime: 12.0,
        descentTime: 10.8,
        boosterMass: 0.3,
        hasRecovery: false,
        terminated: true,
        points: [
          { time: 1.2, x: 2, y: 1, altitude: 65, speed: 90 },
          { time: 3.1, x: 10, y: 5, altitude: 110, speed: 15 },
          { time: 12.0, x: 20, y: 10, altitude: 0, speed: 18 },
        ],
      },
    };

    const tl = render(<FlightTimeline run={staged} />);
    expect(tl.container.querySelectorAll('[data-burn-highlight="true"]')).toHaveLength(2);
    expect(screen.getByRole('button', { name: /S1 Burnout/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /S1 Stage separation/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /S2 Burnout/ })).toBeTruthy();
    tl.unmount();

    const svg = formatFlightSvg(staged, { units: 'metric', channels: ['altitude', 'airspeed'], includeBooster: true });
    expect(svg).toContain('data-series="booster-altitude"');
    expect(svg).toContain('S1 Burnout 1.0s');
    expect(svg).toContain('S2 Burnout 2.5s');
    expect((svg.match(/data-burn-highlight="true"/g) ?? []).length).toBe(2);

    const descentView = render(<FlightTimeline run={staged} descent />);
    const strip = descentView.container.querySelector('[data-event-strip="inline"]');
    expect(strip?.textContent).toContain('Apogee');
    expect(strip?.textContent).toContain('Touchdown');
    expect(strip?.textContent).not.toContain('Burnout');
    expect(strip?.textContent).not.toContain('Stage separation');
    expect(descentView.container.querySelector('[data-pane-overlay="altitude"]')).toBeNull();
    descentView.unmount();
  });
});

describe('WithDock hideMain mode (Flight 3D pose collapse)', () => {
  it('hides main pane and expands dock to full height when hideMain is true', () => {
    const { rerender } = render(
      <WithDock storageKey="pose-test" hideMain={false} main={<div data-testid="pose-pane">3D</div>} tabs={[{ id: 't', label: 'Timeline', body: <div>Charts</div> }]} />,
    );
    expect(screen.getByTestId('pose-pane')).toBeTruthy();

    rerender(
      <WithDock storageKey="pose-test" hideMain={true} main={<div data-testid="pose-pane">3D</div>} tabs={[{ id: 't', label: 'Timeline', body: <div>Charts</div> }]} />,
    );
    expect(screen.queryByTestId('pose-pane')).toBeNull();
    expect(screen.getByText('Charts')).toBeTruthy();
  });
});

describe('FlightPose Classic 3D flight playback controls', () => {
  it('defaults to Full flight, Whole flight camera, Auto/1x/4x/10x speeds, and renders scrubber event markers', () => {
    const run = sampleRun();
    // Seed a committed run so FlightPose reads its committed design.
    useProjectStore.getState().loadPreset('nasaStudent');
    const st = useProjectStore.getState();
    const token = useAnalysisStore.getState().start('flight', run.inputKey);
    useAnalysisStore.getState().resolve('flight', token, {
      run,
      previous: null,
      design: designOf(st.project, st.mission, st.shearPa),
    } satisfies FlightPayload);

    const { container } = render(<FlightPose run={run} />);

    // Full flight is checked by default and the scrubber spans full flight (25 s), not apogee*1.08.
    const fullCheckbox = screen.getByRole('checkbox', { name: 'Full flight' }) as HTMLInputElement;
    expect(fullCheckbox.checked).toBe(true);
    const scrubber = screen.getByLabelText('Flight scrubber') as HTMLInputElement;
    expect(Number(scrubber.max)).toBe(25);

    // Event markers render on the scrubber track.
    const markers = container.querySelectorAll('[data-scrubber-events] [data-event-marker]');
    expect(markers.length).toBeGreaterThanOrEqual(3);
    expect(container.querySelector('[data-event-marker="burnout"]')).not.toBeNull();
    expect(container.querySelector('[data-event-marker="apogee_drogue"]')).not.toBeNull();
    expect(container.querySelector('[data-event-marker="touchdown"]')).not.toBeNull();

    // Playback speed segmented control exposes Auto, 1×, 4×, 10×.
    for (const label of ['Auto', '1×', '4×', '10×']) {
      expect(screen.getByRole('radio', { name: label })).toBeTruthy();
    }
    fireEvent.click(screen.getByRole('radio', { name: '10×' }));
    expect(screen.getByRole('radio', { name: '10×' }).getAttribute('aria-checked')).toBe('true');

    // Camera mode segmented control exposes Whole flight (default), Ride along, and From the pad.
    const root = container.firstElementChild as HTMLElement;
    expect(root.getAttribute('data-flight-camera')).toBe('whole');
    expect(screen.getByRole('radio', { name: 'Whole flight' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('radio', { name: 'Ride along' }));
    expect(root.getAttribute('data-flight-camera')).toBe('ride');
    fireEvent.click(screen.getByRole('radio', { name: 'From the pad' }));
    expect(root.getAttribute('data-flight-camera')).toBe('pad');

    // Unchecking Full flight restricts the scrubber range to ascent (~apogeeTime * 1.08).
    fireEvent.click(fullCheckbox);
    expect(fullCheckbox.checked).toBe(false);
    expect(Number(scrubber.max)).toBeCloseTo(10.8, 3);
  });
});
