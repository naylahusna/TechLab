import { createHash, randomBytes } from 'node:crypto';
import { Router } from 'express';
import QRCode from 'qrcode';

const qrCollection = 'attendanceQrSessions';
const hashToken = (token) => createHash('sha256').update(token).digest('hex');
const millis = (value) => value?.toMillis?.() ?? (value instanceof Date ? value.getTime() : NaN);
function distanceMeters(from, to) {
  const radians = (degrees) => degrees * Math.PI / 180;
  const latDelta = radians(to.latitude - from.latitude);
  const lonDelta = radians(to.longitude - from.longitude);
  const a = Math.sin(latDelta / 2) ** 2
    + Math.cos(radians(from.latitude)) * Math.cos(radians(to.latitude)) * Math.sin(lonDelta / 2) ** 2;
  return 6_371_000 * 2 * Math.asin(Math.sqrt(a));
}

class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

function requireDocumentId(value, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > 128 || value.includes('/'))
    throw new HttpError(400, 'invalid-argument', `${label} tidak valid.`);
  return value.trim();
}

export function createAttendanceRouter({ db, auth, FieldValue, Timestamp, lateFeeAmountIdr = null, publicAppUrl = 'techlab://attendance', qrGenerator = QRCode.toDataURL, notifyBillCreated = null, billNotificationTimeoutMs = 3000 }) {
  const router = Router();
  const qrExpiry = Timestamp.fromMillis(253402300799999);

  router.use(async (req, _res, next) => {
    try {
      const match = req.get('authorization')?.match(/^Bearer\s+(.+)$/i);
      if (!match) throw new HttpError(401, 'unauthenticated', 'Silakan login terlebih dahulu.');
      let decoded;
      try { decoded = await auth.verifyIdToken(match[1], true); }
      catch { throw new HttpError(401, 'unauthenticated', 'Token login tidak valid atau sudah kedaluwarsa. Silakan login kembali.'); }
      let userSnap;
      try { userSnap = await db.doc(`users/${decoded.uid}`).get(); }
      catch (error) {
        console.error('Attendance API could not read Firebase user profile:', error?.message ?? 'unknown error');
        throw new HttpError(503, 'firebase-admin-unavailable', 'Backend Firebase belum terhubung. Periksa kredensial Firebase Admin di server/.env lalu mulai ulang server.');
      }
      if (!userSnap.exists) throw new HttpError(403, 'permission-denied', 'Profil akun tidak ditemukan.');
      req.identity = { ...userSnap.data(), uid: decoded.uid };
      next();
    } catch (error) {
      next(error instanceof HttpError ? error : new HttpError(500, 'internal', 'Server presensi mengalami kesalahan.'));
    }
  });

  function requireRole(req, allowed) {
    if (!allowed.includes(req.identity.role)) throw new HttpError(403, 'permission-denied', 'Akun tidak memiliki hak untuk tindakan ini.');
  }

  async function dispatchBillNotificationBestEffort(createdBill) {
    if (!createdBill || !notifyBillCreated) return;
    const timeoutMs =
      Number.isFinite(billNotificationTimeoutMs) && billNotificationTimeoutMs > 0
        ? billNotificationTimeoutMs
        : 3000;
    let timer;
    const task = Promise.resolve()
      .then(() => notifyBillCreated(createdBill, createdBill.billId))
      .catch((error) => {
        // Bill and attendance are already persisted; late rejections must never crash the process.
        console.warn?.(
          `[attendance-bill-notify] gagal mengirim notifikasi tagihan ${createdBill.billId}: ${error?.message ?? 'unknown-error'}`,
        );
      });
    try {
      await Promise.race([
        task,
        new Promise((resolve) => {
          timer = setTimeout(resolve, timeoutMs);
          timer.unref?.();
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  function attendanceAndOptionalBill({ tx, attendanceRef, billRef, billSnap, session, schedule, sessionId, uid, classId, location, distance, snapshot, source, attendanceCode }) {
    const recordedAt = Timestamp.now();
    const scheduledStartAt = session.policySnapshot?.scheduledStartAt ?? session.startAt;
    const graceMinutes = session.policySnapshot?.graceMinutes;
    const boundary = millis(scheduledStartAt) + (Number.isInteger(graceMinutes) && graceMinutes >= 0 ? graceMinutes : 0) * 60_000;
    const isLate = Number.isFinite(boundary) && millis(recordedAt) > boundary;
    const resolvedBillRef = billRef ?? db.doc(`bills/${attendanceRef.id}`);
    const existingBill = billSnap?.exists ? billSnap.data() : null;
    const feeConfigured = Number.isSafeInteger(lateFeeAmountIdr) && lateFeeAmountIdr > 0;
    const shouldCreateBill = isLate && feeConfigured && !existingBill;
    const hasBill = isLate && (shouldCreateBill || Boolean(existingBill));
    const lateFeeStatus = isLate ? (hasBill ? 'bill-created' : 'configuration-required') : 'not-applicable';
    const billId = hasBill ? attendanceRef.id : null;
    const billAmountIdr = shouldCreateBill
      ? lateFeeAmountIdr
      : (hasBill && Number.isSafeInteger(existingBill?.amountIdr) ? existingBill.amountIdr : null);
    tx.create(attendanceRef, {
      sessionId, classId, userId: uid, status: 'present', recordedAt,
      latitude: location.latitude, longitude: location.longitude,
      accuracyMeters: typeof location.accuracy === 'number' ? location.accuracy : null,
      distanceMeters: Math.round(distance * 10) / 10,
      allowedRadiusMeters: snapshot.radiusMeters, locationValidated: true,
      labName: snapshot.name, source, attendanceCode,
      isLate, scheduledStartAt, graceMinutes: Number.isInteger(graceMinutes) && graceMinutes >= 0 ? graceMinutes : 0,
      lateFeeStatus,
    });
    let createdBill = null;
    if (shouldCreateBill) {
      const classCourseId = session.policySnapshot?.courseId;
      const labId = session.policySnapshot?.labId ?? snapshot.labId ?? null;
      createdBill = {
        billId: attendanceRef.id, studentUid: uid, attendanceId: attendanceRef.id,
        sessionId, classId, scheduleId: session.scheduleId ?? null, labId, courseId: classCourseId ?? null,
        amountIdr: lateFeeAmountIdr, status: 'unpaid',
        archiveLabel: session.title ?? session.name ?? schedule?.title ?? schedule?.name ?? null,
        activeOrderId: null, activeCheckoutUrl: null, latestOrderId: null,
        latestGatewayStatus: null, paidOrderId: null, paidAmountIdr: null,
        paymentType: null, reconciliationNote: null, duplicatePaymentDetected: false,
        duplicatePaidOrderIds: [], createdAt: recordedAt, paidAt: null, updatedAt: recordedAt,
      };
      tx.create(resolvedBillRef, createdBill);
    }
    return { recordedAt, isLate, lateFeeStatus, billId, billAmountIdr, createdBill };
  }

  async function assistantCanManage(req, classId, tx) {
    requireRole(req, ['asisten']);
    const read = (path) => {
      const ref = db.doc(path);
      return tx ? tx.get(ref) : ref.get();
    };
    const profile = (await read(`users/${req.identity.uid}`)).data();
    const classSnap = await read(`classes/${classId}`);
    const course = classSnap.data();
    if (profile?.role !== 'asisten' || !Array.isArray(course?.assistantIds)
      || !course.assistantIds.includes(req.identity.uid))
      throw new HttpError(403, 'permission-denied', 'Asisten tidak ditugaskan pada kelas ini.');
    return classSnap;
  }

  async function locateToken(token) {
    if (typeof token !== 'string' || token.length < 32 || token.length > 200)
      throw new HttpError(400, 'invalid-argument', 'QR Code tidak valid.');
    const found = await db.collection(qrCollection).where('tokenHash', '==', hashToken(token)).limit(1).get();
    if (found.empty) throw new HttpError(404, 'invalid-token', 'QR Code tidak valid.');
    return found.docs[0].ref;
  }

  async function validateLiveQr(qr, session) {
    if (!qr || qr.status !== 'active') throw new HttpError(410, 'qr-disabled', 'QR Code telah dinonaktifkan.');
    if (session.status !== 'open' || Date.now() > millis(qr.expiresAt))
      throw new HttpError(410, 'session-expired', 'Sesi presensi sudah ditutup atau QR Code kedaluwarsa.');
  }

  router.post('/qr', async (req, res, next) => {
    try {
      const sessionId = requireDocumentId(req.body?.sessionId, 'Sesi');
      const token = randomBytes(32).toString('base64url');
      const sessionRef = db.doc(`sessions/${sessionId}`);
      const qrRef = db.doc(`${qrCollection}/${sessionId}`);
      const appBase = publicAppUrl.replace(/\?token=.*$/i, '').replace(/\/$/, '');
      const qrDataUrl = await qrGenerator(`${appBase}?token=${encodeURIComponent(token)}`, { errorCorrectionLevel: 'H', margin: 2, width: 420 });
      let expiresAt;
      await db.runTransaction(async (tx) => {
        const sessionSnap = await tx.get(sessionRef);
        if (!sessionSnap.exists) throw new HttpError(404, 'not-found', 'Sesi praktikum tidak ditemukan.');
        const session = sessionSnap.data();
        await assistantCanManage(req, session.classId, tx);
        if (session.status !== 'open')
          throw new HttpError(409, 'session-not-open', 'Buka sesi praktikum sebelum membuat QR.');
        expiresAt = qrExpiry;
        tx.set(qrRef, { sessionId, classId: session.classId, assistantId: req.identity.uid, tokenHash: hashToken(token), status: 'active', expiresAt, updatedAt: FieldValue.serverTimestamp() });
      });
      res.json({ qrDataUrl, expiresAt: expiresAt.toDate().toISOString(), status: 'active' });
    } catch (error) { next(error); }
  });

  router.post('/verify', async (req, res, next) => {
    try {
      requireRole(req, ['praktikan']);
      const qrRef = await locateToken(req.body?.token);
      const qrSnap = await qrRef.get();
      const qr = qrSnap.data();
      const sessionSnap = await db.doc(`sessions/${qr.sessionId}`).get();
      if (!sessionSnap.exists) throw new HttpError(404, 'not-found', 'Sesi praktikum tidak ditemukan.');
      const session = sessionSnap.data();
      await validateLiveQr(qr, session);
      const participant = await db.doc(`participants/${qr.classId}_${req.identity.uid}`).get();
      if (!participant.exists || participant.data().leftAt) throw new HttpError(403, 'not-enrolled', 'Praktikan tidak terdaftar pada kelas ini.');
      const [classSnap, scheduleSnap, attendanceSnap] = await Promise.all([
        db.doc(`classes/${qr.classId}`).get(),
        db.doc(`schedules/${session.scheduleId}`).get(),
        db.doc(`attendances/${qr.sessionId}_${req.identity.uid}`).get(),
      ]);
      if (!scheduleSnap.exists || scheduleSnap.data()?.archivedAt || scheduleSnap.data()?.deletedAt)
        throw new HttpError(410, 'schedule-deleted', 'Jadwal ini sudah dihapus atau dibatalkan.');
      if (session.classId !== qr.classId || !classSnap.data()?.studentIds?.includes(req.identity.uid))
        throw new HttpError(403, 'not-enrolled', 'Praktikan tidak terdaftar pada kelas ini.');
      res.json({ valid: true, alreadyRecorded: attendanceSnap.exists, attendanceTime: attendanceSnap.exists ? attendanceSnap.data().recordedAt?.toDate?.()?.toISOString?.() ?? null : null, session: { id: qr.sessionId, practicalSubject: classSnap.data()?.courseName ?? '', className: classSnap.data()?.className ?? '', laboratory: scheduleSnap.data()?.location ?? '', startAt: session.startAt.toDate().toISOString(), endAt: session.endAt.toDate().toISOString() } });
    } catch (error) { next(error); }
  });

  router.post('/submit-code', async (req, res, next) => {
    try {
      requireRole(req, ['praktikan']);
      const attendanceCode = typeof req.body?.attendanceCode === 'string'
        ? req.body.attendanceCode.trim().toUpperCase() : '';
      if (!/^TL-[A-Z0-9]{1,12}-[A-Z0-9]{8}$/.test(attendanceCode))
        throw new HttpError(400, 'invalid-code', 'Barcode presensi tidak valid.');
      const sessionId = requireDocumentId(req.body?.sessionId, 'Sesi');
      const location = req.body?.location;
      if (!location || !Number.isFinite(location.latitude) || !Number.isFinite(location.longitude)
        || location.latitude < -90 || location.latitude > 90 || location.longitude < -180 || location.longitude > 180
        || (location.accuracy != null && (!Number.isFinite(location.accuracy) || location.accuracy < 0)))
        throw new HttpError(400, 'invalid-location', 'Koordinat lokasi perangkat tidak valid.');

      const qrRef = db.doc(`attendanceQrCodes/${attendanceCode}`);
      const sessionRef = db.doc(`sessions/${sessionId}`);
      const attendanceRef = db.doc(`attendances/${sessionId}_${req.identity.uid}`);
      const billRef = db.doc(`bills/${attendanceRef.id}`);
      let classId;
      if (typeof req.body?.classId === 'string' && req.body.classId.trim()) {
        classId = requireDocumentId(req.body.classId, 'Kelas');
      } else {
        // Compatibility for older clients. Current clients send the session's class ID so the
        // authoritative QR check can happen inside the attendance transaction without a
        // separate serial Firestore read.
        const initialQrSnap = await qrRef.get();
        if (!initialQrSnap.exists) throw new HttpError(404, 'invalid-token', 'Barcode presensi tidak ditemukan.');
        classId = requireDocumentId(initialQrSnap.data().classId, 'Kelas');
      }
      let result;
      let createdBill = null;
      await db.runTransaction(async (tx) => {
        const [qrSnap, sessionSnap, classSnap, participantSnap, profileSnap, attendanceSnap, permissionSnap, sameIdScheduleSnap, billSnap] = await Promise.all([
          tx.get(qrRef), tx.get(sessionRef), tx.get(db.doc(`classes/${classId}`)),
          tx.get(db.doc(`participants/${classId}_${req.identity.uid}`)),
          tx.get(db.doc(`users/${req.identity.uid}`)), tx.get(attendanceRef),
          tx.get(db.doc(`permissions/${sessionId}_${req.identity.uid}`)),
          tx.get(db.doc(`schedules/${sessionId}`)),
          tx.get(billRef),
        ]);
        if (!qrSnap.exists) throw new HttpError(404, 'invalid-token', 'Barcode presensi tidak ditemukan.');
        const qr = qrSnap.data();
        if (qr.attendanceCode !== attendanceCode || qr.sessionId !== sessionId || qr.classId !== classId || qr.status !== 'active')
          throw new HttpError(410, 'qr-disabled', 'Barcode presensi tidak aktif atau bukan untuk sesi ini.');
        if (!sessionSnap.exists) throw new HttpError(404, 'not-found', 'Sesi praktikum tidak ditemukan.');
        const session = sessionSnap.data();
        const scheduleSnap = session.scheduleId === sessionId
          ? sameIdScheduleSnap
          : await tx.get(db.doc(`schedules/${session.scheduleId}`));
        if (!scheduleSnap.exists || scheduleSnap.data()?.archivedAt || scheduleSnap.data()?.deletedAt)
          throw new HttpError(410, 'schedule-deleted', 'Jadwal ini sudah dihapus atau dibatalkan.');
        if (profileSnap.data()?.role !== 'praktikan' || session.classId !== classId
          || !classSnap.data()?.studentIds?.includes(req.identity.uid)
          || !participantSnap.exists || participantSnap.data().leftAt)
          throw new HttpError(403, 'not-enrolled', 'Praktikan tidak terdaftar aktif pada kelas ini.');
        const assistantIds = classSnap.data()?.assistantIds;
        if (!Array.isArray(assistantIds) || !assistantIds.includes(qr.assistantId))
          throw new HttpError(403, 'invalid-qr-owner', 'QR tidak dibuat oleh asisten kelas yang ditugaskan.');
        await validateLiveQr(qr, session);
        const snapshot = session.locationSnapshot;
        if (!snapshot || typeof snapshot.latitude !== 'number' || typeof snapshot.longitude !== 'number'
          || typeof snapshot.radiusMeters !== 'number' || snapshot.radiusMeters < 1)
          throw new HttpError(409, 'location-unavailable', 'Lokasi tepercaya sesi belum tersedia. Minta asisten memperbarui sesi.');
        const distance = distanceMeters(location, snapshot);
        if (distance > snapshot.radiusMeters)
          throw new HttpError(403, 'outside-radius', `Kamu berada di luar radius laboratorium (${Math.round(distance)} m; batas ${snapshot.radiusMeters} m).`);
        if (attendanceSnap.exists) throw new HttpError(409, 'already-recorded', 'Kamu sudah presensi pada sesi ini.');
        if (permissionSnap.exists && ['pending', 'approved'].includes(permissionSnap.data().status))
          throw new HttpError(409, 'permission-pending', 'Presensi tidak tersedia karena pengajuan izin sedang menunggu atau disetujui.');
        const saved = attendanceAndOptionalBill({ tx, attendanceRef, billRef, billSnap, session, schedule: scheduleSnap.data(), sessionId, uid: req.identity.uid, classId, location, distance, snapshot, source: 'qr', attendanceCode });
        createdBill = saved.createdBill;
        result = {
          alreadyRecorded: false,
          attendanceTime: saved.recordedAt.toDate().toISOString(),
          isLate: saved.isLate,
          lateFeeStatus: saved.lateFeeStatus,
          billId: saved.billId,
          lateFeeAmountIdr: saved.billAmountIdr,
          sessionId,
        };
      });
      await dispatchBillNotificationBestEffort(createdBill);
      res.json(result);
    } catch (error) { next(error); }
  });

  router.post('/submit', async (req, res, next) => {
    try {
      requireRole(req, ['praktikan']);
      const location = req.body?.location;
      if (!location || !Number.isFinite(location.latitude) || !Number.isFinite(location.longitude)
        || location.latitude < -90 || location.latitude > 90 || location.longitude < -180 || location.longitude > 180
        || (location.accuracy != null && (!Number.isFinite(location.accuracy) || location.accuracy < 0)))
        throw new HttpError(400, 'invalid-location', 'Koordinat lokasi perangkat tidak valid.');
      const qrRef = await locateToken(req.body?.token);
      const qrSnap = await qrRef.get();
      const qr = qrSnap.data();
      const sessionRef = db.doc(`sessions/${qr.sessionId}`);
      const participantRef = db.doc(`participants/${qr.classId}_${req.identity.uid}`);
      const attendanceRef = db.doc(`attendances/${qr.sessionId}_${req.identity.uid}`);
      const billRef = db.doc(`bills/${attendanceRef.id}`);
      const permissionRef = db.doc(`permissions/${qr.sessionId}_${req.identity.uid}`);
      let result;
      let createdBill = null;
      await db.runTransaction(async (tx) => {
        const [currentQrSnap, sessionSnap, participantSnap, attendanceSnap, permissionSnap, billSnap] = await Promise.all([
          tx.get(qrRef), tx.get(sessionRef), tx.get(participantRef), tx.get(attendanceRef), tx.get(permissionRef), tx.get(billRef),
        ]);
        if (!sessionSnap.exists) throw new HttpError(404, 'not-found', 'Sesi praktikum tidak ditemukan.');
        const session = sessionSnap.data();
        const scheduleSnap = await tx.get(db.doc(`schedules/${session.scheduleId}`));
        if (!scheduleSnap.exists || scheduleSnap.data()?.archivedAt || scheduleSnap.data()?.deletedAt)
          throw new HttpError(410, 'schedule-deleted', 'Jadwal ini sudah dihapus atau dibatalkan.');
        const currentQr = currentQrSnap.data();
        await validateLiveQr(currentQr, session);
        const [classSnap, profileSnap] = await Promise.all([
          tx.get(db.doc(`classes/${qr.classId}`)),
          tx.get(db.doc(`users/${req.identity.uid}`)),
        ]);
        if (profileSnap.data()?.role !== 'praktikan' || currentQr.classId !== qr.classId
          || currentQr.sessionId !== qr.sessionId || session.classId !== qr.classId
          || !classSnap.data()?.studentIds?.includes(req.identity.uid)
          || !participantSnap.exists || participantSnap.data().leftAt) throw new HttpError(403, 'not-enrolled', 'Praktikan tidak terdaftar pada kelas ini.');
        const snapshot = session.locationSnapshot;
        if (!snapshot || typeof snapshot.latitude !== 'number' || typeof snapshot.longitude !== 'number'
          || typeof snapshot.radiusMeters !== 'number' || snapshot.radiusMeters < 1)
          throw new HttpError(409, 'location-unavailable', 'Lokasi tepercaya sesi belum tersedia. Minta asisten memperbarui sesi.');
        const distance = distanceMeters(location, snapshot);
        if (distance > snapshot.radiusMeters)
          throw new HttpError(403, 'outside-radius', `Kamu berada di luar radius laboratorium (${Math.round(distance)} m; batas ${snapshot.radiusMeters} m).`);
        if (attendanceSnap.exists) {
          result = { alreadyRecorded: true, attendanceTime: attendanceSnap.data().recordedAt?.toDate?.()?.toISOString?.() ?? null };
          return;
        }
        if (permissionSnap.exists && ['pending', 'approved'].includes(permissionSnap.data().status))
          throw new HttpError(409, 'permission-pending', 'Presensi tidak tersedia karena pengajuan izin sedang menunggu atau disetujui.');
        const saved = attendanceAndOptionalBill({ tx, attendanceRef, billRef, billSnap, session, schedule: scheduleSnap.data(), sessionId: qr.sessionId, uid: req.identity.uid, classId: qr.classId, location, distance, snapshot, source: 'qr', attendanceCode: currentQr.attendanceCode ?? currentQr.tokenHash });
        createdBill = saved.createdBill;
        result = {
          alreadyRecorded: false,
          attendanceTime: saved.recordedAt.toDate().toISOString(),
          isLate: saved.isLate,
          lateFeeStatus: saved.lateFeeStatus,
          billId: saved.billId,
          lateFeeAmountIdr: saved.billAmountIdr,
          name: req.identity.name ?? '',
          nim: req.identity.number ?? '',
        };
      });
      await dispatchBillNotificationBestEffort(createdBill);
      res.json({ ...result, sessionId: qr.sessionId });
    } catch (error) { next(error); }
  });

  router.post('/disable', async (req, res, next) => {
    try {
      requireRole(req, ['asisten']);
      const sessionId = requireDocumentId(req.body?.sessionId, 'Sesi');
      const qrRef = db.doc(`${qrCollection}/${sessionId}`);
      await db.runTransaction(async (tx) => {
        const qrSnap = await tx.get(qrRef);
        if (!qrSnap.exists) throw new HttpError(404, 'not-found', 'QR sesi tidak ditemukan.');
        await assistantCanManage(req, qrSnap.data().classId, tx);
        tx.update(qrRef, { status: 'disabled', updatedAt: FieldValue.serverTimestamp() });
      });
      res.json({ ok: true });
    } catch (error) { next(error); }
  });

  router.post('/close', async (req, res, next) => {
    try {
      const sessionId = requireDocumentId(req.body?.sessionId, 'Sesi');
      const sessionRef = db.doc(`sessions/${sessionId}`);
      const qrRef = db.doc(`${qrCollection}/${sessionId}`);
      await db.runTransaction(async (tx) => {
        const sessionSnap = await tx.get(sessionRef);
        if (!sessionSnap.exists) throw new HttpError(404, 'not-found', 'Sesi praktikum tidak ditemukan.');
        const session = sessionSnap.data();
        await assistantCanManage(req, session.classId, tx);
        if (session.status !== 'open') throw new HttpError(409, 'invalid-transition', 'Sesi hanya dapat ditutup saat sedang dibuka.');
        const qrSnap = await tx.get(qrRef);
        const now = FieldValue.serverTimestamp();
        tx.update(sessionRef, { status: 'closed', closedAt: now, closedBy: req.identity.uid, updatedAt: now });
        if (qrSnap.exists) tx.update(qrRef, { status: 'disabled', updatedAt: now });
      });
      res.json({ ok: true });
    } catch (error) { next(error); }
  });

  return router;
}

export function attendanceErrorHandler(error, _req, res, _next) {
  const status = Number.isInteger(error?.status) ? error.status : 500;
  if (status >= 500) console.error('Attendance API request failed:', error?.message ?? 'unknown error');
  res.status(status).json({ code: error?.code ?? 'internal', message: status >= 500 ? 'Terjadi kesalahan pada server presensi.' : error.message });
}
