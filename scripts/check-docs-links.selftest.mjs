import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { checkDocsLinks } from './check-docs-links.mjs';

test('checkDocsLinks verifies relative markdown, root-relative public, and HTML links', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'astraea-doc-links-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'docs'), { recursive: true });
  mkdirSync(join(dir, 'public/guide'), { recursive: true });
  writeFileSync(join(dir, 'docs/accuracy.md'), '# Accuracy\n');
  writeFileSync(join(dir, 'public/guide/index.html'), '<a href="/app/">App</a><img src="/guide/shot.webp" />\n');
  writeFileSync(join(dir, 'public/guide/shot.webp'), 'ok');
  mkdirSync(join(dir, 'app'), { recursive: true });
  writeFileSync(join(dir, 'app/index.html'), 'ok');
  writeFileSync(
    join(dir, 'README.md'),
    '[ok](docs/accuracy.md#section) [ext](https://example.com) `ignored [bad](nope.md)`\n```\n[also ignored](nope2.md)\n```\n',
  );

  const pass = checkDocsLinks(dir, ['README.md', 'public/guide/index.html']);
  assert.deepEqual(pass.broken, []);
  assert.equal(pass.checked, 3);

  writeFileSync(join(dir, 'README.md'), '[broken](docs/missing.md)\n');
  const fail = checkDocsLinks(dir, ['README.md']);
  assert.equal(fail.broken.length, 1);
  assert.equal(fail.broken[0].target, 'docs/missing.md');
});

test('repository user-facing docs and pages have zero broken internal links', () => {
  const root = resolve(import.meta.dirname, '..');
  const result = checkDocsLinks(root);
  assert.deepEqual(result.broken, []);
  assert.ok(result.checked > 20, `expected >20 links checked, got ${result.checked}`);
});
