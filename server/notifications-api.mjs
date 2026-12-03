// SRS-21 / SRS-22 (Spark / Vercel 24/7 Cloud Dispatcher):
// Authenticated, zero-trust activity notification dispatcher that reads authoritative Firestore
// state via Firebase Admin SDK, derives the exact same SHA-256 `inboxId(eventKey, uid)` as
// `functions/delivery.mjs`, writes `users/{uid}/notifications/{id}` idempotently, and delivers
// best-effort Expo Push messages when recipients have active `userPushTokens`.
import { createHash } from 'node:crypto';
import { Router } from 'express';

const ACTIVE_ROLES = new Set(['praktikan', 'asisten', 'admin']);
const PRACTITIONER_ONLY_TYPES = new Set([
  'session-opened',
  'session-closed',
  'bill-created',
  'bill-paid',
  'payment-status',
  'manual-attendance',
  'attendance-manual-updated',
]);
const RELATION_FIELDS = ['classId', 'scheduleId', 'sessionId', 'billId', 'targetId'];
const TOMBSTONE_EXEMPT = new Set(['schedule-cancelled', 'class-cancelled']);

const MANUAL_STATUS_LABELS = {
  present: 'Hadir',
  excused: 'Izin',
  absent: 'Tidak Hadir',
  pending: 'Belum Presensi',
};

const idrFormatter = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  maximumFractionDigits: 0,
});

export class NotificationsHttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'NotificationsHttpError';
    this.status = status;
    this.code = code;
  }
}

export const notificationInboxId = (eventKey, uid) =>
  createHash('sha256').update(`${eventKey}:${uid}`).digest('hex');

const sha256Short = (value) => createHash('sha256').update(value).digest('hex').slice(0, 16);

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

const formatIdr = (amount) =>
  idrFormatter.format(Number.isSafeInteger(amount) && amount > 0 ? amount : 0).replace(/\u00a0/g, ' ');

const unique = (values) => [...new Set(values.filter((value) => typeof value === 'string' && value))];
const classMembers = (classItem) =>
  unique([...(classItem?.studentIds ?? []), ...(classItem?.assistantIds ?? [])]);

export function isTombstoned(record) {
  if (!record) return false;
  return record.deletedAt != null || record.tombstone === true || record.isDeleted === true;
}

export function isInactiveSchedule(schedule) {
  return !schedule || schedule.archivedAt != null || isTombstoned(schedule);
}

function requireDocId(raw, label) {
  if (typeof raw !== 'string') {
    throw new NotificationsHttpError(400, 'invalid-argument', `${label} tidak valid.`);
  }
  const clean = raw.trim();
  if (!clean || clean.includes('/') || clean.length > 128) {
    throw new NotificationsHttpError(400, 'invalid-argument', `${label} tidak valid.`);
  }
  return clean;
}

