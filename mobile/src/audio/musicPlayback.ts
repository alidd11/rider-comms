import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

type MusicAction = 'play' | 'pause' | 'next' | 'previous';
export type MusicSnapshot =
  | { status: 'unrequested' | 'denied' | 'empty' }
  | { status: 'ready'; title: string; artist: string; playing: boolean };

export interface MusicPlayerBridge {
  snapshot(): Promise<MusicSnapshot>;
  authorize(): Promise<MusicSnapshot>;
  control(action: MusicAction): Promise<MusicSnapshot>;
  addListener(event: 'onPlaybackChange', handler: (snapshot: MusicSnapshot) => void): { remove(): void };
}

export function iosMusicPlayer(): MusicPlayerBridge | null {
  return Platform.OS === 'ios' ? requireOptionalNativeModule<MusicPlayerBridge>('RiderMusic') : null;
}
