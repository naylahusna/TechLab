import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';

import { ActionButton } from '../../components/ActionButton';
import { Text } from '../../components/Text';
import { colors } from '../../theme/tokens';
import { useAuth } from '../auth/AuthProvider';
import { PracticumHeader } from '../practicum/components/PracticumHeader';
import { EmptyState, ErrorState, LoadingState } from '../practicum/components/StateViews';
import { paymentErrorMessage } from './api';
import { CheckoutModal } from './CheckoutModal';
import { paymentApi, paymentApiConfigured } from './client';
import { useBillDetail } from './hooks';
import { billArchiveNotice, resolveBillCheckoutAction } from './summary';
import {
  attemptStatusLabels,
  billStatusExplanation,
  billStatusLabels,
  formatIdr,
  formatPaymentDateTime,
  type AttemptStatus,
  type BillStatus,
  type CheckoutSession,
} from './types';

function badgeStyleForStatus(status: BillStatus) {
  switch (status) {
    case 'paid':
      return { backgroundColor: colors.lime, color: colors.success };
    case 'pending':
      return { backgroundColor: colors.paleBlue, color: colors.blue };
    case 'unpaid':
      return { backgroundColor: colors.peach, color: colors.navy };
    case 'void':
    case 'cancelled':
    case 'expired':
    case 'failed':
      return { backgroundColor: colors.line, color: colors.danger };
  }
}

function attemptBadgeTone(status: AttemptStatus) {
  switch (status) {
    case 'paid':
      return { backgroundColor: colors.lime, color: colors.success };
    case 'pending':
    case 'created':
      return { backgroundColor: colors.paleBlue, color: colors.blue };
    default:
      return { backgroundColor: '#FDECEC', color: colors.danger };
  }
}

