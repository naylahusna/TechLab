import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Image, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { Text } from '../../../components/Text';
import { RoleAvatar } from '../../../components/RoleAvatar';
import { colors, fontWeights, lineHeights, radius, spacing, typography } from '../theme';

export type ScreenSummaryItem = {
  value: string;
  label: string;
  tone?: 'light' | 'success' | 'danger';
};

type ScreenHeaderProps = {
  title: string;
  subtitle?: string;
  greeting?: string;
  initials?: string;
  roleLabel?: string;
  summary?: ScreenSummaryItem[];
  actionLabel?: string;
  onAction?: () => void;
  hideNotificationsButton?: boolean;
  showMascot?: boolean;
};

export function ScreenHeader({
  title,
  subtitle,
  greeting,
  initials,
  roleLabel = 'Praktikan',
  summary,
  actionLabel,
  onAction,
  hideNotificationsButton = false,
  showMascot = false,
}: ScreenHeaderProps) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const hasAction = Boolean(actionLabel && onAction);
  const mascotWidth = hasAction
    ? Math.min(140, Math.max(112, width * 0.3))
    : Math.min(180, Math.max(124, width * 0.34));

  return (
    <View style={[styles.hero, { paddingTop: insets.top + spacing.lg }]}>
      <StatusBar style="light" />

      <View
        pointerEvents="none"
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        style={styles.accentLayer}
      >
        <View style={styles.accentOrb} />
        <View style={styles.accentRing} />
        <View style={styles.accentLime} />
      </View>

      <View style={styles.topRow}>
        <View style={styles.brandRow}>
          <Text style={styles.brand}>
            TechLab<Text style={styles.brandDot}>.</Text>
          </Text>
          <View style={styles.rolePill}>
            <Text style={styles.roleText}>{roleLabel}</Text>
          </View>
        </View>

        <View style={styles.topActions}>
          {!hideNotificationsButton ? (
            <Pressable
              testID="header-notifications"
              accessibilityRole="button"
              accessibilityLabel="Buka kotak masuk pemberitahuan"
              onPress={() => router.push('/notifikasi')}
              style={({ pressed }) => [styles.bellButton, pressed && styles.actionPressed]}
            >
              <Svg width={19} height={19} viewBox="0 0 24 24" fill="none" accessibilityElementsHidden>
                <Path
                  d="M15 17H5.5a1 1 0 0 1-.8-1.6l1.3-1.7V10a6 6 0 1 1 12 0v3.7l1.3 1.7a1 1 0 0 1-.8 1.6H15Zm0 0a3 3 0 0 1-6 0"
                  stroke={colors.white}
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </Svg>
            </Pressable>
          ) : null}
          {initials ? (
            <Pressable
              testID="header-profile"
              accessibilityRole="button"
              accessibilityLabel="Buka profil"
              onPress={() => router.navigate('/profil')}
              style={({ pressed }) => [styles.avatar, pressed && styles.actionPressed]}
            >
              <RoleAvatar role={roleLabel} size={36} />
            </Pressable>
          ) : null}
        </View>
      </View>

      <View style={showMascot ? { minHeight: mascotWidth * (3000 / 2318) + spacing.md } : undefined}>
        {showMascot ? (
          <Image
            accessible={false}
            pointerEvents="none"
            source={require('../../../../assets/techlab-mascot.png')}
            resizeMode="contain"
            style={[styles.mascot, { width: mascotWidth, height: mascotWidth * (3000 / 2318) }]}
          />
        ) : null}
        {greeting ? <Text style={[styles.greeting, showMascot && styles.copyWithMascot]}>Halo, {greeting}</Text> : null}

        <Text accessibilityRole="header" style={[styles.title, showMascot && styles.titleWithMascot]}>
          {title}
        </Text>

        {subtitle ? (
          <Text style={[styles.subtitle, showMascot && styles.subtitleWithMascot]}>{subtitle}</Text>
        ) : null}

        {summary?.length ? (
          <View style={[styles.summaryRow, showMascot && styles.copyWithMascot]}>
            {summary.map((item) => {
              const success = item.tone === 'success';
              const danger = item.tone === 'danger';

              return (
                <View
                  key={`${item.value}-${item.label}`}
                  style={[
                    styles.summaryPill,
                    success ? styles.summarySuccess : null,
                    danger ? styles.summaryDanger : null,
                  ]}
                >
                  <Text
                    style={[
                      styles.summaryValue,
                      success ? styles.summarySuccessText : null,
                      danger ? styles.summaryDangerText : null,
                    ]}
                  >
                    {item.value}
                  </Text>
                  <Text
                    style={[
                      styles.summaryLabel,
                      success ? styles.summarySuccessText : null,
                      danger ? styles.summaryDangerText : null,
                    ]}
                  >
                    {item.label}
                  </Text>
                </View>
              );
            })}
          </View>
        ) : null}
      </View>

      {actionLabel && onAction ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          onPress={onAction}
          style={({ pressed }) => [styles.actionButton, pressed && styles.actionButtonPressed]}
        >
          <View pointerEvents="none" accessible={false} style={styles.buttonPattern}>
            <View style={styles.patternCircle} />
            <View style={styles.patternTile} />
            <View style={styles.patternStripe} />
          </View>
          <Text style={styles.actionLabel}>{actionLabel}</Text>
          <Text style={styles.actionArrow}>→</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  hero: {
    backgroundColor: colors.primary,
    paddingHorizontal: spacing.xxl,
    paddingBottom: spacing.xxl + 4,
    borderBottomLeftRadius: radius.xl,
    borderBottomRightRadius: radius.xl,
    overflow: 'hidden',
  },
  accentLayer: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  accentOrb: {
    position: 'absolute',
    top: -70,
    right: -60,
    width: 190,
    height: 190,
    borderRadius: 95,
    backgroundColor: colors.heroOrb,
  },
  accentRing: {
    position: 'absolute',
    top: 22,
    right: -54,
    width: 150,
    height: 150,
    borderRadius: 75,
    borderWidth: 1,
    borderColor: colors.heroRing,
  },
  accentLime: {
    position: 'absolute',
    bottom: -54,
    right: 74,
    width: 110,
    height: 110,
    borderRadius: 55,
    backgroundColor: colors.heroLime,
  },
  mascot: {
    position: 'absolute',
    right: -spacing.xxl - 18,
    bottom: 0,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexShrink: 1,
  },
  brand: {
    color: colors.white,
    fontSize: typography.bodyLarge,
    fontWeight: fontWeights.bold,
  },
  brandDot: {
    color: colors.successSoft,
  },
  rolePill: {
    backgroundColor: colors.successSoft,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 1,
  },
  roleText: {
    color: colors.text,
    fontSize: 11,
    fontWeight: fontWeights.bold,
    letterSpacing: 0.3,
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexShrink: 0,
  },
  bellButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.heroGlass,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.heroGlass,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    color: colors.white,
    fontSize: typography.caption,
    fontWeight: fontWeights.bold,
  },
  greeting: {
    marginTop: spacing.xl,
    color: colors.onBlue,
    fontSize: typography.secondary,
    fontWeight: fontWeights.semibold,
  },
  title: {
    marginTop: spacing.xs + 2,
    color: colors.white,
    fontSize: typography.screenTitle,
    lineHeight: lineHeights.screenTitle,
    fontWeight: fontWeights.bold,
  },
  titleWithMascot: {
    maxWidth: '64%',
  },
  copyWithMascot: { maxWidth: '64%' },
  subtitle: {
    marginTop: spacing.sm,
    maxWidth: 340,
    color: colors.onBlue,
    fontSize: typography.body,
    lineHeight: lineHeights.body,
  },
  subtitleWithMascot: {
    maxWidth: '64%',
  },
  summaryRow: {
    marginTop: spacing.xl,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  summaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 1,
    borderRadius: radius.pill,
    backgroundColor: colors.heroGlass,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm - 1,
  },
  summarySuccess: {
    backgroundColor: colors.successSoft,
  },
  summaryDanger: {
    backgroundColor: colors.dangerSoft,
  },
  summaryValue: {
    color: colors.white,
    fontSize: typography.body,
    fontWeight: fontWeights.bold,
  },
  summaryLabel: {
    color: colors.onBlue,
    fontSize: typography.caption,
    fontWeight: fontWeights.semibold,
  },
  summarySuccessText: {
    color: colors.text,
  },
  summaryDangerText: {
    color: colors.danger,
  },
  actionButton: {
    marginTop: spacing.lg,
    minHeight: 50,
    marginBottom: 4,
    borderRadius: radius.md,
    borderBottomWidth: 5,
    borderBottomColor: '#B8D66A',
    paddingHorizontal: spacing.md,
    backgroundColor: colors.successSoft,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    overflow: 'hidden',
    shadowColor: colors.shadow,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.12,
    shadowRadius: 3,
    elevation: 3,
  },
  actionButtonPressed: {
    marginTop: spacing.lg + 3,
    marginBottom: 1,
    borderBottomWidth: 2,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    elevation: 1,
  },
  buttonPattern: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
  patternCircle: { position: 'absolute', width: 72, height: 72, borderRadius: 36, right: 35, top: -45, backgroundColor: 'rgba(66, 104, 232, 0.14)' },
  patternTile: { position: 'absolute', width: 23, height: 23, borderRadius: 6, right: 17, bottom: -9, backgroundColor: 'rgba(238, 234, 255, 0.9)', transform: [{ rotate: '24deg' }] },
  patternStripe: { position: 'absolute', width: 5, height: 62, right: 87, top: -7, borderRadius: 4, backgroundColor: 'rgba(255, 229, 210, 0.95)', transform: [{ rotate: '24deg' }] },
  actionPressed: {
    opacity: 0.82,
  },
  actionLabel: {
    flexShrink: 1,
    color: colors.text,
    fontSize: typography.body,
    fontWeight: fontWeights.bold,
  },
  actionArrow: {
    color: colors.text,
    fontSize: 20,
    fontWeight: fontWeights.bold,
  },
});
