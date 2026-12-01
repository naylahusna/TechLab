import { FieldValue } from 'firebase-admin/firestore';

async function deleteQuery(db, query, pageSize = 400) {
  let removed = 0;
  while (true) {
    const page = await query.limit(pageSize).get();
    if (page.empty) return removed;
    const batch = db.batch();
    page.docs.forEach((doc) => batch.delete(doc.ref));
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

export async function cleanupDeletedSchedule(db, scheduleId) {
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
  const sessionById = new Map(matchingSessions.docs.map((doc) => [doc.id, doc]));
  if (legacySession.exists) sessionById.set(legacySession.id, legacySession);
  const sessionIds = new Set(sessionById.keys());
  const permissionRefs = [];
  const relatedUsers = new Set();
  const relatedPaths = new Set();
  const billSnapshots = new Map();

  if (schedule.classId) {
    const classSnap = await db.doc(`classes/${schedule.classId}`).get();
    const classData = classSnap.data();
    for (const uid of [...(classData?.studentIds ?? []), ...(classData?.assistantIds ?? [])])
      relatedUsers.add(uid);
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
    attendance.docs.forEach((doc) => {
      const uid = doc.data().userId;
      if (uid) relatedUsers.add(uid);
    });
    permissions.docs.forEach((doc) => {
      const permission = doc.data();
      if (permission.userId) relatedUsers.add(permission.userId);
      relatedPaths.add(`/izin/${doc.id}`);
      permissionRefs.push(doc.ref);
    });
    for (const uid of relatedUsers) relatedPaths.add(`/izin/${sessionId}_${uid}`);

    await Promise.all([
      deleteDocuments(db, attendance.docs.map((doc) => doc.ref)),
      deleteDocuments(db, permissions.docs.map((doc) => doc.ref)),
      deleteDocuments(db, overrides.docs.map((doc) => doc.ref)),
      deleteDocuments(db, manualChanges.docs.map((doc) => doc.ref)),
      deleteDocuments(db, qrCodes.docs.map((doc) => doc.ref)),
      db.doc(`attendanceQrSessions/${sessionId}`).delete(),
    ]);
  }

  const billQueries = [db.collection('bills').where('scheduleId', '==', scheduleId)];
  for (const sessionId of sessionIds)
    billQueries.push(db.collection('bills').where('sessionId', '==', sessionId));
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
    });
  }

  const relatedNotices = new Map();
  const bySchedule = await db.collectionGroup('notifications').where('scheduleId', '==', scheduleId).get();
  bySchedule.docs.forEach((notice) => relatedNotices.set(notice.ref.path, notice));
  const paths = [...relatedPaths];
  for (let start = 0; start < paths.length; start += 30) {
    const page = await db.collectionGroup('notifications').where('path', 'in', paths.slice(start, start + 30)).get();
    page.docs.forEach((notice) => relatedNotices.set(notice.ref.path, notice));
  }
  for (const uid of relatedUsers) {
    const inbox = await db.collection(`users/${uid}/notifications`).get();
    inbox.docs.forEach((notice) => {
      const item = notice.data();
      if (item.scheduleId === scheduleId || sessionIds.has(item.sessionId) || relatedPaths.has(item.path))
        relatedNotices.set(notice.ref.path, notice);
    });
  }
  for (const notice of relatedNotices.values()) {
    await deleteQuery(db, db.collection('notificationDeliveries').where('inboxPath', '==', notice.ref.path));
    await notice.ref.delete();
  }

  await deleteDocuments(db, [...sessionById.values()].map((session) => session.ref));
  await scheduleRef.update({ cleanupCompletedAt: FieldValue.serverTimestamp(), cleanupVersion: 1 });
  return {
    scheduleId,
    sessionsRemoved: sessionIds.size,
    permissionsRemoved: permissionRefs.length,
    inboxCleaned: true,
  };
}
