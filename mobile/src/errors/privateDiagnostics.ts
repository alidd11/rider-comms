export type PrivateDiagnosticCategory =
  | 'app-error'
  | 'voice-reconnecting' | 'voice-recovered' | 'voice-disconnected'
  | 'voice-connect-error' | 'voice-media-unavailable' | 'voice-authorization-expired'
  | 'voice-microphone-unpublished' | 'voice-input-unavailable' | 'voice-playback-disabled';

export type PrivateDiagnosticMode = 'app' | 'group' | 'nearby';

export function reportPrivateDiagnostic(_category: PrivateDiagnosticCategory, _mode: PrivateDiagnosticMode, _reason?: string): void {}

export function launchPrivateDiagnosticProbe(): void {}
