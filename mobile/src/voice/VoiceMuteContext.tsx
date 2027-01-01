import * as React from 'react';

// One microphone mute for every voice surface (ride room and nearby pair
// rooms), so the riding HUD's Mute button and each voice bar agree.
type VoiceSource = 'ride' | 'proximity';

type VoiceMuteValue = {
  muted: boolean;
  setMuted: (next: boolean | ((current: boolean) => boolean)) => void;
  toggleMuted: () => void;
  /** True while any voice room is connected, which is when Mute is shown. */
  voiceConnected: boolean;
  openMicSource: VoiceSource | null;
  setOpenMic: (source: VoiceSource, enabled: boolean) => void;
  reportConnected: (source: VoiceSource, connected: boolean) => void;
};

const VoiceMuteContext = React.createContext<VoiceMuteValue | null>(null);

export function VoiceMuteProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [muted, setMuted] = React.useState(false);
  const [openMicSource, setOpenMicSource] = React.useState<VoiceSource | null>(null);
  const [sources, setSources] = React.useState<ReadonlySet<VoiceSource>>(new Set());
  const sourcesRef = React.useRef(sources);
  const muteRef = React.useRef(muted);
  muteRef.current = muted;
  const reportConnected = React.useCallback((source: VoiceSource, connected: boolean) => {
    if (!connected) setOpenMicSource((current) => current === source ? null : current);
    if (sourcesRef.current.has(source) === connected) return;
    const next = new Set(sourcesRef.current);
    if (connected) next.add(source);
    else next.delete(source);
    sourcesRef.current = next;
    setSources(next);
  }, []);
  React.useEffect(() => { if (muted) setOpenMicSource(null); }, [muted]);
  const setOpenMic = React.useCallback((source: VoiceSource, enabled: boolean) => {
    setOpenMicSource((current) => enabled && !muteRef.current && sourcesRef.current.has(source) ? source : current === source ? null : current);
  }, []);
  const toggleMuted = React.useCallback(() => setMuted((current) => !current), []);
  const value = React.useMemo(() => ({
    muted,
    setMuted,
    toggleMuted,
    voiceConnected: sources.size > 0,
    reportConnected,
    openMicSource,
    setOpenMic,
  }), [muted, reportConnected, sources, toggleMuted, openMicSource, setOpenMic]);
  return <VoiceMuteContext.Provider value={value}>{children}</VoiceMuteContext.Provider>;
}

const FALLBACK: VoiceMuteValue = {
  muted: false,
  setMuted: () => {},
  toggleMuted: () => {},
  voiceConnected: false,
  reportConnected: () => {},
  openMicSource: null,
  setOpenMic: () => {},
};

export function useVoiceMute(): VoiceMuteValue {
  return React.useContext(VoiceMuteContext) ?? FALLBACK;
}
