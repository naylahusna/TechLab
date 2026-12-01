import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sessionOpened,
  sessionClosed,
  scheduleChanged,
  scheduleCancelled,
  sessionCancelled,
  classCancelled,
  manualAttendanceRecorded,
  attendanceOverrideChanged,
  permissionDecided,
  billCreated,
  billPaid,
  paymentStatusChanged,
  paymentNotificationKey,
  isTombstoned,
} from './events.mjs';
import { sendPush } from './delivery.mjs';
const klass = { courseName: 'PPK', className: 'A', studentIds: ['p1', 'p2'], assistantIds: ['a1'] };
test('permission approval/rejection targets the owner and includes human decision, never AI updates', () => {
  const pending = { status: 'pending', userId: 'p1', className: 'A', sessionTitle: 'UI' };
  const approved = permissionDecided(pending, { ...pending, status: 'approved' }, 'permission1');
  assert.deepEqual(approved.recipients, ['p1']);
  assert.match(approved.body, /disetujui/);
  assert.equal(approved.path, '/izin/permission1');
  const rejected = permissionDecided(
    pending,
    { ...pending, status: 'rejected', decisionReason: 'Dokumen belum lengkap' },
    'permission1',
  );
  assert.match(rejected.body, /ditolak.*Dokumen belum lengkap/);
  assert.equal(
    permissionDecided(pending, { ...pending, aiStatus: 'completed' }, 'permission1'),
    null,
  );
  assert.equal(
    permissionDecided(
      { ...pending, status: 'approved' },
      { ...pending, status: 'approved' },
      'permission1',
    ),
    null,
  );
});
test('manual attendance notifications preserve source, action ID and version', () => {
  const after = {
    userId: 'p1', sessionId: 's1', classId: 'c1', status: 'present',
    source: 'assistant-manual', actionId: 'change-1', version: 3,
    reason: 'Dikonfirmasi langsung oleh asisten.',
  };
  const event = attendanceOverrideChanged(null, after, 's1_p1');
  assert.deepEqual(event.recipients, ['p1']);
  assert.equal(event.source, 'assistant-manual');
  assert.equal(event.actionId, 'change-1');
  assert.equal(event.version, 3);
  assert.match(event.body, /Hadir.*Dikonfirmasi langsung/);
  assert.equal(attendanceOverrideChanged(after, after, 's1_p1'), null);
});
test('schedule notifications include only affected class members and meaningful changes', () => {
  const before = {
    classId: 'a',
    title: 'UI',
    location: 'Lab A',
    startAt: new Date('2026-11-23T01:00:00Z'),
    endAt: new Date('2026-11-23T03:00:00Z'),
  };
  assert.equal(scheduleChanged(before, { ...before, updatedAt: new Date() }, klass, 's1'), null);
  const event = scheduleChanged(
    before,
    { ...before, title: 'Firebase', location: 'Lab B', startAt: new Date('2026-11-24T01:00:00Z') },
    klass,
    's1',
  );
  assert.deepEqual(event.recipients, ['p1', 'p2', 'a1']);
  assert.match(event.body, /Firebase.*Judul.*Waktu.*Lab B/);
  // E06: archiving is reported by scheduleCancelled, never as a generic "changed" notice.
  assert.equal(scheduleChanged(before, { ...before, archivedAt: new Date() }, klass, 's1'), null);
  const cancelled = sessionCancelled(
    { status: 'scheduled' },
    { status: 'cancelled', classId: 'a' },
    klass,
    before,
    's1',
  );
  assert.equal(cancelled.type, 'session-cancelled');
  assert.equal(
    sessionCancelled({ status: 'cancelled' }, { status: 'cancelled' }, klass, before, 's1'),
    null,
  );
});
test('opening targets only class/session intersection and ignores unrelated updates', () => {
  const after = { status: 'open', studentIds: ['p1', 'outsider'], classId: 'a' };
  const event = sessionOpened(
    { status: 'scheduled' },
    after,
    klass,
    { title: 'UI', location: 'Lab A' },
    's1',
  );
  assert.deepEqual(event.recipients, ['p1']);
  assert.match(event.body, /PPK.*A.*UI.*Lab A/);
  assert.equal(event.path, '/sesi/s1');
  assert.equal(sessionOpened(after, after, klass, {}, 's1'), null);
  assert.equal(sessionOpened(null, after, klass, {}, 's1'), null);
});
test('push request has channel and ownership; failure is explicit', async () => {
  await sendPush(
    { uid: 'p1', token: 'ExpoPushToken[abc]', path: '/sesi/s1', title: 'Open', body: 'Lab A' },
    async (url, init) => {
      const payload = JSON.parse(init.body);
      assert.equal(payload.data.ownerId, 'p1');
      assert.equal(payload.channelId, 'practicum');
      return { ok: true, json: async () => ({ data: { status: 'ok', id: 'ticket1' } }) };
    },
  );
  await assert.rejects(
    sendPush({}, async () => ({ ok: false })),
    /push-unavailable/,
  );
});

