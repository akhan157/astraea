/**
 * Searchable plain-language glossary and learning center corpus.
 *
 * Combines the validated reference-frame & units explainers from
 * `src/onboarding/explainers.ts` with plain-language workflow and rocketry
 * terms needed by first-time and returning users.
 */
import { EXPLAINER_TOPICS, type ExplainerSection, type ExplainerTopic } from '../../onboarding/explainers';
import { LESSONS } from './learningLessons';
import type { StageId } from '../store';

export type HelpCategory = 'glossary' | 'concepts' | 'workflow' | 'lessons';

export interface HelpEntry {
  id: string;
  category: HelpCategory;
  title: string;
  /** Short plain-language definition (1-2 sentences) used in inline coach tooltips and search cards. */
  summary: string;
  /** Deeper structured sections shown when expanded in the Learning Center. */
  sections: readonly ExplainerSection[];
  keywords: readonly string[];
  /** Optional workspace stage the user can jump to from this help entry. */
  stageLink?: { stage: StageId; label: string };
}

const sec = (heading: string, ...paragraphs: string[]): ExplainerSection => ({
  heading,
  paragraphs,
});

export const GLOSSARY_ENTRIES: readonly HelpEntry[] = [
  {
    id: 'first-session',
    category: 'workflow',
    title: 'Your first project',
    summary: 'Practice one edit, check the result and reopen a saved copy.',
    keywords: ['beginner', 'start here', 'getting started', 'new user', 'first session', 'quick start'],
    sections: [
      sec('1. Start with a copy', 'Choose Essentials above. Select Try guided example or resume the guide. If you have unsaved work, save it before replacing the current project.'),
      sec('2. Make one change', 'In Design, select a part. Change one value, press Enter and choose Undo. Use More tools to reveal additional controls.'),
      sec('3. Check what changed', 'In Flight, choose Run simulation. Current means the result matches this design. After an edit, an earlier result may stay visible until the next run finishes. In Verify, read the explanation for one unresolved check.'),
      sec('4. Keep your work', 'In the Project menu, give the copy a distinct name and choose Save to library. Find it again in Project dashboard. Download a complete archive before moving devices or clearing browser data.'),
      sec('Keyboard navigation', 'Press the down arrow in the search field to move to the selected result. Use up and down arrows to browse topics, Tab to reach the article and Escape to close Help.'),
    ],
  },
  {
    id: 'recover-work',
    category: 'workflow',
    title: 'Recover missing work',
    summary: 'Protect a recovery copy and find saved files after a restart.',
    keywords: ['crash', 'lost', 'restore', 'missing', 'recovery', 'troubleshoot', 'backup', 'storage full'],
    sections: [
      sec('If a recovery notice appears', 'Download a copy first. Save any newer work before you restore. Discard removes the recovery copy. Check the reopened project before deleting anything.'),
      sec('If the library looks empty', 'Check the original device, browser profile and site address. Clear any search and team filters. Look in Downloads for a project file or complete archive. Avoid clearing site data while looking for a missing copy.'),
      sec('If saving fails', 'Keep this tab open. Download a project file, or a complete archive for checkpoint history. Verify the file in a separate profile before freeing space.'),
    ],
  },
  {
    id: 'six-dof',
    category: 'glossary',
    title: '6-DOF simulation',
    summary: 'A flight simulation that tracks six degrees of freedom: 3D position (east, north, altitude) plus 3D rotation (pitch, yaw, roll) over time.',
    sections: [
      sec(
        'What 6-DOF means in plain language',
        'Instead of assuming a rocket flies straight up like a 1D calculator, a 6-DOF (six degrees of freedom) simulation solves how the rocket moves through space and rotates in wind, rail guidance, thrust, drag, and parachute descent.',
        'Every apogee, rail-exit speed, landing point, and safety check in Astraea comes directly from this engine.'
      ),
    ],
    keywords: ['6-dof', '6dof', 'six degrees of freedom', 'simulation', 'flight', 'trajectory', 'pitch', 'yaw', 'roll'],
    stageLink: { stage: 'flight', label: 'Open Flight' },
  },
  {
    id: 'run-provenance',
    category: 'workflow',
    title: 'Compare runs in Research mode',
    summary: 'Run provenance identifies the completed simulation and the engine that produced it.',
    sections: [
      sec('Check the inputs', 'Choose Research in Help and expand Run provenance. An outdated result belongs to earlier inputs. Run again before exporting a current report.'),
      sec('Check the engine', 'Matching SHA-256 values identify identical engine files. Different files may still produce the same result. A missing digest leaves the engine identity unknown.'),
      sec('Check the evidence', 'A repeatable simulation is still a prediction. Use measured flight logs for comparisons and keep the original files with your project.'),
    ],
    keywords: ['research', 'reproduce', 'hash', 'engine', 'sha256', 'provenance'],
    stageLink: { stage: 'build', label: 'Open Build' },
  },
  {
    id: 'result-freshness',
    category: 'workflow',
    title: 'Result freshness: Current, Updating, and Outdated',
    summary: 'Green means flight results match your current rocket; blue means a run is in progress; amber means you edited the design after the last run.',
    sections: [
      sec(
        'How to read the status pill',
        'Design and Aero stability update live as you type. Full 6-DOF Flight, Verify, and Build results come from your last committed run.',
        'When you edit a part, motor, or weather setting, the top status pill turns amber and tells you how many changes happened since the last run. Click the pill to see exactly which inputs changed and which results are affected, then press Run simulation to refresh.'
      ),
    ],
    keywords: ['freshness', 'stale', 'outdated', 'current', 'updating', 'amber', 're-run', 'changed', 'status'],
    stageLink: { stage: 'flight', label: 'Open Flight' },
  },
  {
    id: 'check-statuses',
    category: 'workflow',
    title: 'Verify checks: Pass, Caution, Fail, and Unknown',
    summary: 'Pass meets the criterion, Caution flags a borderline value, Fail violates a rule, and Unknown means a required input is missing or the run is outdated.',
    sections: [
      sec(
        'Why Astraea reports Unknown instead of guessing',
        'If a check lacks a required input (for example, a packed parachute length or a fresh flight run), Astraea marks it Unknown rather than assuming a pass.',
        'Click any check in Verify to inspect its threshold, measured value, and what input or edit will resolve it.'
      ),
    ],
    keywords: ['verify', 'check', 'verdict', 'pass', 'fail', 'caution', 'unknown', 'rule', 'gate', 'competition', 'irec', 'nasa'],
    stageLink: { stage: 'verify', label: 'Open Verify' },
  },
  {
    id: 'saving-and-storage',
    category: 'workflow',
    title: 'Saving, browser library, and temporary sessions',
    summary: 'Browser library saves stay in this browser; project files (.astraea.json) can be backed up or shared; temporary sessions lose browser saves when closed.',
    sections: [
      sec(
        'Where your work is stored',
        'You can save named copies in your browser library so they appear on the Start screen and in the Project menu. Browser storage is convenient, but clearing browser data or using private browsing can erase it.',
        'When browser storage is blocked or temporary, Astraea warns you and keeps your project marked unsaved. Use “Save a copy as a file…” to download an .astraea.json file you can reopen on any device.'
      ),
    ],
    keywords: ['save', 'reopen', 'library', 'browser', 'storage', 'temporary', 'private', 'download', 'file', 'backup', 'export'],
  },
  {
    id: 'revision-history',
    category: 'workflow',
    title: 'Checkpoints, variants and comparisons',
    summary: 'A checkpoint records one version of a project. A variant groups checkpoints for an alternative you want to explore.',
    sections: [
      sec('Keep a baseline', 'Open Design → Revisions. Give the checkpoint a label and add a note about the decision you want to revisit. Choose Save revision.'),
      sec('Explore an alternative', 'Choose Branch on a saved revision and name the variant. Check which design is open before editing. To bring a saved design into the editor, choose Restore. If you have unsaved changes, choose Save backup & restore or Cancel.'),
      sec('Review changes', 'In Compare saved snapshots, choose the earlier checkpoint as Baseline and the later one as Target. A missing result means there is no recorded value to compare.'),
      sec('Explain a decision', 'In Revisions, choose Add note. Link the note to a checkpoint, saved case, flight or evidence record, then choose Save note. Save the project to keep your notes.'),
      sec('Find a record', 'Open Project menu → Project dashboard → Project timeline. Search for a phrase from a note or filter by variant. Follow a link to inspect the record while keeping your working design open.'),
      sec('Share a comparison', 'Download HTML to print or Markdown to paste into a review. The report includes labels and changed inputs. Review them for private details before sharing.'),
      sec('Review a checkpoint together', 'In Design → Revisions, save a checkpoint, then choose Set up team. List the owner and other contributors. Choose your name each time you reopen the project. Anyone with a copy can edit these names.', 'Choose a checkpoint and write a message. Request changes to reopen a review. Resolve every open request and record a fresh approval. This decision only covers that saved checkpoint.'),
      sec('Hand off a review', 'Preview Team handoff to share a printable report with the full discussion. For an editable copy, send a complete archive. Changes stay in each copy, so agree who will return the next archive. Names and comments may be private.'),
      sec('Move the whole project', 'A regular project file keeps notes but leaves checkpoint history in this browser. Download history saves just the revision records. To move both together, choose Project menu → Download complete archive. Archives are unencrypted and older checkpoints may contain private notes, raw logs and GPS data.'),
      sec('Open an archive', 'Save your current work first. Choose Import complete archive, review the contents and choose Replace project. Save the imported copy under a new name in your browser library.'),
    ],
    keywords: ['checkpoint', 'baseline', 'branch', 'restore', 'revision history', 'variant', 'compare', 'snapshot', 'timeline', 'experiment notes', 'archive', 'report', 'team', 'owner', 'review', 'handoff', 'approval'],
    stageLink: { stage: 'design', label: 'Open Design' },
  },
  {
    id: 'undo-and-safe-edits',
    category: 'workflow',
    title: 'Live edits, Undo, and replacing a design',
    summary: 'Every part or mission edit applies immediately and is one Undo step. Replacing a design with an example or blank rocket asks first if you have unsaved edits.',
    sections: [
      sec(
        'Experiment without fear',
        'Editing a fin span, nose length, or wind speed updates the 3D view and liftoff stability right away. Press Undo in the top bar (or Ctrl/Cmd+Z) to step back at any time.',
        'Opening an example or starting a blank rocket never silently overwrites unsaved work: Astraea asks first, and even after replacing, Undo brings your previous design back.'
      ),
    ],
    keywords: ['undo', 'redo', 'edit', 'reversible', 'replace', 'unsaved', 'safe'],
    stageLink: { stage: 'design', label: 'Open Design' },
  },
  {
    id: 'apogee',
    category: 'glossary',
    title: 'Apogee',
    summary: 'The highest altitude above ground level (AGL) reached by the rocket during flight, where vertical velocity momentarily reaches zero.',
    sections: [
      sec(
        'Reading apogee in Astraea',
        'Apogee is reported in meters or feet AGL depending on your unit toggle in the bottom bar. Every in-range flight run also shows a calibrated 90% prediction interval reflecting historical flight scatter.'
      ),
    ],
    keywords: ['apogee', 'altitude', 'peak', 'height', 'agl', 'prediction interval'],
    stageLink: { stage: 'flight', label: 'Open Flight' },
  },
  {
    id: 'rail-exit-speed',
    category: 'glossary',
    title: 'Rail exit speed',
    summary: 'How fast the rocket is moving when its launch guides leave the launch rail. Higher speed gives the fins more aerodynamic authority against crosswinds.',
    sections: [
      sec(
        'Why rail exit speed matters',
        'While on the rail, the rocket is guided mechanically. Once it clears the rail, its fins must keep it pointed into the relative wind. Typical high-power safety guidelines look for at least ~15 m/s (50 ft/s) off the rail.'
      ),
    ],
    keywords: ['rail', 'rail exit', 'rod', 'launch', 'speed', 'velocity', 'windcocking'],
    stageLink: { stage: 'verify', label: 'Open Verify' },
  },
  {
    id: 'recovery-dual-deploy',
    category: 'glossary',
    title: 'Drogue and Main recovery',
    summary: 'Dual-deployment uses a small drogue chute at apogee to descend quickly without drifting far, then opens a larger main chute at a lower altitude for a soft landing.',
    sections: [
      sec(
        'Single vs dual deployment',
        'Smaller rockets often deploy one main parachute at apogee. Higher-altitude rockets add a drogue chute at apogee and deploy the main chute around 150–300 m AGL to limit landing drift while keeping touchdown speed safe.'
      ),
    ],
    keywords: ['recovery', 'parachute', 'chute', 'drogue', 'main', 'descent', 'landing', 'drift', 'dual deploy'],
    stageLink: { stage: 'design', label: 'Open Design' },
  },
  {
    id: 'monte-carlo',
    category: 'glossary',
    title: 'Monte Carlo dispersion',
    summary: 'Re-flying the rocket many times with small random variations in wind, mass, drag, and thrust to map where it is likely to land.',
    sections: [
      sec(
        'Understanding landing clouds',
        'A single nominal flight gives one landing point. Monte Carlo runs (e.g., 100 flights) show the spread of plausible landing locations due to input dispersion so you can check recovery area and waiver bounds.'
      ),
    ],
    keywords: ['monte carlo', 'dispersion', 'scatter', 'landing', 'wind', 'uncertainty', '100 flights'],
    stageLink: { stage: 'flight', label: 'Open Flight' },
  },
  {
    id: 'aero-coefficients',
    category: 'glossary',
    title: 'CD and CNα (drag and normal force slope)',
    summary: 'CD measures axial air resistance (drag); CNα measures how strongly aerodynamic restoring force builds as the rocket tilts at an angle of attack.',
    sections: [
      sec(
        'How Aero charts help your design',
        'Lower CD generally yields higher apogee. Higher CNα at the fins pulls the Center of Pressure (CP) aft, increasing static stability margin. Watch how CD spikes near Mach 1 (transonic drag rise) and how CP shifts with speed.'
      ),
    ],
    keywords: ['cd', 'cna', 'cnα', 'drag', 'normal force', 'mach', 'transonic', 'aero', 'aerodynamics'],
    stageLink: { stage: 'aero', label: 'Open Aero' },
  },
];

