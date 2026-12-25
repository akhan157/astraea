/** Feedback in the person's own words. Nothing is sent from here: they post it on GitHub or copy it to whoever invited them. */
import { useState } from 'react';
import { Dialog } from 'radix-ui';
import { X } from 'lucide-react';
import { create } from 'zustand';
import { FRONTENDS, useFrontend } from '../../frontends/select';
import { feedbackUrl } from '../../lib/links';
import { openExternal } from '../../desktop/external';
import { Button } from '../kit/Fields';
import { C } from '../kit/theme';

const useFeedback = create<{ open: boolean }>(() => ({ open: false }));
export const openFeedback = (): void => useFeedback.setState({ open: true });

const BOX = { background: C.sunken, border: `1px solid ${C.lineStrong}`, color: C.fg };

export function FeedbackDialog() {
  const open = useFeedback((s) => s.open);
  const id = useFrontend((s) => s.id);
  const frontend = FRONTENDS.find((f) => f.id === id)?.label ?? id;
  const [goal, setGoal] = useState('');
  const [problem, setProblem] = useState('');
  const [status, setStatus] = useState('');
  const ready = goal.trim() !== '' && problem.trim() !== '';
  const text = `What I was trying to do:\n${goal.trim()}\n\nWhat happened, and what would be better:\n${problem.trim()}\n\nVersion: ${frontend}, ${__APP_VERSION__}\nBrowser: ${navigator.userAgent}`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setStatus('Copied. Paste it into a message to whoever invited you.'); }
    catch { setStatus('Copying was blocked by the browser. Select the text above and copy it yourself.'); }
  };
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { useFeedback.setState({ open: o }); if (!o) setStatus(''); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content data-feedback className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100vh-24px)] w-[480px] max-w-[calc(100vw-24px)] -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-xl p-5 text-[13px] shadow-2xl" style={{ background: C.panel, border: `1px solid ${C.lineStrong}`, color: C.fg }}>
          <div className="flex items-start justify-between gap-3">
            <Dialog.Title className="text-[15px] font-medium">Send feedback</Dialog.Title>
            <Dialog.Close aria-label="Close" className="rounded p-1 hover:bg-[var(--c-hover)]"><X size={15} aria-hidden="true" /></Dialog.Close>
          </div>
          <Dialog.Description className="mt-1" style={{ color: C.muted }}>Confusing, missing or good, all of it helps. Your rocket is not attached.</Dialog.Description>
          <label className="mt-4 block" style={{ color: C.muted }}>What were you trying to do?
            <textarea value={goal} onChange={(e) => setGoal(e.target.value)} rows={2} className="mt-1 block w-full resize-y rounded p-2 text-[13px] outline-none" style={BOX} />
          </label>
          <label className="mt-3 block" style={{ color: C.muted }}>What happened, and what would be better?
            <textarea value={problem} onChange={(e) => setProblem(e.target.value)} rows={4} className="mt-1 block w-full resize-y rounded p-2 text-[13px] outline-none" style={BOX} />
          </label>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button primary disabled={!ready} onClick={() => void openExternal(feedbackUrl({ goal, problem, frontend, version: __APP_VERSION__, userAgent: navigator.userAgent }))}>Continue on GitHub</Button>
            <Button disabled={!ready} onClick={() => void copy()}>Copy instead</Button>
          </div>
          <p className="mt-2 text-[11.5px]" style={{ color: C.dim }}>GitHub needs an account and posts are public. Either way it adds only the app version ({frontend}) and your browser.</p>
          <p role="status" className="mt-1 text-[12px]" style={{ color: C.ok }}>{status}</p>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
