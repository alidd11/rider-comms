import * as cache from './socialLocalCache';
import { createWebMediaDraftStorage, type StoredWebMediaDraft } from './mediaDraftWebService';

const DB_NAME = 'rider-social-local-media-drafts-v1';
const STORE = 'drafts';

async function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') throw Error('Local draft storage unavailable');
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
    req.onerror = () => reject(req.error ?? Error('Draft database unavailable'));
    req.onsuccess = () => resolve(req.result);
    req.onblocked = () => reject(Error('Draft database blocked'));
  });
}

async function transaction<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = action(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error ?? Error('Draft transaction failed'));
      tx.onerror = () => reject(tx.error ?? Error('Draft transaction failed'));
    });
  } finally { db.close(); }
}

export const { writeMediaDraft, readMediaDraft, deleteMediaDraft, forgetDeletedMediaDraft } =
  createWebMediaDraftStorage({
    get: key => transaction<StoredWebMediaDraft | undefined>('readonly', store => store.get(key)),
    put: (key, value) => transaction('readwrite', store => store.put(value, key)),
    remove: async key => {
      if (typeof indexedDB !== 'undefined') await transaction('readwrite', store => store.delete(key));
    },
  }, cache);
