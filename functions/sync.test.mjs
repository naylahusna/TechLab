import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reconcileLateBillForOverride, syncActiveSessionRostersForClass } from './sync.mjs';

function createFakeDb(initialEntries = []) {
  const records = new Map(initialEntries.map(([path, data]) => [path, structuredClone(data)]));
  const updates = [];

  function docRef(path) {
    return {
      path,
      id: path.split('/').at(-1),
      get: async () => ({
        id: path.split('/').at(-1),
        ref: docRef(path),
        exists: records.has(path),
        data: () => (records.has(path) ? structuredClone(records.get(path)) : undefined),
      }),
      update: async (patch) => {
        assert.ok(records.has(path), `Cannot update missing doc ${path}`);
        const next = { ...records.get(path), ...patch };
        records.set(path, next);
        updates.push({ path, patch });
      },
    };
  }

  const db = {
    doc(path) {
      return docRef(path);
    },
    collection(name) {
      return {
        where(field, op, value) {
          assert.equal(op, '==');
          return {
            get: async () => {
              const docs = [];
              for (const [path, data] of records.entries()) {
                const [col, id] = path.split('/');
                if (col === name && data?.[field] === value) {
                  docs.push({
                    id,
                    ref: docRef(path),
                    exists: true,
                    data: () => structuredClone(data),
                  });
                }
              }
              return { empty: docs.length === 0, size: docs.length, docs };
            },
          };
        },
      };
    },
    async runTransaction(run) {
      return run({
        get: (ref) => ref.get(),
        update: (ref, patch) => ref.update(patch),
      });
    },
  };

  return { db, records, updates };
}

test('syncActiveSessionRostersForClass syncs scheduled and open sessions when client update fails, leaving closed/cancelled untouched', async () => {
  const { db, records, updates } = createFakeDb([
    ['classes/cls-1', { studentIds: ['stu-1', 'stu-3'] }],
    ['sessions/ses-scheduled', { classId: 'cls-1', status: 'scheduled', studentIds: ['stu-1', 'stu-2'] }],
    ['sessions/ses-open', { classId: 'cls-1', status: 'open', studentIds: ['stu-1', 'stu-2'] }],
    ['sessions/ses-closed', { classId: 'cls-1', status: 'closed', studentIds: ['stu-1', 'stu-2'] }],
    ['sessions/ses-cancelled', { classId: 'cls-1', status: 'cancelled', studentIds: ['stu-1', 'stu-2'] }],
    ['sessions/ses-other-class', { classId: 'cls-2', status: 'open', studentIds: ['stu-9'] }],
  ]);

  const result = await syncActiveSessionRostersForClass(
    db,
    {
      classId: 'cls-1',
      before: { studentIds: ['stu-1', 'stu-2'] },
      after: { studentIds: ['stu-1', 'stu-3'] },
    },
    { serverTimestamp: () => 'SERVER_TS' },
  );

  assert.deepEqual(result, { updated: 2, skipped: false });
  assert.deepEqual(records.get('sessions/ses-scheduled').studentIds, ['stu-1', 'stu-3']);
  assert.equal(records.get('sessions/ses-scheduled').updatedAt, 'SERVER_TS');
  assert.deepEqual(records.get('sessions/ses-open').studentIds, ['stu-1', 'stu-3']);
  assert.equal(records.get('sessions/ses-open').updatedAt, 'SERVER_TS');
  assert.deepEqual(records.get('sessions/ses-closed').studentIds, ['stu-1', 'stu-2']);
  assert.deepEqual(records.get('sessions/ses-cancelled').studentIds, ['stu-1', 'stu-2']);
  assert.deepEqual(records.get('sessions/ses-other-class').studentIds, ['stu-9']);
  assert.equal(updates.length, 2);
});

