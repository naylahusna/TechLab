import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAslabDashboardMetrics,
  getWibPeriodBounds,
  labStatusChip,
  resolveActivityLocation,
  sessionStatusChip,
  WIB_OFFSET_MS,
} from '../src/features/dashboard/metrics';
import { parseBillDocument } from '../src/features/payment/types';

function wibMs(year: number, month1Based: number, day: number, hour = 0, minute = 0, second = 0) {
  return Date.UTC(year, month1Based - 1, day, hour, minute, second, 0) - WIB_OFFSET_MS;
}

test('SRS-20: WIB period bounds compute day, Monday-start week, and month boundaries consistently across UTC/WIB rollover', () => {
  // 2026-11-28 00:30:00 WIB is still 2026-11-27 17:30:00 UTC!
  const nowMs = wibMs(2026, 11, 28, 0, 30, 0);

  const day = getWibPeriodBounds('day', nowMs);
  assert.equal(day.startMs, wibMs(2026, 11, 28, 0, 0, 0));
  assert.equal(day.endMs, wibMs(2026, 11, 29, 0, 0, 0));

  // 2026-11-28 is Saturday; Monday of that week is 2026-11-23 WIB.
  const week = getWibPeriodBounds('week', nowMs);
  assert.equal(week.startMs, wibMs(2026, 11, 23, 0, 0, 0));
  assert.equal(week.endMs, wibMs(2026, 11, 30, 0, 0, 0));

  const month = getWibPeriodBounds('month', nowMs);
  assert.equal(month.startMs, wibMs(2026, 11, 1, 0, 0, 0));
  assert.equal(month.endMs, wibMs(2026, 12, 1, 0, 0, 0));
});

