import * as React from 'react';
import { RiderStatusBanner } from '../components/RiderStatusBanner';
import { ActivityIndicator, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path } from 'react-native-svg';
import { colors, MIN_TOUCH_TARGET, radii, spacing, type, pressedFeedback, useConcreteThemeColors } from '../theme';
import { menuChrome } from '../components/menuChrome';
import { SettingsHeader } from './SettingsListUi';
import { useSettings } from '../settings/SettingsContext';
import { isPaidTier, PLAN_INFO, planOptions, renewalLabel, type PlanOption } from '../settings/plans';
import { APPLE_ANNUAL_PRODUCT_IDS, SUBSCRIPTION_PRODUCT_IDS, TIER_RADIUS_MILES } from '@rider-comms/shared';
import type { SubscriptionPeriod } from '@rider-comms/shared';
import { useBilling } from '../billing/BillingContext';
import { confirmedAnnualProduct } from '../billing/subscriptionFlow';
import { LEGAL_LINKS } from '../legalLinks';
import { useMovementSafety } from '../safety/MovementSafetyContext';
import { RideSafeSurface } from '../safety/RideSafeSurface';
import { traceIosStore } from '../navigation/iosStoreTrace';

const ACTION_LABEL: Record<PlanOption['action'], string> = {
  current: 'Current plan',
  subscribe: 'Subscribe',
  upgrade: 'Upgrade',
  downgrade: 'Switch plan',
  informational: '',
  switch_period: 'Change billing period',
};

/** A small route-line illustration from the app’s map language, not an offer or badge. */
function StoreRouteMark(): React.JSX.Element {
  const palette = useConcreteThemeColors();
  return (
    <View testID="store-route-mark" pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={68} height={22} viewBox="0 0 72 24">
        <Path d="M2 20H13C22 20 26 12 34 12H44C53 12 57 20 70 20" stroke={palette.textMuted} strokeOpacity={0.32} strokeWidth={1.15} fill="none" />
        <Path d="M5 14H12C22 14 25 5 34 5H42C52 5 56 14 65 14" stroke={palette.accentInk} strokeOpacity={0.72} strokeWidth={1.5} strokeLinecap="round" fill="none" />
        <Circle cx={5} cy={14} r={2.5} fill={palette.accentInk} />
        <Circle cx={65} cy={14} r={2.5} fill={palette.accentInk} />
      </Svg>
    </View>
  );
}

