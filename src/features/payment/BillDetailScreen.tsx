import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { doc, getDoc } from 'firebase/firestore';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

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
  resolveBillCheckoutAction,
} from './summary';
import {
  attemptStatusLabels,
  billStatusLabels,
  formatIdr,
  formatPaymentDateTime,
  type BillStatus,
  type CheckoutSession,
} from './types';

type PaymentStateTone = 'success' | 'info' | 'warning' | 'danger' | 'neutral';

type PaymentStatePresentation = {
  title: string;
  description: string;
  icon: string;
  tone: PaymentStateTone;
};

const BILL_STATUS_PRESENTATION: Record<BillStatus, PaymentStatePresentation> = {
  unpaid: {
    title: 'Belum dibayar',
    description: 'Lanjutkan checkout untuk menyelesaikan pembayaran tagihan ini.',
    icon: '!',
    tone: 'warning',
  },
  pending: {
    title: 'Menunggu pembayaran',
    description: 'Pembayaran sedang diproses. Periksa status kembali setelah checkout.',
    icon: '…',
    tone: 'info',
  },
  paid: {
    title: 'Pembayaran lunas',
    description: 'Pembayaran telah diverifikasi oleh server.',
    icon: '✓',
    tone: 'success',
  },
  void: {
    title: 'Tagihan dibatalkan',
    description: 'Tagihan ini tidak memerlukan pembayaran.',
    icon: '–',
    tone: 'neutral',
  },
  cancelled: {
    title: 'Tagihan dibatalkan',
    description: 'Tagihan ini tidak memerlukan pembayaran.',
    icon: '–',
    tone: 'neutral',
  },
  failed: {
    title: 'Pembayaran gagal',
    description: 'Pembayaran sebelumnya gagal. Kamu dapat mencoba checkout kembali.',
    icon: '!',
    tone: 'danger',
  },
  expired: {
    title: 'Sesi pembayaran kedaluwarsa',
    description: 'Mulai checkout baru untuk melanjutkan pembayaran.',
    icon: '↻',
    tone: 'warning',
  },
};

const paymentStatePalette: Record<
  PaymentStateTone,
  { backgroundColor: string; borderColor: string; iconBackground: string; textColor: string }
