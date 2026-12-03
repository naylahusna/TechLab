import { FlatList, StyleSheet, View } from 'react-native';

import { useTabBarScroll } from '../../../core/tab-bar-scroll';
import { ScreenHeader, type ScreenSummaryItem } from '../../practitioner/components/ScreenHeader';
import { AssistantEmptyState } from '../components/AssistantEmptyState';
import { AssistantSessionCard } from '../components/AssistantSessionCard';
import { sortAssistantSessions } from '../lib/session-sort';
import { colors, spacing } from '../theme';
import type { AssistantSessionItem } from '../types';

type AssistantJadwalScreenProps = {
  sessions: AssistantSessionItem[];
  assistantName?: string;
  assistantInitials?: string;
  onOpenSession: (sessionId: string) => void;
  onManageClasses?: () => void;
};

export function AssistantJadwalScreen({
  sessions,
  assistantName,
  assistantInitials,
  onOpenSession,
  onManageClasses,
}: AssistantJadwalScreenProps) {
  const isEmpty = sessions.length === 0;
  const onScroll = useTabBarScroll();
  const sortedSessions = sortAssistantSessions(sessions);
  const openCount = sessions.filter((session) => session.status === 'open').length;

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
            title="Selamat datang!"
            showMascot
            roleLabel="Asprak"
            greeting={assistantName}
            initials={assistantInitials}
            summary={summary}
            actionLabel={onManageClasses ? 'Kelas & jadwal saya' : undefined}
            onAction={onManageClasses}
          />
        }
        ListHeaderComponentStyle={styles.listHeader}
        onScroll={onScroll}
        scrollEventThrottle={16}
        ListEmptyComponent={<AssistantEmptyState kind="jadwal" />}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        renderItem={({ item }) => (
          <AssistantSessionCard
            session={item}
            onPress={() => onOpenSession(item.id)}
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