function PlanCard({
  option,
  disabled,
  busy,
  trialDays,
  renewal,
  unavailable,
  showPrice,
  onChoose,
}: {
  option: PlanOption;
  disabled: boolean;
  busy: boolean;
  trialDays?: 14;
  renewal: string | null;
  unavailable: boolean;
  showPrice: boolean;
  onChoose: () => void;
}) {
  const current = option.action === 'current';
  const actionable = isPaidTier(option.tier) && !current && !unavailable;
  const ios = Platform.OS === 'ios';
  const { fontScale } = useWindowDimensions();
  const showArtwork = ios && fontScale <= 1.35;
  const terms = trialDays ? `2-week free trial, then ${option.priceLabel}` : option.priceLabel;
  return (
    <View testID={`billing-plan-${option.tier}`} style={[styles.planCard, ios && menuChrome.card, ios && styles.iosPlanCard, current && styles.planCardCurrent]}>
      <View style={showArtwork ? styles.planHeading : undefined}>
        <Text accessibilityRole="header" style={styles.planName}>{option.info.name}</Text>
        {showArtwork ? <StoreRouteMark /> : null}
      </View>
      {/* "Free" is already the plan's name; only paid plans show a price. */}
      {isPaidTier(option.tier) && showPrice ? (
        <Text style={styles.planPrice}>{terms}</Text>
      ) : null}
      {renewal ? <Text style={styles.renewal}>{renewal}</Text> : null}
      <Text style={styles.planRange}>Up to {TIER_RADIUS_MILES[option.tier]} mi of Nearby Voice</Text>
      <Text style={styles.planBenefits}>{isPaidTier(option.tier) ? 'Unlimited group ride hosting' : 'Host 2 group rides per month'}</Text>
      <Text style={styles.planBenefits}>Up to 20 riders per ride, including the host</Text>
      {current ? (
        <View style={[styles.primaryButton, ios && styles.iosPlanButton, styles.currentButton]}>
          <Text accessibilityLabel="Current plan" style={styles.currentButtonText}>Current</Text>
        </View>
      ) : actionable ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${ACTION_LABEL[option.action]} to ${option.info.name}, ${terms}`}
          accessibilityState={{ disabled, busy }}
          disabled={disabled}
          onPress={onChoose}
          style={({ pressed }) => [
            styles.primaryButton,
            ios && styles.iosPlanButton,
            disabled && styles.buttonDisabled,
            pressed && !disabled && styles.primaryButtonPressed,
          ]}
        >
          {busy ? <ActivityIndicator color={colors.textPrimary} /> : (
            <Text style={disabled ? styles.secondaryButtonText : styles.primaryButtonText}>{ACTION_LABEL[option.action]}</Text>
          )}
        </Pressable>
      ) : null}
    </View>
  );
}

type BillingProps = { navigation: { goBack: () => void } };

export function BillingScreen(props: BillingProps): React.JSX.Element {
  const { lockedForSafety } = useMovementSafety();
  return lockedForSafety ? <RideSafeSurface /> : <BillingScreenContent {...props} />;
}

function BillingScreenContent({ navigation }: BillingProps): React.JSX.Element {
  React.useLayoutEffect(() => { traceIosStore('billingMount'); }, []);
  const { zoneTier } = useSettings();
  const billing = useBilling();
  const insets = useSafeAreaInsets();
  const ios = Platform.OS === 'ios';
  const [periodChoice, setPeriodChoice] = React.useState<SubscriptionPeriod | null>(null);
  const [choosing, setChoosing] = React.useState<string | null>(null);
  const [viewportHeight, setViewportHeight] = React.useState(0);
  const [contentHeight, setContentHeight] = React.useState(0);
  const canScroll = viewportHeight > 0 && contentHeight > viewportHeight + 1;
  // The server's answer is the truth; the profile copy covers the moment
  // before it arrives.
  const tier = billing.status?.tier ?? zoneTier;
  const renewal = billing.status ? renewalLabel(billing.status) : null;
  const storeName = Platform.OS === 'android' ? 'Google Play' : 'App Store';
  const accountName = Platform.OS === 'android' ? 'Google Play account' : 'Apple Account';
  const unavailable = !billing.storeAvailable;
  const showQuotes = !unavailable || billing.purchaseCheckFailed;
  const [checkingPurchases, setCheckingPurchases] = React.useState(false);
  const checkPurchasesAgain = async () => {
    if (checkingPurchases || billing.busy !== null) return;
    setCheckingPurchases(true);
    try {
      await billing.refresh();
    } finally {
      setCheckingPurchases(false);
    }
  };
  const isAppleStore = billing.platform === 'apple';
  const appleTerms = billing.appleTerms;
  const annualIsAvailable = (productId: string) => isAppleStore && confirmedAnnualProduct(productId, billing.prices, appleTerms);
  const activeAppleProduct = billing.status?.subscriptions
    .filter((sub) => sub.platform === 'apple' && sub.active && sub.tier === tier)
    .sort((a, b) => b.expiresAt - a.expiresAt)[0]?.productId;
  const options = planOptions(tier, billing.prices).flatMap((option): {
    option: PlanOption; period: SubscriptionPeriod; disablePurchase?: boolean; trialDays?: 14;
  }[] => {
    if (!isPaidTier(option.tier)) return [{ option, period: 'month' }];
    const productId = SUBSCRIPTION_PRODUCT_IDS[option.tier];
    const terms = appleTerms[productId];
    const priceUnavailable = isAppleStore
      ? !terms || terms.period === 'year' || !billing.prices[productId]
      : unavailable && !billing.prices[productId];
    const annualId = APPLE_ANNUAL_PRODUCT_IDS[option.tier];
    const currentAnnual = activeAppleProduct === annualId;
    const monthlyOption = currentAnnual ? { ...option, action: 'switch_period' as const } : option;
    const monthly = {
      period: 'month' as const,
      option: priceUnavailable ? { ...monthlyOption, priceLabel: 'Price unavailable' } : monthlyOption,
      disablePurchase: isAppleStore && priceUnavailable,
      trialDays: !priceUnavailable && !unavailable && !billing.purchaseCheckFailed && option.action === 'subscribe' ? terms?.trialDays : undefined,
    };
    if (!annualIsAvailable(annualId) && !currentAnnual) return [monthly];
    return [monthly, {
      period: 'year',
      option: {
        ...option,
        info: { ...option.info, name: `${option.info.name} Annual` },
        priceLabel: annualIsAvailable(annualId) ? `${billing.prices[annualId]} / year` : 'Price unavailable',
        action: currentAnnual ? 'current' : option.action === 'current' ? 'switch_period' : option.action,
      },
      disablePurchase: !annualIsAvailable(annualId),
    }];
  });
  const hasAnnual = options.some(({ period }) => period === 'year');
  const showPeriodPicker = Platform.OS === 'ios' && isAppleStore && hasAnnual && showQuotes;
  const currentOption = options.find(({ option }) => option.action === 'current');
  const selectedPeriod = periodChoice ?? currentOption?.period ?? 'month';
  const comparedPeriod = showPeriodPicker ? selectedPeriod : 'month';
  // A tab is an offer comparison for that billing period only. Free has no annual offer.
  const displayedOptions = options.filter(({ period }) => period === comparedPeriod);
  const showCurrentSummary = Boolean(currentOption && currentOption.period !== comparedPeriod);
  const currentPeriodLabel = isPaidTier(tier) && activeAppleProduct === APPLE_ANNUAL_PRODUCT_IDS[tier] ? 'Annual'
    : isPaidTier(tier) && activeAppleProduct === SUBSCRIPTION_PRODUCT_IDS[tier] ? 'Monthly' : null;
  const renderOption = ({ option, period, disablePurchase, trialDays }: (typeof options)[number]) => (
    <PlanCard
      key={`${option.tier}:${period}`}
      option={option}
      disabled={billing.busy !== null || billing.refreshingProducts || billing.purchaseCheckFailed}
      unavailable={!showQuotes || disablePurchase === true}
      renewal={option.action === 'current' ? renewal : null}
      showPrice={showQuotes}
      trialDays={trialDays}
      busy={billing.busy === 'purchase' && choosing === `${option.tier}:${period}`}
      onChoose={() => choose(option, period)}
    />
  );

  React.useEffect(() => { if (billing.busy === null) setChoosing(null); }, [billing.busy]);

  const choose = (option: PlanOption, period: SubscriptionPeriod) => {
    if (!isPaidTier(option.tier)) return;
    setChoosing(`${option.tier}:${period}`);
    if (period === 'year') void billing.subscribe(option.tier, period);
    else void billing.subscribe(option.tier);
  };

  return (
    <View style={styles.container}>
      {ios ? (
        <SettingsHeader title="Store" titleTestID="billing-screen-title" topInset={insets.top} onBack={navigation.goBack} />
      ) : (
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Go back" onPress={navigation.goBack} style={({ pressed }) => [styles.backButton, pressed && pressedFeedback]}>
          <Ionicons name="chevron-back" size={24} color={colors.textPrimary} />
        </Pressable>
        <Text style={styles.headerTitle} accessibilityRole="header" testID="billing-screen-title">Store</Text>
        <View style={styles.headerSpacer} />
      </View>
      )}

      <ScrollView
        alwaysBounceHorizontal={false}
        overScrollMode="never"
        testID="billing-scroll"
        onLayout={event => setViewportHeight(event.nativeEvent.layout.height)}
        onContentSizeChange={(_width, height) => setContentHeight(height)}
        scrollEnabled={canScroll}
        bounces={canScroll}
        contentInsetAdjustmentBehavior={ios ? 'never' : undefined}
        contentContainerStyle={[styles.scroll, ios && menuChrome.insetContent, ios && styles.iosContent, { paddingBottom: insets.bottom + (ios ? spacing.sm : spacing.xl) }]}
        alwaysBounceVertical={false}
        showsVerticalScrollIndicator={ios && canScroll}
      >
        {billing.message ? (
          <Pressable accessibilityRole="alert" accessibilityHint="Dismisses the message" onPress={billing.clearMessage} style={styles.message}>
            <Ionicons name="information-circle-outline" size={20} color={colors.textPrimary} />
            <Text style={styles.messageText}>{billing.message}</Text>
          </Pressable>
        ) : null}
        {billing.purchaseCheckFailed ? (
          <RiderStatusBanner tone="warning"
            message="We couldn’t confirm that new purchases are available. You can still restore purchases."
            action={{ label: 'Check purchases again', text: checkingPurchases ? 'Checking purchases…' : 'Check purchases again',
              disabled: checkingPurchases || billing.busy !== null, onPress: () => void checkPurchasesAgain() }} />
        ) : unavailable ? (
          <RiderStatusBanner tone="warning" message="Subscriptions aren’t available right now. You can still restore purchases." />
        ) : null}

        {showPeriodPicker ? (
          <View style={[styles.planChooser, ios && styles.iosPlanChooser]}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>Billing period</Text>
            <View style={styles.periodPicker}>
              {(['month', 'year'] as const).map((period) => {
                const selected = selectedPeriod === period;
                return (
                  <Pressable
                    key={period}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => setPeriodChoice(period)}
                    style={({ pressed }) => [styles.periodButton, selected && styles.periodSelected, pressed && pressedFeedback]}
                  >
                    <Text style={[styles.periodText, selected && styles.periodSelectedText]}>{period === 'month' ? 'Monthly' : 'Annual'}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}
        {showCurrentSummary ? (
          <View testID="billing-current-plan-summary" style={styles.currentPlanSummary}>
            <Text style={styles.summaryLabel}>Current plan</Text>
            <Text accessibilityRole="header" style={styles.planName}>
              {PLAN_INFO[tier].name}{currentPeriodLabel ? ` · ${currentPeriodLabel}` : ''}
            </Text>
            {renewal ? <Text style={styles.renewal}>{renewal}</Text> : null}
          </View>
        ) : null}
        <View style={[styles.plans, ios && styles.iosPlans]}>{displayedOptions.map(renderOption)}</View>
        <Text style={styles.commonBenefits} testID="billing-common-benefits">
          Every plan includes turn-by-turn navigation and road alerts. Join friends’ rides with voice without using a hosting slot.
        </Text>

        <View style={[styles.actions, ios && styles.iosActions]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Restore purchases"
            accessibilityState={{ disabled: billing.busy !== null, busy: billing.busy === 'restore' }}
            disabled={billing.busy !== null}
            onPress={() => void billing.restore()}
            style={({ pressed }) => [styles.linkButton, ios && styles.iosLinkButton, pressed && styles.buttonPressed]}
          >
            <Text style={[styles.linkButtonText, billing.busy === 'restore' && styles.hiddenLabel]}>Restore purchases</Text>
            {billing.busy === 'restore' ? (
              <View style={styles.linkSpinner} pointerEvents="none">
                <ActivityIndicator color={colors.textPrimary} />
              </View>
            ) : null}
          </Pressable>
          {isPaidTier(tier) ? (
            <Pressable accessibilityRole="button" onPress={() => void billing.manage()} style={({ pressed }) => [styles.linkButton, ios && styles.iosLinkButton, pressed && styles.buttonPressed]}>
              <Text style={styles.linkButtonText}>Manage subscription</Text>
            </Pressable>
          ) : null}
        </View>

        {/* Pin low when the page fits; keep all disclosures in the scroll flow at larger text sizes. */}
        <View testID="billing-legal-footer" style={ios ? styles.iosFooter : undefined}>
          {ios && isAppleStore ? (
            <Text style={[styles.terms, styles.iosTerms]}>
              Your subscription renews automatically {hasAnnual ? 'at the stated price each billing period' : 'at the same price each month'} unless you cancel at least 24 hours before it ends. Renewal is charged within those last 24 hours. Cancel in Apple Account settings and keep access until the period ends. Deleting your Rider Comms account doesn’t cancel a subscription.
            </Text>
          ) : (
            <Text style={styles.terms}>
              {options.some(({ period }) => period === 'year') ? 'Premium and Premium+ offer monthly and annual subscriptions.' : 'Premium and Premium+ are monthly subscriptions.'} {isAppleStore ? 'The App Store shows when your first payment is due.' : `Payment is charged to your ${accountName} when you confirm the purchase.`} A subscription renews automatically {options.some(({ period }) => period === 'year') ? 'at the stated price each billing period' : 'at the same price each month'} unless it’s cancelled at least 24 hours before the end of the current period, and your account is charged for the renewal within 24 hours before that. You can manage or cancel it any time in your {storeName} account settings; cancelling keeps your plan until the end of the period you’ve paid for. Deleting your Rider Comms account doesn’t cancel a subscription.
            </Text>
          )}
          <View style={[styles.legalLinks, ios && styles.iosLegalLinks]}>
            <Pressable accessibilityRole="link" style={styles.legalLinkTarget} onPress={() => void Linking.openURL(LEGAL_LINKS.terms)}>
              <Text style={styles.legalLink}>Terms of Use</Text>
            </Pressable>
            <Pressable accessibilityRole="link" style={styles.legalLinkTarget} onPress={() => void Linking.openURL(LEGAL_LINKS.privacy)}>
              <Text style={styles.legalLink}>Privacy Policy</Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  header: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
    paddingBottom: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  backButton: { width: MIN_TOUCH_TARGET, height: MIN_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { ...type.subheading, flex: 1, textAlign: 'center' },
  headerSpacer: { width: MIN_TOUCH_TARGET },
  scroll: { width: '100%', maxWidth: 720, alignSelf: 'center', padding: spacing.lg },
  iosContent: { flexGrow: 1, paddingHorizontal: spacing.md, paddingTop: spacing.sm },
  iosPlanChooser: { gap: spacing.xs, marginBottom: spacing.sm },
  iosPlans: { gap: spacing.sm },
  iosPlanCard: { padding: spacing.sm },
  iosPlanButton: { marginTop: spacing.xs, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  iosActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: spacing.md, rowGap: 0, marginTop: spacing.xs },
  iosLinkButton: { minWidth: MIN_TOUCH_TARGET, maxWidth: '100%' },
  iosFooter: { marginTop: 'auto', paddingTop: spacing.xs },
  iosTerms: { marginTop: spacing.xs },
  iosLegalLinks: { marginTop: spacing.xs },
  planChooser: { gap: spacing.sm, marginBottom: spacing.md },
  sectionTitle: { ...type.subheading, color: colors.textPrimary, marginTop: spacing.xs },
  periodPicker: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, padding: spacing.xs, borderRadius: radii.md, backgroundColor: colors.surfaceRaised },
  periodButton: { flexGrow: 1, flexBasis: '44%', minHeight: MIN_TOUCH_TARGET, paddingHorizontal: spacing.xs, paddingVertical: spacing.sm, justifyContent: 'center', alignItems: 'center', borderRadius: radii.md, borderWidth: 1, borderColor: colors.surfaceRaised },
  periodSelected: { backgroundColor: colors.surface, borderColor: colors.accent },
  periodText: { ...type.button, textAlign: 'center', color: colors.textPrimary },
  periodSelectedText: { color: colors.accentInk },
  message: {
    flexDirection: 'row',
    gap: spacing.sm,
    alignItems: 'flex-start',
    padding: spacing.md,
    marginBottom: spacing.md,
    borderRadius: radii.xl,
    backgroundColor: colors.surfaceRaised,
  },
  messageText: { ...type.body, flex: 1 },
  currentPlanSummary: { padding: spacing.sm, marginBottom: spacing.sm, borderRadius: radii.md, backgroundColor: colors.surfaceRaised },
  summaryLabel: { ...type.caption, color: colors.textSecondary },
  plans: { gap: spacing.md },
  planCard: {
    padding: spacing.md,
    borderRadius: radii.xl,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  planCardCurrent: { borderWidth: 1, borderColor: colors.accent },
  planHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  planName: { ...type.subheading, flexShrink: 1 },
  planPrice: { ...type.body, color: colors.textSecondary, marginTop: 2 },
  planRange: { ...type.caption, color: colors.textPrimary, marginTop: 3 },
  planBenefits: { ...type.caption, color: colors.textSecondary, marginTop: 2 },
  commonBenefits: { ...type.caption, color: colors.textSecondary, marginTop: spacing.sm },
  renewal: { ...type.caption, color: colors.textSecondary, marginTop: 3 },
  primaryButton: {
    minHeight: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
  },
  primaryButtonText: { ...type.button, color: colors.accentText, textAlign: 'center' },
  currentButton: { backgroundColor: colors.accentSoft },
  currentButtonText: { ...type.button, color: colors.accentInk, textAlign: 'center' },
  primaryButtonPressed: { backgroundColor: colors.accentPressed },
  secondaryButtonText: { ...type.button, color: colors.textSecondary, textAlign: 'center' },
  buttonDisabled: { backgroundColor: colors.surfaceRaised },
  buttonPressed: { opacity: 0.7 },
  actions: { marginTop: spacing.lg, gap: spacing.xs },
  linkButton: { minHeight: MIN_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center' },
  linkButtonText: { ...type.button, color: colors.textPrimary },
  hiddenLabel: { opacity: 0 },
  linkSpinner: { ...StyleSheet.absoluteFill, justifyContent: 'center', alignItems: 'center' },
  terms: { ...type.caption, color: colors.textSecondary, marginTop: spacing.lg },
  legalLinks: { flexWrap: 'wrap', flexDirection: 'row', justifyContent: 'center', gap: spacing.sm, marginTop: spacing.md },
  legalLinkTarget: { minHeight: MIN_TOUCH_TARGET, minWidth: MIN_TOUCH_TARGET, maxWidth: '100%', paddingHorizontal: spacing.xs, justifyContent: 'center', alignItems: 'center' },
  legalLink: { ...type.caption, color: colors.textPrimary, textDecorationLine: 'underline', textAlign: 'center' },
});
