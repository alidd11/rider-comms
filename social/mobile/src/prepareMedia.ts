import * as ImageManipulator from 'expo-image-manipulator';
import * as FS from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import { createPrepareMedia, isOwnedPhotoCacheFile } from './preparedMediaResource';
import type { PrepareMedia } from './publishPost';

/** The server keeps photos at most this size; sending more is wasted data. */
const PHOTO_MAX_EDGE = 2048;

async function blobOf(uri: string): Promise<Blob> {
  const response = await fetch(uri);
  if (!response.ok && response.status !== 0) throw new Error('Selected media is unavailable');
  return response.blob();
}

/**
 * Photos become JPEG on the phone first: iPhones often hand over HEIC,
 * which the server doesn't decode, and a smaller file uploads faster.
 * Videos go as they are; the server re-encodes them.
 */
export const prepareMediaForUpload: PrepareMedia = createPrepareMedia({
  read: blobOf,
  convertPhoto: async item => {
    const longest = Math.max(item.width ?? 0, item.height ?? 0);
    const resize = longest > PHOTO_MAX_EDGE
      ? [{ resize: (item.width ?? 0) >= (item.height ?? 0) ? { width: PHOTO_MAX_EDGE } : { height: PHOTO_MAX_EDGE } }]
      : [];
    const jpeg = await ImageManipulator.manipulateAsync(item.uri, resize, {
      compress: 0.9, format: ImageManipulator.SaveFormat.JPEG,
    });
    return jpeg.uri;
  },
  removePhoto: async uri => {
    if (Platform.OS === 'web') {
      if (uri.startsWith('blob:')) URL.revokeObjectURL(uri);
    } else if (isOwnedPhotoCacheFile(uri, FS.cacheDirectory)) {
      await FS.deleteAsync(uri, { idempotent: true });
    }
  },
});
