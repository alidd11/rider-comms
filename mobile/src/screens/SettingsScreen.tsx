import * as React from 'react';
import { sheetChrome } from '../components/menuChrome';
import { RiderActionGlow, RiderStatusBanner, type RiderStatusTone } from '../components/RiderStatusBanner';
import { View, Text, Pressable, TextInput, ScrollView, Modal, Alert, ActivityIndicator, Linking, Keyboard, Platform, useWindowDimensions } from 'react-native';
import type { ScrollViewProps } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp, NativeStackScreenProps } from '@react-navigation/native-stack';
import { MAX_PROFILE_BIO_LENGTH, type SocialVisibility } from '@rider-comms/shared';
import { colors, spacing, pressedFeedback } from '../theme';
import { BlockedRidersList } from './BlockedRidersList';
import { openPublicLegalLink } from '../openPublicLegalLink';
import { styles } from './SettingsScreen.styles';
import { ContactSupportButton } from './ContactSupportButton';
import { AboutPage } from './AboutPage';
import { useSettings } from '../settings/SettingsContext';
import type { UnitSystem } from '../settings/SettingsContext';
import { AVATAR_FAMILIES, AVATAR_PRESETS, getAvatarFamily, type AvatarFamily } from '../settings/avatars';
import { PLAN_INFO } from '../settings/plans';
import { RideBar } from '../ride/RideBar';
import type { RootStackParamList } from '../navigation';
import { RiderPasskeySettings } from './RiderPasskeySettings';
import { ConnectAppleSettings } from './ConnectAppleSettings';
import { useAccountConfirmation } from './useAccountConfirmation';
import { useAuth } from '../auth/AuthContext';
import { RiderAvatar } from '../components/RiderAvatar';
import { RiderProfileIdentity } from '../components/RiderProfileIdentity';
import { RiderActionGlyph } from '../components/RiderActionGlyph';
import { menuChrome } from '../components/menuChrome';
import type { AccountSessionSummary } from '../api/client';
import { NAVIGATION_PROVIDER_OPTIONS, navigationOptionsForPlatform, type NavigationProvider } from '../navigationPreference';
import { TOLL_EXEMPTION_OPTIONS, TOLLS_EXEMPTIONS_RELEASED } from '../tollExemptionPreference';
import { CategoryRow, CheckRow, InfoRow, PlainRow, SegmentedRow, SettingsGroup, SettingsHeader, SwitchRow, usesInsetSettings, useSettingsPalette } from './SettingsListUi';
import { IOS_RIDER_VEHICLE_GROUPS, RIDER_VEHICLE_GROUPS, RIDER_VEHICLE_OPTIONS, riderVehicleLabel, riderVehicleSummary } from '../riderPreferences';
import { MotorbikeIcon } from '../components/MotorbikeIcon';
import * as Location from 'expo-location';
import { PlaceSearchBar } from './PlaceSearchBar';
import type { PlaceSearchHandle } from './PlaceSearchBar';
import { SAVED_PLACE_LABELS, SAVED_PLACE_SLOTS } from '../search/savedPlaces';
import { useSavedPlaces } from '../search/useSavedPlaces';
import { withNativeDeadline } from '../navigation/startupDeadline';
import { disablePush } from '../notifications/pushNotifications';
import { NotificationsPage } from './NotificationsPage';
import { MemberInboxOffersSettings } from './MemberInboxOffersSettings';
import { NearbyRangeSettings } from './NearbyRangeSettings';

const UNIT_LABELS: Record<UnitSystem, { name: string; blurb: string }> = {
  mi: { name: 'Miles', blurb: 'Use miles and mph.' },
  km: { name: 'Kilometres', blurb: 'Use kilometres and km/h.' },
};
const UNIT_ORDER: UnitSystem[] = ['mi', 'km'];

function UnitRow({
  unit,
  selected,
  onSelect,
}: {
  unit: UnitSystem;
  selected: boolean;
  onSelect: () => void;
}): React.JSX.Element {
  const { name, blurb } = UNIT_LABELS[unit];
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      style={({ pressed }) => [styles.tierRow, selected && styles.tierRowSelected, pressed && styles.tierRowPressed]}
      onPress={onSelect}
    >
      <View style={[styles.tierRadio, selected && styles.tierRadioSelected]}>{selected && <View style={styles.tierRadioDot} />}</View>
      <View style={styles.tierInfo}>
        <Text style={styles.tierName}>{name}</Text>
        <Text style={styles.tierBlurb}>{blurb}</Text>
      </View>
    </Pressable>
  );
}

function NavigationProviderRow({
  provider,
  selected,
  onSelect,
}: {
  provider: NavigationProvider;
  selected: boolean;
  onSelect: () => void;
}): React.JSX.Element {
  const option = NAVIGATION_PROVIDER_OPTIONS.find((item) => item.id === provider)!;
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      style={({ pressed }) => [styles.tierRow, selected && styles.tierRowSelected, pressed && styles.tierRowPressed]}
      onPress={onSelect}
    >
      <View style={[styles.tierRadio, selected && styles.tierRadioSelected]}>{selected && <View style={styles.tierRadioDot} />}</View>
      <View style={styles.tierInfo}>
        <Text style={styles.tierName}>{option.label}</Text>
        <Text style={styles.tierBlurb}>{option.description}</Text>
      </View>
    </Pressable>
  );
}