test('C06: tombstone helper accepts Stage 2 field variants and silences activity events', () => {
  assert.equal(isTombstoned(null), false);
  assert.equal(isTombstoned({}), false);
  assert.equal(isTombstoned({ deletedAt: new Date() }), true);
  assert.equal(isTombstoned({ tombstone: true }), true);
  assert.equal(isTombstoned({ isDeleted: true }), true);
  assert.equal(isTombstoned({ deletedAt: null, tombstone: false }), false);

  const deletedSchedule = { title: 'UI', location: 'Lab A', deletedAt: new Date() };
  const opened = { status: 'open', studentIds: ['p1'], classId: 'a' };
  assert.equal(sessionOpened({ status: 'scheduled' }, opened, klass, deletedSchedule, 's1'), null);
  assert.equal(
    sessionCancelled({ status: 'open' }, { status: 'cancelled', classId: 'a' }, klass, deletedSchedule, 's1'),
    null,
  );
  const base = { classId: 'a', title: 'UI', location: 'Lab A', startAt: new Date(), endAt: new Date() };
  assert.equal(
    scheduleChanged({ ...base, tombstone: true }, { ...base, tombstone: true, title: 'Baru' }, klass, 's1'),
    null,
  );
});

test('C04: session notices use the frozen locationSnapshot over the edited schedule location', () => {
  const event = sessionOpened(
    { status: 'scheduled' },
    { status: 'open', studentIds: ['p1'], classId: 'a', locationSnapshot: { name: 'Lab Lama' } },
    klass,
    { title: 'UI', location: 'Lab Baru' },
    's1',
  );
  assert.match(event.body, /Lab Lama/);
  assert.deepEqual(event.roles, ['praktikan']);
  assert.equal(event.sessionId, 's1');
});

test('E06: class cancellation, schedule cancellation/deletion, and single-session cancellation are distinct', () => {
  const activeClass = { ...klass, archivedAt: null };
  const classEvent = classCancelled(activeClass, { ...activeClass, archivedAt: new Date() }, 'a');
  assert.equal(classEvent.type, 'class-cancelled');
  assert.deepEqual(classEvent.recipients, ['p1', 'p2', 'a1']);
  assert.match(classEvent.body, /seluruh jadwal/);
  assert.equal(classCancelled(activeClass, { ...activeClass, tombstone: true }, 'a').type, 'class-cancelled');
  assert.equal(classCancelled(activeClass, { ...activeClass, className: 'B' }, 'a'), null);
  assert.equal(
    classCancelled({ ...activeClass, archivedAt: new Date() }, { ...activeClass, archivedAt: new Date() }, 'a'),
    null,
  );

  const schedule = {
    classId: 'a',
    title: 'UI',
    location: 'Lab A',
    startAt: new Date('2026-11-23T01:00:00Z'),
    endAt: new Date('2026-11-23T03:00:00Z'),
  };
  const archived = scheduleCancelled(schedule, { ...schedule, archivedAt: new Date() }, klass, 'sch1');
  assert.equal(archived.type, 'schedule-cancelled');
  assert.equal(archived.title, 'Jadwal praktikum dibatalkan');
  assert.equal(archived.scheduleId, 'sch1');
  assert.equal(archived.path, '/jadwal');
  const deleted = scheduleCancelled(schedule, { ...schedule, deletedAt: new Date() }, klass, 'sch1');
  assert.equal(deleted.title, 'Jadwal praktikum dihapus');
  assert.equal(scheduleCancelled(schedule, { ...schedule, title: 'Baru' }, klass, 'sch1'), null);
  assert.equal(
    scheduleCancelled({ ...schedule, archivedAt: new Date() }, { ...schedule, archivedAt: new Date() }, klass, 'sch1'),
    null,
  );
  assert.equal(
    scheduleCancelled(schedule, { ...schedule, archivedAt: new Date() }, { ...klass, archivedAt: new Date() }, 'sch1'),
    null,
  );

  const session = sessionCancelled({ status: 'open' }, { status: 'cancelled', classId: 'a' }, klass, schedule, 's1');
  assert.equal(session.type, 'session-cancelled');
  assert.match(session.body, /jadwal kelas lainnya tetap berlaku/);
});