test('syncActiveSessionRostersForClass reads latest transactional class roster and skips no-op changes', async () => {
  const { db, records, updates } = createFakeDb([
    // Class roster advanced again before trigger ran -> transaction must apply latest roster.
    ['classes/cls-1', { studentIds: ['stu-1', 'stu-4'] }],
    ['sessions/ses-open', { classId: 'cls-1', status: 'open', studentIds: ['stu-1', 'stu-2'] }],
    ['sessions/ses-already-synced', { classId: 'cls-1', status: 'scheduled', studentIds: ['stu-1', 'stu-4'] }],
  ]);

  const noop = await syncActiveSessionRostersForClass(
    db,
    {
      classId: 'cls-1',
      before: { studentIds: ['stu-1', 'stu-2'] },
      after: { studentIds: ['stu-1', 'stu-2'] },
    },
    { serverTimestamp: () => 'SERVER_TS' },
  );
  assert.deepEqual(noop, { updated: 0, skipped: true });
  assert.equal(updates.length, 0);

  const synced = await syncActiveSessionRostersForClass(
    db,
    {
      classId: 'cls-1',
      before: { studentIds: ['stu-1', 'stu-2'] },
      after: { studentIds: ['stu-1', 'stu-3'] },
    },
    { serverTimestamp: () => 'SERVER_TS' },
  );
  assert.deepEqual(synced, { updated: 1, skipped: false });
  assert.deepEqual(records.get('sessions/ses-open').studentIds, ['stu-1', 'stu-4']);
  assert.equal(updates.length, 1);
});

test('reconcileLateBillForOverride voids a pending late bill and clears active checkout fields', async () => {
  const { db, records } = createFakeDb([
    ['attendances/ses-1_stu-1', { sessionId: 'ses-1', userId: 'stu-1', isLate: true }],
    [
      'bills/ses-1_stu-1',
      {
        status: 'pending',
        amountIdr: 15000,
        activeOrderId: 'TLB-PEND-001',
        activeAttemptId: 'TLB-PEND-001',
        activeSnapToken: 'snap-tok-1',
        activeCheckoutUrl: 'https://app.sandbox.midtrans.com/snap/v4/redirection/snap-tok-1',
        activeAttemptExpiresAt: '2026-12-01T12:00:00Z',
        checkoutClaim: { orderId: 'TLB-PEND-001' },
        latestOrderId: 'TLB-PEND-001',
      },
    ],
  ]);

  const result = await reconcileLateBillForOverride(
    db,
    null,
    { sessionId: 'ses-1', userId: 'stu-1', status: 'excused' },
    { serverTimestamp: () => 'SERVER_TS' },
  );

  assert.deepEqual(result, { action: 'voided' });
  const bill = records.get('bills/ses-1_stu-1');
  assert.equal(bill.status, 'void');
  assert.equal(bill.voidReason, 'attendance-corrected-to-excused');
  assert.equal(bill.voidedAt, 'SERVER_TS');
  assert.equal(bill.activeOrderId, null);
  assert.equal(bill.activeAttemptId, null);
  assert.equal(bill.activeSnapToken, null);
  assert.equal(bill.activeCheckoutUrl, null);
  assert.equal(bill.activeAttemptExpiresAt, null);
  assert.equal(bill.checkoutClaim, null);
  assert.equal(bill.latestOrderId, 'TLB-PEND-001');
  assert.equal(bill.updatedAt, 'SERVER_TS');
});

test('reconcileLateBillForOverride voids unpaid, failed, and expired late bills', async () => {
  for (const initialStatus of ['unpaid', 'failed', 'expired']) {
    const { db, records } = createFakeDb([
      ['attendances/ses-2_stu-2', { sessionId: 'ses-2', userId: 'stu-2', isLate: true }],
      ['bills/ses-2_stu-2', { status: initialStatus, amountIdr: 15000 }],
    ]);

    const result = await reconcileLateBillForOverride(
      db,
      { sessionId: 'ses-2', userId: 'stu-2', status: 'absent' },
      { sessionId: 'ses-2', userId: 'stu-2', status: 'excused' },
      { serverTimestamp: () => 'SERVER_TS' },
    );

    assert.deepEqual(result, { action: 'voided' });
    assert.equal(records.get('bills/ses-2_stu-2').status, 'void');
    assert.equal(records.get('bills/ses-2_stu-2').voidReason, 'attendance-corrected-to-excused');
  }
});

