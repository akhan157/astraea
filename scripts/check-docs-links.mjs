#!/usr/bin/env node
// Verify that relative file and asset links across user-facing docs and pages
// resolve to existing files in the repository. Deterministic and offline.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_FILES = [
  'README.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
  'CODE_OF_CONDUCT.md',
  'CHANGELOG.md',
  'docs/accuracy.md',
  'docs/roadmap.md',
  'docs/workstation-guide.md',
  'index.html',
  'public/guide/index.html',
];

function stripMarkdownCode(text) {
  return text
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`\n]+`/g, '');
}

export function extractTargets(content, isHtml) {
  const source = isHtml ? content : stripMarkdownCode(content);
  const targets = [];
  if (!isHtml) {
    for (const m of source.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g)) {
      targets.push(m[1]);
    }
  }
  for (const m of source.matchAll(/\b(?:href|src)=["']([^"']+)["']/gi)) {
    targets.push(m[1]);
  }
  return targets;
}

function isSkippable(target) {
  return !target
    || target.startsWith('#')
    || target.startsWith('http://')
    || target.startsWith('https://')
    || target.startsWith('mailto:')
    || target.startsWith('data:')
    || target.includes('%APP_VERSION%');
}

function resolveCandidate(root, filePath, rawTarget) {
  const clean = decodeURIComponent(rawTarget.split('#')[0].split('?')[0]);
  if (!clean) return null;
  if (clean.startsWith('/')) {
    const rel = clean.replace(/^\/+/, '');
    if (!rel) return [resolve(root, 'index.html')];
    return [
      resolve(root, 'public', rel),
      resolve(root, 'public', rel, 'index.html'),
      resolve(root, rel),
      resolve(root, rel, 'index.html'),
    ];
  }
  const baseDir = dirname(resolve(root, filePath));
  const candidates = [
    resolve(baseDir, clean),
    resolve(baseDir, clean, 'index.html'),
  ];
  if (filePath === 'index.html') {
    const rel = clean.replace(/^\.\//, '');
    candidates.push(resolve(root, 'public', rel), resolve(root, 'public', rel, 'index.html'));
  }
  return candidates;
}

export function checkDocsLinks(root, files = DEFAULT_FILES) {
  const broken = [];
  let checked = 0;
  for (const file of files) {
    const abs = resolve(root, file);
    if (!existsSync(abs)) {
      broken.push({ file, target: file, reason: 'source file missing' });
      continue;
    }
    const content = readFileSync(abs, 'utf8');
    const isHtml = file.endsWith('.html');
    for (const rawTarget of extractTargets(content, isHtml)) {
      if (isSkippable(rawTarget)) continue;
      const candidates = resolveCandidate(root, file, rawTarget);
      if (!candidates) continue;
      checked++;
      if (!candidates.some((p) => existsSync(p))) {
        broken.push({ file, target: rawTarget, reason: 'target not found' });
      }
    }
  }
  return { checked, broken };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const { checked, broken } = checkDocsLinks(root);
  if (broken.length > 0) {
    console.error(`Broken documentation/page links (${broken.length}):`);
    for (const item of broken) console.error(`- ${item.file}: ${item.target} (${item.reason})`);
    process.exit(1);
  }
  console.log(`Docs link check passed: ${checked} internal links verified across ${DEFAULT_FILES.length} files.`);
}
