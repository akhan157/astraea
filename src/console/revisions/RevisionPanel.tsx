/**
 * Design-stage project organization panel: named variants, persistent revision
 * history, side-by-side comparison of saved snapshots, safe restore with
 * unsaved-change protection, and provenance/evidence display.
 *
 * Reuses existing session edit checkpoints (`useProjectStore.past` /
 * `undoHistory`) and lets users promote any checkpoint into persistent history
 * or branch a named variant from it.
 */

import { AlertDialog } from 'radix-ui';
import { readHistoryBackup } from '../../state/revisionBackup';
import { saveProjectTo } from '../../io/files';
import { useEffect, useMemo, useState } from 'react';
import { GitBranch, History, RotateCcw, Save, ShieldAlert, Trash2, Download, Upload, ArrowLeftRight } from 'lucide-react';
import {
  buildLiveComparisonSubject,
  compareSubjects,
  subjectFromSnapshot,
  type RevisionSnapshot,
  type SnapshotComparison,
} from '../../application/revisions';
import { verdictCountsText } from '../../application/verificationVerdict';
import { describeEngineIdentity } from '../../engine/identity';
import { formatLocalTimestamp } from '../../formats/localTime';
import { useRevisionRun } from './useRevisionRun';
import { ExperimentNotes } from './ExperimentNotes';
import { TeamReport } from './TeamReport';
import { RevisionDiscussion } from './RevisionDiscussion';
import { TeamPanel } from './TeamPanel';
import { ComparisonView } from './ComparisonView';
import { exportableProject, totalStagedCount, useProjectStore } from '../../state/project';
import {
  useRevisionStore,
  stagedRestoreWarning,
  type BranchSource,
  type RestoreSafetyAssessment,
} from '../../state/revisionStore';
import { undoHistory, useWS } from '../store';
import { C } from '../kit/theme';
import { Button } from '../kit/Fields';
import { Select } from '../kit/Controls';
import { Disclosure } from '../kit/Disclosure';
import { shortcutLabel } from '../../lib/platform';

const CURRENT_SENTINEL = '__current__';

interface PendingRestore {
  kind: 'revision' | 'variant';
  targetId: string;
  targetLabel: string;
  safety: RestoreSafetyAssessment;
}

function EvidenceSummary({ snapshot }: { snapshot: RevisionSnapshot }) {
  const { evidence, metrics, verification } = snapshot;
  return (
    <Disclosure summary="Evidence & provenance">
      <div className="space-y-1 pt-1.5 font-geist-mono text-[10.5px]" style={{ color: C.muted }}>
        <div>Engine: {describeEngineIdentity(evidence.engineIdentity)}</div>
        <div>Flight model: {evidence.flightModelId} · Aero model: {evidence.aeroModelId}</div>
        <div>
          Run status at save: {evidence.runFreshness}
          {metrics.resultsFresh && metrics.validity ? ` · validity ${metrics.validity}` : ' · no current flight outputs attached'}
        </div>
        <div>
          {verification
            ? `Ruleset: ${verification.rulesetLabel} (${verification.rulesetId}) · ${verification.evaluated ? `${verification.verdictTitle} (${verdictCountsText(verification.counts)})` : 'checks not evaluated'}`
            : 'Verification: not recorded (older snapshot)'}
        </div>
        {evidence.linkedRunKey && <div className="break-all">Run input key: {evidence.linkedRunKey}</div>}
        <div>
          Calibration: {evidence.calibrationSummary
            ? `${evidence.calibrationSummary} (${evidence.calibrationActive ? 'active' : 'inactive/retained'})`
            : 'none'}
        </div>
        <div>
          Evidence refs: {evidence.evidenceRefs.length} · Ledger entries: {evidence.ledgerCount} · Saved runs: {evidence.savedCaseCount}
        </div>
        {evidence.evidenceRefs.length > 0 && (
          <ul className="list-disc pl-4">
            {evidence.evidenceRefs.map((ref) => (
              <li key={ref.id}>
                {ref.kind}{ref.sourceFile ? ` · ${ref.sourceFile}` : ''}
                {ref.checksumSha256 ? ` · SHA-256 ${ref.checksumSha256.slice(0, 12)}…` : ''}
              </li>
            ))}
          </ul>
        )}
        <div className="break-all" style={{ color: C.dim }}>Content hash: {snapshot.contentHash}</div>
      </div>
    </Disclosure>
  );
}

