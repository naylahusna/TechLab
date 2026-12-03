import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from '../../../components/Text';
import { SESSION_STATUS_META } from '../lib/status';
import { colors, fontWeights, radius, spacing, typography } from '../theme';
import type { SessionListItem } from '../types';
import { Badge } from './Badge';

type SessionCardProps = {
  session: SessionListItem;
  onOpenAttendance: () => void;
  onOpenDetails: () => void;
};

export function SessionCard({ session, onOpenAttendance, onOpenDetails }: SessionCardProps) {
  const status = SESSION_STATUS_META[session.status];
  const isOpen = session.status === 'dibuka';

  return (
    <View style={styles.folderShell}>
      <View style={[styles.folderTab, isOpen ? styles.folderTabOpen : styles.folderTabQuiet]} />
      <View style={[styles.card, isOpen ? styles.cardHighlight : styles.cardQuiet]}>
      <View style={styles.header}>
        <View style={styles.titleGroup}>
          <Text style={styles.meeting}>{session.meetingLabel}</Text>
          <Text style={styles.title} numberOfLines={2}>{session.practicalName}</Text>
        </View>
        <Badge label={status.label} tone={status.tone} />
      </View>

      <View style={styles.locationRow}>
        <View style={[styles.metaDot, isOpen && styles.metaDotOpen]} />
        <Text style={styles.meta} numberOfLines={1}>{session.className}</Text>
        <Text style={styles.metaDivider}>·</Text>
        <Text style={styles.meta} numberOfLines={1}>{session.lab}</Text>
      </View>

      <View style={styles.footer}>
        <View style={styles.dateGroup}>
          <Text style={styles.metaIcon}>▦</Text>
          <Text style={styles.date}>{session.dateLabel}</Text>
        </View>
        <View style={styles.timeGroup}>
          <Text style={styles.metaIcon}>◷</Text>
          <Text style={styles.time}>{session.timeRangeLabel}</Text>
        </View>
      </View>

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Buka presensi ${session.practicalName}`}
          onPress={onOpenAttendance}
          style={({ pressed }) => [
            styles.attendanceButton,
            pressed && styles.attendanceButtonPressed,
          ]}
        >
          <View pointerEvents="none" accessible={false} style={styles.buttonPattern}>
            <View style={styles.patternCircle} />
            <View style={styles.patternTile} />
            <View style={styles.patternStripe} />
          </View>
          <Text style={styles.attendanceLabel}>Buka presensi</Text>
          <Text style={styles.attendanceArrow}>→</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Lihat detail ${session.practicalName}`}
          onPress={onOpenDetails}
          style={({ pressed }) => [styles.detailsButton, pressed && styles.pressed]}
        >
          <Text style={styles.detailsLabel}>Lihat detail sesi</Text>
        </Pressable>
      </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  folderShell: {
    position: 'relative',
    marginTop: 8,
    paddingTop: 7,
  },
  folderTab: {
    position: 'absolute',
    top: 0,
    left: 18,
    width: 88,
    height: 17,
    borderTopLeftRadius: 10,
    borderTopRightRadius: 10,
  },
  folderTabOpen: {
    backgroundColor: '#D9F58A',
  },
  folderTabQuiet: {
    backgroundColor: '#D9F58A',
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
    shadowColor: colors.shadow,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 2,
  },
  cardHighlight: { borderWidth: 1.5, borderColor: colors.borderHighlight },
  cardQuiet: { borderColor: colors.border, shadowOpacity: 0.025, elevation: 1 },
  header: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.sm },
  titleGroup: { flex: 1, gap: 4 },
  meeting: { fontSize: typography.caption, fontWeight: fontWeights.bold, letterSpacing: 0.7, textTransform: 'uppercase', color: colors.primary },
  title: { fontSize: 19, lineHeight: 24, fontWeight: fontWeights.bold, color: colors.text },
  locationRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  metaDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.disabled },
  metaDotOpen: { backgroundColor: colors.success },
  metaDivider: { color: colors.textMuted, fontSize: typography.secondary },
  meta: { flexShrink: 1, fontSize: typography.secondary, color: colors.textMuted },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border },
  dateGroup: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 7 },
  timeGroup: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  metaIcon: { color: colors.primary, fontSize: 15, fontWeight: fontWeights.bold },
  date: { flex: 1, fontSize: typography.secondary, color: colors.textMuted },
  time: { fontSize: typography.secondary, fontWeight: fontWeights.semibold, color: colors.textBody },
  actions: { gap: 2, marginTop: spacing.xs },
  attendanceButton: {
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
    overflow: 'hidden',
    shadowColor: colors.shadow,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.12,
    shadowRadius: 3,
    elevation: 3,
  },
  attendanceButtonPressed: {
    marginTop: 3,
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
  attendanceLabel: { fontSize: typography.body, fontWeight: fontWeights.bold, color: colors.text },
  attendanceArrow: { fontSize: typography.bodyLarge, fontWeight: fontWeights.semibold, color: colors.text },
  detailsButton: { alignSelf: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  detailsLabel: { fontSize: typography.secondary, fontWeight: fontWeights.semibold, color: colors.link },
  pressed: { opacity: 0.76 },
});
