import * as React from 'react';
import { useConnectionState, useRemoteParticipants, useSpeakingParticipants } from '@livekit/react-native';
import { ConnectionState, Track, TrackPublication, type RemoteTrackPublication, type RemoteParticipant } from 'livekit-client';
import { VOICE_PLAYBACK_BOOST } from '@rider-comms/shared';
import { audioEngine } from './audioEngine';

/**
 * Applies Rider Comms' navigation > chat priority to real LiveKit remote
 * audio. LiveKit's React Native RemoteParticipant.setVolume() ultimately
 * changes the native remote MediaStreamTrack volume, so this is real chat
 * playout ducking rather than a visual-only mixer value.
 *
 * The bridge also reports *remote* speaking state to AudioEngine. Local VOX
 * is intentionally separate: the rider speaking should not be mistaken for
 * incoming chat that needs to participate in playback priority.
 */
export function LiveKitAudioPriorityBridge({ sourceId }: { sourceId: string }): null {
  const connectionState = useConnectionState();
  const remoteParticipants = useRemoteParticipants();
  const retries = React.useRef(new WeakMap<RemoteTrackPublication, number>());
  const ownedVolumes = React.useRef(new Map<RemoteParticipant, number>());
  const speakingParticipants = useSpeakingParticipants();
  const [playbackGain, setPlaybackGain] = React.useState(() => audioEngine.getIncomingChatPlaybackGain());

  React.useEffect(() => {
    return audioEngine.onGainsChanged(() => {
      setPlaybackGain(audioEngine.getIncomingChatPlaybackGain());
    });
  }, []);

  React.useEffect(() => () => {
    // Restore neutral volume only when this room bridge relinquishes its
    // participants, not on every new gain or participant-array render.
    for (const participant of ownedVolumes.current.keys()) participant.setVolume(1);
    ownedVolumes.current.clear();
  }, [sourceId]);

  React.useEffect(() => {
    // LiveKit's RemoteParticipant stores the requested microphone volume
    // even before subscription and applies it when a media track attaches.
    // Do not reset a participant to neutral between ordinary gain updates
    // or reapply unchanged gain on every SDK event.
    const active = new Set(remoteParticipants);
    const desiredVolume = playbackGain * VOICE_PLAYBACK_BOOST;
    for (const participant of ownedVolumes.current.keys()) {
      if (!active.has(participant)) {
        participant.setVolume(1);
        ownedVolumes.current.delete(participant);
      }
    }
    for (const participant of active) {
      if (ownedVolumes.current.get(participant) === desiredVolume) continue;
      participant.setVolume(desiredVolume);
      ownedVolumes.current.set(participant, desiredVolume);
    }
  }, [remoteParticipants, playbackGain, sourceId]);

  // LiveKit normally auto-subscribes. Keep the existing bounded retry for
  // pending, permitted microphones only while connected. Incoming gain is
  // already cached by the SDK; this timer must not write gain or restart
  // when navigation prompts change it.
  React.useEffect(() => {
    if (connectionState !== ConnectionState.Connected) return;
    const timer = setInterval(() => {
      for (const participant of remoteParticipants) {
        for (const publication of participant.audioTrackPublications.values()) {
          if (publication.source !== Track.Source.Microphone) continue;
          if (publication.isSubscribed && publication.track) continue;
          if (!publication.isDesired || publication.permissionStatus !== TrackPublication.PermissionStatus.Allowed) continue;
          const attempts = retries.current.get(publication) ?? 0;
          if (attempts >= 3) continue;
          retries.current.set(publication, attempts + 1);
          publication.setSubscribed(true);
        }
      }
    }, 1_500);
    return () => clearInterval(timer);
  }, [connectionState, remoteParticipants]);

  const remoteSpeaking = React.useMemo(() => {
    if (remoteParticipants.length === 0 || speakingParticipants.length === 0) return false;
    const remoteSids = new Set(remoteParticipants.map((participant) => participant.sid));
    return speakingParticipants.some((participant) => remoteSids.has(participant.sid));
  }, [remoteParticipants, speakingParticipants]);

  React.useEffect(() => {
    audioEngine.setChatSourceActive(sourceId, remoteSpeaking);
    return () => audioEngine.clearChatSource(sourceId);
  }, [sourceId, remoteSpeaking]);

  return null;
}
