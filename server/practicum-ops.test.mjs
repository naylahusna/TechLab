import assert from 'node:assert/strict';
import test from 'node:test';
import { createPaymentApp } from './payment.mjs';
import { notificationInboxId } from './notifications-api.mjs';

class FakeTimestamp {
  constructor(ms) {
    this._ms = ms;
  }
  toMillis() {
    return this._ms;
  }
  toDate() {
    return new Date(this._ms);
  }
  static fromMillis(ms) {
    return new FakeTimestamp(ms);
  }
  static now() {
    return new FakeTimestamp(Date.now());
  }
}

const FakeFieldValue = {
  serverTimestamp: () => new FakeTimestamp(Date.now()),
};

function cloneValue(value) {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof FakeTimestamp) return new FakeTimestamp(value.toMillis());
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) return value.map(cloneValue);
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = cloneValue(v);
  return out;
}

function createFakeFirestore(initial = {}) {
  const store = new Map(Object.entries(initial).map(([k, v]) => [k, cloneValue(v)]));

  const makeDocRef = (path) => ({
    path,
    id: path.split('/').at(-1),
    get: async () => makeSnap(path),
    set: async (data) => {
      store.set(path, cloneValue(data));
    },
    update: async (patch) => {
      if (!store.has(path)) throw new Error(`NOT_FOUND: ${path}`);
      store.set(path, { ...cloneValue(store.get(path)), ...cloneValue(patch) });
    },
    delete: async () => {
      store.delete(path);
    },
  });

  const makeSnap = (path) => ({
    exists: store.has(path),
    id: path.split('/').at(-1),
    ref: makeDocRef(path),
    data: () => (store.has(path) ? cloneValue(store.get(path)) : undefined),
  });

  function buildQuery(matcher, filters = [], maxDocs = null) {
    return {
      where(field, op, value) {
        return buildQuery(matcher, [...filters, { field, op, value }], maxDocs);
      },
      limit(count) {
        return buildQuery(matcher, filters, count);
      },
      async get() {
        const docs = [];
        for (const [path, data] of store.entries()) {
          if (!matcher(path)) continue;
          const matches = filters.every(({ field, op, value }) => {
            const actual = data?.[field];
            if (op === '==') return actual === value;
            if (op === 'in') return Array.isArray(value) && value.includes(actual);
            if (op === 'array-contains') return Array.isArray(actual) && actual.includes(value);
            return false;
          });
          if (matches) docs.push(makeSnap(path));
        }
        const sliced = maxDocs == null ? docs : docs.slice(0, maxDocs);
        return { empty: sliced.length === 0, size: sliced.length, docs: sliced };
      },
    };
  }

  return {
    store,
    read: (path) => (store.has(path) ? cloneValue(store.get(path)) : undefined),
    doc: (path) => makeDocRef(path),
    collection: (collectionPath) => {
      const prefix = `${collectionPath}/`;
      const depth = collectionPath.split('/').length + 1;
      return buildQuery(
        (path) => path.startsWith(prefix) && path.split('/').length === depth,
      );
    },
    collectionGroup: (groupName) =>
      buildQuery((path) => {
        const parts = path.split('/');
        return parts.length >= 2 && parts[parts.length - 2] === groupName;
      }),
    batch: () => {
      const ops = [];
      return {
        delete: (ref) => ops.push(() => store.delete(ref.path)),
        update: (ref, patch) =>
          ops.push(() => {
            if (!store.has(ref.path)) throw new Error(`NOT_FOUND: ${ref.path}`);
            store.set(ref.path, { ...cloneValue(store.get(ref.path)), ...cloneValue(patch) });
          }),
        commit: async () => {
          for (const op of ops) op();
        },
      };
    },
    runTransaction: async (fn) => {
      const ops = [];
      const tx = {
        get: async (ref) => makeSnap(ref.path),
        set: (ref, data) => ops.push(() => store.set(ref.path, cloneValue(data))),
        create: (ref, data) =>
          ops.push(() => {
            if (store.has(ref.path)) throw new Error(`ALREADY_EXISTS: ${ref.path}`);
            store.set(ref.path, cloneValue(data));
          }),
        update: (ref, patch) =>
          ops.push(() => {
            if (!store.has(ref.path)) throw new Error(`NOT_FOUND: ${ref.path}`);
            store.set(ref.path, { ...cloneValue(store.get(ref.path)), ...cloneValue(patch) });
          }),
        delete: (ref) => ops.push(() => store.delete(ref.path)),
      };
      const result = await fn(tx);
      for (const op of ops) op();
      return result;
    },
  };
}

