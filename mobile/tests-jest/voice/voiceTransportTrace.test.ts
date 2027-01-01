import { Platform } from 'react-native';
import { ConnectionState, DisconnectReason } from 'livekit-client';
import { isVoiceTransportReconnecting, traceVoiceTransport } from '../../src/voice/voiceTransportTrace';
import { reportPrivateDiagnostic } from '../../src/errors/privateDiagnostics';

jest.mock('../../src/errors/privateDiagnostics', () => ({ reportPrivateDiagnostic: jest.fn() }));

test('disconnect trace only includes fixed categories, never raw SDK data, and is bounded per mode on iOS', () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  const info = jest.spyOn(console, 'info').mockImplementation(() => {});
  try {
    const categories: [DisconnectReason, string][] = [
      [DisconnectReason.CLIENT_INITIATED, 'client'],
      [DisconnectReason.DUPLICATE_IDENTITY, 'same-identity'],
      [DisconnectReason.PARTICIPANT_REMOVED, 'participant-removed'],
      [DisconnectReason.ROOM_CLOSED, 'room-closed'],
      [DisconnectReason.ROOM_DELETED, 'room-closed'],
      [DisconnectReason.SERVER_SHUTDOWN, 'server-shutdown'],
      [DisconnectReason.STATE_MISMATCH, 'state-mismatch'],
      [DisconnectReason.JOIN_FAILURE, 'join-failure'],
      [999999 as DisconnectReason, 'unclassified'],
    ];
    for (const [reason, category] of categories) {
      traceVoiceTransport('group', 'sdk-disconnected', reason);
      expect(info).toHaveBeenLastCalledWith('Rider Comms voice transport', { mode: 'group', event: 'sdk-disconnected', reason: category });
      expect(reportPrivateDiagnostic).toHaveBeenLastCalledWith('voice-disconnected', 'group', category);
    }
    expect(isVoiceTransportReconnecting(ConnectionState.Reconnecting)).toBe(true);
    expect(isVoiceTransportReconnecting(ConnectionState.SignalReconnecting)).toBe(true);
    expect(isVoiceTransportReconnecting(ConnectionState.Connected)).toBe(false);
    for (let i = 0; i < 25; ++i) traceVoiceTransport('group', 'sdk-reconnecting');
    expect(info).toHaveBeenCalledTimes(20);
    traceVoiceTransport('nearby', 'sdk-recovered');
    expect(info).toHaveBeenCalledTimes(21);
    expect(reportPrivateDiagnostic).toHaveBeenLastCalledWith('voice-recovered', 'nearby');
    platform.replaceValue('android');
    traceVoiceTransport('nearby', 'sdk-disconnected');
    expect(info).toHaveBeenCalledTimes(21);
  } finally {
    platform.restore();
    info.mockRestore();
  }
});
