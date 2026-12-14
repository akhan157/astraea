import { useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { create } from 'zustand';
import type { ProjectEnvelope } from '../../formats/projectJson';
import { useProjectStore, type ConsoleEdit } from '../../state/project';
import { editProject } from '../store';
import { stableStringify } from '../../application/caseResolver';
import { geometryChangedPartIds } from '../diff';

// Pointer samples belong to the inspector and drawing only. Publishing them
// as whole project edits also wakes history, persistence, reports and analysis.
const EMPTY_IDS: readonly string[] = [];

interface SizingPreview {
  edit: ConsoleEdit | null;
  partId: string | null;
  geometryPartIds: readonly string[];
  sample: ProjectEnvelope['vehicle'] | null;
}
export const useSizingPreview = create<SizingPreview>(() => ({ edit: null, partId: null, geometryPartIds: EMPTY_IDS, sample: null }));

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

const SAMPLE_MS = 120;
let gestureId = 0;

export function useSizingGesture(partId: string | null) {
  const active = useRef<{ base: ProjectEnvelope; epoch: number; pointer: number; nextSample: number } | null>(null);
  const trailing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const preview = useSizingPreview(s => s.partId === partId ? s.edit?.project.vehicle : undefined);
  function finish() {
    const gesture = active.current;
    if (!gesture) return;
    active.current = null;
    clearTimeout(trailing.current);
    const { edit } = useSizingPreview.getState();
    useSizingPreview.setState({ edit: null, partId: null, geometryPartIds: EMPTY_IDS, sample: null });
    const store = useProjectStore.getState();
    if (!edit || store.projectEpoch !== gesture.epoch || store.project !== gesture.base) return;
    // Returning to the original size should leave a clean project and no undo step.
    if (stableStringify(edit.project.vehicle.components) === stableStringify(gesture.base.vehicle.components)) return;
    store.editProject({ ...edit, key: `${edit.key}:drag:${++gestureId}` });
  }
  useLayoutEffect(() => {
    const end = (e: PointerEvent) => {
      if (active.current?.pointer === e.pointerId) finish();
    };
    const shortcut = (event: KeyboardEvent) => {
      if (!['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) finish();
    };
    window.addEventListener('lostpointercapture', end, true);
    window.addEventListener('pointerup', end, true);
    window.addEventListener('pointercancel', end, true);
    window.addEventListener('blur', finish);
    window.addEventListener('keydown', shortcut, true);
    return () => {
      window.removeEventListener('lostpointercapture', end, true);
      window.removeEventListener('pointerup', end, true);
      window.removeEventListener('pointercancel', end, true);
      window.removeEventListener('blur', finish);
      window.removeEventListener('keydown', shortcut, true);
      finish();
    };
  }, [partId]);
  function start(e: ReactPointerEvent) {
    if (e.button > 0 || !(e.target instanceof Element) || !e.target.closest('input[type=range], [data-scrub]')) return;
    finish();
    // Finish any typed edit before capturing the drag baseline.
    if (document.activeElement instanceof HTMLInputElement && document.activeElement !== e.target) {
      document.activeElement.blur();
    }
    const { project, projectEpoch, drafts } = useProjectStore.getState();
    const draft = drafts.airframe;
    if (draft.added.length || draft.removed.length || Object.keys(draft.components).length) return;
    active.current = { base: project, epoch: projectEpoch, pointer: e.pointerId, nextSample: 0 };
  }
  function update(label: string, key: string, patch: (project: ProjectEnvelope) => ProjectEnvelope) {
    const gesture = active.current;
    if (!gesture) return editProject(label, key, patch);
    const project = patch(gesture.base);
    // The drawing follows every sample. Tables can refresh more slowly.
    const now = performance.now();
    const sample = now >= gesture.nextSample ? project.vehicle : useSizingPreview.getState().sample;
    clearTimeout(trailing.current);
    if (sample === project.vehicle) gesture.nextSample = now + SAMPLE_MS;
    else {
      // If the pointer pauses, bring the tables up to the held position.
      trailing.current = setTimeout(() => {
        if (active.current !== gesture) return;
        gesture.nextSample = performance.now() + SAMPLE_MS;
        useSizingPreview.setState({ sample: project.vehicle });
      }, gesture.nextSample - now);
    }
    const prev = useSizingPreview.getState();
    const nextGeo = geometryChangedPartIds(gesture.base.vehicle, project.vehicle);
    const geometryPartIds = nextGeo.length === 0 ? EMPTY_IDS : sameIds(prev.geometryPartIds, nextGeo) ? prev.geometryPartIds : nextGeo;
    useSizingPreview.setState({ edit: { label, key, project }, partId, geometryPartIds, sample });
  }
  return { start, update, preview };
}
