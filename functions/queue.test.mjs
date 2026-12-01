import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { enqueue, deliver, checkReceipts, inboxId } from './delivery.mjs';

function database() {
  const records = new Map([['users/p1', { role: 'praktikan' }]]);
  const db = {
    doc(path) {
      return {
        path,
        get: async () => ({ exists: records.has(path), data: () => records.get(path) }),
        update: async (patch) => records.set(path, { ...records.get(path), ...patch }),
        delete: async () => records.delete(path),
      };
    },
    collection() {
      return { where: () => ({ get: async () => ({ empty: true, docs: [] }) }) };
    },
    async runTransaction(run) {
      return run({
        get: (ref) => ref.get(),
        create: (ref, data) => {
          assert.ok(!records.has(ref.path));
          records.set(ref.path, data);
        },
        update: (ref, data) => ref.update(data),
      });
    },
  };
  return { db, records };
}
test('event replay creates one private inbox record without a device; source session never mutated', async () => {
  const { db, records } = database();
  const event = {
    recipients: ['p1'],
    type: 'session-opened',
    title: 'Sesi dibuka',
    body: 'Lab A',
    path: '/sesi/a',
  };
  await enqueue(db, 'event1', event);
  await enqueue(db, 'event1', event);
  const inbox = [...records.entries()].filter(([path]) => path.includes('/notifications/'));
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0][1].delivery, 'no-device');
  assert.equal(
    [...records.keys()].some((path) => path.startsWith('sessions/')),
    false,
  );
});
test('deleted schedule suppresses late inbox events and queued push delivery', async () => {
  const { db, records } = database();
  records.set('schedules/s1', { archivedAt: new Date(), deletedAt: new Date() });
  await enqueue(db, 'late-event', {
    recipients: ['p1'], type: 'schedule-changed', title: 'Jadwal', body: 'Berubah',
    path: '/sesi/s1', scheduleId: 's1', sessionId: 's1',
  });
  assert.equal([...records.keys()].some((path) => path.includes('/notifications/')), false);

  records.set('users/p1/notifications/old', {});
  records.set('notificationDeliveries/old', {
    state: 'queued', uid: 'p1', token: 'old', inboxPath: 'users/p1/notifications/old', scheduleId: 's1',
  });
  await deliver(db, db.doc('notificationDeliveries/old'));
  assert.equal(records.get('notificationDeliveries/old').state, 'inactive');
});
test('logout token removal prevents a queued push from being sent', async () => {
  const { db, records } = database();
  records.set('notificationDeliveries/a', {
    state: 'queued',
    uid: 'p1',
    token: 'old',
    inboxPath: 'users/p1/notifications/a',
  });
  records.set('users/p1/notifications/a', {});
  await deliver(db, db.doc('notificationDeliveries/a'));
  assert.equal(records.get('notificationDeliveries/a').state, 'inactive');
});
test('network failure marks delivery failed and preserves source transaction and inbox', async () => {
  const { db, records } = database();
  records.set('userPushTokens/token', { uid: 'p1' });
  records.set('sessions/a', { status: 'open' });
  records.set('notificationDeliveries/a', {
    state: 'queued',
    uid: 'p1',
    token: 'token',
    inboxPath: 'users/p1/notifications/a',
  });
  records.set('users/p1/notifications/a', { body: 'Sesi dibuka' });
  await deliver(db, db.doc('notificationDeliveries/a'), async () => {
    throw new Error('network');
  });
  assert.equal(records.get('notificationDeliveries/a').state, 'failed');
  assert.equal(records.get('users/p1/notifications/a').delivery, 'failed');
  assert.equal(records.get('sessions/a').status, 'open');
});
test('accepted ticket is not called delivered; receipt rejection cleans up stale token', async () => {
  const { db, records } = database();
  records.set('userPushTokens/token', { uid: 'p1' });
  records.set('notificationDeliveries/a', {
    state: 'queued',
    uid: 'p1',
    token: 'token',
    inboxPath: 'users/p1/notifications/a',
  });
  records.set('users/p1/notifications/a', {});
  await deliver(db, db.doc('notificationDeliveries/a'), async () => ({
    status: 'ok',
    id: 'receipt1',
  }));
  assert.equal(records.get('notificationDeliveries/a').state, 'accepted');
  assert.equal(records.get('users/p1/notifications/a').delivery, 'accepted');
  records.get('notificationDeliveries/a').updatedAt = { toMillis: () => Date.now() - 20 * 60000 };
  db.collection = () => ({
    where: () => ({
      limit: () => ({
        get: async () => ({
          docs: [
            {
              ref: db.doc('notificationDeliveries/a'),
              data: () => records.get('notificationDeliveries/a'),
            },
          ],
        }),
      }),
    }),
  });
  const original = db.runTransaction;
  db.runTransaction = async (run) =>
    original((tx) => run({ ...tx, delete: (ref) => ref.delete() }));
  await checkReceipts(db, async () => ({
    ok: true,
    json: async () => ({
      data: { receipt1: { status: 'error', details: { error: 'DeviceNotRegistered' } } },
    }),
  }));
  assert.equal(records.has('userPushTokens/token'), false);
  assert.equal(records.get('notificationDeliveries/a').state, 'failed');
});
test('firestore.indexes.json declares COLLECTION_GROUP overrides for schedule cleanup notification queries', () => {
  const indexes = JSON.parse(
    readFileSync(new URL('../firestore.indexes.json', import.meta.url), 'utf8'),
  );
  const overrides = indexes.fieldOverrides ?? [];
  for (const fieldPath of ['scheduleId', 'path']) {
    const entry = overrides.find(
      (item) => item.collectionGroup === 'notifications' && item.fieldPath === fieldPath,
    );
    assert.ok(entry, `Missing notifications.${fieldPath} field override`);
    assert.ok(
      entry.indexes?.some(
        (idx) => idx.queryScope === 'COLLECTION_GROUP' && idx.order === 'ASCENDING',
      ),
      `Missing COLLECTION_GROUP ASCENDING index for notifications.${fieldPath}`,
    );
    assert.ok(
      entry.indexes?.some((idx) => idx.queryScope === 'COLLECTION' && idx.order === 'ASCENDING'),
      `Missing COLLECTION ASCENDING index for notifications.${fieldPath}`,
    );
  }
});

