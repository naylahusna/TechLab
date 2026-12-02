// Server-side practicum operations for the Spark-plan / Vercel 24/7 Cloud backend.
// Mirrors the authoritative Admin SDK logic of `functions/index.mjs` (`deleteSchedule`),
// `functions/schedule-cleanup.mjs` (`cleanupDeletedSchedule`), and `functions/sync.mjs`
// (`reconcileLateBillForOverride`, `syncActiveSessionRostersForClass`) while staying 100%
// self-contained inside `server/` for Vercel deployments whose Root Directory is `server`.
import { Router } from 'express';
import {
  deliverNotificationEvent,
  sendExpoPush,
} from './notifications-api.mjs';

export class PracticumOpsHttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'PracticumOpsHttpError';
    this.status = status;
    this.code = code;
  }
}

function sameStudentIds(left, right) {
  return JSON.stringify(left ?? []) === JSON.stringify(right ?? []);
}

function requireScheduleId(raw) {
  if (typeof raw !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(raw.trim())) {
    throw new PracticumOpsHttpError(400, 'invalid-argument', 'Jadwal tidak valid.');
  }
  return raw.trim();
}

function requireDocId(raw, label) {
  if (typeof raw !== 'string') {
    throw new PracticumOpsHttpError(400, 'invalid-argument', `${label} tidak valid.`);
  }
  const clean = raw.trim();
  if (!clean || clean.includes('/') || clean.length > 128 || clean === '.' || clean === '..') {
    throw new PracticumOpsHttpError(400, 'invalid-argument', `${label} tidak valid.`);
  }
  return clean;
}

const millis = (value) =>
  typeof value === 'number' && Number.isFinite(value)
    ? value
    : (value?.toMillis?.() ?? value?.getTime?.() ?? null);

const formatWibTime = (value) => {
  const ms = millis(value);
  return ms === null
    ? '-'
    : new Date(ms).toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        dateStyle: 'medium',
        timeStyle: 'short',
      });
};

async function deleteQuery(db, query, pageSize = 400) {
  let removed = 0;
  while (true) {
    const page = await query.limit(pageSize).get();
    if (page.empty) return removed;
    const batch = db.batch();
    page.docs.forEach((item) => batch.delete(item.ref));
    await batch.commit();
    removed += page.size;
    if (page.size < pageSize) return removed;
  }
}

async function deleteDocuments(db, references) {
  for (let start = 0; start < references.length; start += 400) {
    const batch = db.batch();
    references.slice(start, start + 400).forEach((ref) => batch.delete(ref));
    await batch.commit();
  }
}

/**
 * Mirrors `functions/sync.mjs` `reconcileLateBillForOverride`.
 * A correction from late attendance to excused voids an unpaid fine. Settled money stays
 * recorded and is flagged for manual reconciliation/refund review (`attendanceCorrectionReviewRequired`).
 */
