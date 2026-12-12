/** Independent recovery copy when the synchronous history store fills up.
 * Serialize reads and writes so a slow database open cannot reorder edits. */
import { exportRevisionBundle, parseRevisionBundle, type ProjectRevisionLedger } from '../application/revisions';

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
        tx.onabort = () => reject(tx.error);
      } catch (error) { reject(error); }
      finally { db.close(); }
    };
  }));
  queue = work.then(() => {}, () => {});
  return work;
}

export function backUpHistory(ledger: ProjectRevisionLedger) {
  return transaction('readwrite', store => store.put(exportRevisionBundle(ledger), ledger.projectKey));
}

export async function readHistoryBackup(key: string) {
  const raw = await transaction('readonly', store => store.get(key));
  if (raw === undefined) return null;
  const copy = parseRevisionBundle(raw);
  if (copy.ledger.projectKey !== key) throw new Error('Recovery copy belongs to another project');
  return copy;
}
