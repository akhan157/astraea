#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { audit, seal } from '../src/evidence/validation/audit.mjs';
import { sha256File } from '../src/evidence/validation/canonical.mjs';

const read = file => JSON.parse(readFileSync(file, 'utf8'));
const [command, file, digest, measurements, edits] = process.argv.slice(2);
try {
  if (command === 'hash') console.log(sha256File(file));
  else if (command === 'seal') console.log(seal(read(file)));
  else if (command === 'score' && measurements) {
    const result = audit(read(file), digest, read(measurements), edits ? read(edits) : []);
    console.log(JSON.stringify(result, null, 2));
  } else throw new Error('Expected hash FILE, seal PLAN or score PLAN DIGEST OBSERVATIONS [CORRECTIONS]');
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