/** One connected profile on Edit profile: username and who can see it. Saved with the page. */
function SocialField({ label, icon, draft, error, visibility, disabled, onDraft, onVisibility }: {
  label: string; icon: React.ComponentProps<typeof Ionicons>['name']; draft: string; error: string | null;
  visibility: SocialVisibility; disabled: boolean; onDraft: (value: string) => void; onVisibility: (value: SocialVisibility) => void;
}): React.JSX.Element {
  const { width, fontScale } = useWindowDimensions();
  const stack = width < 360 || fontScale > 1.25;
  const options: SocialVisibility[] = ['public', 'friends', 'private'];
  return (
    <View style={styles.socialRow}>
      <View style={styles.socialHeading}>
        <Ionicons name={icon} size={20} color={colors.textSecondary} accessible={false} />
        <Text style={styles.toggleLabel}>{label}</Text>
      </View>
      <TextInput accessibilityLabel={`${label} username`} accessibilityState={{ disabled }} editable={!disabled}
        style={[styles.socialInput, disabled && styles.formInputDisabled]} value={draft} onChangeText={onDraft}
        autoCapitalize="none" autoCorrect={false} maxLength={31} placeholder="username" placeholderTextColor={colors.textMuted} />
      {error ? <Text accessibilityRole="alert" style={styles.socialError}>{error}</Text> : null}
      <Text style={styles.socialAudienceLabel}>Who can see this profile?</Text>
      <View testID={`profile-visibility-${label.toLowerCase()}`} style={[styles.visibilityRow, stack && styles.visibilityStack]}
        accessibilityRole="radiogroup" accessibilityLabel={`${label} visibility`}>
        {options.map((option) => (
          <Pressable key={option} accessibilityRole="radio" accessibilityLabel={VISIBILITY_LABELS[option]}
            accessibilityState={{ selected: visibility === option, disabled }} disabled={disabled}
            onPress={() => onVisibility(option)}
            style={[styles.visibilityChoice, stack && styles.visibilityChoiceStack, visibility === option && styles.visibilityChoiceActive]}>
            <Text style={[styles.visibilityText, visibility === option && styles.visibilityTextActive]}>{VISIBILITY_LABELS[option]}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/** Usernames for Instagram/TikTok: up to 30 letters, numbers, dots or underscores. */
function normalizeSocialUsername(draft: string): { value: string; error: string | null } {
  const value = draft.trim().replace(/^@/, '');
  return /^[a-z0-9._]{0,30}$/i.test(value) ? { value, error: null } : { value, error: 'Use up to 30 letters, numbers, dots or underscores.' };
}

function AvatarPickerModal({
  visible,
  currentId,
  onSelect,
  onClose,
}: {
  visible: boolean;
  currentId: string;
  onSelect: (id: string) => void;
  onClose: () => void;
}): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const useTwoAvatarColumns = width - insets.left - insets.right < 360 || fontScale > 1.25;
  const [family, setFamily] = React.useState<AvatarFamily>(() => getAvatarFamily(currentId));

  React.useEffect(() => {
    if (visible) setFamily(getAvatarFamily(currentId));
  }, [currentId, visible]);

  const visiblePresets = AVATAR_PRESETS.filter((preset) => preset.family === family);

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <Pressable accessible={false} style={[styles.modalBackdrop, Platform.OS === 'ios' && sheetChrome.routineBackdrop]} onPress={onClose}>
        <Pressable accessible={false} style={[styles.modalSheet, { paddingBottom: insets.bottom + spacing.md }]} onPress={(e) => e.stopPropagation()}>
          <View style={styles.modalHandle} />
          <View style={styles.modalHeader}>
            <View style={styles.modalHeaderCopy}>
              <Text style={styles.modalTitle}>Choose an avatar</Text>
              <Text style={styles.modalSubtitle}>Choose how you appear in the app and on shared ride maps. Scroll to browse more avatars.</Text>
            </View>
            <Pressable style={({ pressed }) => [styles.modalClose, styles.avatarPickerClose, pressed && pressedFeedback]} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close avatar picker">
              <Ionicons name="close" size={20} color={colors.textPrimary} />
            </Pressable>
          </View>

          <View style={[styles.avatarFamilyTabs, useTwoAvatarColumns && styles.avatarFamilyTabsWrap]} accessibilityRole="tablist">
            {AVATAR_FAMILIES.map((item) => {
              const active = family === item.id;
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  onPress={() => setFamily(item.id)}
                  style={[styles.avatarFamilyTab, useTwoAvatarColumns && styles.avatarFamilyTabWide, active && styles.avatarFamilyTabActive]}
                >
                  <Ionicons
                    name={item.id === 'helmet' ? 'shield-outline' : item.id === 'motorbike' ? 'speedometer-outline' : 'car-sport-outline'}
                    size={16}
                    color={active ? colors.accentText : colors.textSecondary}
                  />
                  <Text style={[styles.avatarFamilyTabText, active && styles.avatarFamilyTabTextActive]}>{item.label}</Text>
                </Pressable>
              );
            })}
          </View>

          <ScrollView
            alwaysBounceVertical={false}
            alwaysBounceHorizontal={false}
            overScrollMode="auto"
            style={styles.avatarPickerScroll}
            contentContainerStyle={styles.avatarGrid}
            showsVerticalScrollIndicator
            persistentScrollbar
          >
            {visiblePresets.map((preset) => {
              const selected = preset.id === currentId;
              return (
                <Pressable
                  key={preset.id}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  accessibilityLabel={preset.label + ' avatar'}
                  style={[styles.avatarGridItem, useTwoAvatarColumns && styles.avatarGridItemWide, selected && styles.avatarGridItemSelected]}
                  onPress={() => {
                    onSelect(preset.id);
                    onClose();
                  }}
                >
                  <RiderAvatar avatarId={preset.id} size={58} />
                  <Text style={styles.avatarGridLabel}>{preset.label}</Text>
                  {selected && (
                    <View style={styles.avatarCheck}>
                      <Ionicons name="checkmark-circle" size={20} color={colors.accentInk} />
                    </View>
                  )}
                </Pressable>
              );
            })}
          </ScrollView>

          <Pressable accessibilityRole="button" style={({ pressed }) => [styles.modalDone, pressed && pressedFeedback]} onPress={onClose}>
            <Text style={styles.modalDoneText}>Done</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}


/** Native Settings page keys; keep these in sync with the layout tests. */
export type SettingsPageKey = 'myProfile' | 'editProfile' | 'general' | 'mapNavigation' | 'voiceSound' | 'vehicle' | 'notifications' | 'account' | 'privacy' | 'navigationApp' | 'tollsExemptions' | 'distanceUnits' | 'blockedRiders' | 'email' | 'devices' | 'help';

export const SETTINGS_PAGE_TITLES: Record<SettingsPageKey, string> = {
  myProfile: 'Profile',
  editProfile: 'Edit profile',
  general: 'General',
  mapNavigation: 'Map & navigation',
  voiceSound: 'Voice and sound',
  vehicle: 'Vehicle details',
  notifications: 'Notifications',
  account: 'Account and login',
  privacy: 'Privacy',
  navigationApp: 'Navigation app',
  tollsExemptions: 'Tolls & exemptions',
  distanceUnits: 'Distance units',
  blockedRiders: 'Blocked riders',
  email: 'Email',
  devices: 'Signed-in devices',
  help: 'Help & Support',
};

function SettingsRow({ icon, title, subtitle, right, danger = false, showChevron = true, last = false, onPress }: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  subtitle?: string;
  right?: string;
  danger?: boolean;
  showChevron?: boolean;
  last?: boolean;
  onPress: () => void;
}): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      // Only the words: otherwise screen readers also announce the icon glyphs.
      accessibilityLabel={[title, subtitle, right].filter(Boolean).join(', ')}
      onPress={onPress}
      style={({ pressed }) => [styles.settingRow, last && styles.settingRowLast, pressed && styles.settingRowPressed]}
    >
      <Ionicons name={icon} size={20} color={danger ? colors.danger : colors.textPrimary} style={styles.settingRowIcon} />
      <View style={styles.settingRowCopy}>
        <Text style={[styles.settingRowTitle, danger && styles.settingRowDanger]}>{title}</Text>
        {subtitle ? <Text style={styles.settingRowSubtitle}>{subtitle}</Text> : null}
      </View>
      {right ? <Text numberOfLines={1} style={styles.settingRowValue}>{right}</Text> : null}
      {showChevron ? <Ionicons name="chevron-forward" size={14} color={colors.textMuted} /> : null}
    </Pressable>
  );
}

/** One titled group on the Settings list, with an optional footnote. */
function SettingsSection({ title, note, children }: { title: string; note?: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <View style={styles.settingsSection}>
      <Text style={styles.pageSectionTitle} accessibilityRole="header">{title}</Text>
      <View style={[styles.settingsGroup, usesInsetSettings && menuChrome.card]}>{children}</View>
      {note ? <Text style={styles.pageSectionNote}>{note}</Text> : null}
    </View>
  );
}

/** A titled group of controls on a settings page. */
function PageSection({ title, children, note }: { title?: string; children: React.ReactNode; note?: string }): React.JSX.Element {
  return (
    <View style={styles.pageSection}>
      {title ? <Text style={styles.pageSectionTitle} accessibilityRole="header">{title}</Text> : null}
      <View style={[styles.settingsSheetSection, usesInsetSettings && menuChrome.card]}>{children}</View>
      {note ? <Text style={styles.pageSectionNote}>{note}</Text> : null}
    </View>
  );
}

// Settings uses the same title hierarchy and side inset as Menu on iOS.
const SETTINGS_CATEGORY_PAGES = new Set<SettingsPageKey>(['general', 'mapNavigation', 'tollsExemptions', 'voiceSound', 'vehicle', 'notifications', 'account', 'privacy']);
const MENU_PAGES = new Set<SettingsPageKey>(['myProfile', 'help']);
// Forms that own a keyboard, expandable help, and unbounded lists keep
// native scrolling. Compact settings only take gestures when they overflow.
const MEASURED_SETTINGS_PAGES = new Set<SettingsPageKey>([
  'general', 'mapNavigation', 'voiceSound', 'vehicle', 'notifications',
  'account', 'privacy', 'navigationApp', 'distanceUnits', 'email',
]);

function SettingsScroll({ measureOverflow, ...props }: ScrollViewProps & { measureOverflow: boolean }): React.JSX.Element {
  const [viewportHeight, setViewportHeight] = React.useState(0);
  const [contentHeight, setContentHeight] = React.useState(0);
  // Wait for both measurements and ignore rounding-only overflows.
  const needsScroll = viewportHeight > 0 && contentHeight > viewportHeight + 1;
  return (
    <ScrollView
      {...props}
      {...(measureOverflow ? {
        onLayout: event => setViewportHeight(event.nativeEvent.layout.height),
        onContentSizeChange: (_width, height) => setContentHeight(height),
        scrollEnabled: needsScroll,
        canCancelContentTouches: needsScroll,
        bounces: needsScroll,
        showsVerticalScrollIndicator: needsScroll,
      } satisfies ScrollViewProps : {})}
      alwaysBounceVertical={false}
      alwaysBounceHorizontal={false}
      overScrollMode="never"
    />
  );
}


/** Full-screen detail page with shared header and inset cards. */
function SettingsPageLayout({ title, page, children }: { title: string; page: SettingsPageKey; children: React.ReactNode }): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const palette = useSettingsPalette();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const fullWidth = SETTINGS_CATEGORY_PAGES.has(page) || page === 'myProfile';
  const fromMenu = MENU_PAGES.has(page);
  let close: (() => void) | undefined = fromMenu ? () => { navigation.popToTop(); } : () => { navigation.popTo('Settings'); };
  // On iPhone, Back already returns to Settings from first-level pages.
  // A direct route from Profile or Help might not have Settings in its
  // stack at all. Only offer an X when it skips a genuine Settings detail.
  const state = Platform.OS === 'ios' ? navigation.getState() : undefined;
  if (state) {
    const previous = state.routes[state.index - 1];
    const previousPage = previous?.params && 'page' in previous.params ? previous.params.page : undefined;
    const canSkipDetail = !fromMenu && previous?.name === 'SettingsPage' && previousPage
      && !MENU_PAGES.has(previousPage)
      && state.routes.slice(0, state.index - 1).some((route) => route.name === 'Settings');
    if (!canSkipDetail) close = undefined;
  }
  return (
    <View style={[styles.container, { backgroundColor: usesInsetSettings ? colors.background : palette.page }]}>
      <SettingsHeader title={title} titleTestID={`settings-title-${page}`} topInset={insets.top} onBack={() => navigation.goBack()} onClose={close} />
      <SettingsScroll
        key={page}
        testID="settings-page-scroll"
        measureOverflow={MEASURED_SETTINGS_PAGES.has(page)}
        alwaysBounceVertical={false}
        alwaysBounceHorizontal={false}
        overScrollMode="auto"
        contentContainerStyle={fullWidth
          ? [usesInsetSettings && menuChrome.insetContent, { paddingBottom: insets.bottom + spacing.xl }, usesInsetSettings && page === 'myProfile' && { paddingTop: spacing.md }]
          : [styles.scroll, styles.pageScroll, usesInsetSettings && menuChrome.insetContent, { paddingTop: spacing.lg, paddingBottom: insets.bottom + spacing.xl }]}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        showsVerticalScrollIndicator={false}
      >
        {children}
      </SettingsScroll>
    </View>
  );
}

