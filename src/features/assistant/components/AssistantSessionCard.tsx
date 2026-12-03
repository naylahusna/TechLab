import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '../../../components/Text';
import { getSessionStatusTone } from '../lib/assistant-mapping';
import { colors, fontWeights, radius, spacing, typography } from '../theme';
import type { AssistantSessionItem } from '../types';
import { AssistantBadge } from './AssistantBadge';

type AssistantSessionCardProps = {
  session: AssistantSessionItem;
  onPress: () => void;
};

export function AssistantSessionCard({
  session,
  onPress,
}: AssistantSessionCardProps) {
  const tone = getSessionStatusTone(session.status);

  return (
    <View style={styles.folderShell}>
      <View pointerEvents="none" accessible={false} style={styles.folderTab} />
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Sesi ${session.practicalName}, ${session.meetingLabel}`}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <View style={styles.headerRow}>
        <Text style={styles.meeting}>{session.meetingLabel}</Text>
        <AssistantBadge label={session.statusLabel} tone={tone} />
      </View>

      <Text style={styles.title}>{session.practicalName}</Text>

      <View style={styles.locationGroup}>
        <Text style={styles.locationText}>{session.className}</Text>
        <Text style={styles.locationText}>{session.lab}</Text>
      </View>

      <View style={styles.scheduleBox}>
        <View style={styles.scheduleColumn}>
          <Text style={styles.metaLabel}>TANGGAL</Text>
          <Text style={styles.metaValue}>{session.dateLabel}</Text>
        </View>
        <View style={styles.scheduleColumn}>
          <Text style={styles.metaLabel}>WAKTU</Text>
          <Text style={styles.metaValue}>{session.timeRangeLabel}</Text>
        </View>
      </View>
      <View style={styles.participantPill}>
        <Text style={styles.participantText}>{session.studentCount} praktikan terdaftar</Text>
      </View>

      <View style={styles.footerRow}>
        <Text style={styles.actionPrompt}>Kelola sesi praktikum →</Text>
      </View>
    </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  folderShell: { position: 'relative', marginTop: 8, paddingTop: 7 },
  folderTab: { position: 'absolute', top: 0, left: 18, width: 88, height: 17, borderTopLeftRadius: 10, borderTopRightRadius: 10, backgroundColor: '#D9F58A' },
  locationGroup: { gap: 3 },
  locationText: { color: colors.textMuted, fontSize: 13, lineHeight: 19 },
  scheduleBox: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, backgroundColor: colors.primarySoft, borderRadius: 12, padding: 12 },
  scheduleColumn: { flexGrow: 1, flexBasis: 110, gap: 4 },
  participantPill: { alignSelf: 'flex-start', borderRadius: radius.sm, backgroundColor: colors.background, paddingHorizontal: 10, paddingVertical: 6 },
  participantText: { color: colors.textMuted, fontSize: 12, lineHeight: 18, fontWeight: fontWeights.semibold },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    gap: spacing.md,
  },
  pressed: {
    opacity: 0.85,
    transform: [{ scale: 0.995 }],
  },
  headerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  meeting: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: '60%',
    fontSize: typography.caption,
    lineHeight: 18,
    fontWeight: fontWeights.bold,
    color: colors.primary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  title: {
    fontSize: typography.title,
    fontWeight: fontWeights.bold,
    color: colors.text,
    lineHeight: 26,
  },
  metaLabel: {
    fontSize: 10,
    lineHeight: 15,
    letterSpacing: 0.6,
    fontWeight: fontWeights.bold,
    color: colors.textMuted,
  },
  metaValue: {
    fontSize: typography.secondary,
    lineHeight: 20,
    fontWeight: fontWeights.semibold,
    color: colors.text,
  },
  footerRow: {
    marginTop: spacing.xs,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  actionPrompt: {
    fontSize: typography.secondary,
    fontWeight: fontWeights.bold,
    color: colors.primary,
  },
});