async function startHarness(initialData = {}, opts = {}) {
  const db = createFakeFirestore(initialData);
  const pushed = [];
  const auth = {
    verifyIdToken: async (token) => {
      const map = {
        'tok-admin': 'admin1',
        'tok-admin-other': 'admin2',
        'tok-asst': 'asst1',
        'tok-student1': 'stu1',
        'tok-student2': 'stu2',
      };
      if (!map[token]) throw new Error('invalid token');
      return { uid: map[token] };
    },
  };
  const app = createPaymentApp({
    db,
    auth,
    midtrans: null,
    fieldValue: FakeFieldValue,
    timestamp: FakeTimestamp,
    lateFeeAmountIdr: opts.lateFeeAmountIdr ?? 15000,
    pushSender: async (payload) => {
      pushed.push(payload);
      return { status: 'ok', id: `ticket-${pushed.length}` };
    },
    ...opts,
  });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    db,
    pushed,
    baseUrl,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('SRS-16 / C06 / D05: POST /api/practicum/schedules/:id/delete enforces Aslab scope, runs cascade cleanup, preserves paid bills, and sends schedule-cancelled notice', async () => {
  const now = Date.now();
  const harness = await startHarness({
    'users/admin1': { role: 'admin', name: 'Aslab Pemrograman' },
    'users/admin2': { role: 'admin', name: 'Aslab Jaringan' },
    'users/asst1': { role: 'asisten', name: 'Asprak 1' },
    'users/stu1': { role: 'praktikan', name: 'Praktikan 1' },
    'users/stu2': { role: 'praktikan', name: 'Praktikan 2' },
    'aslabScopes/admin1': { courseNames: ['Pemrograman Dasar'] },
    'aslabScopes/admin2': { courseNames: ['Jaringan Komputer'] },
    'classes/cls-1': {
      courseName: 'Pemrograman Dasar',
      className: 'Kelas A',
      assistantIds: ['asst1'],
      studentIds: ['stu1', 'stu2'],
      archivedAt: null,
    },
    'schedules/sch-1': {
      classId: 'cls-1',
      title: 'Pertemuan 5',
      startAt: FakeTimestamp.fromMillis(now + 3600_000),
      endAt: FakeTimestamp.fromMillis(now + 7200_000),
      location: 'Lab A',
      archivedAt: null,
    },
    'sessions/sch-1': {
      classId: 'cls-1',
      scheduleId: 'sch-1',
      status: 'open',
      studentIds: ['stu1', 'stu2'],
    },
    'attendances/sch-1_stu1': { sessionId: 'sch-1', classId: 'cls-1', userId: 'stu1', isLate: true },
    'permissions/sch-1_stu2': { sessionId: 'sch-1', classId: 'cls-1', userId: 'stu2', status: 'pending' },
    'attendanceStatusOverrides/sch-1_stu1': { sessionId: 'sch-1', classId: 'cls-1', userId: 'stu1', status: 'present' },
    'attendanceManualChanges/chg-1': { sessionId: 'sch-1', classId: 'cls-1', userId: 'stu1' },
    'attendanceQrCodes/TL-CLS1-12345678': { sessionId: 'sch-1', classId: 'cls-1' },
    'attendanceQrSessions/sch-1': { sessionId: 'sch-1', classId: 'cls-1' },
    // Unpaid fine must be voided; paid fine must remain paid (D05)
    'bills/sch-1_stu1': {
      billId: 'sch-1_stu1',
      studentUid: 'stu1',
      sessionId: 'sch-1',
      scheduleId: 'sch-1',
      amountIdr: 15000,
      status: 'unpaid',
      activeOrderId: 'TLB-OLD-1',
    },
    'bills/sch-1_stu2': {
      billId: 'sch-1_stu2',
      studentUid: 'stu2',
      sessionId: 'sch-1',
      scheduleId: 'sch-1',
      amountIdr: 15000,
      status: 'paid',
      paidOrderId: 'TLB-PAID-2',
    },
    // Stale notifications from before deletion must be purged
    'users/stu1/notifications/old-session-notice': {
      type: 'session-opened',
      scheduleId: 'sch-1',
      sessionId: 'sch-1',
      path: '/sesi/sch-1',
    },
    'notificationDeliveries/del-old-1': {
      inboxPath: 'users/stu1/notifications/old-session-notice',
    },
    'userPushTokens/ExponentPushToken[stu1]': {
      uid: 'stu1',
      token: 'ExponentPushToken[stu1]',
    },
  });

  try {
    // 1. Out-of-scope Aslab and non-admin are rejected (403)
    const deniedAsst = await fetch(`${harness.baseUrl}/api/practicum/schedules/sch-1/delete`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-asst' },
    });
    assert.equal(deniedAsst.status, 403);

    const deniedOtherAdmin = await fetch(`${harness.baseUrl}/api/practicum/schedules/sch-1/delete`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin-other' },
    });
    assert.equal(deniedOtherAdmin.status, 403);

    // 2. Scoped Aslab deletes schedule cleanly
    const res = await fetch(`${harness.baseUrl}/api/practicum/schedules/sch-1/delete`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.alreadyDeleted, false);
    assert.equal(body.cleanup.skipped, false);
    assert.equal(body.cleanup.sessionsRemoved, 1);
    assert.equal(body.cleanup.billsVoided, 1);
    assert.equal(body.notification.written, 3); // stu1, stu2, asst1

    // 3. Schedule tombstoned and cleanup marked complete
    const sched = harness.db.read('schedules/sch-1');
    assert.ok(sched.deletedAt);
    assert.ok(sched.archivedAt);
    assert.equal(sched.deletedBy, 'admin1');
    assert.ok(sched.cleanupCompletedAt);

    // 4. Child records & stale notification purged
    assert.equal(harness.db.read('sessions/sch-1'), undefined);
    assert.equal(harness.db.read('attendances/sch-1_stu1'), undefined);
    assert.equal(harness.db.read('permissions/sch-1_stu2'), undefined);
    assert.equal(harness.db.read('attendanceStatusOverrides/sch-1_stu1'), undefined);
    assert.equal(harness.db.read('attendanceManualChanges/chg-1'), undefined);
    assert.equal(harness.db.read('attendanceQrCodes/TL-CLS1-12345678'), undefined);
    assert.equal(harness.db.read('attendanceQrSessions/sch-1'), undefined);
    assert.equal(harness.db.read('users/stu1/notifications/old-session-notice'), undefined);
    assert.equal(harness.db.read('notificationDeliveries/del-old-1'), undefined);

    // 5. D05: unpaid bill voided; paid bill preserved intact
    const unpaidBill = harness.db.read('bills/sch-1_stu1');
    assert.equal(unpaidBill.status, 'void');
    assert.ok(unpaidBill.scheduleDeletedAt);
    assert.equal(unpaidBill.activeOrderId, null);

    const paidBill = harness.db.read('bills/sch-1_stu2');
    assert.equal(paidBill.status, 'paid');
    assert.equal(paidBill.paidOrderId, 'TLB-PAID-2');

    // 6. Schedule-cancelled notification written AFTER cleanup and delivered via push
    const cancelIdStu1 = notificationInboxId('sched:sch-1:cancelled', 'stu1');
    const cancelNotice = harness.db.read(`users/stu1/notifications/${cancelIdStu1}`);
    assert.equal(cancelNotice.type, 'schedule-cancelled');
    assert.equal(cancelNotice.title, 'Jadwal praktikum dihapus');
    assert.equal(cancelNotice.path, '/jadwal');
    assert.equal(harness.pushed.length, 1);

    // 7. Repeat call is completely idempotent (no double cleanup, no duplicate notice)
    const repeatRes = await fetch(`${harness.baseUrl}/api/practicum/schedules/sch-1/delete`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(repeatRes.status, 200);
    const repeatBody = await repeatRes.json();
    assert.equal(repeatBody.alreadyDeleted, true);
    assert.equal(repeatBody.cleanup.skipped, true);
    assert.equal(repeatBody.notification.written, 0);
    assert.equal(repeatBody.notification.existing, 3);
  } finally {
    await harness.close();
  }
});

