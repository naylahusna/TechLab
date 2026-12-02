import assert from 'node:assert/strict';
import test from 'node:test';
import { createPaymentApp } from './payment.mjs';
import {
  createBillCreatedNotifier,
  notificationInboxId,
} from './notifications-api.mjs';
import { createPaymentInboxWriter } from './payment-notifications.mjs';

class FakeTimestamp {
  constructor(ms) {
    this._ms = ms;
  }
  static fromMillis(ms) {
    return new FakeTimestamp(ms);
  }
  toMillis() {
    return this._ms;
  }
  toDate() {
    return new Date(this._ms);
  }
}

const FakeFieldValue = {
  serverTimestamp: () => FakeTimestamp.fromMillis(1_764_300_100_000),
};

function cloneValue(value) {
  if (value instanceof FakeTimestamp) return FakeTimestamp.fromMillis(value.toMillis());
  if (Array.isArray(value)) return value.map(cloneValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, cloneValue(v)]));
  }
  return value;
}

function createFakeDb(seed = {}) {
  const store = new Map(Object.entries(seed).map(([k, v]) => [k, cloneValue(v)]));

  function docRef(path) {
    return {
      path,
      id: path.split('/').at(-1),
      get: async () => ({
        id: path.split('/').at(-1),
        ref: docRef(path),
        exists: store.has(path),
        data: () => (store.has(path) ? cloneValue(store.get(path)) : undefined),
      }),
      set: async (data) => {
        store.set(path, cloneValue(data));
      },
      update: async (patch) => {
        if (!store.has(path)) throw new Error(`Missing doc ${path}`);
        store.set(path, { ...store.get(path), ...cloneValue(patch) });
      },
      delete: async () => {
        store.delete(path);
      },
    };
  }

  const db = {
    store,
    read: (path) => (store.has(path) ? cloneValue(store.get(path)) : undefined),
    write: (path, data) => store.set(path, cloneValue(data)),
    doc: (path) => docRef(path),
    collection(name) {
      return {
        where(field, op, value) {
          assert.equal(op, '==');
          return {
            get: async () => {
              const docs = [];
              for (const [path, data] of store.entries()) {
                const parts = path.split('/');
                if (parts.length === 2 && parts[0] === name && data?.[field] === value) {
                  docs.push({
                    id: parts[1],
                    ref: docRef(path),
                    exists: true,
                    data: () => cloneValue(data),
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
        set: (ref, data) => ref.set(data),
        update: (ref, patch) => ref.update(patch),
        create: (ref, data) => {
          if (store.has(ref.path)) throw new Error(`Doc already exists ${ref.path}`);
          return ref.set(data);
        },
      });
    },
  };

  return db;
}

function inboxEntries(db, uid) {
  const prefix = `users/${uid}/notifications/`;
  return [...db.store.entries()]
    .filter(([path]) => path.startsWith(prefix))
    .map(([path, data]) => [path.slice(prefix.length), data]);
}

async function startHarness({
  seed = {},
  notificationsDispatchEnabled = true,
  pushSender = null,
} = {}) {
  const db = createFakeDb({
    'users/asprak-1': { role: 'asisten', name: 'Asprak 1' },
    'users/asprak-other': { role: 'asisten', name: 'Asprak Lain' },
    'users/aslab-1': { role: 'admin', name: 'Aslab 1' },
    'users/aslab-other': { role: 'admin', name: 'Aslab Lain' },
    'users/p1': { role: 'praktikan', name: 'Praktikan 1' },
    'users/p2': { role: 'praktikan', name: 'Praktikan 2' },
    'users/p-removed': { role: 'praktikan', name: 'Eks Peserta' },
    'aslabScopes/aslab-1': { courseNames: ['PPK'] },
    'aslabScopes/aslab-other': { courseNames: ['Jarkom'] },
    'classes/cls-1': {
      courseName: 'PPK',
      className: 'Kelas A',
      assistantIds: ['asprak-1'],
      studentIds: ['p1', 'p2'],
      archivedAt: null,
    },
    'schedules/sched-1': {
      classId: 'cls-1',
      title: 'Pertemuan 3',
      location: 'Lab Lama (Edited)',
      startAt: FakeTimestamp.fromMillis(1_764_310_000_000),
      endAt: FakeTimestamp.fromMillis(1_764_317_200_000),
      archivedAt: null,
      deletedAt: null,
    },
    'sessions/ses-1': {
      classId: 'cls-1',
      scheduleId: 'sched-1',
      status: 'open',
      studentIds: ['p1', 'p-removed'],
      locationSnapshot: { name: 'Lab Basis Data (Frozen)' },
      startAt: FakeTimestamp.fromMillis(1_764_310_000_000),
      endAt: FakeTimestamp.fromMillis(1_764_317_200_000),
    },
    ...seed,
  });

  const tokens = {
    'tok-asprak-1': { uid: 'asprak-1' },
    'tok-asprak-other': { uid: 'asprak-other' },
    'tok-aslab-1': { uid: 'aslab-1' },
    'tok-aslab-other': { uid: 'aslab-other' },
    'tok-p1': { uid: 'p1' },
    'tok-p2': { uid: 'p2' },
  };
  const auth = {
    verifyIdToken: async (token) => {
      if (!tokens[token]) throw new Error('invalid-token');
      return tokens[token];
    },
  };

  const app = createPaymentApp({
    db,
    auth,
    midtrans: null,
    fieldValue: FakeFieldValue,
    timestamp: FakeTimestamp,
    notificationsDispatchEnabled,
    pushSender,
  });

  const server = await new Promise((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    db,
    baseUrl,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function dispatch(baseUrl, token, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(`${baseUrl}/api/notifications/dispatch`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

test('SRS-21 cloud dispatch: session-opened honors C04 locationSnapshot, class∩session intersection, idempotency, and C06 tombstone', async () => {
  const harness = await startHarness();
  try {
    const res1 = await dispatch(harness.baseUrl, 'tok-asprak-1', {
      kind: 'session-opened',
      sessionId: 'ses-1',
    });
    assert.equal(res1.status, 200);
    const body1 = await res1.json();
    assert.equal(body1.written, 1);
    assert.equal(body1.existing, 0);

    // Only p1 is in both class.studentIds and session.studentIds; p-removed & p2 excluded.
    const p1Notices = inboxEntries(harness.db, 'p1');
    assert.equal(p1Notices.length, 1);
    assert.equal(p1Notices[0][0], notificationInboxId('session:ses-1:open', 'p1'));
    assert.equal(p1Notices[0][1].type, 'session-opened');
    assert.equal(p1Notices[0][1].path, '/sesi/ses-1');
    assert.match(p1Notices[0][1].body, /Lab Basis Data \(Frozen\)/);
    assert.doesNotMatch(p1Notices[0][1].body, /Lab Lama/);
    assert.equal(inboxEntries(harness.db, 'p-removed').length, 0);
    assert.equal(inboxEntries(harness.db, 'p2').length, 0);

    // Replay is idempotent: zero duplicates.
    const res2 = await dispatch(harness.baseUrl, 'tok-asprak-1', {
      kind: 'session-opened',
      sessionId: 'ses-1',
    });
    assert.equal(res2.status, 200);
    const body2 = await res2.json();
    assert.equal(body2.written, 0);
    assert.equal(body2.existing, 1);
    assert.equal(inboxEntries(harness.db, 'p1').length, 1);

    // C06: tombstoned schedule blocks session-closed notice.
    harness.db.write('sessions/ses-1', { ...harness.db.read('sessions/ses-1'), status: 'closed' });
    harness.db.write('schedules/sched-1', {
      ...harness.db.read('schedules/sched-1'),
      deletedAt: FakeTimestamp.fromMillis(1_764_300_050_000),
    });
    const closedRes = await dispatch(harness.baseUrl, 'tok-asprak-1', {
      kind: 'session-closed',
      sessionId: 'ses-1',
    });
    assert.equal(closedRes.status, 200);
    assert.equal((await closedRes.json()).skipped, 'inactive-target');
    assert.equal(inboxEntries(harness.db, 'p1').length, 1);
  } finally {
    await harness.close();
  }
});

test('SRS-21 cloud dispatch: permission-decided and attendance-manual-updated target only the affected practitioner with audit metadata', async () => {
  const harness = await startHarness({
    seed: {
      'permissions/ses-1_p1': {
        classId: 'cls-1',
        sessionId: 'ses-1',
        userId: 'p1',
        className: 'Kelas A',
        sessionTitle: 'Pertemuan 3',
        status: 'rejected',
        decisionReason: 'Surat dokter belum terbaca jelas.',
        decidedBy: 'asprak-1',
      },
      'attendanceStatusOverrides/ses-1_p2': {
        classId: 'cls-1',
        sessionId: 'ses-1',
        userId: 'p2',
        status: 'excused',
        reason: 'Sakit dengan surat keterangan',
        source: 'assistant-manual',
        updatedBy: 'asprak-1',
        actionId: 'act-override-1',
        version: 2,
      },
    },
  });

  try {
    const permRes = await dispatch(harness.baseUrl, 'tok-asprak-1', {
      kind: 'permission-decided',
      permissionId: 'ses-1_p1',
    });
    assert.equal(permRes.status, 200);
    const p1Inbox = inboxEntries(harness.db, 'p1');
    assert.equal(p1Inbox.length, 1);
    assert.equal(p1Inbox[0][1].type, 'permission-decided');
    assert.equal(p1Inbox[0][1].title, 'Pengajuan izin ditolak');
    assert.match(p1Inbox[0][1].body, /Surat dokter belum terbaca jelas/);
    assert.equal(p1Inbox[0][1].path, '/izin/ses-1_p1');

    const ovRes = await dispatch(harness.baseUrl, 'tok-asprak-1', {
      kind: 'attendance-manual-updated',
      overrideId: 'ses-1_p2',
    });
    assert.equal(ovRes.status, 200);
    const p2Inbox = inboxEntries(harness.db, 'p2');
    assert.equal(p2Inbox.length, 1);
    assert.equal(p2Inbox[0][1].type, 'attendance-manual-updated');
    assert.equal(p2Inbox[0][1].source, 'assistant-manual');
    assert.equal(p2Inbox[0][1].actionId, 'act-override-1');
    assert.equal(p2Inbox[0][1].version, 2);
    assert.match(p2Inbox[0][1].body, /Izin/);
    assert.equal(inboxEntries(harness.db, 'p1').length, 1);
  } finally {
    await harness.close();
  }
});

test('SRS-21 cloud dispatch: schedule-changed, schedule-cancelled, and class-cancelled enforce aslabScopes and tombstone exemption', async () => {
  const harness = await startHarness();
  try {
    // Out-of-scope Aslab is rejected.
    const forbidden = await dispatch(harness.baseUrl, 'tok-aslab-other', {
      kind: 'schedule-changed',
      scheduleId: 'sched-1',
      previous: {
        title: 'Pertemuan Lama',
        startAtMs: 1_764_310_000_000,
        endAtMs: 1_764_317_200_000,
        location: 'Lab Lama (Edited)',
      },
    });
    assert.equal(forbidden.status, 403);

    // Scoped Aslab notifies all class members (p1, p2, asprak-1) on meaningful change.
    const changed = await dispatch(harness.baseUrl, 'tok-aslab-1', {
      kind: 'schedule-changed',
      scheduleId: 'sched-1',
      previous: {
        title: 'Pertemuan Lama',
        startAtMs: 1_764_310_000_000,
        endAtMs: 1_764_317_200_000,
        location: 'Lab Lama (Edited)',
      },
    });
    assert.equal(changed.status, 200);
    assert.equal((await changed.json()).written, 3);
    assert.equal(inboxEntries(harness.db, 'p1')[0][1].type, 'schedule-changed');
    assert.equal(inboxEntries(harness.db, 'asprak-1')[0][1].type, 'schedule-changed');

    // No-op schedule-changed writes nothing.
    const noop = await dispatch(harness.baseUrl, 'tok-aslab-1', {
      kind: 'schedule-changed',
      scheduleId: 'sched-1',
      previous: {
        title: 'Pertemuan 3',
        startAtMs: 1_764_310_000_000,
        endAtMs: 1_764_317_200_000,
        location: 'Lab Lama (Edited)',
      },
    });
    assert.equal(noop.status, 200);
    assert.equal((await noop.json()).skipped, 'no-change');

    // Archived schedule cancellation is tombstone-exempt and notifies members.
    harness.db.write('schedules/sched-1', {
      ...harness.db.read('schedules/sched-1'),
      archivedAt: FakeTimestamp.fromMillis(1_764_300_080_000),
    });
    const schedCancel = await dispatch(harness.baseUrl, 'tok-aslab-1', {
      kind: 'schedule-cancelled',
      scheduleId: 'sched-1',
    });
    assert.equal(schedCancel.status, 200);
    assert.equal((await schedCancel.json()).written, 3);
    assert.ok(inboxEntries(harness.db, 'p1').some(([, item]) => item.type === 'schedule-cancelled'));

    // Class cancellation is also tombstone-exempt.
    harness.db.write('classes/cls-1', {
      ...harness.db.read('classes/cls-1'),
      archivedAt: FakeTimestamp.fromMillis(1_764_300_090_000),
    });
    const classCancel = await dispatch(harness.baseUrl, 'tok-aslab-1', {
      kind: 'class-cancelled',
      classId: 'cls-1',
    });
    assert.equal(classCancel.status, 200);
    assert.equal((await classCancel.json()).written, 3);
    assert.ok(inboxEntries(harness.db, 'p2').some(([, item]) => item.type === 'class-cancelled'));
  } finally {
    await harness.close();
  }
});

test('SRS-21/22 security & bill-created: blocks unauthenticated, unauthorized, and spoofed states; dedups bill:billId', async () => {
  const harness = await startHarness({
    seed: {
      'bills/ses-1_p1': {
        billId: 'ses-1_p1',
        studentUid: 'p1',
        classId: 'cls-1',
        sessionId: 'ses-1',
        scheduleId: 'sched-1',
        amountIdr: 15000,
        status: 'unpaid',
        archiveLabel: 'Pertemuan 3',
      },
    },
  });

  try {
    // 401 without token
    assert.equal(
      (await dispatch(harness.baseUrl, null, { kind: 'session-opened', sessionId: 'ses-1' })).status,
      401,
    );
    // 403 assistant not assigned to class
    assert.equal(
      (await dispatch(harness.baseUrl, 'tok-asprak-other', { kind: 'session-opened', sessionId: 'ses-1' })).status,
      403,
    );
    // 409 spoofed closed state while Firestore session is still open
    assert.equal(
      (await dispatch(harness.baseUrl, 'tok-asprak-1', { kind: 'session-closed', sessionId: 'ses-1' })).status,
      409,
    );
    // 403 other student trying to dispatch p1's bill
    assert.equal(
      (await dispatch(harness.baseUrl, 'tok-p2', { kind: 'bill-created', billId: 'ses-1_p1' })).status,
      403,
    );

    // Owner triggers bill-created -> exact `bill:${billId}` dedup key matching Cloud Functions.
    const billRes = await dispatch(harness.baseUrl, 'tok-p1', {
      kind: 'bill-created',
      billId: 'ses-1_p1',
    });
    assert.equal(billRes.status, 200);
    assert.equal((await billRes.json()).written, 1);
    const p1Inbox = inboxEntries(harness.db, 'p1');
    assert.equal(p1Inbox.length, 1);
    assert.equal(p1Inbox[0][0], notificationInboxId('bill:ses-1_p1', 'p1'));
    assert.equal(p1Inbox[0][1].type, 'bill-created');
    assert.equal(p1Inbox[0][1].path, '/tagihan/ses-1_p1');

    // Direct attendance-api notifier dedups against the same inbox record.
    const directNotifier = createBillCreatedNotifier({
      db: harness.db,
      FieldValue: FakeFieldValue,
      pushSender: null,
    });
    assert.equal(await directNotifier(harness.db.read('bills/ses-1_p1'), 'ses-1_p1'), 'exists');
    assert.equal(inboxEntries(harness.db, 'p1').length, 1);
  } finally {
    await harness.close();
  }
});

test('SRS-21/22 Expo Push: updates delivery accepted/failed, prunes DeviceNotRegistered tokens, and honors disabled switch', async () => {
  const sent = [];
  const harness = await startHarness({
    seed: {
      'userPushTokens/ExponentPushToken[ok-1]': { uid: 'p1' },
      'userPushTokens/ExponentPushToken[stale-1]': { uid: 'p1' },
    },
    pushSender: async (payload) => {
      sent.push(payload);
      if (payload.token === 'ExponentPushToken[stale-1]') {
        return { status: 'error', details: { error: 'DeviceNotRegistered' } };
      }
      return { status: 'ok', id: 'ticket-123' };
    },
  });

  try {
    const res = await dispatch(harness.baseUrl, 'tok-asprak-1', {
      kind: 'session-opened',
      sessionId: 'ses-1',
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.written, 1);
    assert.equal(body.pushed, 1);
    assert.equal(sent.length, 2);
    assert.equal(inboxEntries(harness.db, 'p1')[0][1].delivery, 'accepted');
    // Stale token automatically pruned; healthy token retained.
    assert.equal(harness.db.read('userPushTokens/ExponentPushToken[stale-1]'), undefined);
    assert.ok(harness.db.read('userPushTokens/ExponentPushToken[ok-1]'));

    // SRS-22 payment inbox writer also sends Expo Push safely even when push fails.
    const failingWriter = createPaymentInboxWriter({
      db: harness.db,
      FieldValue: FakeFieldValue,
      pushSender: async () => {
        throw new Error('expo-network-down');
      },
      logger: { warn: () => {} },
    });
    const payOutcome = await failingWriter({
      uid: 'p1',
      type: 'payment-status',
      title: 'Pembayaran denda terverifikasi',
      body: 'Lunas',
      path: '/tagihan/b-push',
      billId: 'b-push',
      targetId: 'ORD-PUSH-1',
      dedupKey: 'pay:b-push:ORD-PUSH-1:paid',
    });
    assert.equal(payOutcome, 'written');
    const payDoc = harness.db.read(
      `users/p1/notifications/${notificationInboxId('pay:b-push:ORD-PUSH-1:paid', 'p1')}`,
    );
    assert.equal(payDoc.delivery, 'failed');
  } finally {
    await harness.close();
  }

  // Disabled switch returns skipped without touching Firestore.
  const disabledHarness = await startHarness({ notificationsDispatchEnabled: false });
  try {
    const res = await dispatch(disabledHarness.baseUrl, 'tok-asprak-1', {
      kind: 'session-opened',
      sessionId: 'ses-1',
    });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).skipped, 'disabled');
    assert.equal(inboxEntries(disabledHarness.db, 'p1').length, 0);
  } finally {
    await disabledHarness.close();
  }
});
