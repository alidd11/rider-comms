import * as React from 'react';
import { RiderStatusBanner } from '../components/RiderStatusBanner';
import { ActivityIndicator, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path } from 'react-native-svg';
import { colors, MIN_TOUCH_TARGET, radii, spacing, type, pressedFeedback, useConcreteThemeColors } from '../theme';
import { menuChrome } from '../components/menuChrome';
import { ScreenHeader } from '../components/ScreenHeader';
import { useSettings } from '../settings/SettingsContext';
import { isPaidTier, PLAN_INFO, planOptions, renewalLabel, type PlanOption } from '../settings/plans';
import { APPLE_ANNUAL_PRODUCT_IDS, SUBSCRIPTION_PRODUCT_IDS, TIER_RADIUS_MILES, rideHostingBenefit, tierForProductId, compareTiers } from '@rider-comms/shared';
import type { BillingPlatform, BillingStatus, PaidZoneTier, SubscriptionPeriod } from '@rider-comms/shared';
import { useBilling } from '../billing/BillingContext';
import { confirmedAnnualProduct, type StoreProduct } from '../billing/subscriptionFlow';
import { LEGAL_LINKS } from '../legalLinks';

const ACTION_LABEL: Record<PlanOption['action'], string> = {
  current: 'Current plan',
  subscribe: 'Subscribe',
  upgrade: 'Upgrade',
  downgrade: 'Switch plan',
  informational: '',
  switch_period: 'Change billing period',
};

/** A small route-line illustration from the app’s map language, not an offer or badge. */
function StoreRouteMark({ tier }: { tier: PlanOption['tier'] }): React.JSX.Element {
  const palette = useConcreteThemeColors();
  const end = tier === 'free' ? 33 : tier === 'premium' ? 49 : 65;
  const route = tier === 'free' ? 'M5 14H33'
    : tier === 'premium' ? 'M5 14H12C22 14 25 5 34 5H49'
      : 'M5 14H12C22 14 25 5 34 5H42C52 5 56 14 65 14';
  return (
    <View testID="store-route-mark" pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={54} height={22} viewBox="0 0 72 24">
        <Path d="M2 20H13C22 20 26 12 34 12H44C53 12 57 20 70 20" stroke={palette.textMuted} strokeOpacity={0.32} strokeWidth={1.15} fill="none" />
        <Path d={route} stroke={palette.accentInk} strokeOpacity={0.72} strokeWidth={1.5} strokeLinecap="round" fill="none" />
        <Circle cx={5} cy={14} r={2.5} fill={palette.accentInk} />
        <Circle cx={end} cy={tier === 'premium' ? 5 : 14} r={2.5} fill={palette.accentInk} />
      </Svg>
    </View>
  );
}

/** A conservative whole-number comparison of the same tier's ordinary
 * StoreKit monthly and annual catalog prices in the same currency. */
function annualSaving(tier: PaidZoneTier, prices: Record<string, string>, terms: Record<string, StoreProduct['appleTerms']>): string | null {
  const monthlyId = SUBSCRIPTION_PRODUCT_IDS[tier];
  const annualId = APPLE_ANNUAL_PRODUCT_IDS[tier];
  if (!confirmedAnnualProduct(annualId, prices, terms) || !prices[monthlyId]?.trim()) return null;
  const monthly = terms[monthlyId]?.regularPrice;
  const annual = terms[annualId]?.regularPrice;
  if (!monthly || !annual || monthly.period !== 'month' || annual.period !== 'year' || monthly.currency !== annual.currency || !/^[A-Z]{3}$/.test(monthly.currency)
    || !Number.isFinite(monthly.amount) || !Number.isFinite(annual.amount)
    || monthly.amount <= 0 || annual.amount <= 0) return null;
  const twelvePayments = monthly.amount * 12;
  if (!Number.isFinite(twelvePayments)) return null;
  const saving = Math.floor((1 - annual.amount / twelvePayments) * 100);
  return saving > 0 && saving < 100 ? `${saving}% less than 12 regular monthly payments` : null;
}

