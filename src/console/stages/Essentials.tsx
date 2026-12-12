import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { useOnboardingStore } from '../shell/onboardingState';
import { C } from '../kit/theme';

/** Disclosure is local to a stage. Changing views never edits project settings. */
export function useEssentialsDetails() {
  const essentials = useOnboardingStore((state) => state.interfaceMode === 'essentials');
  const [open, setOpen] = useState(false);
  return { essentials, detailed: !essentials || open, setOpen };
}

export function DetailsToggle({ open, label, onToggle, hint }: {
  open: boolean; label: string; onToggle: () => void; hint?: string;
}) {
  return (
    <button type="button" aria-expanded={open} onClick={onToggle} title={hint}
      className="ws-ghost inline-flex min-h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[12px] font-medium"
      style={{ color: C.accent }}>
      <ChevronRight size={13} aria-hidden="true" className={open ? 'rotate-90' : ''} />
      {open ? 'Hide' : 'Show'} {label}
    </button>
  );
}
