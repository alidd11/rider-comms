import { typographyForPalette } from '../navigationTone';
import type { ThemeColors } from '../theme';
import { StyleSheet } from 'react-native';
import { colors, darkColors, spacing, radii, elevation } from '../theme';

const makeStyles = (colors: ThemeColors, type = typographyForPalette(colors)) => StyleSheet.create({
  collapsed: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 46,
    paddingHorizontal: 14, borderRadius: 23, backgroundColor: colors.surfaceRaised,
    borderWidth: 1, borderColor: colors.border,
  },
  collapsedText: { ...type.body, color: colors.textSecondary, flex: 1, fontSize: 14 },
  pressed: { opacity: 0.7 },
  micButton: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  micButtonListening: { backgroundColor: colors.accent },
  voiceProblem: { ...type.caption, fontWeight: '700', color: colors.warning, paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  saveBanner: { ...type.caption, fontWeight: '700', color: colors.textSecondary, paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  hidden: { display: 'none' },
  saveCurrent: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingTop: spacing.xs },
  saveCurrentText: { ...type.caption, color: colors.textSecondary, flex: 1 },
  saveRemove: { ...type.caption, fontWeight: '700', color: colors.danger },
  screen: { flex: 1, backgroundColor: colors.background },
  nearbySheet: {
    overflow: 'hidden',
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: 10 },
  backButton: {
    width: 46, height: 46, alignItems: 'center', justifyContent: 'center', borderRadius: radii.lg,
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
  },
  inputShell: {
    flex: 1, minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    paddingHorizontal: 14, borderRadius: radii.lg, backgroundColor: colors.surface,
    borderWidth: 1, borderColor: colors.border, ...elevation.raised,
  },
  input: { flex: 1, ...type.body, color: colors.textPrimary, paddingVertical: 0 },
  categoryInput: { flex: 1, minHeight: 44, justifyContent: 'center' },
  categoryInputText: { ...type.body, color: colors.textPrimary },
  categoryInputPlaceholder: { color: colors.textMuted },
  // The strip takes only its chips' height: without flexGrow 0 a horizontal
  // ScrollView fills the spare column height and stretches every chip into
  // a tall oval (Android, and taller than intended on iOS).
  categoryStrip: { flexGrow: 0, flexShrink: 0 },
  categoryBrowseHint: { ...type.caption, fontSize: 11, color: colors.textMuted, marginHorizontal: spacing.md, textAlign: 'right' },
  categories: { gap: spacing.sm, paddingHorizontal: spacing.md, paddingTop: 3, paddingBottom: spacing.sm, alignItems: 'center' },
  category: {
    minHeight: 42, flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 14,
    borderRadius: radii.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
  },
  discoverySection: { paddingTop: spacing.xs, paddingBottom: spacing.sm },
  discoveryHeading: { ...type.subheading, marginBottom: spacing.sm },
  discoveryGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: spacing.sm },
  discoveryCategory: {
    width: '49%', minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    paddingVertical: spacing.sm, paddingHorizontal: spacing.sm, backgroundColor: colors.surfaceRaised,
    borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border,
  },
  discoveryCategoryWide: { width: '100%' },
  discoveryArtwork: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' },
  discoveryCategoryText: { ...type.caption, fontWeight: '700', color: colors.textPrimary, flex: 1 },
  categoryActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  categoryText: { ...type.caption, fontSize: 14, color: colors.textSecondary },
  categoryTextActive: { color: colors.accentText },
  resultsContent: { paddingHorizontal: spacing.md, paddingBottom: spacing.lg },
  resultsHeader: {
    minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm,
    paddingHorizontal: spacing.xs, paddingVertical: spacing.xs,
  },
  resultsMeta: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm },
  resultsEyebrow: { ...type.label, fontSize: 12 },
  resultsTitle: { ...type.subheading, fontSize: 16, marginTop: 2 },
  resultsCount: { ...type.caption, fontSize: 12 },
  headerAction: { minHeight: 44, minWidth: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xs },
  clearRecent: { ...type.caption, color: colors.accentInk, fontWeight: '800' },
  resultRow: {
    minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 5,
    paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: colors.border,
  },
  recentRow: { minHeight: 56, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  searchResultCard: {
    marginTop: spacing.sm, paddingHorizontal: spacing.sm,
    borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
  },
  resultRowPressed: { backgroundColor: colors.surfaceRaised },
  resultInfo: { flex: 1, minWidth: 0 },
  resultName: { ...type.body, color: colors.textPrimary, fontWeight: '700', fontSize: 15 },
  resultAddress: { ...type.caption, marginTop: 3 },
  resultTrailing: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  state: { flex: 1, minHeight: 280, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xl },
  stateCompact: { flex: 0, minHeight: 210 },
  stateIcon: { width: 52, height: 52, alignItems: 'center', justifyContent: 'center', borderRadius: radii.lg, backgroundColor: colors.surfaceRaised, marginBottom: spacing.md },
  stateTitle: { ...type.subheading, textAlign: 'center' },
  stateCopy: { ...type.caption, maxWidth: 310, marginTop: spacing.sm, textAlign: 'center', lineHeight: 20 },
  stateAction: {
    minHeight: 42, justifyContent: 'center', marginTop: spacing.md, paddingHorizontal: spacing.lg,
    borderRadius: radii.md, backgroundColor: colors.accent,
  },
  stateActionText: { ...type.caption, color: colors.accentText, fontWeight: '800' },
  attribution: { ...type.caption, paddingHorizontal: 20, paddingTop: 9, borderTopWidth: 1, borderTopColor: colors.border, textAlign: 'right', fontSize: 12 },
});

export const styles = makeStyles(colors);
export const nightStyles = makeStyles(darkColors);
