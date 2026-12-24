import * as React from 'react';
import Svg, { Path } from 'react-native-svg';

/** Nearby Voice waveform. Microphone and group ride controls keep their own
 * symbols; this decorative path adds no font or bitmap to either platform. */
export function NearbyRidersIcon({ size = 24, color }: { size?: number; color: string }): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color}
      strokeWidth={2.2} strokeLinecap="round" accessible={false} accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants" testID="nearby-voice-glyph">
      <Path testID="nearby-voice-waveform" d="M4 11v2M8 8v8M12 5v14M16 8v8M20 11v2" />
    </Svg>
  );
}