test('E05: manual attendance notifies only the affected practitioner on a real status change', () => {
  const schedule = { id: 'sch1', title: 'UI', location: 'Lab A' };
  const override = { sessionId: 's1', classId: 'a', userId: 'p1', status: 'present' };
  const created = manualAttendanceRecorded(null, override, klass, schedule, 's1_p1');
  assert.deepEqual(created.recipients, ['p1']);
  assert.deepEqual(created.roles, ['praktikan']);
  assert.equal(created.type, 'manual-attendance');
  assert.equal(created.path, '/sesi/s1');
  assert.equal(created.targetId, 's1_p1');
  assert.match(created.body, /Hadir/);

  assert.match(
    manualAttendanceRecorded(override, { ...override, status: 'excused' }, klass, schedule, 's1_p1').body,
    /Izin/,
  );
  assert.equal(manualAttendanceRecorded(override, { ...override }, klass, schedule, 's1_p1'), null);
  assert.equal(
    manualAttendanceRecorded(override, { ...override, status: 'pending' }, klass, schedule, 's1_p1'),
    null,
  );
  assert.equal(
    manualAttendanceRecorded(null, { ...override, userId: 'outsider' }, klass, schedule, 's1_outsider'),
    null,
  );
  assert.equal(
    manualAttendanceRecorded(null, override, klass, { ...schedule, tombstone: true }, 's1_p1'),
    null,
  );
});

test('SRS-22: new unpaid fine bill notifies only its owner with a /tagihan deep link', () => {
  const bill = { studentUid: 'p1', amountIdr: 15000, status: 'unpaid', archiveLabel: 'UI · 23 Nov', sessionId: 's1' };
  const event = billCreated(bill, 'bill1');
  assert.deepEqual(event.recipients, ['p1']);
  assert.deepEqual(event.roles, ['praktikan']);
  assert.equal(event.type, 'bill-created');
  assert.equal(event.path, '/tagihan/bill1');
  assert.equal(event.billId, 'bill1');
  assert.match(event.body, /UI · 23 Nov.*Rp 15\.000/);
  assert.equal(billCreated({ ...bill, status: 'paid' }, 'bill1'), null);
  assert.equal(billCreated({ ...bill, amountIdr: 0 }, 'bill1'), null);
  assert.equal(billCreated({ ...bill, amountIdr: 1500.5 }, 'bill1'), null);
  assert.equal(billCreated({ ...bill, studentUid: undefined }, 'bill1'), null);
  assert.equal(billCreated({ ...bill, deletedAt: new Date() }, 'bill1'), null);
});