test('SRS-20: aggregates scoped labs, separates unique practitioners vs enrollments, filters WIB revenue, and excludes out-of-scope or unverified bills', () => {
  const nowMs = wibMs(2026, 11, 28, 10, 0, 0);

  const labs = [
    { id: 'lab-a', name: 'Lab Komputer A', building: 'Gedung E' },
    { id: 'lab-b', name: 'Lab Jaringan B', building: 'Gedung E' },
    { id: 'lab-out', name: 'Lab Fisika Luar Scope', building: 'Gedung F' },
    { id: 'lab-archived', name: 'Lab Lama', archivedAt: wibMs(2026, 10, 1) },
  ];
  const courseSettings = [
    { courseName: 'PPK', labIds: ['lab-a', 'lab-b'] },
    { courseName: 'Fisika', labIds: ['lab-out'] },
  ];
  const classes = [
    { id: 'cls-1', className: 'PPK A', courseName: 'PPK', studentIds: ['u1', 'u2'] },
    // u1 is enrolled in two classes -> uniquePractitioners = 3 (u1, u2, u3), totalEnrollments = 4
    { id: 'cls-2', className: 'PPK B', courseName: 'PPK', studentIds: ['u1', 'u3'] },
    // Out-of-scope course
    { id: 'cls-out', className: 'Fisika A', courseName: 'Fisika', studentIds: ['u4', 'u5'] },
  ];
  const schedules = [
    {
      id: 'sch-now',
      classId: 'cls-1',
      title: 'Modul 1 Berlangsung',
      location: 'Lab Komputer A',
      labId: 'lab-a',
      startAt: wibMs(2026, 11, 28, 9, 0, 0),
      endAt: wibMs(2026, 11, 28, 11, 0, 0),
    },
    {
      id: 'sch-next',
      classId: 'cls-2',
      title: 'Modul 2 Berikutnya',
      location: 'Lab Jaringan B',
      labId: 'lab-b',
      startAt: wibMs(2026, 11, 28, 13, 0, 0),
      endAt: wibMs(2026, 11, 28, 15, 0, 0),
    },
    {
      id: 'sch-archived',
      classId: 'cls-1',
      title: 'Jadwal Dihapus',
      location: 'Lab Komputer A',
      labId: 'lab-a',
      startAt: wibMs(2026, 11, 28, 9, 30, 0),
      endAt: wibMs(2026, 11, 28, 10, 30, 0),
      archivedAt: wibMs(2026, 11, 27, 12, 0, 0),
    },
    {
      id: 'sch-out',
      classId: 'cls-out',
      title: 'Fisika Berlangsung',
      location: 'Lab Fisika Luar Scope',
      labId: 'lab-out',
      startAt: wibMs(2026, 11, 28, 9, 0, 0),
      endAt: wibMs(2026, 11, 28, 11, 0, 0),
    },
  ];
  const sessions = [
    { id: 'ses-now', scheduleId: 'sch-now', classId: 'cls-1', status: 'open' as const },
    { id: 'ses-next', scheduleId: 'sch-next', classId: 'cls-2', status: 'scheduled' as const },
  ];

  const bills = [
    // Verified paid TODAY (within day/week/month) in PPK scope
    parseBillDocument('bill-today', {
      studentUid: 'u1',
      scheduleId: 'sch-now',
      courseId: 'PPK',
      labId: 'lab-a',
      amountIdr: 15000,
      paidAmountIdr: 15000,
      status: 'paid',
      paidAt: new Date(wibMs(2026, 11, 28, 9, 15, 0)),
      archiveLabel: 'Modul 1 Berlangsung',
    }),
    // Verified paid EARLIER THIS WEEK (Wednesday 25 Nov WIB) in PPK scope
    parseBillDocument('bill-week', {
      studentUid: 'u2',
      courseId: 'PPK',
      labId: 'lab-b',
      amountIdr: 15000,
      paidAmountIdr: 15000,
      status: 'paid',
      paidAt: new Date(wibMs(2026, 11, 25, 14, 0, 0)),
    }),
    // Verified paid EARLIER THIS MONTH (10 Nov WIB) in PPK scope
    parseBillDocument('bill-month', {
      studentUid: 'u3',
      courseId: 'PPK',
      labId: 'lab-a',
      amountIdr: 20000,
      paidAmountIdr: 20000,
      status: 'paid',
      paidAt: new Date(wibMs(2026, 11, 10, 8, 30, 0)),
    }),
    // Pending & failed bills in scope -> MUST NOT count as verified revenue!
    parseBillDocument('bill-pending', {
      studentUid: 'u2',
      courseId: 'PPK',
      labId: 'lab-a',
      amountIdr: 15000,
      status: 'pending',
    }),
    parseBillDocument('bill-failed', {
      studentUid: 'u3',
      courseId: 'PPK',
      labId: 'lab-a',
      amountIdr: 15000,
      status: 'failed',
    }),
    // Paid bill OUTSIDE Aslab scope (Fisika) -> MUST NOT count!
    parseBillDocument('bill-other-course', {
      studentUid: 'u4',
      courseId: 'Fisika',
      labId: 'lab-out',
      amountIdr: 50000,
      paidAmountIdr: 50000,
      status: 'paid',
      paidAt: new Date(wibMs(2026, 11, 28, 9, 20, 0)),
    }),
  ];

  const dayMetrics = buildAslabDashboardMetrics({
    scopedCourseNames: ['PPK'],
    labs,
    courseSettings,
    classes,
    schedules,
    sessions,
    bills,
    period: 'day',
    nowMs,
  });

  assert.equal(dayMetrics.totalLabs, 2);
  assert.equal(dayMetrics.uniquePractitioners, 3);
  assert.equal(dayMetrics.totalEnrollments, 4);
  assert.equal(dayMetrics.ongoingLabsCount, 1);
  assert.equal(dayMetrics.labSummaries[0].labId, 'lab-a');
  assert.equal(dayMetrics.labSummaries[0].status, 'ongoing');
  assert.equal(dayMetrics.labSummaries[1].labId, 'lab-b');
  assert.equal(dayMetrics.labSummaries[1].status, 'upcoming');
  assert.equal(dayMetrics.periodActivities.length, 2); // excludes archived and Fisika
  assert.equal(dayMetrics.verifiedRevenueIdr, 15000);
  assert.equal(dayMetrics.verifiedPaidCount, 1);
  assert.equal(dayMetrics.pendingBillsCount, 1);

  const weekMetrics = buildAslabDashboardMetrics({
    scopedCourseNames: ['PPK'],
    labs,
    courseSettings,
    classes,
    schedules,
    sessions,
    bills,
    period: 'week',
    nowMs,
  });
  assert.equal(weekMetrics.verifiedRevenueIdr, 30000);
  assert.equal(weekMetrics.verifiedPaidCount, 2);

  const monthMetrics = buildAslabDashboardMetrics({
    scopedCourseNames: ['PPK'],
    labs,
    courseSettings,
    classes,
    schedules,
    sessions,
    bills,
    period: 'month',
    nowMs,
  });
  assert.equal(monthMetrics.verifiedRevenueIdr, 50000);
  assert.equal(monthMetrics.verifiedPaidCount, 3);
});