function DeleteHistory({ name, count, onDelete }: { name: string; count?: number; onDelete: () => void }) {
  const variant = count !== undefined;
  const label = variant ? 'Delete variant' : 'Delete revision';
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger aria-label={variant ? 'Delete variant ' + name : 'Delete'}
        className="ws-ghost h-6 rounded-md px-2" style={{ color: C.muted }}>
        {variant ? <Trash2 size={12} aria-hidden="true" /> : 'Delete'}
      </AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <AlertDialog.Content className="fixed left-1/2 top-1/2 z-50 w-[min(90vw,24rem)] -translate-x-1/2 -translate-y-1/2 space-y-3 rounded-lg p-5 text-sm shadow-xl"
          style={{ background: C.panel, color: C.fg }}>
          <AlertDialog.Title className="font-semibold [overflow-wrap:anywhere]">{label} “{name}”?</AlertDialog.Title>
          <AlertDialog.Description>
            {variant && <>This removes the variant and {count} saved {count === 1 ? 'checkpoint' : 'checkpoints'}. </>}
            Linked records may show missing references. You cannot undo this deletion.
          </AlertDialog.Description>
          <div className="flex justify-end gap-3">
            <AlertDialog.Cancel className="ws-ghost rounded-md px-3 py-2">Cancel</AlertDialog.Cancel>
            <AlertDialog.Action className="ws-ghost rounded-md px-3 py-2" style={{ color: C.bad }} onClick={onDelete}>
              {label}
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

export function RevisionPanel({ onCompareSnapshot }: { onCompareSnapshot?: (revisionId: string) => void }) {
  const hasDrafts = useProjectStore(() => totalStagedCount() > 0);
  const resetting = useRevisionStore(s => s.resetting);
  const projectEpoch = useProjectStore((s) => s.projectEpoch);
  const project = useProjectStore((s) => s.project);
  const currentLiveRun = useRevisionRun();
  const pastCount = useWS((s) => s.past);
  const futureCount = useWS((s) => s.future);

  const ledger = useRevisionStore((s) => s.ledger);
  const storageMode = useRevisionStore((s) => s.storageMode);
  const storageWarning = useRevisionStore((s) => s.storageWarning);
  const corruptedRaw = useRevisionStore((s) => s.corruptedRaw);
  const lastError = useRevisionStore((s) => s.lastError);
  const syncForCurrentProject = useRevisionStore((s) => s.syncForCurrentProject);
  const saveCheckpoint = useRevisionStore((s) => s.saveCheckpoint);
  const promoteUndoCheckpoint = useRevisionStore((s) => s.promoteUndoCheckpoint);
  const createVariant = useRevisionStore((s) => s.createVariant);
  const renameVariant = useRevisionStore((s) => s.renameVariant);
  const deleteVariant = useRevisionStore((s) => s.deleteVariant);
  const deleteRevision = useRevisionStore((s) => s.deleteRevision);
  const restoreRevision = useRevisionStore((s) => s.restoreRevision);
  const switchVariant = useRevisionStore((s) => s.switchVariant);
  const exportBundleJson = useRevisionStore((s) => s.exportBundleJson);
  const importBundleJson = useRevisionStore((s) => s.importBundleJson);
  const clearCorruptedStorage = useRevisionStore((s) => s.clearCorruptedStorage);

  useEffect(() => {
    syncForCurrentProject();
  }, [projectEpoch, project.vehicle.id, syncForCurrentProject]);

  const [backup, setBackup] = useState<Awaited<ReturnType<typeof readHistoryBackup>>>(null);
  useEffect(() => {
    let active = true;
    setBackup(null);
    if (storageMode === 'localstorage') {
      void readHistoryBackup(ledger.projectKey).then(copy => {
        if (active) setBackup(copy);
      }).catch(() => { /* IndexedDB is optional. */ });
    }
    return () => { active = false; };
  }, [ledger.projectKey, storageMode, projectEpoch]);

  const [revLabel, setRevLabel] = useState('');
  const [revNote, setRevNote] = useState('');
  const [variantName, setVariantName] = useState('');
  const [variantDesc, setVariantDesc] = useState('');
  const [branchSource, setBranchSource] = useState<BranchSource>({ kind: 'current' });
  const [showNewVariant, setShowNewVariant] = useState(false);
  const [renamingVariantId, setRenamingVariantId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [filterMode, setFilterMode] = useState<'active' | 'all'>('active');
  const [pendingRestore, setPendingRestore] = useState<PendingRestore | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [baselineId, setBaselineId] = useState<string>('');
  const [targetId, setTargetId] = useState<string>(CURRENT_SENTINEL);
  const [confirmReset, setConfirmReset] = useState(false);
  const downloadHistory = async (raw?: string) => {
    try {
      const saved = raw === undefined
        ? await saveProjectTo('astraea-revisions.json', exportBundleJson(), 'application/json')
        : await saveProjectTo('astraea-history-recovery.txt', raw);
      setStatusMessage(saved.via === 'cancelled' ? 'Download cancelled.' : `Exported ${saved.name}`);
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : 'Could not export history.');
    }
  };
  const [exportedText, setExportedText] = useState<string | null>(null);
  const [importText, setImportText] = useState('');
  const [showImport, setShowImport] = useState(false);

  const history = useMemo(() => undoHistory(), [pastCount, futureCount]);
  const pastLength = useProjectStore((s) => s.past.length);

  const activeVariant = ledger.variants.find((v) => v.id === ledger.activeVariantId) ?? ledger.variants[0];
  const variantById = useMemo(() => new Map(ledger.variants.map((v) => [v.id, v])), [ledger.variants]);

  const visibleRevisions = useMemo(() => {
    const list = filterMode === 'active'
      ? ledger.revisions.filter((r) => r.variantId === ledger.activeVariantId)
      : ledger.revisions;
    return [...list].reverse();
  }, [ledger.revisions, ledger.activeVariantId, filterMode]);

  const comparison = useMemo<SnapshotComparison | null>(() => {
    if (!baselineId) return null;
    const baseSnap = ledger.revisions.find((r) => r.id === baselineId);
    if (!baseSnap) return null;
    try {
      const baseSubject = subjectFromSnapshot(baseSnap);
      if (targetId === CURRENT_SENTINEL) {
        const liveSubject = buildLiveComparisonSubject(exportableProject(), currentLiveRun);
        return compareSubjects(baseSubject, liveSubject);
      }
      const targetSnap = ledger.revisions.find((r) => r.id === targetId);
      if (!targetSnap) return null;
      return compareSubjects(baseSubject, subjectFromSnapshot(targetSnap));
    } catch {
      return null;
    }
  }, [baselineId, targetId, ledger.revisions, project, currentLiveRun]);

  const handleSaveCheckpoint = () => {
    const label = revLabel.trim() || `Checkpoint ${ledger.revisions.length + 1}`;
    const saved = saveCheckpoint({ label, note: revNote, liveRun: currentLiveRun });
    if (saved) {
      setRevLabel('');
      setRevNote('');
      setStatusMessage(`Saved revision "${saved.label}" in ${activeVariant?.name ?? 'Main'}.`);
    }
  };

  const handleCreateVariant = () => {
    const res = createVariant({
      name: variantName,
      description: variantDesc,
      source: branchSource,
      ...(branchSource.kind === 'current' ? { liveRun: currentLiveRun } : {}),
    });
    if (res.ok) {
      setVariantName('');
      setVariantDesc('');
      setBranchSource({ kind: 'current' });
      setShowNewVariant(false);
      setStatusMessage(branchSource.kind === 'current'
        ? `Created variant "${res.variant.name}" with initial snapshot.`
        : `Created variant "${res.variant.name}". Your working design is unchanged. Restore the new checkpoint to edit that version.`);
    }
  };

  const handleRestoreRequest = (revision: RevisionSnapshot) => {
    const res = restoreRevision(revision.id);
    if (res.ok) {
      setPendingRestore(null);
      setStatusMessage(`Restored "${revision.label}". You can undo this with ${shortcutLabel('undo')}.`);
    } else if ('needsConfirmation' in res && res.needsConfirmation) {
      setPendingRestore({
        kind: 'revision',
        targetId: revision.id,
        targetLabel: revision.label,
        safety: res.safety,
      });
    } else if ('blocked' in res && res.blocked) {
      setStatusMessage(res.reason);
    } else if ('error' in res) {
      setStatusMessage(res.error);
    }
  };

  const handleSwitchVariant = (variantId: string) => {
    const variant = variantById.get(variantId);
    if (!variant) return;
    const res = switchVariant(variantId);
    if (res.ok) {
      setPendingRestore(null);
      setStatusMessage(`Switched to variant "${variant.name}".`);
    } else if ('needsConfirmation' in res && res.needsConfirmation) {
      setPendingRestore({
        kind: 'variant',
        targetId: variantId,
        targetLabel: variant.name,
        safety: res.safety,
      });
    } else if ('blocked' in res && res.blocked) {
      setStatusMessage(res.reason);
    } else if ('error' in res) {
      setStatusMessage(res.error);
    }
  };

  const confirmPendingRestore = (backupBeforeRestore: boolean) => {
    if (!pendingRestore) return;
    const opts = backupBeforeRestore ? { backupBeforeRestore: true } : { force: true };
    const res = pendingRestore.kind === 'revision'
      ? restoreRevision(pendingRestore.targetId, opts)
      : switchVariant(pendingRestore.targetId, opts);
    if (res.ok) {
      const backupMsg = 'backup' in res && res.backup ? ` Saved safety backup "${res.backup.label}".` : '';
      setStatusMessage(`Restored "${pendingRestore.targetLabel}".${backupMsg} Undoable with ${shortcutLabel('undo')}.`);
      setPendingRestore(null);
    } else if ('error' in res) {
      setStatusMessage(res.error);
      setPendingRestore(null);
    }
  };

  return (
    <section aria-label="Variants and revision history" className="space-y-3 p-3 text-[12px]">
      <p style={{ color: C.muted }}>History stays in this browser. Each library copy has its own history when opened. Download a backup to transfer revisions.</p>
      {backup && backup.ledger.projectKey === ledger.projectKey && (
        <div className="flex items-center gap-2 flex-wrap" role="status">
          Recovery copy from {new Date(backup.exportedAt).toLocaleString()} · {backup.ledger.revisions.length} revisions
          <Button small onClick={() => {
            const result = importBundleJson(JSON.stringify(backup));
            setStatusMessage(result.ok ? `Recovered ${result.importedCount} missing revisions.` : result.error);
          }}>Recover missing revisions</Button>
          <Button small onClick={() => setExportedText(JSON.stringify(backup))}>View recovery JSON</Button>
        </div>
      )}
      {storageWarning && (
        <div
          role="status"
          data-storage-mode={storageMode}
          className="flex flex-wrap items-center gap-2 rounded-md px-2.5 py-2 text-[11.5px]"
          style={{
            background: storageMode === 'corrupted' ? 'rgba(239,68,68,0.12)' : 'rgba(245,181,68,0.12)',
            border: `1px solid ${storageMode === 'corrupted' ? C.bad : C.warn}`,
            color: storageMode === 'corrupted' ? C.bad : C.warn,
          }}
        >
          <ShieldAlert size={14} aria-hidden="true" />
          <span className="flex-1">{storageWarning}</span>
          {storageMode === 'memory' && (
            <><Button small onClick={() => setExportedText(exportBundleJson())}>Export JSON backup</Button>
            <Button small onClick={() => void downloadHistory()}>Download JSON backup</Button></>
          )}
          {storageMode === 'corrupted' && (
            <>
              {corruptedRaw && <Button small onClick={() => setExportedText(corruptedRaw)}>Inspect raw backup</Button>}
              {corruptedRaw && <Button small onClick={() => void downloadHistory(corruptedRaw)}>Download original data</Button>}
              {confirmReset ? <>
                <span>Erase revision history and recovery copies for all projects in this browser?</span>
                <Button small onClick={() => setConfirmReset(false)}>Cancel</Button>
                <Button small onClick={async () => {
                  setConfirmReset(false);
                  setStatusMessage(null);
                  if (!await clearCorruptedStorage()) return;
                  setBackup(null);
                  setExportedText(null);
                  setStatusMessage('Erased revision history and recovery copies.');
                }}>Erase all history</Button>
              </> : <Button small disabled={resetting} onClick={() => setConfirmReset(true)}>{resetting ? 'Erasing history…' : 'Reset storage'}</Button>}
            </>
          )}
        </div>
      )}

      {(lastError || statusMessage) && (
        <div role="status" className="rounded px-2.5 py-1.5 text-[11.5px]" style={{ background: C.sunken, border: `1px solid ${C.line}`, color: lastError ? C.bad : C.fg }}>
          {lastError ?? statusMessage}
        </div>
      )}

      {hasDrafts && <p role="alert">{stagedRestoreWarning}</p>}
      {pendingRestore && (
        <div
          role="alertdialog"
          aria-label="Unsaved changes protection"
          className="space-y-2 rounded-md p-3 text-[11.5px]"
          style={{ background: 'rgba(245,181,68,0.10)', border: `1px solid ${C.warn}` }}
        >
          <div className="flex items-center gap-2 font-medium" style={{ color: C.warn }}>
            <ShieldAlert size={14} aria-hidden="true" />
            <span>Unsaved changes detected before restoring "{pendingRestore.targetLabel}"</span>
          </div>
          <ul className="list-disc pl-5 text-[11px]" style={{ color: C.fg }}>
            {pendingRestore.safety.reasons.map((reason) => <li key={reason}>{reason}</li>)}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button primary small disabled={hasDrafts} onClick={() => confirmPendingRestore(true)}>Save backup & restore</Button>
            <Button small disabled={hasDrafts} onClick={() => confirmPendingRestore(false)}>Discard unsaved & restore</Button>
            <Button small onClick={() => setPendingRestore(null)}>Cancel</Button>
          </div>
        </div>
      )}

      {/* Named Variants */}
      <div className="space-y-2 rounded-md p-2.5" style={{ background: C.panel, border: `1px solid ${C.line}` }}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <GitBranch size={13} aria-hidden="true" />
            Named variants ({ledger.variants.length})
          </span>
          <Button small onClick={() => { setBranchSource({ kind: 'current' }); setShowNewVariant((v) => !v); }}>
            {showNewVariant ? 'Cancel new variant' : 'New variant'}
          </Button>
        </div>

        <div className="flex flex-wrap gap-1.5" role="list" aria-label="Design variants">
          {ledger.variants.map((variant) => {
            const active = variant.id === ledger.activeVariantId;
            const count = ledger.revisions.filter((r) => r.variantId === variant.id).length;
            return (
              <div
                key={variant.id}
                role="listitem"
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px]"
                style={{
                  background: active ? `color-mix(in srgb, ${C.accent} 16%, ${C.sunken})` : C.sunken,
                  border: `1px solid ${active ? C.accent : C.line}`,
                }}
              >
                {renamingVariantId === variant.id ? (
                  <span className="inline-flex items-center gap-1">
                    <input
                      aria-label={`Rename variant ${variant.name}`}
                      type="text"
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      className="w-28 rounded px-1 py-0.5 text-[11px]"
                      style={{ background: C.bg, border: `1px solid ${C.line}`, color: C.fg }}
                    />
                    <Button small onClick={() => {
                      const res = renameVariant(variant.id, renameDraft);
                      if (res.ok) {
                        setRenamingVariantId(null);
                        setStatusMessage(`Renamed variant to "${renameDraft.trim()}".`);
                      }
                    }}>Save</Button>
                    <Button small onClick={() => setRenamingVariantId(null)}>Cancel</Button>
                  </span>
                ) : (
                  <>
                    <button
                      type="button"
                      aria-pressed={active}
                      disabled={hasDrafts}
                      onClick={() => handleSwitchVariant(variant.id)}
                      className="font-medium hover:underline"
                      style={{ color: active ? C.fg : C.muted }}
                    >
                      {variant.name}
                    </button>
                    <span className="font-geist-mono text-[10px]" style={{ color: C.muted }}>({count})</span>
                    <button
                      type="button"
                      aria-label={`Rename ${variant.name}`}
                      onClick={() => { setRenamingVariantId(variant.id); setRenameDraft(variant.name); }}
                      className="ml-1 text-[10px] hover:underline"
                      style={{ color: C.muted }}
                    >
                      rename
                    </button>
                    {ledger.variants.length > 1 && (
                      <DeleteHistory key={count} name={variant.name} count={count} onDelete={() => {
                        const res = deleteVariant(variant.id);
                        if (res.ok) {
                          const removed = ledger.revisions.filter(r => r.variantId === variant.id);
                          if (removed.some(r => r.id === baselineId)) setBaselineId('');
                          if (removed.some(r => r.id === targetId)) setTargetId(CURRENT_SENTINEL);
                          setStatusMessage(`Deleted variant "${variant.name}".`);
                        }
                      }} />
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>

        {showNewVariant && (
          <div className="space-y-1.5 rounded p-2" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
            <div className="text-[11px]" style={{ color: C.muted }}>
              Branch source:{' '}
              {branchSource.kind === 'current'
                ? 'Current working design'
                : branchSource.kind === 'revision'
                  ? `Saved revision "${ledger.revisions.find((r) => r.id === branchSource.revisionId)?.label ?? branchSource.revisionId}"`
                  : `Session edit checkpoint #${branchSource.undoIndex + 1}`}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                aria-label="New variant name"
                type="text"
                placeholder="e.g. Heavy fins, J350W trade"
                value={variantName}
                onChange={(e) => setVariantName(e.target.value)}
                className="min-w-[180px] flex-1 rounded px-2 py-1 text-[11.5px]"
                style={{ background: C.bg, border: `1px solid ${C.line}`, color: C.fg }}
              />
              <input
                aria-label="New variant description"
                type="text"
                placeholder="Optional note"
                value={variantDesc}
                onChange={(e) => setVariantDesc(e.target.value)}
                className="min-w-[180px] flex-1 rounded px-2 py-1 text-[11.5px]"
                style={{ background: C.bg, border: `1px solid ${C.line}`, color: C.fg }}
              />
              <Button primary small onClick={handleCreateVariant}>Create variant</Button>
            </div>
          </div>
        )}
      </div>

      {/* Save Checkpoint */}
      <div className="flex flex-wrap items-center gap-2 rounded-md p-2.5" style={{ background: C.panel, border: `1px solid ${C.line}` }}>
        <Save size={13} aria-hidden="true" color={C.muted} />
        <input
          aria-label="Revision checkpoint label"
          type="text"
          placeholder={`Snapshot label in ${activeVariant?.name ?? 'Main'}…`}
          value={revLabel}
          onChange={(e) => setRevLabel(e.target.value)}
          className="min-w-[180px] flex-1 rounded px-2 py-1 text-[11.5px]"
          style={{ background: C.sunken, border: `1px solid ${C.line}`, color: C.fg }}
        />
        <input
          aria-label="Revision checkpoint note"
          type="text"
          placeholder="Optional note / rationale"
          value={revNote}
          onChange={(e) => setRevNote(e.target.value)}
          className="min-w-[160px] flex-1 rounded px-2 py-1 text-[11.5px]"
          style={{ background: C.sunken, border: `1px solid ${C.line}`, color: C.fg }}
        />
        <Button primary small onClick={handleSaveCheckpoint}>Save revision</Button>
      </div>

      {/* Persistent Revision History */}
      <div className="space-y-2 rounded-md p-2.5" style={{ background: C.panel, border: `1px solid ${C.line}` }}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <History size={13} aria-hidden="true" />
            Saved revisions ({visibleRevisions.length})
          </span>
          <div className="ml-auto flex items-center gap-1 text-[11px]">
            <button
              type="button"
              aria-pressed={filterMode === 'active'}
              onClick={() => setFilterMode('active')}
              className="rounded px-2 py-0.5"
              style={{
                background: filterMode === 'active' ? C.hover : 'transparent',
                border: `1px solid ${filterMode === 'active' ? C.lineStrong : C.line}`,
                color: filterMode === 'active' ? C.fg : C.muted,
              }}
            >
              Active variant
            </button>
            <button
              type="button"
              aria-pressed={filterMode === 'all'}
              onClick={() => setFilterMode('all')}
              className="rounded px-2 py-0.5"
              style={{
                background: filterMode === 'all' ? C.hover : 'transparent',
                border: `1px solid ${filterMode === 'all' ? C.lineStrong : C.line}`,
                color: filterMode === 'all' ? C.fg : C.muted,
              }}
            >
              All variants ({ledger.revisions.length})
            </button>
          </div>
        </div>

        {visibleRevisions.length === 0 ? (
          <p className="text-[11.5px]" style={{ color: C.muted }}>
            No saved revisions yet in {filterMode === 'active' ? (activeVariant?.name ?? 'this variant') : 'this project'}. Save a revision above or promote an edit checkpoint below.
          </p>
        ) : (
          <div className="space-y-1.5" role="list" aria-label="Saved revision snapshots">
            {visibleRevisions.map((rev) => {
              const vName = variantById.get(rev.variantId)?.name ?? 'Variant';
              return (
                <div
                  key={rev.id}
                  role="listitem"
                  data-revision-id={rev.id}
                  className="space-y-1 rounded p-2 text-[11.5px]"
                  style={{ background: C.sunken, border: `1px solid ${C.line}` }}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-[12px]">{rev.label}</strong>
                    <span className="rounded px-1.5 py-0.5 font-geist-mono text-[10px]" style={{ background: C.panel, border: `1px solid ${C.line}`, color: C.muted }}>
                      {vName}
                    </span>
                    <span className="rounded px-1.5 py-0.5 text-[10px]" style={{ background: C.panel, color: C.dim }}>
                      {rev.kind}
                    </span>
                    <span className="ml-auto font-geist-mono text-[10.5px]" style={{ color: C.dim }}>
                      {formatLocalTimestamp(rev.createdAt)}
                    </span>
                  </div>
                  {rev.note && <div style={{ color: C.muted }}>{rev.note}</div>}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-geist-mono text-[10.5px]" style={{ color: C.dim }}>
                    <span>{rev.metrics.partCount} parts</span>
                    <span>{rev.metrics.motorDesignation ?? rev.metrics.motorId}</span>
                    {rev.metrics.staticMarginCal !== null && (
                      <span>Margin {rev.metrics.staticMarginCal.toFixed(2)} cal</span>
                    )}
                    {rev.metrics.resultsFresh && rev.metrics.apogeeM !== null ? (
                      <span style={{ color: C.ok }}>
                        Apogee {rev.metrics.apogeeM.toFixed(1)} m{rev.metrics.validity ? ` · ${rev.metrics.validity}` : ''}
                      </span>
                    ) : (
                      <span style={{ color: C.warn }}>
                        Results: {rev.evidence.runFreshness === 'none' ? 'not run' : `${rev.evidence.runFreshness} (omitted)`}
                      </span>
                    )}
                    {rev.metrics.resultsFresh && rev.metrics.descentTimeS !== null && (
                      <span>Descent {rev.metrics.descentTimeS.toFixed(1)} s</span>
                    )}
                    {rev.verification && (
                      <span style={{ color: rev.verification.counts.fail > 0 ? C.bad : C.muted }}>
                        {rev.verification.rulesetLabel} · {rev.verification.verdictTitle}
                      </span>
                    )}
                    {rev.evidence.evidenceRefs.length > 0 && (
                      <span>{rev.evidence.evidenceRefs.length} evidence ref{rev.evidence.evidenceRefs.length === 1 ? '' : 's'}</span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <Button small disabled={hasDrafts} onClick={() => handleRestoreRequest(rev)}>
                      <span className="inline-flex items-center gap-1"><RotateCcw size={11} aria-hidden="true" />Restore</span>
                    </Button>
                    <Button small onClick={() => {
                      setBaselineId(rev.id);
                      setTargetId(CURRENT_SENTINEL);
                      onCompareSnapshot?.(rev.id);
                    }}>
                      <span className="inline-flex items-center gap-1"><ArrowLeftRight size={11} aria-hidden="true" />Compare</span>
                    </Button>
                    <Button small onClick={() => {
                      setBranchSource({ kind: 'revision', revisionId: rev.id });
                      setShowNewVariant(true);
                    }}>
                      <span className="inline-flex items-center gap-1"><GitBranch size={11} aria-hidden="true" />Branch</span>
                    </Button>
                    <DeleteHistory name={rev.label} onDelete={() => {
                      if (deleteRevision(rev.id)) {
                        if (baselineId === rev.id) setBaselineId('');
                        if (targetId === rev.id) setTargetId(CURRENT_SENTINEL);
                        setStatusMessage(`Deleted revision "${rev.label}".`);
                      }
                    }} />
                  </div>
                  <EvidenceSummary snapshot={rev} />
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Side-by-side Saved Snapshot Comparison */}
      {ledger.revisions.length > 0 && (
        <div className="space-y-2 rounded-md p-2.5" style={{ background: C.panel, border: `1px solid ${C.line}` }}>
          <div className="flex flex-wrap items-center gap-2 font-medium">
            <ArrowLeftRight size={13} aria-hidden="true" />
            <span>Compare saved snapshots</span>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11.5px]">
            <label className="flex items-center gap-1.5">
              <span style={{ color: C.muted }}>Baseline</span>
              <Select ariaLabel="Comparison baseline snapshot" value={baselineId} onChange={setBaselineId}>
                <option value="">Select saved revision</option>
                {ledger.revisions.map((r) => (
                  <option key={r.id} value={r.id}>
                    [{variantById.get(r.variantId)?.name ?? 'Variant'}] {r.label}
                  </option>
                ))}
              </Select>
            </label>
            <label className="flex items-center gap-1.5">
              <span style={{ color: C.muted }}>Target</span>
              <Select ariaLabel="Comparison target snapshot" value={targetId} onChange={setTargetId}>
                <option value={CURRENT_SENTINEL}>Current working design</option>
                {ledger.revisions.map((r) => (
                  <option key={r.id} value={r.id}>
                    [{variantById.get(r.variantId)?.name ?? 'Variant'}] {r.label}
                  </option>
                ))}
              </Select>
            </label>
          </div>
          {comparison && <ComparisonView comparison={comparison} />}
        </div>
      )}

      <ExperimentNotes key={projectEpoch} />
      <TeamPanel key={`team-${projectEpoch}`}>
        {(team, author, add) => <>
          <RevisionDiscussion reviews={team.reviews} revisions={ledger.revisions} author={author} onAdd={add} />
          <TeamReport team={team} projectName={project.vehicle.name} revisions={ledger.revisions} />
        </>}
      </TeamPanel>

      {/* Session Edit Checkpoints (existing undo history, promotable to persistent revisions) */}
      <Disclosure summary={`Session edit checkpoints (${history.past.length} undo · ${history.future.length} redo)`}>
        {history.past.length === 0 && history.future.length === 0 ? (
          <div className="py-2 text-[11.5px]" style={{ color: C.muted }}>
            No edits yet. Every edit lands here and can be undone with {shortcutLabel('undo')}.
          </div>
        ) : (
          <div className="py-1 text-[11.5px]">
            {history.past.map((h, i) => {
              const undoIndex = pastLength - 1 - i;
              return (
                <div key={`p${i}`} className="flex flex-wrap items-center gap-2 py-1.5" style={{ borderBottom: `1px solid ${C.line}` }}>
                  <span>{h.label}</span>
                  <span className="ml-auto font-geist-mono text-[10.5px]" style={{ color: C.dim }}>
                    {new Date(h.at).toLocaleTimeString()}
                  </span>
                  <Button small onClick={() => {
                    const saved = promoteUndoCheckpoint(undoIndex);
                    if (saved) setStatusMessage(`Promoted checkpoint to "${saved.label}".`);
                  }}>
                    Save as revision
                  </Button>
                  <Button small onClick={() => {
                    setBranchSource({ kind: 'undo-checkpoint', undoIndex });
                    setShowNewVariant(true);
                  }}>
                    Branch
                  </Button>
                </div>
              );
            })}
            {history.future.map((h, i) => (
              <div key={`f${i}`} className="flex items-center gap-2 py-1.5 line-through" style={{ color: C.dim, borderBottom: `1px solid ${C.line}` }}>
                {h.label}
                <span className="ml-auto text-[11px] no-underline">undone</span>
              </div>
            ))}
          </div>
        )}
      </Disclosure>

      {/* Portable Export / Import */}
      <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
        <Button small onClick={() => void downloadHistory()}>Download history</Button>
        <Button small onClick={() => setExportedText(exportBundleJson())}>
          <span className="inline-flex items-center gap-1"><Download size={11} aria-hidden="true" />Export revision history JSON</span>
        </Button>
        <Button small onClick={() => setShowImport((v) => !v)}>
          <span className="inline-flex items-center gap-1"><Upload size={11} aria-hidden="true" />{showImport ? 'Close import' : 'Import revision history JSON'}</span>
        </Button>
      </div>

      {exportedText !== null && (
        <div className="space-y-1 rounded p-2" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
          <div className="flex items-center justify-between text-[11px]">
            <span style={{ color: C.muted }}>Exported revision bundle JSON</span>
            <Button small onClick={() => setExportedText(null)}>Close</Button>
          </div>
          <textarea
            aria-label="Exported revision JSON"
            readOnly
            value={exportedText}
            className="h-28 w-full rounded p-1.5 font-geist-mono text-[10.5px]"
            style={{ background: C.bg, border: `1px solid ${C.line}`, color: C.fg }}
          />
        </div>
      )}

      {showImport && (
        <div className="space-y-1.5 rounded p-2" style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
          <textarea
            aria-label="Import revision JSON"
            placeholder="Paste exported astraea.revisions.v1 JSON here…"
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            className="h-24 w-full rounded p-1.5 font-geist-mono text-[10.5px]"
            style={{ background: C.bg, border: `1px solid ${C.line}`, color: C.fg }}
          />
          <Button primary small onClick={() => {
            const res = importBundleJson(importText);
            if (res.ok) {
              setImportText('');
              setShowImport(false);
              setStatusMessage(`Imported ${res.importedCount} saved revision${res.importedCount === 1 ? '' : 's'}.`);
            }
          }}>
            Import bundle
          </Button>
        </div>
      )}
    </section>
  );
}
