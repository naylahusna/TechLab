import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { doc, getDoc } from 'firebase/firestore';
import { ScrollView, StyleSheet, View } from 'react-native';

import { ActionButton } from '../../components/ActionButton';
import { StatusChip } from '../../components/StatusChip';
import { Text } from '../../components/Text';
import { getFirebaseFirestore } from '../../services/firebase/firestore';
import { colors, radius, spacing } from '../../theme/tokens';
import { useAuth } from '../auth/AuthProvider';
import { PracticumHeader } from '../practicum/components/PracticumHeader';
import { EmptyState, ErrorState, LoadingState } from '../practicum/components/StateViews';
import { paymentErrorMessage } from './api';
import { CheckoutModal } from './CheckoutModal';
import { paymentApi, paymentApiConfigured } from './client';
import { useBillDetail } from './hooks';
import {
  attemptStatusTone,
  attendanceCorrectionReviewNotice,
  billArchiveNotice,
  billStatusTone,
  resolveBillCheckoutAction,
} from './summary';
import {
  attemptStatusLabels,
  billStatusExplanation,
  billStatusLabels,
  formatIdr,
  formatPaymentDateTime,
  type CheckoutSession,
} from './types';

type PayerLookup =
  | { uid: string; status: 'ready'; name: string }
  | { uid: string; status: 'error'; message: string };

