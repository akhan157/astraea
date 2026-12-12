import { Component, useState, type ReactNode } from 'react';
import { C } from './console/kit/theme';
import { isDesktop } from './desktop/external';
import { saveProjectTo } from './io/files';
import { serializeProject } from './state/project';

// Construct from an allowlist. Never accept an exception, component stack,
// user agent, URL, store snapshot or log as input to the report.
function diagnostics(retries: number) {
  return JSON.stringify({
    schema: 1,
    appVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev',
    runtime: isDesktop() ? 'desktop' : 'browser',
    event: 'workstation-render-failure',
    retries,
    webAssembly: typeof WebAssembly !== 'undefined',
    webWorkers: typeof Worker !== 'undefined',
  }, null, 2);
}

const button = 'rounded border px-3 py-1.5 text-sm hover:bg-[var(--c-hover)]';

function RecoveryDownloads({ retries, allowBackup }: { retries: number; allowBackup: boolean }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function download(kind: 'project' | 'diagnostics') {
    setBusy(true);
    setMessage('');
    try {
      // Bypass the normal Save command so a rescue copy cannot mark work clean
      // or replace the project's current save destination.
      const result = kind === 'project'
        ? await saveProjectTo('recovered.astraea.json', serializeProject(), 'application/json')
        : await saveProjectTo('astraea-diagnostics.json', diagnostics(retries), 'application/json');
      setMessage(result.via === 'cancelled' ? 'Download cancelled.'
        : result.via === 'browser' ? 'Download requested. Check your downloads.' : 'File saved.');
    } catch {
      setMessage('Could not save the file. Keep this window open and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {allowBackup && (
        <button type="button" className={button} disabled={busy} onClick={() => void download('project')}>
          Save private project copy
        </button>
      )}
      <button type="button" className={button} disabled={busy} onClick={() => void download('diagnostics')}>
        Download diagnostics
      </button>
      {message && <span role="status">{message}</span>}
    </>
  );
}

interface RecoveryState { failed: boolean; retries: number; dismissed: boolean }

/** Only remount the React subtree. Stores, history and recovery subscriptions
 * live outside it and must survive even a repeatedly failing render. */
export class WorkstationRecovery extends Component<{ children: ReactNode }, RecoveryState> {
  state = { failed: false, retries: 0, dismissed: false };

  static getDerivedStateFromError() {
    return { failed: true, dismissed: false };
  }

  render() {
    const { failed, retries, dismissed } = this.state;
    if (failed) return (
      <main className="h-full overflow-auto p-6">
        <section className="mx-auto mt-[10vh] max-w-xl space-y-4 rounded-xl border p-6 text-sm"
          style={{ background: C.panel, borderColor: C.lineStrong }}>
          <h1 role="alert" className="text-xl font-semibold">The workstation couldn’t display your project</h1>
          <p>Try again without reloading. Your project and staged edits stay in memory.
            Text still being typed may be lost.</p>
          <p>Before closing or reloading, save a private copy. It includes committed project data,
            including unsaved changes, but excludes staged edits and unlinked logs.</p>
          <p style={{ color: C.muted }}>Diagnostics contain only app version, runtime, feature support,
            failure type and retry count. Nothing is sent automatically.</p>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" autoFocus className={button} style={{ background: C.accent, color: C.accentFg }}
              onClick={() => this.setState({ failed: false, retries: retries + 1 })}>
              Try again
            </button>
            <RecoveryDownloads retries={retries} allowBackup />
          </div>
        </section>
      </main>
    );

    return (
      <>
        {retries > 0 && !dismissed && (
          <div className="flex shrink-0 flex-wrap items-center gap-3 px-3 py-2 text-sm" style={{ background: C.panel }}>
            <span role="status">Workstation reopened. Check your edits before saving.</span>
            <RecoveryDownloads retries={retries} allowBackup={false} />
            <button type="button" className={button} onClick={() => this.setState({ dismissed: true })}>Dismiss</button>
          </div>
        )}
        {this.props.children}
      </>
    );
  }
}
