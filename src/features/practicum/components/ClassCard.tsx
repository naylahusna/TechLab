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
    <View style={styles.folderShell}>
      <View pointerEvents="none" accessible={false} style={styles.folderTab} />
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Buka kelas ${item.className}`}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <View style={styles.headerRow}>
        <Text style={styles.courseLabel}>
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

      <View style={styles.countRow}>
        <View style={styles.countPill}><Text style={styles.meta}>{item.studentIds.length} praktikan</Text></View>
        <View style={styles.countPill}><Text style={styles.meta}>{item.assistantIds.length} asprak</Text></View>
      </View>

      {defaultSchedule ? (
        <Text style={styles.scheduleMeta}>{defaultSchedule}</Text>
      ) : null}

      <View style={styles.footerRow}>
        <Text style={styles.actionPrompt}>Kelola kelas →</Text>
      </View>
    </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  folderShell: { position: 'relative', marginTop: 8, paddingTop: 7 },
  folderTab: { position: 'absolute', top: 0, left: 18, width: 88, height: 17, borderTopLeftRadius: 10, borderTopRightRadius: 10, backgroundColor: '#D9F58A' },
  countRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  countPill: { backgroundColor: colors.background, borderRadius: radius.sm, paddingHorizontal: 10, paddingVertical: 6 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    gap: spacing.md,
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
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  courseLabel: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: '60%',
    color: colors.primary,
    fontSize: typography.caption,
    lineHeight: 18,
    fontWeight: fontWeights.bold,
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  className: {
    color: colors.text,
    fontSize: 19,
    fontWeight: fontWeights.bold,
    lineHeight: 26,
  },
  meta: {
    color: colors.textMuted,
    fontSize: typography.secondary,
    lineHeight: 18,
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
