/** Tiny IndexedDB wrapper that keeps the user's own fonts between visits. */
export interface StoredFont {
  family: string;
  adj: number;
  data: ArrayBuffer;
}

const DB = 'handwriter';
const STORE = 'fonts';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'family' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => {
      db.close();
      resolve(req.result);
    };
    t.onabort = t.onerror = () => {
      db.close();
      reject(t.error ?? req.error);
    };
  });
}

export const saveFont = (f: StoredFont) => tx('readwrite', (s) => s.put(f)).then(() => undefined);
export const removeStoredFont = (family: string) => tx('readwrite', (s) => s.delete(family)).then(() => undefined);
export const loadStoredFonts = () => tx<StoredFont[]>('readonly', (s) => s.getAll());
