import * as React from 'react';
import { View, Text, Pressable, Switch, StyleSheet, Platform, useWindowDimensions } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors, MIN_TOUCH_TARGET, radii, spacing, type, useConcreteThemeColors } from '../theme';
import { HeaderGlyphButton } from '../components/ScreenHeader';
import { menuChrome } from '../components/menuChrome';
import { haptics } from '../haptics';

/** Settings surfaces use the same semantic palette as the rest of Rider Comms. */
export function useSettingsPalette() {
  const palette = useConcreteThemeColors();
  return {
    page: palette.background,
    group: palette.surface,
    separator: palette.border,
    segmentTrack: palette.surfaceRaised,
    segmentOn: palette.accentSoft,
  };
}

/** Values move below the title when the available space cannot fit both. */
function useStackedSettingsContent(): boolean {
  const { width, fontScale } = useWindowDimensions();
  return width < 370 || fontScale > 1.25;
}

type IconName = React.ComponentProps<typeof Ionicons>['name'];

export const usesInsetSettings = Platform.OS === 'ios';

/** Back on the left, centred title, optional close (X) on the right. */
export function SettingsHeader({ title, titleTestID, topInset, onBack, onClose }: {
  title: string;
  titleTestID?: string;
  topInset: number;
  onBack: () => void;
  onClose?: () => void;
}): React.JSX.Element {
  const palette = useSettingsPalette();
  return (
    <View style={[ui.header, { paddingTop: topInset + (usesInsetSettings ? spacing.sm : 6), backgroundColor: usesInsetSettings ? colors.background : palette.group, borderBottomColor: usesInsetSettings ? colors.border : palette.separator }, usesInsetSettings && menuChrome.insetContent]}>
      <HeaderGlyphButton action="back" label="Go back" onPress={onBack} hitSlop={8} size={26}
        style={[ui.headerButton, usesInsetSettings && menuChrome.headerControl]} />
      <Text style={[ui.headerTitle, usesInsetSettings && ui.insetHeaderTitle]} accessibilityRole="header" testID={titleTestID}>{title}</Text>
      {onClose ? (
        <HeaderGlyphButton action="close" label="Close settings" testID="settings-close" onPress={onClose} hitSlop={8}
          size={usesInsetSettings ? 24 : 26} style={[ui.headerButton, usesInsetSettings && menuChrome.headerControl]} />
      ) : <View style={ui.headerButton} />}
    </View>
  );
}

/** A full-width group of rows, with an optional heading above and note below. */
export function SettingsGroup({ title, note, compact = false, children }: {
  title?: string;
  note?: string;
  /** Tighter spacing, for the Settings home list so it fits without scrolling. */
  compact?: boolean;
  children: React.ReactNode;
}): React.JSX.Element {
  const palette = useSettingsPalette();
  return (
    <View style={[ui.groupWrap, compact && ui.groupWrapCompact]}>
      {title ? <Text style={ui.groupTitle} accessibilityRole="header">{title}</Text> : null}
      <View style={[ui.group, { backgroundColor: palette.group, borderColor: palette.separator }, usesInsetSettings && menuChrome.card]}>{children}</View>
      {note ? <Text style={ui.groupNote}>{note}</Text> : null}
    </View>
  );
}

function Separator({ inset }: { inset: number }): React.JSX.Element {
  const palette = useSettingsPalette();
  return <View style={[ui.separator, { left: inset, backgroundColor: palette.separator }]} />;
}

/** A Settings-root row: coloured round icon, title, the current choice in
 * grey when there is one, chevron. */
