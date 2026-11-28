import { useState } from 'react';
import { useRouter } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Text } from '../../components/Text';
import { colors } from '../../theme/tokens';
import { PracticumHeader } from '../practicum/components/PracticumHeader';
import { EmptyState, ErrorState, LoadingState } from '../practicum/components/StateViews';
import { useMyBills } from './hooks';
import {
  billArchiveNotice,
  billFilterOptions,
  filterBills,
  summarizeBills,
  type BillFilter,
} from './summary';
import {
  billStatusLabels,
  formatIdr,
  formatPaymentDateTime,
  type BillStatus,
} from './types';

function badgeTone(status: BillStatus) {
  switch (status) {
    case 'paid':
      return { backgroundColor: colors.lime, color: colors.success };
    case 'pending':
      return { backgroundColor: colors.paleBlue, color: colors.blue };
    case 'unpaid':
      return { backgroundColor: colors.peach, color: colors.navy };
    default:
      return { backgroundColor: colors.line, color: colors.danger };
  }
}

export function BillListScreen() {
  const router = useRouter();
  const resource = useMyBills();
  const [activeFilter, setActiveFilter] = useState<BillFilter>('all');

  const summary = summarizeBills(resource.data);
  const filteredBills = filterBills(resource.data, activeFilter);
  const activeOutstandingIdr = summary.unpaidTotalIdr + summary.pendingTotalIdr;
  const activeOutstandingCount = summary.unpaidCount + summary.pendingCount;

  return (
    <View style={styles.screen}>
      <PracticumHeader
        title="Tagihan & riwayat."
        eyebrow="Praktikan · Pembayaran denda"
        subtitle="Rincian tagihan dan riwayat percobaan pembayaran persisten dari server."
        onBack={() => {
          if (router.canGoBack()) router.back();
          else router.replace('/profil');
        }}
      />
      <ScrollView contentContainerStyle={styles.content}>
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
                const tone = badgeTone(bill.status);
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
                      <View style={[styles.badge, { backgroundColor: tone.backgroundColor }]}>
                        <Text style={[styles.badgeText, { color: tone.color }]}>
                          {billStatusLabels[bill.status]}
                        </Text>
                      </View>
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
    padding: 16,
    gap: 14,
    paddingBottom: 32,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
  },
  notice: { backgroundColor: colors.lavender, borderRadius: 20, padding: 16 },
  copy: { color: colors.navy, fontSize: 13, lineHeight: 20 },
  summaryGrid: { gap: 10 },
  summaryCard: {
    borderRadius: 24,
    padding: 18,
    gap: 4,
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
  filterRow: { gap: 8, paddingVertical: 2 },
  chip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  chipSelected: {
    backgroundColor: colors.blue,
    borderColor: colors.blue,
  },
  chipLabel: { color: colors.navy, fontSize: 12, fontWeight: '700' },
  chipLabelSelected: { color: colors.white },
  card: {
    backgroundColor: colors.white,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 18,
    gap: 6,
  },
  pressed: { opacity: 0.78 },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  billAmount: { color: colors.navy, fontSize: 20, fontWeight: '800' },
  billTitle: { color: colors.navy, fontSize: 15, fontWeight: '700' },
  badge: { borderRadius: 999, paddingHorizontal: 11, paddingVertical: 4 },
  badgeText: { fontSize: 11, fontWeight: '800' },
  meta: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  paidMeta: { color: colors.success, fontSize: 12, fontWeight: '700', lineHeight: 18 },
  pendingMeta: { color: colors.blue, fontSize: 12, fontWeight: '700', lineHeight: 18 },
  archiveMeta: { color: colors.danger, fontSize: 12, lineHeight: 18 },
});
