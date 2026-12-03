import { FlatList, StyleSheet, View } from 'react-native';

import { EmptyState } from '../components/EmptyState';
import { ScreenHeader, type ScreenSummaryItem } from '../components/ScreenHeader';
import { SessionCard } from '../components/SessionCard';
import { useTabBarScroll } from '../../../core/tab-bar-scroll';
import { sortSessionsForSchedule } from '../lib/session-sort';
import { colors, spacing } from '../theme';
import type { SessionListItem } from '../types';

type JadwalScreenProps = {
  sessions: SessionListItem[];
  praktikanName?: string;
  praktikanInitials?: string;
  onOpenAttendance: (sessionId: string) => void;
  onOpenSession: (sessionId: string) => void;
};

/** Jadwal praktikum milik praktikan (SRS-05) dengan kondisi kosong (SRS-23). */
export function JadwalScreen({
  sessions,
  praktikanName,
  praktikanInitials,
  onOpenAttendance,
  onOpenSession,
}: JadwalScreenProps) {
  const isEmpty = sessions.length === 0;
  const onScroll = useTabBarScroll();
  const sortedSessions = sortSessionsForSchedule(sessions);
  const openCount = sessions.filter((session) => session.status === 'dibuka').length;

  const summary: ScreenSummaryItem[] | undefined = isEmpty
    ? undefined
    : [
        { value: String(sessions.length), label: 'sesi' },
        {
          value: String(openCount),
          label: 'dibuka',
          tone: openCount > 0 ? 'success' : 'light',
        },
      ];

  return (
    <View style={styles.screen}>
      <FlatList
        data={sortedSessions}
        keyExtractor={(item) => item.id}
        contentContainerStyle={isEmpty ? styles.emptyContent : styles.listContent}
        ListHeaderComponent={
          <ScreenHeader
            title="Jadwal Praktikum"
            showMascot
            subtitle="Pilih sesi untuk melihat status dan melakukan presensi."
            greeting={praktikanName}
            initials={praktikanInitials}
            summary={summary}
          />
        }
        ListHeaderComponentStyle={styles.listHeader}
        onScroll={onScroll}
        scrollEventThrottle={16}
        ListEmptyComponent={
          <EmptyState
            icon="jadwal"
            title="Belum ada jadwal"
            message="Saat ini belum ada sesi praktikum yang terdaftar untukmu."
          />
        }
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        renderItem={({ item }) => (
          <SessionCard
            session={item}
            onOpenAttendance={() => onOpenAttendance(item.id)}
            onOpenDetails={() => onOpenSession(item.id)}
          />
        )}
        showsVerticalScrollIndicator={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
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
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxxl,
  },
  listHeader: { marginHorizontal: -spacing.lg, marginBottom: spacing.lg },
  separator: {
    height: spacing.lg,
  },
});
