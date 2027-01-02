import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { classifyChangedFiles } from './ci-path-filter.mjs';

test('pure non-tested docs and media classify as docs-only', () => {
  assert.deepEqual(
    classifyChangedFiles(['CONTRIBUTING.md', 'docs/team-workflow.md', 'docs/images/hero.png', 'LICENSE', '.gitignore']),
    { tier: 'docs-only', runChecks: false, runUnitTests: false, runBrowser: false, runRust: false, runStudentReview: false },
  );
});

test('standalone student-review changes run only the lightweight student-review job', () => {
  assert.deepEqual(
    classifyChangedFiles(['tools/student-review/review.py', 'tools/student-review/README.md', 'docs/notes.md']),
    { tier: 'student-review', runChecks: false, runUnitTests: false, runBrowser: false, runRust: false, runStudentReview: true },
  );
});

test('test-checked published docs still run checks and unit-tests while skipping browser and rust', () => {
  for (const file of ['README.md', 'CHANGELOG.md', 'docs/accuracy.md', 'docs/roadmap.md', 'docs/roadmap.svg']) {
    assert.deepEqual(
      classifyChangedFiles([file, 'docs/notes.md']),
      { tier: 'published-docs', runChecks: true, runUnitTests: true, runBrowser: false, runRust: false, runStudentReview: false },
      `expected published-docs tier for ${file}`,
    );
  }
  assert.deepEqual(
    classifyChangedFiles(['README.md', 'tools/student-review/review.py']),
    { tier: 'published-docs', runChecks: true, runUnitTests: true, runBrowser: false, runRust: false, runStudentReview: true },
  );
});

test('fixtures under docs/, scripts, workflows, public assets, and code always run full CI', () => {
  for (const file of [
    'docs/flight-validation/cosmic-cargo-2986-coast.csv',
    'docs/internal/collegiate-1.0/B1-SCORES.json',
    'docs/internal/execution-runs/RMP12c-regime-expansion/LEGACY-INPUT.json',
    'docs/roadmap-draft.html',
    'src/App.tsx',
    'crates/astraea-core/src/lib.rs',
    'public/index.html',
    'index.html',
    'scripts/browser-smoke.mjs',
    '.github/workflows/ci.yml',
  ]) {
    assert.deepEqual(
      classifyChangedFiles(['docs/notes.md', file]),
      { tier: 'full', runChecks: true, runUnitTests: true, runBrowser: true, runRust: true, runStudentReview: true },
      `expected full CI for ${file}`,
    );
  }
});

test('empty, non-array, or truncated diffs fail safe to full CI', () => {
  const full = { tier: 'full', runChecks: true, runUnitTests: true, runBrowser: true, runRust: true, runStudentReview: true };
  assert.deepEqual(classifyChangedFiles([]), full);
  assert.deepEqual(classifyChangedFiles(null), full);
  assert.deepEqual(classifyChangedFiles(Array.from({ length: 3000 }, (_, i) => `docs/note-${i}.md`)), full);
});

test('ci.yml wires changes job safely into frontend and rust required gates', async () => {
  const workflow = await readFile(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.match(workflow, /^\s*changes:/m);
  assert.match(workflow, /needs:\s*\[changes,\s*checks,\s*unit-tests,\s*browser,\s*student-review\]/);
  assert.match(workflow, /^\s*student-review:\n(?:\s+.*\n)*?\s+needs:\s*\[changes\]/m);
  assert.match(workflow, /python3 -m unittest discover -s tools\/student-review -v/);
  assert.match(workflow, /^\s*rust:\n(?:\s+.*\n)*?\s+if:\s*always\(\)\n\s+needs:\s*\[changes\]/m);
  assert.match(workflow, /node --test scripts\/ci-path-filter\.selftest\.mjs/);
});
