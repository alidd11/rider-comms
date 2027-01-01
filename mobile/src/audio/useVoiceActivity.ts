/** Shares the same VOX capture and fail-closed transmitter across both voice modes.
 * The installed iOS adapter taps local WebRTC capture processing for the meter.
 * Whether the device keeps providing usable speech samples is a hardware check. */
import { useEffect, useRef, useState } from 'react';
import { useConnectionState, useLocalParticipant, useRemoteParticipants, useTrackVolume, audioDeviceModuleEvents } from '@livekit/react-native';
import { ConnectionState, createLocalAudioTrack, Track } from 'livekit-client';
import type { LocalAudioTrack } from 'livekit-client';
import { VoiceActivityGate } from '@rider-comms/shared';
import { microphoneErrorMessage } from './microphone';
import { Platform } from 'react-native';
import { audioEngine } from './audioEngine';
import { reportPrivateDiagnostic } from '../errors/privateDiagnostics';

type VoiceMode = 'group' | 'nearby';
const diagnosticSamples: Record<VoiceMode, number> = { group: 0, nearby: 0 };
const lastDiagnosticAt: Record<VoiceMode, number> = { group: 0, nearby: 0 };


/** How often the gate reads the latest mic level. */
const SAMPLE_INTERVAL_MS = 40;
/** If the analyser stops reporting new levels (track swap, reconnect,
 * background), never leave the mic open on the last loud value. */
const LEVEL_STALE_MS = 1500;
// Apple's muted-talker callback can detect speech while a WebRTC microphone
// track is muted and the published-track meter is silent. It may only wake
// the existing gated transmitter for a short interval; normal fresh meter
// samples must sustain transmission. Never make the mic permanently open.
const NATIVE_SPEECH_WAKE_MS = 500;
const NATIVE_SPEECH_COOLDOWN_MS = 2_000;
const NATIVE_GATE_WARMUP_MS = 600;

/**
 * One ordered, coalescing controller per published track. LiveKit operations
 * are asynchronous: a manual mute, disconnect or stale-meter close must
 * never be overtaken by an older unmute. A rejected operation stops capture
 * rather than leaving an unconfirmed microphone state on the network.
 */
export function createVoiceTransmitController(
  track: Pick<LocalAudioTrack, 'mute' | 'unmute' | 'stop'>,
  onError: (error: unknown) => void,
  onApplied?: (open: boolean) => void,
) {
  let desiredOpen = false;
  let appliedOpen: boolean | undefined;
  let running = false;
  let closed = false;
  let failed = false;

  async function drain(): Promise<void> {
    if (running || failed) return;
    running = true;
    try {
      while (appliedOpen !== desiredOpen) {
        const next = desiredOpen;
        if (next) await track.unmute();
        else await track.mute();
        appliedOpen = next;
        onApplied?.(next);
      }
    } catch (error) {
      failed = true;
      // A mute failure is not merely a UI error: stop the underlying track
      // so an uncertain publish state cannot keep transmitting.
      try { track.stop(); } catch { /* already stopped */ }
      onError(error);
    } finally {
      running = false;
    }
  }

  return {
    setOpen(open: boolean) {
      if (closed || failed) return;
      desiredOpen = open;
      void drain();
    },
    close() {
      closed = true;
      desiredOpen = false;
      void drain();
    },
    get failed() { return failed; },
  };
}

/**
 * Must be called from within a `<LiveKitRoom>` tree (it uses LiveKit's
 * room context via `useLocalParticipant`). Returns whether the rider is
 * currently detected as speaking, and — as a side effect — mutes/unmutes
 * the real published microphone track to match, so other participants
 * only actually hear audio while this is true.
 */
