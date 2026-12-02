import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createPaymentApiClient,
  isAllowedMidtransCheckoutUrl,
  PaymentApiError,
  validatePaymentApiBaseUrl,
} from '../src/features/payment/api';
import {
  attemptStatusTone,
  attendanceCorrectionReviewNotice,
  billArchiveNotice,
  billStatusTone,
  filterBills,
  resolveBillCheckoutAction,
  summarizeBills,
} from '../src/features/payment/summary';
import {
  formatIdr,
  isPayableBill,
  parseAttemptDocument,
  parseBillDocument,
} from '../src/features/payment/types';

test('payment helpers format IDR amounts and parse bills safely with Fahri forward-compatible fields', () => {
  assert.equal(formatIdr(0), 'Rp0');
  assert.equal(formatIdr(5000), 'Rp5.000');
  assert.equal(formatIdr(15000), 'Rp15.000');
  assert.equal(formatIdr(1250000), 'Rp1.250.000');

  const bill = parseBillDocument('bill-1', {
    userId: 'student-1',
    amount: 15000,
    status: 'unpaid',
    sessionTitle: 'Modul 2 · PPK',
    createdAt: '2026-11-28T10:00:00.000Z',
  });
  assert.equal(bill.studentUid, 'student-1');
  assert.equal(bill.amountIdr, 15000);
  assert.equal(bill.archiveLabel, 'Modul 2 · PPK');
  assert.equal(isPayableBill(bill), true);

  const deletedBill = parseBillDocument('bill-2', {
    studentUid: 'student-1',
    amountIdr: 15000,
    status: 'unpaid',
    scheduleDeletedAt: '2026-11-28T11:00:00.000Z',
  });
  assert.equal(deletedBill.status, 'void');
  assert.equal(isPayableBill(deletedBill), false);

  const paidBill = parseBillDocument('bill-3', {
    studentUid: 'student-1',
    amountIdr: 15000,
    status: 'paid',
    paidOrderId: 'TLB-1',
    duplicatePaymentDetected: true,
    duplicatePaidOrderIds: ['TLB-2'],
    reconciliationNote: 'duplicate-settlement',
  });
  assert.equal(isPayableBill(paidBill), false);
  assert.equal(paidBill.duplicatePaymentDetected, true);
  assert.deepEqual(paidBill.duplicatePaidOrderIds, ['TLB-2']);

  const attempt = parseAttemptDocument('TLB-1', {
    billId: 'bill-1',
    studentUid: 'student-1',
    amountIdr: '15000.00',
    status: 'pending',
    gatewayStatus: 'pending',
  });
  assert.equal(attempt.orderId, 'TLB-1');
  assert.equal(attempt.amountIdr, 15000);
  assert.equal(attempt.status, 'pending');
  assert.equal(attempt.duplicatePayment, false);

  const duplicateAttempt = parseAttemptDocument('TLB-2', {
    billId: 'bill-3',
    studentUid: 'student-1',
    amountIdr: 15000,
    status: 'paid',
    gatewayStatus: 'settlement',
    duplicatePayment: true,
    reconciliationNote: 'duplicate-settlement',
  });
  assert.equal(duplicateAttempt.status, 'paid');
  assert.equal(duplicateAttempt.duplicatePayment, true);
  assert.equal(duplicateAttempt.reconciliationNote, 'duplicate-settlement');
});

test('payment URL validators enforce HTTPS for public endpoints and official Midtrans Sandbox checkout hosts', () => {
  assert.equal(validatePaymentApiBaseUrl('https://pay.techlab.example/'), 'https://pay.techlab.example');
  assert.equal(validatePaymentApiBaseUrl('http://127.0.0.1:8789/'), 'http://127.0.0.1:8789');
  assert.equal(validatePaymentApiBaseUrl('http://192.168.1.12:8789'), 'http://192.168.1.12:8789');
  assert.throws(() => validatePaymentApiBaseUrl('http://public.example.com'), PaymentApiError);
  assert.throws(() => validatePaymentApiBaseUrl('https://user:pass@pay.techlab.example'), PaymentApiError);

  assert.equal(
    isAllowedMidtransCheckoutUrl('https://app.sandbox.midtrans.com/snap/v4/redirection/abc'),
    true,
  );
  assert.equal(
    isAllowedMidtransCheckoutUrl('https://simulator.sandbox.midtrans.com/qris/index'),
    true,
  );
  assert.equal(
    isAllowedMidtransCheckoutUrl('http://app.sandbox.midtrans.com/snap/v4/redirection/abc'),
    false,
  );
  assert.equal(
    isAllowedMidtransCheckoutUrl('https://evil-phishing.example.com/midtrans'),
    false,
  );
});