export function BillDetailScreen({ billId }: { billId: string }) {
  const router = useRouter();
  const { profile, isLabAdmin } = useAuth();
  const resource = useBillDetail(billId);
  const bill = resource.bill;

  const [session, setSession] = useState<CheckoutSession | null>(null);
  const [busyAction, setBusyAction] = useState<'checkout' | 'reconcile' | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'info' | 'success' | 'error'; text: string } | null>(null);

  const actionGuard = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const canViewBill = Boolean(
    bill && (isLabAdmin || (profile && bill.studentUid === profile.uid)),
  );
  const isPractitionerOwner = Boolean(
    profile?.role === 'praktikan' && bill && bill.studentUid === profile.uid,
  );
  const checkoutAction = bill
    ? resolveBillCheckoutAction(bill, resource.attempts)
    : { kind: 'none' as const, label: '' };
  const canPay = Boolean(
    bill &&
      isPractitionerOwner &&
      checkoutAction.kind !== 'none' &&
      !resource.cached &&
      paymentApiConfigured,
  );
  const archiveNote = bill ? billArchiveNotice(bill) : null;

  async function handleStartCheckout() {
    if (!bill || actionGuard.current) return;
    actionGuard.current = true;
    setBusyAction('checkout');
    setFeedback(null);
    try {
      const idempotencyKey = `chk-${bill.billId}-${Date.now()}`;
      const created = await paymentApi.startCheckout(bill.billId, idempotencyKey);
      if (!mounted.current) return;
      setSession(created);
      setFeedback({
        tone: 'info',
        text: created.reused
          ? `Melanjutkan sesi checkout aktif (${created.orderId}).`
          : `Sesi Midtrans Sandbox dibuat (${created.orderId}).`,
      });
    } catch (error) {
      if (mounted.current) {
        setFeedback({ tone: 'error', text: paymentErrorMessage(error) });
      }
    } finally {
      actionGuard.current = false;
      if (mounted.current) setBusyAction(null);
    }
  }

  async function handleReconcile(orderId?: string) {
    if (!bill || actionGuard.current) return;
    actionGuard.current = true;
    setBusyAction('reconcile');
    setFeedback(null);
    try {
      const result = await paymentApi.reconcileBill(bill.billId, orderId);
      if (!mounted.current) return;
      if (result.billStatus === 'paid') {
        setFeedback({
          tone: 'success',
          text: 'Pembayaran terverifikasi lunas oleh server dan Midtrans Sandbox.',
        });
      } else if (result.pendingSelection) {
        setFeedback({
          tone: 'info',
          text: 'Metode pembayaran belum dipilih di Midtrans Sandbox. Lanjutkan checkout untuk menyelesaikan pembayaran.',
        });
      } else if (result.billStatus === 'pending') {
        setFeedback({
          tone: 'info',
          text: 'Status di Midtrans Sandbox masih menunggu pembayaran (pending).',
        });
      } else if (
        result.attemptStatus &&
        ['failed', 'expired', 'cancelled'].includes(result.attemptStatus)
      ) {
        setFeedback({
          tone: 'info',
          text: `Percobaan sebelumnya berstatus ${attemptStatusLabels[result.attemptStatus].toLowerCase()}. Kamu dapat memulai checkout baru.`,
        });
      } else {
        setFeedback({
          tone: 'info',
          text: `Status tagihan saat ini: ${billStatusLabels[result.billStatus]}.`,
        });
      }
    } catch (error) {
      if (mounted.current) {
        setFeedback({ tone: 'error', text: paymentErrorMessage(error) });
      }
    } finally {
      actionGuard.current = false;
      if (mounted.current) setBusyAction(null);
    }
  }

  function handleCloseModal() {
    const activeOrderId = session?.orderId;
    setSession(null);
    if (paymentApiConfigured) {
      void handleReconcile(activeOrderId);
    }
  }

  return (
    <View style={styles.screen}>
      <PracticumHeader
        title="Detail tagihan."
        eyebrow="Midtrans Sandbox · Tagihan & riwayat"
        subtitle="Status tagihan dan riwayat percobaan pembayaran diverifikasi server."
        onBack={() => {
          if (busyAction) return;
          if (router.canGoBack()) router.back();
          else router.replace('/tagihan');
        }}
      />
      <ScrollView contentContainerStyle={styles.content}>
        {resource.status === 'loading' && <LoadingState message="Memuat detail tagihan…" />}
        {resource.status === 'error' && (
          <ErrorState message={resource.error ?? 'Gagal memuat tagihan.'} onRetry={resource.retry} />
        )}
        {resource.status === 'ready' && (!bill || !canViewBill) && (
          <EmptyState
            title="Tagihan tidak tersedia"
            message="Tagihan ini tidak ditemukan, sudah dihapus, atau bukan milik akun kamu."
            actionLabel="Kembali ke daftar tagihan"
            onAction={() => router.replace('/tagihan')}
          />
        )}
        {resource.cached && (
          <View style={styles.noticeCard}>
            <Text style={styles.copy}>
              Menampilkan data tersimpan di perangkat. Hubungkan internet sebelum memulai checkout
              atau memeriksa status resmi server.
            </Text>
          </View>
        )}
        {!paymentApiConfigured && (
          <View style={styles.noticeCard}>
            <Text style={styles.copy}>
              Server pembayaran belum dikonfigurasi (`EXPO_PUBLIC_PAYMENT_API_URL`). Hubungi
              pengelola atau jalankan `npm run payment:dev` untuk pengujian lokal.
            </Text>
          </View>
        )}

        {resource.status === 'ready' && bill && canViewBill && (
          <>
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.eyebrow}>INFORMASI TAGIHAN</Text>
                <View
                  style={[
                    styles.badge,
                    { backgroundColor: badgeStyleForStatus(bill.status).backgroundColor },
                  ]}
                >
                  <Text
                    style={[styles.badgeText, { color: badgeStyleForStatus(bill.status).color }]}
                  >
                    {billStatusLabels[bill.status]}
                  </Text>
                </View>
              </View>
              <Text style={styles.amount}>{formatIdr(bill.amountIdr)}</Text>
              <Text style={styles.heading}>
                {bill.archiveLabel || 'Denda Keterlambatan Praktikum'}
              </Text>
              <Text accessibilityLiveRegion="polite" style={styles.copy}>
                {billStatusExplanation(bill.status, resource.cached)}
              </Text>
              <View style={styles.metaBlock}>
                <Text style={styles.meta}>ID Tagihan · {bill.billId}</Text>
                <Text style={styles.meta}>
                  Tanggal Tagihan · {formatPaymentDateTime(bill.createdAt)}
                </Text>
                {bill.sessionId && <Text style={styles.meta}>ID Sesi · {bill.sessionId}</Text>}
                {bill.paidAt && (
                  <Text style={styles.meta}>
                    Waktu Lunas Terverifikasi · {formatPaymentDateTime(bill.paidAt)}
                  </Text>
                )}
                {bill.paidAmountIdr && (
                  <Text style={styles.meta}>
                    Nominal Terverifikasi · {formatIdr(bill.paidAmountIdr)}
                  </Text>
                )}
                {bill.paidOrderId && (
                  <Text style={styles.meta}>Order Pelunasan · {bill.paidOrderId}</Text>
                )}
                {bill.paymentType && <Text style={styles.meta}>Metode · {bill.paymentType}</Text>}
              </View>
              {archiveNote && (
                <View style={styles.auditNote}>
                  <Text style={styles.auditText}>{archiveNote}</Text>
                </View>
              )}
              {(bill.duplicatePaymentDetected ||
                bill.reconciliationNote === 'duplicate-settlement' ||
                bill.reconciliationNote === 'settled-after-void-and-duplicate') && (
                <View style={styles.auditNote}>
                  <Text style={styles.auditText}>
                    Perhatian pembayaran ganda: Lebih dari satu order tercatat lunas untuk tagihan
                    ini
                    {bill.duplicatePaidOrderIds.length > 0
                      ? ` (${bill.duplicatePaidOrderIds.join(', ')})`
                      : ''}
                    . Hubungi pengelola lab untuk rekonsiliasi/refund.
                  </Text>
                </View>
              )}
            </View>

            {feedback && (
              <View
                style={[
                  styles.feedbackCard,
                  feedback.tone === 'success'
                    ? styles.feedbackSuccess
                    : feedback.tone === 'error'
                      ? styles.feedbackError
                      : styles.feedbackInfo,
                ]}
              >
                <Text
                  accessibilityLiveRegion="polite"
                  accessibilityRole={feedback.tone === 'error' ? 'alert' : 'text'}
                  style={[
                    styles.copy,
                    feedback.tone === 'error' ? styles.errorText : styles.navyText,
                  ]}
                >
                  {feedback.text}
                </Text>
              </View>
            )}

            <View style={styles.actions}>
              {isPractitionerOwner && checkoutAction.kind !== 'none' && (
                <ActionButton
                  testID="payment-checkout-button"
                  title={
                    busyAction === 'checkout'
                      ? 'Menyiapkan Midtrans Sandbox…'
                      : checkoutAction.label
                  }
                  disabled={!canPay || busyAction !== null}
                  onPress={() => {
                    void handleStartCheckout();
                  }}
                />
              )}
              {bill.status !== 'paid' && bill.status !== 'void' && bill.status !== 'cancelled' && (
                <ActionButton
                  testID="payment-reconcile-button"
                  secondary
                  title={
                    busyAction === 'reconcile'
                      ? 'Memeriksa status ke server…'
                      : 'Periksa status pembayaran'
                  }
                  disabled={busyAction !== null || resource.cached || !paymentApiConfigured}
                  onPress={() => {
                    void handleReconcile();
                  }}
                />
              )}
            </View>

            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.eyebrow}>RIWAYAT PERCOBAAN PEMBAYARAN</Text>
                <Text style={styles.meta}>{resource.attempts.length} percobaan</Text>
              </View>
              {resource.attempts.length === 0 ? (
                <Text style={styles.mutedCopy}>
                  Belum ada percobaan checkout untuk tagihan ini.
                </Text>
              ) : (
                resource.attempts.map((attempt) => {
                  const tone = attemptBadgeTone(attempt.status);
                  const isSettledOrder = bill.paidOrderId === attempt.orderId;
                  return (
                    <View key={attempt.attemptId} style={styles.attemptRow}>
                      <View style={styles.rowBetween}>
                        <Text style={styles.attemptOrder} numberOfLines={1}>
                          {attempt.orderId}
                        </Text>
                        <View style={[styles.badge, { backgroundColor: tone.backgroundColor }]}>
                          <Text style={[styles.badgeText, { color: tone.color }]}>
                            {attemptStatusLabels[attempt.status]}
                          </Text>
                        </View>
                      </View>
                      <Text style={styles.meta}>
                        {formatIdr(attempt.amountIdr)}
                        {attempt.paymentType ? ` · ${attempt.paymentType}` : ''}
                        {attempt.gatewayStatus ? ` · gateway: ${attempt.gatewayStatus}` : ''}
                      </Text>
                      <Text style={styles.meta}>
                        Dibuat {formatPaymentDateTime(attempt.createdAt)}
                        {attempt.paidAt
                          ? ` · Lunas ${formatPaymentDateTime(attempt.paidAt)}`
                          : attempt.status === 'pending' && attempt.expiresAt
                            ? ` · Batas ${formatPaymentDateTime(attempt.expiresAt)}`
                            : ''}
                      </Text>
                      {isSettledOrder && (
                        <Text style={styles.settledTag}>Pelunasan resmi terverifikasi</Text>
                      )}
                      {attempt.duplicatePayment && (
                        <Text style={styles.duplicateTag}>
                          Pembayaran ganda terverifikasi · perlu rekonsiliasi/refund
                        </Text>
                      )}
                    </View>
                  );
                })
              )}
              <Text style={styles.footnote}>
                Pembayaran denda hanya melunasi tagihan dan tidak mengubah catatan presensi
                keterlambatan.
              </Text>
            </View>
          </>
        )}
      </ScrollView>
      <CheckoutModal session={session} onCloseAndVerify={handleCloseModal} />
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
  card: {
    backgroundColor: colors.white,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 20,
    gap: 10,
  },
  noticeCard: {
    backgroundColor: colors.lavender,
    borderRadius: 20,
    padding: 16,
  },
  feedbackCard: {
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
  },
  feedbackInfo: { backgroundColor: colors.paleBlue, borderColor: colors.line },
  feedbackSuccess: { backgroundColor: colors.lime, borderColor: '#DBEEA0' },
  feedbackError: { backgroundColor: '#FDECEC', borderColor: '#F5C2C2' },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  eyebrow: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.9,
  },
  badge: {
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 4,
  },
  badgeText: { fontSize: 11, fontWeight: '800' },
  amount: {
    color: colors.navy,
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -0.6,
  },
  heading: { color: colors.navy, fontSize: 16, fontWeight: '800' },
  copy: { color: colors.navy, fontSize: 14, lineHeight: 21 },
  mutedCopy: { color: colors.muted, fontSize: 14, lineHeight: 21 },
  navyText: { color: colors.navy },
  errorText: { color: colors.danger, fontWeight: '600' },
  metaBlock: {
    marginTop: 4,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    gap: 4,
  },
  meta: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  auditNote: {
    backgroundColor: colors.peach,
    borderRadius: 14,
    padding: 12,
    marginTop: 4,
  },
  auditText: { color: colors.navy, fontSize: 12, lineHeight: 18, fontWeight: '600' },
  actions: { gap: 10 },
  attemptRow: {
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingTop: 10,
    gap: 4,
  },
  attemptOrder: { color: colors.navy, fontSize: 13, fontWeight: '700', flex: 1 },
  settledTag: { color: colors.success, fontSize: 12, fontWeight: '800' },
  duplicateTag: { color: colors.danger, fontSize: 12, fontWeight: '800' },
  footnote: { color: colors.muted, fontSize: 12, lineHeight: 18, marginTop: 4 },
});
