import { appendFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Files read by Vitest (`publishedClaims.test.ts`, `roadmap.test.mjs`) or
// `desktop-release-checks.mjs` / `release-preflight.mjs`, but never by browser
// acceptance or Rust tests.
const PUBLISHED_DOC_FILES = new Set([
  'README.md',
  'CHANGELOG.md',
  'docs/accuracy.md',
  'docs/roadmap.md',
  'docs/roadmap.svg',
]);

const PURE_ROOT_FILES = new Set([
  'LICENSE',
  'LICENSE.md',
  'LICENSE.txt',
  'NOTICE',
  '.gitignore',
  '.editorconfig',
]);

const GITHUB_PR_FILES_CAP = 3000;

function normalizePath(file) {
  return String(file).trim().replaceAll('\\', '/').replace(/^\.\//, '');
}

export function isPublishedDocFile(rawPath) {
  return PUBLISHED_DOC_FILES.has(normalizePath(rawPath));
}

export function isPureDocFile(rawPath) {
  const path = normalizePath(rawPath);
  if (!path || PUBLISHED_DOC_FILES.has(path)) return false;
  if (PURE_ROOT_FILES.has(path)) return true;
  if (!path.includes('/') && path.endsWith('.md')) return true;
  if (path.startsWith('docs/')) {
    if (path.startsWith('docs/roadmap')) return false;
    if (path.endsWith('.md')) return true;
    if (/\.(?:png|jpe?g|webp|gif|pdf)$/i.test(path)) return true;
  }
  return false;
}

export function isStudentReviewFile(rawPath) {
  return normalizePath(rawPath).startsWith('tools/student-review/');
}

/**
 * Classify changed PR files into one of four CI tiers:
 * - `docs-only`: strictly non-tested docs/images/meta -> skip all heavy suites
 * - `student-review`: standalone tools/student-review files (+ pure docs) -> run student-review Python tests only
 * - `published-docs`: README/CHANGELOG/accuracy/roadmap docs (+ pure docs, optionally student-review) -> run checks + unit-tests (+ student-review if touched), skip browser + rust
 * - `full`: any code, script, workflow, fixture (.json/.csv), public asset, or uncertain/truncated diff -> run everything
 */
export function classifyChangedFiles(files) {
  const full = {
    tier: 'full',
    runChecks: true,
    runUnitTests: true,
    runBrowser: true,
    runRust: true,
    runStudentReview: true,
  };
  if (!Array.isArray(files) || files.length === 0 || files.length >= GITHUB_PR_FILES_CAP) return full;
  const cleaned = files.map(normalizePath).filter(Boolean);
  if (cleaned.length === 0) return full;
  if (cleaned.every(isPureDocFile)) {
    return {
      tier: 'docs-only',
      runChecks: false,
      runUnitTests: false,
      runBrowser: false,
      runRust: false,
      runStudentReview: false,
    };
  }
  if (cleaned.every((file) => isPureDocFile(file) || isStudentReviewFile(file))) {
    return {
      tier: 'student-review',
      runChecks: false,
      runUnitTests: false,
      runBrowser: false,
      runRust: false,
      runStudentReview: true,
    };
  }
  if (cleaned.every((file) => isPureDocFile(file) || isPublishedDocFile(file) || isStudentReviewFile(file))) {
    return {
      tier: 'published-docs',
      runChecks: true,
      runUnitTests: true,
      runBrowser: false,
      runRust: false,
      runStudentReview: cleaned.some(isStudentReviewFile),
    };
  }
  return full;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const stdin = readFileSync(0, 'utf8');
  const files = stdin.split(/\r?\n/).filter((line) => line.trim().length > 0);
  const result = classifyChangedFiles(files);
  const lines = [
    `tier=${result.tier}`,
    `run_checks=${result.runChecks}`,
    `run_unit_tests=${result.runUnitTests}`,
    `run_browser=${result.runBrowser}`,
    `run_rust=${result.runRust}`,
    `run_student_review=${result.runStudentReview}`,
  ];
  console.log(`CI path filter (${files.length} changed files): ${lines.join(', ')}`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join('\n')}\n`);
  }
}
