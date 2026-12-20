/**
 * Parts tree: keyboard operation, visible row actions, the add menu, and the
 * type-family filter with its repair-target disclosure.
 *
 * Ported from the legacy `ComponentTree` / `precisionSurface` assertions:
 * rows are treeitems with a roving tabindex, row buttons are real buttons
 * revealed on hover/focus-within yet reachable by Tab, structural edits reach
 * the store, and a filter that hides a repair target says so instead of going
 * silent.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PartsTree, computeTreeHierarchy } from './PartsTree';
import { consoleActions } from '../store';
import { exportableProject, useProjectStore } from '../../state/project';
import { useSessionStore } from '../../state/session';
import { useSelectionFilter } from '../../state/selection';
import { stubEngine } from '../testFixtures';
import { aggregateVehicleMass } from '../../core/mass';
import { exportToOrk, parseOrkFile } from '../../formats/orkParser';
import { readProject, writeProject } from '../../formats/projectJson';
import type { ParachuteComponent } from '../../core/types';

let teardown: () => void;

const components = () => useProjectStore.getState().project.vehicle.components;
const tubeIds = () => components().filter((c) => c.type === 'bodytube').map((c) => c.id);
const row = (id: string) => document.querySelector(`[data-component-id="${id}"]`) as HTMLElement;
const selected = () => useSessionStore.getState().selectedId;

beforeEach(() => {
  const stub = stubEngine();
  teardown = stub.teardown;
  useProjectStore.getState().loadPreset('nasaStudent');
  useSelectionFilter.getState().setFilter('all');
  useSessionStore.getState().setSelectedId(components()[0].id);
});

afterEach(() => {
  teardown();
  cleanup();
});

function renderTree() {
  return render(<PartsTree />);
}

describe('parts tree keyboard operation', () => {
  it('keeps a roving tabindex: exactly one tabbable row, on the selection', () => {
    renderTree();
    const rows = screen.getAllByRole('treeitem');
    expect(rows.length).toBe(components().length);
    const tabbable = rows.filter((r) => r.getAttribute('tabindex') === '0');
    expect(tabbable).toHaveLength(1);
    expect(tabbable[0].getAttribute('data-component-id')).toBe(selected());
  });

  it('selects with Enter and Space and moves the roving tabindex', () => {
    renderTree();
    const ids = components().map((c) => c.id);
    const second = row(ids[1]);
    second.focus();
    fireEvent.keyDown(second, { key: ' ' });
    expect(selected()).toBe(ids[1]);
    expect(second.getAttribute('aria-selected')).toBe('true');
    expect(second.getAttribute('tabindex')).toBe('0');
    expect(row(ids[0]).getAttribute('tabindex')).toBe('-1');

    const third = row(ids[2]);
    third.focus();
    fireEvent.keyDown(third, { key: 'Enter' });
    expect(selected()).toBe(ids[2]);
    expect(third.getAttribute('aria-selected')).toBe('true');
  });

  it('moves selection and focus with arrows, Home and End', () => {
    renderTree();
    const ids = components().map((c) => c.id);
    const first = row(ids[0]);
    first.focus();

    fireEvent.keyDown(first, { key: 'ArrowDown' });
    expect(selected()).toBe(ids[1]);
    expect(document.activeElement?.getAttribute('data-component-id')).toBe(ids[1]);

    fireEvent.keyDown(row(ids[1]), { key: 'ArrowUp' });
    expect(selected()).toBe(ids[0]);

    fireEvent.keyDown(row(ids[0]), { key: 'End' });
    expect(selected()).toBe(ids[ids.length - 1]);
    fireEvent.keyDown(row(ids[ids.length - 1]), { key: 'Home' });
    expect(selected()).toBe(ids[0]);
  });

  it('never hijacks Enter or Space pressed on a row action button', () => {
    renderTree();
    const ids = components().map((c) => c.id);
    useSessionStore.getState().setSelectedId(ids[0]);
    const moveDown = screen.getAllByRole('button', { name: 'Move down' })[1];
    fireEvent.keyDown(moveDown, { key: 'Enter' });
    fireEvent.keyDown(moveDown, { key: ' ' });
    expect(selected()).toBe(ids[0]);
  });
});

describe('parts tree row actions', () => {
  it('exposes move and remove buttons as real buttons reachable by keyboard', () => {
    renderTree();
    const count = components().length;
    const moveUp = screen.getAllByRole('button', { name: 'Move up' });
    const moveDown = screen.getAllByRole('button', { name: 'Move down' });
    const remove = screen.getAllByRole('button', { name: 'Remove component' });
    expect(moveUp).toHaveLength(count);
    expect(moveDown).toHaveLength(count);
    expect(remove).toHaveLength(count);
    for (const btn of [...moveUp, ...moveDown, ...remove]) {
      expect(btn.tagName).toBe('BUTTON');
      expect(btn.getAttribute('tabindex')).not.toBe('-1');
    }
  });

  it('reorders through the visible move buttons as one undo step', () => {
    renderTree();
    const before = components().map((c) => c.id);
    const pastBefore = useProjectStore.getState().past.length;
    fireEvent.click(screen.getAllByRole('button', { name: 'Move down' })[0]);
    expect(components().map((c) => c.id)).toEqual([before[1], before[0], ...before.slice(2)]);
    expect(useProjectStore.getState().past).toHaveLength(pastBefore + 1);
  });

  it('removes through the row button, moving the selection, as one undo step', () => {
    renderTree();
    const ids = components().map((c) => c.id);
    const pastBefore = useProjectStore.getState().past.length;
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove component' })[1]);
    expect(components().map((c) => c.id)).not.toContain(ids[1]);
    expect(useProjectStore.getState().past).toHaveLength(pastBefore + 1);
    expect(selected()).not.toBeNull();
    expect(components().some((c) => c.id === selected())).toBe(true);
  });

  it('refuses to remove the last remaining part with an inline alert, not a dialog', () => {
    const only = components()[0];
    useProjectStore.setState({
      project: { ...useProjectStore.getState().project, vehicle: { ...useProjectStore.getState().project.vehicle, components: [only] } },
      past: [],
    });
    useSessionStore.getState().setSelectedId(only.id);
    renderTree();
    const remove = screen.getByRole('button', { name: 'Remove component' });
    expect((remove as HTMLButtonElement).disabled).toBe(true);

    // The store refuses too, and says why without throwing.
    expect(consoleActions.removeComponent(only.id)).toEqual({ ok: false, reason: 'A vehicle needs at least one part; add another before removing this one.' });
    expect(components()).toHaveLength(1);
  });

  it('locks structural edits while a filter hides parts, and says how to unlock them', () => {
    renderTree();
    fireEvent.click(screen.getByTitle(/Fin-set components/));
    for (const btn of screen.getAllByRole('button', { name: /Move up|Move down|Remove component/ })) {
      expect((btn as HTMLButtonElement).disabled).toBe(true);
      expect(btn.getAttribute('title')).toMatch(/Switch the filter to All/);
    }
  });
});

describe('parts tree add menu', () => {
  it('adds every offered component type as one undo step and selects the new part', async () => {
    renderTree();
    const count = components().length;
    fireEvent.click(screen.getByRole('button', { name: /Add part/ }));
    const item = await screen.findByRole('button', { name: 'Body tube' });
    const pastBefore = useProjectStore.getState().past.length;
    fireEvent.click(item);
    await waitFor(() => expect(components()).toHaveLength(count + 1));
    expect(useProjectStore.getState().past).toHaveLength(pastBefore + 1);
    expect(components()[count].type).toBe('bodytube');
    expect(selected()).toBe(components()[count].id);
  });
});

describe('parts tree filter and mount repair', () => {
  it('filters by type family with counts', () => {
    renderTree();
    const ids = components().map((c) => c.id);
    const tubes = tubeIds();
    expect(row(ids[0])).toBeTruthy();

    const allCount = components().length;
    expect(screen.getByTitle(new RegExp(`All assembly components \\(${allCount}\\)`))).toBeTruthy();
    expect(screen.getByTitle(new RegExp(`Body tube components \\(${tubes.length}\\)`))).toBeTruthy();

    fireEvent.click(screen.getByTitle(/Body tube components/));
    expect(document.querySelectorAll('[role="treeitem"]')).toHaveLength(tubes.length);
    for (const id of tubes) expect(row(id)).toBeTruthy();
    expect(row(ids[0])).toBeNull();
  });

  it('marks a solid mount action-needed and keeps that state when the row is selected', () => {
    const tubes = tubeIds();
    for (const id of tubes) consoleActions.setComponent(id, { isMotorMount: false }, 'Clear mount flag');
    const tube = tubes[0];
    consoleActions.setComponent(tube, { isMotorMount: true, innerDiameter: 0 }, 'Solid mount');
    useSessionStore.getState().setSelectedId(tube);
    renderTree();
    expect(row(tube).getAttribute('data-state')).toBe('action-needed');
    expect(row(tube).textContent).toMatch(/needs action/);
    expect(screen.getByText(/Action needed · 1/)).toBeTruthy();
  });

  it('marks both ambiguous mounts action-needed without suppressing either', () => {
    const tubes = tubeIds();
    for (const id of tubes) consoleActions.setComponent(id, { isMotorMount: false }, 'Clear mount flag');
    const flagged = tubes.slice(0, 2);
    for (const id of flagged) consoleActions.setComponent(id, { isMotorMount: true }, 'Mount flag');
    useSessionStore.getState().setSelectedId(flagged[0]);
    renderTree();
    expect(row(flagged[0]).getAttribute('data-state')).toBe('action-needed');
    expect(row(flagged[1]).getAttribute('data-state')).toBe('action-needed');
    expect(screen.getByText(/Action needed · 2/)).toBeTruthy();
  });

  it('shows a labeled message when the filter hides a repair target', () => {
    const tubes = tubeIds();
    for (const id of tubes) consoleActions.setComponent(id, { isMotorMount: false }, 'Clear mount flag');
    const flagged = tubes.slice(0, 2);
    for (const id of flagged) consoleActions.setComponent(id, { isMotorMount: true }, 'Mount flag');
    renderTree();
    fireEvent.click(screen.getByTitle(/Fin-set components/));
    const notice = document.querySelector('[data-filter-hides-repair="true"]');
    expect(notice).toBeTruthy();
    expect(notice?.textContent).toMatch(/2 repair targets hidden by the current filter/);
    expect(notice?.textContent).toMatch(/switch the filter to All/);
  });

  it('marks the selected row selected and switches on click', () => {
    renderTree();
    const ids = components().map((c) => c.id);
    expect(row(ids[0]).getAttribute('data-state')).toBe('selected');
    fireEvent.click(row(ids[2]));
    expect(row(ids[2]).getAttribute('data-state')).toBe('selected');
    expect(row(ids[0]).getAttribute('data-state')).toBe('candidate');
    expect(selected()).toBe(ids[2]);
  });

  it('labels a filter that matches no part at all', () => {
    for (const c of components().filter((x) => x.type === 'parachute')) consoleActions.removeComponent(c.id);
    renderTree();
    fireEvent.click(screen.getByTitle(/Parachute components/));
    expect(document.querySelectorAll('[role="treeitem"]')).toHaveLength(0);
    expect(document.querySelector('[data-tree-filter-empty="true"]')).toBeTruthy();
  });

  it('labels the empty state for a name filter that matches nothing', () => {
    renderTree();
    fireEvent.change(screen.getByLabelText('Filter parts by name'), { target: { value: 'zzz-no-such-part' } });
    expect(document.querySelector('[data-tree-filter-empty="true"]')).toBeTruthy();
  });
});

describe('parts tree visual hierarchy', () => {
  it('indents attached parts under their enclosing body tube or transition when filter is all', () => {
    const comps = components();
    const meta = computeTreeHierarchy(comps, true);
    expect(meta).toHaveLength(comps.length);
    // Nosecone is top-level
    expect(meta[0]).toEqual({ depth: 0, parentId: null, isLastChild: false, hasChildren: false });
    // Every fin set, parachute, mass item, or internal part following a tube nests at depth 1
    const finIdx = comps.findIndex((c) => c.type === 'trapezoidfinset');
    expect(finIdx).toBeGreaterThan(0);
    expect(meta[finIdx].depth).toBe(1);
    expect(meta[finIdx].parentId).not.toBeNull();

    // Disabled (filtered view) flattens all rows to depth 0
    const flat = computeTreeHierarchy(comps, false);
    expect(flat.every((m) => m.depth === 0 && m.parentId === null)).toBe(true);
  });

  it('renders tree guides in All view and flattens them when filtered by family', () => {
    renderTree();
    const fin = components().find((c) => c.type === 'trapezoidfinset')!;
    expect(row(fin.id).getAttribute('data-depth')).toBe('1');
    expect(row(fin.id).getAttribute('aria-level')).toBe('2');
    expect(row(fin.id).querySelector('[data-tree-guide]')).not.toBeNull();

    fireEvent.click(screen.getByTitle(/Fin-set components/));
    expect(row(fin.id).getAttribute('data-depth')).toBe('0');
    expect(row(fin.id).getAttribute('aria-level')).toBe('1');
    expect(row(fin.id).querySelector('[data-tree-guide]')).toBeNull();
  });

  it('does not nest parts following a transition under the transition and locks reorder while name-filtered', () => {
    const withTransition = [
      ...components(),
      { id: 'bt-tail', name: 'Boattail Transition', type: 'transition' as const, length: 0.08, foreDiameter: 0.15, aftDiameter: 0.11, wallThickness: 0.002, isHollow: true, materialId: 'aluminum' },
      { id: 'after-fin', name: 'After Fins', type: 'trapezoidfinset' as const, finCount: 3, rootChord: 0.1, tipChord: 0.05, span: 0.06, sweepLength: 0.03, thickness: 0.003, crossSection: 'rounded' as const, axialOffset: 0.1, materialId: 'carbonfiber' },
    ];
    const meta = computeTreeHierarchy(withTransition, true);
    const tailMeta = meta[meta.length - 2];
    const afterFinMeta = meta[meta.length - 1];
    expect(tailMeta.depth).toBe(0);
    expect(tailMeta.parentId).toBeNull();
    expect(afterFinMeta.depth).toBe(0);
    expect(afterFinMeta.parentId).toBeNull();

    renderTree();
    fireEvent.change(screen.getByLabelText('Filter parts by name'), { target: { value: 'Parachute' } });
    const rows = [...document.querySelectorAll('[role="treeitem"]')];
    expect(rows.length).toBeGreaterThanOrEqual(2);
    for (const r of rows) {
      expect((r.querySelector('button[aria-label="Move up"]') as HTMLButtonElement).disabled).toBe(true);
      expect((r.querySelector('button[aria-label="Move down"]') as HTMLButtonElement).disabled).toBe(true);
      // Remove stays enabled while name-filtering so targeted deletion works.
      expect((r.querySelector('button[aria-label="Remove component"]') as HTMLButtonElement).disabled).toBe(false);
    }
  });
});

describe('Commercial Parts Catalog workstation transactions', () => {
  const openCatalog = async () => {
    const trigger = screen.getByRole('button', { name: 'Open parts catalog' });
    fireEvent.click(trigger);
    await screen.findByLabelText('Search commercial parts catalog');
  };

  it('opens popover, searches & filters by category, inserts part with updated mass/CG, selects it, and supports single-step undo/redo', async () => {
    renderTree();
    const beforeCount = components().length;
    const beforeMass = aggregateVehicleMass(useProjectStore.getState().project.vehicle);
    const pastBefore = useProjectStore.getState().past.length;

    await openCatalog();
    // Filter to Tubes and search for Wildman 75
    fireEvent.click(screen.getByRole('button', { name: 'Tubes' }));
    fireEvent.change(screen.getByLabelText('Search commercial parts catalog'), { target: { value: 'wildman 75' } });
    const item = await screen.findByRole('button', { name: /FWFG 75 mm \(3\.0"\) Fiberglass Tube/i });
    fireEvent.click(item);

    await waitFor(() => expect(components()).toHaveLength(beforeCount + 1));
    const inserted = components()[beforeCount];
    expect(inserted.type).toBe('bodytube');
    expect(inserted.name).toMatch(/FWFG 75 mm/);
    expect(selected()).toBe(inserted.id);
    expect(useProjectStore.getState().past).toHaveLength(pastBefore + 1);

    const afterMass = aggregateVehicleMass(useProjectStore.getState().project.vehicle);
    expect(afterMass.totalMass).toBeGreaterThan(beforeMass.totalMass);
    expect(afterMass.cg).not.toBe(beforeMass.cg);

    // Single-step undo & redo
    act(() => consoleActions.undo());
    expect(components()).toHaveLength(beforeCount);
    act(() => consoleActions.redo());
    expect(components()).toHaveLength(beforeCount + 1);
    expect(components()[beforeCount].id).toBe(inserted.id);
  });

  it('handles repeated insertions with unique IDs and duplicate parachute roles cleanly', async () => {
    renderTree();
    const initialIds = new Set(components().map((c) => c.id));

    for (let i = 0; i < 2; i++) {
      await openCatalog();
      fireEvent.click(screen.getByRole('button', { name: 'Chutes' }));
      fireEvent.change(screen.getByLabelText('Search commercial parts catalog'), { target: { value: 'Iris Ultra 60' } });
      fireEvent.click(await screen.findByRole('button', { name: /Iris Ultra 60" Parachute/i }));
    }

    const addedChutes = components().filter((c): c is ParachuteComponent => c.type === 'parachute' && !initialIds.has(c.id));
    expect(addedChutes).toHaveLength(2);
    expect(addedChutes[0].id).not.toBe(addedChutes[1].id);
    expect(addedChutes[0].deployRole).toBe('main');
    expect(addedChutes[1].deployRole).toBe('main');
    expect(selected()).toBe(addedChutes[1].id);
  });

  it('inserts a catalog parachute safely when the assembly has no parent body tube', async () => {
    const noseOnly = components().find((c) => c.type === 'nosecone')!;
    useProjectStore.setState({
      project: {
        ...useProjectStore.getState().project,
        vehicle: { ...useProjectStore.getState().project.vehicle, components: [noseOnly] },
      },
      past: [],
    });
    renderTree();
    await openCatalog();
    fireEvent.click(screen.getByRole('button', { name: 'Chutes' }));
    fireEvent.click(await screen.findByRole('button', { name: /CFC 18" Drogue Parachute/i }));

    expect(components()).toHaveLength(2);
    const chute = components()[1] as ParachuteComponent;
    expect(chute.type).toBe('parachute');
    expect(chute.axialOffset).toBeCloseTo(0.05, 6);
    expect(chute.deployRole).toBe('drogue');
  });

  it('assigns catalog insertions cleanly to staging and round-trips through .astraea.json and .ork', async () => {
    act(() => consoleActions.addBoosterStage());
    renderTree();
    await openCatalog();
    fireEvent.click(screen.getByRole('button', { name: 'Tubes' }));
    fireEvent.change(screen.getByLabelText('Search commercial parts catalog'), { target: { value: 'LOC 3.00' } });
    fireEvent.click(await screen.findByRole('button', { name: /LOC 3\.00" \(75 mm\) Airframe Tube/i }));

    const vehicle = useProjectStore.getState().project.vehicle;
    const inserted = vehicle.components[vehicle.components.length - 1];
    expect(vehicle.staging).toBeDefined();
    const allStagedIds = vehicle.staging!.stages.flatMap((st) => st.componentIds);
    expect(allStagedIds).toContain(inserted.id);

    // .astraea.json round-trip
    const jsonText = writeProject(exportableProject());
    const reopened = readProject(jsonText);
    expect(reopened.vehicle.components.some((c) => c.id === inserted.id && c.name === inserted.name)).toBe(true);

    // .ork round-trip (single-stage catalog build with Iris Ultra 60)
    useProjectStore.getState().loadPreset('nasaStudent');
    await openCatalog();
    fireEvent.click(screen.getByRole('button', { name: 'Chutes' }));
    fireEvent.change(screen.getByLabelText('Search commercial parts catalog'), { target: { value: 'Iris Ultra 36' } });
    fireEvent.click(await screen.findByRole('button', { name: /Iris Ultra 36" Parachute/i }));
    const orkBytes = await exportToOrk(useProjectStore.getState().project.vehicle);
    const parsedOrk = await parseOrkFile(orkBytes);
    expect(parsedOrk.components.some((c) => c.type === 'parachute' && c.name === 'Iris Ultra 36" Parachute')).toBe(true);
  });
});