test('reconcileLateBillForOverride flags settled bills for refund review idempotently without erasing payment state', async () => {
  const { db, records, updates } = createFakeDb([
    ['attendances/ses-3_stu-3', { sessionId: 'ses-3', userId: 'stu-3', isLate: true }],
    ['bills/ses-3_stu-3', { status: 'paid', paidOrderId: 'TLB-PAID-001', paidAmountIdr: 15000 }],
    ['attendances/ses-4_stu-4', { sessionId: 'ses-4', userId: 'stu-4', isLate: true }],
    [
      'bills/ses-4_stu-4',
      { status: 'void', paidOrderId: 'TLB-LATE-001', reconciliationNote: 'settled-after-void' },
    ],
  ]);

  const paidFirst = await reconcileLateBillForOverride(
    db,
    null,
    { sessionId: 'ses-3', userId: 'stu-3', status: 'excused' },
    { serverTimestamp: () => 'SERVER_TS' },
  );
  assert.deepEqual(paidFirst, { action: 'flagged-for-review' });
  assert.equal(records.get('bills/ses-3_stu-3').status, 'paid');
  assert.equal(records.get('bills/ses-3_stu-3').paidOrderId, 'TLB-PAID-001');
  assert.equal(records.get('bills/ses-3_stu-3').attendanceCorrectionReviewRequired, true);
  assert.equal(records.get('bills/ses-3_stu-3').attendanceCorrectedAt, 'SERVER_TS');

  // Repeat override write after an intermediate change remains idempotent.
  const paidSecond = await reconcileLateBillForOverride(
    db,
    { sessionId: 'ses-3', userId: 'stu-3', status: 'present' },
    { sessionId: 'ses-3', userId: 'stu-3', status: 'excused' },
    { serverTimestamp: () => 'SERVER_TS_2' },
  );
  assert.deepEqual(paidSecond, { action: 'already-flagged' });
  assert.equal(records.get('bills/ses-3_stu-3').attendanceCorrectedAt, 'SERVER_TS');

  // Settled-after-void bill with paidOrderId also gets flagged when corrected to excused.
  const settledVoid = await reconcileLateBillForOverride(
    db,
    null,
    { sessionId: 'ses-4', userId: 'stu-4', status: 'excused' },
    { serverTimestamp: () => 'SERVER_TS' },
  );
  assert.deepEqual(settledVoid, { action: 'flagged-for-review' });
  assert.equal(records.get('bills/ses-4_stu-4').attendanceCorrectionReviewRequired, true);
  assert.equal(updates.length, 2);
});

test('reconcileLateBillForOverride no-ops for non-excused, already-excused, non-late, missing bill, or already-void unpaid bill', async () => {
  const { db, updates } = createFakeDb([
    ['attendances/ses-on-time_stu-1', { sessionId: 'ses-on-time', userId: 'stu-1', isLate: false }],
    ['bills/ses-on-time_stu-1', { status: 'unpaid', amountIdr: 15000 }],
    ['attendances/ses-void_stu-1', { sessionId: 'ses-void', userId: 'stu-1', isLate: true }],
    ['bills/ses-void_stu-1', { status: 'void', voidReason: 'schedule-deleted' }],
    ['attendances/ses-nobill_stu-1', { sessionId: 'ses-nobill', userId: 'stu-1', isLate: true }],
  ]);

  assert.deepEqual(
    await reconcileLateBillForOverride(db, null, { sessionId: 'ses-on-time', userId: 'stu-1', status: 'present' }),
    { action: 'noop' },
  );
  assert.deepEqual(
    await reconcileLateBillForOverride(
      db,
      { sessionId: 'ses-void', userId: 'stu-1', status: 'excused' },
      { sessionId: 'ses-void', userId: 'stu-1', status: 'excused' },
    ),
    { action: 'noop' },
  );
  assert.deepEqual(
    await reconcileLateBillForOverride(db, null, { sessionId: 'ses-on-time', userId: 'stu-1', status: 'excused' }),
    { action: 'noop' },
  );
  assert.deepEqual(
    await reconcileLateBillForOverride(db, null, { sessionId: 'ses-nobill', userId: 'stu-1', status: 'excused' }),
    { action: 'noop' },
  );
  assert.deepEqual(
    await reconcileLateBillForOverride(db, null, { sessionId: 'ses-void', userId: 'stu-1', status: 'excused' }),
    { action: 'already-void' },
  );
  assert.equal(updates.length, 0);
});