/** The Settings root: categories only, each opening its own page. */
export function SettingsScreen(): React.JSX.Element {
  const { profileError, clearProfileError, unitSystem, navigationProvider, riderVehicle, zoneTier, spokenDirections } = useSettings();
  const insets = useSafeAreaInsets();
  const palette = useSettingsPalette();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const openPage = (page: SettingsPageKey) => navigation.push('SettingsPage', { page });
  const navigationAppLabel = NAVIGATION_PROVIDER_OPTIONS.find((option) => option.id === navigationProvider)?.label ?? '';

  return (
    <View style={[styles.container, { backgroundColor: usesInsetSettings ? colors.background : palette.page }]}>
      <SettingsHeader title="Settings" topInset={insets.top} onBack={() => navigation.goBack()} />
      {/* The categories fit on a phone, so the list stays still; it only
          scrolls when it can't fit (very large text sizes). The version is
          on the About page. */}
      <SettingsScroll
        measureOverflow
        testID="settings-root-scroll"
        alwaysBounceHorizontal={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[usesInsetSettings && menuChrome.insetContent, { paddingBottom: insets.bottom + spacing.md }]}
        showsVerticalScrollIndicator={false}
        alwaysBounceVertical={false}
        overScrollMode="never"
      >
        {profileError ? (
          <View style={styles.profileSaveStatus} accessibilityLiveRegion="polite">
            <Ionicons name="alert-circle" size={17} color={colors.danger} />
            <Text style={styles.profileSaveError}>{profileError}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Dismiss settings error" onPress={clearProfileError} hitSlop={8} style={usesInsetSettings ? menuChrome.headerControl : undefined}><Ionicons name="close" size={18} color={colors.textMuted} /></Pressable>
          </View>
        ) : null}

        <SettingsGroup compact title="Preferences">
          <CategoryRow first icon="settings" tint="#1FB6D9" title="General" value={UNIT_LABELS[unitSystem].name} onPress={() => openPage('general')} />
          <CategoryRow icon="map" tint="#2FB35F" title="Map & navigation" value={navigationAppLabel} onPress={() => openPage('mapNavigation')} />
          <CategoryRow icon="volume-high" tint="#3478F6" title="Voice and sound" value={spokenDirections ? 'Directions on' : 'Directions muted'} onPress={() => openPage('voiceSound')} />
          <CategoryRow icon="notifications" tint="#EF4444" title="Notifications" onPress={() => openPage('notifications')} />
        </SettingsGroup>

        <SettingsGroup compact title="Riding">
          <CategoryRow first customIcon={<MotorbikeIcon size={18} color={usesInsetSettings ? colors.accentInk : "#FFFFFF"} />} tint="#8E5CF6" title="Vehicle details" value={riderVehicleSummary(riderVehicle, Platform.OS)} spokenValue={riderVehicleLabel(riderVehicle, Platform.OS)} onPress={() => openPage('vehicle')} />
        </SettingsGroup>

        <SettingsGroup compact title="Account">
          <CategoryRow first icon="person" tint="#2A8196" title="Account and login" testID="settings-open-account" onPress={() => openPage('account')} />
          <CategoryRow icon="lock-closed" tint="#1E95E8" title="Privacy" onPress={() => openPage('privacy')} />
          <CategoryRow icon="card" tint="#E0A100" title="Store" value={PLAN_INFO[zoneTier].name} onPress={() => navigation.push('Billing')} />
        </SettingsGroup>

        {/* About is the last section of Help & Support, so the ten rows fit
            a phone screen. */}
        <SettingsGroup compact title="Support">
          <CategoryRow first icon="help-buoy" tint="#5E6AD2" title="Help & Support" onPress={() => openPage('help')} />
        </SettingsGroup>

      </SettingsScroll>
      <RideBar />
    </View>
  );
}

/** General: distance units as a segmented control. */
function GeneralPage(): React.JSX.Element {
  const { unitSystem, setUnitSystem } = useSettings();
  return (
    <SettingsGroup title="Measurements" note={UNIT_LABELS[unitSystem].blurb}>
      <SegmentedRow first title="Distance units" options={[['mi', UNIT_LABELS.mi.name], ['km', UNIT_LABELS.km.name]] as const} value={unitSystem} onChange={(unit) => setUnitSystem(unit)} />
    </SettingsGroup>
  );
}

/** Map & navigation: which app navigates, and route options. */
function MapNavigationPage(): React.JSX.Element {
  const { navigationProvider, routeAvoidance, setRouteAvoidance } = useSettings();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const navigationAppLabel = NAVIGATION_PROVIDER_OPTIONS.find((option) => option.id === navigationProvider)?.label ?? '';
  return (
    <>
      <SettingsGroup note={TOLLS_EXEMPTIONS_RELEASED ? 'Choose your navigation provider and configure road charges.' : 'Choose which app opens directions.'}>
        <PlainRow first title="Navigation app" value={navigationAppLabel} onPress={() => navigation.push('SettingsPage', { page: 'navigationApp' })} />
        {TOLLS_EXEMPTIONS_RELEASED ? <PlainRow title="Tolls & exemptions" onPress={() => navigation.push('SettingsPage', { page: 'tollsExemptions' })} /> : null}
      </SettingsGroup>
      <SettingsGroup title="Route options" note={usesInsetSettings
        ? routeAvoidance.ferries
          ? 'Ferry avoidance isn’t supported on iPhone. Turn it off if ferries are acceptable on your route.'
          : 'These preferences apply to in-app route planning, not other navigation apps. Avoid motorways only shows routes we can verify. Avoid tolls prefers alternatives where available. Ferry avoidance isn’t supported on iPhone.'
        : 'Route options apply to routes Rider Comms plans.'}>
        <SwitchRow first title="Avoid motorways" value={routeAvoidance.highways} onValueChange={(highways) => setRouteAvoidance({ ...routeAvoidance, highways })} />
        {!TOLLS_EXEMPTIONS_RELEASED ? <SwitchRow title="Avoid tolls" value={routeAvoidance.tolls} onValueChange={(tolls) => setRouteAvoidance({ ...routeAvoidance, tolls })} /> : null}
        {!usesInsetSettings || routeAvoidance.ferries ? (
          <SwitchRow title="Avoid ferries" value={routeAvoidance.ferries} onValueChange={(ferries) => {
            if (usesInsetSettings && ferries) return;
            setRouteAvoidance({ ...routeAvoidance, ferries });
          }} />
        ) : null}
      </SettingsGroup>
      <SavedPlacesGroup />
    </>
  );
}

/** Dedicated settings page. Recorded exemptions are not yet enforced by routing. */
function TollsExemptionsPage(): React.JSX.Element {
  const { routeAvoidance, setRouteAvoidance, tollExemptions, tollExemptionsLoaded, setTollExemptions } = useSettings();
  return (
    <>
      <SettingsGroup title="Routing" note="Avoid tolls prefers toll-free roads where available. It may still include toll roads when no suitable alternative exists.">
        <SwitchRow first title="Avoid tolls" value={routeAvoidance.tolls} onValueChange={(tolls) => setRouteAvoidance({ ...routeAvoidance, tolls })} />
      </SettingsGroup>
      <SettingsGroup title="My exemptions" note="Only select charges you’ve confirmed you don’t need to pay. These selections are stored on this device, but they don’t yet change routing, prices or legal eligibility.">
        {TOLL_EXEMPTION_OPTIONS.map(({ id, label }, index) => (
          <SwitchRow key={id} first={index === 0} title={label} value={tollExemptions.includes(id)} disabled={!tollExemptionsLoaded}
            onValueChange={(enabled) => setTollExemptions(enabled ? [...tollExemptions, id] : tollExemptions.filter((item) => item !== id))} />
        ))}
      </SettingsGroup>
      <SettingsGroup note="Confirm your eligibility with the charging authority before travelling.">
        <PlainRow first title="Check London charges with TfL" onPress={() => void Linking.openURL('https://tfl.gov.uk/modes/driving/check-your-vehicle/')} />
      </SettingsGroup>
    </>
  );
}

