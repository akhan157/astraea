/**
 * Desktop updates: the app checks the signed release feed once per launch
 * and offers the new version; nothing installs without the user's click.
 * In a browser (no Tauri updater global) this is inert.
 */
import { create } from 'zustand';
import { flushWorkingSession } from '../state/workingSession';

/** The updater plugin's download events (Started carries the total size when the server sends one). */
type DownloadEvent =
  | { event: 'Started'; data?: { contentLength?: number } }
  | { event: 'Progress'; data?: { chunkLength?: number } }
  | { event: 'Finished'; data?: unknown };

interface TauriUpdate {
  version: string;
  install(): Promise<void>;
  close(): Promise<void>;
  download(onEvent?: (event: DownloadEvent) => void): Promise<void>;
}

interface TauriUpdaterGlobals {
  updater?: { check(): Promise<TauriUpdate | null> };
  process?: { relaunch(): Promise<void> };
}

function tauri(): TauriUpdaterGlobals | null {
  if (typeof window === 'undefined') return null;
  const scope = (window as unknown as { __TAURI__?: TauriUpdaterGlobals }).__TAURI__;
  return scope?.updater ? scope : null;
}

export type UpdateState =
  | { kind: 'idle' }
  | { kind: 'available'; version: string }
  | { kind: 'installing'; version: string; percent?: number }
  | { kind: 'restart-required'; version: string; restarting: boolean; message?: string }
  | { kind: 'error'; message: string; retryable: boolean }
  | { kind: 'dismissed' };

interface UpdateStore {
  state: UpdateState;
  update: TauriUpdate | null;
}

export const useUpdates = create<UpdateStore>(() => ({ state: { kind: 'idle' }, update: null }));

let checked = false;

/** Check the release feed once per launch (desktop only). Failures stay quiet unless the user acted. */
export async function checkForUpdates(): Promise<void> {
  const api = tauri();
  if (!api?.updater || checked) return;
  checked = true;
  try {
    const update = await api.updater.check();
    if (update) useUpdates.setState({ state: { kind: 'available', version: update.version }, update });
  } catch {
    // Offline or no published release yet: nothing to offer.
  }
}

async function saveBeforeExit() {
  if (!await flushWorkingSession()) {
    throw new Error('Could not confirm a current recovery copy. Save your project before retrying.');
  }
}

export async function installUpdate(): Promise<void> {
  const { state, update } = useUpdates.getState();
  const api = tauri();
  if (!update || !api || (state.kind !== 'available' && !(state.kind === 'error' && state.retryable))) return;
  if (typeof api.process?.relaunch !== 'function') {
    useUpdates.setState({ state: { kind: 'error', retryable: false, message: 'Restart is unavailable. Update was not installed.' } });
    return;
  }
  // Set synchronously: another click or direct invocation must not start a second install.
  useUpdates.setState({ state: { kind: 'installing', version: update.version } });
  let total = 0;
  let received = 0;
  let shown = -1;
  let downloading = true;
  const onEvent = (event: DownloadEvent) => {
    if (!downloading) return;
    if (event.event === 'Started') total = event.data?.contentLength ?? 0;
    else if (event.event === 'Progress') received += event.data?.chunkLength ?? 0;
    else return;
    if (total <= 0) return;
    const percent = Math.min(100, Math.floor((received / total) * 100));
    if (percent === shown) return; // one store update per whole percent
    shown = percent;
    useUpdates.setState({ state: { kind: 'installing', version: update.version, percent } });
  };
  let applying = false;
  try {
    await update.download(onEvent);
    downloading = false;
    // Windows can exit inside install(). Capture edits made during download first.
    await saveBeforeExit();
    applying = true;
    await update.install();
  } catch (err) {
    downloading = false;
    // A native installer failure may have partially applied the update.
    useUpdates.setState({
      state: { kind: 'error', retryable: !applying, message: err instanceof Error ? err.message : String(err) },
      update: applying ? null : update,
    });
    if (applying) void update.close().catch(() => {});
    return;
  }
  // The payload has been applied. Any subsequent action must only retry restart.
  useUpdates.setState({ state: { kind: 'restart-required', version: update.version, restarting: false }, update: null });
  void update.close().catch(() => {});
  await restartUpdate();
}

export async function restartUpdate(): Promise<void> {
  const { state } = useUpdates.getState();
  if (state.kind !== 'restart-required' || state.restarting) return;
  const api = tauri();
  if (typeof api?.process?.relaunch !== 'function') {
    useUpdates.setState({ state: { ...state, message: 'Restart is unavailable. Close and reopen Astraea.' } });
    return;
  }
  useUpdates.setState({ state: { kind: 'restart-required', version: state.version, restarting: true } });
  try {
    await saveBeforeExit();
    await api.process.relaunch();
    // A resolved call is not proof of process exit; stay busy until native restart.
  } catch (err) {
    useUpdates.setState({ state: {
      kind: 'restart-required', version: state.version, restarting: false,
      message: err instanceof Error ? err.message : String(err),
    } });
  }
}

export function dismissUpdate(): void {
  const { state } = useUpdates.getState();
  if (state.kind === 'available' || state.kind === 'error') {
    void useUpdates.getState().update?.close().catch(() => {});
    useUpdates.setState({ state: { kind: 'dismissed' }, update: null });
  }
}

/** Test seam. */
export function resetUpdateCheck(): void {
  checked = false;
  useUpdates.setState({ state: { kind: 'idle' }, update: null });
}