> = {
  success: {
    backgroundColor: '#EFF7E8',
    borderColor: '#D5E9C9',
    iconBackground: colors.success,
    textColor: colors.success,
  },
  info: {
    backgroundColor: colors.paleBlue,
    borderColor: colors.line,
    iconBackground: colors.blue,
    textColor: colors.navy,
  },
  warning: {
    backgroundColor: colors.lavender,
    borderColor: '#DAD1FA',
    iconBackground: colors.navy,
    textColor: colors.navy,
  },
  danger: {
    backgroundColor: '#FDECEC',
    borderColor: '#F5C2C2',
    iconBackground: colors.danger,
    textColor: colors.danger,
  },
  neutral: {
    backgroundColor: colors.background,
    borderColor: colors.line,
    iconBackground: colors.muted,
    textColor: colors.navy,
  },
};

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
  const [historyExpanded, setHistoryExpanded] = useState(false);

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
  const paymentState = bill && !isLabAdmin
    ? resource.cached
      ? {
          title: 'Status tersimpan',
          description:
            'Data ini belum diperbarui dari server. Hubungkan internet untuk memastikan status pembayaran terbaru.',
          icon: 'i',
          tone: 'info' as const,
        }
      : BILL_STATUS_PRESENTATION[bill.status]
    : null;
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

            {paymentState && (
              <View
                accessibilityLiveRegion="polite"
                style={[
                  styles.paymentState,
                  {
                    backgroundColor: paymentStatePalette[paymentState.tone].backgroundColor,
                    borderColor: paymentStatePalette[paymentState.tone].borderColor,
                  },
                ]}
              >
                <View
                  style={[
                    styles.paymentStateIcon,
                    { backgroundColor: paymentStatePalette[paymentState.tone].iconBackground },
                  ]}
                >
                  <Text style={styles.paymentStateIconText}>{paymentState.icon}</Text>
                </View>
                <View style={styles.paymentStateMessage}>
                  <Text
                    style={[
                      styles.paymentStateTitle,
                      { color: paymentStatePalette[paymentState.tone].textColor },
                    ]}
                  >
                    {paymentState.title}
                  </Text>
                  <Text style={styles.paymentStateDescription}>{paymentState.description}</Text>
                </View>
              </View>
            )}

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
                <Pressable
                  testID="payment-history-toggle"
                  accessibilityRole="button"
                  accessibilityLabel="Riwayat percobaan pembayaran"
                  accessibilityState={{ expanded: historyExpanded }}
                  onPress={() => setHistoryExpanded((expanded) => !expanded)}
                  style={styles.historyToggle}
                >
                  <View style={styles.historyHeading}>
                    <Text style={styles.heading}>Riwayat percobaan pembayaran</Text>
                    <Text style={styles.meta}>
                      {resource.attemptsStatus === 'loading'
                        ? 'Memuat riwayat…'
                        : resource.attemptsStatus === 'error'
                          ? 'Riwayat belum dapat dimuat'
                          : `${resource.attempts.length} percobaan`}
                    </Text>
                  </View>
                  <Text style={styles.historyChevron}>{historyExpanded ? '−' : '+'}</Text>
                </Pressable>
                {historyExpanded && (
                  <>
                    {resource.attemptsStatus === 'loading' && <LoadingState message="Memuat riwayat pembayaran…" />}
                    {resource.attemptsStatus === 'error' && (
                      <ErrorState message={resource.attemptsError ?? 'Riwayat pembayaran gagal dimuat.'} onRetry={resource.retry} />
                    )}
                    {resource.attemptsStatus === 'ready' && resource.attempts.length === 0 && (
                      <Text style={styles.meta}>Belum ada percobaan checkout untuk tagihan ini.</Text>
                    )}
                    {resource.cached && <Text style={styles.meta}>Riwayat tersimpan di perangkat. Sambungkan internet untuk memastikan status terbaru.</Text>}
                    {resource.attempts.map((attempt) => (
                      <View key={attempt.attemptId} style={styles.attemptRow}>
                        <View style={styles.historyToggle}>
                          <Text selectable style={styles.attemptOrder}>{attempt.orderId}</Text>
                          <StatusChip label={attemptStatusLabels[attempt.status]} tone={attemptStatusTone(attempt.status)} />
                        </View>
                        <Text style={styles.copy}>{formatIdr(attempt.amountIdr)}{attempt.paymentType ? ` · ${attempt.paymentType}` : ''}</Text>
                        <Text style={styles.meta}>Dibuat {formatPaymentDateTime(attempt.createdAt)}</Text>
                        {attempt.expiresAt && <Text style={styles.meta}>Batas pembayaran {formatPaymentDateTime(attempt.expiresAt)}</Text>}
                        {attempt.paidAt && <Text style={styles.meta}>Lunas {formatPaymentDateTime(attempt.paidAt)}</Text>}
                        {attempt.gatewayStatus && <Text style={styles.meta}>Status gateway: {attempt.gatewayStatus}</Text>}
                        {bill.paidOrderId === attempt.orderId && <Text style={styles.settledTag}>Pelunasan resmi terverifikasi</Text>}
                        {attempt.duplicatePayment && <Text style={styles.duplicateTag}>Pembayaran ganda terverifikasi · hubungi pengelola untuk rekonsiliasi/refund.</Text>}
                      </View>
                    ))}
                    <Text style={styles.meta}>Pembayaran denda tidak mengubah catatan keterlambatan presensi.</Text>
                  </>
                )}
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
  historyToggle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  historyHeading: { flex: 1, gap: 4 },
  historyChevron: { color: colors.blue, fontSize: 24, fontWeight: '700' },
  meta: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  attemptRow: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 14, gap: 6 },
  attemptOrder: { flex: 1, color: colors.navy, fontSize: 12, lineHeight: 18, fontWeight: '700' },
  settledTag: { color: colors.success, fontSize: 12, lineHeight: 18, fontWeight: '700' },
  duplicateTag: { color: colors.danger, fontSize: 12, lineHeight: 18, fontWeight: '700' },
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
  paymentState: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.lg,
  },
  paymentStateIcon: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  paymentStateIconText: { color: colors.white, fontSize: 18, fontWeight: '800' },
  paymentStateMessage: { flex: 1, gap: spacing.xs },
  paymentStateTitle: { fontSize: 15, fontWeight: '800' },
  paymentStateDescription: { color: colors.muted, fontSize: 12, lineHeight: 18 },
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
  auditNote: {
    backgroundColor: colors.peach,
    borderRadius: radius.md,
    padding: spacing.md,
    marginTop: spacing.xs,
  },
  auditText: { color: colors.navy, fontSize: 12, lineHeight: 18, fontWeight: '600' },
  actions: { gap: spacing.md },
});
