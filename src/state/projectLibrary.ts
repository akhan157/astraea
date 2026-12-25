/**
 * Multi-project browser workspace library: named project snapshots persisted
 * in IndexedDB, with a graceful localStorage / in-memory fallback where
 * IndexedDB is unavailable (jsdom, private browsing, restricted contexts).
 *
 * Independent of both `astraea.working-session.v1` (crash recovery) and
 * `astraea.project.v1` (the single revisioned browser slot), so existing
 * recovery and single-slot workflows stay completely untouched.
 */

import { create } from 'zustand';
import {
  InvalidProjectError,
  readProject,
  writeProject,
  type ProjectEnvelope,
} from '../formats/projectJson';
import type { StorageLike } from '../formats/projectStorage';

/** Dedicated IndexedDB database name (isolated from the `astraea` v1 DB). */
export const PROJECT_LIBRARY_DB_NAME = 'astraea.library.v1';
/** IndexedDB schema version (v2 splits lightweight `summaries` from `slots` payloads). */
export const PROJECT_LIBRARY_DB_VERSION = 2;
const PROJECT_LIBRARY_STORE = 'slots';
const PROJECT_LIBRARY_SUMMARIES_STORE = 'summaries';
// Library instances in one tab share the same localStorage and Web Lock.
const localWriters = new Map<string, Promise<void>>();
/** localStorage fallback key when IndexedDB is unavailable. */
export const PROJECT_LIBRARY_FALLBACK_KEY = 'astraea.project-library.v1';
/** Maximum number of named projects stored in the browser library. */
export const MAX_LIBRARY_SLOTS = 20;
/** Hard UTF-8 byte ceiling per saved project slot (16 MiB). */
export const MAX_LIBRARY_SLOT_BYTES = 16 * 1024 * 1024;
const MAX_SLOT_NAME_LENGTH = 120;

/** Lightweight metadata shown in the Project menu and Start screen lists. */
export interface SavedProjectSummary {
  id: string;
  name: string;
  vehicleName: string;
  savedAt: string;
  updatedAt: string;
  /** Revision identity independent of timestamps and reusable imported IDs. */
  revision?: string;
  sizeBytes: number;
  componentCount: number;
  teamName?: string;
  owner?: string;
}

/** Where library slots actually live. Only `memory` is lost when the tab closes. */
export type LibraryPersistence = 'indexeddb' | 'local-storage' | 'memory';

/** Outcome of a save: the summary plus where it went and whether it replaced a slot. */
export interface SavedProjectResult extends SavedProjectSummary {
  /** True when storage is blocked and the slot lives only in this tab's memory. */
  temporary: boolean;
  persistence: LibraryPersistence;
  /** True when an existing slot with the same (normalized) name was updated. */
  replaced: boolean;
}

/**
 * What the caller believes about the target name when it saves:
 * - omitted: legacy behaviour, update the slot with the same name or create one;
 * - `null`: no slot with this name should exist (a create);
 * - a listed summary: replace exactly that slot revision. Timestamp-only
 *   expectations are accepted for legacy records without a revision token.
 * A different matching slot throws LibraryNameConflictError. A missing overwrite
 * target throws LibrarySlotMissingError.
 */
type LibrarySlotExpectation = Pick<SavedProjectSummary, 'id' | 'updatedAt' | 'revision'>;
export type LibrarySaveExpectation = LibrarySlotExpectation | null;

export interface DeleteProjectSlotOptions {
  expect: LibrarySlotExpectation;
}

export interface SaveProjectSlotOptions {
  expect?: LibrarySaveExpectation;
}

/** Another save created or changed the slot with this name since the caller looked. */
export class LibraryNameConflictError extends Error {
  readonly existing: SavedProjectSummary;
  constructor(existing: SavedProjectSummary) {
    super(`A project named “${existing.name}” was saved in the browser library by another tab or window.`);
    this.name = 'LibraryNameConflictError';
    this.existing = existing;
  }
}

/** A confirmed overwrite target disappeared before the save could commit. */
export class LibrarySlotMissingError extends Error {
  constructor(name: string) {
    super(`The library slot for “${name}” is no longer available. Reopen the library before saving again.`);
    this.name = 'LibrarySlotMissingError';
  }
}

/**
 * The localStorage fallback holds bytes that are not a readable library. They
 * are never overwritten; `rawText` is the exact stored text for recovery.
 */
export class LibraryStorageCorruptError extends Error {
  readonly rawText: string;
  constructor(rawText: string) {
    super('The browser library storage is unreadable; it was left untouched');
    this.name = 'LibraryStorageCorruptError';
    this.rawText = rawText;
  }
}

interface LibrarySlotRecord extends SavedProjectSummary {
  version: 1;
  projectJson: string;
}

