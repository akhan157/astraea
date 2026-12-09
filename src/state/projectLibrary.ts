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
const PROJECT_LIBRARY_STORE = 'slots';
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
  sizeBytes: number;
  componentCount: number;
}

interface LibrarySlotRecord extends SavedProjectSummary {
  version: 1;
  projectJson: string;
}

export interface ProjectLibrary {
  listSavedProjects(): Promise<SavedProjectSummary[]>;
  saveProjectSlot(name: string, project: ProjectEnvelope): Promise<SavedProjectSummary>;
  loadProjectSlot(id: string): Promise<ProjectEnvelope | null>;
  deleteProjectSlot(id: string): Promise<boolean>;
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

interface LibraryBackend {
  listRecords(): Promise<LibrarySlotRecord[]>;
  getRecord(id: string): Promise<LibrarySlotRecord | null>;
  putRecord(record: LibrarySlotRecord, maxSlots: number): Promise<void>;
  deleteRecord(id: string): Promise<boolean>;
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

function toSummary(record: LibrarySlotRecord): SavedProjectSummary {
  return {
    id: record.id,
    name: record.name,
    vehicleName: record.vehicleName,
    savedAt: record.savedAt,
    updatedAt: record.updatedAt,
    sizeBytes: record.sizeBytes,
    componentCount: record.componentCount,
  };
}

function sortSummaries(records: LibrarySlotRecord[]): SavedProjectSummary[] {
  return [...records]
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.name.localeCompare(b.name))
    .map(toSummary);
}

function openLibraryDb(factory: IDBFactory, dbName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(dbName, 1);
    } catch (err) {
      reject(new Error(`Browser library IndexedDB unavailable: ${err instanceof Error ? err.message : String(err)}`));
      return;
    }
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(PROJECT_LIBRARY_STORE)) {
        request.result.createObjectStore(PROJECT_LIBRARY_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error(`Browser library IndexedDB open failed: ${request.error?.message ?? 'unknown error'}`));
    request.onblocked = () => reject(new Error('Browser library IndexedDB open was blocked'));
  });
}

function createIndexedDbLibraryBackend(factory: IDBFactory, dbName: string): LibraryBackend {
  let dbPromise: Promise<IDBDatabase> | null = null;
  const getDb = (): Promise<IDBDatabase> => {
    if (!dbPromise) {
      dbPromise = openLibraryDb(factory, dbName).catch((err) => {
        dbPromise = null;
        throw err;
      });
    }
    return dbPromise;
  };
  return {
    async listRecords() {
      const db = await getDb();
      const tx = db.transaction(PROJECT_LIBRARY_STORE, 'readonly');
      const req = tx.objectStore(PROJECT_LIBRARY_STORE).getAll();
      return new Promise<LibrarySlotRecord[]>((resolve, reject) => {
        req.onsuccess = () => {
          const rows = Array.isArray(req.result) ? req.result.filter(isSlotRecord) : [];
          resolve(rows);
        };
        req.onerror = () => reject(new Error(`Browser library read failed: ${req.error?.message ?? 'unknown error'}`));
      });
    },
    async getRecord(id) {
      const db = await getDb();
      const tx = db.transaction(PROJECT_LIBRARY_STORE, 'readonly');
      const req = tx.objectStore(PROJECT_LIBRARY_STORE).get(id);
      return new Promise<LibrarySlotRecord | null>((resolve, reject) => {
        req.onsuccess = () => {
          if (req.result === undefined) { resolve(null); return; }
          if (!isSlotRecord(req.result)) {
            reject(new InvalidProjectError('Saved library entry is malformed'));
            return;
          }
          resolve(req.result);
        };
        req.onerror = () => reject(new Error(`Browser library read failed: ${req.error?.message ?? 'unknown error'}`));
      });
    },
    async putRecord(record, maxSlots) {
      const db = await getDb();
      const tx = db.transaction(PROJECT_LIBRARY_STORE, 'readwrite');
      const store = tx.objectStore(PROJECT_LIBRARY_STORE);
      let failure: unknown = null;
      const done = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(failure ?? new Error(`Browser library write failed: ${tx.error?.message ?? 'transaction aborted'}`));
      });
      const keysReq = store.getAllKeys();
      keysReq.onsuccess = () => {
        const keys = Array.isArray(keysReq.result) ? keysReq.result : [];
        const exists = keys.includes(record.id);
        if (!exists && keys.length >= maxSlots) {
          failure = new Error(`Browser library is full (maximum ${maxSlots} saved projects). Delete an older project to save a new one.`);
          tx.abort();
          return;
        }
        try {
          store.put(record);
        } catch (err) {
          failure = err;
          tx.abort();
        }
      };
      keysReq.onerror = () => {
        failure = new Error(`Browser library write failed: ${keysReq.error?.message ?? 'unknown error'}`);
        tx.abort();
      };
      await done;
    },
    async deleteRecord(id) {
      const db = await getDb();
      const tx = db.transaction(PROJECT_LIBRARY_STORE, 'readwrite');
      const store = tx.objectStore(PROJECT_LIBRARY_STORE);
      let existed = false;
      const done = new Promise<boolean>((resolve, reject) => {
        tx.oncomplete = () => resolve(existed);
        tx.onabort = () => reject(new Error(`Browser library delete failed: ${tx.error?.message ?? 'transaction aborted'}`));
      });
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        existed = getReq.result !== undefined;
        if (existed) store.delete(id);
      };
      await done;
      return existed;
    },
  };
}

