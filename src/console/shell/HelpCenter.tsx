import { WorkspaceDetail } from './WorkspaceDetail';
/**
 * Searchable Help & Learning Center dialog.
 *
 * Keeps guided-example launch/resume, searchable plain-language glossary,
 * reference-frame explainers, keyboard shortcuts, and the optional
 * workspace detail interface mode toggle in one accessible place.
 */
import { useId, type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Dialog } from 'radix-ui';
import {
  ArrowRight,
  BookOpen,
  Compass,
  Keyboard,
  LayoutTemplate,
  Play,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { C } from '../kit/theme';
import { consoleSessionState } from '../store';
import { LearningLesson, useLessonProgress } from './LearningLesson';
import { LESSONS } from './learningLessons';
import { ALL_HELP_ENTRIES, HELP_CATEGORIES, helpEntryById, searchHelpItems, type HelpCategory } from './helpGlossary';
import { closeHelpCenter, openHelpCenter, TOTAL_GUIDED_STEPS, useHelpCenter, useOnboardingStore } from './onboardingState';
import { openStartChooser } from './StartChooser';
import { startGuidedExample, resumeGuidedExample } from './Onboarding';

export { closeHelpCenter, openHelpCenter, useHelpCenter };

function navigate(event: KeyboardEvent<HTMLButtonElement>, vertical: boolean) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const buttons = Array.from(event.currentTarget.parentElement!.querySelectorAll('button'));
  const index = buttons.indexOf(event.currentTarget);
  const destination = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
    : event.key === (vertical ? 'ArrowDown' : 'ArrowRight') ? (index + 1) % buttons.length
    : event.key === (vertical ? 'ArrowUp' : 'ArrowLeft') ? (index + buttons.length - 1) % buttons.length : -1;
  if (destination < 0) return;
  event.preventDefault();
  event.stopPropagation();
  buttons[destination].focus();
  buttons[destination].click();
}

