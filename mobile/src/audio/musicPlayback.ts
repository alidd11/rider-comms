import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

type MusicAction = 'play' | 'pause' | 'next' | 'previous';
export type MusicSnapshot =
  | { status: 'unrequested' | 'denied' | 'empty' }
  | { status: 'ready'; title: string; artist: string; playing: boolean };

export type MusicPlaylist = { id: string; title: string };

export interface MusicPlayerBridge {
  libraryPlaylists(): Promise<MusicPlaylist[]>;
  playPlaylist(id: string): Promise<MusicSnapshot>;
  snapshot(): Promise<MusicSnapshot>;
  authorize(): Promise<MusicSnapshot>;
  control(action: MusicAction): Promise<MusicSnapshot>;
  addListener(event: 'onPlaybackChange', handler: (snapshot: MusicSnapshot) => void): { remove(): void };
}

export function iosMusicPlayer(): MusicPlayerBridge | null {
  return Platform.OS === 'ios' ? requireOptionalNativeModule<MusicPlayerBridge>('RiderMusic') : null;
}
