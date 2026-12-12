import { exportRevisionBundle, parseRevisionBundle, projectKeyOf, type ProjectRevisionLedger } from '../application/revisions';
import { sha256HexOfText } from '../evidence/logProvenance';
import { MAX_PROJECT_ARCHIVE_BYTES } from '../io/files';
import { readProject, writeProject, type ProjectEnvelope } from './projectJson';

// Keep both documents byte-for-byte inside the wrapper. Their existing readers
// own migrations and validation, including the projects inside snapshots.
const schema = 'astraea.project-archive';
const version = 1;

function checkSize(bytes: number) {
  if (bytes > MAX_PROJECT_ARCHIVE_BYTES) throw new Error('Complete archives are limited to 64 MiB.');
}

async function digest(text: string) {
  const hash = await sha256HexOfText(text);
  if (hash === 'unavailable') throw new Error('SHA-256 is unavailable. Use a secure browser context.');
  return hash;
}

function validatePair(project: ProjectEnvelope, ledger: ProjectRevisionLedger) {
  const key = projectKeyOf(project);
  if (key !== ledger.projectKey || ledger.variants.some(v => v.projectKey !== key)
    || ledger.revisions.some(r => r.projectKey !== key)) {
    throw new Error('Revision history belongs to a different project.');
  }
  // Deleted and expired snapshots can leave historical pointers behind.
  const owners = new Map(ledger.revisions.map(r => [r.id, r.variantId]));
  for (const variant of ledger.variants) {
    const head = variant.headRevisionId;
    if (head && owners.has(head) && owners.get(head) !== variant.id) {
      throw new Error('A revision head belongs to another variant.');
    }
  }
  return { project, ledger };
}

export async function writeProjectArchive(project: ProjectEnvelope, ledger: ProjectRevisionLedger) {
  const projectJson = writeProject(project);
  const historyJson = exportRevisionBundle(ledger);
  checkSize(projectJson.length + historyJson.length);
  validatePair(readProject(projectJson), parseRevisionBundle(historyJson).ledger);
  const text = JSON.stringify({
    schema, version, projectJson, historyJson,
    projectSha256: await digest(projectJson),
    historySha256: await digest(historyJson),
  });
  checkSize(new TextEncoder().encode(text).length);
  return text;
}

export async function readProjectArchive(file: Pick<File, 'size' | 'text'>) {
  checkSize(file.size);
  const text = await file.text();
  checkSize(new TextEncoder().encode(text).length);
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('Invalid archive JSON.');
  }
  if (raw?.schema !== schema || raw.version !== version) throw new Error('Unsupported archive format or version.');
  const { projectJson, historyJson, projectSha256, historySha256 } = raw;
  if (typeof projectJson !== 'string' || typeof historyJson !== 'string'
    || typeof projectSha256 !== 'string' || typeof historySha256 !== 'string'
    || projectSha256 !== await digest(projectJson) || historySha256 !== await digest(historyJson)) {
    throw new Error('Archive integrity check failed. Choose an intact copy.');
  }
  return validatePair(readProject(projectJson), parseRevisionBundle(historyJson).ledger);
}
