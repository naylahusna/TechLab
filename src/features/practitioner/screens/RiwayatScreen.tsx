import { FlatList, StyleSheet, View } from 'react-native';

import { EmptyState } from '../components/EmptyState';
import { HistoryCard } from '../components/HistoryCard';
import { ScreenHeader, type ScreenSummaryItem } from '../components/ScreenHeader';
import { sortHistoryByDate } from '../lib/session-sort';
import { colors, spacing } from '../theme';
import type { RiwayatItem } from '../types';

type RiwayatScreenProps = {
  items: RiwayatItem[];
  praktikanName?: string;
  praktikanInitials?: string;
  onBack?: () => void;
};

/** Riwayat kehadiran pribadi (SRS-20) dengan kondisi kosong (SRS-23). */
export function RiwayatScreen({ items, praktikanName, praktikanInitials, onBack }: RiwayatScreenProps) {
  const visibleItems = items.filter(
    (item) => item.status === 'hadir' || item.status === 'tidak-hadir' || item.status === 'izin',
  );
  const isEmpty = visibleItems.length === 0;
  const sortedItems = sortHistoryByDate(visibleItems);
  const presentCount = visibleItems.filter((item) => item.status === 'hadir').length;
  const absentCount = visibleItems.filter((item) => item.status === 'tidak-hadir').length;
  const approvedLeaveCount = visibleItems.filter((item) => item.status === 'izin').length;

  const summary: ScreenSummaryItem[] | undefined = isEmpty
    ? undefined
    : [
        {
          value: String(presentCount),
          label: 'hadir',
          tone: presentCount > 0 ? 'success' : 'light',
        },
        {
          value: String(absentCount),
          label: 'tidak hadir',
          tone: absentCount > 0 ? 'danger' : 'light',
        },
        {
          value: String(approvedLeaveCount),
          label: 'izin diterima',
          tone: approvedLeaveCount > 0 ? 'success' : 'light',
        },
      ];

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title="Riwayat Kehadiran"
        subtitle="Riwayat hadir, tidak hadir, dan izin yang diterima."
        greeting={praktikanName}
        initials={praktikanInitials}
        summary={summary}
        actionLabel={onBack ? 'Kembali ke jadwal' : undefined}
        onAction={onBack}
      />

      <FlatList
        data={sortedItems}
        keyExtractor={(item) => item.id}
        contentContainerStyle={isEmpty ? styles.emptyContent : styles.listContent}
        ListEmptyComponent={
          <EmptyState
            icon="catatan"
            title="Belum ada riwayat"
            message="Riwayat hadir, tidak hadir, dan izin yang diterima akan muncul di sini."
          />
        }
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        renderItem={({ item }) => <HistoryCard item={item} />}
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
    paddingTop: spacing.lg,
    paddingBottom: spacing.xxxl,
  },
  emptyContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xxl,
    paddingBottom: spacing.xxxl,
  },
  separator: {
    height: spacing.lg,
  },
});