interface LibrarySummaryRecord extends SavedProjectSummary {
  version: 2;
}

interface LibraryPayloadRecord {
  id: string;
  version: 2;
  projectJson: string;
}

type LibrarySummaryLike = LibrarySlotRecord | LibrarySummaryRecord;

export interface ProjectLibrary {
  listSavedProjects(): Promise<SavedProjectSummary[]>;
  saveProjectSlot(name: string, project: ProjectEnvelope, options?: SaveProjectSlotOptions): Promise<SavedProjectResult>;
  loadProjectSlot(id: string): Promise<ProjectEnvelope | null>;
  deleteProjectSlot(id: string, options?: DeleteProjectSlotOptions): Promise<boolean>;
  /** Where saves currently go (opens IndexedDB if needed to find out). */
  persistence(): Promise<LibraryPersistence>;
  /** Exact unreadable fallback bytes, or null when the library is readable. */
  readUnreadableLibraryData(): Promise<string | null>;
}

export interface ProjectLibraryOptions {
  /** Override IndexedDB factory (`null` forces fallback backend). */
  indexedDB?: IDBFactory | null;
  /** Override localStorage fallback (`null` forces in-memory fallback). */
  storage?: StorageLike | null;
  /** Override IndexedDB database name (useful for isolated tests). */
  dbName?: string;
  /** Override localStorage key (useful for isolated tests). */
  storageKey?: string;
}

/** Builds the record to write from the current same-name match (inside the write). */
type RecordBuilder = (match: SavedProjectSummary | null, occupied: (id: string) => boolean) => LibrarySlotRecord;

interface LibraryBackend {
  readonly persistence: LibraryPersistence;
  /** Resolve once the backend is usable (IndexedDB open); rejects like other calls. */
  ready(): Promise<void>;
  listSummaries(): Promise<SavedProjectSummary[]>;
  getPayloadJson(id: string): Promise<string | null>;
  /**
   * Find the slot whose normalized name equals `nameKey`, build the record and
   * write it, all in one atomic step, so simultaneous saves never create two
   * slots with the same name. Returns the summary written and whether it replaced one.
   */
  upsertByName(nameKey: string, build: RecordBuilder, maxSlots: number): Promise<{ summary: SavedProjectSummary; replaced: boolean }>;
  deleteRecord(id: string, check?: (record: unknown) => void): Promise<boolean>;
  unreadableData(): Promise<string | null>;
  /** Reserve a colliding fallback slot's public ID before freeing the primary ID. */
  rekeyCollision?(id: string, alias: string): void;
}

/** Reactive counter bumped whenever a slot is saved or deleted via the default library. */
export const useProjectLibraryVersion = create<{ version: number; bump: () => void }>((set) => ({
  version: 0,
  bump: () => set((state) => ({ version: state.version + 1 })),
}));

const encoder = new TextEncoder();
const utf8Bytes = (text: string): number => encoder.encode(text).byteLength;

function normalizeSlotName(raw: string): string {
  const cleaned = raw.replace(/[\r\n\t]+/g, ' ').trim();
  if (cleaned.length === 0) {
    throw new Error('Enter a name for the project before saving it to the browser library.');
  }
  return cleaned.length > MAX_SLOT_NAME_LENGTH ? cleaned.slice(0, MAX_SLOT_NAME_LENGTH).trim() : cleaned;
}

/**
 * Comparison key for slot names: Unicode-compatible forms, collapsed
 * whitespace and case folded, so “Rev A”, “rev  a” and “Ｒｅｖ Ａ” are one slot.
 */
export function librarySlotNameKey(name: string): string {
  return name.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}

function makeSlotId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'project';
  const rand = Math.random().toString(36).slice(2, 8);
  return `${slug}-${Date.now().toString(36)}-${rand}`;
}

function isSlotRecord(value: unknown): value is LibrarySlotRecord {
  if (!value || typeof value !== 'object') return false;
  const r = value as Partial<LibrarySlotRecord>;
  return (
    r.version === 1
    && typeof r.id === 'string' && r.id.length > 0
    && typeof r.name === 'string' && r.name.length > 0
    && typeof r.vehicleName === 'string'
    && typeof r.savedAt === 'string'
    && typeof r.updatedAt === 'string'
    && typeof r.sizeBytes === 'number' && Number.isFinite(r.sizeBytes) && r.sizeBytes >= 0
    && typeof r.componentCount === 'number' && Number.isInteger(r.componentCount) && r.componentCount >= 0
    && typeof r.projectJson === 'string'
  );
}

