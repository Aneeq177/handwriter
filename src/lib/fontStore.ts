/** Tiny IndexedDB wrapper that keeps the user's own fonts and hand-drawn symbols between visits. */
import type { CustomSymbol } from './customSymbols';

export interface StoredFont {
  family: string;
  adj: number;
  data: ArrayBuffer;
}

const DB = 'handwriter';
const FONTS = 'fonts';
const SYMBOLS = 'symbols';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(FONTS)) db.createObjectStore(FONTS, { keyPath: 'family' });
      if (!db.objectStoreNames.contains(SYMBOLS)) db.createObjectStore(SYMBOLS, { keyPath: 'ch' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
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

export const saveFont = (f: StoredFont) => tx(FONTS, 'readwrite', (s) => s.put(f)).then(() => undefined);
export const removeStoredFont = (family: string) => tx(FONTS, 'readwrite', (s) => s.delete(family)).then(() => undefined);
export const loadStoredFonts = () => tx<StoredFont[]>(FONTS, 'readonly', (s) => s.getAll());

/** every hand-drawn symbol, one record per character */
export const loadStoredSymbols = () => tx<CustomSymbol[]>(SYMBOLS, 'readonly', (s) => s.getAll());

/** make the stored symbols exactly `list` (one transaction, so a failure leaves the old set intact) */
export async function replaceStoredSymbols(list: readonly CustomSymbol[]): Promise<void> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(SYMBOLS, 'readwrite');
    const s = t.objectStore(SYMBOLS);
    s.clear();
    for (const sym of list) s.put(sym);
    t.oncomplete = () => {
      db.close();
      resolve();
    };
    t.onabort = t.onerror = () => {
      db.close();
      reject(t.error);
    };
  });
}
