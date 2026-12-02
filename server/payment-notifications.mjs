// SRS-22 (D06): Firestore Inbox writer for verified payment transitions.
// The Vercel server is the only always-on Admin SDK writer while the project stays on the Spark plan,
// so it writes `users/{uid}/notifications/{id}` directly after `reconcilePayment` commits.
//
// The rules and the dedup key MUST stay in sync with `paymentStatusChanged` / `inboxId` in
// functions/events.mjs + functions/delivery.mjs: both writers derive the same document id, so a
// later Cloud Functions deployment (Blaze) never produces a second notice for the same transition.
import { createHash } from 'node:crypto';
import { sendBestEffortPushForNotice } from './notifications-api.mjs';

export const paymentNotificationKey = (billId, orderId, status) => `pay:${billId}:${orderId}:${status}`;
export const paymentInboxId = (eventKey, uid) =>
  createHash('sha256').update(`${eventKey}:${uid}`).digest('hex');

const FINAL_STATUSES = new Set(['paid', 'failed', 'expired', 'cancelled']);
const INTERNAL_CANCELLATIONS = new Set(['bill-deleted', 'bill-already-paid', 'bill-void']);

const idrFormatter = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  maximumFractionDigits: 0,
});
const formatIdr = (amount) => idrFormatter.format(amount).replace(/ /g, ' ');

function isBillArchived(bill) {
  if (!bill) return false;
  if (['void', 'cancelled', 'deleted'].includes(String(bill.status ?? '').toLowerCase())) return true;
  return (
    bill.scheduleDeletedAt != null ||
    bill.voidedAt != null ||
    bill.deletedAt != null ||
    bill.tombstone === true ||
    bill.isDeleted === true
  );
}

/**
 * Returns the inbox notice for a verified attempt transition, or null when the student should not be told.
 * `billAfter` is the bill as committed by the same transaction.
 */
export function buildPaymentNotification({
  billId,
  orderId,
  studentUid,
  amountIdr,
  previousStatus,
  nextStatus,
  duplicatePayment = false,
  gatewayStatus = null,
  billAfter = null,
}) {
  if (!billId || !orderId || !studentUid) return null;
  if (previousStatus === nextStatus || !FINAL_STATUSES.has(nextStatus)) return null;
  if (duplicatePayment || INTERNAL_CANCELLATIONS.has(gatewayStatus)) return null;
  const owner = billAfter?.studentUid ?? billAfter?.userId ?? billAfter?.uid ?? null;
  if (owner && owner !== studentUid) return null;
  const archived = isBillArchived(billAfter);
  if (nextStatus === 'paid') {
    if (billAfter?.paidOrderId && billAfter.paidOrderId !== orderId) return null;
  } else if (
    archived ||
    (billAfter && billAfter.status !== 'unpaid') ||
    (billAfter?.activeOrderId && billAfter.activeOrderId !== orderId)
  ) {
    return null;
  }

  const amount = Number.isInteger(amountIdr) ? ` · ${formatIdr(amountIdr)}` : '';
  const label = billAfter?.archiveLabel || 'Denda keterlambatan praktikum';
  const copy = {
    paid: {
      title: 'Pembayaran denda terverifikasi',
      body: `${label}${amount}. Pembayaran diverifikasi server dan Midtrans Sandbox; tagihan lunas.${archived ? ' Jadwal asal sudah diarsipkan, bukti pembayaran tetap disimpan.' : ''}`,
    },
    failed: {
      title: 'Pembayaran denda gagal',
      body: `${label}${amount}. Pembayaran tidak berhasil. Tagihan kembali belum lunas dan dapat dibayar ulang.`,
    },
    expired: {
      title: 'Batas waktu pembayaran habis',
      body: `${label}${amount}. Sesi pembayaran kedaluwarsa. Tagihan kembali belum lunas dan dapat dibayar ulang.`,
    },
    cancelled: {
      title: 'Pembayaran denda dibatalkan',
      body: `${label}${amount}. Transaksi dibatalkan. Tagihan kembali belum lunas dan dapat dibayar ulang.`,
    },
  }[nextStatus];

  return {
    uid: studentUid,
    type: 'payment-status',
    ...copy,
    path: `/tagihan/${billId}`,
    billId,
    targetId: orderId,
    dedupKey: paymentNotificationKey(billId, orderId, nextStatus),
  };
}

/**
 * Best-effort, idempotent inbox writer. It never throws: a failed notice must never undo a verified payment.
 * Set `PAYMENT_INBOX_NOTIFICATIONS=off` once Cloud Functions (`notifyPaymentAttemptChanged`) are deployed,
 * so push delivery jobs are created by the Functions pipeline instead.
 */
export function createPaymentInboxWriter({
  db,
  FieldValue,
  enabled = true,
  pushSender = null,
  logger = console,
}) {
  return async function writePaymentNotice(notice) {
    if (!enabled || !notice) return 'skipped';
    try {
      const profile = await db.doc(`users/${notice.uid}`).get();
      if (profile.data()?.role !== 'praktikan') return 'skipped';
      let tokenDocs = [];
      if (pushSender) {
        try {
          const snap = await db.collection('userPushTokens').where('uid', '==', notice.uid).get();
          tokenDocs = snap.docs.filter((doc) => doc.data()?.uid === notice.uid);
        } catch {
          tokenDocs = [];
        }
      }
      const initialDelivery = pushSender
        ? tokenDocs.length > 0
          ? 'queued'
          : 'no-device'
        : 'inbox-only';
      const ref = db.doc(`users/${notice.uid}/notifications/${paymentInboxId(notice.dedupKey, notice.uid)}`);
      const status = await db.runTransaction(async (tx) => {
        if ((await tx.get(ref)).exists) return 'exists';
        tx.set(ref, {
          title: notice.title,
          body: notice.body.slice(0, 2000),
          path: notice.path,
          type: notice.type,
          billId: notice.billId,
          targetId: notice.targetId,
          createdAt: FieldValue.serverTimestamp(),
          delivery: initialDelivery,
        });
        return 'written';
      });
      if (status === 'written' && pushSender && tokenDocs.length > 0) {
        await sendBestEffortPushForNotice({
          db,
          inboxRef: ref,
          uid: notice.uid,
          tokenDocs,
          notice,
          pushSender,
          logger,
        });
      }
      return status;
    } catch (error) {
      logger.warn?.(
        `[payment-inbox] gagal menulis notifikasi ${notice.dedupKey}: ${error?.message ?? 'unknown-error'}`,
      );
      return 'failed';
    }
  };
}
