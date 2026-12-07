/**
 * Real hands-free voice activation (VOX) for the proximity-chat mic.
 *
 * This was a TODO(native) stub for most of this project's life — the
 * assumption being that hands-free VOX needs a native VAD model (Silero
 * VAD, WebRTC VAD, etc.) that can't be wired up without a real device and
 * native build tooling. That assumption was wrong: `@livekit/react-native`
 * already ships a real native volume analyzer (`useTrackVolume`, backed by
 * `LiveKitModule.createVolumeProcessor` — see node_modules/@livekit/react-native/src/hooks/useTrackVolume.ts)
 * that measures the actual local microphone's `MediaStreamTrack` on-device,
 * in real time, independent of whether the track is currently muted for
 * transmission.
 *
 * The other piece that makes this work: livekit-client's publish default
 * `stopMicTrackOnMute` is `false` (see node_modules/livekit-client, the
 * `publishDefaults` object) — meaning `localParticipant.setMicrophoneEnabled(false)`
 * only mutes the already-published track (stops sending) without stopping
 * the underlying hardware capture. So the volume processor keeps measuring
 * real audio level even while the mic is muted for transmission, which is
 * exactly the loop hands-free VOX needs: stay muted by default, keep
 * listening locally, unmute the instant real speech is detected, re-mute
 * after a short hangtime once it stops.
 *
 * WHAT'S REAL: the volume signal (native, on-device, from the actual mic
 * input), the mute/unmute calls (real LiveKit API, real track object), and
 * end-to-end voice operation confirmed on physical devices. When to open
 * and close the mic is decided by the shared VoiceActivityGate, which adapts
 * to wind, engine and road noise.
 */
import { useEffect, useRef, useState } from 'react';
import { useConnectionState, useLocalParticipant, useTrackVolume } from '@livekit/react-native';
import { ConnectionState, createLocalAudioTrack, Track } from 'livekit-client';
import type { LocalAudioTrack } from 'livekit-client';
import { VoiceActivityGate } from '@rider-comms/shared';
import { microphoneErrorMessage } from './microphone';

/** How often the gate reads the latest mic level. */
const SAMPLE_INTERVAL_MS = 40;
/** If the analyser stops reporting new levels (track swap, reconnect,
 * background), never leave the mic open on the last loud value. */
const LEVEL_STALE_MS = 1500;

/**
 * One ordered, coalescing controller per published track. LiveKit operations
 * are asynchronous: a manual mute, disconnect or stale-meter close must
 * never be overtaken by an older unmute. A rejected operation stops capture
 * rather than leaving an unconfirmed microphone state on the network.
 */
export function createVoiceTransmitController(
  track: Pick<LocalAudioTrack, 'mute' | 'unmute' | 'stop'>,
  onError: (error: unknown) => void,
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
export function useVoiceActivity(enabled: boolean, onError?: (message: string) => void): boolean {
  const connectionState = useConnectionState();
  const { localParticipant, microphoneTrack } = useLocalParticipant();
  const microphoneWork = useRef<Promise<void> | undefined>(undefined);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  // useLocalParticipant() returns a TrackPublication; useTrackVolume needs
  // the actual LocalAudioTrack the publication wraps.
  const track = microphoneTrack?.track as LocalAudioTrack | undefined;
  const volume = useTrackVolume(track);
  const [speakingTrack, setSpeakingTrack] = useState<LocalAudioTrack | null>(null);
  const transmitController = useRef<ReturnType<typeof createVoiceTransmitController> | null>(null);
  const isSpeaking = enabled && connectionState === ConnectionState.Connected
    && Boolean(track && speakingTrack === track);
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
    if (connectionState !== ConnectionState.Connected || microphoneTrack?.track) return;
    let cancelled = false;
    const previousWork = microphoneWork.current;
    const work = (async () => {
      // A reconnect can happen before the previous native capture finishes.
      // Wait for it to settle instead of dropping this connection's attempt.
      await previousWork;
      if (cancelled || localParticipant.getTrackPublication(Track.Source.Microphone)?.track) return;
      let createdTrack: LocalAudioTrack | undefined;
      try {
        createdTrack = await createLocalAudioTrack();
        if (!cancelled) await createdTrack.mute();
        if (cancelled) {
          createdTrack.stop();
          return;
        }
        await localParticipant.publishTrack(createdTrack);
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
  }, [connectionState, localParticipant, microphoneTrack?.track]);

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
    if (!enabled || connectionState !== ConnectionState.Connected || !track) {
      gate.current?.reset();
      return;
    }
    gate.current = new VoiceActivityGate();
    lastVolumeChangeAt.current = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      // A live mic level always flickers; a frozen loud value must close
      // the mic without teaching the gate a false zero noise floor.
      const stale = !Number.isFinite(latestVolume.current)
        || (latestVolume.current > 0 && now - lastVolumeChangeAt.current > LEVEL_STALE_MS)
        || transmitController.current?.failed === true;
      if (stale) gate.current?.reset();
      const speaking = stale ? false : gate.current?.update(latestVolume.current, now) ?? false;
      setSpeakingTrack(speaking ? track : null);
    }, SAMPLE_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [enabled, connectionState, track]);

  useEffect(() => {
    transmitController.current?.setOpen(isSpeaking);
  }, [isSpeaking, track]);

  return isSpeaking;
}
