import { useRouter } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Text } from '../../components/Text';
import { colors } from '../../theme/tokens';
import { PracticumHeader } from '../practicum/components/PracticumHeader';
import { EmptyState, ErrorState, LoadingState } from '../practicum/components/StateViews';
import { useMyBills } from './hooks';
import {
  billStatusLabels,
  formatIdr,
  formatPaymentDateTime,
  isPayableBill,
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

  const payableBills = resource.data.filter(isPayableBill);
  const totalUnpaidIdr = payableBills.reduce((sum, bill) => sum + bill.amountIdr, 0);

  return (
    <View style={styles.screen}>
      <PracticumHeader
        title="Tagihan denda."
        eyebrow="Praktikan · Midtrans Sandbox"
        subtitle="Pantau dan bayar tagihan denda keterlambatan secara resmi."
        onBack={() => {
          if (router.canGoBack()) router.back();
          else router.replace('/jadwal');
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
            <View style={styles.summaryCard}>
              <Text style={styles.eyebrow}>TOTAL BELUM LUNAS</Text>
              <Text style={styles.totalAmount}>{formatIdr(totalUnpaidIdr)}</Text>
              <Text style={styles.meta}>
                {payableBills.length} tagihan aktif · {resource.data.length} total tagihan tercatat
              </Text>
            </View>

            {resource.data.length === 0 ? (
              <EmptyState
                title="Belum ada tagihan denda"
                message="Tagihan denda keterlambatan kamu akan muncul otomatis di sini."
              />
            ) : (
              resource.data.map((bill) => {
                const tone = badgeTone(bill.status);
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
                      Dibuat {formatPaymentDateTime(bill.createdAt)}
                      {bill.paidAt ? ` · Lunas ${formatPaymentDateTime(bill.paidAt)}` : ''}
                    </Text>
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
  content: { padding: 16, gap: 14, paddingBottom: 32, maxWidth: 720, width: '100%', alignSelf: 'center' },
  notice: { backgroundColor: colors.lavender, borderRadius: 20, padding: 16 },
  copy: { color: colors.navy, fontSize: 13, lineHeight: 20 },
  summaryCard: {
    backgroundColor: colors.lime,
    borderRadius: 24,
    padding: 20,
    gap: 4,
    borderWidth: 1,
    borderColor: '#DBEEA0',
  },
  eyebrow: { color: colors.navy, fontSize: 11, fontWeight: '800', letterSpacing: 0.9 },
  totalAmount: { color: colors.navy, fontSize: 28, fontWeight: '800', letterSpacing: -0.5 },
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
});
