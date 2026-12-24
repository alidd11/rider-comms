import * as React from 'react';
import { Platform } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '../theme';

type GlyphName = React.ComponentProps<typeof Ionicons>['name'];

const actionGlyphs = {
  add: 'add',
  back: 'chevron-back',
  close: 'close',
  copy: 'copy-outline',
  copied: 'checkmark',
  edit: 'create-outline',
  call: 'call-outline',
  website: 'globe-outline',
  message: 'chatbubble-outline',
  more: 'ellipsis-horizontal',
  location: 'location-outline',
  share: 'share-outline',
  skip: 'play-skip-forward',
  music: 'musical-notes-outline',
  groupRide: 'people-outline',
  mic: 'mic-outline',
  micOff: 'mic-off-outline',
} as const satisfies Record<string, GlyphName>;

export type RiderAction = keyof typeof actionGlyphs;

/** The parent action supplies its accessible name; the glyph is decorative. */
export function RiderActionGlyph({ action, color = colors.textPrimary, size = 22, androidName, androidSize }: {
  action: RiderAction;
  color?: string;
  size?: number;
  androidName?: GlyphName;
  androidSize?: number;
}): React.JSX.Element {
  const ios = Platform.OS === 'ios';
  return (
    <Ionicons
      name={(!ios && androidName) || actionGlyphs[action]}
      size={(!ios && androidSize) || size}
      color={color}
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
}