export function HelpCenter({ onOpenShortcuts }: { onOpenShortcuts: () => void }) {
  const open = useHelpCenter((s) => s.open);
  const requestedId = useHelpCenter((s) => s.selectedId);
  const initialQuery = useHelpCenter((s) => s.initialQuery);


  const tourStatus = useOnboardingStore((s) => s.tourStatus);
  const tourStep = useOnboardingStore((s) => s.tourStep);
  const storagePersistent = useOnboardingStore((s) => s.storagePersistent);

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'all' | HelpCategory>('all');
  const [activeId, setActiveId] = useState<string>(ALL_HELP_ENTRIES[0].id);
  const panel = useId();
  const launcher = useRef<HTMLElement | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery(initialQuery);
    setCategory('all');
    if (requestedId && helpEntryById(requestedId)) {
      setActiveId(requestedId);
    } else if (ALL_HELP_ENTRIES.length > 0) {
      setActiveId(ALL_HELP_ENTRIES[0].id);
    }
  }, [open, requestedId, initialQuery]);

  const results = useMemo(() => searchHelpItems(query, category), [query, category]);
  const selectedEntry = useMemo(
    () => results.find((e) => e.id === activeId) ?? results[0] ?? null,
    [results, activeId],
  );

  const progress = useLessonProgress();
  const selectedLesson = LESSONS.find(lesson => lesson.id === selectedEntry?.id);
  const completed = LESSONS.filter(lesson => progress.counts[lesson.id] === lesson.tasks.length).length;

  const canResumeLesson = tourStatus === 'in_progress' || (tourStatus === 'dismissed' && tourStep > 0);

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) closeHelpCenter(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Content
          aria-label="Help & Learning Center"
          onOpenAutoFocus={event => {
            event.preventDefault();
            launcher.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            searchRef.current?.focus();
          }}
          onCloseAutoFocus={event => {
            event.preventDefault();
            if (document.activeElement && document.activeElement !== document.body && !(event.target instanceof HTMLElement && event.target.contains(document.activeElement))) return;
            const previous = launcher.current;
            if (previous?.isConnected && previous !== document.body) previous.focus();
            if (document.activeElement === document.body) document.querySelector<HTMLElement>('[data-help-trigger]')?.focus();
          }}
          className="ws-pop fixed top-1/2 left-1/2 z-50 flex max-h-[min(86vh,700px)] w-[min(780px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-y-auto rounded-xl shadow-2xl"
          style={{ background: C.panel, border: `1px solid ${C.lineStrong}`, color: C.fg }}
        >
          {/* Header */}
          <div className="flex items-center gap-2.5 px-5 py-3.5" style={{ borderBottom: `1px solid ${C.line}` }}>
            <BookOpen size={16} color={C.accent} className="shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <Dialog.Title className="text-[15px] font-medium">Help &amp; Learning Center</Dialog.Title>
              <Dialog.Description className="text-[12px]" style={{ color: C.muted }}>
                Guided example, practice lessons, glossary and reference conventions.
              </Dialog.Description>
            </div>
            <Dialog.Close
              aria-label="Close help"
              className="ml-auto rounded p-1.5 hover:bg-[var(--c-hover)]"
              style={{ color: C.dim }}
            >
              <X size={15} />
            </Dialog.Close>
          </div>

          {/* Quick action bar */}
          <div
            className="flex flex-wrap items-center gap-2 px-5 py-3"
            style={{ background: C.sunken, borderBottom: `1px solid ${C.line}` }}
          >
            {canResumeLesson ? (
              <>
                <button
                  type="button"
                  onClick={() => { closeHelpCenter(); resumeGuidedExample(); }}
                  className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-medium"
                  style={{ background: C.accent, color: C.accentFg }}
                >
                  <Play size={12} fill="currentColor" aria-hidden="true" />
                  Resume guided example (Step {Math.min(tourStep + 1, TOTAL_GUIDED_STEPS)} of {TOTAL_GUIDED_STEPS})
                </button>
                <button
                  type="button"
                  onClick={() => { closeHelpCenter(); startGuidedExample({ restart: true }); }}
                  className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] hover:bg-[var(--c-hover)]"
                  style={{ border: `1px solid ${C.line}`, color: C.muted }}
                >
                  <RotateCcw size={12} aria-hidden="true" />
                  Restart
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => { closeHelpCenter(); startGuidedExample({ restart: tourStatus === 'completed' }); }}
                className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-medium"
                style={{ background: C.accent, color: C.accentFg }}
              >
                <Compass size={13} aria-hidden="true" />
                {tourStatus === 'completed' ? 'Replay guided example' : 'Try guided example'}
              </button>
            )}

            <button
              type="button"
              onClick={() => { closeHelpCenter(); openStartChooser(); }}
              className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] hover:bg-[var(--c-hover)]"
              style={{ border: `1px solid ${C.line}`, color: C.fg }}
            >
              <LayoutTemplate size={12} color={C.dim} aria-hidden="true" />
              Start screen
            </button>

            <button
              type="button"
              onClick={() => { closeHelpCenter(); onOpenShortcuts(); }}
              className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] hover:bg-[var(--c-hover)]"
              style={{ border: `1px solid ${C.line}`, color: C.fg }}
            >
              <Keyboard size={12} color={C.dim} aria-hidden="true" />
              Shortcuts
            </button>

            <div className="ml-auto flex items-center gap-2">
              <span className="inline-flex items-center gap-1 text-[11.5px]" style={{ color: C.muted }}>
                <SlidersHorizontal size={12} aria-hidden="true" />
                Controls:
              </span>
              <WorkspaceDetail />
            </div>
          </div>

          {!storagePersistent && (
            <div
              role="status"
              className="px-5 py-2 text-[11.5px]"
              style={{ background: `color-mix(in srgb, ${C.changed} 12%, transparent)`, borderBottom: `1px solid ${C.line}`, color: C.changed }}
            >
              Browser storage is unavailable in this session. Guided progress and browser saves are temporary — download a .astraea file to keep your work.
            </div>
          )}

          {/* Search & Category filter */}
          <div className="flex flex-wrap items-center gap-2 px-5 py-2.5" style={{ borderBottom: `1px solid ${C.line}` }}>
            <div
              className="flex min-w-[150px] flex-1 focus-within:ring-2 focus-within:ring-con-accent items-center gap-2 rounded-md px-2.5 py-1.5"
              style={{ background: C.sunken, border: `1px solid ${C.line}` }}
            >
              <Search size={13} color={C.dim} className="shrink-0" aria-hidden="true" />
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search help and glossary"
                aria-controls={panel + '-list'}
                onKeyDown={event => {
                  if (event.key !== 'ArrowDown' || !selectedEntry) return;
                  event.preventDefault();
                  document.getElementById(panel + '-list')?.querySelector<HTMLElement>('[aria-selected=true]')?.focus();
                }}
                placeholder="Search terms: 6-DOF, calibers, stale, CG datum, save…"
                className="min-w-0 w-full bg-transparent text-[12.5px] outline-none placeholder:text-con-dim"
              />
            </div>
            <div role="tablist" aria-label="Help categories" className="flex flex-wrap items-center gap-1">
              {HELP_CATEGORIES.map((cat) => {
                const selected = category === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    role="tab"
                    id={panel + '-' + cat.id}
                    aria-controls={panel}
                    tabIndex={selected ? 0 : -1}
                    onKeyDown={event => navigate(event, false)}
                    aria-selected={selected}
                    onClick={() => setCategory(cat.id)}
                    className="rounded-md px-2.5 py-1 text-[11.5px] transition-colors hover:bg-[var(--c-hover)]"
                    style={{
                      background: selected ? `color-mix(in srgb, ${C.accent} 14%, transparent)` : 'transparent',
                      color: selected ? C.fg : C.muted,
                      border: `1px solid ${selected ? `color-mix(in srgb, ${C.accent} 45%, transparent)` : C.line}`,
                      fontWeight: selected ? 500 : 400,
                    }}
                  >
                    {cat.label}{cat.id === 'lessons' && ` · ${completed}/${LESSONS.length}`}
                  </button>
                );
              })}
            </div>
          </div>

          <span role="status" className="sr-only">{results.length} {results.length === 1 ? 'topic' : 'topics'} found</span>
          {/* Two-column body (stacks cleanly on narrow screens) */}
          <div role="tabpanel" id={panel} aria-labelledby={panel + '-' + category}
            className="grid shrink-0 grid-cols-1 sm:min-h-[220px] sm:flex-1 sm:grid-cols-[240px_1fr] sm:overflow-hidden">
            {/* Topic list */}
            <div
              className="thin-scroll max-h-[190px] overflow-y-auto p-2 sm:max-h-none"
              style={{ borderBottom: `1px solid ${C.line}`, borderRight: `1px solid ${C.line}` }}
              id={panel + '-list'}
              role="listbox"
              aria-label="Help topics"
            >
              {results.length === 0 ? (
                <div className="px-3 py-6 text-center text-[12px]" style={{ color: C.muted }}>
                  No matching topics. Try “6-DOF”, “stability”, “stale”, or “save”.
                </div>
              ) : (
                results.map((entry) => {
                  const isActive = selectedEntry?.id === entry.id;
                  const lesson = LESSONS.find(item => item.id === entry.id);
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      role="option"
                      tabIndex={isActive ? 0 : -1}
                      onKeyDown={event => navigate(event, true)}
                      aria-selected={isActive}
                      onClick={() => setActiveId(entry.id)}
                      className="mb-1 block w-full rounded-md px-2.5 py-2 text-left transition-colors hover:bg-[var(--c-hover)]"
                      style={{
                        background: isActive ? `color-mix(in srgb, ${C.accent} 13%, transparent)` : 'transparent',
                        border: `1px solid ${isActive ? `color-mix(in srgb, ${C.accent} 40%, transparent)` : 'transparent'}`,
                      }}
                    >
                      <span className="block text-[12.5px] font-medium" style={{ color: C.fg }}>{entry.title}</span>
                      {lesson && (
                        <span className="block text-[11px]" style={{ color: C.accent }}>
                          {progress.counts[lesson.id] === lesson.tasks.length
                            ? 'Completed'
                            : `Practice · ${progress.counts[lesson.id]}/${lesson.tasks.length} tasks done`}
                        </span>
                      )}
                      <span className="mt-0.5 block line-clamp-2 text-[11px]" style={{ color: C.muted }}>{entry.summary}</span>
                    </button>
                  );
                })
              )}
            </div>

            {/* Topic detail */}
            <div key={selectedEntry?.id} role="region" aria-label="Topic details" tabIndex={selectedEntry ? 0 : -1}
              className="thin-scroll min-h-0 min-w-0 overflow-y-auto p-5">
              {selectedEntry ? (
                <article className="space-y-4">
                  <div>
                    <span
                      className="inline-block rounded px-1.5 py-0.5 text-[10px] tracking-wide uppercase"
                      style={{ background: C.sunken, color: C.dim, border: `1px solid ${C.line}` }}
                    >
                      {HELP_CATEGORIES.find((c) => c.id === selectedEntry.category)?.label ?? selectedEntry.category}
                    </span>
                    <h2 className="mt-1.5 text-[16px] font-semibold" style={{ color: C.fg }}>{selectedEntry.title}</h2>
                    <p className="mt-1.5 text-[13px] leading-relaxed" style={{ color: C.fg }}>{selectedEntry.summary}</p>
                  </div>

                  {selectedLesson && (
                    <>
                      {progress.temporary && <p role="status" className="text-xs" style={{ color: C.changed }}>
                        Lesson progress is temporary because browser storage is unavailable.
                      </p>}
                      <LearningLesson lesson={selectedLesson} count={progress.counts[selectedLesson.id]}
                        onChange={count => progress.update(selectedLesson, count)} />
                    </>
                  )}

                  {selectedEntry.sections.map((section) => (
                    <section key={section.heading} className="space-y-1.5">
                      <h3 className="text-[12.5px] font-medium" style={{ color: C.accent }}>{section.heading}</h3>
                      {section.paragraphs.map((p, idx) => (
                        <p key={idx} className="text-[12.5px] leading-relaxed" style={{ color: C.muted }}>{p}</p>
                      ))}
                    </section>
                  ))}

                  {selectedEntry.stageLink && (
                    <div className="pt-2">
                      <button
                        type="button"
                        onClick={() => {
                          consoleSessionState().set({ stage: selectedEntry.stageLink!.stage });
                          closeHelpCenter();
                        }}
                        className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-medium hover:bg-[var(--c-hover)]"
                        style={{ border: `1px solid ${C.lineStrong}`, color: C.fg }}
                      >
                        {selectedEntry.stageLink.label}
                        <ArrowRight size={12} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </article>
              ) : (
                <div className="py-8 text-center text-[12.5px]" style={{ color: C.muted }}>
                  Try a shorter search or choose All topics.
                </div>
              )}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
