import type { ReactNode } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Text } from '../../../components/Text';
import { useTabBarScroll } from '../../../core/tab-bar-scroll';
import { EmptyState } from '../components/EmptyState';
import { HistoryCard } from '../components/HistoryCard';
import { ScreenHeader, type ScreenSummaryItem } from '../components/ScreenHeader';
import type { RiwayatSegment } from '../lib/history-tab';
import { sortHistoryByDate } from '../lib/session-sort';
import { colors, fontWeights, radius, spacing, typography } from '../theme';
import type { RiwayatItem } from '../types';

type RiwayatScreenProps = {
  items: RiwayatItem[];
  praktikanName?: string;
  praktikanInitials?: string;
  activeSegment?: RiwayatSegment;
  onChangeSegment?: (segment: RiwayatSegment) => void;
  pendingPermissionCount?: number;
  permissionContent?: ReactNode;
  presensiFallback?: ReactNode;
  syncBanner?: ReactNode;
};

/** Riwayat kehadiran pribadi (SRS-20) dengan kondisi kosong (SRS-23) dan segmen Izin terintegrasi. */
export function RiwayatScreen({
  items,
  praktikanName,
  praktikanInitials,
  activeSegment = 'presensi',
  onChangeSegment,
  pendingPermissionCount = 0,
  permissionContent,
  presensiFallback,
  syncBanner,
}: RiwayatScreenProps) {
  const isEmpty = items.length === 0;
  const onScroll = useTabBarScroll();
  const sortedItems = sortHistoryByDate(items);
  const presentCount = items.filter((item) => item.status === 'hadir').length;
  const absentCount = items.filter((item) => item.status === 'tidak-hadir').length;
  const showSegments = Boolean(onChangeSegment && permissionContent);
  const isPermissionSegment = showSegments && activeSegment === 'izin';

  const summary: ScreenSummaryItem[] | undefined =
    isPermissionSegment || isEmpty || Boolean(presensiFallback)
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
        ];

  const header = (
    <>
      <ScreenHeader
        title={isPermissionSegment ? 'Pengajuan Izin' : 'Riwayat Kehadiran'}
        subtitle={
          isPermissionSegment
            ? 'Ajukan izin dan pantau keputusan menunggu, disetujui, atau ditolak.'
            : 'Pantau presensi sesi dan pengajuan izin praktikummu.'
        }
        greeting={praktikanName}
        initials={praktikanInitials}
        summary={summary}
      />

      {showSegments ? (
        <View style={styles.segmentWrap}>
          <View accessibilityRole="tablist" style={styles.segmentTrack}>
            <Pressable
              testID="riwayat-segment-presensi"
              accessibilityRole="tab"
              accessibilityLabel="Riwayat presensi"
              accessibilityState={{ selected: !isPermissionSegment }}
              onPress={() => onChangeSegment?.('presensi')}
              style={({ pressed }) => [
                styles.segmentButton,
                !isPermissionSegment && styles.segmentButtonActive,
                pressed && styles.segmentPressed,
              ]}
            >
              <Text
                style={[
                  styles.segmentLabel,
                  !isPermissionSegment && styles.segmentLabelActive,
                ]}
              >
                Presensi
              </Text>
            </Pressable>
            <Pressable
              testID="riwayat-segment-izin"
              accessibilityRole="tab"
              accessibilityLabel={
                pendingPermissionCount > 0
                  ? `Pengajuan izin, ${pendingPermissionCount} menunggu`
                  : 'Pengajuan izin'
              }
              accessibilityState={{ selected: isPermissionSegment }}
              onPress={() => onChangeSegment?.('izin')}
              style={({ pressed }) => [
                styles.segmentButton,
                isPermissionSegment && styles.segmentButtonActive,
                pressed && styles.segmentPressed,
              ]}
            >
              <Text
                style={[
                  styles.segmentLabel,
                  isPermissionSegment && styles.segmentLabelActive,
                ]}
              >
                Izin
              </Text>
              {pendingPermissionCount > 0 ? (
                <View
                  style={[
                    styles.segmentBadge,
                    isPermissionSegment && styles.segmentBadgeActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.segmentBadgeText,
                      isPermissionSegment && styles.segmentBadgeTextActive,
                    ]}
                  >
                    {pendingPermissionCount}
                  </Text>
                </View>
              ) : null}
            </Pressable>
          </View>
        </View>
      ) : null}

      {!isPermissionSegment && syncBanner ? (
        <View style={styles.syncBanner}>{syncBanner}</View>
      ) : null}
    </>
  );

  return (
    <View style={styles.screen}>
      {isPermissionSegment ? (
        <ScrollView
          contentContainerStyle={styles.permissionContent}
          keyboardShouldPersistTaps="handled"
          onScroll={onScroll}
          scrollEventThrottle={16}
          showsVerticalScrollIndicator={false}
        >
          {header}
          {permissionContent}
        </ScrollView>
      ) : (
        <FlatList
          data={presensiFallback ? [] : sortedItems}
          keyExtractor={(item) => item.id}
          contentContainerStyle={isEmpty || presensiFallback ? styles.emptyContent : styles.listContent}
          ListHeaderComponent={header}
          ListHeaderComponentStyle={styles.listHeader}
          ListEmptyComponent={
            presensiFallback ? (
              <View style={styles.fallback}>{presensiFallback}</View>
            ) : (
              <EmptyState
                icon="catatan"
                title="Belum ada riwayat"
                message="Catatan kehadiran akan muncul setelah kamu mengikuti sesi praktikum."
              />
            )
          }
          onScroll={onScroll}
          scrollEventThrottle={16}
          ItemSeparatorComponent={() => <View style={styles.separator} />}
          renderItem={({ item }) => <HistoryCard item={item} />}
          showsVerticalScrollIndicator={false}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  segmentWrap: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
  },
  segmentTrack: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: 4,
    gap: 4,
  },
  segmentButton: {
    flex: 1,
    minHeight: 44,
    borderRadius: radius.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
  },
  segmentButtonActive: {
    backgroundColor: colors.primary,
  },
  segmentPressed: {
    opacity: 0.85,
  },
  segmentLabel: {
    color: colors.textMuted,
    fontSize: typography.body,
    fontWeight: fontWeights.bold,
  },
  segmentLabelActive: {
    color: colors.white,
  },
  segmentBadge: {
    minWidth: 20,
    height: 20,
    borderRadius: radius.pill,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primarySoft,
  },
  segmentBadgeActive: {
    backgroundColor: colors.successSoft,
  },
  segmentBadgeText: {
    color: colors.text,
    fontSize: 11,
    fontWeight: fontWeights.bold,
  },
  segmentBadgeTextActive: {
    color: colors.text,
  },
  listHeader: {
    marginHorizontal: -spacing.lg,
    marginBottom: spacing.md,
  },
  syncBanner: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
  },
  permissionContent: {
    paddingBottom: spacing.xxxl,
  },
  fallback: {
    minHeight: 160,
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
  separator: {
    height: spacing.lg,
  },
});
