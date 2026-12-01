import { initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { onDocumentUpdated, onDocumentCreated, onDocumentWritten } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import {
  sessionOpened,
  sessionClosed,
  scheduleChanged,
  scheduleCancelled,
  sessionCancelled,
  classCancelled,
  permissionDecided,
  attendanceOverrideChanged,
  billCreated,
  billPaid,
  paymentStatusChanged,
} from './events.mjs';
import { enqueue, deliver, checkReceipts, maintainDeliveries } from './delivery.mjs';
import { cleanupDeletedSchedule } from './schedule-cleanup.mjs';

initializeApp();
const db = getFirestore();
const options = { region: 'asia-southeast2', retry: true };

export const notifySessionOpened = onDocumentUpdated(
  { ...options, document: 'sessions/{id}' },
  async (event) => {
    const before = event.data.before.data(),
      after = event.data.after.data();
    const [classDoc, schedule] = await Promise.all([
      db.doc(`classes/${after.classId}`).get(),
      db.doc(`schedules/${after.scheduleId}`).get(),
    ]);
    if (!classDoc.exists || !schedule.exists) return;
    await enqueue(
      db,
      event.id,
      sessionOpened(before, after, classDoc.data(), schedule.data(), event.params.id),
    );
    await enqueue(
      db,
      `${event.id}:cancelled`,
      sessionCancelled(before, after, classDoc.data(), schedule.data(), event.params.id),
    );
    await enqueue(
      db,
      `${event.id}:closed`,
      sessionClosed(before, after, classDoc.data(), schedule.data(), event.params.id),
    );
  },
);

export const notifyScheduleChanged = onDocumentUpdated(
  { ...options, document: 'schedules/{id}' },
  async (event) => {
    const before = event.data.before.data(),
      after = event.data.after.data();
    const klass = await db.doc(`classes/${after.classId}`).get();
    if (!klass.exists) return;
    await enqueue(db, event.id, scheduleChanged(before, after, klass.data(), event.params.id));
    await enqueue(
      db,
      `${event.id}:cancelled`,
      scheduleCancelled(before, after, klass.data(), event.params.id),
    );
  },
);

export const notifyClassCancelled = onDocumentUpdated(
  { ...options, document: 'classes/{id}' },
  async (event) =>
    enqueue(
      db,
      event.id,
      classCancelled(event.data.before.data(), event.data.after.data(), event.params.id),
    ),
);

export const cleanupScheduleDeletion = onDocumentUpdated(
  { ...options, timeoutSeconds: 540, memory: '1GiB', document: 'schedules/{id}' },
  async (event) => {
    const before = event.data.before.data();
    const after = event.data.after.data();
    if (!after.deletedAt || before.deletedAt || after.cleanupCompletedAt) return;
    await cleanupDeletedSchedule(db, event.params.id);
  },
);

export const deleteSchedule = onCall({ region: options.region }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Silakan login kembali.');
  const scheduleId = request.data?.scheduleId;
  if (typeof scheduleId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(scheduleId))
    throw new HttpsError('invalid-argument', 'Jadwal tidak valid.');

  const scheduleRef = db.doc(`schedules/${scheduleId}`);
  const result = await db.runTransaction(async (tx) => {
    const scheduleSnap = await tx.get(scheduleRef);
    if (!scheduleSnap.exists) throw new HttpsError('not-found', 'Jadwal tidak ditemukan.');
    const schedule = scheduleSnap.data();
    const [userSnap, classSnap, scopeSnap] = await Promise.all([
      tx.get(db.doc(`users/${uid}`)),
      tx.get(db.doc(`classes/${schedule.classId}`)),
      tx.get(db.doc(`aslabScopes/${uid}`)),
    ]);
    const courses = scopeSnap.data()?.courseNames;
    if (
      userSnap.data()?.role !== 'admin' ||
      !classSnap.exists ||
      classSnap.data()?.archivedAt != null ||
      !Array.isArray(courses) ||
      !courses.includes(classSnap.data()?.courseName)
    )
      throw new HttpsError('permission-denied', 'Jadwal berada di luar cakupan Aslab.');
    if (schedule.deletedAt) return { alreadyDeleted: true };

    tx.update(scheduleRef, {
      archivedAt: schedule.archivedAt ?? FieldValue.serverTimestamp(),
      deletedAt: FieldValue.serverTimestamp(),
      deletedBy: uid,
      deletionId: `delete-${scheduleId}`,
      updatedAt: FieldValue.serverTimestamp(),
    });
    return { alreadyDeleted: false };
  });
  return { ok: true, ...result };
});

export const dispatchPush = onDocumentCreated(
  { ...options, document: 'notificationDeliveries/{id}' },
  async (event) => deliver(db, event.data.ref),
);