function PlanBenefit({ icon, label, primary = false }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; primary?: boolean }) {
  return (
    <View style={styles.benefitRow}>
      <Ionicons name={icon} size={16} color={colors.accentInk} accessible={false} />
      <Text style={[styles.planBenefits, primary && styles.planRange]}>{label}</Text>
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
  saving,
  onChoose,
}: {
  option: PlanOption;
  disabled: boolean;
  busy: boolean;
  trialDays?: 14;
  renewal: string | null;
  unavailable: boolean;
  showPrice: boolean;
  saving: string | null;
  onChoose: () => void;
}) {
  const current = option.action === 'current';
  const actionable = isPaidTier(option.tier) && !current && !unavailable;
  const ios = Platform.OS === 'ios';
  const { width, fontScale } = useWindowDimensions();
  const showArtwork = ios && width >= 350 && fontScale <= 1.35;
  const terms = trialDays ? `2-week free trial, then ${option.priceLabel}` : option.priceLabel;
  return (
    <View testID={`billing-plan-${option.tier}`} style={[styles.planCard, ios && menuChrome.card, ios && styles.iosPlanCard, current && styles.planCardCurrent]}>
      <View style={styles.planHeading}>
        <View style={styles.planIdentity}>
          <Text accessibilityRole="header" style={styles.planName}>{option.info.name}</Text>
          {current ? (
            <View style={[styles.currentBadge, styles.currentButton]}>
              <Text accessibilityLabel="Current plan" style={styles.currentButtonText}>Current</Text>
            </View>
          ) : null}
        </View>
        {showArtwork ? <StoreRouteMark tier={option.tier} /> : null}
      </View>
      {/* "Free" is already the plan's name; only paid plans show a price. */}
      {isPaidTier(option.tier) && showPrice ? (
        <Text style={[styles.planPrice, ios && styles.iosPlanPrice]}>{terms}</Text>
      ) : null}
      {renewal ? <Text style={styles.renewal}>{renewal}</Text> : null}
      {saving ? <Text style={styles.savingLabel} testID={`billing-saving-${option.tier}`}>{saving}</Text> : null}
      <View style={styles.benefits}>
        <PlanBenefit icon="navigate-outline" label={`Up to ${TIER_RADIUS_MILES[option.tier]} mi of Nearby Voice`} primary />
        {/* Premium's approved cap is rollout-gated on the server. The Store
           * cannot confirm that flag; show the live host-screen entry point. */}
        <PlanBenefit icon="calendar-outline" label={option.tier === 'premium' ? 'Check hosting allowance on Host a ride' : rideHostingBenefit(option.tier)} />
        <PlanBenefit icon="people-outline" label="Up to 20 riders per ride, including the host" />
      </View>
      {actionable ? (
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

/** Only identify a non-local owner when the verified entitlement is
 * internally consistent and every active, unexpired store record names that
 * same supported provider. A mixed or unknown account keeps existing local
 * management access; do not guess at ownership from device platform. */
function soleNonLocalSubscriptionProvider(
  status: Pick<BillingStatus, 'tier' | 'expiresAt' | 'subscriptions'> | null,
  localPlatform: BillingPlatform | null,
): BillingPlatform | null {
  const now = Date.now();
  if (!status || !localPlatform || !isPaidTier(status.tier) || status.expiresAt === null
    || !Number.isSafeInteger(status.expiresAt) || status.expiresAt <= now) return null;
  const active = [];
  for (const subscription of status.subscriptions) {
    if (subscription.active !== true && subscription.active !== false) return null;
    if (!subscription.active) continue;
    if (!Number.isSafeInteger(subscription.expiresAt)) return null;
    if (subscription.expiresAt <= now) continue;
    if ((subscription.platform !== 'apple' && subscription.platform !== 'google')
      || tierForProductId(subscription.productId, subscription.platform) !== subscription.tier
      || compareTiers(subscription.tier, status.tier) > 0) return null;
    active.push(subscription);
  }
  const currentTier = active.filter(subscription => subscription.tier === status.tier);
  if (!currentTier.length || Math.max(...currentTier.map(subscription => subscription.expiresAt)) !== status.expiresAt) return null;
  const provider = currentTier[0]!.platform;
  if (provider === localPlatform || active.some(subscription => subscription.platform !== provider)) return null;
  return provider;
}

type BillingProps = { navigation: { goBack: () => void } };

export function BillingScreen({ navigation }: BillingProps): React.JSX.Element {
  const { zoneTier } = useSettings();
  const billing = useBilling();
  const insets = useSafeAreaInsets();
  const ios = Platform.OS === 'ios';
  const { width, fontScale } = useWindowDimensions();
  const stackActions = width < 390 || fontScale > 1.2;
  const [periodChoice, setPeriodChoice] = React.useState<SubscriptionPeriod | null>(null);
  const [choosing, setChoosing] = React.useState<string | null>(null);
  const [viewportHeight, setViewportHeight] = React.useState(0);
  const [contentHeight, setContentHeight] = React.useState(0);
  const canScroll = viewportHeight > 0 && contentHeight > viewportHeight + 1;
  // The server's answer is the truth; the profile copy covers the moment
  // before it arrives.
  const tier = billing.status?.tier ?? zoneTier;
  const nonLocalProvider = soleNonLocalSubscriptionProvider(billing.status, billing.platform);
  const nonLocalStoreName = nonLocalProvider === 'apple' ? 'App Store' : nonLocalProvider === 'google' ? 'Google Play' : null;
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
      saving={period === 'year' && isPaidTier(option.tier) && !unavailable
        && !disablePurchase && !billing.refreshingProducts && !billing.purchaseCheckFailed
        ? annualSaving(option.tier, billing.prices, appleTerms) : null}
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
        <View style={[menuChrome.insetContent, { paddingTop: insets.top + spacing.sm }]}>
          <ScreenHeader title="Store" titleTestID="billing-screen-title" onBack={navigation.goBack} />
        </View>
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
        {nonLocalStoreName ? (
          <Text testID="billing-subscription-owner" style={styles.commonBenefits}>
            Current plan was bought through {nonLocalStoreName}. Manage it through your original store account.
          </Text>
        ) : null}
        <View style={[styles.plans, ios && styles.iosPlans]}>{displayedOptions.map(renderOption)}</View>
        <Text style={styles.commonBenefits} testID="billing-common-benefits">
          Every plan includes turn-by-turn navigation and road alerts. Join friends’ rides with voice without using a hosting slot. Check your current hosting allowance on Host a ride.
        </Text>

        <View style={[styles.actions, ios && styles.iosActions, ios && stackActions && styles.stackedActions]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Restore purchases"
            accessibilityState={{ disabled: billing.busy !== null, busy: billing.busy === 'restore' }}
            disabled={billing.busy !== null}
            onPress={() => void billing.restore()}
            style={({ pressed }) => [styles.linkButton, ios && styles.iosLinkButton, ios && stackActions && styles.stackedAction, pressed && styles.buttonPressed]}
          >
            <Text style={[styles.linkButtonText, billing.busy === 'restore' && styles.hiddenLabel]}>Restore purchases</Text>
            {billing.busy === 'restore' ? (
              <View style={styles.linkSpinner} pointerEvents="none">
                <ActivityIndicator color={colors.textPrimary} />
              </View>
            ) : null}
          </Pressable>
          {isPaidTier(tier) && !nonLocalProvider ? (
            <Pressable accessibilityRole="button" onPress={() => void billing.manage()} style={({ pressed }) => [styles.linkButton, ios && styles.iosLinkButton, ios && stackActions && styles.stackedAction, pressed && styles.buttonPressed]}>
              <Text style={styles.linkButtonText}>Manage subscription</Text>
            </Pressable>
          ) : null}
        </View>

        {/* Pin low when the page fits; keep all disclosures in the scroll flow at larger text sizes. */}
        <View testID="billing-legal-footer" style={ios ? styles.iosFooter : undefined}>
          {ios && isAppleStore ? (
            <Text style={[styles.terms, styles.iosTerms]}>
              {nonLocalProvider ? 'App Store subscriptions renew' : 'Your subscription renews'} automatically {hasAnnual ? 'at the stated price each billing period' : 'at the same price each month'} unless you cancel at least 24 hours before it ends. Renewal is charged within those last 24 hours. {nonLocalProvider ? 'Cancel App Store subscriptions in Apple Account settings.' : 'Cancel in Apple Account settings and keep access until the period ends.'} {nonLocalProvider ? 'Cancelling keeps access until the period ends. ' : ''}Deleting your Rider Comms account doesn’t cancel a subscription.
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
  iosContent: { flexGrow: 1, paddingTop: 0 },
  iosPlanChooser: { gap: spacing.xs, marginBottom: spacing.sm },
  iosPlans: { gap: spacing.sm },
  iosPlanCard: { padding: spacing.md },
  iosPlanPrice: { ...type.heading, color: colors.textPrimary, marginTop: spacing.xs },
  iosPlanButton: { marginTop: spacing.sm, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  iosActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: spacing.md },
  iosLinkButton: { flexGrow: 1, flexBasis: '44%', minWidth: MIN_TOUCH_TARGET, maxWidth: '100%', paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, backgroundColor: colors.surface, borderRadius: radii.md },
  stackedActions: { flexDirection: 'column' },
  stackedAction: { flexBasis: 'auto', width: '100%' },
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
  currentPlanSummary: { padding: spacing.md, marginBottom: spacing.sm, borderRadius: radii.lg, backgroundColor: colors.surfaceRaised,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.accentInk },
  summaryLabel: { ...type.caption, color: colors.accentInk },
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
  planIdentity: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', flex: 1, minWidth: 0, gap: spacing.sm },
  currentBadge: { borderRadius: radii.sm, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  planName: { ...type.subheading, flexShrink: 1 },
  planPrice: { ...type.body, color: colors.textSecondary, marginTop: 2 },
  benefits: { gap: spacing.xs, marginTop: spacing.sm },
  benefitRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  planRange: { color: colors.textPrimary },
  planBenefits: { ...type.caption, color: colors.textSecondary, flex: 1, minWidth: 0 },
  savingLabel: { ...type.caption, color: colors.accentInk, marginTop: spacing.xs },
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
  currentButtonText: { ...type.caption, color: colors.accentInk, textAlign: 'center' },
  primaryButtonPressed: { backgroundColor: colors.accentPressed },
  secondaryButtonText: { ...type.button, color: colors.textSecondary, textAlign: 'center' },
  buttonDisabled: { backgroundColor: colors.surfaceRaised },
  buttonPressed: { opacity: 0.7 },
  actions: { marginTop: spacing.lg, gap: spacing.xs },
  linkButton: { minHeight: MIN_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center' },
  linkButtonText: { ...type.button, color: colors.textPrimary, textAlign: 'center' },
  hiddenLabel: { opacity: 0 },
  linkSpinner: { ...StyleSheet.absoluteFill, justifyContent: 'center', alignItems: 'center' },
  terms: { ...type.caption, color: colors.textSecondary, marginTop: spacing.lg },
  legalLinks: { flexWrap: 'wrap', flexDirection: 'row', justifyContent: 'center', gap: spacing.sm, marginTop: spacing.md },
  legalLinkTarget: { minHeight: MIN_TOUCH_TARGET, minWidth: MIN_TOUCH_TARGET, maxWidth: '100%', paddingHorizontal: spacing.xs, justifyContent: 'center', alignItems: 'center' },
  legalLink: { ...type.caption, color: colors.textPrimary, textDecorationLine: 'underline', textAlign: 'center' },
});