function isSummaryRecord(value: unknown): value is LibrarySummaryRecord {
  if (!value || typeof value !== 'object') return false;
  const r = value as Partial<LibrarySummaryRecord>;
  return (
    r.version === 2
    && typeof r.id === 'string' && r.id.length > 0
    && typeof r.name === 'string' && r.name.length > 0
    && typeof r.vehicleName === 'string'
    && typeof r.savedAt === 'string'
    && typeof r.updatedAt === 'string'
    && typeof r.sizeBytes === 'number' && Number.isFinite(r.sizeBytes) && r.sizeBytes >= 0
    && typeof r.componentCount === 'number' && Number.isInteger(r.componentCount) && r.componentCount >= 0
  );
}

function isPayloadRecord(value: unknown): value is LibraryPayloadRecord {
  if (!value || typeof value !== 'object') return false;
  const r = value as Partial<LibraryPayloadRecord>;
  return r.version === 2 && typeof r.id === 'string' && r.id.length > 0 && typeof r.projectJson === 'string';
}

function matchesRevision(record: SavedProjectSummary, expected: LibrarySlotExpectation): boolean {
  return record.id === expected.id && record.updatedAt === expected.updatedAt
    && record.revision === expected.revision;
}

function toSummary(record: LibrarySummaryLike): SavedProjectSummary {
  const base: SavedProjectSummary = {
    id: record.id,
    name: record.name,
    vehicleName: record.vehicleName,
    savedAt: record.savedAt,
    updatedAt: record.updatedAt,
    ...(typeof record.revision === 'string' && { revision: record.revision }),
    sizeBytes: record.sizeBytes,
    componentCount: record.componentCount,
  };
  if (typeof record.teamName === 'string' || typeof record.owner === 'string') {
    return {
      ...base,
      ...(typeof record.teamName === 'string' && { teamName: record.teamName }),
      ...(typeof record.owner === 'string' && { owner: record.owner }),
    };
  }
  return record.version === 1 ? { ...base, ...listingMetadata(record.projectJson) } : base;
}

function toSummaryRecord(record: LibrarySlotRecord): LibrarySummaryRecord {
  return { ...toSummary(record), version: 2 };
}

function toPayloadRecord(record: LibrarySlotRecord): LibraryPayloadRecord {
  return { id: record.id, version: 2, projectJson: record.projectJson };
}

// Listing must tolerate unreadable slots and newer envelopes without loading
// them into the editor. Never copy the team history or reviews into summaries.
function listingMetadata(json: string): Pick<SavedProjectSummary, 'teamName' | 'owner'> {
  if (json.length > MAX_LIBRARY_SLOT_BYTES || !json.includes('"team"') || utf8Bytes(json) > MAX_LIBRARY_SLOT_BYTES) return {};
  try {
    const team = JSON.parse(json)?.team;
    const label = (value: unknown) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, MAX_SLOT_NAME_LENGTH) : '';
    const teamName = label(team?.name);
    const owner = label(team?.owner);
    return { ...(teamName && { teamName }), ...(owner && { owner }) };
  } catch {
    return {};
  }
}

function sortSummaries(summaries: SavedProjectSummary[]): SavedProjectSummary[] {
  return [...summaries]
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.name.localeCompare(b.name));
}

/** Most recently updated valid slot whose normalized name matches. */
function findByNameKey(summaries: Iterable<SavedProjectSummary>, nameKey: string): SavedProjectSummary | null {
  let best: SavedProjectSummary | null = null;
  for (const value of summaries) {
    if (librarySlotNameKey(value.name) !== nameKey) continue;
    if (best === null || Date.parse(value.updatedAt) > Date.parse(best.updatedAt)) best = value;
  }
  return best;
}

const fullError = (): Error =>
  new Error(`Browser library is full (maximum ${MAX_LIBRARY_SLOTS} saved projects). Delete an older project to save a new one.`);

function openLibraryDb(factory: IDBFactory, dbName: string, onVersionChange?: () => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(dbName, PROJECT_LIBRARY_DB_VERSION);
    } catch (err) {
      reject(new Error(`Browser library IndexedDB unavailable: ${err instanceof Error ? err.message : String(err)}`));
      return;
    }
    request.onupgradeneeded = (event) => {
      const db = request.result;
      const tx = request.transaction;
      const slotsStore = db.objectStoreNames.contains(PROJECT_LIBRARY_STORE)
        ? tx!.objectStore(PROJECT_LIBRARY_STORE)
        : db.createObjectStore(PROJECT_LIBRARY_STORE, { keyPath: 'id' });
      const summariesStore = db.objectStoreNames.contains(PROJECT_LIBRARY_SUMMARIES_STORE)
        ? tx!.objectStore(PROJECT_LIBRARY_SUMMARIES_STORE)
        : db.createObjectStore(PROJECT_LIBRARY_SUMMARIES_STORE, { keyPath: 'id' });

      // Atomic v1 -> v2 migration: stream existing v1 records out of `slots`,
      // split lightweight metadata into `summaries`, and slim `slots` to
      // `{ id, version: 2, projectJson }`. Any unrecognized/future entry is
      // left untouched in `slots` so no bytes are lost.
      if (event.oldVersion > 0 && event.oldVersion < 2) {
        const cursorReq = slotsStore.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor) return;
          const value: unknown = cursor.value;
          if (isSlotRecord(value)) {
            summariesStore.put(toSummaryRecord(value));
            cursor.update(toPayloadRecord(value));
          }
          cursor.continue();
        };
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        onVersionChange?.();
      };
      resolve(db);
    };
    request.onerror = () => reject(new Error(`Browser library IndexedDB open failed: ${request.error?.message ?? 'unknown error'}`));
    request.onblocked = () => reject(new Error('Browser library IndexedDB open was blocked'));
  });
}