export async function sendExpoPush(payload, fetcher = fetch) {
  const response = await fetcher('https://exp.host/--/api/v2/push/send', {
    method: 'POST',
    signal: AbortSignal.timeout(8000),
    headers: {
      'Content-Type': 'application/json',
      ...(process.env.EXPO_ACCESS_TOKEN
        ? { Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` }
        : {}),
    },
    body: JSON.stringify({
      to: payload.token,
      title: payload.title,
      body: [...String(payload.body ?? '')].slice(0, 500).join(''),
      sound: 'default',
      channelId: 'practicum',
      data: {
        path: payload.path,
        ownerId: payload.uid,
        source: payload.source ?? null,
        actionId: payload.actionId ?? null,
        version: payload.version ?? null,
      },
    }),
  });
  if (!response.ok) throw new Error('push-unavailable');
  const parsed = await response.json();
  const data = Array.isArray(parsed?.data) ? parsed.data[0] : parsed?.data;
  if (!data || !['ok', 'error'].includes(data.status)) throw new Error('push-invalid-response');
  if (data.status === 'ok' && typeof data.id !== 'string') throw new Error('push-invalid-ticket');
  return data;
}

async function listActiveUserTokens(db, uid) {
  try {
    const snap = await db.collection('userPushTokens').where('uid', '==', uid).get();
    return snap.docs.filter((doc) => doc.data()?.uid === uid);
  } catch {
    return [];
  }
}

export async function sendBestEffortPushForNotice({
  db,
  inboxRef,
  uid,
  tokenDocs,
  notice,
  pushSender,
  logger = console,
}) {
  if (!pushSender || !tokenDocs.length) return 'no-device';
  let accepted = 0;
  await Promise.allSettled(
    tokenDocs.map(async (tokenDoc) => {
      try {
        const liveToken = await db.doc(`userPushTokens/${tokenDoc.id}`).get();
        if (!liveToken.exists || liveToken.data()?.uid !== uid) return;
        const result = await pushSender({
          uid,
          token: tokenDoc.id,
          title: notice.title,
          body: notice.body,
          path: notice.path,
          source: notice.source ?? null,
          actionId: notice.actionId ?? null,
          version: notice.version ?? null,
        });
        if (result?.status === 'ok') {
          accepted += 1;
        } else if (result?.details?.error === 'DeviceNotRegistered') {
          await db.doc(`userPushTokens/${tokenDoc.id}`).delete().catch(() => {});
        }
      } catch (error) {
        logger.warn?.(`[notifications-push] gagal kirim push ke ${uid}: ${error?.message ?? 'unknown-error'}`);
      }
    }),
  );
  const nextDelivery = accepted > 0 ? 'accepted' : 'failed';
  await inboxRef.update({ delivery: nextDelivery }).catch(() => {});
  return nextDelivery;
}

/**
 * Writes an idempotent inbox notice per eligible recipient and delivers best-effort Expo Push.
 * Never throws for push errors so the authoritative Firestore inbox remains intact.
 */
export async function deliverNotificationEvent({
  db,
  FieldValue,
  eventKey,
  event,
  pushSender = sendExpoPush,
  logger = console,
}) {
  if (!event || !Array.isArray(event.recipients) || !event.recipients.length) {
    return { written: 0, existing: 0, skipped: 0, pushed: 0 };
  }
  // C06: re-read the schedule right before writing; deletion/archive always wins.
  if (event.scheduleId && !TOMBSTONE_EXEMPT.has(event.type)) {
    const scheduleSnap = await db.doc(`schedules/${event.scheduleId}`).get();
    if (!scheduleSnap.exists || isInactiveSchedule(scheduleSnap.data())) {
      return { written: 0, existing: 0, skipped: event.recipients.length, pushed: 0 };
    }
  }

  const effectiveKey = event.dedupKey ?? eventKey;
  const allowedRoles = new Set(
    event.roles ?? (PRACTITIONER_ONLY_TYPES.has(event.type) ? ['praktikan'] : [...ACTIVE_ROLES]),
  );
  const relations = Object.fromEntries(
    RELATION_FIELDS.filter((field) => typeof event[field] === 'string' && event[field]).map(
      (field) => [field, event[field]],
    ),
  );
  const auditFields = {
    ...(event.source ? { source: event.source } : {}),
    ...(event.actionId ? { actionId: event.actionId } : {}),
    ...(typeof event.version === 'number' ? { version: event.version } : {}),
  };

  let written = 0;
  let existing = 0;
  let skipped = 0;
  let pushed = 0;

  for (const uid of unique(event.recipients)) {
    const profileSnap = await db.doc(`users/${uid}`).get();
    const role = profileSnap.data()?.role;
    if (!ACTIVE_ROLES.has(role) || !allowedRoles.has(role)) {
      skipped += 1;
      continue;
    }

    const tokenDocs = pushSender ? await listActiveUserTokens(db, uid) : [];
    const initialDelivery = pushSender
      ? tokenDocs.length > 0
        ? 'queued'
        : 'no-device'
      : 'inbox-only';
    const docId = notificationInboxId(effectiveKey, uid);
    const inboxRef = db.doc(`users/${uid}/notifications/${docId}`);

    const created = await db.runTransaction(async (tx) => {
      if ((await tx.get(inboxRef)).exists) return false;
      tx.set(inboxRef, {
        title: event.title,
        body: String(event.body ?? '').slice(0, 2000),
        path: event.path,
        type: event.type,
        ...relations,
        ...auditFields,
        createdAt: FieldValue.serverTimestamp(),
        delivery: initialDelivery,
      });
      return true;
    });

    if (!created) {
      existing += 1;
      continue;
    }
    written += 1;

    if (pushSender && tokenDocs.length > 0) {
      const delivery = await sendBestEffortPushForNotice({
        db,
        inboxRef,
        uid,
        tokenDocs,
        notice: event,
        pushSender,
        logger,
      });
      if (delivery === 'accepted') pushed += 1;
    }
  }

  return { written, existing, skipped, pushed };
}

export function buildBillCreatedEvent(bill, billId) {
  const owner = bill?.studentUid ?? bill?.uid ?? bill?.userId ?? null;
  const amount = Number.isInteger(bill?.amountIdr) && bill.amountIdr > 0 ? bill.amountIdr : null;
  if (!owner || !amount || (bill?.status ?? 'unpaid') !== 'unpaid' || isTombstoned(bill)) return null;
  const label = bill?.archiveLabel || 'Denda keterlambatan praktikum';
  return {
    recipients: [owner],
    roles: ['praktikan'],
    type: 'bill-created',
    title: 'Tagihan denda baru',
    body: `${label} · ${formatIdr(amount)}. Tagihan dapat dibayar melalui menu Tagihan & Riwayat Pembayaran.`,
    path: `/tagihan/${billId}`,
    billId,
    dedupKey: `bill:${billId}`,
    ...(bill.classId ? { classId: bill.classId } : {}),
    ...(bill.sessionId ? { sessionId: bill.sessionId } : {}),
    ...(bill.scheduleId ? { scheduleId: bill.scheduleId } : {}),
  };
}

export function createBillCreatedNotifier({
  db,
  FieldValue,
  enabled = true,
  pushSender = sendExpoPush,
  logger = console,
}) {
  return async function notifyBillCreated(bill, billId) {
    if (!enabled || !bill || !billId) return 'skipped';
    try {
      const event = buildBillCreatedEvent(bill, billId);
      if (!event) return 'skipped';
      const outcome = await deliverNotificationEvent({
        db,
        FieldValue,
        eventKey: `bill:${billId}`,
        event,
        pushSender,
        logger,
      });
      return outcome.written > 0 ? 'written' : outcome.existing > 0 ? 'exists' : 'skipped';
    } catch (error) {
      logger.warn?.(
        `[bill-created-inbox] gagal menulis notifikasi bill:${billId}: ${error?.message ?? 'unknown-error'}`,
      );
      return 'failed';
    }
  };
}

async function adminManagesCourse(db, uid, courseName) {
  if (!courseName) return false;
  const scopeSnap = await db.doc(`aslabScopes/${uid}`).get();
  if (!scopeSnap.exists) return false;
  const courseNames = scopeSnap.data()?.courseNames;
  return Array.isArray(courseNames) && courseNames.includes(courseName);
}

export function createNotificationsRouter({
  db,
  auth,
  FieldValue,
  enabled = true,
  pushSender = sendExpoPush,
  onAttendanceManualOverride = null,
  logger = console,
}) {
  const router = Router();

  async function authenticate(req) {
    const match = req.get('authorization')?.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      throw new NotificationsHttpError(401, 'unauthenticated', 'Silakan login terlebih dahulu.');
    }
    let decoded;
    try {
      decoded = await auth.verifyIdToken(match[1]);
    } catch {
      throw new NotificationsHttpError(401, 'unauthenticated', 'Sesi login tidak valid.');
    }
    const profileSnap = await db.doc(`users/${decoded.uid}`).get();
    const role = profileSnap.data()?.role;
    if (!ACTIVE_ROLES.has(role)) {
      throw new NotificationsHttpError(403, 'permission-denied', 'Akun tidak memiliki akses aktif.');
    }
    return { uid: decoded.uid, role };
  }

  router.post('/dispatch', async (req, res, next) => {
    try {
      const actor = await authenticate(req);
      if (!enabled) {
        res.json({ ok: true, skipped: 'disabled', written: 0, existing: 0, pushed: 0 });
        return;
      }

      const body = req.body ?? {};
      const kind = typeof body.kind === 'string' ? body.kind.trim() : '';

      let eventKey = null;
      let event = null;

      if (kind === 'session-opened' || kind === 'session-closed' || kind === 'session-cancelled') {
        const sessionId = requireDocId(body.sessionId, 'ID sesi');
        const sessionSnap = await db.doc(`sessions/${sessionId}`).get();
        if (!sessionSnap.exists) {
          throw new NotificationsHttpError(404, 'session-not-found', 'Sesi praktikum tidak ditemukan.');
        }
        const session = sessionSnap.data();
        const [classSnap, scheduleSnap] = await Promise.all([
          db.doc(`classes/${session.classId}`).get(),
          db.doc(`schedules/${session.scheduleId ?? sessionId}`).get(),
        ]);
        if (!classSnap.exists || !scheduleSnap.exists) {
          throw new NotificationsHttpError(404, 'related-not-found', 'Kelas atau jadwal sesi tidak ditemukan.');
        }
        const classItem = classSnap.data();
        const schedule = scheduleSnap.data();
        const isAssignedAssistant =
          actor.role === 'asisten' &&
          Array.isArray(classItem.assistantIds) &&
          classItem.assistantIds.includes(actor.uid);
        const isScopedAdmin =
          actor.role === 'admin' && (await adminManagesCourse(db, actor.uid, classItem.courseName));
        if (!isAssignedAssistant && !isScopedAdmin) {
          throw new NotificationsHttpError(403, 'permission-denied', 'Kamu tidak berwenang atas sesi ini.');
        }

        const expectedStatus =
          kind === 'session-opened' ? 'open' : kind === 'session-closed' ? 'closed' : 'cancelled';
        if (session.status !== expectedStatus) {
          throw new NotificationsHttpError(409, 'state-mismatch', 'Status sesi di Firestore tidak sesuai.');
        }
        if (classItem.archivedAt || isInactiveSchedule(schedule) || isTombstoned(session)) {
          res.json({ ok: true, skipped: 'inactive-target', written: 0, existing: 0, pushed: 0 });
          return;
        }

        const location = session.locationSnapshot?.name || schedule.location;
        const scheduleId = session.scheduleId ?? sessionId;
        eventKey = `session:${sessionId}:${expectedStatus}`;
        if (kind === 'session-opened') {
          event = {
            recipients: unique(
              (session.studentIds ?? []).filter((uid) => (classItem.studentIds ?? []).includes(uid)),
            ),
            roles: ['praktikan'],
            type: 'session-opened',
            title: 'Presensi praktikum dibuka',
            body: `${classItem.courseName} · ${classItem.className} · ${schedule.title} · ${location}. Sesi presensi telah dibuka.`,
            path: `/sesi/${sessionId}`,
            classId: session.classId,
            scheduleId,
            sessionId,
          };
        } else if (kind === 'session-closed') {
          event = {
            recipients: unique(
              (session.studentIds ?? []).filter((uid) => (classItem.studentIds ?? []).includes(uid)),
            ),
            roles: ['praktikan'],
            type: 'session-closed',
            title: 'Sesi praktikum ditutup',
            body: `${classItem.courseName} · ${classItem.className} · ${schedule.title} · ${location}. Sesi presensi telah ditutup.`,
            path: `/sesi/${sessionId}`,
            classId: session.classId,
            scheduleId,
            sessionId,
          };
        } else {
          event = {
            recipients: classMembers(classItem),
            type: 'session-cancelled',
            title: 'Sesi praktikum dibatalkan',
            body: `${classItem.courseName} · ${classItem.className} · ${schedule.title} · ${location}. Pertemuan sesi ini dibatalkan; jadwal kelas lainnya tetap berlaku.`,
            path: `/sesi/${sessionId}`,
            classId: session.classId,
            scheduleId,
            sessionId,
          };
        }
      } else if (kind === 'permission-decided') {
        const permissionId = requireDocId(body.permissionId, 'ID izin');
        const permSnap = await db.doc(`permissions/${permissionId}`).get();
        if (!permSnap.exists) {
          throw new NotificationsHttpError(404, 'permission-not-found', 'Pengajuan izin tidak ditemukan.');
        }
        const perm = permSnap.data();
        const [classSnap, sessionSnap] = await Promise.all([
          db.doc(`classes/${perm.classId}`).get(),
          db.doc(`sessions/${perm.sessionId}`).get(),
        ]);
        const classItem = classSnap.data();
        const isAssignedAssistant =
          actor.role === 'asisten' &&
          Array.isArray(classItem?.assistantIds) &&
          classItem.assistantIds.includes(actor.uid);
        if (!isAssignedAssistant || perm.decidedBy !== actor.uid) {
          throw new NotificationsHttpError(403, 'permission-denied', 'Kamu tidak berwenang atas keputusan izin ini.');
        }
        if (!['approved', 'rejected'].includes(perm.status)) {
          throw new NotificationsHttpError(409, 'state-mismatch', 'Pengajuan izin belum memiliki keputusan final.');
        }
        const scheduleId = sessionSnap.exists ? (sessionSnap.data()?.scheduleId ?? null) : null;
        const rejected = perm.status === 'rejected';
        eventKey = `perm:${permissionId}:${perm.status}`;
        event = {
          recipients: [perm.userId],
          roles: ['praktikan'],
          type: 'permission-decided',
          title: rejected ? 'Pengajuan izin ditolak' : 'Pengajuan izin disetujui',
          body: `${perm.className} · ${perm.sessionTitle}. Izin ${rejected ? 'ditolak' : 'disetujui'} oleh asisten.${rejected ? ` Alasan: ${perm.decisionReason || 'Lihat catatan asisten pada detail izin.'}` : ''}`,
          path: `/izin/${permissionId}`,
          ...(scheduleId ? { scheduleId, sessionId: perm.sessionId } : {}),
          classId: perm.classId,
          targetId: permissionId,
        };
      } else if (kind === 'attendance-manual-updated') {
        const overrideId = requireDocId(body.overrideId, 'ID override presensi');
        const overrideSnap = await db.doc(`attendanceStatusOverrides/${overrideId}`).get();
        if (!overrideSnap.exists) {
          throw new NotificationsHttpError(404, 'override-not-found', 'Data koreksi presensi tidak ditemukan.');
        }
        const override = overrideSnap.data();
        const [classSnap, sessionSnap] = await Promise.all([
          db.doc(`classes/${override.classId}`).get(),
          db.doc(`sessions/${override.sessionId}`).get(),
        ]);
        const classItem = classSnap.data();
        const isAssignedAssistant =
          actor.role === 'asisten' &&
          Array.isArray(classItem?.assistantIds) &&
          classItem.assistantIds.includes(actor.uid);
        if (
          !isAssignedAssistant ||
          override.source !== 'assistant-manual' ||
          override.updatedBy !== actor.uid ||
          !override.actionId
        ) {
          throw new NotificationsHttpError(403, 'permission-denied', 'Kamu tidak berwenang atas koreksi presensi ini.');
        }
        if (!sessionSnap.exists) {
          throw new NotificationsHttpError(404, 'session-not-found', 'Sesi koreksi presensi tidak ditemukan.');
        }
        const scheduleId = sessionSnap.data()?.scheduleId ?? null;
        if (onAttendanceManualOverride) {
          try {
            await onAttendanceManualOverride(override, overrideId);
          } catch (reconcileError) {
            logger.warn?.(
              `[attendance-override-reconcile] gagal merekonsiliasi denda ${overrideId}: ${reconcileError?.message ?? 'unknown-error'}`,
            );
          }
        }
        eventKey = `override:${overrideId}:${override.actionId}`;
        event = {
          recipients: [override.userId],
          roles: ['praktikan'],
          type: 'attendance-manual-updated',
          title: 'Status presensi diperbarui',
          body: `Asisten memperbarui status presensimu menjadi ${MANUAL_STATUS_LABELS[override.status] ?? 'Belum Presensi'}. Alasan: ${override.reason || 'Tidak dicantumkan.'}`,
          path: `/sesi/${override.sessionId}`,
          ...(scheduleId ? { scheduleId, sessionId: override.sessionId } : { sessionId: override.sessionId }),
          classId: override.classId,
          targetId: overrideId,
          source: override.source,
          actionId: override.actionId,
          version: override.version,
        };
      } else if (kind === 'schedule-changed' || kind === 'schedule-cancelled') {
        const scheduleId = requireDocId(body.scheduleId, 'ID jadwal');
        const scheduleSnap = await db.doc(`schedules/${scheduleId}`).get();
        if (!scheduleSnap.exists) {
          throw new NotificationsHttpError(404, 'schedule-not-found', 'Jadwal praktikum tidak ditemukan.');
        }
        const schedule = scheduleSnap.data();
        const classSnap = await db.doc(`classes/${schedule.classId}`).get();
        if (!classSnap.exists) {
          throw new NotificationsHttpError(404, 'class-not-found', 'Kelas jadwal tidak ditemukan.');
        }
        const classItem = classSnap.data();
        if (actor.role !== 'admin' || !(await adminManagesCourse(db, actor.uid, classItem.courseName))) {
          throw new NotificationsHttpError(403, 'permission-denied', 'Kamu tidak berwenang mengelola jadwal ini.');
        }
        if (classItem.archivedAt) {
          res.json({ ok: true, skipped: 'inactive-class', written: 0, existing: 0, pushed: 0 });
          return;
        }

        if (kind === 'schedule-changed') {
          if (isInactiveSchedule(schedule)) {
            res.json({ ok: true, skipped: 'inactive-schedule', written: 0, existing: 0, pushed: 0 });
            return;
          }
          const prev = body.previous && typeof body.previous === 'object' ? body.previous : {};
          const changes = [];
          if (typeof prev.title === 'string' && prev.title !== schedule.title) {
            changes.push(`Judul: ${schedule.title}`);
          }
          const nextStartMs = millis(schedule.startAt);
          const nextEndMs = millis(schedule.endAt);
          if (
            (typeof prev.startAtMs === 'number' && prev.startAtMs !== nextStartMs) ||
            (typeof prev.endAtMs === 'number' && prev.endAtMs !== nextEndMs)
          ) {
            changes.push(`Waktu: ${formatWibTime(schedule.startAt)} – ${formatWibTime(schedule.endAt)} WIB`);
          }
          if (typeof prev.location === 'string' && prev.location !== schedule.location) {
            changes.push(`Lab: ${schedule.location}`);
          }
          if (!changes.length) {
            res.json({ ok: true, skipped: 'no-change', written: 0, existing: 0, pushed: 0 });
            return;
          }
          const changeHash = sha256Short(
            `${schedule.title ?? ''}|${nextStartMs ?? ''}|${nextEndMs ?? ''}|${schedule.location ?? ''}`,
          );
          eventKey = `sched:${scheduleId}:changed:${changeHash}`;
          event = {
            recipients: classMembers(classItem),
            type: 'schedule-changed',
            title: 'Jadwal praktikum berubah',
            body: `${classItem.courseName} · ${classItem.className} · ${schedule.title}. ${changes.join('. ')}`,
            classId: schedule.classId,
            scheduleId,
            sessionId: scheduleId,
            path: `/sesi/${scheduleId}`,
          };
        } else {
          if (!isInactiveSchedule(schedule)) {
            throw new NotificationsHttpError(409, 'state-mismatch', 'Jadwal masih aktif.');
          }
          const deleted = isTombstoned(schedule);
          eventKey = `sched:${scheduleId}:cancelled`;
          event = {
            recipients: classMembers(classItem),
            type: 'schedule-cancelled',
            title: deleted ? 'Jadwal praktikum dihapus' : 'Jadwal praktikum dibatalkan',
            body: `${classItem.courseName} · ${classItem.className} · ${schedule.title} (${formatWibTime(schedule.startAt)} WIB). Jadwal ini ${deleted ? 'dihapus' : 'dibatalkan'} dan tidak akan dilaksanakan.`,
            classId: schedule.classId,
            scheduleId,
            path: '/jadwal',
          };
        }
      } else if (kind === 'class-cancelled') {
        const classId = requireDocId(body.classId, 'ID kelas');
        const classSnap = await db.doc(`classes/${classId}`).get();
        if (!classSnap.exists) {
          throw new NotificationsHttpError(404, 'class-not-found', 'Kelas tidak ditemukan.');
        }
        const classItem = classSnap.data();
        if (actor.role !== 'admin' || !(await adminManagesCourse(db, actor.uid, classItem.courseName))) {
          throw new NotificationsHttpError(403, 'permission-denied', 'Kamu tidak berwenang mengelola kelas ini.');
        }
        if (classItem.archivedAt == null && !isTombstoned(classItem)) {
          throw new NotificationsHttpError(409, 'state-mismatch', 'Kelas masih aktif.');
        }
        eventKey = `class:${classId}:cancelled`;
        event = {
          recipients: classMembers(classItem),
          type: 'class-cancelled',
          title: 'Kelas praktikum dibatalkan',
          body: `${classItem.courseName} · ${classItem.className}. Kelas ini dibatalkan sehingga seluruh jadwal dan sesi di dalamnya tidak lagi berlaku.`,
          classId,
          path: '/jadwal',
        };
      } else if (kind === 'bill-created') {
        const billId = requireDocId(body.billId, 'ID tagihan');
        const billSnap = await db.doc(`bills/${billId}`).get();
        if (!billSnap.exists) {
          throw new NotificationsHttpError(404, 'bill-not-found', 'Tagihan tidak ditemukan.');
        }
        const bill = billSnap.data();
        const ownerUid = bill.studentUid ?? bill.uid ?? bill.userId ?? null;
        let authorized = actor.role === 'praktikan' && ownerUid === actor.uid;
        if (!authorized && bill.classId) {
          const classSnap = await db.doc(`classes/${bill.classId}`).get();
          const classItem = classSnap.data();
          if (actor.role === 'asisten' && Array.isArray(classItem?.assistantIds)) {
            authorized = classItem.assistantIds.includes(actor.uid);
          } else if (actor.role === 'admin' && classItem?.courseName) {
            authorized = await adminManagesCourse(db, actor.uid, classItem.courseName);
          }
        } else if (!authorized && actor.role === 'admin' && bill.sessionId) {
          const sessionSnap = await db.doc(`sessions/${bill.sessionId}`).get();
          const classId = sessionSnap.data()?.classId;
          if (classId) {
            const classSnap = await db.doc(`classes/${classId}`).get();
            authorized = await adminManagesCourse(db, actor.uid, classSnap.data()?.courseName);
          }
        }
        if (!authorized) {
          throw new NotificationsHttpError(403, 'permission-denied', 'Kamu tidak berwenang atas tagihan ini.');
        }
        event = buildBillCreatedEvent(bill, billId);
        if (!event) {
          res.json({ ok: true, skipped: 'bill-not-eligible', written: 0, existing: 0, pushed: 0 });
          return;
        }
        eventKey = `bill:${billId}`;
      } else {
        throw new NotificationsHttpError(400, 'invalid-kind', 'Jenis notifikasi tidak dikenali.');
      }

      const outcome = await deliverNotificationEvent({
        db,
        FieldValue,
        eventKey,
        event,
        pushSender,
        logger,
      });
      res.json({ ok: true, kind, eventKey, ...outcome });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
