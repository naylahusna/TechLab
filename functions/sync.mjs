import { FieldValue } from 'firebase-admin/firestore';

function sameStudentIds(left, right) {
  return JSON.stringify(left ?? []) === JSON.stringify(right ?? []);
}

// Keep roster snapshots on active sessions in sync even when the client's
// best-effort update fails after a class roster transaction has committed.
export async function syncActiveSessionRostersForClass(
  db,
  { classId, classRef, before, after },
  { serverTimestamp = () => FieldValue.serverTimestamp() } = {},
) {
  if (!classId || !before || !after) return { updated: 0, skipped: true };
  if (sameStudentIds(before.studentIds, after.studentIds)) return { updated: 0, skipped: true };
  const resolvedClassRef = classRef ?? db.doc(`classes/${classId}`);
  const sessions = await db.collection('sessions').where('classId', '==', classId).get();
  let updated = 0;
  for (const snapshot of sessions.docs) {
    await db.runTransaction(async (tx) => {
      const [classSnap, sessionSnap] = await Promise.all([
        tx.get(resolvedClassRef),
        tx.get(snapshot.ref),
      ]);
      if (!classSnap.exists || !sessionSnap.exists) return;
      const currentClass = classSnap.data();
      const session = sessionSnap.data();
      if (!['scheduled', 'open'].includes(session.status)) return;
      const studentIds = currentClass.studentIds ?? [];
      if (sameStudentIds(session.studentIds, studentIds)) return;
      tx.update(snapshot.ref, { studentIds, updatedAt: serverTimestamp() });
      updated += 1;
    });
  }
  return { updated, skipped: false };
}

// A correction from late attendance to excused voids an unpaid fine. Settled
// money stays recorded and is flagged for manual reconciliation/refund review.
export async function reconcileLateBillForOverride(
  db,
  before,
  after,
  { serverTimestamp = () => FieldValue.serverTimestamp() } = {},
) {
  if (!after || after.status !== 'excused' || before?.status === 'excused') {
    return { action: 'noop' };
  }
  if (!after.sessionId || !after.userId) {
    return { action: 'noop' };
  }
  const attendanceRef = db.doc(`attendances/${after.sessionId}_${after.userId}`);
  const billRef = db.doc(`bills/${after.sessionId}_${after.userId}`);
  let action = 'noop';
  await db.runTransaction(async (tx) => {
    const [attendanceSnap, billSnap] = await Promise.all([tx.get(attendanceRef), tx.get(billRef)]);
    if (!attendanceSnap.exists || attendanceSnap.data().isLate !== true || !billSnap.exists) return;
    const bill = billSnap.data();
    const now = serverTimestamp();
    if (bill.status === 'paid' || bill.paidOrderId) {
      if (bill.attendanceCorrectionReviewRequired === true) {
        action = 'already-flagged';
        return;
      }
      tx.update(billRef, {
        attendanceCorrectionReviewRequired: true,
        attendanceCorrectedAt: now,
        updatedAt: now,
      });
      action = 'flagged-for-review';
      return;
    }
    if (bill.status === 'void') {
      action = 'already-void';
      return;
    }
    if (!['unpaid', 'pending', 'failed', 'expired'].includes(bill.status ?? 'unpaid')) return;
    tx.update(billRef, {
      status: 'void',
      voidReason: 'attendance-corrected-to-excused',
      voidedAt: bill.voidedAt ?? now,
      activeOrderId: null,
      activeAttemptId: null,
      activeSnapToken: null,
      activeCheckoutUrl: null,
      activeAttemptExpiresAt: null,
      checkoutClaim: null,
      updatedAt: now,
    });
    action = 'voided';
  });
  return { action };
}
