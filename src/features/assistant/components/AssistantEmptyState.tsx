import { StyleSheet, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';

import { Text } from '../../../components/Text';
import { colors, fontWeights, lineHeights, radius, spacing, typography } from '../theme';

export type EmptyStateKind = 'jadwal' | 'rekap' | 'peserta' | 'filter';

type AssistantEmptyStateProps = {
  kind: EmptyStateKind;
  customTitle?: string;
  customMessage?: string;
};

const EMPTY_STATE_CONFIG: Record<
  EmptyStateKind,
  { title: string; message: string; badge: string }
> = {
  jadwal: {
    title: 'Jadwalmu belum tersedia',
    message: 'Sesi praktikum yang ditugaskan akan muncul di sini. Jika penugasan belum terlihat, konfirmasi ke Aslab.',
    badge: 'MENUNGGU JADWAL',
  },
  rekap: {
    title: 'Belum Ada Rekap Sesi',
    message: 'Rekap tampil setelah sesi dibuka atau ditutup.',
    badge: 'REKAP KOSONG',
  },
  peserta: {
    title: 'Belum Ada Peserta Terdaftar',
    message: 'Sesi praktikum ini belum memiliki praktikan yang terdaftar.',
    badge: 'PESERTA KOSONG',
  },
  filter: {
    title: 'Tidak Ada Peserta yang Cocok',
    message: 'Tidak ada peserta praktikum yang cocok dengan filter kehadiran ini.',
    badge: 'FILTER KOSONG',
  },
};

export function AssistantEmptyState({
  kind,
  customTitle,
  customMessage,
}: AssistantEmptyStateProps) {
  const config = EMPTY_STATE_CONFIG[kind];
  const title = customTitle ?? config.title;
  const message = customMessage ?? config.message;
  const isSchedule = kind === 'jadwal';

  return (
    <View style={isSchedule ? styles.folderShell : undefined}>
      {isSchedule && <View accessible={false} style={styles.folderTab} />}
      <View style={[styles.container, isSchedule && styles.scheduleContainer]}>
        {isSchedule && (
          <View accessible={false} style={styles.calendarIcon}>
            <Svg width={30} height={30} viewBox="0 0 24 24" fill="none">
              <Rect x={4} y={5} width={16} height={16} rx={3} stroke={colors.primary} strokeWidth={1.7} />
              <Path d="M8 3v4m8-4v4M4 11h16m-12 4h3m-3 3h6" stroke={colors.primary} strokeWidth={1.7} strokeLinecap="round" />
            </Svg>
          </View>
        )}
        <View style={[styles.badgeContainer, isSchedule && styles.scheduleBadge]}>
          <Text style={styles.badgeText}>{config.badge}</Text>
        </View>
        <Text accessibilityRole="header" style={[styles.title, isSchedule && styles.scheduleTitle]}>
          {title}
        </Text>
        <Text style={styles.message}>{message}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  folderShell: { position: 'relative', marginTop: spacing.sm, paddingTop: spacing.sm },
  folderTab: {
    position: 'absolute', top: 0, left: spacing.xl, width: 96, height: 24,
    borderTopLeftRadius: radius.md, borderTopRightRadius: radius.md, backgroundColor: colors.successSoft,
  },
  scheduleContainer: { borderRadius: radius.xl, paddingVertical: spacing.xxxl, gap: spacing.md },
  scheduleTitle: { fontSize: typography.title, lineHeight: lineHeights.title },
  calendarIcon: {
    width: 64, height: 64, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.primarySoft,
  },
  scheduleBadge: { backgroundColor: colors.successSoft, marginBottom: 0 },
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.xxl,
    paddingHorizontal: spacing.lg,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  badgeContainer: {
    backgroundColor: colors.neutralSoft,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radius.pill,
    marginBottom: spacing.xs,
  },
  badgeText: {
    fontSize: typography.caption,
    fontWeight: fontWeights.bold,
    color: colors.neutral,
    letterSpacing: 0.8,
  },
  title: {
    fontSize: typography.bodyLarge,
    fontWeight: fontWeights.bold,
    color: colors.text,
    textAlign: 'center',
  },
  message: {
    fontSize: typography.body,
    lineHeight: lineHeights.body,
    color: colors.textMuted,
    textAlign: 'center',
    maxWidth: 320,
  },
});