test('PR #103 Spark sync: POST /api/practicum/classes/:classId/sync-rosters updates active sessions only', async () => {
  const harness = await startHarness({
    'users/admin1': { role: 'admin', name: 'Aslab 1' },
    'users/asst1': { role: 'asisten', name: 'Asprak 1' },
    'users/stu1': { role: 'praktikan', name: 'Praktikan 1' },
    'aslabScopes/admin1': { courseNames: ['Fisika'] },
    'classes/cls-1': {
      courseName: 'Fisika',
      className: 'Kelas B',
      assistantIds: ['asst1'],
      studentIds: ['stu1', 'stu2'],
    },
    'sessions/ses-sched': { classId: 'cls-1', status: 'scheduled', studentIds: ['stu1'] },
    'sessions/ses-open': { classId: 'cls-1', status: 'open', studentIds: ['stu1'] },
    'sessions/ses-closed': { classId: 'cls-1', status: 'closed', studentIds: ['stu1'] },
  });

  try {
    const denied = await fetch(`${harness.baseUrl}/api/practicum/classes/cls-1/sync-rosters`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-student1' },
    });
    assert.equal(denied.status, 403);

    const res = await fetch(`${harness.baseUrl}/api/practicum/classes/cls-1/sync-rosters`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.updated, 2);

    assert.deepEqual(harness.db.read('sessions/ses-sched').studentIds, ['stu1', 'stu2']);
    assert.deepEqual(harness.db.read('sessions/ses-open').studentIds, ['stu1', 'stu2']);
    assert.deepEqual(harness.db.read('sessions/ses-closed').studentIds, ['stu1']);
  } finally {
    await harness.close();
  }
});

