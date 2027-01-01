import { videoTypeFor, type PrepareMedia, type Uploadable } from './publishPost.ts';
import type { ComposerMedia } from './upload.ts';

type Dependencies = {
  read: (uri: string) => Promise<Blob>;
  convertPhoto: (item: ComposerMedia) => Promise<string>;
  removePhoto: (uri: string) => Promise<void>;
};

/** The installed manipulator writes UUID JPEGs beneath its own cache directory.
 * Never remove a selected original or a caller-supplied arbitrary file. */
export function isOwnedPhotoCacheFile(uri: string, cacheDirectory: string | null): boolean {
  if (!cacheDirectory?.startsWith('file://')) return false;
  const prefix = cacheDirectory.replace(/\/+$/, '') + '/ImageManipulator/';
  return uri.startsWith(prefix) && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpe?g$/i.test(uri.slice(prefix.length));
}

/** Keep the converted file alive until the network upload settles. Some native
 * blobs retain a file-backed resource instead of eagerly copying its bytes. */
export function createPrepareMedia({ read, convertPhoto, removePhoto }: Dependencies): PrepareMedia {
  return async item => {
    let resource: string | null = null;
    let body: Blob | undefined;
    let released = false;
    const release = async () => {
      if (released) return;
      released = true;
      // React Native Blob.close releases native blob references; browser Blobs
      // have no close method. Neither path owns the original selected media.
      try { (body as (Blob & { close?: () => void }) | undefined)?.close?.(); } catch { /* best effort */ }
      if (resource !== null) await removePhoto(resource).catch(() => {});
    };
    try {
      if (item.kind === 'video') {
        body = await read(item.uri);
        return { body, type: videoTypeFor(item, body.type), release };
      }
      const jpeg = await convertPhoto(item);
      if (jpeg !== item.uri) resource = jpeg;
      body = await read(jpeg);
      return { body, type: 'image/jpeg', release } satisfies Uploadable;
    } catch (error) {
      await release();
      throw error;
    }
  };
}
