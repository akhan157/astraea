#!/usr/bin/env node
// Regenerate the accuracy claim blocks (README.md, index.html, docs/accuracy.md)
// from src/evidence/records/collegiate-b15-b27.v1.json. Only text between the
// `evidence:*` markers changes; the same test then verifies the result.
import { spawnSync } from 'node:child_process';

const bin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const result = spawnSync(bin, ['vitest', 'run', 'src/evidence/publishedClaims.test.ts'], {
  stdio: 'inherit',
  env: { ...process.env, UPDATE_EVIDENCE_CLAIMS: '1' },
  shell: process.platform === 'win32',
});
process.exit(result.status ?? 1);
