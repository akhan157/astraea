import { useEffect, useRef } from 'react';
import { clearPendingDockTab, useSessionStore, type ConsoleStage } from '../state/session';
import { TOOL, toolFor, type ToolId } from './tools';

/** True while this file writes the stage itself, so that write is not read back as a link. */
let quiet = false;

/** Record which tool the user is looking at, so a later link to a stage always counts as a change. */
export function noteVisibleTool(id: ToolId): void {
  noteVisibleStage(TOOL[id].stage);
}
export function noteVisibleStage(stage: ConsoleStage): void {
  if (useSessionStore.getState().stage === stage) return;
  quiet = true;
  useSessionStore.setState({ stage });
  quiet = false;
}

/** Nothing is open, so a link to any stage, even the last one shown, has to count as a change. */
export function noteNoTool(): () => void {
  const last = useSessionStore.getState().stage;
  const write = (stage: ConsoleStage) => { quiet = true; useSessionStore.setState({ stage }); quiet = false; };
  write('' as ConsoleStage);
  return () => { if ((useSessionStore.getState().stage as string) === '') write(last); };
}

/**
 * Panels, the palette and Help navigate by the current workstation's stages and
 * dock tabs. Translate both into tools.
 */
export function useToolLinks(open: (id: ToolId) => void, onFlight3D?: () => void): void {
  const latest = useRef(open);
  latest.current = open;
  const latest3D = useRef(onFlight3D);
  latest3D.current = onFlight3D;
  useEffect(() => {
    // A pre-2.0 stage id asks for its tab first and its stage right after, in one call.
    let justRouted: ConsoleStage | null = null;
    const onTab = (event: Event) => {
      const { storageKey, tabId } = (event as CustomEvent<{ storageKey: string; tabId: string }>).detail;
      if (storageKey === 'flight' && tabId === '3d-playback' && latest3D.current) {
        clearPendingDockTab();
        justRouted = 'flight';
        queueMicrotask(() => { justRouted = null; });
        latest3D.current();
        return;
      }
      const id = toolFor(storageKey, tabId);
      if (!id) return;
      clearPendingDockTab();
      justRouted = storageKey as ConsoleStage;
      queueMicrotask(() => { justRouted = null; });
      latest.current(id);
    };
    const stop = useSessionStore.subscribe((state, prev) => {
      if (quiet || state.stage === prev.stage || state.stage === justRouted) return;
      const id = toolFor(state.stage);
      if (id) latest.current(id);
    });
    window.addEventListener('ws:dock-tab', onTab);
    return () => { stop(); window.removeEventListener('ws:dock-tab', onTab); };
  }, []);
}
