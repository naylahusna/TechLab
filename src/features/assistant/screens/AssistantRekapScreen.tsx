import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '../../../components/Text';
import { useTabBarScroll } from '../../../core/tab-bar-scroll';
import { ScreenHeader } from '../../practitioner/components/ScreenHeader';
import { AssistantBadge } from '../components/AssistantBadge';
import { AssistantEmptyState } from '../components/AssistantEmptyState';
import { getSessionStatusTone } from '../lib/assistant-mapping';
import { sortAssistantRecaps } from '../lib/session-sort';
import { colors, fontWeights, radius, spacing, typography } from '../theme';
import type { SessionWithSummary } from '../types';

type AssistantRekapScreenProps = {
  items: SessionWithSummary[];
  assistantName?: string;
  assistantInitials?: string;
  onSelectSession: (sessionId: string) => void;
};

export function AssistantRekapScreen({
  items,
  assistantName,
  assistantInitials,
  onSelectSession,
}: AssistantRekapScreenProps) {
  const sortedItems = sortAssistantRecaps(items);
  const onScroll = useTabBarScroll();
  const insets = useSafeAreaInsets();
  const isEmpty = sortedItems.length === 0;

  const totalAttendees = sortedItems.reduce((acc, curr) => acc + curr.summary.present, 0);
  const totalStudents = sortedItems.reduce((acc, curr) => acc + curr.summary.total, 0);

  const summary = isEmpty
    ? undefined
    : [
        { value: String(sortedItems.length), label: 'sesi' },
        {
          value: `${totalAttendees}/${totalStudents}`,
          label: 'hadir',
          tone: totalAttendees > 0 ? ('success' as const) : ('light' as const),
        },
      ];

  return (
    <View style={styles.screen}>
      <FlatList
        data={sortedItems}
        keyExtractor={(item) => item.session.id}
        contentContainerStyle={[
          isEmpty ? styles.emptyContent : styles.listContent,
          { paddingBottom: 74 + insets.bottom + spacing.xl },
        ]}
        ListHeaderComponent={
          <ScreenHeader
            title="Rekap Kehadiran"
            subtitle="Pantau kehadiran pada sesi yang sudah dibuka atau ditutup."
            roleLabel="Asprak"
            greeting={assistantName}
            initials={assistantInitials}
            summary={summary}
          />
        }
        ListHeaderComponentStyle={styles.listHeader}
        ListEmptyComponent={<AssistantEmptyState kind="rekap" />}
        onScroll={onScroll}
        scrollEventThrottle={16}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        renderItem={({ item }) => {
          const tone = getSessionStatusTone(item.session.status);

          return (
            <View style={styles.folderShell}>
              <View pointerEvents="none" accessible={false} style={styles.folderTab} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Rekap ${item.session.practicalName}`}
              onPress={() => onSelectSession(item.session.id)}
              style={({ pressed }) => [styles.card, pressed && styles.pressed]}
            >
              <View style={styles.cardHeader}>
                <Text style={styles.meeting}>{item.session.meetingLabel}</Text>
                <AssistantBadge label={item.session.statusLabel} tone={tone} />
              </View>

              <Text style={styles.title}>{item.session.practicalName}</Text>

              <View style={styles.metaRow}>
                <Text style={styles.metaText}>{item.session.className}</Text>
                <Text style={styles.metaText}>{item.session.lab}</Text>
                <Text style={styles.metaDate}>{item.session.dateLabel}</Text>
              </View>

              <View style={styles.summaryBox}>
                <View style={styles.summaryItem}>
                  <Text style={styles.summaryValue}>{item.summary.total}</Text>
                  <Text style={styles.summaryLabel}>Total</Text>
                </View>
                <View style={styles.divider} />
                <View style={styles.summaryItem}>
                  <Text style={[styles.summaryValue, styles.presentValue]}>
                    {item.summary.present}
                  </Text>
                  <Text style={styles.summaryLabel}>Hadir</Text>
                </View>
                <View style={styles.divider} />
                <View style={styles.summaryItem}>
                  <Text style={[styles.summaryValue, styles.notPresentValue]}>
                    {item.summary.notPresent}
                  </Text>
                  <Text style={styles.summaryLabel}>Belum hadir</Text>
                </View>
              </View>

              <View style={styles.cardFooter}>
                <Text style={styles.detailLink}>Lihat detail & daftar peserta →</Text>
              </View>
            </Pressable>
            </View>
          );
        }}
        showsVerticalScrollIndicator={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  listHeader: { marginHorizontal: -spacing.lg, marginBottom: spacing.lg },
  folderShell: { position: 'relative', marginTop: 8, paddingTop: 7 },
  folderTab: { position: 'absolute', top: 0, left: 18, width: 88, height: 17, borderTopLeftRadius: 10, borderTopRightRadius: 10, backgroundColor: '#D9F58A' },
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxxl,
  },
  emptyContent: {
    flexGrow: 1,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxxl,
  },
  separator: {
    height: spacing.lg,
  },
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
  cardHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  meeting: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: '60%',
    fontSize: typography.caption,
    lineHeight: 18,
    letterSpacing: 0.5,
    fontWeight: fontWeights.bold,
    color: colors.primary,
    textTransform: 'uppercase',
  },
  title: {
    fontSize: 20,
    lineHeight: 26,
    fontWeight: fontWeights.bold,
    color: colors.text,
  },
  metaRow: {
    gap: 4,
  },
  metaText: {
    fontSize: typography.secondary,
    lineHeight: 19,
    color: colors.textMuted,
  },
  metaDate: {
    fontSize: typography.caption,
    lineHeight: 18,
    fontWeight: fontWeights.semibold,
    color: colors.primary,
    marginTop: 2,
  },
  summaryBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.sm,
    marginTop: spacing.xs,
  },
  summaryItem: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    gap: 2,
  },
  summaryLabel: {
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'center',
    color: colors.textMuted,
  },
  summaryValue: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: fontWeights.bold,
    color: colors.text,
  },
  presentValue: {
    color: colors.success,
  },
  notPresentValue: {
    color: colors.danger,
  },
  divider: {
    width: 1,
    height: 24,
    backgroundColor: colors.border,
  },
  cardFooter: {
    marginTop: spacing.xs,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  detailLink: {
    fontSize: typography.secondary,
    lineHeight: 20,
    fontWeight: fontWeights.bold,
    color: colors.primary,
  },
});
