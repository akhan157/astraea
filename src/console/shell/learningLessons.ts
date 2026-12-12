import type { HelpEntry } from './helpGlossary';

interface Task {
  prompt: string;
  actions: readonly { label: string; feedback: string; correct?: boolean }[];
}

export interface Lesson extends HelpEntry {
  category: 'lessons';
  tasks: readonly Task[];
}

export const LESSONS: readonly Lesson[] = [
  {
    id: 'lesson-projects',
    category: 'lessons',
    title: 'Organize saved projects',
    summary: 'Keep a baseline in your library and find a second copy by name.',
    keywords: ['project organization', 'save', 'search', 'copies', 'library'],
    sections: [],
    tasks: [
      {
        prompt: 'Your library contains “Atlas · Original”. Save an experiment separately so you can reopen either version.',
        actions: [
          { label: 'Overwrite Atlas · Original', feedback: 'That replaces the copy you want to keep. Give the experiment its own library name.' },
          { label: 'Save to library as Atlas · Trial', correct: true, feedback: 'A distinct name keeps both copies available in this browser.' },
        ],
      },
      {
        prompt: 'Both copies have the vehicle name Atlas. Filter saved projects to show only the experiment.',
        actions: [
          { label: 'Search for Trial', correct: true, feedback: 'Only Atlas · Trial matches. Library search checks both project and vehicle names.' },
          { label: 'Search for Atlas', feedback: 'Both copies match Atlas. Look for a word unique to the experiment.' },
          { label: 'Sort by Name', feedback: 'Sorting changes the order but leaves both copies visible. Try a search.' },
        ],
      },
    ],
  },
  {
    id: 'lesson-compare',
    category: 'lessons',
    title: 'Compare revisions',
    summary: 'Choose a saved baseline and read the differences without restoring it.',
    keywords: ['revision comparison', 'checkpoint', 'changes', 'compare against'],
    sections: [],
    tasks: [
      {
        prompt: 'You saved “Review A” several edits ago. In Compare against, choose the starting point that shows everything changed since that review.',
        actions: [
          { label: 'Prior edit checkpoint', feedback: 'That only takes you back to the previous edit. Use the named revision for the full review interval.' },
          { label: 'Saved revision · Review A', correct: true, feedback: 'Review A is now the baseline. Comparing leaves your current work in place.' },
        ],
      },
      {
        prompt: 'The comparison shows 1 added, 0 removed and 2 modified. How many items appear for the first time in the current version?',
        actions: [
          { label: '1 new item', correct: true, feedback: 'Only the added item is new. The two modified items already existed in Review A.' },
          { label: '3 new items', feedback: 'Three items changed, but modified items were already present. Count just the additions.' },
        ],
      },
    ],
  },
  {
    id: 'lesson-stale',
    category: 'lessons',
    title: 'Recognize stale results',
    summary: 'Trace a result back to its inputs and check when it becomes current again.',
    keywords: ['stale results', 'outdated', 'freshness', 'rerun', 'simulation'],
    sections: [],
    tasks: [
      {
        prompt: 'After an edit, the status reads “1 change since Run 4”. Which inputs do the displayed Run 4 results describe?',
        actions: [
          { label: 'The current inputs', feedback: 'The edit happened after Run 4. A visible result can still belong to an earlier version.' },
          { label: 'The inputs before the edit', correct: true, feedback: 'Run 4 still describes the earlier inputs. Its results are stale for the edited project.' },
        ],
      },
      {
        prompt: 'Refresh the results for the edited inputs.',
        actions: [
          { label: 'Save to library', feedback: 'Saving keeps a copy of the project. It does not recalculate results.' },
          { label: 'Run simulation', correct: true, feedback: 'Run 5 has started with the edited inputs. The old results remain stale while it runs.' },
        ],
      },
      {
        prompt: 'Which status confirms the displayed result matches your current inputs?',
        actions: [
          { label: 'Run 5 · current', correct: true, feedback: 'Run 5 finished and the inputs still match. Check this status again after any edit.' },
          { label: '1 change since Run 5', feedback: 'Another edit has already made Run 5 stale. Look for a completed run with matching inputs.' },
        ],
      },
    ],
  },
];
