// Navigation's cards follow the map, as on the web (html.map-day): dark at
// night even when the phone is in light mode, so the banner and trip
// summary never sit as white slabs over the night map. In dark mode the
// adaptive theme colours are already dark, so nothing changes.
import * as React from 'react';
import { Platform } from 'react-native';
import { colors, darkColors, lightColors, type } from './theme';
import type { ThemeColors } from './theme';

// Scope automatic night colours to the map, not Settings or other screens.
export const NavigationNightContext = React.createContext(false);

export function typographyForPalette(palette: ThemeColors) {
  return {
    ...type,
    display: { ...type.display, color: palette.textPrimary },
    title: { ...type.title, color: palette.textPrimary },
    heading: { ...type.heading, color: palette.textPrimary },
    subheading: { ...type.subheading, color: palette.textPrimary },
    body: { ...type.body, color: palette.textSecondary },
    caption: { ...type.caption, color: palette.textMuted },
    label: { ...type.label, color: palette.textMuted },
  };
}

/** Whether navigation is in its night look, and the colours to draw it with. */
export function useNavigationPalette(): { night: boolean; palette: ThemeColors } {
  const night = React.useContext(NavigationNightContext);
  return { night, palette: night ? darkColors : colors };
}

/** Older map overlays adopt iPhone map night without changing Android or global appearance. */
export function useMapAttachedPalette(): { night: boolean; palette: ThemeColors } {
  const navigationNight = React.useContext(NavigationNightContext);
  const night = Platform.OS === 'ios' && navigationNight;
  return { night, palette: night ? darkColors : colors };
}

/**
 * The most the rider's text-size setting enlarges navigation and riding
 * text. Those screens are already set large for a glance at speed, in
 * fixed bands over the map; past this they would push the turn off screen.
 * Everywhere else text scales freely.
 */
export const GLANCE_TEXT_MAX_SCALE = 1.4;

/** Shared opaque surface and text for turn guidance and inline map notices. */
export const navigationGuidancePanelColors = {
  day: lightColors.guidance,
  night: darkColors.guidance,
  text: '#FFFFFF',
} as const;
