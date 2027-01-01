import * as React from 'react';
import { StyleSheet, View } from 'react-native';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { colors } from '../theme';
import { useNavigationPalette } from '../navigationTone';

/**
 * A filled icon on a colour per kind of place, so Home, Work and Petrol read
 * at a glance. Category colours support white glyphs; generic and recent badges use
 * their corresponding theme foreground to stay legible.
 */
export const PLACE_BADGES = {
  home: { icon: 'home', color: '#2f7fd3' },
  work: { icon: 'briefcase', color: '#8a5cd6' },
  fuel: { icon: 'gas-station', color: '#1f9d63' },
  parking: { icon: 'parking', color: '#3b5bdb' },
  food: { icon: 'silverware-fork-knife', color: '#d9480f' },
  coffee: { icon: 'coffee', color: '#8d5a3b' },
  repair: { icon: 'wrench', color: '#5f6b73' },
  moto: { icon: 'motorbike', color: '#c2410c' },
  bikeShop: { icon: 'storefront', color: '#9A3412' },
  ev: { icon: 'ev-station', color: '#0e7c86' },
  pin: { icon: 'map-marker', color: colors.accent },
  recent: { icon: 'clock-outline', color: colors.surfaceRaised },
} as const;

export type PlaceBadgeKind = keyof typeof PLACE_BADGES;

export function PlaceBadge({ kind, size = 32 }: { kind: PlaceBadgeKind; size?: number }): React.JSX.Element {
  const badge = PLACE_BADGES[kind];
  const { palette } = useNavigationPalette();
  const backgroundColor = kind === 'recent' ? palette.surfaceRaised : kind === 'pin' ? palette.accent : badge.color;
  const iconColor = kind === 'recent' ? palette.textSecondary : kind === 'pin' ? palette.accentText : '#ffffff';
  return (
    <View
      style={[styles.badge, { width: size, height: size, borderRadius: size / 2, backgroundColor }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID={`place-badge-${kind}`}
    >
      <MaterialCommunityIcons name={badge.icon} size={Math.round(size * 0.56)} color={iconColor} />
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { alignItems: 'center', justifyContent: 'center' },
});
