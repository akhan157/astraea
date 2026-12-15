// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { Tooltip } from 'radix-ui';
import { PartInspector } from './Inspector';
import { useGates } from '../gates';
import { consoleActions } from '../store';
import { useProjectStore } from '../../state/project';
import { useSessionStore } from '../../state/session';
import type { BodyTubeComponent, TrapezoidFinSetComponent } from '../../core/types';
import { resetConsoleState, stubEngine } from '../testFixtures';

let teardown: () => void;

beforeEach(() => {
  teardown = stubEngine().teardown;
  resetConsoleState();
  useProjectStore.getState().loadPreset('estesAlpha');
});

afterEach(() => {
  cleanup();
  teardown();
  resetConsoleState();
});

describe('Part sizing limits and invalidation UX', () => {
  it('constrains the fin-span slider to scale-appropriate soft bounds on a small rocket', () => {
    const fins = useProjectStore.getState().project.vehicle.components.find((c) => c.type === 'trapezoidfinset')!;
    useSessionStore.getState().setSelectedId(fins.id);
    render(<Tooltip.Provider><PartInspector /></Tooltip.Provider>);
    const slider = screen.getByRole('slider', { name: 'Span slider' }) as HTMLInputElement;
    // Estes Alpha OD is ~24.8 mm; soft slider max should stay ~100 mm instead of the 1000 mm generic ceiling.
    expect(Number(slider.max)).toBeLessThanOrEqual(120);
  });

  it('shows an inline warning and live caution gate when fin span exceeds realistic proportions', () => {
    const fins = useProjectStore.getState().project.vehicle.components.find((c) => c.type === 'trapezoidfinset') as TrapezoidFinSetComponent;
    useSessionStore.getState().setSelectedId(fins.id);
    act(() => {
      consoleActions.setComponent(fins.id, { span: 0.35 } as Partial<TrapezoidFinSetComponent>, 'Oversized fin span');
    });
    render(<Tooltip.Provider><PartInspector /></Tooltip.Provider>);
    expect(document.querySelector('[data-geometry-sanity="warning"]')).not.toBeNull();
    const { result } = renderHook(() => useGates());
    const sanityGate = result.current.find((g) => g.id === 'geometry_sanity');
    expect(sanityGate?.status).toBe('caution');
  });

  it('shows a red invalidation alert and fails Verify live when fin root chord exceeds host tube length', () => {
    const tube = useProjectStore.getState().project.vehicle.components.find((c) => c.type === 'bodytube') as BodyTubeComponent;
    const fins = useProjectStore.getState().project.vehicle.components.find((c) => c.type === 'trapezoidfinset') as TrapezoidFinSetComponent;
    useSessionStore.getState().setSelectedId(fins.id);
    act(() => {
      consoleActions.setComponent(fins.id, { rootChord: tube.length + 0.2 } as Partial<TrapezoidFinSetComponent>, 'Impossible fin root chord');
    });
    render(<Tooltip.Provider><PartInspector /></Tooltip.Provider>);
    expect(document.querySelector('[data-geometry-sanity="error"]')).not.toBeNull();
    const { result } = renderHook(() => useGates());
    const sanityGate = result.current.find((g) => g.id === 'geometry_sanity');
    expect(sanityGate?.status).toBe('fail');
  });
});
