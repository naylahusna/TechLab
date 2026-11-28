import { createHash } from 'node:crypto';
import { Router } from 'express';
import {
  MidtransError,
  buildOrderId,
  canTransitionAttemptStatus,
  mapMidtransStatus,
  parseGrossAmountIdr,
  verifyMidtransSignature,
} from './midtrans.mjs';

const BILLS_COLLECTION = 'bills';
const ATTEMPTS_COLLECTION = 'paymentAttempts';
const WEBHOOK_LOGS_COLLECTION = 'paymentWebhookLogs';
const CLAIM_TTL_MS = 30_000;
const ATTEMPT_TTL_MS = 24 * 60 * 60 * 1000;

export class PaymentHttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const toMillis = (value) =>
  value?.toMillis?.() ??
  (value instanceof Date ? value.getTime() : typeof value === 'string' ? Date.parse(value) : NaN);

const toIso = (value) => {
  const ms = toMillis(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};

function requireDocumentId(value, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > 128 || value.includes('/')) {
    throw new PaymentHttpError(400, 'invalid-argument', `${label} tidak valid.`);
  }
  return value.trim();
}

export function readBillOwnerUid(bill) {
  return bill?.studentUid ?? bill?.userId ?? bill?.uid ?? null;
}

export function readBillAmountIdr(bill) {
  const raw = bill?.amountIdr ?? bill?.amount ?? null;
  return parseGrossAmountIdr(raw);
}

export function isBillVoidOrDeleted(bill, schedule = null) {
  if (!bill) return true;
  if (['void', 'cancelled', 'deleted'].includes(String(bill.status ?? '').toLowerCase())) return true;
  if (bill.scheduleDeletedAt != null || bill.deletedAt != null || bill.voidedAt != null) return true;
  if (schedule && (schedule.deletedAt != null || schedule.tombstone === true || schedule.archivedAt != null)) {
    return true;
  }
  return false;
}

function parseMidtransTimestamp(raw, Timestamp, fallbackNowMs) {
  if (typeof raw === 'string' && raw.trim()) {
    // Midtrans timestamps are formatted "YYYY-MM-DD HH:mm:ss" in WIB (+07:00) unless an offset is present.
    const normalized = raw.includes('T') ? raw : `${raw.replace(' ', 'T')}+07:00`;
    const parsed = Date.parse(normalized);
    if (Number.isFinite(parsed)) return Timestamp.fromMillis(parsed);
  }
  return Timestamp.fromMillis(fallbackNowMs);
}

function webhookEventKey(orderId, verified) {
  return createHash('sha256')
    .update(
      `${orderId}:${verified.transactionStatus}:${verified.statusCode}:${verified.settlementTime ?? ''}:${verified.transactionId ?? ''}`,
    )
    .digest('hex');
}

function serializeAttempt(id, data) {
  return {
    attemptId: id,
    orderId: data.orderId ?? id,
    billId: data.billId,
    studentUid: data.studentUid,
    amountIdr: data.amountIdr,
    status: data.status,
    gatewayStatus: data.gatewayStatus ?? null,
    fraudStatus: data.fraudStatus ?? null,
    paymentType: data.paymentType ?? null,
    transactionId: data.transactionId ?? null,
    redirectUrl: data.redirectUrl ?? null,
    createdAt: toIso(data.createdAt),
    updatedAt: toIso(data.updatedAt),
    expiresAt: toIso(data.expiresAt),
    paidAt: toIso(data.paidAt),
  };
}

function serializeBill(id, data) {
  return {
    billId: id,
    studentUid: readBillOwnerUid(data),
    attendanceId: data.attendanceId ?? null,
    sessionId: data.sessionId ?? null,
    scheduleId: data.scheduleId ?? null,
    labId: data.labId ?? null,
    courseId: data.courseId ?? null,
    amountIdr: readBillAmountIdr(data),
    status: data.status ?? 'unpaid',
    archiveLabel: data.archiveLabel ?? data.sessionTitle ?? null,
    activeOrderId: data.activeOrderId ?? null,
    activeCheckoutUrl: data.activeCheckoutUrl ?? null,
    latestOrderId: data.latestOrderId ?? null,
    latestGatewayStatus: data.latestGatewayStatus ?? null,
    paidOrderId: data.paidOrderId ?? null,
    paidAmountIdr: data.paidAmountIdr ?? null,
    paymentType: data.paymentType ?? null,
    reconciliationNote: data.reconciliationNote ?? null,
    createdAt: toIso(data.createdAt),
    paidAt: toIso(data.paidAt),
    updatedAt: toIso(data.updatedAt),
  };
}

