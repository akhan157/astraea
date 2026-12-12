import { projectKeyOf } from '../application/revisions';
import { readProjectArchive, writeProjectArchive } from '../formats/projectArchive';
import { pickFile, projectFileName, saveProjectTo } from '../io/files';
import { adoptProject, exportableProject, totalStagedCount, useProjectStore } from './project';
import { beginArchiveReview, useProjectIo } from './projectIo';
import { assessRestoreSafety, MAX_REVISIONS_PER_PROJECT, persistNewArchiveHistory, useRevisionStore } from './revisionStore';

function currentHistory() {
  useRevisionStore.getState().syncForCurrentProject();
  const state = useRevisionStore.getState();
  if (state.storageMode === 'corrupted') throw new Error('Recover unreadable revision history first.');
  return state.ledger;
}

export async function downloadProjectArchive() {
  if (totalStagedCount()) throw new Error('Apply or discard staged changes before archiving.');
  const ledger = currentHistory();
  const project = exportableProject();
  const name = projectFileName(project.vehicle.name).replace(/\.astraea\.json$/, '.astraea-archive.json');
  const text = await writeProjectArchive(project, ledger);
  const result = await saveProjectTo(name, text, 'application/json');
  if (result.via === 'cancelled') return 'Archive download cancelled.';
  return result.via === 'browser' ? 'Check your downloads for the archive snapshot.' : `Saved archive snapshot as ${result.name}.`;
}

export async function reviewProjectArchive(pick = () => pickFile('.json')) {
  const checkDocument = beginArchiveReview();
  const ledger = currentHistory();
  function checkReplacement() {
    checkDocument();
    if (currentHistory() !== ledger) throw new Error('History changed. Review the archive again.');
    const safety = assessRestoreSafety(ledger);
    if (safety.runningAnalysis || safety.hasStagedDrafts) {
      throw new Error('Finish running analyses and apply or discard staged changes before importing.');
    }
    return safety.hasUnsavedChanges;
  }

  const file = await pick();
  if (!file) return null;
  const archive = await readProjectArchive(file);
  const { project, ledger: history } = archive;
  if (history.revisions.length > MAX_REVISIONS_PER_PROJECT) throw new Error('Too many archived revisions.');
  return {
    unsaved: checkReplacement(),
    currentName: useProjectStore.getState().project.vehicle.name,
    name: project.vehicle.name,
    notes: project.experimentNotes?.length ?? 0,
    teamName: project.team?.name,
    reviewCount: project.team?.reviews.length ?? 0,
    cases: project.cases.length,
    logs: project.linkedFlights?.length ?? 0,
    evidence: project.evidenceRefs.length,
    variants: history.variants.length,
    revisions: history.revisions.length,
    confirm() {
      checkReplacement();
      const copy = { ...project, historySlotId: 'archive-' + crypto.randomUUID() };
      const projectKey = projectKeyOf(copy);
      // Keep immutable snapshot bytes and link IDs. Restore always binds the
      // snapshot to the active historySlotId, never to its source slot.
      persistNewArchiveHistory({
        ...history, projectKey,
        variants: history.variants.map(v => ({ ...v, projectKey })),
        revisions: history.revisions.map(r => ({ ...r, projectKey })),
      });
      adoptProject(copy);
      useRevisionStore.getState().syncForCurrentProject();
      useProjectIo.setState({ report: null, status: null });
    },
  };
}