export function useVoiceActivity(enabled: boolean, onError?: (message: string) => void, mode?: VoiceMode, openMic = false): boolean {
  const connectionState = useConnectionState();
  const remoteParticipants = useRemoteParticipants();
  const { localParticipant, microphoneTrack } = useLocalParticipant();
  const currentCapture = useRef({ participant: localParticipant, connected: false });
  currentCapture.current = { participant: localParticipant, connected: connectionState === ConnectionState.Connected };
  const captureMounted = useRef(false);
  useEffect(() => {
    captureMounted.current = true;
    return () => { captureMounted.current = false; };
  }, []);
  const microphoneWork = useRef<Promise<void> | undefined>(undefined);
  // Stopping a LocalTrack does not remove its LiveKit publication. A late
  // publish can otherwise strand an ended, muted mic across a reconnect.
  const retiredCaptures = useRef(new WeakSet<LocalAudioTrack>());
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  // useLocalParticipant() returns a TrackPublication; useTrackVolume needs
  // the actual LocalAudioTrack the publication wraps.
  const track = microphoneTrack?.track as LocalAudioTrack | undefined;
  const volume = useTrackVolume(track);
  const [transmittingTrack, setTransmittingTrack] = useState<LocalAudioTrack | null>(null);
  const observedAudio = useRef({ input: false, transmit: false });
  const peers = useRef(remoteParticipants);
  peers.current = remoteParticipants;
  const [speakingTrack, setSpeakingTrack] = useState<LocalAudioTrack | null>(null);
  const transmitController = useRef<ReturnType<typeof createVoiceTransmitController> | null>(null);
  const wantsTransmit = enabled && connectionState === ConnectionState.Connected && Boolean(track && !retiredCaptures.current.has(track) && (openMic || speakingTrack === track));
  const transmitting = wantsTransmit && transmittingTrack === track;
  const latestVolume = useRef(0);
  const lastVolumeChangeAt = useRef(Date.now());
  const gate = useRef<VoiceActivityGate | null>(null);
  if (!gate.current) gate.current = new VoiceActivityGate();
  if (volume !== latestVolume.current) lastVolumeChangeAt.current = Date.now();
  latestVolume.current = volume;

  // Never let LiveKit auto-publish an open microphone. Once the room is
  // connected, create the local audio track ourselves, mute it BEFORE
  // publication, then publish that already-muted track. The VOX effect below
  // is the only code allowed to unmute it.
  useEffect(() => {
    if (connectionState !== ConnectionState.Connected || (track && !retiredCaptures.current.has(track))) return;
    let cancelled = false;
    const previousWork = microphoneWork.current;
    const work = (async () => {
      // A reconnect can happen before the previous native capture finishes.
      // Wait for it to settle instead of dropping this connection's attempt.
      await previousWork;
      if (cancelled) return;
      let createdTrack: LocalAudioTrack | undefined;
      try {
        const existing = localParticipant.getTrackPublication(Track.Source.Microphone)?.track as LocalAudioTrack | undefined;
        if (existing) {
          if (!retiredCaptures.current.has(existing)) return;
          // The preceding unpublish may have failed as the transport dropped.
          // Retire only the stopped track, never a replacement publication.
          await localParticipant.unpublishTrack(existing, false);
          if (cancelled || localParticipant.getTrackPublication(Track.Source.Microphone)?.track) return;
        }
        createdTrack = await createLocalAudioTrack();
        if (!cancelled) await createdTrack.mute();
        if (cancelled) {
          createdTrack.stop();
          return;
        }
        await localParticipant.publishTrack(createdTrack);
        // A permission or connection transition may occur while publication
        // is in flight. A stale capture must never survive its room.
        if (!captureMounted.current || !currentCapture.current.connected || currentCapture.current.participant !== localParticipant) {
          retiredCaptures.current.add(createdTrack);
          createdTrack.stop();
          // Stop synchronously before awaiting unpublish. The SDK's stop
          // removes its track-ended listener, so it cannot clean the stale
          // publication itself. Explicitly remove precisely this track.
          await localParticipant.unpublishTrack(createdTrack, false).catch(() => {});
        }
      } catch (error) {
        createdTrack?.stop();
        if (!cancelled) {
          onErrorRef.current?.(microphoneErrorMessage(error));
        }
      }
    })();
    microphoneWork.current = work;
    void work.finally(() => {
      if (microphoneWork.current === work) microphoneWork.current = undefined;
    });

    return () => { cancelled = true; };
  }, [connectionState, localParticipant, track]);

  // Each track owns its own controller. Cleanup closes it even if a native
  // unmute is still resolving; late operations cannot reopen that controller.
  useEffect(() => {
    if (!track) return;
    let disposed = false;
    const controller = createVoiceTransmitController(track, (error) => {
      if (disposed) return;
      gate.current?.reset();
      setSpeakingTrack(null);
      onErrorRef.current?.(microphoneErrorMessage(error));
    }, (open) => {
      if (disposed) return;
      if (open) observedAudio.current.transmit = true;
      setTransmittingTrack(open ? track : null);
    });
    transmitController.current = controller;
    return () => {
      disposed = true;
      controller.close();
      if (transmitController.current === controller) transmitController.current = null;
    };
  }, [track]);

  // Learn noise only from a connected, published microphone. Re-arm on
  // reconnect, manual unmute or a replacement track so a stale speech
  // decision cannot open a new Bluetooth/phone capture.
  useEffect(() => {
    setSpeakingTrack(null);
    if (!enabled || openMic || connectionState !== ConnectionState.Connected || !track) {
      gate.current?.reset();
      return;
    }
    gate.current = new VoiceActivityGate();
    lastVolumeChangeAt.current = Date.now();
    const resetAt = Date.now();
    const armedAt = resetAt + NATIVE_GATE_WARMUP_MS;
    let live = true;
    let nativeWakeUntil = 0;
    let lastNativeWakeAt = -Infinity;
    const onNativeSpeech = ({ event }: { event: 'started' | 'ended' }) => {
      if (!live || transmitController.current?.failed) return;
      if (event === 'ended') {
        nativeWakeUntil = 0;
        return;
      }
      const now = Date.now();
      if (now < armedAt || now - lastNativeWakeAt < NATIVE_SPEECH_COOLDOWN_MS) return;
      lastNativeWakeAt = now;
      nativeWakeUntil = now + NATIVE_SPEECH_WAKE_MS;
    };
    const nativeSpeechAvailable = Platform.OS === 'ios'
      && typeof audioDeviceModuleEvents?.addSpeechActivityListener === 'function'
      && typeof audioDeviceModuleEvents?.removeSpeechActivityListener === 'function';
    if (nativeSpeechAvailable) audioDeviceModuleEvents.addSpeechActivityListener(onNativeSpeech);
    const timer = setInterval(() => {
      const now = Date.now();
      // A live mic level always flickers; a frozen loud value must close
      // the mic without teaching the gate a false zero noise floor.
      const stale = !Number.isFinite(latestVolume.current)
        || (latestVolume.current > 0 && now - lastVolumeChangeAt.current > LEVEL_STALE_MS)
        || transmitController.current?.failed === true;
      if (stale) gate.current?.reset();
      if (!stale && latestVolume.current > 0) observedAudio.current.input = true;
      const speaking = stale ? false : gate.current?.update(latestVolume.current, now) ?? false;
      // useTrackVolume retains its preceding value until the first sample
      // from a new processor; never use that inherited value as speech.
      const freshSignal = lastVolumeChangeAt.current > resetAt;
      // The explicit native speech signal is fresh and independent of the
      // muted track's meter. It does not override manual mute, disconnect,
      // a failed controller, or the short bounded wake deadline.
      const nativeWake = !transmitController.current?.failed && now < nativeWakeUntil;
      setSpeakingTrack((speaking && freshSignal) || nativeWake ? track : null);
    }, SAMPLE_INTERVAL_MS);
    return () => {
      live = false;
      nativeWakeUntil = 0;
      clearInterval(timer);
      if (nativeSpeechAvailable) audioDeviceModuleEvents.removeSpeechActivityListener(onNativeSpeech);
    };
  }, [enabled, connectionState, track, openMic]);

  useEffect(() => {
    transmitController.current?.setOpen(wantsTransmit);
  }, [wantsTransmit, track]);

  // Record only predefined failure categories in an authorized diagnostics build.
  // The Console sample still includes only local booleans.
  useEffect(() => {
    if (Platform.OS !== 'ios' || !mode || connectionState !== ConnectionState.Connected) return;
    observedAudio.current = { input: false, transmit: false };
    const sample = () => {
      const now = Date.now();
      if (diagnosticSamples[mode] >= 4 || (lastDiagnosticAt[mode] && now - lastDiagnosticAt[mode] < 25_000)) return;
      diagnosticSamples[mode] += 1;
      lastDiagnosticAt[mode] = now;
      const subscribed = peers.current.some((peer) =>
        [...(peer.audioTrackPublications?.values() ?? [])].some((publication) => publication.isSubscribed));
      const playbackGainEnabled = audioEngine.getIncomingChatPlaybackGain() > 0;
      if (enabled && !track) reportPrivateDiagnostic('voice-microphone-unpublished', mode);
      // Open mic bypasses the VOX meter, so it must not report a failed
      // speech detector that it deliberately did not use.
      else if (enabled && !openMic && !observedAudio.current.input) reportPrivateDiagnostic('voice-input-unavailable', mode);
      if (subscribed && !playbackGainEnabled) reportPrivateDiagnostic('voice-playback-disabled', mode);
      console.info('Rider Comms voice check', {
        mode, manualMute: !enabled, microphonePublished: Boolean(track),
        voiceActivation: openMic ? 'open-mic' : 'speech',
        captureSignal: openMic ? null : observedAudio.current.input, transmitOpened: observedAudio.current.transmit,
        remoteAudioSubscribed: subscribed, playbackGainEnabled,
      });
    };
    const first = setTimeout(sample, 8_000);
    const followUp = setInterval(sample, 35_000);
    return () => { clearTimeout(first); clearInterval(followUp); };
  }, [connectionState, enabled, mode, track, openMic]);

  return transmitting;
}
