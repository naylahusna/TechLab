import { useState } from 'react';
import { useRouter } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { StatusChip } from '../../components/StatusChip';
import { Text } from '../../components/Text';
import { useTabBarScroll } from '../../core/tab-bar-scroll';
import { roleLabels } from '../../core/roles';
import { colors, radius, spacing } from '../../theme/tokens';
import { useAuth } from '../auth/AuthProvider';
import { PracticumHeader } from '../practicum/components/PracticumHeader';
import { EmptyState, ErrorState, LoadingState } from '../practicum/components/StateViews';
import { initialsFor } from '../practicum/profile-view';
import { ScreenHeader } from '../practitioner/components/ScreenHeader';
import { useMyBills } from './hooks';
import {
  billArchiveNotice,
  billFilterOptions,
  billStatusTone,
  filterBills,
  summarizeBills,
  type BillFilter,
} from './summary';
import { billStatusLabels, formatIdr, formatPaymentDateTime } from './types';

export function BillListScreen({ embeddedInTab = false }: { embeddedInTab?: boolean }) {
  const router = useRouter();
  const { profile } = useAuth();
  const resource = useMyBills();
  const [activeFilter, setActiveFilter] = useState<BillFilter>('all');

  const summary = summarizeBills(resource.data);
  const filteredBills = filterBills(resource.data, activeFilter);
  const onScroll = useTabBarScroll();
  const activeOutstandingIdr = summary.unpaidTotalIdr + summary.pendingTotalIdr;
  const activeOutstandingCount = summary.unpaidCount + summary.pendingCount;

  return (
    <View style={styles.screen}>
      {embeddedInTab ? (
        <ScreenHeader
          title="Tagihan & Riwayat"
          subtitle="Pantau denda keterlambatan, checkout Midtrans Sandbox, dan riwayat pembayaran terverifikasi."
          roleLabel={profile ? roleLabels[profile.role] : 'Praktikan'}
          greeting={profile?.name}
          initials={profile ? initialsFor(profile.name) : undefined}
        />
      ) : (
        <PracticumHeader
          title="Tagihan & riwayat."
          eyebrow="Praktikan · Pembayaran denda"
          subtitle="Rincian tagihan dan riwayat percobaan pembayaran persisten dari server."
          onBack={() => {
            if (router.canGoBack()) router.back();
            else router.replace('/profil');
          }}
        />
      )}
      <ScrollView contentContainerStyle={styles.content} onScroll={onScroll} scrollEventThrottle={16}>
        {resource.status === 'loading' && <LoadingState message="Memuat daftar tagihan…" />}
        {resource.status === 'error' && (
          <ErrorState
            message={resource.error ?? 'Gagal memuat daftar tagihan.'}
            onRetry={resource.retry}
          />
        )}
        {resource.cached && (
          <View style={styles.notice}>
            <Text style={styles.copy}>
              Menampilkan data tersimpan di perangkat. Sambungkan internet untuk melihat status
              tagihan terbaru dari server.
            </Text>
          </View>
        )}
        {resource.status === 'ready' && (
          <>
            <View style={styles.summaryGrid}>
              <View style={[styles.summaryCard, styles.summaryPrimary]}>
                <Text style={styles.eyebrow}>PERLU DIBAYAR</Text>
                <Text style={styles.totalAmount}>{formatIdr(activeOutstandingIdr)}</Text>
                <Text style={styles.meta}>
                  {activeOutstandingCount} tagihan ({summary.unpaidCount} belum lunas ·{' '}
                  {summary.pendingCount} pending)
                </Text>
              </View>
              <View style={[styles.summaryCard, styles.summaryPaid]}>
                <Text style={styles.eyebrow}>LUNAS TERVERIFIKASI</Text>
                <Text style={styles.paidAmount}>{formatIdr(summary.paidTotalIdr)}</Text>
                <Text style={styles.meta}>
                  {summary.paidCount} lunas · {summary.voidCount} dibatalkan
                </Text>
              </View>
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterRow}
            >
              {billFilterOptions.map((option) => {
                const selected = option.key === activeFilter;
                const count = filterBills(resource.data, option.key).length;
                return (
                  <Pressable
                    key={option.key}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => setActiveFilter(option.key)}
                    style={({ pressed }) => [
                      styles.chip,
                      selected && styles.chipSelected,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={[styles.chipLabel, selected && styles.chipLabelSelected]}>
                      {option.label} ({count})
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {resource.data.length === 0 ? (
              <EmptyState
                title="Belum ada tagihan denda"
                message="Tagihan denda keterlambatan dan riwayat pembayaran kamu akan muncul otomatis di sini."
              />
            ) : filteredBills.length === 0 ? (
              <EmptyState
                title="Tidak ada tagihan di filter ini"
                message="Pilih filter status lain untuk melihat seluruh riwayat tagihan kamu."
                actionLabel="Tampilkan semua"
                onAction={() => setActiveFilter('all')}
              />
            ) : (
              filteredBills.map((bill) => {
                const archiveNote = billArchiveNotice(bill);
                return (
                  <Pressable
                    key={bill.billId}
                    accessibilityRole="button"
                    accessibilityLabel={`Buka tagihan ${bill.archiveLabel ?? bill.billId}`}
                    onPress={() => router.push(`/tagihan/${bill.billId}`)}
                    style={({ pressed }) => [styles.card, pressed && styles.pressed]}
                  >
                    <View style={styles.rowBetween}>
                      <Text style={styles.billAmount}>{formatIdr(bill.amountIdr)}</Text>
                      <StatusChip
                        label={billStatusLabels[bill.status]}
                        tone={billStatusTone(bill.status)}
                      />
                    </View>
                    <Text style={styles.billTitle}>
                      {bill.archiveLabel || 'Denda Keterlambatan Praktikum'}
                    </Text>
                    <Text style={styles.meta}>
                      Tanggal tagihan · {formatPaymentDateTime(bill.createdAt)}
                    </Text>
                    {bill.paidAt ? (
                      <Text style={styles.paidMeta}>
                        Lunas · {formatPaymentDateTime(bill.paidAt)}
                        {bill.paymentType ? ` · ${bill.paymentType}` : ''}
                      </Text>
                    ) : bill.activeOrderId ? (
                      <Text style={styles.pendingMeta}>
                        Sesi aktif · {bill.activeOrderId}
                      </Text>
                    ) : null}
                    {archiveNote ? (
                      <Text style={styles.archiveMeta} numberOfLines={2}>
                        {archiveNote}
                      </Text>
                    ) : null}
                  </Pressable>
                );
              })
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: {
    padding: spacing.lg,
    gap: spacing.md,
    paddingBottom: spacing.xxxl,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
  },
  notice: { backgroundColor: colors.lavender, borderRadius: radius.lg, padding: spacing.lg },
  copy: { color: colors.navy, fontSize: 13, lineHeight: 20 },
  summaryGrid: { gap: spacing.md },
  summaryCard: {
    borderRadius: radius.xl,
    padding: spacing.xl,
    gap: spacing.xs,
    borderWidth: 1,
  },
  summaryPrimary: {
    backgroundColor: colors.lime,
    borderColor: '#DBEEA0',
  },
  summaryPaid: {
    backgroundColor: colors.white,
    borderColor: colors.line,
  },
  eyebrow: { color: colors.navy, fontSize: 11, fontWeight: '800', letterSpacing: 0.9 },
  totalAmount: { color: colors.navy, fontSize: 28, fontWeight: '800', letterSpacing: -0.5 },
  paidAmount: { color: colors.success, fontSize: 24, fontWeight: '800', letterSpacing: -0.4 },
  filterRow: { gap: spacing.sm, paddingVertical: 2 },
  chip: {
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  chipSelected: {
    backgroundColor: colors.blue,
    borderColor: colors.blue,
  },
  chipLabel: { color: colors.navy, fontSize: 12, fontWeight: '700' },
  chipLabelSelected: { color: colors.white },
  card: {
    backgroundColor: colors.white,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.xl,
    gap: spacing.sm,
  },
  pressed: { opacity: 0.78 },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  billAmount: { color: colors.navy, fontSize: 20, fontWeight: '800' },
  billTitle: { color: colors.navy, fontSize: 15, fontWeight: '700' },
  meta: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  paidMeta: { color: colors.success, fontSize: 12, fontWeight: '700', lineHeight: 18 },
  pendingMeta: { color: colors.blue, fontSize: 12, fontWeight: '700', lineHeight: 18 },
  archiveMeta: { color: colors.danger, fontSize: 12, lineHeight: 18 },
});