export function BillDetailScreen({ billId }: { billId: string }) {
  const router = useRouter();
  const { profile, isLabAdmin } = useAuth();
  const resource = useBillDetail(billId);
  const bill = resource.bill;

  const [session, setSession] = useState<CheckoutSession | null>(null);
  const [busyAction, setBusyAction] = useState<'checkout' | 'reconcile' | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'info' | 'success' | 'error'; text: string } | null>(null);
  const [payerLookup, setPayerLookup] = useState<PayerLookup | null>(null);

  const actionGuard = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!isLabAdmin || !bill?.studentUid) return;

    let active = true;
    const uid = bill.studentUid;
    void getDoc(doc(getFirebaseFirestore(), 'userDirectory', uid))
      .then((snapshot) => {
        if (!active) return;
        const name = snapshot.data()?.name;
        if (!snapshot.exists() || typeof name !== 'string' || !name.trim()) {
          setPayerLookup({ uid, status: 'error', message: 'Nama pembayar tidak ditemukan.' });
          return;
        }
        setPayerLookup({ uid, status: 'ready', name: name.trim() });
      })
      .catch((error: unknown) => {
        if (!active) return;
        const code =
          typeof error === 'object' && error !== null && 'code' in error
            ? String(error.code)
            : '';
        setPayerLookup({
          uid,
          status: 'error',
          message:
            code === 'permission-denied'
              ? 'Tidak memiliki akses untuk melihat nama pembayar.'
              : 'Gagal memuat nama pembayar.',
        });
      });

    return () => {
      active = false;
    };
  }, [bill?.studentUid, isLabAdmin]);

  const canViewBill = Boolean(
    bill && (isLabAdmin || (profile && bill.studentUid === profile.uid)),
  );
  const practitionerDetails = bill
    ? [
        { label: 'ID tagihan', value: bill.billId },
        { label: 'Tanggal dibuat', value: formatPaymentDateTime(bill.createdAt) },
        ...(bill.sessionId ? [{ label: 'ID sesi', value: bill.sessionId }] : []),
        ...(bill.paidAt
          ? [{ label: 'Waktu lunas', value: formatPaymentDateTime(bill.paidAt) }]
          : []),
        ...(bill.paidAmountIdr
          ? [{ label: 'Nominal terverifikasi', value: formatIdr(bill.paidAmountIdr) }]
          : []),
        ...(bill.paidOrderId ? [{ label: 'Order pelunasan', value: bill.paidOrderId }] : []),
        ...(bill.paymentType ? [{ label: 'Metode pembayaran', value: bill.paymentType }] : []),
      ]
    : [];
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
  const correctionReviewNote = bill ? attendanceCorrectionReviewNotice(bill) : null;
  // `/tagihan` is Praktikan-only; Aslab reaches bill details from the SRS-20 dashboard.
  const fallbackRoute = isLabAdmin ? '/dashboard-aslab' : '/tagihan';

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
        title={isLabAdmin ? 'Detail pemasukan.' : 'Detail tagihan.'}
        eyebrow={isLabAdmin ? 'Pemasukan terverifikasi' : 'Midtrans Sandbox · Tagihan & riwayat'}
        subtitle={
          isLabAdmin
            ? 'Ringkasan pembayaran yang sudah lunas.'
            : 'Status tagihan dan riwayat percobaan pembayaran diverifikasi server.'
        }
        onBack={() => {
          if (busyAction) return;
          if (router.canGoBack()) router.back();
          else router.replace(fallbackRoute);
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
            actionLabel={isLabAdmin ? 'Kembali ke dashboard Aslab' : 'Kembali ke daftar tagihan'}
            onAction={() => router.replace(fallbackRoute)}
          />
        )}
        {!isLabAdmin && resource.cached && (
          <View style={styles.noticeCard}>
            <Text style={styles.copy}>
              Menampilkan data tersimpan di perangkat. Hubungkan internet sebelum memulai checkout
              atau memeriksa status resmi server.
            </Text>
          </View>
        )}
        {!isLabAdmin && !paymentApiConfigured && (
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
                <Text style={styles.eyebrow}>
                  {isLabAdmin ? 'INFORMASI PEMASUKAN' : 'INFORMASI TAGIHAN'}
                </Text>
                {!isLabAdmin && (
                  <StatusChip
                    label={billStatusLabels[bill.status]}
                    tone={billStatusTone(bill.status)}
                  />
                )}
              </View>
              {isLabAdmin ? (
                <View style={styles.revenueTotalBlock}>
                  <Text style={styles.revenueTotalLabel}>TOTAL PEMBAYARAN</Text>
                  <Text style={styles.revenueTotal}>
                    {formatIdr(bill.paidAmountIdr ?? bill.amountIdr)}
                  </Text>
                </View>
              ) : (
                <View style={styles.billHero}>
                  <Text style={styles.billHeroLabel}>TOTAL TAGIHAN</Text>
                  <Text style={styles.amount}>{formatIdr(bill.amountIdr)}</Text>
                  <Text style={styles.heading}>
                    {bill.archiveLabel || 'Denda Keterlambatan Praktikum'}
                  </Text>
                </View>
              )}
              {!isLabAdmin && (
                <View style={styles.statusExplanation}>
                  <Text style={styles.statusExplanationLabel}>INFORMASI STATUS</Text>
                  <Text accessibilityLiveRegion="polite" style={styles.copy}>
                    {billStatusExplanation(bill.status, resource.cached)}
                  </Text>
                </View>
              )}
              <View style={styles.metaBlock}>
                {isLabAdmin ? (
                  <View style={styles.revenueRows}>
                    <View style={styles.revenueRow}>
                      <Text style={styles.revenueLabel}>Kode pembayaran</Text>
                      <Text style={styles.revenueValue} selectable>
                        {bill.paidOrderId ?? bill.billId}
                      </Text>
                    </View>
                    <View style={styles.revenueRow}>
                      <Text style={styles.revenueLabel}>Tanggal dibuat</Text>
                      <Text style={styles.revenueValue}>
                        {formatPaymentDateTime(bill.createdAt)}
                      </Text>
                    </View>
                    <View style={styles.revenueRow}>
                      <Text style={styles.revenueLabel}>Tanggal lunas</Text>
                      <Text style={styles.revenueValue}>
                        {formatPaymentDateTime(bill.paidAt)}
                      </Text>
                    </View>
                    <View style={[styles.revenueRow, styles.revenueLastRow]}>
                      <Text style={styles.revenueLabel}>Nama pembayar</Text>
                      <Text accessibilityLiveRegion="polite" style={styles.revenueValue}>
                        {payerLookup?.uid === bill.studentUid
                          ? payerLookup.status === 'ready'
                            ? payerLookup.name
                            : payerLookup.message
                          : 'Memuat…'}
                      </Text>
                    </View>
                  </View>
                ) : (
                  <View style={styles.detailRows}>
                    {practitionerDetails.map((detail, index) => (
                      <View
                        key={detail.label}
                        style={[
                          styles.detailRow,
                          index === practitionerDetails.length - 1 && styles.detailRowLast,
                        ]}
                      >
                        <Text style={styles.detailLabel}>{detail.label}</Text>
                        <Text selectable style={styles.detailValue}>
                          {detail.value}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}
              </View>
              {!isLabAdmin && archiveNote && (
                <View style={styles.auditNote}>
                  <Text style={styles.auditText}>{archiveNote}</Text>
                </View>
              )}
              {!isLabAdmin && correctionReviewNote && (
                <View style={styles.auditNote}>
                  <Text style={styles.auditText}>{correctionReviewNote}</Text>
                </View>
              )}
              {!isLabAdmin && (bill.duplicatePaymentDetected ||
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

            {!isLabAdmin && feedback && (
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

            {!isLabAdmin && (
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
                {bill.status !== 'paid' &&
                  bill.status !== 'void' &&
                  bill.status !== 'cancelled' && (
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
            )}

            {!isLabAdmin && (
              <View style={styles.card}>
                <View style={styles.rowBetween}>
                  <Text style={styles.eyebrow}>RIWAYAT PERCOBAAN PEMBAYARAN</Text>
                  <View style={styles.attemptCount}>
                    <Text style={styles.attemptCountText}>
                      {resource.attempts.length} percobaan
                    </Text>
                  </View>
                </View>
                {resource.attempts.length === 0 ? (
                  <View style={styles.noAttempts}>
                    <Text style={styles.mutedCopy}>
                      Belum ada percobaan checkout untuk tagihan ini.
                    </Text>
                  </View>
                ) : (
                  resource.attempts.map((attempt) => {
                    const isSettledOrder = bill.paidOrderId === attempt.orderId;
                    return (
                      <View key={attempt.attemptId} style={styles.attemptRow}>
                        <View style={styles.rowBetween}>
                          <Text style={styles.attemptOrder} numberOfLines={1}>
                            {attempt.orderId}
                          </Text>
                          <StatusChip
                            label={attemptStatusLabels[attempt.status]}
                            tone={attemptStatusTone(attempt.status)}
                          />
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
                          <View style={styles.settledBadge}>
                            <Text style={styles.settledTag}>Pelunasan resmi terverifikasi</Text>
                          </View>
                        )}
                        {attempt.duplicatePayment && (
                          <View style={styles.duplicateBadge}>
                            <Text style={styles.duplicateTag}>
                              Pembayaran ganda terverifikasi · perlu rekonsiliasi/refund
                            </Text>
                          </View>
                        )}
                      </View>
                    );
                  })
                )}
                <View style={styles.footnoteCard}>
                  <Text style={styles.footnote}>
                    Pembayaran denda hanya melunasi tagihan dan tidak mengubah catatan presensi
                    keterlambatan.
                  </Text>
                </View>
              </View>
            )}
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
    padding: spacing.lg,
    gap: spacing.md,
    paddingBottom: spacing.xxxl,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
  },
  card: {
    backgroundColor: colors.white,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.xl,
    gap: spacing.md,
  },
  noticeCard: {
    backgroundColor: colors.lavender,
    borderRadius: radius.lg,
    padding: spacing.lg,
  },
  feedbackCard: {
    borderRadius: radius.lg,
    padding: spacing.lg,
    borderWidth: 1,
  },
  feedbackInfo: { backgroundColor: colors.paleBlue, borderColor: colors.line },
  feedbackSuccess: { backgroundColor: colors.lime, borderColor: '#DBEEA0' },
  feedbackError: { backgroundColor: '#FDECEC', borderColor: '#F5C2C2' },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  eyebrow: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.9,
  },
  amount: {
    color: colors.navy,
    fontSize: 34,
    fontWeight: '800',
    letterSpacing: -0.8,
  },
  heading: { color: colors.navy, fontSize: 16, fontWeight: '800' },
  copy: { color: colors.navy, fontSize: 14, lineHeight: 21 },
  mutedCopy: { color: colors.muted, fontSize: 14, lineHeight: 21 },
  navyText: { color: colors.navy },
  errorText: { color: colors.danger, fontWeight: '600' },
  metaBlock: {
    marginTop: spacing.xs,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    gap: spacing.xs,
  },
  revenueTotalBlock: {
    backgroundColor: colors.paleBlue,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.xs,
  },
  revenueTotalLabel: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.9,
  },
  revenueTotal: {
    color: colors.navy,
    fontSize: 32,
    fontWeight: '800',
    letterSpacing: -0.7,
  },
  billHero: {
    backgroundColor: colors.paleBlue,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.xs,
  },
  billHeroLabel: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.9,
  },
  statusExplanation: {
    backgroundColor: colors.background,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.xs,
  },
  statusExplanationLabel: {
    color: colors.muted,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  detailRows: { gap: 0 },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  detailRowLast: { borderBottomWidth: 0 },
  detailLabel: {
    flex: 1,
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
  },
  detailValue: {
    flex: 1.5,
    color: colors.navy,
    fontSize: 12,
    lineHeight: 18,
    fontWeight: '700',
    textAlign: 'right',
  },
  revenueRows: {
    gap: 0,
  },
  revenueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  revenueLastRow: {
    borderBottomWidth: 0,
  },
  revenueLabel: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
  },
  revenueValue: {
    flex: 1,
    color: colors.navy,
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '700',
    textAlign: 'right',
  },
  meta: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  auditNote: {
    backgroundColor: colors.peach,
    borderRadius: radius.md,
    padding: spacing.md,
    marginTop: spacing.xs,
  },
  auditText: { color: colors.navy, fontSize: 12, lineHeight: 18, fontWeight: '600' },
  actions: { gap: spacing.md },
  attemptRow: {
    backgroundColor: colors.background,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
  attemptOrder: { color: colors.navy, fontSize: 13, fontWeight: '700', flex: 1 },
  attemptCount: {
    backgroundColor: colors.paleBlue,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  attemptCountText: { color: colors.blue, fontSize: 11, fontWeight: '700' },
  noAttempts: {
    backgroundColor: colors.background,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  settledBadge: {
    alignSelf: 'flex-start',
    backgroundColor: colors.lime,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  settledTag: { color: colors.success, fontSize: 11, fontWeight: '800' },
  duplicateBadge: {
    backgroundColor: colors.peach,
    borderRadius: radius.sm,
    padding: spacing.sm,
  },
  duplicateTag: { color: colors.danger, fontSize: 11, fontWeight: '800' },
  footnoteCard: {
    backgroundColor: colors.lavender,
    borderRadius: radius.md,
    padding: spacing.md,
    marginTop: spacing.xs,
  },
  footnote: { color: colors.navy, fontSize: 12, lineHeight: 18 },
});