test('SRS-20 / C04: opened sessions use the frozen locationSnapshot instead of the edited master schedule', () => {
  const schedule = { location: 'Lab Jaringan B', labId: 'lab-b' };
  const snapshot = { labId: 'lab-a', name: 'Lab Komputer A' };

  assert.deepEqual(resolveActivityLocation(schedule, { status: 'open', locationSnapshot: snapshot }), {
    location: 'Lab Komputer A',
    labId: 'lab-a',
  });
  assert.deepEqual(resolveActivityLocation(schedule, { status: 'closed', locationSnapshot: snapshot }), {
    location: 'Lab Komputer A',
    labId: 'lab-a',
  });
  // Not yet opened: master schedule stays authoritative, even if a stale snapshot exists.
  assert.deepEqual(resolveActivityLocation(schedule, { status: 'scheduled', locationSnapshot: snapshot }), {
    location: 'Lab Jaringan B',
    labId: 'lab-b',
  });
  // Legacy session opened before SRS-11 (no snapshot) falls back to master schedule.
  assert.deepEqual(resolveActivityLocation(schedule, { status: 'open', locationSnapshot: null }), {
    location: 'Lab Jaringan B',
    labId: 'lab-b',
  });
  assert.deepEqual(resolveActivityLocation({ location: 'Lab Tanpa ID' }, null), {
    location: 'Lab Tanpa ID',
    labId: null,
  });

  const nowMs = wibMs(2026, 11, 28, 10, 0, 0);
  const labs = [
    { id: 'lab-a', name: 'Lab Komputer A', building: 'Gedung E' },
    { id: 'lab-b', name: 'Lab Jaringan B', building: 'Gedung E' },
  ];
  const classes = [{ id: 'cls-1', className: 'PPK A', courseName: 'PPK', studentIds: ['u1'] }];
  const schedules = [
    {
      // Master schedule was edited to lab-b AFTER the session opened in lab-a.
      id: 'sch-open',
      classId: 'cls-1',
      title: 'Modul 3 Berlangsung',
      location: 'Lab Jaringan B',
      labId: 'lab-b',
      startAt: wibMs(2026, 11, 28, 9, 0, 0),
      endAt: wibMs(2026, 11, 28, 11, 0, 0),
    },
    {
      id: 'sch-closed',
      classId: 'cls-1',
      title: 'Modul 2 Selesai',
      location: 'Lab Jaringan B',
      labId: 'lab-b',
      startAt: wibMs(2026, 11, 28, 7, 0, 0),
      endAt: wibMs(2026, 11, 28, 8, 30, 0),
    },
  ];
  const sessions = [
    {
      id: 'ses-open',
      scheduleId: 'sch-open',
      classId: 'cls-1',
      status: 'open' as const,
      locationSnapshot: { labId: 'lab-a', name: 'Lab Komputer A' },
    },
    {
      id: 'ses-closed',
      scheduleId: 'sch-closed',
      classId: 'cls-1',
      status: 'closed' as const,
      locationSnapshot: { labId: 'lab-a', name: 'Lab Komputer A (nama lama)' },
    },
  ];

  const metrics = buildAslabDashboardMetrics({
    scopedCourseNames: ['PPK'],
    labs,
    courseSettings: [{ courseName: 'PPK', labIds: ['lab-a', 'lab-b'] }],
    classes,
    schedules,
    sessions,
    bills: [],
    period: 'day',
    nowMs,
  });

  const labA = metrics.labSummaries.find((lab) => lab.labId === 'lab-a');
  const labB = metrics.labSummaries.find((lab) => lab.labId === 'lab-b');
  assert.equal(labA?.status, 'ongoing');
  assert.equal(labA?.ongoing?.scheduleId, 'sch-open');
  assert.equal(labB?.status, 'idle');
  assert.equal(metrics.ongoingLabsCount, 1);

  const openActivity = metrics.periodActivities.find((item) => item.scheduleId === 'sch-open');
  const closedActivity = metrics.periodActivities.find((item) => item.scheduleId === 'sch-closed');
  assert.equal(openActivity?.labId, 'lab-a');
  assert.equal(openActivity?.location, 'Lab Komputer A');
  assert.equal(closedActivity?.labId, 'lab-a');
  assert.equal(closedActivity?.location, 'Lab Komputer A (nama lama)');
});

