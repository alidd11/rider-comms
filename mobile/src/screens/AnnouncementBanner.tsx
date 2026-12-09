// The notice staff schedule in the Staff Hub, on the map. The map screen
// shows it only when the rider is not moving and not navigating; once
// closed, that announcement stays closed on this phone.
import * as React from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import type { Announcement } from '../api/client';
import { MIN_TOUCH_TARGET, spacing } from '../theme';
import { navigationGuidancePanelColors } from '../navigationTone';
import { MapHeaderEdgeGlow, mapHeaderMessageStyles, mapHeaderPanelColor, mapNoticeColor } from './MapHeaderWarning';

export const ANNOUNCEMENT_CLOSED_KEY = 'riderComms.announcementClosed';
export const ANNOUNCEMENT_REFRESH_MS = 5 * 60 * 1000;

/** The announcement to show now, if any, and a way to close it. */
export function useAnnouncement(
  load: () => Promise<{ announcement: Announcement | null }>,
): { announcement: Announcement | null; close: () => void } {
  const [announcement, setAnnouncement] = React.useState<Announcement | null>(null);
  const [closedId, setClosedId] = React.useState<string | null | undefined>(undefined);
  const loadRef = React.useRef(load);
  loadRef.current = load;

  React.useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem(ANNOUNCEMENT_CLOSED_KEY)
      .then((value) => { if (!cancelled) setClosedId(value); })
      .catch(() => { if (!cancelled) setClosedId(null); });
    return () => { cancelled = true; };
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      Promise.resolve()
        .then(() => loadRef.current())
        .then((data) => { if (!cancelled) setAnnouncement(data?.announcement ?? null); })
        // Keep what is showing; the next refresh tries again.
        .catch(() => undefined);
    };
    refresh();
    const timer = setInterval(refresh, ANNOUNCEMENT_REFRESH_MS);
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') refresh(); });
    return () => {
      cancelled = true;
      clearInterval(timer);
      subscription.remove();
    };
  }, []);

  const close = React.useCallback(() => {
    if (!announcement) return;
    setClosedId(announcement.id);
    void AsyncStorage.setItem(ANNOUNCEMENT_CLOSED_KEY, announcement.id).catch(() => undefined);
  }, [announcement]);

  // Nothing until the closed id is read, so a closed one never flashes up.
  const visible = closedId !== undefined && announcement && announcement.id !== closedId && announcement.endsAt > Date.now()
    ? announcement : null;
  return { announcement: visible, close };
}

export function AnnouncementBanner({
  announcement,
  top,
  onClose,
  night = false,
  showGlow = true,
}: {
  announcement: Announcement;
  top: number;
  onClose: () => void;
  night?: boolean;
  showGlow?: boolean;
}): React.JSX.Element {
  const warning = announcement.tone === 'warning';
  const glowTone = mapNoticeColor(warning ? 'warning' : 'positive', night);
  return (
    <>
      {showGlow && <MapHeaderEdgeGlow tone={glowTone} testID="announcement-glow" />}
      <View testID="announcement-banner" style={[mapHeaderMessageStyles.card, styles.banner, { top, backgroundColor: mapHeaderPanelColor(night) }]}>
        <Ionicons name={warning ? 'warning-outline' : 'information-circle-outline'} size={20} color={navigationGuidancePanelColors.text} />
        <View style={styles.copy} accessibilityLiveRegion="polite">
          <Text accessibilityRole="header" style={styles.title}>{announcement.title}</Text>
          <Text style={styles.body}>{announcement.body}</Text>
        </View>
        <Pressable
          testID="announcement-close"
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close announcement"
          style={({ pressed }) => [styles.close, pressed && styles.pressed]}
        >
          <Ionicons name="close" size={20} color={navigationGuidancePanelColors.text} />
        </Pressable>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  banner: { zIndex: 9, gap: spacing.xs },
  copy: { flex: 1, minWidth: 0, gap: 2, paddingVertical: spacing.xs },
  title: { fontSize: 15, fontWeight: '800', color: navigationGuidancePanelColors.text },
  body: { fontSize: 14, lineHeight: 19, color: navigationGuidancePanelColors.text },
  close: { width: MIN_TOUCH_TARGET, minHeight: MIN_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.65 },
});