/** Home and Work: set here or from Where to; a tap there starts the route. */
function SavedPlacesGroup(): React.JSX.Element {
  const { riderId } = useAuth();
  const { savedPlaces, savedApplePlaces, savedPostcodes, setSavedPlace } = useSavedPlaces(riderId);
  const searchRef = React.useRef<PlaceSearchHandle>(null);
  const [near, setNear] = React.useState<{ lat: number; lon: number } | null>(null);

  // Search ranks places near the rider; ask for a fix only when they search.
  const locate = React.useCallback(async (prompt: boolean): Promise<void> => {
    try {
      const permission = prompt ? await Location.requestForegroundPermissionsAsync() : await Location.getForegroundPermissionsAsync();
      if (!permission.granted) return;
      const position = await Location.getLastKnownPositionAsync() ?? await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setNear({ lat: position.coords.latitude, lon: position.coords.longitude });
    } catch {
      // Search says location is needed and offers to try again.
    }
  }, []);
  React.useEffect(() => { void locate(false); }, [locate]);

  return (
    <SettingsGroup title="Saved places" note={Platform.OS === 'ios' ? 'Tap Home or Work in Where to on the map. A saved postcode opens search so you can confirm the destination.' : 'Tap Home or Work in Where to on the map and the route starts straight away.'}>
      {SAVED_PLACE_SLOTS.map((slot, index) => {
        const place = savedPlaces[slot];
        const postcode = savedPostcodes[slot];
        return (
          <PlainRow
            key={slot}
            first={index === 0}
            title={SAVED_PLACE_LABELS[slot]}
            value={postcode ?? place?.name ?? (savedApplePlaces[slot] ? 'Saved' : 'Not set')}
            onPress={() => {
              const change = () => searchRef.current?.open({ saveAs: slot, current: place, initialQuery: postcode });
              if (!savedApplePlaces[slot] && !postcode) { change(); return; }
              const label = SAVED_PLACE_LABELS[slot];
              Alert.alert(label, postcode ?? 'Manage this saved place.', [
                { text: `Change ${label}`, onPress: change },
                { text: `Remove ${label}`, style: 'destructive', onPress: () => setSavedPlace(slot, null) },
                { text: 'Cancel', style: 'cancel' },
              ]);
            }}
          />
        );
      })}
      <PlaceSearchBar
        ref={searchRef}
        showBar={false}
        near={near}
        onRequestLocation={() => locate(true)}
        onSelect={() => {}}
        onSave={setSavedPlace}
      />
    </SettingsGroup>
  );
}

/** Voice and sound: whether turn-by-turn directions are spoken. */
function VoiceSoundPage(): React.JSX.Element {
  const { spokenDirections, setSpokenDirections } = useSettings();
  return (
    <>
      <SettingsGroup note="Each route starts with directions spoken or muted. You can still mute or unmute during a ride.">
        <SwitchRow first title="Spoken directions" value={spokenDirections} onValueChange={setSpokenDirections} />
      </SettingsGroup>
      <NearbyRangeSettings />
    </>
  );
}

/** Vehicle details: what the rider rides; Routes shows roads that suit it. */
function VehiclePage(): React.JSX.Element {
  const { riderVehicle, setRiderVehicle } = useSettings();
  if (Platform.OS === 'ios') {
    return (
      <>
        <View style={styles.pageSection}>
          <Text accessibilityRole="header" style={styles.pageSectionTitle}>Your vehicle</Text>
          <View style={[menuChrome.card, styles.vehicleSummary]} testID="settings-selected-vehicle">
            <View style={menuChrome.iconTile}><Ionicons name="options-outline" size={19} color={colors.accentInk} accessible={false} /></View>
            <View style={styles.vehicleSummaryCopy}>
              <Text style={styles.aboutValue}>Selected vehicle</Text>
              <Text style={styles.sheetProfileName}>{riderVehicleLabel(riderVehicle, Platform.OS)}</Text>
            </View>
            <Ionicons name="checkmark-circle" size={21} color={colors.accentInk} accessible={false} />
          </View>
          <Text style={styles.pageSectionNote}>Suggested rides use this choice to show reviewed routes and guides. Always check directions and restrictions suit your vehicle before setting off.</Text>
        </View>
        {IOS_RIDER_VEHICLE_GROUPS.map(({ title, options }) => (
          <SettingsGroup key={title} title={title}>
            {options.map(([vehicle, label], index) => (
              <CheckRow key={vehicle} first={index === 0} title={label} selected={riderVehicle === vehicle} onPress={() => setRiderVehicle(vehicle)} />
            ))}
          </SettingsGroup>
        ))}
      </>
    );
  }
  return (
    <>
      {RIDER_VEHICLE_GROUPS.map((group, groupIndex) => (
        <SettingsGroup
          key={group}
          title={group}
          note={groupIndex === RIDER_VEHICLE_GROUPS.length - 1
            ? 'Routes only shows roads we’ve checked suit what you drive or ride.'
            : undefined}
        >
          {RIDER_VEHICLE_OPTIONS.filter(([, , optionGroup]) => optionGroup === group).map(([vehicle], index) => (
            <CheckRow key={vehicle} first={index === 0} title={riderVehicleLabel(vehicle)} selected={riderVehicle === vehicle} onPress={() => setRiderVehicle(vehicle)} />
          ))}
        </SettingsGroup>
      ))}
    </>
  );
}

/** Privacy: Nearby visibility and blocked riders. */
function PrivacyPage(): React.JSX.Element {
  const { shareLocation, setShareLocation } = useSettings();
  const { client } = useAuth();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  // Blocked riders shows how many; refreshed whenever this page comes back
  // into view (an unblock on its page changes it).
  const [blockedCount, setBlockedCount] = React.useState<number | null>(null);
  const [blockedState, setBlockedState] = React.useState<'loading' | 'ready' | 'unavailable'>('loading');
  useFocusEffect(React.useCallback(() => {
    let active = true;
    setBlockedState('loading');
    setBlockedCount(null);
    client.getBlockedRiders().then(({ blocked }) => {
      if (active) { setBlockedCount(blocked.length); setBlockedState('ready'); }
    }).catch(() => { if (active) setBlockedState('unavailable'); });
    return () => { active = false; };
  }, [client]));
  return (
    <>
      <SettingsGroup title="Location sharing" note="This is your Nearby visibility preference. It does not put you live by itself. Nearby riders see your location while you’re live. Group-ride sharing is chosen separately inside each ride.">
        <SwitchRow first title="Nearby rider visibility" value={shareLocation} onValueChange={setShareLocation} />
      </SettingsGroup>
      <SettingsGroup title="Rider interactions" note={blockedState === 'unavailable'
        ? 'Couldn’t refresh the blocked-rider count. Open Blocked riders to try again.'
        : 'Blocking hides each other in Nearby and prevents messages and friend requests.'}>
        <PlainRow first title="Blocked riders" value={blockedState === 'loading' ? 'Loading…'
          : blockedState === 'unavailable' ? 'Unavailable' : blockedCount === null ? undefined : String(blockedCount)}
          onPress={() => navigation.push('SettingsPage', { page: 'blockedRiders' })} />
      </SettingsGroup>
    </>
  );
}

// The same rider can leave Account and reopen it while cleanup is pending.
const SIGN_OUT_PUSH_GRACE_MS = 2_000;
const pendingSignOuts = new Map<string, Promise<void>>();

