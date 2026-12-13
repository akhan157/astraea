/** Independent recovery copy when the synchronous history store fills up.
 * Serialize reads and writes so a slow database open cannot reorder edits. */
import { exportRevisionBundle, parseRevisionBundle, parseRevisionLedger, type ProjectRevisionLedger } from '../application/revisions';

let queue = Promise.resolve();
function transaction<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const work = queue.then(() => new Promise<T>((resolve, reject) => {
    const request = indexedDB.open('astraea.history-recovery.v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('copies');
    request.onerror = () => reject(request.error);
    let blocked = false;
    request.onblocked = () => { blocked = true; reject(new Error('Recovery storage blocked')); };
    request.onsuccess = () => {
      const db = request.result;
      try {
        if (blocked) return;
        const tx = db.transaction('copies', mode);
        const result = run(tx.objectStore('copies'));
        tx.oncomplete = () => resolve(result.result);
        tx.onabort = () => reject(tx.error ?? new Error('Recovery transaction aborted'));
      } catch (error) { reject(error); }
      finally { db.close(); }
    };
  }));
  queue = work.then(() => {}, () => {});
  return work;
}

export async function backUpHistory(ledger: ProjectRevisionLedger, previous?: ProjectRevisionLedger) {
  // Check and replace in one transaction. Another tab may have overflowed too.
  await transaction('readwrite', store => {
    const request = store.get(ledger.projectKey);
    request.onsuccess = () => {
      try {
        if (request.result !== undefined) {
          const existing = parseRevisionBundle(request.result).ledger;
          if (!previous || JSON.stringify(existing) !== JSON.stringify(parseRevisionLedger(previous))) {
            store.transaction.abort();
            return;
          }
        }
        store.put(exportRevisionBundle(ledger), ledger.projectKey);
      } catch {
        store.transaction.abort();
      }
    };
    return request;
  });
}

export function clearHistoryBackups() {
  return transaction('readwrite', store => store.clear());
}

export async function readHistoryBackup(key: string) {
  const raw = await transaction('readonly', store => store.get(key));
  if (raw === undefined) return null;
  const copy = parseRevisionBundle(raw);
  if (copy.ledger.projectKey !== key) throw new Error('Recovery copy belongs to another project');
  return copy;
}
