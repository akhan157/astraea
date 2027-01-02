/**
 * Astraea root: the Console workstation, mounted over the unified app state.
 *
 * Import (a drop anywhere, or the TopBar project menu) is one seam in
 * `state/projectIo` over `src/io/files.ts`, so every entry point discloses its
 * outcome through the same inline banner — `role="status"` for a success
 * (with Undo while the import is the latest edit), `role="alert"` for a
 * failure — never a modal. Replacing a design with unsaved edits asks first.
 * Routine simulation runs live in the Flight stage; the WebAssembly engine is
 * the only compute path and fails closed where it cannot run, which the
 * engine notice states up front. The desktop app also offers updates.
 */
import React, { lazy, Suspense } from 'react';
import Workstation from './console/Workstation';
import { WorkstationRecovery } from './WorkstationRecovery';
import { BrowserPreviewBanner, ImportReportBanner } from './console/shell/ProjectChrome';
import { UpdateBanner } from './desktop/UpdateBanner';
import { discardPreservedWorkingSession, downloadPreservedWorkingSession, restorePreservedWorkingSession, useRecoveryNote } from './state/workingSession';
import { C } from './console/kit/theme';
import { useFrontend } from './frontends/select';

// Alternative front ends over the same engine and project; even their list loads only when asked for.
const Alternative = lazy(() => import('./frontends/Alternative'));

function Frontend() {
  const id = useFrontend((s) => s.id);
  if (id === 'current') return <Workstation />;
  return <Suspense fallback={<p className="m-auto text-[13px]" style={{ color: C.muted }}>Opening your rocket…</p>}><Alternative id={id} /></Suspense>;
}

export function WorkingSessionNote() {
  const { message, tone, dismiss, preserved } = useRecoveryNote();
  if (!message) return null;
  const isError = tone === 'error';
  const action = 'shrink-0 rounded px-2 py-0.5 text-[11px] hover:bg-[var(--c-hover)]';
  const actionStyle = { border: `1px solid ${C.lineStrong}`, color: C.fg };
  return (
    <div
      role={isError ? 'alert' : 'status'}
      data-recovery-tone={tone}
      className="flex flex-wrap shrink-0 items-center gap-3 px-3 py-1.5 text-[11px]"
      style={isError
        ? { color: C.fg, background: `color-mix(in srgb, ${C.bad} 14%, ${C.panel})`, borderBottom: `1px solid color-mix(in srgb, ${C.bad} 40%, transparent)` }
        : { color: C.muted, background: C.panel, borderBottom: `1px solid ${C.line}` }}
    >
      <span className="flex-1">{message}</span>
      {preserved !== null && (
        <span className="flex flex-wrap gap-1.5" data-recovery-preserved={preserved.durable ? 'stored' : 'memory'}>
          {preserved.restorable && (
            <button type="button" className={action} style={actionStyle} onClick={() => void restorePreservedWorkingSession()}>
              Restore earlier work
            </button>
          )}
          <button type="button" className={action} style={actionStyle} onClick={() => void downloadPreservedWorkingSession()}>
            Download copy
          </button>
          <button type="button" className={action} style={actionStyle} onClick={() => void discardPreservedWorkingSession()}>
            Discard copy
          </button>
        </span>
      )}
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss working session notice"
        className="shrink-0 rounded px-2 py-0.5 text-[11px] hover:bg-[var(--c-hover)]"
        style={{ border: `1px solid ${isError ? `color-mix(in srgb, ${C.bad} 45%, transparent)` : C.lineStrong}`, color: isError ? C.bad : C.fg }}
      >
        Dismiss
      </button>
    </div>
  );
}

export const App: React.FC = () => (
  <div className="flex flex-col h-screen w-screen overflow-hidden relative" style={{ background: C.bg, color: C.fg }}>
    <UpdateBanner />
    <WorkingSessionNote />
    <WorkstationRecovery>
      <BrowserPreviewBanner />
      <ImportReportBanner />
      <Frontend />
    </WorkstationRecovery>
  </div>
);
