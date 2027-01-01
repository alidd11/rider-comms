import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { requireDraftProtection, type DraftProtection } from './mediaDraftProtection';
import * as FS from 'expo-file-system/legacy';
import * as cache from './socialLocalCache';
import { createNativeMediaDraftStorage } from './mediaDraftNativeService';

export const { writeMediaDraft, readMediaDraft, deleteMediaDraft, forgetDeletedMediaDraft } =
  createNativeMediaDraftStorage(FS, cache, Platform.OS === 'ios'
    ? requireDraftProtection(requireOptionalNativeModule<DraftProtection>('SocialDraftProtection')) : undefined);