function createMemoryLibraryBackend(): LibraryBackend {
  const map = new Map<string, LibrarySlotRecord>();
  return {
    async listRecords() {
      return [...map.values()];
    },
    async getRecord(id) {
      return map.get(id) ?? null;
    },
    async putRecord(record, maxSlots) {
      if (!map.has(record.id) && map.size >= maxSlots) {
        throw new Error(`Browser library is full (maximum ${maxSlots} saved projects). Delete an older project to save a new one.`);
      }
      map.set(record.id, record);
    },
    async deleteRecord(id) {
      return map.delete(id);
    },
  };
}

function createStorageLibraryBackend(storage: StorageLike, storageKey: string): LibraryBackend {
  const readMap = (): Record<string, LibrarySlotRecord> => {
    const raw = storage.getItem(storageKey);
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      const out: Record<string, LibrarySlotRecord> = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (isSlotRecord(value)) out[key] = value;
      }
      return out;
    } catch {
      return {};
    }
  };
  const writeMap = (entries: Record<string, LibrarySlotRecord>): void => {
    try {
      storage.setItem(storageKey, JSON.stringify(entries));
    } catch (err) {
      throw new Error(`Browser library write failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  return {
    async listRecords() {
      return Object.values(readMap());
    },
    async getRecord(id) {
      const raw = storage.getItem(storageKey);
      if (!raw) return null;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new InvalidProjectError('Saved library storage is corrupt');
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      const candidate = (parsed as Record<string, unknown>)[id];
      if (candidate === undefined) return null;
      if (!isSlotRecord(candidate)) {
        throw new InvalidProjectError('Saved library entry is malformed');
      }
      return candidate;
    },
    async putRecord(record, maxSlots) {
      const entries = readMap();
      if (!(record.id in entries) && Object.keys(entries).length >= maxSlots) {
        throw new Error(`Browser library is full (maximum ${maxSlots} saved projects). Delete an older project to save a new one.`);
      }
      entries[record.id] = record;
      writeMap(entries);
    },
    async deleteRecord(id) {
      const entries = readMap();
      if (!(id in entries)) return false;
      delete entries[id];
      writeMap(entries);
      return true;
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
 * if IndexedDB is absent or refuses to open.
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

  async function withBackend<T>(run: (backend: LibraryBackend) => Promise<T>, allowFallbackOnOpenFailure = true): Promise<T> {
    if (useFallback || primary === null) return run(fallback);
    try {
      return await run(primary);
    } catch (err) {
      // Only fall back when IndexedDB itself is unavailable/blocked (e.g. Firefox
      // private browsing); never mask validation, cap, or corrupt-project errors.
      const msg = err instanceof Error ? err.message : '';
      if (allowFallbackOnOpenFailure && /IndexedDB (unavailable|open failed|open was blocked)/.test(msg)) {
        useFallback = true;
        return run(fallback);
      }
      throw err;
    }
  }

  return {
    async listSavedProjects() {
      const records = await withBackend((b) => b.listRecords());
      return sortSummaries(records);
    },

    async saveProjectSlot(rawName: string, project: ProjectEnvelope) {
      const name = normalizeSlotName(rawName);
      const projectJson = writeProject(project);
      const sizeBytes = utf8Bytes(projectJson);
      if (sizeBytes > MAX_LIBRARY_SLOT_BYTES) {
        const mb = (sizeBytes / (1024 * 1024)).toFixed(1);
        throw new Error(`Project is ${mb} MiB, which exceeds the 16 MiB browser library slot limit.`);
      }
      const existing = await withBackend((b) => b.listRecords());
      const lowered = name.toLowerCase();
      const match = existing.find((entry) => entry.name.toLowerCase() === lowered);
      const now = new Date().toISOString();
      const record: LibrarySlotRecord = {
        version: 1,
        id: match ? match.id : makeSlotId(name),
        name,
        vehicleName: project.vehicle.name || name,
        savedAt: match ? match.savedAt : now,
        updatedAt: now,
        sizeBytes,
        componentCount: project.vehicle.components.length,
        projectJson,
      };
      await withBackend((b) => b.putRecord(record, MAX_LIBRARY_SLOTS));
      return toSummary(record);
    },

    async loadProjectSlot(id: string) {
      if (!id || typeof id !== 'string') return null;
      const record = await withBackend((b) => b.getRecord(id), false);
      if (record === null) return null;
      if (utf8Bytes(record.projectJson) > MAX_LIBRARY_SLOT_BYTES) {
        throw new InvalidProjectError('Saved library project exceeds the 16 MiB size limit');
      }
      return readProject(record.projectJson);
    },

    async deleteProjectSlot(id: string) {
      if (!id || typeof id !== 'string') return false;
      return withBackend((b) => b.deleteRecord(id));
    },
  };
}

let defaultLibrary: ProjectLibrary | null = null;

function getDefaultLibrary(): ProjectLibrary {
  return (defaultLibrary ??= createProjectLibrary());
}

/** Drop the cached default library instance (for tests). */
export function resetProjectLibrary(): void {
  defaultLibrary = null;
}

/** List all named projects saved in this browser, newest first. */
export async function listSavedProjects(): Promise<SavedProjectSummary[]> {
  return getDefaultLibrary().listSavedProjects();
}

/** Save (or update by matching name) a named project snapshot in this browser. */
export async function saveProjectSlot(name: string, project: ProjectEnvelope): Promise<SavedProjectSummary> {
  const saved = await getDefaultLibrary().saveProjectSlot(name, project);
  useProjectLibraryVersion.getState().bump();
  return saved;
}

/** Load and validate a named project snapshot by id, or null if absent. */
export async function loadProjectSlot(id: string): Promise<ProjectEnvelope | null> {
  return getDefaultLibrary().loadProjectSlot(id);
}

/** Delete a named project snapshot by id. */
export async function deleteProjectSlot(id: string): Promise<boolean> {
  const deleted = await getDefaultLibrary().deleteProjectSlot(id);
  if (deleted) useProjectLibraryVersion.getState().bump();
  return deleted;
}