test('PR #103 Spark sync: attendance-manual-updated to excused automatically voids unpaid fine and flags paid fine for review', async () => {
  const harness = await startHarness({
    'users/asst1': { role: 'asisten', name: 'Asprak 1' },
    'users/stu1': { role: 'praktikan', name: 'Praktikan 1' },
    'users/stu2': { role: 'praktikan', name: 'Praktikan 2' },
    'classes/cls-1': {
      courseName: 'Pemrograman Dasar',
      className: 'Kelas A',
      assistantIds: ['asst1'],
      studentIds: ['stu1', 'stu2'],
    },
    'schedules/sch-1': { classId: 'cls-1', title: 'Pertemuan 2', archivedAt: null },
    'sessions/sch-1': { classId: 'cls-1', scheduleId: 'sch-1', status: 'open' },
    // stu1: late attendance with unpaid fine -> must be voided
    'attendances/sch-1_stu1': { sessionId: 'sch-1', classId: 'cls-1', userId: 'stu1', isLate: true },
    'bills/sch-1_stu1': { billId: 'sch-1_stu1', studentUid: 'stu1', amountIdr: 15000, status: 'unpaid', activeOrderId: 'TLB-1' },
    'attendanceStatusOverrides/sch-1_stu1': {
      sessionId: 'sch-1',
      classId: 'cls-1',
      userId: 'stu1',
      status: 'excused',
      reason: 'Surat dokter valid',
      source: 'assistant-manual',
      updatedBy: 'asst1',
      actionId: 'act-1',
      version: 1,
    },
    // stu2: late attendance with PAID fine -> stays paid and flagged for review
    'attendances/sch-1_stu2': { sessionId: 'sch-1', classId: 'cls-1', userId: 'stu2', isLate: true },
    'bills/sch-1_stu2': { billId: 'sch-1_stu2', studentUid: 'stu2', amountIdr: 15000, status: 'paid', paidOrderId: 'TLB-2' },
    'attendanceStatusOverrides/sch-1_stu2': {
      sessionId: 'sch-1',
      classId: 'cls-1',
      userId: 'stu2',
      status: 'excused',
      reason: 'Dispensasi fakultas',
      source: 'assistant-manual',
      updatedBy: 'asst1',
      actionId: 'act-2',
      version: 1,
    },
  });

  try {
    const r1 = await fetch(`${harness.baseUrl}/api/notifications/dispatch`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-asst', 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'attendance-manual-updated', overrideId: 'sch-1_stu1' }),
    });
    assert.equal(r1.status, 200);
    const b1 = await r1.json();
    assert.equal(b1.written, 1);

    const voidedBill = harness.db.read('bills/sch-1_stu1');
    assert.equal(voidedBill.status, 'void');
    assert.equal(voidedBill.voidReason, 'attendance-corrected-to-excused');
    assert.equal(voidedBill.activeOrderId, null);

    const r2 = await fetch(`${harness.baseUrl}/api/notifications/dispatch`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-asst', 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'attendance-manual-updated', overrideId: 'sch-1_stu2' }),
    });
    assert.equal(r2.status, 200);
    const b2 = await r2.json();
    assert.equal(b2.written, 1);

    const paidBill = harness.db.read('bills/sch-1_stu2');
    assert.equal(paidBill.status, 'paid');
    assert.equal(paidBill.attendanceCorrectionReviewRequired, true);
    assert.ok(paidBill.attendanceCorrectedAt);
  } finally {
    await harness.close();
  }
});

