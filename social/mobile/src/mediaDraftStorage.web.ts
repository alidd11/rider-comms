import { accountTextDraftKey } from './createDraftKey';
import { describeMedia, parseDraftRecord } from './mediaDraftRecord';
import type { MediaDraftInput, RestoredDraft } from './mediaDraftRecord';
import type { ComposerMedia } from './upload';

const DB_NAME = 'rider-social-local-media-drafts-v1';
const STORE = 'drafts';
// Store plain structured-clone byte buffers instead of Blob handles. WebKit
// can reject Blob writes in ephemeral/browser storage contexts.
type Stored = { record: unknown; files?: { bytes: ArrayBuffer; type: string }[]; blobs?: Blob[] };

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

export async function writeMediaDraft(riderId: string, draft: MediaDraftInput): Promise<ComposerMedia[]> {
  const key = accountTextDraftKey(riderId);
  const { media, paidContent, ...text } = draft;
  const files: { bytes: ArrayBuffer; type: string }[] = [];
  const descriptors = [];
  for (const item of media) {
    // The picker produces blob/data URLs, never fetch arbitrary remote URLs.
    if (!item.uri.startsWith('blob:') && !/^data:(image|video)\//i.test(item.uri)) throw Error('Only local media may be saved');
    const response = await fetch(item.uri);
    if (!response.ok) throw Error('Selected media unavailable');
    // Read the bytes while the local picker URL is still available.
    const bytes = await response.arrayBuffer();
    descriptors.push(describeMedia(item, bytes.byteLength));
    files.push({ bytes, type: response.headers.get('Content-Type')?.split(';')[0] || item.mimeType || '' });
  }
  const record = parseDraftRecord({ text, media: descriptors, paidContent });
  if (!record) throw Error('Invalid draft');
  await transaction('readwrite', store => store.put({ record, files }, key));
  return media;
}

export async function readMediaDraft(riderId: string): Promise<RestoredDraft | null> {
  const value: Stored | undefined = await transaction('readonly', store => store.get(accountTextDraftKey(riderId)));
  if (value === undefined) return null;
  const record = parseDraftRecord(value.record);
  if (!record) throw Error('Saved media unavailable');
  // Keep compatibility with media drafts saved by the earlier Blob format.
  let blobs: Blob[];
  if (Array.isArray(value.files)) {
    if (value.files.length !== record.media.length || value.files.some((file, i) =>
      !file || !(file.bytes instanceof ArrayBuffer) || typeof file.type !== 'string' ||
      file.bytes.byteLength !== record.media[i].fileSize))
      throw Error('Saved media unavailable');
    blobs = value.files.map(file => new Blob([file.bytes], { type: file.type }));
  } else {
    if (!Array.isArray(value.blobs) || value.blobs.length !== record.media.length ||
        value.blobs.some((blob, i) => !(blob instanceof Blob) || blob.size !== record.media[i].fileSize))
      throw Error('Saved media unavailable');
    blobs = value.blobs;
  }
  const urls: string[] = [];
  const release = () => { for (const url of urls) URL.revokeObjectURL(url); };
  try {
    const media = record.media.map((item, index) => {
      const uri = URL.createObjectURL(blobs[index]);
      urls.push(uri);
      return { ...item, uri };
    });
    return { ...record.text, media, paidContent: record.paidContent, release };
  } catch (error) { release(); throw error; }
}

export async function deleteMediaDraft(riderId: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  await transaction('readwrite', store => store.delete(accountTextDraftKey(riderId)));
}
