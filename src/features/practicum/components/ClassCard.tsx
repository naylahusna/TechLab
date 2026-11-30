import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '../../../components/Text';
import { Badge } from '../../practitioner/components/Badge';
import { colors, fontWeights, radius, spacing, typography } from '../theme';
import type { PracticumClass } from '../types';

type ClassCardProps = {
  item: PracticumClass;
  onPress: () => void;
};

export function ClassCard({ item, onPress }: ClassCardProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Buka kelas ${item.className}`}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <View style={styles.accentBar} />
      <View style={styles.body}>
        <View style={styles.topRow}>
          <View style={styles.titleBlock}>
            <View style={styles.coursePill}>
              <Text style={styles.coursePillText} numberOfLines={1}>
                {item.courseName}
              </Text>
            </View>
            <Text style={styles.className}>{item.className}</Text>
          </View>
          <Badge
            label={item.archivedAt ? 'Diarsipkan' : 'Aktif'}
            tone={item.archivedAt ? 'neutral' : 'success'}
          />
        </View>

        <View style={styles.bottomRow}>
          <View style={styles.metaPills}>
            <View style={styles.metaPill}>
              <Text style={styles.metaValue}>{item.studentIds.length}</Text>
              <Text style={styles.metaLabel}>Praktikan</Text>
            </View>
            <View style={styles.metaPill}>
              <Text style={styles.metaValue}>{item.assistantIds.length}</Text>
              <Text style={styles.metaLabel}>Asprak</Text>
            </View>
          </View>
          <View style={styles.openChip}>
            <Text style={styles.openChipText}>Kelola ›</Text>
          </View>
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  pressed: { opacity: 0.85, transform: [{ scale: 0.995 }] },
  accentBar: {
    width: 5,
    backgroundColor: colors.primary,
  },
  body: {
    flex: 1,
    padding: spacing.lg,
    gap: spacing.md,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  titleBlock: {
    flex: 1,
    gap: spacing.xs,
  },
  coursePill: {
    alignSelf: 'flex-start',
    backgroundColor: colors.primarySoft,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    maxWidth: '100%',
  },
  coursePillText: {
    color: colors.primary,
    fontSize: 11,
    fontWeight: fontWeights.bold,
  },
  className: {
    color: colors.text,
    fontSize: 17,
    fontWeight: fontWeights.bold,
  },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingTop: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  metaPills: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexWrap: 'wrap',
  },
  metaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.background,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 5,
  },
  metaValue: {
    color: colors.text,
    fontSize: typography.caption,
    fontWeight: fontWeights.bold,
  },
  metaLabel: {
    color: colors.textMuted,
    fontSize: typography.caption,
    fontWeight: fontWeights.semibold,
  },
  openChip: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  openChipText: {
    color: colors.primary,
    fontSize: typography.caption,
    fontWeight: fontWeights.bold,
  },
});