export const notifyPermissionDecided = onDocumentUpdated(
  { ...options, document: 'permissions/{id}' },
  async (event) => {
    const after = event.data.after.data();
    const session = await db.doc(`sessions/${after.sessionId}`).get();
    if (!session.exists) return;
    await enqueue(
      db,
      event.id,
      permissionDecided(event.data.before.data(), after, event.params.id, session.data().scheduleId),
    );
  },
);

export const notifyAttendanceOverrideChanged = onDocumentWritten(
  { ...options, document: 'attendanceStatusOverrides/{id}' },
  async (event) => {
    const before = event.data?.before.exists ? event.data.before.data() : null;
    const after = event.data?.after.exists ? event.data.after.data() : null;
    const session = after?.sessionId ? await db.doc(`sessions/${after.sessionId}`).get() : null;
    if (!session?.exists) return;
    await enqueue(
      db,
      event.id,
      attendanceOverrideChanged(before, after, event.params.id, session.data().scheduleId),
    );
  },
);

// Keep roster snapshots on active sessions in sync even when the client's
// best-effort update fails after a class roster transaction has committed.
export const syncActiveSessionRosters = onDocumentUpdated(
  { ...options, document: 'classes/{classId}' },
  async (event) => {
    const before = event.data.before.data();
    const after = event.data.after.data();
    if (JSON.stringify(before.studentIds ?? []) === JSON.stringify(after.studentIds ?? [])) return;
    const classRef = event.data.after.ref;
    const sessions = await db.collection('sessions').where('classId', '==', event.params.classId).get();
    for (const snapshot of sessions.docs) {
      await db.runTransaction(async (tx) => {
        const [classSnap, sessionSnap] = await Promise.all([tx.get(classRef), tx.get(snapshot.ref)]);
        if (!classSnap.exists || !sessionSnap.exists) return;
        const currentClass = classSnap.data();
        const session = sessionSnap.data();
        if (!['scheduled', 'open'].includes(session.status)) return;
        const studentIds = currentClass.studentIds ?? [];
        if (JSON.stringify(session.studentIds ?? []) === JSON.stringify(studentIds)) return;
        tx.update(snapshot.ref, { studentIds, updatedAt: FieldValue.serverTimestamp() });
      });
    }
  },
);

// A correction from late attendance to excused voids an unpaid fine. Settled
// money stays recorded and is flagged for manual reconciliation/refund review.
export const reconcileLateBillAfterExcusedCorrection = onDocumentWritten(
  { ...options, document: 'attendanceStatusOverrides/{id}' },
  async (event) => {
    const before = event.data?.before.exists ? event.data.before.data() : null;
    const after = event.data?.after.exists ? event.data.after.data() : null;
    if (!after || after.status !== 'excused' || before?.status === 'excused') return;
    const attendanceRef = db.doc(`attendances/${after.sessionId}_${after.userId}`);
    const billRef = db.doc(`bills/${after.sessionId}_${after.userId}`);
    await db.runTransaction(async (tx) => {
      const [attendanceSnap, billSnap] = await Promise.all([tx.get(attendanceRef), tx.get(billRef)]);
      if (!attendanceSnap.exists || attendanceSnap.data().isLate !== true || !billSnap.exists) return;
      const bill = billSnap.data();
      const now = FieldValue.serverTimestamp();
      if (bill.status === 'paid' || bill.paidOrderId) {
        if (bill.attendanceCorrectionReviewRequired === true) return;
        tx.update(billRef, {
          attendanceCorrectionReviewRequired: true,
          attendanceCorrectedAt: now,
          updatedAt: now,
        });
        return;
      }
      if (bill.status === 'void') return;
      if (!['unpaid', 'pending'].includes(bill.status ?? 'unpaid')) return;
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
    });
  },
);

export const notifyBillCreated = onDocumentCreated(
  { ...options, document: 'bills/{id}' },
  async (event) => enqueue(db, `bill:${event.params.id}`, billCreated(event.data.data(), event.params.id)),
);

export const notifyBillPaid = onDocumentUpdated(
  { ...options, document: 'bills/{id}' },
  async (event) =>
    enqueue(
      db,
      event.id,
      billPaid(event.data.before.data(), event.data.after.data(), event.params.id),
    ),
);

export const notifyPaymentAttemptChanged = onDocumentUpdated(
  { ...options, document: 'paymentAttempts/{id}' },
  async (event) => {
    const after = event.data.after.data();
    const bill = after.billId ? await db.doc(`bills/${after.billId}`).get() : null;
    await enqueue(
      db,
      event.id,
      paymentStatusChanged(
        event.data.before.data(),
        after,
        bill?.exists ? bill.data() : null,
        event.params.id,
      ),
    );
  },
);

export const monitorPushDelivery = onSchedule(
  { region: options.region, schedule: 'every 15 minutes' },
  async () => {
    await maintainDeliveries(db);
    await checkReceipts(db);
  },
);