export async function reconcileLateBillForOverride(
  db,
  before,
  after,
  { FieldValue, serverTimestamp = () => FieldValue.serverTimestamp() } = {},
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

/**
 * Mirrors `functions/sync.mjs` `syncActiveSessionRostersForClass`.
 * Keeps `studentIds` snapshots on active (`scheduled` / `open`) sessions aligned with `classes/{classId}`.
 */
export async function syncActiveSessionRostersForClass(
  db,
  classId,
  { FieldValue, serverTimestamp = () => FieldValue.serverTimestamp() } = {},
) {
  if (!classId) return { updated: 0, skipped: true };
  const classRef = db.doc(`classes/${classId}`);
  const sessions = await db.collection('sessions').where('classId', '==', classId).get();
  let updated = 0;
  for (const snapshot of sessions.docs) {
    await db.runTransaction(async (tx) => {
      const [classSnap, sessionSnap] = await Promise.all([
        tx.get(classRef),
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

/**
 * Mirrors `functions/schedule-cleanup.mjs` `cleanupDeletedSchedule`.
 * Idempotently purges child sessions, attendances, permissions, overrides, manual changes,
 * QR docs, stale notifications, and transactionally voids unpaid/pending bills while preserving paid ones.
 */
export async function cleanupDeletedSchedule(
  db,
  scheduleId,
  { FieldValue, logger = console } = {},
) {
  const scheduleRef = db.doc(`schedules/${scheduleId}`);
  const scheduleSnap = await scheduleRef.get();
  if (!scheduleSnap.exists || !scheduleSnap.data().deletedAt) return { skipped: true };
  const schedule = scheduleSnap.data();
  if (schedule.cleanupCompletedAt) return { skipped: true };

  const sessionQuery = db.collection('sessions').where('scheduleId', '==', scheduleId);
  const [matchingSessions, legacySession] = await Promise.all([
    sessionQuery.get(),
    db.doc(`sessions/${scheduleId}`).get(),
  ]);
  const sessionById = new Map(matchingSessions.docs.map((item) => [item.id, item]));
  if (legacySession.exists) sessionById.set(legacySession.id, legacySession);
  const sessionIds = new Set(sessionById.keys());
  const permissionRefs = [];
  const relatedUsers = new Set();
  const relatedPaths = new Set();
  const billSnapshots = new Map();

  if (schedule.classId) {
    const classSnap = await db.doc(`classes/${schedule.classId}`).get();
    const classData = classSnap.data();
    for (const uid of [...(classData?.studentIds ?? []), ...(classData?.assistantIds ?? [])]) {
      relatedUsers.add(uid);
    }
  }

  for (const [sessionId, sessionSnap] of sessionById) {
    const session = sessionSnap.data() ?? {};
    for (const uid of session.studentIds ?? []) relatedUsers.add(uid);
    relatedPaths.add(`/sesi/${sessionId}`);
    const [attendance, permissions, overrides, manualChanges, qrCodes] = await Promise.all([
      db.collection('attendances').where('sessionId', '==', sessionId).get(),
      db.collection('permissions').where('sessionId', '==', sessionId).get(),
      db.collection('attendanceStatusOverrides').where('sessionId', '==', sessionId).get(),
      db.collection('attendanceManualChanges').where('sessionId', '==', sessionId).get(),
      db.collection('attendanceQrCodes').where('sessionId', '==', sessionId).get(),
    ]);
    attendance.docs.forEach((item) => {
      const uid = item.data().userId;
      if (uid) relatedUsers.add(uid);
    });
    permissions.docs.forEach((item) => {
      const permission = item.data();
      if (permission.userId) relatedUsers.add(permission.userId);
      relatedPaths.add(`/izin/${item.id}`);
      permissionRefs.push(item.ref);
    });
    for (const uid of relatedUsers) relatedPaths.add(`/izin/${sessionId}_${uid}`);

    await Promise.all([
      deleteDocuments(db, attendance.docs.map((item) => item.ref)),
      deleteDocuments(db, permissions.docs.map((item) => item.ref)),
      deleteDocuments(db, overrides.docs.map((item) => item.ref)),
      deleteDocuments(db, manualChanges.docs.map((item) => item.ref)),
      deleteDocuments(db, qrCodes.docs.map((item) => item.ref)),
      db.doc(`attendanceQrSessions/${sessionId}`).delete(),
    ]);
  }

  const billQueries = [db.collection('bills').where('scheduleId', '==', scheduleId)];
  for (const sessionId of sessionIds) {
    billQueries.push(db.collection('bills').where('sessionId', '==', sessionId));
  }
  const billPages = await Promise.all(billQueries.map((query) => query.get()));
  for (const page of billPages) {
    for (const billSnap of page.docs) {
      const bill = billSnap.data();
      billSnapshots.set(billSnap.id, billSnap);
      if (bill.studentUid) relatedUsers.add(bill.studentUid);
      relatedPaths.add(`/tagihan/${billSnap.id}`);
    }
  }

  // D05: transactionally void unpaid bills; a concurrent settlement must win.
  let billsVoided = 0;
  for (const billSnap of billSnapshots.values()) {
    await db.runTransaction(async (tx) => {
      const current = await tx.get(billSnap.ref);
      if (!current.exists) return;
      const bill = current.data();
      if (bill.status === 'paid' || bill.paidOrderId) return;
      if (bill.status === 'void' && bill.scheduleDeletedAt && bill.voidedAt) return;
      tx.update(billSnap.ref, {
        status: 'void',
        scheduleDeletedAt: bill.scheduleDeletedAt ?? FieldValue.serverTimestamp(),
        voidedAt: bill.voidedAt ?? FieldValue.serverTimestamp(),
        activeOrderId: null,
        activeAttemptId: null,
        activeSnapToken: null,
        activeCheckoutUrl: null,
        activeAttemptExpiresAt: null,
        checkoutClaim: null,
        updatedAt: FieldValue.serverTimestamp(),
      });
      billsVoided += 1;
    });
  }

  const relatedNotices = new Map();
  if (typeof db.collectionGroup === 'function') {
    try {
      const bySchedule = await db
        .collectionGroup('notifications')
        .where('scheduleId', '==', scheduleId)
        .get();
      bySchedule.docs.forEach((notice) => relatedNotices.set(notice.ref.path, notice));
      const paths = [...relatedPaths];
      for (let start = 0; start < paths.length; start += 30) {
        const page = await db
          .collectionGroup('notifications')
          .where('path', 'in', paths.slice(start, start + 30))
          .get();
        page.docs.forEach((notice) => relatedNotices.set(notice.ref.path, notice));
      }
    } catch (error) {
      logger.warn?.(
        'Collection-group notification cleanup skipped (falling back to per-user inbox sweep):',
        error?.message ?? 'unknown error',
      );
    }
  }
  for (const uid of relatedUsers) {
    const inbox = await db.collection(`users/${uid}/notifications`).get();
    inbox.docs.forEach((notice) => {
      const item = notice.data();
      if (
        item.scheduleId === scheduleId ||
        sessionIds.has(item.sessionId) ||
        relatedPaths.has(item.path)
      ) {
        relatedNotices.set(notice.ref.path, notice);
      }
    });
  }
  for (const notice of relatedNotices.values()) {
    await deleteQuery(
      db,
      db.collection('notificationDeliveries').where('inboxPath', '==', notice.ref.path),
    );
    await notice.ref.delete();
  }

  await deleteDocuments(db, [...sessionById.values()].map((session) => session.ref));
  await scheduleRef.update({
    cleanupCompletedAt: FieldValue.serverTimestamp(),
    cleanupVersion: 1,
  });
  return {
    skipped: false,
    scheduleId,
    sessionsRemoved: sessionIds.size,
    permissionsRemoved: permissionRefs.length,
    billsVoided,
    inboxCleaned: true,
  };
}

export function createPracticumOpsRouter({
  db,
  auth,
  FieldValue,
  notificationsEnabled = true,
  pushSender = sendExpoPush,
  logger = console,
}) {
  const router = Router();

  router.use(async (req, _res, next) => {
    try {
      const match = req.get('authorization')?.match(/^Bearer\s+(.+)$/i);
      if (!match) {
        throw new PracticumOpsHttpError(401, 'unauthenticated', 'Silakan login kembali.');
      }
      let decoded;
      try {
        decoded = await auth.verifyIdToken(match[1], true);
      } catch {
        throw new PracticumOpsHttpError(
          401,
          'unauthenticated',
          'Token login tidak valid atau sudah kedaluwarsa. Silakan login kembali.',
        );
      }
      const userSnap = await db.doc(`users/${decoded.uid}`).get();
      if (!userSnap.exists) {
        throw new PracticumOpsHttpError(403, 'permission-denied', 'Profil akun tidak ditemukan.');
      }
      req.identity = { ...userSnap.data(), uid: decoded.uid };
      next();
    } catch (error) {
      next(error);
    }
  });

  // SRS-16 / C06 / D05: Spark-compatible replacement for `httpsCallable('deleteSchedule')`
  // + `cleanupScheduleDeletion` + `schedule-cancelled` notification.
  router.post('/schedules/:scheduleId/delete', async (req, res, next) => {
    try {
      const scheduleId = requireScheduleId(req.params.scheduleId);
      const uid = req.identity.uid;
      const scheduleRef = db.doc(`schedules/${scheduleId}`);

      let scheduleSnapshotData = null;
      let classSnapshotData = null;

      const txResult = await db.runTransaction(async (tx) => {
        const scheduleSnap = await tx.get(scheduleRef);
        if (!scheduleSnap.exists) {
          throw new PracticumOpsHttpError(404, 'not-found', 'Jadwal tidak ditemukan.');
        }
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
        ) {
          throw new PracticumOpsHttpError(
            403,
            'permission-denied',
            'Jadwal berada di luar cakupan Aslab.',
          );
        }

        scheduleSnapshotData = schedule;
        classSnapshotData = classSnap.data();

        if (schedule.deletedAt) {
          return { alreadyDeleted: true };
        }

        tx.update(scheduleRef, {
          archivedAt: schedule.archivedAt ?? FieldValue.serverTimestamp(),
          deletedAt: FieldValue.serverTimestamp(),
          deletedBy: uid,
          deletionId: `delete-${scheduleId}`,
          updatedAt: FieldValue.serverTimestamp(),
        });
        return { alreadyDeleted: false };
      });

      const cleanup = await cleanupDeletedSchedule(db, scheduleId, { FieldValue, logger });

      let notification = { written: 0, existing: 0, skipped: 0, pushed: 0 };
      if (notificationsEnabled && classSnapshotData && scheduleSnapshotData) {
        try {
          const recipients = [
            ...new Set([
              ...(classSnapshotData.studentIds ?? []),
              ...(classSnapshotData.assistantIds ?? []),
            ]),
          ];
          notification = await deliverNotificationEvent({
            db,
            FieldValue,
            eventKey: `sched:${scheduleId}:cancelled`,
            event: {
              recipients,
              type: 'schedule-cancelled',
              title: 'Jadwal praktikum dihapus',
              body: `${classSnapshotData.courseName} · ${classSnapshotData.className} · ${scheduleSnapshotData.title} (${formatWibTime(scheduleSnapshotData.startAt)} WIB). Jadwal ini dihapus dan tidak akan dilaksanakan.`,
              classId: scheduleSnapshotData.classId,
              scheduleId,
              path: '/jadwal',
            },
            pushSender,
            logger,
          });
        } catch (error) {
          logger.error?.(
            'Schedule deletion notification failed (schedule remains deleted):',
            error?.message ?? 'unknown error',
          );
        }
      }

      res.json({
        ok: true,
        alreadyDeleted: txResult.alreadyDeleted,
        cleanup,
        notification,
      });
    } catch (error) {
      next(error);
    }
  });

  // PR #103: Spark-compatible fallback for `syncActiveSessionRosters` Cloud Function.
  router.post('/classes/:classId/sync-rosters', async (req, res, next) => {
    try {
      const classId = requireDocId(req.params.classId, 'ID kelas');
      const actor = req.identity;
      const classSnap = await db.doc(`classes/${classId}`).get();
      if (!classSnap.exists) {
        throw new PracticumOpsHttpError(404, 'class-not-found', 'Kelas tidak ditemukan.');
      }
      const classData = classSnap.data();
      let authorized = false;
      if (actor.role === 'asisten' && Array.isArray(classData.assistantIds)) {
        authorized = classData.assistantIds.includes(actor.uid);
      } else if (actor.role === 'admin' && classData.courseName) {
        const scopeSnap = await db.doc(`aslabScopes/${actor.uid}`).get();
        const courses = scopeSnap.data()?.courseNames;
        authorized = Array.isArray(courses) && courses.includes(classData.courseName);
      }
      if (!authorized) {
        throw new PracticumOpsHttpError(
          403,
          'permission-denied',
          'Kamu tidak berwenang menyinkronkan peserta kelas ini.',
        );
      }

      const result = await syncActiveSessionRostersForClass(db, classId, { FieldValue });
      res.json({ ok: true, classId, ...result });
    } catch (error) {
      next(error);
    }
  });

  // PR #103: Explicit idempotent trigger for `reconcileLateBillAfterExcusedCorrection`.
  router.post('/overrides/:overrideId/reconcile-bill', async (req, res, next) => {
    try {
      const overrideId = requireDocId(req.params.overrideId, 'ID koreksi presensi');
      const actor = req.identity;
      const overrideSnap = await db.doc(`attendanceStatusOverrides/${overrideId}`).get();
      if (!overrideSnap.exists) {
        throw new PracticumOpsHttpError(
          404,
          'override-not-found',
          'Data koreksi presensi tidak ditemukan.',
        );
      }
      const override = overrideSnap.data();
      const classSnap = await db.doc(`classes/${override.classId}`).get();
      const classData = classSnap.data();
      let authorized = false;
      if (actor.role === 'asisten' && Array.isArray(classData?.assistantIds)) {
        authorized = classData.assistantIds.includes(actor.uid);
      } else if (actor.role === 'admin' && classData?.courseName) {
        const scopeSnap = await db.doc(`aslabScopes/${actor.uid}`).get();
        const courses = scopeSnap.data()?.courseNames;
        authorized = Array.isArray(courses) && courses.includes(classData.courseName);
      }
      if (!authorized) {
        throw new PracticumOpsHttpError(
          403,
          'permission-denied',
          'Kamu tidak berwenang merekonsiliasi denda presensi ini.',
        );
      }
      const result = await reconcileLateBillForOverride(db, null, override, { FieldValue });
      res.json({ ok: true, overrideId, ...result });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