function explainerToHelpEntry(t: ExplainerTopic): HelpEntry {
  const stageLink: HelpEntry['stageLink'] =
    t.id === 'cg-datum-convention' || t.id === 'stability-margin-units' || t.id === 'body-frame-aero'
      ? { stage: 'aero', label: 'Open Aero' }
      : t.id === 'ground-frame-enu'
        ? { stage: 'flight', label: 'Open Flight' }
        : { stage: 'design', label: 'Open Design' };
  return {
    id: t.id,
    category: 'concepts',
    title: t.title,
    summary: t.summary,
    sections: t.sections,
    keywords: t.keywords,
    stageLink,
  };
}

/** Complete Learning Center corpus (glossary + workflow + validated explainers). */
export const ALL_HELP_ENTRIES: readonly HelpEntry[] = [
  ...GLOSSARY_ENTRIES,
  ...EXPLAINER_TOPICS.map(explainerToHelpEntry),
  ...LESSONS,
];

export const HELP_CATEGORIES: { id: 'all' | HelpCategory; label: string }[] = [
  { id: 'all', label: 'All topics' },
  { id: 'lessons', label: 'Lessons' },
  { id: 'workflow', label: 'Workflow' },
  { id: 'glossary', label: 'Glossary' },
  { id: 'concepts', label: 'Frames & units' },
];

export function helpEntryById(id: string): HelpEntry | undefined {
  return ALL_HELP_ENTRIES.find((entry) => entry.id === id);
}

/** Case-insensitive substring search across title, summary, keywords, and section body. */
export function searchHelpItems(query: string, category: 'all' | HelpCategory = 'all'): HelpEntry[] {
  const pool = category === 'all' ? ALL_HELP_ENTRIES : ALL_HELP_ENTRIES.filter((e) => e.category === category);
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [...pool];
  return pool.filter((entry) => {
    const haystack = [
      entry.category,
      entry.title,
      entry.summary,
      ...entry.keywords,
      ...entry.sections.flatMap((s) => [s.heading, ...s.paragraphs]),
    ].join(' ').toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}