/** Account and login: email, devices, then sign out, reset and delete. */
function AccountPage(): React.JSX.Element {
  const { resetAll } = useSettings();
  const { logOut, emailVerified, deleteAccount, client, riderId } = useAuth();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [subscriptionLinkFailed, setSubscriptionLinkFailed] = React.useState(false);
  const [signingOut, setSigningOut] = React.useState(() => pendingSignOuts.has(riderId));
  const signOutConfirmation = React.useRef(false);
  React.useEffect(() => {
    const pending = pendingSignOuts.get(riderId);
    setSigningOut(Boolean(pending));
    if (!pending) return;
    let current = true;
    void pending.then(() => { if (current) setSigningOut(false); });
    return () => { current = false; };
  }, [riderId]);

  function confirmReset() {
    Alert.alert(
      'Reset Rider Comms settings?',
      'This resets your Rider Comms profile and synced preferences to their defaults, and clears this device’s saved navigation preferences.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Reset settings', style: 'destructive', onPress: () => resetAll() },
      ]
    );
  }

  const { startSensitiveAction, renderConfirmation } = useAccountConfirmation(client, deleteAccount);

  function confirmExportAccount() {
    Alert.alert(
      'Download your account data?',
      'The export includes private account information. Your device may offer other apps to open or save the file. Store your copy securely.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Continue', onPress: () => startSensitiveAction('export') },
      ]
    );
  }

  function confirmDeleteAccount() {
    setSubscriptionLinkFailed(false);
    const ios = Platform.OS === 'ios';
    const billingNote = ios
      ? 'Deleting your account doesn’t cancel App Store billing. If you have an active subscription, cancel it in the App Store to avoid future charges. You can still delete your account now.'
      : 'Deleting your account doesn’t cancel store billing. If you have an active subscription, cancel it in your subscription settings to avoid future charges. You can still delete your account now.';
    Alert.alert(
      'Delete account?',
      `This permanently deletes your Rider Comms account. Safety reports are kept until closed, then for two years. Moderation decisions are kept for two years. See the Privacy Policy for details.\n\n${billingNote}`,
      [
        { text: 'Cancel', style: 'cancel' },
        ...(ios ? [{
          text: 'Manage App Store subscriptions',
          onPress: () => {
            void Linking.openURL('https://apps.apple.com/account/subscriptions/').catch(() => {
              setSubscriptionLinkFailed(true);
            });
          },
        }] : []),
        { text: 'Continue', style: 'destructive', onPress: () => {
          startSensitiveAction('delete');
        } },
      ]
    );
  }

  function confirmLogOut() {
    if (signOutConfirmation.current || pendingSignOuts.has(riderId)) return;
    signOutConfirmation.current = true;
    Alert.alert(
      'Sign out?',
      'You’ll need to sign in again to use your account on this device.',
      [
        { text: 'Cancel', style: 'cancel', onPress: () => { signOutConfirmation.current = false; } },
        { text: 'Sign out', style: 'destructive', onPress: () => {
          if (!signOutConfirmation.current || pendingSignOuts.has(riderId)) return;
          signOutConfirmation.current = false;
          setSigningOut(true);
          // Remove this device's push registration while the session can
          // still authorise it. Auth handles local sign-out even offline.
          const pending = Promise.resolve()
            .then(() => withNativeDeadline(disablePush(client, riderId), SIGN_OUT_PUSH_GRACE_MS))
            .catch(() => undefined)
            .then(() => logOut())
            .catch(() => Alert.alert('Signed out on this device', 'You’re signed out here. If this phone still shows in Signed-in devices on another phone, sign it out there.'))
            .finally(() => {
              pendingSignOuts.delete(riderId);
              setSigningOut(false);
            });
          pendingSignOuts.set(riderId, pending);
        } },
      ]
    );
  }

  return (
    <>
      <SettingsGroup title="Profile">
        <PlainRow first title="Edit profile" onPress={() => navigation.push('SettingsPage', { page: 'editProfile' })} />
      </SettingsGroup>
      <SettingsGroup title="Login info">
        <PlainRow first title="Email" value={emailVerified ? 'Verified' : 'Not verified'} onPress={() => navigation.push('SettingsPage', { page: 'email' })} />
        <PlainRow title="Signed-in devices" testID="settings-open-devices" onPress={() => navigation.push('SettingsPage', { page: 'devices' })} />
        {Platform.OS === 'ios' && <>
          <ConnectAppleSettings client={client} />
          <RiderPasskeySettings client={client} />
        </>}
      </SettingsGroup>
      {subscriptionLinkFailed && (
        <RiderStatusBanner tone="error"
          message="Couldn’t open App Store subscriptions. Open Settings, tap your name, then Subscriptions. You can still delete your Rider Comms account here."
          action={{ text: 'Dismiss', label: 'Dismiss App Store message', onPress: () => setSubscriptionLinkFailed(false) }} />
      )}
      <SettingsGroup title="Account data" note="Your export may contain private information. Keep it secure.">
        <PlainRow first title="Download my data" chevron={false} onPress={confirmExportAccount} />
      </SettingsGroup>
      <SettingsGroup title="This device" note="Sign out of this device without deleting your account.">
        <PlainRow first title={signingOut ? 'Signing out…' : 'Sign out'} busy={signingOut} chevron={false} onPress={confirmLogOut} />
      </SettingsGroup>
      <SettingsGroup title="Advanced" note="Account deletion is permanent. See the Privacy Policy for details on what may be retained.">
        <PlainRow first title="Reset settings" danger chevron={false} onPress={confirmReset} />
        <PlainRow title="Delete account" danger chevron={false} onPress={confirmDeleteAccount} />
      </SettingsGroup>
      {renderConfirmation()}
    </>
  );
}

const VISIBILITY_LABELS: Record<SocialVisibility, string> = { public: 'Everyone', friends: 'Friends only', private: 'Only me' };

/** A read-only preview of your rider profile. Editing lives in Settings. */
function MyProfilePage(): React.JSX.Element {
  const { avatarId, displayName, handle, zoneTier, instagramUsername, instagramVisibility, tiktokUsername, tiktokVisibility, bio } = useSettings();
  const socialValue = (username: string, visibility: SocialVisibility) => `@${username} · ${VISIBILITY_LABELS[visibility]}`;
  return (
    <>
      <View style={[styles.myProfileHero, usesInsetSettings && menuChrome.card]} accessibilityLabel="Your rider profile">
        <View style={styles.myProfileIdentity}>
          <RiderAvatar avatarId={avatarId} size={88} />
          <View style={styles.myProfileIdentityCopy}>
            <Text numberOfLines={2} style={styles.myProfileName}>{displayName}</Text>
            <Text numberOfLines={1} style={styles.myProfileHandle}>{handle}</Text>
            <Text style={styles.myProfilePlan}>{PLAN_INFO[zoneTier].name} plan</Text>
          </View>
        </View>
        {bio ? <Text testID="my-profile-bio" style={styles.myProfileBio}>{bio}</Text> : null}
      </View>
      {(instagramUsername || tiktokUsername) ? (
        <SettingsGroup title="Connected profiles" note="Your connected profiles are shown only to the people you choose.">
          {instagramUsername ? <InfoRow first title={`Instagram · ${socialValue(instagramUsername, instagramVisibility)}`} /> : null}
          {tiktokUsername ? <InfoRow first={!instagramUsername} title={`TikTok · ${socialValue(tiktokUsername, tiktokVisibility)}`} /> : null}
        </SettingsGroup>
      ) : null}
    </>
  );
}

/**
 * Edit profile: avatar, name, handle and connected profiles. Fields are drafts
 * until Save (the avatar applies as soon as it's picked);
 * Save sends only what changed, then returns to Account and login.
 */
