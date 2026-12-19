import * as React from 'react';
import { Platform, Text, View } from 'react-native';
import { Marker } from 'react-native-maps';
import { formatNavigationDuration } from '../navigationGuidance';
import { GLANCE_TEXT_MAX_SCALE } from '../navigationTone';
import { styles } from './MapScreen.styles';
import type { RoutePreview } from './useInAppNavigation';

function hasEstimate(seconds: number | undefined): seconds is number {
  return typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0;
}

function labelRelativeTime(seconds: number | undefined, selectedSeconds: number | undefined): string {
  if (!hasEstimate(seconds) || !hasEstimate(selectedSeconds)) return 'Alternative';
  const difference = seconds - selectedSeconds;
  if (Math.abs(difference) < 60) return 'Similar time';
  return `${formatNavigationDuration(Math.abs(difference))} ${difference > 0 ? 'slower' : 'faster'}`;
}

/** Render only the provider results with a drawable path. The comparison is
 * against the route the rider actually selected, not always the fastest one. */
export function RoutePreviewMapLabels({ preview, locked, onChoose }: {
  preview: Pick<RoutePreview, 'routes' | 'index'>;
  locked: boolean;
  onChoose: (index: number) => void;
}): React.JSX.Element {
  const selectedSeconds = preview.routes[preview.index]?.durationSeconds;
  return (
    <>
      {preview.routes.map((route, index) => {
        const { coordinates, durationSeconds } = route;
        // Native marker z-order cannot keep two overlapping bubbles readable.
        // The expanded comparison list still exposes every alternative.
        if (coordinates.length < 2 || (Platform.OS === 'ios' && index !== preview.index)) return null;
        const point = coordinates[Math.floor(coordinates.length * ([0.5, 0.35, 0.65][index] ?? 0.5))]!;
        const chosen = index === preview.index;
        const canChoose = !locked && !chosen;
        const time = hasEstimate(durationSeconds) ? formatNavigationDuration(durationSeconds) : 'Time unavailable';
        const caption = chosen ? 'Selected' : labelRelativeTime(durationSeconds, selectedSeconds);
        return (
          <Marker
            // A default Android marker with tracking off can keep stale
            // bitmap text when a different route becomes selected.
            key={`route-preview-time-${index}-${time}-${caption}`}
            testID={`route-preview-time-${index}`}
            coordinate={{ latitude: point.lat, longitude: point.lon }}
            anchor={{ x: 0.5, y: 0.5 }}
            zIndex={chosen ? 8 : 7}
            tracksViewChanges={false}
            accessible
            accessibilityRole={canChoose ? 'button' : 'text'}
            accessibilityLabel={chosen ? `Selected route, ${time}` : `Alternative route, ${time}, ${caption === 'Alternative' ? 'comparison unavailable' : caption}`}
            accessibilityState={{ selected: chosen, disabled: locked }}
            accessibilityHint={canChoose ? 'Selects this route for the preview' : undefined}
            onPress={canChoose ? () => onChoose(index) : undefined}
          >
            <View style={[styles.routePreviewBubble, chosen && styles.routePreviewBubbleChosen]}>
              <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.routePreviewBubbleText, chosen && styles.routePreviewBubbleTextChosen]}>{time}</Text>
              <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.routePreviewBubbleLabel, chosen && styles.routePreviewBubbleTextChosen]}>{caption}</Text>
            </View>
          </Marker>
        );
      })}
    </>
  );
}