test('SRS-22: payment attempt transitions notify once per (bill, order, status) and respect D05', () => {
  const attempt = { billId: 'bill1', studentUid: 'p1', amountIdr: 15000, status: 'pending' };
  const paidBill = { studentUid: 'p1', status: 'paid', paidOrderId: 'order1' };
  const paid = paymentStatusChanged(attempt, { ...attempt, status: 'paid' }, paidBill, 'order1');
  assert.equal(paid.type, 'payment-status');
  assert.deepEqual(paid.recipients, ['p1']);
  assert.equal(paid.path, '/tagihan/bill1');
  assert.equal(paid.dedupKey, paymentNotificationKey('bill1', 'order1', 'paid'));
  assert.equal(paid.dedupKey, 'pay:bill1:order1:paid');
  assert.match(paid.body, /lunas/);

  // D05: settled after the schedule/bill was archived still informs the owner, with an archive note.
  const afterVoid = paymentStatusChanged(
    attempt,
    { ...attempt, status: 'paid' },
    { studentUid: 'p1', status: 'void', paidOrderId: 'order1' },
    'order1',
  );
  assert.match(afterVoid.body, /diarsipkan/);

  const unpaidBill = { studentUid: 'p1', status: 'unpaid', activeOrderId: null };
  for (const status of ['failed', 'expired', 'cancelled']) {
    const event = paymentStatusChanged(attempt, { ...attempt, status }, unpaidBill, 'order1');
    assert.equal(event.dedupKey, `pay:bill1:order1:${status}`);
    assert.match(event.body, /dapat dibayar ulang/);
  }

  // No notice: pending, replays, duplicates, secondary order, internal cancellations,
  // another active attempt, failure on a paid or archived bill, owner mismatch.
  assert.equal(paymentStatusChanged({ ...attempt, status: 'created' }, attempt, unpaidBill, 'order1'), null);
  assert.equal(
    paymentStatusChanged({ ...attempt, status: 'paid' }, { ...attempt, status: 'paid' }, paidBill, 'order1'),
    null,
  );
  assert.equal(
    paymentStatusChanged(attempt, { ...attempt, status: 'paid', duplicatePayment: true }, paidBill, 'order2'),
    null,
  );
  assert.equal(paymentStatusChanged(attempt, { ...attempt, status: 'paid' }, paidBill, 'order2'), null);
  assert.equal(
    paymentStatusChanged(
      attempt,
      { ...attempt, status: 'cancelled', gatewayStatus: 'bill-already-paid' },
      paidBill,
      'order1',
    ),
    null,
  );
  assert.equal(
    paymentStatusChanged(
      attempt,
      { ...attempt, status: 'expired' },
      { ...unpaidBill, status: 'pending', activeOrderId: 'order2' },
      'order1',
    ),
    null,
  );
  assert.equal(paymentStatusChanged(attempt, { ...attempt, status: 'failed' }, paidBill, 'order1'), null);
  assert.equal(
    paymentStatusChanged(attempt, { ...attempt, status: 'failed' }, { ...unpaidBill, status: 'void' }, 'order1'),
    null,
  );
  assert.equal(
    paymentStatusChanged(
      attempt,
      { ...attempt, status: 'paid' },
      { studentUid: 'someone-else', status: 'paid' },
      'order1',
    ),
    null,
  );

  // billPaid shares the same payment dedup key so it never duplicates paymentStatusChanged / server inbox writer.
  const paidNotice = billPaid(
    { studentUid: 'p1', status: 'unpaid', amountIdr: 15000 },
    { studentUid: 'p1', status: 'paid', amountIdr: 15000, paidOrderId: 'order1' },
    'bill1',
  );
  assert.equal(paidNotice.dedupKey, paymentNotificationKey('bill1', 'order1', 'paid'));

  // sessionClosed notifies only enrolled practitioners and ignores tombstoned schedules.
  const closed = sessionClosed(
    { status: 'open', studentIds: ['p1'], classId: 'a' },
    { status: 'closed', studentIds: ['p1'], classId: 'a' },
    klass,
    { title: 'UI', location: 'Lab A' },
    's1',
  );
  assert.equal(closed.type, 'session-closed');
  assert.deepEqual(closed.recipients, ['p1']);
  assert.equal(
    sessionClosed(
      { status: 'open', studentIds: ['p1'], classId: 'a' },
      { status: 'closed', studentIds: ['p1'], classId: 'a' },
      klass,
      { title: 'UI', location: 'Lab A', deletedAt: new Date() },
      's1',
    ),
    null,
  );
});