function EditProfilePage(): React.JSX.Element {
  const {
    avatarId, setAvatarId, displayName, setDisplayName, handle, setHandle,
    instagramUsername, setInstagramUsername, instagramVisibility, setInstagramVisibility,
    tiktokUsername, setTiktokUsername, tiktokVisibility, setTiktokVisibility,
    bio, setBio, saving, profileError, handleChangeAvailableAt,
  } = useSettings();
  const navigation = useNavigation();
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [nameDraft, setNameDraft] = React.useState(displayName);
  const [handleDraft, setHandleDraft] = React.useState(handle);
  const handleLocked = typeof handleChangeAvailableAt === 'number' && handleChangeAvailableAt > Date.now();
  const [bioDraft, setBioDraft] = React.useState(bio);
  const [instagramDraft, setInstagramDraft] = React.useState<string | null>(null);
  const [tiktokDraft, setTiktokDraft] = React.useState<string | null>(null);
  const [instagramVisibilityDraft, setInstagramVisibilityDraft] = React.useState<SocialVisibility | null>(null);
  const [tiktokVisibilityDraft, setTiktokVisibilityDraft] = React.useState<SocialVisibility | null>(null);
  const [profileDraftError, setProfileDraftError] = React.useState<string | null>(null);
  const [instagramError, setInstagramError] = React.useState<string | null>(null);
  const [tiktokError, setTiktokError] = React.useState<string | null>(null);
  const [submitted, setSubmitted] = React.useState(false);
  const submitInFlight = React.useRef(false);

  // Once the queued saves finish, go back to Account and login unless one failed
  // (the error then shows here and the rider can try again).
  React.useEffect(() => {
    if (!submitted || saving) return;
    submitInFlight.current = false;
    setSubmitted(false);
    if (!profileError) navigation.goBack();
  }, [navigation, profileError, saving, submitted]);

  const name = nameDraft.trim();
  const rawHandle = handleDraft.trim();
  const nextHandle = handleLocked ? handle : rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`;
  const instagram = instagramUsername && instagramDraft !== null ? normalizeSocialUsername(instagramDraft) : null;
  const tiktok = tiktokUsername && tiktokDraft !== null ? normalizeSocialUsername(tiktokDraft) : null;
  const hasChanges = name !== displayName || nextHandle !== handle || bioDraft.trim() !== bio
    || Boolean(instagram && (instagram.error || instagram.value !== instagramUsername))
    || Boolean(tiktok && (tiktok.error || tiktok.value !== tiktokUsername))
    || Boolean(instagramUsername && instagramVisibilityDraft !== null && instagramVisibilityDraft !== instagramVisibility)
    || Boolean(tiktokUsername && tiktokVisibilityDraft !== null && tiktokVisibilityDraft !== tiktokVisibility);
  const formBusy = Boolean(saving || submitted);
  const saveDisabled = formBusy || !hasChanges;

  function save() {
    if (saveDisabled || submitInFlight.current) return;
    setInstagramError(instagram?.error ?? null);
    setTiktokError(tiktok?.error ?? null);
    if (!name) {
      setProfileDraftError('Add a display name.');
      return;
    }
    if (nextHandle !== handle && !/^@[a-z0-9_]{3,24}$/i.test(nextHandle)) {
      setProfileDraftError('Use 3–24 letters, numbers or underscores for your handle.');
      return;
    }
    setProfileDraftError(null);
    if (instagram?.error || tiktok?.error) return;

    submitInFlight.current = true;
    Keyboard.dismiss();
    let changed = false;
    if (name !== displayName) { setDisplayName(name); changed = true; }
    if (nextHandle !== handle) { setHandle(nextHandle); changed = true; }
    if (bioDraft.trim() !== bio) { setBio(bioDraft); changed = true; }
    if (instagram && instagram.value !== instagramUsername) { setInstagramUsername(instagram.value); changed = true; }
    if (instagramUsername && instagramVisibilityDraft !== null && instagramVisibilityDraft !== instagramVisibility) { setInstagramVisibility(instagramVisibilityDraft); changed = true; }
    if (tiktok && tiktok.value !== tiktokUsername) { setTiktokUsername(tiktok.value); changed = true; }
    if (tiktokUsername && tiktokVisibilityDraft !== null && tiktokVisibilityDraft !== tiktokVisibility) { setTiktokVisibility(tiktokVisibilityDraft); changed = true; }
    if (changed) setSubmitted(true);
    else { submitInFlight.current = false; navigation.goBack(); }
  }

  const saveError = profileDraftError ?? profileError;
  return (
    <>
      <PageSection title="Profile preview" note="Avatar changes save when selected. Use Save changes for the other profile details.">
        <View testID="edit-profile-preview" style={styles.profilePreview}>
          <RiderProfileIdentity
            avatarId={avatarId}
            displayName={name || 'Rider name'}
            handle={rawHandle || handleLocked ? nextHandle : handle}
            bio={bioDraft.trim()}
            action={(
              <Pressable
                style={({ pressed }) => [menuChrome.headerControl, pressed && pressedFeedback]}
                onPress={() => setPickerOpen(true)}
                accessibilityRole="button"
                accessibilityLabel="Change profile avatar"
                disabled={formBusy}
                accessibilityState={{ disabled: formBusy }}
                accessibilityHint="Opens the avatar picker"
              >
                <RiderActionGlyph action="edit" />
              </Pressable>
            )}
          />
        </View>
      </PageSection>

      <PageSection title="Profile details">
        <View style={styles.profileFields}>
          <Text style={styles.fieldLabel}>Display name</Text>
          <TextInput accessibilityLabel="Rider name" accessibilityState={{ disabled: formBusy }} editable={!formBusy} style={[styles.sheetInput, formBusy && styles.formInputDisabled]} value={nameDraft} onChangeText={(value) => { setNameDraft(value); setProfileDraftError(null); }} maxLength={50} returnKeyType="done" placeholder="Rider name" placeholderTextColor={colors.textMuted} />
          <Text style={styles.fieldLabel}>Rider handle</Text>
          <TextInput accessibilityLabel="Rider handle" accessibilityState={{ disabled: handleLocked || formBusy }} editable={!handleLocked && !formBusy} style={[styles.sheetInput, (handleLocked || formBusy) && styles.formInputDisabled]} value={handleLocked ? handle : handleDraft} onChangeText={(value) => { setHandleDraft(value); setProfileDraftError(null); }} maxLength={25} autoCapitalize="none" autoCorrect={false} returnKeyType="done" placeholder="@handle" placeholderTextColor={colors.textMuted} />
          <Text style={styles.fieldHint}>{handleLocked
            ? `You can change this again on ${new Date(handleChangeAvailableAt!).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}.`
            : 'Your public @handle can change once every 30 days.'}</Text>
          <Text style={styles.fieldLabel}>Bio</Text>
          <TextInput accessibilityLabel="Bio" accessibilityState={{ disabled: formBusy }} editable={!formBusy} style={[styles.sheetInput, styles.bioInput, formBusy && styles.formInputDisabled]} value={bioDraft} onChangeText={setBioDraft} maxLength={MAX_PROFILE_BIO_LENGTH} multiline textAlignVertical="top" placeholder="What do you ride?" placeholderTextColor={colors.textMuted} />
          <View style={styles.bioHints}>
            <Text style={[styles.fieldHint, styles.bioHint]}>Shown on your Rider Comms profile.</Text>
            <Text style={[styles.fieldHint, styles.bioCount]}>{bioDraft.length}/{MAX_PROFILE_BIO_LENGTH}</Text>
          </View>
        </View>
      </PageSection>

      {(instagramUsername || tiktokUsername) ? (
        <PageSection title="Connected profiles" note="Choose who can see each one on your Rider Comms profile.">
          {instagramUsername ? <SocialField label="Instagram" icon="logo-instagram" draft={instagramDraft ?? instagramUsername} error={instagramError} visibility={instagramVisibilityDraft ?? instagramVisibility} disabled={formBusy} onDraft={(value) => { setInstagramDraft(value); setInstagramError(null); }} onVisibility={setInstagramVisibilityDraft}/> : null}
          {tiktokUsername ? <SocialField label="TikTok" icon="logo-tiktok" draft={tiktokDraft ?? tiktokUsername} error={tiktokError} visibility={tiktokVisibilityDraft ?? tiktokVisibility} disabled={formBusy} onDraft={(value) => { setTiktokDraft(value); setTiktokError(null); }} onVisibility={setTiktokVisibilityDraft}/> : null}
        </PageSection>
      ) : null}

      {(formBusy || saveError) ? (
        <View style={styles.sheetSaveStatus} accessibilityLiveRegion="polite" testID="profile-save-status">
          {formBusy ? <View style={styles.profileSavingRow}>
            <ActivityIndicator color={colors.accentInk} size="small" />
            <Text style={styles.profileSavingText}>Saving profile…</Text>
          </View> : null}
          {!formBusy && saveError ? <RiderStatusBanner tone="error" message={saveError} /> : null}
        </View>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: saveDisabled, busy: formBusy }}
        disabled={saveDisabled}
        style={({ pressed }) => [
          styles.myProfileEdit,
          saveDisabled ? styles.myProfileEditSaving : pressed && styles.myProfileEditPressed,
        ]}
        onPress={save}
        testID="save-profile"
      >
        <Text style={[styles.myProfileEditText, saveDisabled && styles.myProfileEditSavingText]}>{formBusy ? 'Saving…' : 'Save changes'}</Text>
      </Pressable>

      <AvatarPickerModal visible={pickerOpen} currentId={avatarId} onSelect={setAvatarId} onClose={() => setPickerOpen(false)} />
    </>
  );
}

/** Email: verification status, and a new verification email if needed. */
function EmailPage(): React.JSX.Element {
  const { emailVerified, client } = useAuth();
  const [verificationConfirmed, setVerificationConfirmed] = React.useState(emailVerified);
  const [verificationSending, setVerificationSending] = React.useState(false);
  const [verificationNotice, setVerificationNotice] = React.useState<{ tone: RiderStatusTone; message: string } | null>(null);
  const verificationInFlight = React.useRef(false);
  function notifyVerification(tone: RiderStatusTone, title: string, message: string) {
    if (Platform.OS === 'ios') setVerificationNotice({ tone, message });
    else Alert.alert(title, message);
  }
  React.useEffect(() => { setVerificationConfirmed(emailVerified); }, [emailVerified]);

  async function resendVerificationEmail() {
    if (verificationInFlight.current) return;
    verificationInFlight.current = true;
    setVerificationSending(true);
    setVerificationNotice(null);
    try {
      const identity = await client.getMe();
      if (identity.emailVerified) {
        setVerificationConfirmed(true);
        notifyVerification('positive', 'Email verified', 'Your Rider Comms email is already verified. Nearby Voice also needs the required permissions and a working connection.');
        return;
      }
      const result = await client.resendVerification();
      notifyVerification(
        result.sent ? 'positive' : 'error',
        result.sent ? 'Verification email sent' : 'Verification email unavailable',
        result.sent
          ? 'Open the new verification link when it reaches your inbox, then return to Rider Comms.'
          : 'The verification email couldn’t be sent right now. Try again later. Nearby Voice needs a verified email.',
      );
    } catch {
      notifyVerification('error', 'Couldn’t resend verification', 'Check your connection, wait a moment if you’ve just asked for another email, and try again.');
    } finally {
      verificationInFlight.current = false;
      setVerificationSending(false);
    }
  }

  return (
    <>
      <PageSection>
        <View style={styles.emailStatusCopy} testID="email-status-copy">
          <View style={styles.emailStatusHeading}>
            <View style={menuChrome.iconTile}>
              <Ionicons name={verificationConfirmed ? 'checkmark-circle-outline' : 'mail-outline'} size={22}
                color={verificationConfirmed ? colors.success : colors.warning} accessible={false} />
            </View>
            <Text accessibilityRole="header" style={styles.emailStatusTitle}>{verificationConfirmed ? 'Email verified' : 'Email not verified yet'}</Text>
          </View>
          <Text style={styles.emailStatusDetail}>{verificationConfirmed
            ? 'Email verification is complete. Nearby Voice also needs the required permissions and a working connection.'
            : 'Nearby Voice needs a verified email. Check your inbox and spam folder for the link, or send a new one.'}</Text>
        </View>
        {!verificationConfirmed ? (
          <Pressable
            disabled={verificationSending}
            style={[styles.sheetSecondaryAction, verificationSending && styles.sheetActionDisabled]}
            onPress={() => void resendVerificationEmail()}
            accessibilityRole="button"
            accessibilityLabel="Resend verification email"
            accessibilityState={{ disabled: verificationSending, busy: verificationSending }}
          >
            {Platform.OS === 'ios' && (verificationSending || verificationNotice) && (
              <RiderActionGlow tone={verificationSending ? 'warning' : verificationNotice?.tone ?? 'warning'} testID="verification-email-glow" />
            )}
            <Text style={[styles.sheetSecondaryActionText, verificationSending && styles.myProfileEditSavingText]}>{verificationSending ? 'Sending…' : 'Resend verification email'}</Text>
          </Pressable>
        ) : null}
        {verificationNotice && <RiderStatusBanner tone={verificationNotice.tone} message={verificationNotice.message}
          action={{ text: 'Dismiss', label: 'Dismiss verification message', onPress: () => setVerificationNotice(null) }} />}
      </PageSection>

    </>
  );
}

function sessionTime(value: unknown): number {
  if (typeof value !== 'string' && typeof value !== 'number') return -Infinity;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : -Infinity;
}

function formattedSessionTime(value: string): string | null {
  if (!Number.isFinite(sessionTime(value))) return null;
  return new Date(value).toLocaleString(undefined, {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

/** Signed-in devices: every session on the account, and sign-out. */
function DevicesPage(): React.JSX.Element {
  const { client, riderId } = useAuth();
  return <SignedInSessions key={riderId} client={client} />;
}

function SignedInSessions({ client }: { client: ReturnType<typeof useAuth>['client'] }): React.JSX.Element {
  // A replaced auth client can change which session is current, even for the
  // same rider. Do not let an old request repaint or alter the new list.
  const scope = React.useMemo(() => ({ client }), [client]);
  const activeScope = React.useRef<{ scope: typeof scope } | null>(null);
  const { width, fontScale } = useWindowDimensions();
  const stackDevices = width < 380 || fontScale > 1.25;
  const [sessions, setSessions] = React.useState<AccountSessionSummary[]>([]);
  const [sessionsError, setSessionsError] = React.useState<string | null>(null);
  const [failedRevokeId, setFailedRevokeId] = React.useState<string | null>(null);
  const [sessionsLoading, setSessionsLoading] = React.useState(true);
  const [revokingIds, setRevokingIds] = React.useState<ReadonlySet<string>>(() => new Set());
  const pendingRevocations = React.useRef(new Set<string>());
  const loadingSessions = React.useRef(false);
  const sessionList = React.useRef<AccountSessionSummary[]>([]);

  React.useLayoutEffect(() => {
    const lease = { scope };
    activeScope.current = lease;
    loadingSessions.current = false;
    pendingRevocations.current.clear();
    sessionList.current = [];
    setSessions([]);
    setSessionsLoading(true);
    setSessionsError(null);
    setFailedRevokeId(null);
    setRevokingIds(new Set());
    return () => {
      if (activeScope.current === lease) activeScope.current = null;
    };
  }, [scope]);

  const loadSessions = React.useCallback(async () => {
    const lease = activeScope.current;
    if (lease?.scope !== scope || loadingSessions.current || pendingRevocations.current.size) return;
    loadingSessions.current = true;
    setSessionsLoading(true);
    setSessionsError(null);
    setFailedRevokeId(null);
    try {
      const result = await client.getSessions();
      if (activeScope.current !== lease) return;
      sessionList.current = result.sessions;
      setSessions(result.sessions);
    } catch {
      if (activeScope.current === lease) setSessionsError('Couldn’t load signed-in devices. Check your connection and try again.');
    } finally {
      if (activeScope.current === lease) {
        loadingSessions.current = false;
        setSessionsLoading(false);
      }
    }
  }, [client, scope]);

  React.useEffect(() => { void loadSessions(); }, [loadSessions]);

  async function revokeSession(id: string) {
    const lease = activeScope.current;
    if (lease?.scope !== scope || loadingSessions.current || pendingRevocations.current.has(id)
      || !sessionList.current.some((session) => session.id === id && !session.current)) return;
    pendingRevocations.current.add(id);
    setFailedRevokeId((current) => current === id ? null : current);
    setRevokingIds(new Set(pendingRevocations.current));
    try {
      await client.revokeSession(id);
      if (activeScope.current !== lease) return;
      const remaining = sessionList.current.filter((session) => session.id !== id);
      sessionList.current = remaining;
      setSessions(remaining);
    } catch {
      if (activeScope.current !== lease) return;
      if (Platform.OS === 'ios') setFailedRevokeId(id);
      else Alert.alert('Couldn’t sign out that device', 'Check your connection and try again.');
    } finally {
      if (activeScope.current === lease) {
        pendingRevocations.current.delete(id);
        setRevokingIds(new Set(pendingRevocations.current));
      }
    }
  }

  // Session IDs, not device names, identify sessions. Stable server order
  // breaks equal last-active times; unknown times sort after known ones.
  const orderedSessions = sessions.map((session, index) => ({ session, index }))
    .sort((a, b) => Number(b.session.current) - Number(a.session.current)
      || sessionTime(b.session.lastSeenAt) - sessionTime(a.session.lastSeenAt)
      || a.index - b.index)
    .map(({ session }) => session);

  return (
    <>
      <PageSection title="Your sessions" note="Each entry is a separate sign-in. Sign out any device you don’t recognise.">
        {failedRevokeId !== null ? (
          <RiderStatusBanner tone="error" message="Couldn’t sign out that device. Check your connection and try again."
            action={{ text: 'Dismiss', label: 'Dismiss device sign-out message', onPress: () => setFailedRevokeId(null) }} />
        ) : null}
        {orderedSessions.map((session) => {
          const lastActive = formattedSessionTime(session.lastSeenAt);
          const signedInAt = formattedSessionTime(session.createdAt);
          const revoking = revokingIds.has(session.id);
          const actionDisabled = sessionsLoading || revoking;
          return (
            <View key={session.id} testID="signed-in-device-row" style={[styles.sessionRow, stackDevices && styles.sessionRowStack]}>
              <View style={[styles.sessionIdentity, stackDevices && styles.sessionIdentityStack]}>
                <View style={menuChrome.iconTile}>
                  <Ionicons name="phone-portrait-outline" size={20} color={colors.accentInk} accessible={false} />
                </View>
                <View style={styles.sessionInfo}>
                  <Text style={styles.sessionName}>{session.deviceName}</Text>
                  <Text style={styles.aboutValue}>{session.current ? 'This device' : lastActive ? `Last active ${lastActive}` : 'Last active time unavailable'}</Text>
                  {!session.current && signedInAt ? <Text style={styles.aboutValue}>Signed in {signedInAt}</Text> : null}
                </View>
              </View>
              {session.current ? (
                <View style={styles.sessionCurrentBadge}>
                  <Text style={styles.sessionCurrentText}>Current</Text>
                </View>
              ) : (
                <Pressable accessibilityRole="button" accessibilityLabel={`Sign out ${session.deviceName}, last active ${lastActive ?? 'time unavailable'}`}
                  accessibilityHint={signedInAt ? `Session signed in ${signedInAt}` : undefined}
                  disabled={actionDisabled} accessibilityState={{ disabled: actionDisabled, busy: revoking }}
                  onPress={() => void revokeSession(session.id)}
                  style={({ pressed }) => [styles.sessionRevoke, stackDevices && styles.sessionRevokeStack,
                    actionDisabled && styles.sessionRevokeDisabled, pressed && pressedFeedback]}>
                  {failedRevokeId === session.id && <RiderActionGlow tone="error" testID="device-revoke-error-glow" />}
                  <Text style={[styles.sessionRevokeText, actionDisabled && styles.sessionRevokeTextDisabled]}>{revoking ? 'Signing out…' : 'Sign out'}</Text>
                </Pressable>
              )}
            </View>
          );
        })}
        {sessionsLoading && sessions.length === 0 ? (
          <View style={styles.sessionLoading} accessibilityLiveRegion="polite">
            <ActivityIndicator color={colors.accentInk} size="small" />
            <Text style={styles.sessionEmpty}>Loading signed-in devices…</Text>
          </View>
        ) : null}
        {!sessionsLoading && sessions.length === 0 && !sessionsError ? <Text style={styles.sessionEmpty}>No signed-in devices to show.</Text> : null}
        {sessionsError ? <View style={styles.sessionErrorWrap}>
          <RiderStatusBanner tone="error" message={sessionsError} />
          {sessions.length > 0 ? <Text style={styles.aboutValue}>Showing the last loaded list. Refresh to check again.</Text> : null}
        </View> : null}
        <Pressable accessibilityRole="button" disabled={sessionsLoading || revokingIds.size > 0}
          accessibilityState={{ disabled: sessionsLoading || revokingIds.size > 0, busy: sessionsLoading }}
          style={[styles.sheetSecondaryAction, (sessionsLoading || revokingIds.size > 0) && styles.sheetActionDisabled]}
          onPress={() => void loadSessions()}>
          <Text style={[styles.sheetSecondaryActionText, (sessionsLoading || revokingIds.size > 0) && styles.myProfileEditSavingText]}>{sessionsLoading ? 'Refreshing…' : 'Refresh devices'}</Text>
        </Pressable>
      </PageSection>

    </>
  );
}

function BlockedRidersPage(): React.JSX.Element {
  const { client } = useAuth();
  return (
    <PageSection note="Blocking hides each other in Nearby and prevents messages and friend requests.">
      <BlockedRidersList client={client} />
    </PageSection>
  );
}

function NavigationAppPage(): React.JSX.Element {
  const { navigationProvider, setNavigationProvider } = useSettings();
  return (
    <View style={styles.pageSection}>
      <View accessibilityRole="radiogroup" style={styles.settingsSheetSection}>
        {navigationOptionsForPlatform(Platform.OS).map((option) => <NavigationProviderRow key={option.id} provider={option.id} selected={navigationProvider === option.id} onSelect={() => setNavigationProvider(option.id)} />)}
      </View>
      <Text style={styles.pageSectionNote}>Rider Comms keeps directions here. Choosing another app opens the destination there.</Text>
    </View>
  );
}

function DistanceUnitsPage(): React.JSX.Element {
  const { unitSystem, setUnitSystem, loaded } = useSettings();
  return (
    <View style={styles.pageSection}>
      <View accessibilityRole="radiogroup" style={styles.settingsSheetSection}>
        {loaded ? UNIT_ORDER.map((unit) => <UnitRow key={unit} unit={unit} selected={unitSystem === unit} onSelect={() => setUnitSystem(unit)} />) : <ActivityIndicator style={styles.sheetLoader} color={colors.accentInk} />}
      </View>
    </View>
  );
}

// Help & Support contains platform-specific setup steps.
export const HELP_FAQ: ReadonlyArray<readonly [string, string]> = [
  ['Someone is bothering me', 'Report and block them from their profile, a chat, the ride roster, a friend request or the Nearby Voice rider list. Reports are reviewed within 24 hours.'],
  ['I can’t sign in', 'Use Forgot password? on the sign-in screen. We’ll email a reset link to the address on your account.'],
  ['I didn’t get the verification email', 'Check your spam folder, then open Settings → Account and login → Email and send a new one.'],
  ['I’m not getting notifications', 'Open Settings → Notifications and turn on Notifications on this device, then check Rider Comms is allowed to send notifications in your phone’s settings.'],
  ['Voice isn’t connecting', 'Check that Rider Comms can use your microphone and that you have a data connection. Your map and ride keep working while voice reconnects.'],
  ['I can’t see my location on the map', usesInsetSettings ? 'Allow location access in iPhone Settings, then tap Centre on my location on the map. If the position is still inaccurate, try somewhere with a clearer view of the sky.' : 'Check that location access is allowed for Rider Comms in your device settings. Then tap Re-centre on the map. If the position is still missing or inaccurate, try again somewhere with a clearer view of the sky.'],
  ['Other riders can’t see my location', usesInsetSettings ? 'Location sharing is off until you turn it on. Start navigation before joining Nearby Voice, or use Share my location in a group ride. Allow location access in iPhone Settings.' : 'Location sharing is off until you turn it on. Tap Go live for Nearby, or use the location switch in a group ride. Check that location access is allowed for Rider Comms.'],
  ['How do I delete my account?', 'Menu → Settings → Account and login → Advanced → Delete account. It permanently deletes your account, profile, messages, friendships and rides straight away. Safety reports are kept until closed, then for two years. Moderation decisions are kept for two years. Encrypted backups expire within 30 days.'],
];

const helpSettingShortcuts: Partial<Record<string, { label: string; page: SettingsPageKey }>> = {
  'I didn’t get the verification email': { label: 'Open email settings', page: 'email' },
  'I’m not getting notifications': { label: 'Open notification settings', page: 'notifications' },
};

function FaqItem({ question, answer, last, onOpenSetting }: {
  question: string; answer: string; last: boolean; onOpenSetting: (page: SettingsPageKey) => void;
}): React.JSX.Element {
  const [open, setOpen] = React.useState(false);
  const shortcut = helpSettingShortcuts[question];
  return (
    <View style={[styles.faqItem, last && styles.settingRowLast]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={question}
        onPress={() => setOpen((value) => !value)}
        style={({ pressed }) => [styles.faqQuestion, pressed && styles.settingRowPressed]}
      >
        <Text style={[styles.settingRowTitle, styles.faqQuestionText]}>{question}</Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={15} color={colors.textMuted} />
      </Pressable>
      {open ? <>
        <Text style={styles.faqAnswer}>{answer}</Text>
        {shortcut ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => onOpenSetting(shortcut.page)}
            style={({ pressed }) => [styles.faqShortcut, pressed && styles.settingRowPressed]}
          >
            <Text style={styles.faqShortcutText}>{shortcut.label}</Text>
          </Pressable>
        ) : null}
      </> : null}
    </View>
  );
}

function HelpPage(): React.JSX.Element {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  return (
    <>
      <View style={styles.pageSection}>
        <ContactSupportButton label="Contact support" />
        <View style={styles.helpEmergency}><Ionicons name="warning-outline" size={18} color={colors.warning} /><Text style={styles.helpEmergencyText}>In danger or hurt? Call the emergency services first. We can’t send help to you.</Text></View>
        <Text style={styles.pageSectionNote}>For account help, use the contact details on the BTS Labs support page. Safety reports made in the app are reviewed within 24 hours.</Text>
      </View>
      <SettingsSection title="Common questions">
        {HELP_FAQ.map(([question, answer], index) => <FaqItem key={question} question={question} answer={answer} last={index === HELP_FAQ.length - 1} onOpenSetting={(page) => navigation.push('SettingsPage', { page })} />)}
      </SettingsSection>
      <PageSection title="Riding safely">
        <View style={styles.safetyRow}><Ionicons name="speedometer-outline" size={21} color={colors.accentInk} /><View style={styles.safetyCopyWrap}><Text style={styles.safetyTitle}>Set up while stationary</Text><Text style={styles.safetyCopy}>Complete profile, route and group controls before moving.</Text></View></View>
        <View style={styles.safetyRow}><Ionicons name="location-outline" size={21} color={colors.accentInk} /><View style={styles.safetyCopyWrap}><Text style={styles.safetyTitle}>Control your location</Text><Text style={styles.safetyCopy}>Stop sharing on Nearby or in a group ride at any time.</Text></View></View>
      </PageSection>
      <SettingsSection title="Legal">
        <SettingsRow icon="lock-closed-outline" title="Privacy Policy" onPress={() => void openPublicLegalLink('privacy')} />
        <SettingsRow icon="document-text-outline" title="Terms of Service" onPress={() => void openPublicLegalLink('terms')} />
        <SettingsRow icon="people-outline" title="Community Guidelines" last onPress={() => void openPublicLegalLink('guidelines')} />
      </SettingsSection>
      <AboutPage title="App Information" />
    </>
  );
}

type SettingsPageProps = NativeStackScreenProps<RootStackParamList, 'SettingsPage'>;

/** One full page per Settings option, everything for it shown directly. */
export function SettingsPageScreen({ route }: SettingsPageProps): React.JSX.Element {
  const { page } = route.params;
  // Guard direct/internal navigation as well as the entry row until launch.
  if (page === 'tollsExemptions' && !TOLLS_EXEMPTIONS_RELEASED) {
    return <SettingsPageLayout title="Map & navigation" page="mapNavigation"><MapNavigationPage /></SettingsPageLayout>;
  }
  return (
    <SettingsPageLayout title={SETTINGS_PAGE_TITLES[page]} page={page}>
      {page === 'myProfile' ? <MyProfilePage /> : null}
      {page === 'editProfile' ? <EditProfilePage /> : null}
      {page === 'general' ? <GeneralPage /> : null}
      {page === 'mapNavigation' ? <MapNavigationPage /> : null}
      {page === 'tollsExemptions' ? <TollsExemptionsPage /> : null}
      {page === 'voiceSound' ? <VoiceSoundPage /> : null}
      {page === 'vehicle' ? <VehiclePage /> : null}
      {page === 'notifications' ? <><NotificationsPage /><MemberInboxOffersSettings /></> : null}
      {page === 'account' ? <AccountPage /> : null}
      {page === 'privacy' ? <PrivacyPage /> : null}
      {page === 'navigationApp' ? <NavigationAppPage /> : null}
      {page === 'distanceUnits' ? <DistanceUnitsPage /> : null}
      {page === 'blockedRiders' ? <BlockedRidersPage /> : null}
      {page === 'email' ? <EmailPage /> : null}
      {page === 'devices' ? <DevicesPage /> : null}
      {page === 'help' ? <HelpPage /> : null}
    </SettingsPageLayout>
  );
}