test('SRS-15 + SRS-21 unified: late QR submit-code creates bill and writes bill-created inbox notification', async () => {
  const now = Date.now();
  const harness = await startHarness({
    'users/asst1': { role: 'asisten', name: 'Asprak 1' },
    'users/stu1': { role: 'praktikan', name: 'Praktikan 1', number: '240101' },
    'classes/cls-1': {
      courseName: 'Basis Data',
      className: 'Kelas C',
      assistantIds: ['asst1'],
      studentIds: ['stu1'],
    },
    'participants/cls-1_stu1': { leftAt: null },
    'schedules/sch-1': { classId: 'cls-1', title: 'Pertemuan 3', location: 'Lab DB', archivedAt: null },
    'sessions/sch-1': {
      classId: 'cls-1',
      scheduleId: 'sch-1',
      status: 'open',
      startAt: FakeTimestamp.fromMillis(now - 30 * 60_000),
      endAt: FakeTimestamp.fromMillis(now + 60 * 60_000),
      policySnapshot: { scheduledStartAt: FakeTimestamp.fromMillis(now - 30 * 60_000), graceMinutes: 5 },
      locationSnapshot: { labId: 'lab-1', name: 'Lab DB', latitude: 0, longitude: 0, radiusMeters: 100 },
    },
    'attendanceQrCodes/TL-DB-ABCDEF12': {
      attendanceCode: 'TL-DB-ABCDEF12',
      sessionId: 'sch-1',
      classId: 'cls-1',
      assistantId: 'asst1',
      status: 'active',
      expiresAt: FakeTimestamp.fromMillis(now + 600_000),
    },
  });

  try {
    const res = await fetch(`${harness.baseUrl}/api/attendance/submit-code`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-student1', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        attendanceCode: 'TL-DB-ABCDEF12',
        sessionId: 'sch-1',
        classId: 'cls-1',
        location: { latitude: 0, longitude: 0, accuracy: 5 },
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.isLate, true);

    const bill = harness.db.read('bills/sch-1_stu1');
    assert.equal(bill.status, 'unpaid');
    assert.equal(bill.amountIdr, 15000);

    const noticeId = notificationInboxId('bill:sch-1_stu1', 'stu1');
    const notice = harness.db.read(`users/stu1/notifications/${noticeId}`);
    assert.equal(notice.type, 'bill-created');
    assert.equal(notice.path, '/tagihan/sch-1_stu1');
  } finally {
    await harness.close();
  }
});
