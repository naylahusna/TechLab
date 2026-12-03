import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '../../../components/Text';
import { Badge } from '../../practitioner/components/Badge';
import { formatDefaultScheduleLabel } from '../date-input';
import { colors, fontWeights, radius, spacing, typography } from '../theme';
import type { PracticumClass } from '../types';

type ClassCardProps = {
  item: PracticumClass;
  onPress: () => void;
};

export function ClassCard({ item, onPress }: ClassCardProps) {
  const defaultSchedule = formatDefaultScheduleLabel(
    item.defaultWeekday,
    item.defaultStartTime,
    item.defaultEndTime,
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Buka kelas ${item.className}`}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <View style={styles.headerRow}>
        <Text style={styles.courseLabel} numberOfLines={1}>
          {item.courseName}
        </Text>
        <Badge
          label={item.archivedAt ? 'Diarsipkan' : 'Aktif'}
          tone={item.archivedAt ? 'neutral' : 'success'}
        />
      </View>

      <Text style={styles.className} numberOfLines={2}>
        {item.className}
      </Text>

      <Text style={styles.meta}>
        {item.studentIds.length} praktikan · {item.assistantIds.length} asprak
      </Text>

      {defaultSchedule ? (
        <Text style={styles.scheduleMeta}>Jadwal rutin: {defaultSchedule}</Text>
      ) : null}

      <View style={styles.footerRow}>
        <Text style={styles.actionPrompt}>Kelola kelas →</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
    shadowColor: colors.text,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 2,
  },
  pressed: {
    opacity: 0.85,
    transform: [{ scale: 0.995 }],
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  courseLabel: {
    flex: 1,
    color: colors.primary,
    fontSize: typography.caption,
    fontWeight: fontWeights.bold,
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  className: {
    color: colors.text,
    fontSize: typography.bodyLarge,
    fontWeight: fontWeights.bold,
    lineHeight: 22,
  },
  meta: {
    color: colors.textMuted,
    fontSize: typography.secondary,
  },
  scheduleMeta: {
    color: colors.primary,
    fontSize: typography.caption,
    fontWeight: fontWeights.semibold,
  },
  footerRow: {
    marginTop: spacing.xs,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  actionPrompt: {
    color: colors.primary,
    fontSize: typography.secondary,
    fontWeight: fontWeights.bold,
  },
});