export function createPaymentRouter({
  db,
  auth,
  midtrans,
  FieldValue,
  Timestamp,
  finishUrl,
  now = () => Date.now(),
  orderIdFactory = buildOrderId,
}) {
  const router = Router();

  async function authenticate(req) {
    const match = req.get('authorization')?.match(/^Bearer\s+(.+)$/i);
    if (!match) throw new PaymentHttpError(401, 'unauthenticated', 'Silakan login terlebih dahulu.');
    let decoded;
    try {
      decoded = await auth.verifyIdToken(match[1]);
    } catch {
      throw new PaymentHttpError(401, 'unauthenticated', 'Token login tidak valid atau kedaluwarsa. Silakan login kembali.');
    }
    let userSnap;
    try {
      userSnap = await db.doc(`users/${decoded.uid}`).get();
    } catch {
      throw new PaymentHttpError(503, 'firebase-admin-unavailable', 'Backend Firebase belum terhubung.');
    }
    if (!userSnap.exists) {
      throw new PaymentHttpError(403, 'permission-denied', 'Profil akun tidak ditemukan.');
    }
    const profile = userSnap.data();
    if (!['praktikan', 'asisten', 'admin'].includes(profile?.role)) {
      throw new PaymentHttpError(403, 'permission-denied', 'Akun tidak memiliki akses aktif.');
    }
    return { ...profile, uid: decoded.uid, email: decoded.email ?? profile?.email ?? null };
  }

  /**
   * Authoritative, idempotent reconciliation transaction shared by both Midtrans webhook (SRS-18)
   * and owner status refresh/reconcile (SRS-17/18). Never mutates attendances/{attendanceId}.
   */
  async function reconcilePayment({ orderId, verified, source, rawPayloadMeta = null }) {
    const mappedStatus = mapMidtransStatus(verified.transactionStatus, verified.fraudStatus);
    if (!mappedStatus) {
      throw new PaymentHttpError(422, 'unsupported-gateway-status', 'Status pembayaran dari gateway tidak dikenali.');
    }

    const attemptRef = db.doc(`${ATTEMPTS_COLLECTION}/${orderId}`);
    const eventKey = webhookEventKey(orderId, verified);
    const logRef = db.doc(`${WEBHOOK_LOGS_COLLECTION}/${eventKey}`);
    const currentNowMs = now();

    return db.runTransaction(async (tx) => {
      const attemptSnap = await tx.get(attemptRef);
      if (!attemptSnap.exists) {
        throw new PaymentHttpError(404, 'unknown-order', 'Transaksi pembayaran tidak ditemukan.');
      }
      const attempt = attemptSnap.data();
      const expectedAmount = parseGrossAmountIdr(attempt.amountIdr);
      if (!expectedAmount || verified.grossAmountIdr !== expectedAmount) {
        throw new PaymentHttpError(400, 'amount-mismatch', 'Nominal transaksi dari gateway tidak cocok dengan tagihan.');
      }

      const billRef = db.doc(`${BILLS_COLLECTION}/${attempt.billId}`);
      const billSnap = await tx.get(billRef);
      if (!billSnap.exists) {
        throw new PaymentHttpError(404, 'bill-not-found', 'Tagihan terkait tidak ditemukan.');
      }
      const bill = billSnap.data();
      const billOwner = readBillOwnerUid(bill);
      if (!billOwner || billOwner !== attempt.studentUid) {
        throw new PaymentHttpError(409, 'owner-mismatch', 'Pemilik tagihan tidak cocok dengan attempt pembayaran.');
      }

      const billAmount = readBillAmountIdr(bill);
      if (!billAmount || billAmount !== expectedAmount) {
        throw new PaymentHttpError(400, 'amount-mismatch', 'Nominal tagihan tidak cocok dengan attempt pembayaran.');
      }

      const existingLog = await tx.get(logRef);
      const serverNow = FieldValue.serverTimestamp();

      // Monotonic guard: once paid, never downgrade by duplicate or out-of-order callbacks.
      if (bill.status === 'paid' || attempt.status === 'paid') {
        if (!existingLog.exists) {
          tx.set(logRef, {
            eventKey,
            orderId,
            billId: attempt.billId,
            studentUid: attempt.studentUid,
            source,
            gatewayStatus: verified.transactionStatus,
            mappedStatus,
            outcome: 'ignored-already-paid',
            receivedAt: serverNow,
            ...(rawPayloadMeta ? { payloadMeta: rawPayloadMeta } : {}),
          });
        }
        return {
          ok: true,
          ignored: 'already-paid',
          billId: attempt.billId,
          orderId,
          billStatus: bill.status,
          attemptStatus: attempt.status,
          paidAt: toIso(bill.paidAt ?? attempt.paidAt),
          amountIdr: billAmount,
        };
      }

      if (!canTransitionAttemptStatus(attempt.status, mappedStatus)) {
        if (!existingLog.exists) {
          tx.set(logRef, {
            eventKey,
            orderId,
            billId: attempt.billId,
            studentUid: attempt.studentUid,
            source,
            gatewayStatus: verified.transactionStatus,
            mappedStatus,
            outcome: 'ignored-stale-transition',
            receivedAt: serverNow,
          });
        }
        return {
          ok: true,
          ignored: 'stale-transition',
          billId: attempt.billId,
          orderId,
          billStatus: bill.status,
          attemptStatus: attempt.status,
          paidAt: toIso(bill.paidAt),
          amountIdr: billAmount,
        };
      }

      const verifiedPaidAt =
        mappedStatus === 'paid'
          ? parseMidtransTimestamp(verified.settlementTime || verified.transactionTime, Timestamp, currentNowMs)
          : null;

      const attemptUpdate = {
        status: mappedStatus,
        gatewayStatus: verified.transactionStatus,
        fraudStatus: verified.fraudStatus ?? null,
        paymentType: verified.paymentType ?? attempt.paymentType ?? null,
        transactionId: verified.transactionId ?? attempt.transactionId ?? null,
        lastVerifiedAt: serverNow,
        updatedAt: serverNow,
        ...(source === 'webhook' ? { lastWebhookAt: serverNow } : {}),
        ...(verifiedPaidAt ? { paidAt: verifiedPaidAt } : {}),
      };
      tx.update(attemptRef, attemptUpdate);

      const billIsVoid = isBillVoidOrDeleted(bill, null);
      let nextBillStatus = bill.status ?? 'unpaid';

      if (billIsVoid) {
        // D05 race policy: retain financial proof if Midtrans settled after void, never erase audit trail.
        if (mappedStatus === 'paid') {
          tx.update(billRef, {
            paidAt: verifiedPaidAt,
            paidAmountIdr: expectedAmount,
            paidOrderId: orderId,
            paidTransactionId: verified.transactionId ?? null,
            paymentType: verified.paymentType ?? null,
            latestOrderId: orderId,
            latestAttemptId: orderId,
            latestGatewayStatus: verified.transactionStatus,
            activeOrderId: null,
            activeAttemptId: null,
            activeSnapToken: null,
            activeCheckoutUrl: null,
            activeAttemptExpiresAt: null,
            checkoutClaim: null,
            reconciliationNote: 'settled-after-void',
            updatedAt: serverNow,
          });
        } else {
          tx.update(billRef, {
            latestGatewayStatus: verified.transactionStatus,
            ...(bill.activeOrderId === orderId
              ? {
                  activeOrderId: null,
                  activeAttemptId: null,
                  activeSnapToken: null,
                  activeCheckoutUrl: null,
                  activeAttemptExpiresAt: null,
                  checkoutClaim: null,
                }
              : {}),
            updatedAt: serverNow,
          });
        }
      } else if (mappedStatus === 'paid') {
        nextBillStatus = 'paid';
        tx.update(billRef, {
          status: 'paid',
          paidAt: verifiedPaidAt,
          paidAmountIdr: expectedAmount,
          paidOrderId: orderId,
          paidTransactionId: verified.transactionId ?? null,
          paymentType: verified.paymentType ?? null,
          latestOrderId: orderId,
          latestAttemptId: orderId,
          latestGatewayStatus: verified.transactionStatus,
          activeOrderId: null,
          activeAttemptId: null,
          activeSnapToken: null,
          activeCheckoutUrl: null,
          activeAttemptExpiresAt: null,
          checkoutClaim: null,
          updatedAt: serverNow,
        });
      } else if (mappedStatus === 'pending') {
        nextBillStatus = 'pending';
        tx.update(billRef, {
          status: 'pending',
          latestOrderId: orderId,
          latestAttemptId: orderId,
          latestGatewayStatus: verified.transactionStatus,
          updatedAt: serverNow,
        });
      } else {
        // failed / expired / cancelled: release active checkout slot so practitioner can retry.
        const isCurrentActive = bill.activeOrderId === orderId;
        nextBillStatus = isCurrentActive ? 'unpaid' : bill.status ?? 'unpaid';
        tx.update(billRef, {
          status: nextBillStatus,
          latestOrderId: orderId,
          latestAttemptId: orderId,
          latestGatewayStatus: verified.transactionStatus,
          ...(isCurrentActive
            ? {
                activeOrderId: null,
                activeAttemptId: null,
                activeSnapToken: null,
                activeCheckoutUrl: null,
                activeAttemptExpiresAt: null,
                checkoutClaim: null,
              }
            : {}),
          updatedAt: serverNow,
        });
      }

      if (!existingLog.exists) {
        tx.set(logRef, {
          eventKey,
          orderId,
          billId: attempt.billId,
          studentUid: attempt.studentUid,
          source,
          gatewayStatus: verified.transactionStatus,
          mappedStatus,
          resultingBillStatus: nextBillStatus,
          outcome: 'applied',
          receivedAt: serverNow,
          ...(rawPayloadMeta ? { payloadMeta: rawPayloadMeta } : {}),
        });
      }

      return {
        ok: true,
        ignored: null,
        billId: attempt.billId,
        orderId,
        billStatus: nextBillStatus,
        attemptStatus: mappedStatus,
        paidAt: toIso(verifiedPaidAt),
        amountIdr: expectedAmount,
        paymentType: verified.paymentType ?? null,
        reconciliationNote: billIsVoid && mappedStatus === 'paid' ? 'settled-after-void' : null,
      };
    });
  }

  // SRS-17: Create or reuse an idempotent Midtrans Sandbox Snap checkout session.
  router.post('/checkout', async (req, res, next) => {
    try {
      const identity = await authenticate(req);
      if (identity.role !== 'praktikan') {
        throw new PaymentHttpError(403, 'permission-denied', 'Checkout pembayaran denda hanya tersedia untuk akun Praktikan.');
      }
      if (!midtrans) {
        throw new PaymentHttpError(503, 'payment-not-configured', 'Konfigurasi Midtrans Sandbox di server belum lengkap.');
      }

      const billId = requireDocumentId(req.body?.billId, 'Tagihan');
      const idempotencyKey =
        typeof req.body?.idempotencyKey === 'string' && req.body.idempotencyKey.trim()
          ? req.body.idempotencyKey.trim().slice(0, 80)
          : null;
      const clientSuppliedAmount = req.body?.amountIdr ?? req.body?.grossAmount;

      const billRef = db.doc(`${BILLS_COLLECTION}/${billId}`);
      const currentNowMs = now();

      // Phase 1: Atomically verify ownership, bill status, tombstone, amount, and claim checkout slot.
      const claim = await db.runTransaction(async (tx) => {
        const billSnap = await tx.get(billRef);
        if (!billSnap.exists) {
          throw new PaymentHttpError(404, 'bill-not-found', 'Tagihan denda tidak ditemukan.');
        }
        const bill = billSnap.data();
        const ownerUid = readBillOwnerUid(bill);
        if (!ownerUid || ownerUid !== identity.uid) {
          throw new PaymentHttpError(403, 'permission-denied', 'Kamu tidak berhak membayar tagihan milik akun lain.');
        }

        const scheduleSnap = bill.scheduleId ? await tx.get(db.doc(`schedules/${bill.scheduleId}`)) : null;
        const schedule = scheduleSnap?.exists ? scheduleSnap.data() : null;

        if (bill.status === 'paid') {
          throw new PaymentHttpError(409, 'bill-already-paid', 'Tagihan ini sudah lunas.');
        }
        if (isBillVoidOrDeleted(bill, schedule)) {
          throw new PaymentHttpError(410, 'bill-void', 'Tagihan ini dibatalkan karena kegiatan terkait telah dihapus.');
        }

        const amountIdr = readBillAmountIdr(bill);
        if (!amountIdr) {
          throw new PaymentHttpError(422, 'invalid-bill-amount', 'Nominal tagihan di server tidak valid.');
        }

        if (clientSuppliedAmount !== undefined && parseGrossAmountIdr(clientSuppliedAmount) !== amountIdr) {
          throw new PaymentHttpError(400, 'amount-mismatch', 'Nominal pembayaran harus mengikuti nominal resmi di server.');
        }

        // Reuse active non-expired pending checkout (double-tap / reopen safe).
        if (typeof bill.activeOrderId === 'string' && bill.activeOrderId) {
          const activeSnap = await tx.get(db.doc(`${ATTEMPTS_COLLECTION}/${bill.activeOrderId}`));
          if (activeSnap.exists) {
            const active = activeSnap.data();
            const expMs = toMillis(active.expiresAt);
            const stillValid =
              active.status === 'pending' &&
              typeof active.redirectUrl === 'string' &&
              active.redirectUrl.startsWith('https://') &&
              (!Number.isFinite(expMs) || expMs > currentNowMs);
            if (stillValid) {
              return {
                reused: true,
                billId,
                orderId: bill.activeOrderId,
                amountIdr,
                snapToken: active.snapToken ?? bill.activeSnapToken ?? null,
                redirectUrl: active.redirectUrl,
                expiresAt: toIso(active.expiresAt),
              };
            }
          }
        }

        // Prevent concurrent in-flight checkout creation on rapid double-tap.
        const existingClaim = bill.checkoutClaim;
        const claimMs = toMillis(existingClaim?.claimedAt);
        if (existingClaim?.orderId && Number.isFinite(claimMs) && currentNowMs - claimMs < CLAIM_TTL_MS) {
          throw new PaymentHttpError(
            409,
            'checkout-in-progress',
            'Sesi pembayaran sedang disiapkan. Tunggu sebentar lalu coba lagi.',
          );
        }

        const orderId = orderIdFactory(billId, currentNowMs);
        const attemptRef = db.doc(`${ATTEMPTS_COLLECTION}/${orderId}`);
        const serverNow = FieldValue.serverTimestamp();
        const expiresAt = Timestamp.fromMillis(currentNowMs + ATTEMPT_TTL_MS);

        tx.set(attemptRef, {
          attemptId: orderId,
          orderId,
          billId,
          studentUid: identity.uid,
          sessionId: bill.sessionId ?? null,
          scheduleId: bill.scheduleId ?? null,
          courseId: bill.courseId ?? null,
          labId: bill.labId ?? null,
          amountIdr,
          currency: 'IDR',
          status: 'created',
          gatewayStatus: 'creating',
          fraudStatus: null,
          snapToken: null,
          redirectUrl: null,
          paymentType: null,
          transactionId: null,
          clientIdempotencyKey: idempotencyKey,
          source: 'checkout',
          createdAt: serverNow,
          updatedAt: serverNow,
          expiresAt,
          paidAt: null,
        });

        tx.update(billRef, {
          checkoutClaim: {
            orderId,
            key: idempotencyKey,
            claimedAt: Timestamp.fromMillis(currentNowMs),
          },
          updatedAt: serverNow,
        });

        return {
          reused: false,
          billId,
          orderId,
          amountIdr,
          expiresAt,
          itemName: bill.archiveLabel || bill.sessionTitle || 'Denda Keterlambatan Praktikum',
        };
      });

      if (claim.reused) {
        res.json({
          billId: claim.billId,
          orderId: claim.orderId,
          attemptId: claim.orderId,
          amountIdr: claim.amountIdr,
          status: 'pending',
          snapToken: claim.snapToken,
          redirectUrl: claim.redirectUrl,
          expiresAt: claim.expiresAt,
          reused: true,
        });
        return;
      }

      // Phase 2: Create official Snap checkout session in Midtrans Sandbox.
      const attemptRef = db.doc(`${ATTEMPTS_COLLECTION}/${claim.orderId}`);
      let snap;
      try {
        snap = await midtrans.createSnapTransaction({
          orderId: claim.orderId,
          amountIdr: claim.amountIdr,
          itemId: billId,
          itemName: claim.itemName,
          customerName: identity.name,
          customerEmail: identity.email,
          finishUrl,
        });
      } catch (gatewayError) {
        await db.runTransaction(async (tx) => {
          const billSnap = await tx.get(billRef);
          const serverNow = FieldValue.serverTimestamp();
          tx.update(attemptRef, {
            status: 'failed',
            gatewayStatus: gatewayError?.code ?? 'gateway-error',
            updatedAt: serverNow,
          });
          if (billSnap.exists && billSnap.data().checkoutClaim?.orderId === claim.orderId) {
            tx.update(billRef, { checkoutClaim: null, updatedAt: serverNow });
          }
        });
        throw gatewayError;
      }

      // Phase 3: Commit active checkout URL & re-check race against concurrent void/delete/paid.
      // Return abort errors instead of throwing inside the transaction so cleanup writes commit atomically.
      const phase3 = await db.runTransaction(async (tx) => {
        const billSnap = await tx.get(billRef);
        const serverNow = FieldValue.serverTimestamp();
        if (!billSnap.exists) {
          tx.update(attemptRef, { status: 'cancelled', gatewayStatus: 'bill-deleted', updatedAt: serverNow });
          return {
            abortError: new PaymentHttpError(404, 'bill-not-found', 'Tagihan tidak lagi tersedia.'),
          };
        }
        const latestBill = billSnap.data();
        const scheduleSnap = latestBill.scheduleId
          ? await tx.get(db.doc(`schedules/${latestBill.scheduleId}`))
          : null;
        if (latestBill.status === 'paid') {
          tx.update(attemptRef, { status: 'cancelled', gatewayStatus: 'bill-already-paid', updatedAt: serverNow });
          tx.update(billRef, { checkoutClaim: null, updatedAt: serverNow });
          return {
            abortError: new PaymentHttpError(409, 'bill-already-paid', 'Tagihan ini sudah lunas.'),
          };
        }
        if (isBillVoidOrDeleted(latestBill, scheduleSnap?.exists ? scheduleSnap.data() : null)) {
          tx.update(attemptRef, { status: 'cancelled', gatewayStatus: 'bill-void', updatedAt: serverNow });
          tx.update(billRef, { checkoutClaim: null, updatedAt: serverNow });
          return {
            abortError: new PaymentHttpError(410, 'bill-void', 'Tagihan dibatalkan karena kegiatan terkait telah dihapus.'),
          };
        }

        tx.update(attemptRef, {
          status: 'pending',
          gatewayStatus: 'pending',
          snapToken: snap.snapToken,
          redirectUrl: snap.redirectUrl,
          updatedAt: serverNow,
        });
        tx.update(billRef, {
          status: 'pending',
          activeOrderId: claim.orderId,
          activeAttemptId: claim.orderId,
          activeSnapToken: snap.snapToken,
          activeCheckoutUrl: snap.redirectUrl,
          activeAttemptExpiresAt: claim.expiresAt,
          latestOrderId: claim.orderId,
          latestAttemptId: claim.orderId,
          latestGatewayStatus: 'pending',
          checkoutClaim: null,
          updatedAt: serverNow,
        });
        return { abortError: null };
      });
      if (phase3.abortError) {
        throw phase3.abortError;
      }

      res.json({
        billId: claim.billId,
        orderId: claim.orderId,
        attemptId: claim.orderId,
        amountIdr: claim.amountIdr,
        status: 'pending',
        snapToken: snap.snapToken,
        redirectUrl: snap.redirectUrl,
        expiresAt: toIso(claim.expiresAt),
        reused: false,
      });
    } catch (error) {
      next(error);
    }
  });

  // SRS-18: Midtrans Sandbox HTTP Notification Webhook (signature + Get Status verified).
  router.post('/midtrans/webhook', async (req, res, next) => {
    try {
      if (!midtrans) {
        throw new PaymentHttpError(503, 'payment-not-configured', 'Konfigurasi Midtrans Sandbox di server belum lengkap.');
      }
      const body = req.body ?? {};
      const orderId = typeof body.order_id === 'string' ? body.order_id.trim() : '';
      const statusCode = body.status_code != null ? String(body.status_code).trim() : '';
      const grossAmount = body.gross_amount != null ? String(body.gross_amount).trim() : '';
      const signatureKey = typeof body.signature_key === 'string' ? body.signature_key.trim() : '';

      const validSignature = Boolean(
        orderId &&
          statusCode &&
          grossAmount &&
          signatureKey &&
          verifyMidtransSignature({
            orderId,
            statusCode,
            grossAmount,
            signatureKey,
            serverKey: midtrans.signatureSecretKey ?? midtrans.serverKey,
          }),
      );
      console.log('Midtrans webhook received:', {
        orderId: orderId || null,
        statusCode: statusCode || null,
        grossAmount: grossAmount || null,
        transactionStatus: typeof body.transaction_status === 'string' ? body.transaction_status : null,
        hasSignature: Boolean(signatureKey),
        validSignature,
      });

      if (!orderId || !statusCode || !grossAmount || !signatureKey) {
        throw new PaymentHttpError(400, 'invalid-webhook', 'Payload webhook Midtrans tidak lengkap.');
      }
      if (orderId.includes('/') || orderId.length > 128) {
        throw new PaymentHttpError(400, 'invalid-webhook', 'Format order_id tidak valid.');
      }

      if (!validSignature) {
        throw new PaymentHttpError(401, 'invalid-signature', 'Signature webhook Midtrans tidak valid.');
      }

      // Midtrans Dashboard "Test notification URL" sends a signed synthetic order_id starting with payment_notif_test_.
      if (orderId.startsWith('payment_notif_test_')) {
        res.json({ ok: true, testNotification: true, orderId });
        return;
      }

      const attemptSnap = await db.doc(`${ATTEMPTS_COLLECTION}/${orderId}`).get();
      if (!attemptSnap.exists) {
        throw new PaymentHttpError(404, 'unknown-order', 'Order pembayaran tidak dikenali.');
      }
      const attempt = attemptSnap.data();
      const payloadAmountIdr = parseGrossAmountIdr(grossAmount);
      if (!payloadAmountIdr || payloadAmountIdr !== parseGrossAmountIdr(attempt.amountIdr)) {
        throw new PaymentHttpError(400, 'amount-mismatch', 'Nominal webhook tidak cocok dengan nominal tagihan.');
      }

      // Authoritative Midtrans Get Status verification from server.
      const verified = await midtrans.getTransactionStatus(orderId);
      if (!verified.found) {
        throw new PaymentHttpError(404, 'unknown-order', 'Order tidak ditemukan pada Midtrans Sandbox.');
      }
      if (verified.orderId !== orderId) {
        throw new PaymentHttpError(400, 'order-mismatch', 'Order ID status gateway tidak cocok.');
      }

      const result = await reconcilePayment({
        orderId,
        verified,
        source: 'webhook',
        rawPayloadMeta: {
          statusCode,
          transactionStatus: typeof body.transaction_status === 'string' ? body.transaction_status : null,
          paymentType: typeof body.payment_type === 'string' ? body.payment_type : null,
        },
      });
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  // SRS-17 / SRS-18: Authenticated owner status reconciliation (used after returning from Snap Checkout).
  router.post('/bills/:billId/reconcile', async (req, res, next) => {
    try {
      const identity = await authenticate(req);
      if (!midtrans) {
        throw new PaymentHttpError(503, 'payment-not-configured', 'Konfigurasi Midtrans Sandbox di server belum lengkap.');
      }
      const billId = requireDocumentId(req.params.billId, 'Tagihan');
      const billSnap = await db.doc(`${BILLS_COLLECTION}/${billId}`).get();
      if (!billSnap.exists) {
        throw new PaymentHttpError(404, 'bill-not-found', 'Tagihan tidak ditemukan.');
      }
      const bill = billSnap.data();
      const ownerUid = readBillOwnerUid(bill);
      if (identity.role !== 'admin' && ownerUid !== identity.uid) {
        throw new PaymentHttpError(403, 'permission-denied', 'Kamu tidak memiliki akses ke tagihan ini.');
      }

      const requestedOrderId =
        typeof req.body?.orderId === 'string' && req.body.orderId.trim()
          ? requireDocumentId(req.body.orderId, 'Order')
          : null;
      const orderId = requestedOrderId || bill.activeOrderId || bill.latestOrderId || null;

      if (!orderId) {
        res.json({
          ok: true,
          billId,
          orderId: null,
          billStatus: bill.status ?? 'unpaid',
          attemptStatus: null,
          paidAt: toIso(bill.paidAt),
          amountIdr: readBillAmountIdr(bill),
        });
        return;
      }

      const attemptSnap = await db.doc(`${ATTEMPTS_COLLECTION}/${orderId}`).get();
      if (!attemptSnap.exists || attemptSnap.data().billId !== billId) {
        throw new PaymentHttpError(404, 'unknown-order', 'Attempt pembayaran tidak cocok dengan tagihan ini.');
      }

      const verified = await midtrans.getTransactionStatus(orderId);
      if (!verified.found) {
        // User may have opened Snap Checkout and closed before selecting a payment method.
        res.json({
          ok: true,
          billId,
          orderId,
          billStatus: bill.status ?? 'pending',
          attemptStatus: attemptSnap.data().status ?? 'pending',
          paidAt: toIso(bill.paidAt),
          amountIdr: readBillAmountIdr(bill),
          pendingSelection: true,
        });
        return;
      }

      const result = await reconcilePayment({ orderId, verified, source: 'reconcile' });
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  // Owner / Admin authoritative bill + attempts read endpoint.
  router.get('/bills/:billId', async (req, res, next) => {
    try {
      const identity = await authenticate(req);
      const billId = requireDocumentId(req.params.billId, 'Tagihan');
      const billSnap = await db.doc(`${BILLS_COLLECTION}/${billId}`).get();
      if (!billSnap.exists) {
        throw new PaymentHttpError(404, 'bill-not-found', 'Tagihan tidak ditemukan.');
      }
      const bill = billSnap.data();
      const ownerUid = readBillOwnerUid(bill);
      if (identity.role !== 'admin' && ownerUid !== identity.uid) {
        throw new PaymentHttpError(403, 'permission-denied', 'Kamu tidak memiliki akses ke tagihan ini.');
      }
      const attemptsSnap = await db
        .collection(ATTEMPTS_COLLECTION)
        .where('billId', '==', billId)
        .get();
      const attempts = attemptsSnap.docs
        .map((doc) => serializeAttempt(doc.id, doc.data()))
        .sort((a, b) => Date.parse(b.createdAt ?? '0') - Date.parse(a.createdAt ?? '0'));
      res.json({
        bill: serializeBill(billSnap.id, bill),
        attempts,
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

export function paymentErrorHandler(error, _req, res, _next) {
  if (error instanceof PaymentHttpError || error instanceof MidtransError) {
    res.status(error.status).json({ code: error.code, message: error.message });
    return;
  }
  const status = Number.isInteger(error?.status) ? error.status : 500;
  if (status >= 500) console.error('Payment API request failed:', error?.message ?? 'unknown error');
  res.status(status).json({
    code: error?.code ?? 'internal',
    message: status >= 500 ? 'Terjadi kesalahan pada server pembayaran.' : error.message,
  });
}