function createIndexedDbLibraryBackend(factory: IDBFactory, dbName: string): LibraryBackend {
  let dbPromise: Promise<IDBDatabase> | null = null;
  const getDb = (): Promise<IDBDatabase> => {
    if (!dbPromise) {
      dbPromise = openLibraryDb(factory, dbName, () => {
        dbPromise = null;
      }).catch((err) => {
        dbPromise = null;
        throw err;
      });
    }
    return dbPromise;
  };
  return {
    persistence: 'indexeddb',
    async ready() {
      await getDb();
    },
    async listSummaries() {
      const db = await getDb();
      // Read ONLY the lightweight `summaries` store — never touches multi-MB `slots` payloads.
      const tx = db.transaction(PROJECT_LIBRARY_SUMMARIES_STORE, 'readonly');
      const req = tx.objectStore(PROJECT_LIBRARY_SUMMARIES_STORE).getAll();
      return new Promise<SavedProjectSummary[]>((resolve, reject) => {
        req.onsuccess = () => {
          const rows = Array.isArray(req.result)
            ? req.result.filter(isSummaryRecord).map(toSummary)
            : [];
          resolve(rows);
        };
        req.onerror = () => reject(new Error(`Browser library read failed: ${req.error?.message ?? 'unknown error'}`));
      });
    },
    async getPayloadJson(id) {
      const db = await getDb();
      const tx = db.transaction(PROJECT_LIBRARY_STORE, 'readonly');
      const req = tx.objectStore(PROJECT_LIBRARY_STORE).get(id);
      return new Promise<string | null>((resolve, reject) => {
        req.onsuccess = () => {
          if (req.result === undefined) { resolve(null); return; }
          if (isPayloadRecord(req.result) || isSlotRecord(req.result)) {
            resolve(req.result.projectJson);
            return;
          }
          reject(new InvalidProjectError('Saved library entry is malformed'));
        };
        req.onerror = () => reject(new Error(`Browser library read failed: ${req.error?.message ?? 'unknown error'}`));
      });
    },
    async upsertByName(nameKey, build, maxSlots) {
      const db = await getDb();
      // One atomic readwrite transaction across both stores: reads only
      // lightweight `summaries` for name/revision/cap checks, then writes both
      // `summaries` and `slots` together so they can never drift apart.
      const tx = db.transaction([PROJECT_LIBRARY_SUMMARIES_STORE, PROJECT_LIBRARY_STORE], 'readwrite');
      const summariesStore = tx.objectStore(PROJECT_LIBRARY_SUMMARIES_STORE);
      const slotsStore = tx.objectStore(PROJECT_LIBRARY_STORE);
      let failure: unknown = null;
      let outcome: { summary: SavedProjectSummary; replaced: boolean } | null = null;
      const done = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(failure ?? new Error(`Browser library write failed: ${tx.error?.message ?? 'transaction aborted'}`));
      });
      const allReq = summariesStore.getAll();
      allReq.onsuccess = () => {
        try {
          const rawRows: unknown[] = Array.isArray(allReq.result) ? allReq.result : [];
          const validSummaries = rawRows.filter(isSummaryRecord).map(toSummary);
          const match = findByNameKey(validSummaries, nameKey);
          const record = build(match, id => rawRows.some(row => (row as { id?: unknown })?.id === id));
          const exists = rawRows.some((row) => (row as { id?: unknown })?.id === record.id);
          if (!exists && rawRows.length >= maxSlots) throw fullError();
          const summaryRec = toSummaryRecord(record);
          summariesStore.put(summaryRec);
          slotsStore.put(toPayloadRecord(record));
          outcome = { summary: toSummary(summaryRec), replaced: match !== null };
        } catch (err) {
          failure = err;
          tx.abort();
        }
      };
      allReq.onerror = () => {
        failure = new Error(`Browser library write failed: ${allReq.error?.message ?? 'unknown error'}`);
        tx.abort();
      };
      await done;
      if (outcome === null) throw new Error('Browser library write failed: no record written');
      return outcome;
    },
    async deleteRecord(id, check) {
      const db = await getDb();
      const tx = db.transaction([PROJECT_LIBRARY_SUMMARIES_STORE, PROJECT_LIBRARY_STORE], 'readwrite');
      const summariesStore = tx.objectStore(PROJECT_LIBRARY_SUMMARIES_STORE);
      const slotsStore = tx.objectStore(PROJECT_LIBRARY_STORE);
      let existed = false;
      let failure: unknown;
      const done = new Promise<boolean>((resolve, reject) => {
        tx.oncomplete = () => resolve(existed);
        tx.onabort = () => reject(failure ?? new Error(`Browser library delete failed: ${tx.error?.message ?? 'transaction aborted'}`));
      });
      const getReq = summariesStore.get(id);
      getReq.onsuccess = () => {
        existed = getReq.result !== undefined;
        if (!existed) return;
        try {
          check?.(getReq.result);
        } catch (err) {
          failure = err;
          tx.abort();
          return;
        }
        try {
          summariesStore.delete(id);
          slotsStore.delete(id);
        } catch (err) {
          // If the first delete already aborted the transaction, let tx.onabort
          // surface the standard "Browser library delete failed" error.
          if (!(err instanceof Error && /transaction.*not active|TransactionInactiveError/i.test(`${err.name} ${err.message}`))) {
            failure = err;
            try { tx.abort(); } catch { /* already aborting */ }
          }
        }
      };
      await done;
      return existed;
    },
    async unreadableData() {
      return null;
    },
  };
}