test('SRS-21/22: enqueue honors per-event roles, stores relation fields, and uses the shared dedup key', async () => {
  const { db, records } = database();
  records.set('users/a1', { role: 'asisten' });
  const event = {
    recipients: ['p1', 'a1'],
    roles: ['praktikan'],
    type: 'payment-status',
    title: 'Pembayaran denda terverifikasi',
    body: 'Lunas',
    path: '/tagihan/bill1',
    billId: 'bill1',
    targetId: 'order1',
    dedupKey: 'pay:bill1:order1:paid',
  };
  await enqueue(db, 'trigger-event-1', event);
  await enqueue(db, 'trigger-event-2-retry', event);
  const inbox = [...records.entries()].filter(([path]) => path.includes('/notifications/'));
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0][0], `users/p1/notifications/${inboxId('pay:bill1:order1:paid', 'p1')}`);
  assert.equal(inbox[0][1].billId, 'bill1');
  assert.equal(inbox[0][1].targetId, 'order1');
  assert.equal(inbox[0][1].type, 'payment-status');
  assert.equal('scheduleId' in inbox[0][1], false);
});

test('C06: enqueue re-reads the schedule and drops activity notices once it is tombstoned', async () => {
  const { db, records } = database();
  records.set('schedules/sch1', { title: 'UI', deletedAt: new Date() });
  const opened = {
    recipients: ['p1'],
    type: 'session-opened',
    title: 'Sesi dibuka',
    body: 'Lab A',
    path: '/sesi/s1',
    scheduleId: 'sch1',
  };
  await enqueue(db, 'event-open', opened);
  assert.equal([...records.keys()].some((path) => path.includes('/notifications/')), false);

  // The cancellation notice itself is exempt, so members still learn the schedule was deleted.
  await enqueue(db, 'event-cancel', { ...opened, type: 'schedule-cancelled', path: '/jadwal' });
  const inbox = [...records.entries()].filter(([path]) => path.includes('/notifications/'));
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0][1].scheduleId, 'sch1');
});