test('payment API client sends Firebase ID token, never sends client amount, rejects phishing redirectUrl, and reconciles cleanly', async () => {
  const seenRequests: { url: string; method: string; auth: string | null; body: unknown }[] = [];
  const api = createPaymentApiClient({
    baseUrl: 'https://pay.techlab.example',
    getIdToken: async () => 'firebase-id-token-123',
    fetcher: (async (url: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      seenRequests.push({
        url: String(url),
        method: init?.method ?? 'GET',
        auth: headers.get('Authorization'),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });

      if (String(url).endsWith('/api/payments/checkout')) {
        const parsed = JSON.parse(String(init?.body ?? '{}'));
        if (parsed.billId === 'bill-phish') {
          return new Response(
            JSON.stringify({
              billId: 'bill-phish',
              orderId: 'TLB-BAD',
              amountIdr: 15000,
              status: 'pending',
              redirectUrl: 'https://evil.example.com/fake-snap',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            billId: parsed.billId,
            orderId: 'TLB-OK-1',
            attemptId: 'TLB-OK-1',
            amountIdr: 15000,
            status: 'pending',
            snapToken: 'snap-tok-1',
            redirectUrl: 'https://app.sandbox.midtrans.com/snap/v4/redirection/snap-tok-1',
            expiresAt: '2026-11-29T10:00:00.000Z',
            reused: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (String(url).endsWith('/api/payments/bills/bill-1/reconcile')) {
        return new Response(
          JSON.stringify({
            ok: true,
            billId: 'bill-1',
            orderId: 'TLB-OK-1',
            billStatus: 'paid',
            attemptStatus: 'paid',
            paidAt: '2026-11-28T20:15:00.000Z',
            amountIdr: 15000,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response(
        JSON.stringify({ error: 'bill-not-found', message: 'Tagihan tidak ditemukan.' }),
        { status: 404, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch,
  });

  const session = await api.startCheckout('bill-1', 'idem-1');
  assert.equal(session.orderId, 'TLB-OK-1');
  assert.equal(session.amountIdr, 15000);
  assert.equal(seenRequests[0].auth, 'Bearer firebase-id-token-123');
  assert.deepEqual(seenRequests[0].body, { billId: 'bill-1', idempotencyKey: 'idem-1' });

  await assert.rejects(
    () => api.startCheckout('bill-phish'),
    (error: unknown) => error instanceof PaymentApiError && error.code === 'invalid-checkout-url',
  );

  const reconciled = await api.reconcileBill('bill-1', 'TLB-OK-1');
  assert.equal(reconciled.billStatus, 'paid');
  assert.equal(reconciled.attemptStatus, 'paid');

  await assert.rejects(
    () => api.getBillDetail('missing'),
    (error: unknown) => error instanceof PaymentApiError && error.status === 404,
  );
});

test('SRS-19: summarizes only verified paid bills, filters immutably, and resolves retry lifecycle after failed attempt', () => {
  const bills = [
    parseBillDocument('b-unpaid', { studentUid: 'u1', amountIdr: 15000, status: 'unpaid' }),
    parseBillDocument('b-pending', {
      studentUid: 'u1',
      amountIdr: 15000,
      status: 'pending',
      activeOrderId: 'TLB-PEND-1',
    }),
    parseBillDocument('b-failed', { studentUid: 'u1', amountIdr: 15000, status: 'failed' }),
    parseBillDocument('b-paid', {
      studentUid: 'u1',
      amountIdr: 15000,
      paidAmountIdr: 15000,
      status: 'paid',
    }),
    parseBillDocument('b-void', {
      studentUid: 'u1',
      amountIdr: 15000,
      status: 'void',
      reconciliationNote: 'settled-after-void',
    }),
  ];

  const summary = summarizeBills(bills);
  assert.equal(summary.totalCount, 5);
  assert.equal(summary.unpaidCount, 2); // unpaid + failed
  assert.equal(summary.unpaidTotalIdr, 30000);
  assert.equal(summary.pendingCount, 1);
  assert.equal(summary.pendingTotalIdr, 15000);
  assert.equal(summary.paidCount, 1);
  assert.equal(summary.paidTotalIdr, 15000); // pending/failed/void never counted as paid revenue
  assert.equal(summary.voidCount, 1);

  assert.equal(filterBills(bills, 'all').length, 5);
  assert.deepEqual(
    filterBills(bills, 'unpaid').map((b) => b.billId),
    ['b-unpaid', 'b-failed'],
  );
  assert.deepEqual(
    filterBills(bills, 'pending').map((b) => b.billId),
    ['b-pending'],
  );
  assert.deepEqual(
    filterBills(bills, 'paid').map((b) => b.billId),
    ['b-paid'],
  );
  assert.deepEqual(
    filterBills(bills, 'void').map((b) => b.billId),
    ['b-void'],
  );

  // Lifecycle action labels: pay -> resume -> retry -> none
  assert.equal(resolveBillCheckoutAction(bills[0], []).kind, 'pay');
  assert.equal(resolveBillCheckoutAction(bills[1], []).kind, 'resume');
  assert.equal(
    resolveBillCheckoutAction(bills[0], [
      parseAttemptDocument('TLB-OLD-FAIL', {
        billId: 'b-unpaid',
        studentUid: 'u1',
        amountIdr: 15000,
        status: 'expired',
      }),
    ]).kind,
    'retry',
  );
  assert.equal(resolveBillCheckoutAction(bills[3], []).kind, 'none');
  assert.equal(resolveBillCheckoutAction(bills[4], []).kind, 'none');

  assert.match(billArchiveNotice(bills[4]) ?? '', /D05/);
  assert.equal(billArchiveNotice(bills[3]), null);
});

test('SRS-19 / SRS-08: bill and attempt statuses map to shared StatusChip tones', () => {
  assert.equal(billStatusTone('paid'), 'success');
  assert.equal(billStatusTone('pending'), 'info');
  assert.equal(billStatusTone('unpaid'), 'warning');
  assert.equal(billStatusTone('failed'), 'danger');
  assert.equal(billStatusTone('expired'), 'danger');
  assert.equal(billStatusTone('void'), 'neutral');
  assert.equal(billStatusTone('cancelled'), 'neutral');

  assert.equal(attemptStatusTone('paid'), 'success');
  assert.equal(attemptStatusTone('created'), 'info');
  assert.equal(attemptStatusTone('pending'), 'info');
  assert.equal(attemptStatusTone('failed'), 'danger');
  assert.equal(attemptStatusTone('expired'), 'danger');
  assert.equal(attemptStatusTone('cancelled'), 'neutral');
});

test('attendance correction review flag parses cleanly and builds accurate refund notices for both timelines', () => {
  const paidBeforeCorrection = parseBillDocument('b-paid-corr', {
    studentUid: 'u1',
    amountIdr: 15000,
    paidAmountIdr: 15000,
    status: 'paid',
    attendanceCorrectionReviewRequired: true,
  });
  assert.equal(paidBeforeCorrection.attendanceCorrectionReviewRequired, true);
  assert.equal(paidBeforeCorrection.voidReason, null);
  assert.match(
    attendanceCorrectionReviewNotice(paidBeforeCorrection) ?? '',
    /setelah pembayaran lunas/i,
  );

  const settledAfterExcusedVoid = parseBillDocument('b-void-corr', {
    studentUid: 'u1',
    amountIdr: 15000,
    paidAmountIdr: 15000,
    paidOrderId: 'TLB-LATE-01',
    status: 'void',
    voidReason: 'attendance-corrected-to-excused',
    reconciliationNote: 'settled-after-void',
    attendanceCorrectionReviewRequired: true,
  });
  assert.equal(settledAfterExcusedVoid.attendanceCorrectionReviewRequired, true);
  assert.equal(settledAfterExcusedVoid.voidReason, 'attendance-corrected-to-excused');
  assert.match(
    attendanceCorrectionReviewNotice(settledAfterExcusedVoid) ?? '',
    /setelah tagihan dibatalkan karena koreksi presensi menjadi izin/i,
  );

  const scheduleDeletedSettled = parseBillDocument('b-void-sched', {
    studentUid: 'u1',
    amountIdr: 15000,
    status: 'void',
    reconciliationNote: 'settled-after-void',
  });
  assert.equal(scheduleDeletedSettled.attendanceCorrectionReviewRequired, false);
  assert.equal(attendanceCorrectionReviewNotice(scheduleDeletedSettled), null);
});