export function CategoryRow({ icon, customIcon, tint, title, value, spokenValue, first = false, testID, onPress }: {
  icon?: IconName;
  /** For glyphs Ionicons lacks (the motorbike), drawn white at 22pt. */
  customIcon?: React.ReactNode;
  tint: string;
  title: string;
  value?: string;
  spokenValue?: string;
  first?: boolean;
  testID?: string;
  onPress: () => void;
}): React.JSX.Element {
  const stacked = useStackedSettingsContent();
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={[title, spokenValue ?? value].filter(Boolean).join(', ')} onPress={onPress} style={({ pressed }) => [ui.row, ui.categoryRow, pressed && ui.pressed]}>
      {first ? null : <Separator inset={60} />}
      <View style={[ui.categoryIcon, { backgroundColor: tint }, usesInsetSettings && menuChrome.iconTile]}>
        {customIcon ?? (icon ? <Ionicons name={icon} size={usesInsetSettings ? 19 : 17} color={usesInsetSettings ? colors.accentInk : "#FFFFFF"} /> : null)}
      </View>
      <View style={[ui.rowCopy, stacked && ui.rowCopyStacked]}>
        <Text style={[ui.rowTitle, stacked && ui.rowTitleStacked]}>{title}</Text>
        {value ? <Text style={[ui.rowValue, stacked && ui.rowValueStacked]}>{value}</Text> : null}
      </View>
      <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
    </Pressable>
  );
}

/** A plain row: title, optional grey value, chevron when it opens a page. */
export function PlainRow({ title, value, danger = false, chevron = true, first = false, busy = false, testID, onPress }: {
  title: string;
  value?: string;
  danger?: boolean;
  chevron?: boolean;
  first?: boolean;
  busy?: boolean;
  testID?: string;
  onPress: () => void;
}): React.JSX.Element {
  const stacked = useStackedSettingsContent();
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={[title, value].filter(Boolean).join(', ')} disabled={busy} accessibilityState={{ disabled: busy, busy }} onPress={onPress} style={({ pressed }) => [ui.row, pressed && ui.pressed]}>
      {first ? null : <Separator inset={16} />}
      <View style={[ui.rowCopy, stacked && ui.rowCopyStacked]}>
        <Text style={[ui.rowTitle, stacked && ui.rowTitleStacked, danger && ui.danger]}>{title}</Text>
        {value ? <Text style={[ui.rowValue, stacked && ui.rowValueStacked]}>{value}</Text> : null}
      </View>
      {chevron ? <Ionicons name="chevron-forward" size={16} color={colors.textMuted} /> : null}
    </Pressable>
  );
}

/** A line of information: no action, so not a button. */
export function InfoRow({ title, first = false }: { title: string; first?: boolean }): React.JSX.Element {
  return (
    <View accessible accessibilityLabel={title} style={ui.row}>
      {first ? null : <Separator inset={16} />}
      <Text style={ui.rowTitle}>{title}</Text>
    </View>
  );
}

/** One choice of several: a tick on the selected row. */
export function CheckRow({ title, selected, first = false, onPress }: {
  title: string;
  selected: boolean;
  first?: boolean;
  onPress: () => void;
}): React.JSX.Element {
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ selected }} accessibilityLabel={title} onPress={onPress} style={({ pressed }) => [ui.row, selected && ui.selectedRow, pressed && ui.pressed]}>
      {first ? null : <Separator inset={16} />}
      <Text style={[ui.rowTitle, selected && ui.selectedRowTitle]}>{title}</Text>
      {selected ? <Ionicons name="checkmark" size={22} color={colors.accentInk} /> : null}
    </Pressable>
  );
}

/** A row with a switch that acts in place. */
export function SwitchRow({ title, value, first = false, disabled = false, busy = false, onValueChange }: {
  title: string;
  value: boolean;
  first?: boolean;
  disabled?: boolean;
  busy?: boolean;
  onValueChange: (next: boolean) => void;
}): React.JSX.Element {
  return (
    <View style={ui.row}>
      {first ? null : <Separator inset={16} />}
      <Text style={ui.rowTitle}>{title}</Text>
      <Switch
        accessibilityLabel={title}
        accessibilityState={{ busy, disabled: disabled || busy, checked: value }}
        disabled={disabled || busy}
        value={value}
        onValueChange={(next) => {
          haptics.select();
          onValueChange(next);
        }}
        trackColor={{ false: colors.switchTrackOff, true: colors.accent }}
        ios_backgroundColor={colors.switchTrackOff}
        thumbColor="#FFFFFF"
      />
    </View>
  );
}