function createMemoryLibraryBackend(): LibraryBackend {
  const map = new Map<string, LibrarySlotRecord>();
  return {
    persistence: 'memory',
    async ready() {},
    async listSummaries() {
      return [...map.values()].map(toSummary);
    },
    async getPayloadJson(id) {
      return map.get(id)?.projectJson ?? null;
    },
    async upsertByName(nameKey, build, maxSlots) {
      // Synchronous from lookup to write: no other save can interleave.
      const match = findByNameKey([...map.values()].map(toSummary), nameKey);
      const record = build(match, id => map.has(id));
      if (!map.has(record.id) && map.size >= maxSlots) throw fullError();
      map.set(record.id, record);
      return { summary: toSummary(record), replaced: match !== null };
    },
    async deleteRecord(id, check) {
      if (!map.has(id)) return false;
      check?.(map.get(id));
      return map.delete(id);
    },
    async unreadableData() {
      return null;
    },
  };
}

type StoredMap =
  | { state: 'empty' }
  | { state: 'ok'; raw: Record<string, unknown> }
  | { state: 'corrupt'; text: string };

function createStorageLibraryBackend(storage: StorageLike, storageKey: string): LibraryBackend {
  /**
   * Read the fallback map without discarding anything: malformed entries are
   * kept verbatim (and written back unchanged), and unparseable text marks the
   * whole store corrupt so no write can replace it.
   */
  const readStored = (): StoredMap => {
    const text = storage.getItem(storageKey);
    if (text === null || text === '') return { state: 'empty' };
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { state: 'corrupt', text };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { state: 'corrupt', text };
    return { state: 'ok', raw: parsed as Record<string, unknown> };
  };
  const writable = (): Record<string, unknown> => {
    const stored = readStored();
    if (stored.state === 'corrupt') throw new LibraryStorageCorruptError(stored.text);
    return stored.state === 'ok' ? { ...stored.raw } : {};
  };
  const validRecords = (raw: Record<string, unknown>): LibrarySlotRecord[] =>
    Object.entries(raw).flatMap(([id, row]) => isSlotRecord(row) && row.id === id ? [row] : []);
  const writeMap = (entries: Record<string, unknown>): void => {
    try {
      storage.setItem(storageKey, JSON.stringify(entries));
    } catch (err) {
      throw new Error(`Browser library write failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  return {
    persistence: 'local-storage',
    rekeyCollision(id, alias) {
      const entries = writable();
      const row = entries[id];
      if (!Object.hasOwn(entries, id)) return;
      if (!isSlotRecord(row) || row.id !== id || Object.hasOwn(entries, alias)) {
        throw new Error('Cannot safely separate the saved projects with this ID.');
      }
      entries[alias] = { ...row, id: alias };
      delete entries[id];
      writeMap(entries);
    },
    async ready() {},
    async listSummaries() {
      const stored = readStored();
      if (stored.state === 'corrupt') throw new LibraryStorageCorruptError(stored.text);
      return stored.state === 'ok' ? validRecords(stored.raw).map(toSummary) : [];
    },
    async getPayloadJson(id) {
      const stored = readStored();
      if (stored.state === 'empty') return null;
      if (stored.state === 'corrupt') throw new InvalidProjectError('Saved library storage is corrupt');
      if (!Object.prototype.hasOwnProperty.call(stored.raw, id)) return null;
      const candidate = stored.raw[id];
      if (!isSlotRecord(candidate)) {
        throw new InvalidProjectError('Saved library entry is malformed');
      }
      return candidate.projectJson;
    },
    async upsertByName(nameKey, build, maxSlots) {
      // Read-check-write is synchronous, so no other save in this page interleaves.
      const entries = writable();
      const valid = validRecords(entries);
      const match = findByNameKey(valid.map(toSummary), nameKey);
      const record = build(match, id => Object.hasOwn(entries, id));
      if (!Object.prototype.hasOwnProperty.call(entries, record.id) && valid.length >= maxSlots) throw fullError();
      entries[record.id] = record;
      writeMap(entries);
      return { summary: toSummary(record), replaced: match !== null };
    },
    async deleteRecord(id, check) {
      const entries = writable();
      if (!Object.prototype.hasOwnProperty.call(entries, id)) return false;
      check?.(entries[id]);
      delete entries[id];
      writeMap(entries);
      return true;
    },
    async unreadableData() {
      const stored = readStored();
      return stored.state === 'corrupt' ? stored.text : null;
    },
  };
}

function resolveFallbackBackend(options?: ProjectLibraryOptions): LibraryBackend {
  const key = options?.storageKey ?? PROJECT_LIBRARY_FALLBACK_KEY;
  if (options?.storage === null) return createMemoryLibraryBackend();
  const candidate = options?.storage ?? (() => {
    try {
      return (globalThis as { localStorage?: StorageLike }).localStorage ?? null;
    } catch {
      return null;
    }
  })();
  if (!candidate) return createMemoryLibraryBackend();
  try {
    // Probe read access; private browsing or sandboxed iframes can throw SecurityError.
    candidate.getItem(key);
    return createStorageLibraryBackend(candidate, key);
  } catch {
    return createMemoryLibraryBackend();
  }
}

/**
 * Create a project library instance. Prefers IndexedDB when available; falls
 * back gracefully to localStorage (or in-memory storage when storage is blocked)
 * if IndexedDB is absent or refuses to open. A save that lands in memory is
 * reported as `temporary` so the caller never presents it as saved.
 */
export function createProjectLibrary(options?: ProjectLibraryOptions): ProjectLibrary {
  const dbName = options?.dbName ?? PROJECT_LIBRARY_DB_NAME;
  const fallback = resolveFallbackBackend(options);
  const idbFactory = options?.indexedDB === null
    ? null
    : options?.indexedDB ?? (() => {
      try {
        return (globalThis as { indexedDB?: IDBFactory }).indexedDB ?? null;
      } catch {
        return null;
      }
    })();

  let useFallback = idbFactory === null;
  const primary = idbFactory ? createIndexedDbLibraryBackend(idbFactory, dbName) : null;

  // Do not queue a contending writer behind another tab. Chromium may
  // still have that tab's previous localStorage snapshot cached on handoff.
  function runFallback<T>(run: (backend: LibraryBackend) => Promise<T>, writing: boolean): Promise<T> {
    const locks = globalThis.navigator?.locks;
    if (!writing || !locks || fallback.persistence === 'memory') return run(fallback);
    const key = 'astraea-library:' + (options?.storageKey ?? PROJECT_LIBRARY_FALLBACK_KEY);
    const previous = localWriters.get(key) ?? Promise.resolve();
    const write = previous.then(() => locks.request(key, { ifAvailable: true }, async lock => {
      if (!lock) {
        const busy = new Error('The browser library is busy in another tab. Reopen the library and try again.');
        busy.name = 'LibraryBusyError';
        throw busy;
      }
      const result = await run(fallback);
      // Let the browser publish the storage change before releasing the lock.
      await new Promise(resolve => setTimeout(resolve, 0));
      return result;
    }));
    // A failed save must not prevent the next caller from taking the lock.
    const settled = write.then(() => {}, () => {});
    localWriters.set(key, settled);
    return write.finally(() => {
      if (localWriters.get(key) === settled) localWriters.delete(key);
    });
  }

  async function withBackend<T>(run: (backend: LibraryBackend) => Promise<T>, allowFallbackOnOpenFailure = true, writing = false): Promise<T> {
    if (useFallback || primary === null) return runFallback(run, writing);
    try {
      await primary.ready();
    } catch (err) {
      // Only fall back when IndexedDB itself is unavailable/blocked (e.g. Firefox
      // private browsing); never mask validation, cap, or corrupt-project errors.
      const msg = err instanceof Error ? err.message : '';
      if (allowFallbackOnOpenFailure && /IndexedDB (unavailable|open failed|open was blocked)/.test(msg)) {
        useFallback = true;
        return runFallback(run, writing);
      }
      throw err;
    }
    return run(primary);
  }

  // Read both stores in place. Opening the library must never require free
  // quota, a successful migration, or deleting the only copy of a project.
  async function secondarySummaries(backend: LibraryBackend): Promise<SavedProjectSummary[]> {
    if (backend !== primary || fallback.persistence !== 'local-storage') return [];
    try {
      return await fallback.listSummaries();
    } catch (error) {
      // A corrupt fallback must not hide healthy IndexedDB slots. Its exact
      // bytes remain available via readUnreadableLibraryData.
      if (error instanceof LibraryStorageCorruptError) return [];
      throw error;
    }
  }

  // Neither generated nor imported IDs contain a colon. Keep ordinary IDs
  // unchanged because they also key revision history.
  function aliasFor(id: string, local: SavedProjectSummary[]) {
    let alias = 'local:' + id;
    while (local.some(row => row.id === alias)) alias = 'local:' + alias;
    return alias;
  }

  function localView(row: SavedProjectSummary, primaryRows: SavedProjectSummary[], local: SavedProjectSummary[]) {
    return primaryRows.some(other => other.id === row.id) ? { ...row, id: aliasFor(row.id, local) } : row;
  }

  async function localById(id: string, local: SavedProjectSummary[]) {
    const direct = local.find(row => row.id === id);
    if (direct || !id.startsWith('local:') || !primary) return direct;
    const rows = await primary.listSummaries();
    return local.find(row => localView(row, rows, local).id === id);
  }

  return {
    async listSavedProjects() {
      const summaries = await withBackend(async b => {
        const rows = await b.listSummaries();
        const local = await secondarySummaries(b);
        return [...rows, ...local.map(row => localView(row, rows, local))];
      });
      return sortSummaries(summaries);
    },

    async saveProjectSlot(rawName: string, project: ProjectEnvelope, saveOptions?: SaveProjectSlotOptions) {
      const name = normalizeSlotName(rawName);
      const nameKey = librarySlotNameKey(name);
      // Keep all samples. Indentation alone can push a guided session over the slot limit.
      const projectJson = writeProject(project, 0);
      const sizeBytes = utf8Bytes(projectJson);
      if (sizeBytes > MAX_LIBRARY_SLOT_BYTES) {
        const mb = (sizeBytes / (1024 * 1024)).toFixed(1);
        throw new Error(`Project is ${mb} MiB, which exceeds the 16 MiB browser library slot limit.`);
      }
      const expectation = saveOptions && 'expect' in saveOptions ? saveOptions.expect : undefined;
      const build: RecordBuilder = (match, occupied) => {
        if (expectation && match === null) throw new LibrarySlotMissingError(name);
        if (expectation !== undefined && match !== null
          && (expectation === null || !matchesRevision(match, expectation))) {
          throw new LibraryNameConflictError(match);
        }
        let now = new Date().toISOString();
        // Keep successive updates ordered even when the wall clock stalls.
        if (match && now <= match.updatedAt) now = new Date(Date.parse(match.updatedAt) + 1).toISOString();
        // Imports already own an isolated history. Claim that ID once, inside
        // the backend write, so a subsequent Save As cannot overwrite its owner.
        const imported = project.historySlotId;
        const available = imported && /^(archive|import)-[a-z0-9-]+$/i.test(imported) && !occupied(imported);
        const id = match?.id ?? (available ? imported : makeSlotId(name));
        if (!match && occupied(id)) throw new Error('Project ID already in use. Try saving again.');
        return {
          version: 1,
          id,
          name,
          vehicleName: project.vehicle.name || name,
          savedAt: match ? match.savedAt : now,
          updatedAt: now,
          revision: Array.from(globalThis.crypto.getRandomValues(new Uint32Array(4)), word => word.toString(16).padStart(8, '0')).join(''),
          sizeBytes,
          componentCount: project.vehicle.components.length,
          ...(project.team ? listingMetadata(projectJson) : {}),
          projectJson,
        };
      };
      let persistence: LibraryPersistence = fallback.persistence;
      const { summary, replaced } = await withBackend(async b => {
        persistence = b.persistence;
        const local = await secondarySummaries(b);
        const candidate = findByNameKey(local, nameKey);
        if (candidate) {
          const rows = await b.listSummaries();
          const existing = findByNameKey(rows, nameKey);
          const visible = localView(candidate, rows, local);
          if (existing && !expectation) throw new LibraryNameConflictError(existing);
          if (!existing || expectation?.id === visible.id) {
            persistence = fallback.persistence;
            return runFallback(async store => {
              const result = await store.upsertByName(nameKey, (current, occupied) => {
                if (!current) throw new LibrarySlotMissingError(name);
                if (current.id !== candidate.id) throw new LibraryNameConflictError(localView(current, rows, local));
                const updated = build(localView(current, rows, local), occupied);
                return { ...updated, id: current.id };
              }, MAX_LIBRARY_SLOTS);
              return { ...result, summary: localView(result.summary, rows, local) };
            }, true);
          }
        }
        return b.upsertByName(nameKey, (match, occupied) => {
          if (!match && candidate) throw new LibraryNameConflictError(candidate);
          return build(match, id => occupied(id) || local.some(row => row.id === id));
        }, MAX_LIBRARY_SLOTS - local.length);
      }, true, true);
      return { ...summary, replaced, persistence, temporary: persistence === 'memory' };
    },

    async loadProjectSlot(id: string) {
      if (!id || typeof id !== 'string') return null;
      const projectJson = await withBackend(async b => {
        const direct = await b.getPayloadJson(id);
        if (direct !== null || b !== primary) return direct;
        const local = await secondarySummaries(b);
        const target = await localById(id, local);
        return target ? fallback.getPayloadJson(target.id) : null;
      }, false);
      if (projectJson === null) return null;
      if (utf8Bytes(projectJson) > MAX_LIBRARY_SLOT_BYTES) {
        throw new InvalidProjectError('Saved library project exceeds the 16 MiB size limit');
      }
      return readProject(projectJson);
    },

    async deleteProjectSlot(id: string, options?: DeleteProjectSlotOptions) {
      if (!id || typeof id !== 'string') return false;
      const expected = options?.expect;
      const check = expected && ((record: unknown) => {
        if (!isSlotRecord(record) && !isSummaryRecord(record)) {
          throw new InvalidProjectError('Saved library entry is malformed');
        }
        const visible = { ...toSummary(record), id };
        if (!matchesRevision(visible, expected)) throw new LibraryNameConflictError(visible);
      });
      return withBackend(async b => {
        const local = await secondarySummaries(b);
        const candidate = await localById(id, local);
        if (!candidate) return b.deleteRecord(id, check);
        if (candidate.id !== id || !(await b.listSummaries()).some(row => row.id === id)) {
          return runFallback(store => store.deleteRecord(candidate.id, check), true);
        }
        // Reserve the alias only after the primary revision has been checked,
        // while holding both the fallback lock and the primary write transaction.
        return runFallback(store => b.deleteRecord(id, record => {
          check?.(record);
          if (!store.rekeyCollision) throw new Error('Cannot safely separate these saved projects.');
          store.rekeyCollision(id, aliasFor(id, local));
        }), true);
      }, true, true);
    },

    async persistence() {
      return withBackend(async b => b.persistence);
    },

    async readUnreadableLibraryData() {
      return fallback.unreadableData();
    },
  };
}

let defaultLibrary: ProjectLibrary | null = null;

function getDefaultLibrary(): ProjectLibrary {
  return (defaultLibrary ??= createProjectLibrary());
}

/**
 * Drop the cached default library instance (for tests). With options, the
 * next default library is created from them (e.g. to simulate blocked storage).
 */
export function resetProjectLibrary(options?: ProjectLibraryOptions): void {
  defaultLibrary = options ? createProjectLibrary(options) : null;
}

/** List all named projects saved in this browser, newest first. */
export async function listSavedProjects(): Promise<SavedProjectSummary[]> {
  return getDefaultLibrary().listSavedProjects();
}

/**
 * Save (or update by matching normalized name) a named project snapshot in
 * this browser. Check `temporary` before presenting the result as saved.
 */
export async function saveProjectSlot(name: string, project: ProjectEnvelope, options?: SaveProjectSlotOptions): Promise<SavedProjectResult> {
  const saved = await getDefaultLibrary().saveProjectSlot(name, project, options);
  useProjectLibraryVersion.getState().bump();
  return saved;
}

/** Load and validate a named project snapshot by id, or null if absent. */
export async function loadProjectSlot(id: string): Promise<ProjectEnvelope | null> {
  return getDefaultLibrary().loadProjectSlot(id);
}

/** Delete a named project snapshot by id. */
export async function deleteProjectSlot(id: string, options?: DeleteProjectSlotOptions): Promise<boolean> {
  const deleted = await getDefaultLibrary().deleteProjectSlot(id, options);
  if (deleted) useProjectLibraryVersion.getState().bump();
  return deleted;
}

/** Where the default library currently saves (memory means nothing survives the tab). */
export async function projectLibraryPersistence(): Promise<LibraryPersistence> {
  return getDefaultLibrary().persistence();
}

/** Exact unreadable bytes of the default library's fallback store, if any. */
export async function readUnreadableLibraryData(): Promise<string | null> {
  return getDefaultLibrary().readUnreadableLibraryData();
}
