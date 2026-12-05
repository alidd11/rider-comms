import * as React from 'react';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';

export interface VoiceSearch {
  /** False where the phone has no speech recognition: no mic is shown. */
  available: boolean;
  listening: boolean;
  /** Starts listening, or stops if it already is. */
  toggle: () => void;
}

/**
 * Voice search, like the mic in Google Maps and Waze: what the rider says
 * lands in the search box (PWA: startVoiceSearch). The caller hides it while
 * a voice room is connected, so recognition never takes the microphone or the
 * audio session from group or Nearby Voice.
 */
export function useVoiceSearch(onWords: (words: string) => void, onProblem: (message: string) => void): VoiceSearch {
  const [listening, setListening] = React.useState(false);
  const phase = React.useRef<'idle' | 'requesting' | 'running'>('idle');
  const generation = React.useRef(0);
  const available = React.useMemo(() => {
    try {
      return ExpoSpeechRecognitionModule.isRecognitionAvailable();
    } catch {
      return false;
    }
  }, []);

  const setPhase = React.useCallback((next: typeof phase.current) => {
    phase.current = next;
    setListening(next !== 'idle');
  }, []);

  useSpeechRecognitionEvent('end', () => {
    if (phase.current === 'running') setPhase('idle');
  });
  useSpeechRecognitionEvent('result', (event) => {
    if (phase.current !== 'running') return;
    const words = event.results[0]?.transcript?.trim();
    if (words) onWords(words);
  });
  useSpeechRecognitionEvent('error', (event) => {
    if (phase.current !== 'running') return;
    setPhase('idle');
    if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
      onProblem('Allow the microphone and speech recognition to search by voice');
    } else if (event.error !== 'no-speech' && event.error !== 'aborted' && event.error !== 'speech-timeout') {
      onProblem('Couldn’t hear that. Try again or type instead.');
    }
  });

  // A permission request isn't a running recognizer. Invalidate it on
  // unmount even though there is nothing native to abort yet.
  React.useEffect(() => () => {
    generation.current += 1;
    const wasRunning = phase.current === 'running';
    phase.current = 'idle';
    if (wasRunning) ExpoSpeechRecognitionModule.abort();
  }, []);

  const toggle = React.useCallback(() => {
    const request = ++generation.current;
    if (phase.current !== 'idle') {
      const wasRunning = phase.current === 'running';
      setPhase('idle');
      if (wasRunning) ExpoSpeechRecognitionModule.abort();
      return;
    }
    setPhase('requesting');
    void (async () => {
      try {
        const permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
        if (request !== generation.current) return;
        if (!permission.granted) {
          setPhase('idle');
          onProblem('Allow the microphone and speech recognition to search by voice');
          return;
        }
        setPhase('running');
        ExpoSpeechRecognitionModule.start({
          interimResults: true,
          maxAlternatives: 1,
          // Mix with whatever is playing (directions), and hand the session
          // back when done.
          iosCategory: { category: 'playAndRecord', categoryOptions: ['defaultToSpeaker', 'allowBluetooth', 'mixWithOthers'], mode: 'measurement' },
        });
      } catch {
        if (request !== generation.current) return;
        setPhase('idle');
        onProblem('Couldn’t hear that. Try again or type instead.');
      }
    })();
  }, [onProblem, setPhase]);

  return { available, listening, toggle };
}