/** A label with a segmented control underneath. */
export function SegmentedRow<T extends string>({ title, options, value, first = false, onChange }: {
  title: string;
  options: ReadonlyArray<readonly [T, string]>;
  value: T;
  first?: boolean;
  onChange: (next: T) => void;
}): React.JSX.Element {
  const palette = useSettingsPalette();
  const stacked = useStackedSettingsContent();
  return (
    <View style={[ui.row, ui.stackRow]}>
      {first ? null : <Separator inset={16} />}
      <Text style={ui.rowTitle}>{title}</Text>
      <View testID="settings-segmented-options" accessibilityRole="radiogroup" accessibilityLabel={title} style={[ui.segmented, stacked && ui.segmentedStacked, { backgroundColor: palette.segmentTrack }]}>
        {options.map(([option, label]) => {
          const selected = option === value;
          return (
            <Pressable
              key={option}
              accessibilityRole="radio"
              accessibilityLabel={label}
              accessibilityState={{ selected }}
              onPress={() => { if (!selected) onChange(option); }}
              style={[ui.segment, stacked && ui.segmentStacked, selected && { backgroundColor: palette.segmentOn, borderColor: colors.accentInk }]}
            >
              <Text style={[ui.segmentText, selected && ui.segmentTextOn]}>{label}</Text>
              {selected ? <Ionicons name="checkmark" size={16} color={colors.accentInk} /> : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const ui = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 4,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerButton: { width: 48, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { flex: 1, minWidth: 0, paddingHorizontal: spacing.xs, textAlign: 'center', fontSize: 19, fontWeight: '700', color: colors.textPrimary },
  insetHeaderTitle: { ...type.subheading, textAlign: 'center' },
  groupWrap: { marginTop: usesInsetSettings ? 18 : 28 },
  groupWrapCompact: { marginTop: usesInsetSettings ? 13 : 16 },
  groupTitle: { fontWeight: '600', paddingHorizontal: usesInsetSettings ? 4 : 16, paddingBottom: 8, fontSize: 15, color: colors.textSecondary },
  group: { borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth },
  groupNote: { paddingHorizontal: 16, paddingTop: 10, fontSize: 13, lineHeight: 18, color: colors.textSecondary },
  row: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  // Match menu tap targets while letting scaled rows grow naturally.
  categoryRow: { minHeight: MIN_TOUCH_TARGET, paddingVertical: spacing.xs },
  pressed: { opacity: 0.7 },
  separator: { position: 'absolute', top: 0, right: 16, height: StyleSheet.hairlineWidth },
  categoryIcon: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  rowTitle: { flex: 1, minWidth: 0, fontSize: 17, fontWeight: '500', color: colors.textPrimary },
  rowCopy: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  rowCopyStacked: { flexDirection: 'column', alignItems: 'stretch', gap: 2 },
  rowTitleStacked: { flex: 0 },
  rowValue: { flexShrink: 1, maxWidth: '45%', textAlign: 'right', fontSize: 15, color: colors.textSecondary },
  rowValueStacked: { maxWidth: '100%', textAlign: 'left' },
  selectedRow: { backgroundColor: colors.accentSoft },
  selectedRowTitle: { fontWeight: '700', color: colors.accentInk },
  danger: { color: colors.danger },
  stackRow: { flexDirection: 'column', alignItems: 'stretch', gap: 10, paddingVertical: 14 },
  segmented: { flexDirection: 'row', gap: spacing.xs, padding: spacing.xs, borderRadius: radii.md },
  segmentedStacked: { flexDirection: 'column' },
  segment: { flex: 1, minWidth: 0, minHeight: MIN_TOUCH_TARGET, borderRadius: radii.sm, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, borderWidth: 1, borderColor: 'transparent', paddingHorizontal: spacing.xs, paddingVertical: spacing.sm },
  segmentStacked: { flex: 0, width: '100%' },
  segmentText: { flexShrink: 1, textAlign: 'center', fontSize: 15, fontWeight: '600', color: colors.textSecondary },
  segmentTextOn: { color: colors.accentInk, fontWeight: '700' },
});