test('SRS-20 / SRS-08: lab and session statuses map to shared StatusChip labels and tones', () => {
  assert.deepEqual(labStatusChip('ongoing'), { label: 'Berlangsung', tone: 'success' });
  assert.deepEqual(labStatusChip('upcoming'), { label: 'Berikutnya', tone: 'info' });
  assert.deepEqual(labStatusChip('idle'), { label: 'Kosong', tone: 'neutral' });

  assert.deepEqual(sessionStatusChip('open'), { label: 'Dibuka', tone: 'success' });
  assert.deepEqual(sessionStatusChip('scheduled'), { label: 'Terjadwal', tone: 'info' });
  assert.deepEqual(sessionStatusChip('closed'), { label: 'Selesai', tone: 'neutral' });
  assert.deepEqual(sessionStatusChip('cancelled'), { label: 'Dibatalkan', tone: 'danger' });
});

test('SRS-20 / C01 / SRS-15: matches bills tagged with courseLabKey(courseName) ("course-...") and excludes out-of-scope keys', () => {
  const nowMs = wibMs(2026, 12, 1, 11, 0, 0);
  const bills = [
    parseBillDocument('bill-keyed-in-scope', {
      studentUid: 'u1',
      courseId: 'course-Pengembangan Platform Khusus',
      labId: 'lab-informatika-b',
      amountIdr: 20000,
      paidAmountIdr: 20000,
      status: 'paid',
      paidAt: new Date(wibMs(2026, 12, 1, 9, 0, 0)),
      archiveLabel: 'Modul 4 · PPK',
    }),
    parseBillDocument('bill-keyed-encoded', {
      studentUid: 'u2',
      courseId: 'course-AI%2FML 100%25',
      labId: 'lab-informatika-d',
      amountIdr: 15000,
      paidAmountIdr: 15000,
      status: 'paid',
      paidAt: new Date(wibMs(2026, 12, 1, 10, 0, 0)),
      archiveLabel: 'Modul Encoded',
    }),
    parseBillDocument('bill-keyed-out-of-scope', {
      studentUid: 'u3',
      courseId: 'course-Fisika Dasar',
      labId: 'lab-fisika',
      amountIdr: 99000,
      paidAmountIdr: 99000,
      status: 'paid',
      paidAt: new Date(wibMs(2026, 12, 1, 9, 30, 0)),
      archiveLabel: 'Modul Fisika',
    }),
  ];

  const metrics = buildAslabDashboardMetrics({
    scopedCourseNames: ['Pengembangan Platform Khusus', 'AI/ML 100%'],
    labs: [{ id: 'lab-informatika-b', name: 'Lab Informatika B' }],
    courseSettings: [{ courseName: 'Pengembangan Platform Khusus', labIds: ['lab-informatika-b'] }],
    classes: [],
    schedules: [],
    sessions: [],
    bills,
    period: 'day',
    nowMs,
  });

  assert.equal(metrics.verifiedPaidCount, 2);
  assert.equal(metrics.verifiedRevenueIdr, 35000);
  assert.deepEqual(
    metrics.verifiedTransactions.map((t) => ({ id: t.billId, course: t.courseName })),
    [
      { id: 'bill-keyed-encoded', course: 'AI/ML 100%' },
      { id: 'bill-keyed-in-scope', course: 'Pengembangan Platform Khusus' },
    ],
  );
});
