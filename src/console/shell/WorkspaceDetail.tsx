import { useId } from 'react';
import { C } from '../kit/theme';
import { useOnboardingStore, type InterfaceMode } from './onboardingState';

// Keep the existing 'advanced' storage value for returning users.
export const workspaceModes = {
  essentials: { label: 'Essentials', hint: 'Start with fewer controls and a tip for each workspace.' },
  advanced: { label: 'Engineering', hint: 'Show the full toolset and detailed flight metrics.' },
  research: { label: 'Research', hint: 'Add run provenance and model details for reproducible comparisons.' },
} satisfies Record<InterfaceMode, { label: string; hint: string }>;
export const modeIds = Object.keys(workspaceModes) as InterfaceMode[];

export function WorkspaceDetail() {
  const selected = useOnboardingStore(s => s.interfaceMode);
  const id = useId();
  return (
    <div className="min-w-0">
      <div role="group" aria-label="Workspace detail" aria-describedby={id}
        className="flex flex-wrap gap-0.5 rounded-md p-0.5 text-[11.5px]"
        style={{ background: C.sunken, border: `1px solid ${C.line}` }}>
        {modeIds.map(mode => (
          <button key={mode} type="button" aria-pressed={selected === mode}
            className="min-h-8 flex-1 rounded px-2 py-1 pointer-coarse:min-h-10 font-medium hover:bg-[var(--c-hover)]"
            title={workspaceModes[mode].hint}
            style={selected === mode ? { background: C.accent, color: C.accentFg } : { color: C.muted }}
            onClick={() => useOnboardingStore.getState().setInterfaceMode(mode)}>
            {workspaceModes[mode].label}
          </button>
        ))}
      </div>
      <p id={id} aria-live="polite" className="mt-1 max-w-[38ch] text-[11.5px]" style={{ color: C.muted }}>
        {workspaceModes[selected].hint}
      </p>
    </div>
  );
}
