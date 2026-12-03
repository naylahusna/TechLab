import assert from 'node:assert/strict';
import test from 'node:test';
import { Timestamp } from 'firebase/firestore';
import { attendanceId, participantId, sessionIdForSchedule } from '../src/features/practicum/ids';
import {
  findClassRoutineConflict,
  findRoutineScheduleConflict,
  findScheduleConflict,
} from '../src/features/practicum/schedule-conflict';
import {
  toAssistantRecapItems,
  toPractitionerHistoryItems,
  toPractitionerSessionDetail,
} from '../src/features/practicum/session-view';
import {
  formatDateDisplay,
  formatDateInput,
  formatDefaultScheduleLabel,
  getScheduleDuration,
  nextDateForWeekday,
  nextDefaultScheduleDate,
  weekdayForDate,
} from '../src/features/practicum/date-input';
import type {
  PracticumAttendance,
  PracticumAttendanceOverride,
  PracticumClass,
  PracticumPermission,
  PracticumSchedule,
  PracticumSession,
} from '../src/features/practicum/types';
import {
  getAvailableEndTimes,
  getAvailableStartTimes,
  getMinScheduleDate,
  validateClassInput,
  validateParticipantInput,
  validateScheduleInput,
  validateScheduleNotInPast,
  validateScheduleEndNotInPast,
  validateSessionOpenWindow,
} from '../src/features/practicum/validation';

test('practicum IDs are deterministic and safe for Firestore paths', () => {
  assert.equal(participantId('class-if-a', 'praktikan-01'), 'class-if-a_praktikan-01');
  assert.equal(attendanceId('schedule-a-1', 'praktikan-01'), 'schedule-a-1_praktikan-01');
  assert.equal(sessionIdForSchedule('schedule-a-1'), 'schedule-a-1');
});

test('class validation trims fields and rejects invalid assistant lists', () => {
  assert.deepEqual(
    validateClassInput({
      className: '  Informatika A ',
      courseName: ' Pemrograman Perangkat Bergerak ',
      assistantIds: [' asisten-01 '],
    }),
    {
      className: 'Informatika A',
      courseName: 'Pemrograman Perangkat Bergerak',
      assistantIds: ['asisten-01'],
    },
  );
  assert.deepEqual(
    validateClassInput({
      className: '  Informatika A-1 ',
      courseName: ' Basis Data ',
      labId: ' lab_if-a ',
    }),
    {
      className: 'Informatika A-1',
      courseName: 'Basis Data',
      assistantIds: undefined,
      labId: 'lab_if-a',
    },
  );
  assert.throws(() => validateClassInput({ className: '', courseName: 'X' }));
  assert.throws(() => validateClassInput({ className: 'X', courseName: 'Y', labId: '' }));
  assert.throws(() => validateClassInput({ className: 'X', courseName: 'Y', labId: '../bad' }));
  assert.throws(() => validateClassInput({ className: 'X', courseName: 'Y', assistantIds: [] }));
  assert.throws(() =>
    validateClassInput({
      className: 'X',
      courseName: 'Y',
      assistantIds: Array.from({ length: 21 }, (_, index) => `asisten-${index}`),
    }),
  );
});

test('participant validation rejects malformed user IDs and student numbers', () => {
  assert.deepEqual(
    validateParticipantInput({
      classId: 'class-if-a',
      userId: 'praktikan-01',
      studentName: ' Alya Putri ',
      studentNumber: ' 240101001 ',
    }),
    {
      classId: 'class-if-a',
      userId: 'praktikan-01',
      studentName: 'Alya Putri',
      studentNumber: '240101001',
    },
  );
  assert.throws(() =>
    validateParticipantInput({
      classId: 'class-if-a',
      userId: '',
      studentName: 'Alya Putri',
      studentNumber: '240101001',
    }),
  );
  assert.throws(() =>
    validateParticipantInput({
      classId: 'class-if-a',
      userId: 'praktikan-01',
      studentName: 'A',
      studentNumber: '240101001',
    }),
  );
  assert.throws(() =>
    validateParticipantInput({
      classId: 'class-if-a',
      userId: 'praktikan-01',
      studentName: 'Alya Putri',
      studentNumber: '240 101',
    }),
  );
});

test('schedule validation enforces a valid time range', () => {
  const startAt = new Date('2026-11-16T08:00:00+07:00');
  const endAt = new Date('2026-11-16T10:00:00+07:00');
  assert.deepEqual(
    validateScheduleInput({
      classId: 'class-if-a',
      title: ' Pertemuan 5 ',
      startAt,
      endAt,
      location: ' Lab Informatika B ',
    }),
    {
      classId: 'class-if-a',
      title: 'Pertemuan 5',
      startAt,
      endAt,
      location: 'Lab Informatika B',
    },
  );
  assert.throws(() =>
    validateScheduleInput({
      classId: 'class-if-a',
      title: 'Pertemuan 5',
      startAt: endAt,
      endAt: startAt,
      location: 'Lab',
    }),
  );
  assert.throws(() =>
    validateScheduleInput({
      classId: 'class-if-a',
      title: '',
      startAt,
      endAt,
      location: 'Lab',
    }),
  );
});

function at(iso: string): Timestamp {
  return Timestamp.fromDate(new Date(iso));
}

function recapFixture() {
  const classItem: PracticumClass = {
    id: 'class-1',
    className: 'Informatika A',
    courseName: 'Pemrograman Perangkat Bergerak',
    assistantIds: ['asisten-1'],
    studentIds: ['praktikan-1', 'praktikan-2'],
    memberIds: ['asisten-1', 'praktikan-1', 'praktikan-2'],
    createdAt: at('2026-11-01T00:00:00+07:00'),
    updatedAt: at('2026-11-01T00:00:00+07:00'),
    archivedAt: null,
  };
  const schedules: PracticumSchedule[] = [1, 2, 3].map((index) => ({
    id: `schedule-${index}`,
    classId: 'class-1',
    title: `Pertemuan ${index}`,
    startAt: at(`2026-11-${String(index * 7 + 9).padStart(2, '0')}T08:00:00+07:00`),
    endAt: at(`2026-11-${String(index * 7 + 9).padStart(2, '0')}T10:00:00+07:00`),
    location: 'Lab Informatika B',
    createdAt: at('2026-11-01T00:00:00+07:00'),
    updatedAt: at('2026-11-01T00:00:00+07:00'),
    archivedAt: null,
  }));
  const sessions: PracticumSession[] = [
    {
      id: 'schedule-1',
      scheduleId: 'schedule-1',
      classId: 'class-1',
      studentIds: ['praktikan-1', 'praktikan-2'],
      startAt: schedules[0].startAt,
      endAt: schedules[0].endAt,
      status: 'closed',
      openedAt: at('2026-11-16T08:00:00+07:00'),
      closedAt: at('2026-11-16T10:00:00+07:00'),
      cancelledAt: null,
      openedBy: 'asisten-1',
      closedBy: 'asisten-1',
      cancelledBy: null,
      createdBy: 'asisten-1',
      createdAt: at('2026-11-01T00:00:00+07:00'),
      updatedAt: at('2026-11-16T10:00:00+07:00'),
    },
    {
      id: 'schedule-2',
      scheduleId: 'schedule-2',
      classId: 'class-1',
      studentIds: ['praktikan-1', 'praktikan-2'],
      startAt: schedules[1].startAt,
      endAt: schedules[1].endAt,
      status: 'open',
      openedAt: at('2026-11-23T08:00:00+07:00'),
      closedAt: null,
      cancelledAt: null,
      openedBy: 'asisten-1',
      closedBy: null,
      cancelledBy: null,
      createdBy: 'asisten-1',
      createdAt: at('2026-11-01T00:00:00+07:00'),
      updatedAt: at('2026-11-23T08:00:00+07:00'),
    },
    {
      id: 'schedule-3',
      scheduleId: 'schedule-3',
      classId: 'class-1',
      studentIds: ['praktikan-1', 'praktikan-2'],
      startAt: schedules[2].startAt,
      endAt: schedules[2].endAt,
      status: 'scheduled',
      openedAt: null,
      closedAt: null,
      cancelledAt: null,
      openedBy: null,
      closedBy: null,
      cancelledBy: null,
      createdBy: 'asisten-1',
      createdAt: at('2026-11-01T00:00:00+07:00'),
      updatedAt: at('2026-11-01T00:00:00+07:00'),
    },
  ];
  const attendance: PracticumAttendance = {
    id: 'schedule-1_praktikan-1',
    sessionId: 'schedule-1',
    classId: 'class-1',
    userId: 'praktikan-1',
    status: 'present',
    recordedAt: at('2026-11-16T08:05:00+07:00'),
    latitude: -7.0482375,
    longitude: 110.440765625,
    accuracyMeters: 10,
    distanceMeters: 5,
    allowedRadiusMeters: 100,
    locationValidated: true,
    labName: 'Lab Informatika B',
  };
  const outsiderAttendance: PracticumAttendance = {
    ...attendance,
    id: 'schedule-1_praktikan-3',
    userId: 'praktikan-3',
  };
  return { classItem, schedules, sessions, attendance, outsiderAttendance };
}

test('assistant recap builds per-session summaries from Firestore records', () => {
  const { classItem, schedules, sessions, attendance, outsiderAttendance } = recapFixture();
  const items = toAssistantRecapItems([classItem], schedules, sessions, {
    'schedule-1': [attendance, outsiderAttendance],
  });

  assert.deepEqual(
    items.map((item) => item.session.id),
    ['schedule-1', 'schedule-2', 'schedule-3'],
  );
  assert.deepEqual(items[0].summary, { total: 2, present: 1, notPresent: 1 });
  assert.deepEqual(items[1].summary, { total: 2, present: 0, notPresent: 2 });
  assert.deepEqual(items[2].summary, { total: 2, present: 0, notPresent: 2 });
});

test('practitioner history shows past sessions and attended open sessions only', () => {
  const { classItem, schedules, sessions, attendance } = recapFixture();
  const history = toPractitionerHistoryItems(
    [classItem],
    schedules,
    sessions,
    { 'schedule-1': [attendance] },
    'praktikan-1',
  );

  assert.deepEqual(
    history.map((item) => item.sessionId),
    ['schedule-1'],
  );
  assert.equal(history[0].status, 'hadir');
  assert.ok(history[0].attendedAtLabel);
  assert.ok(history[0].attendedAtDateLabel);

  const attendedOpenSession = {
    ...attendance,
    id: 'schedule-2_praktikan-1',
    sessionId: 'schedule-2',
  };
  const withOpenSession = toPractitionerHistoryItems(
    [classItem],
    schedules,
    sessions,
    {
      'schedule-1': [attendance],
      'schedule-2': [attendedOpenSession],
    },
    'praktikan-1',
  );
  assert.deepEqual(
    withOpenSession.map((item) => item.sessionId),
    ['schedule-2', 'schedule-1'],
  );
  assert.equal(withOpenSession[0].status, 'hadir');

  const absentHistory = toPractitionerHistoryItems(
    [classItem],
    schedules,
    sessions,
    {},
    'praktikan-2',
  );
  assert.deepEqual(
    absentHistory.map((item) => item.sessionId),
    ['schedule-1'],
  );
  assert.equal(absentHistory[0].status, 'tidak-hadir');
});

test('personal attendance history reflects approved/pending permission without inventing presence', () => {
  const { classItem, schedules, sessions } = recapFixture();
  const classes = [classItem];
  const permission: PracticumPermission = {
    id: 'schedule-1_praktikan-1',
    sessionId: 'schedule-1',
    classId: 'class-1',
    userId: 'praktikan-1',
    reason: 'Sedang sakit dan perlu beristirahat.',
    status: 'approved',
    decidedBy: 'asisten-1',
    decidedAt: at('2026-11-16T08:00:00+07:00'),
    createdAt: at('2026-11-15T08:00:00+07:00'),
    updatedAt: at('2026-11-16T08:00:00+07:00'),
    aiStatus: 'unavailable',
    aiCategory: null,
    aiConfidence: null,
  };
  const status = (permissions: PracticumPermission[]) =>
    toPractitionerHistoryItems(classes, schedules, sessions, {}, 'praktikan-1', permissions).find(
      (item) => item.sessionId === 'schedule-1',
    )!;
  assert.equal(status([permission]).status, 'izin');
  assert.equal(status([permission]).attendedAtLabel, null);
  assert.equal(status([{ ...permission, status: 'pending' }]).status, 'izin-menunggu');
  assert.equal(status([{ ...permission, status: 'rejected' }]).status, 'tidak-hadir');
  assert.equal(status([{ ...permission, userId: 'someone-else' }]).status, 'tidak-hadir');
});

test('practitioner detail and history stay consistent when attendance is manually overridden', () => {
  const { classItem, schedules, sessions, attendance } = recapFixture();
  const lateAttendance: PracticumAttendance = {
    ...attendance,
    isLate: true,
  };
  const makeOverride = (
    status: PracticumAttendanceOverride['status'],
    sessionId = 'schedule-1',
  ): PracticumAttendanceOverride => ({
    id: `${sessionId}_praktikan-1`,
    sessionId,
    classId: 'class-1',
    userId: 'praktikan-1',
    status,
    updatedBy: 'asisten-1',
    createdAt: at('2026-11-16T09:00:00+07:00'),
    updatedAt: at('2026-11-16T09:05:00+07:00'),
    source: 'assistant-manual',
    actionId: 'manual-override-1',
    version: 1,
    beforeStatus: 'present',
    reason: 'Dikoreksi manual oleh asisten.',
  });

  // Arga QA repro: attended practitioner manually overridden to Izin must show Izin in BOTH Detail and History.
  const excusedOverride = makeOverride('excused');
  const excusedDetail = toPractitionerSessionDetail(
    sessions[0],
    classItem,
    schedules[0],
    [lateAttendance],
    'praktikan-1',
    excusedOverride,
  );
  const excusedHistory = toPractitionerHistoryItems(
    [classItem],
    schedules,
    sessions,
    { 'schedule-1': [lateAttendance] },
    'praktikan-1',
    [],
    { 'schedule-1': excusedOverride },
  ).find((item) => item.sessionId === 'schedule-1')!;

  assert.equal(excusedDetail.myAttendance.status, 'izin');
  assert.equal(excusedHistory.status, excusedDetail.myAttendance.status);
  assert.equal(excusedDetail.myAttendance.attendedAtLabel, null);
  assert.equal(excusedHistory.attendedAtLabel, null);
  assert.equal(excusedDetail.myAttendance.isLate, false);
  assert.equal(excusedHistory.isLate, false);

  // Absent override also hides original attendance timestamp in both views.
  const absentOverride = makeOverride('absent');
  const absentDetail = toPractitionerSessionDetail(
    sessions[0],
    classItem,
    schedules[0],
    [lateAttendance],
    'praktikan-1',
    absentOverride,
  );
  const absentHistory = toPractitionerHistoryItems(
    [classItem],
    schedules,
    sessions,
    { 'schedule-1': [lateAttendance] },
    'praktikan-1',
    [],
    { 'schedule-1': absentOverride },
  ).find((item) => item.sessionId === 'schedule-1')!;
  assert.equal(absentDetail.myAttendance.status, 'tidak-hadir');
  assert.equal(absentHistory.status, 'tidak-hadir');
  assert.equal(absentHistory.attendedAtLabel, null);

  // Open session with only a manual override (no attendance record yet) still appears in history.
  const openManualExcused = makeOverride('excused', 'schedule-2');
  const openDetail = toPractitionerSessionDetail(
    sessions[1],
    classItem,
    schedules[1],
    [],
    'praktikan-1',
    openManualExcused,
  );
  const openHistory = toPractitionerHistoryItems(
    [classItem],
    schedules,
    sessions,
    {},
    'praktikan-1',
    [],
    { 'schedule-2': openManualExcused },
  ).find((item) => item.sessionId === 'schedule-2');
  assert.ok(openHistory);
  assert.equal(openDetail.myAttendance.status, 'izin');
  assert.equal(openHistory.status, 'izin');
});

test('recap and history skip sessions whose class is no longer readable', () => {
  const { schedules, sessions } = recapFixture();
  assert.deepEqual(toAssistantRecapItems([], schedules, sessions, {}), []);
  assert.deepEqual(toPractitionerHistoryItems([], schedules, sessions, {}, 'praktikan-1'), []);
});

test('schedule conflict detects overlap in the same class only', () => {
  const { classItem, schedules } = recapFixture();
  const first = schedules[0];

  const overlapping = findScheduleConflict(schedules, {
    classId: classItem.id,
    startAt: new Date('2026-11-16T09:00:00+07:00'),
    endAt: new Date('2026-11-16T11:00:00+07:00'),
  });
  assert.equal(overlapping?.id, first.id);

  const backToBack = findScheduleConflict(schedules, {
    classId: classItem.id,
    startAt: new Date('2026-11-16T10:00:00+07:00'),
    endAt: new Date('2026-11-16T12:00:00+07:00'),
  });
  assert.equal(backToBack, null);

  const selfExcluded = findScheduleConflict(schedules, {
    classId: classItem.id,
    startAt: new Date('2026-11-16T08:00:00+07:00'),
    endAt: new Date('2026-11-16T10:00:00+07:00'),
    excludeScheduleId: first.id,
  });
  assert.equal(selfExcluded, null);

  const archived = [{ ...first, archivedAt: at('2026-11-02T00:00:00+07:00') }];
  assert.equal(
    findScheduleConflict(archived, {
      classId: classItem.id,
      startAt: new Date('2026-11-16T09:00:00+07:00'),
      endAt: new Date('2026-11-16T11:00:00+07:00'),
    }),
    null,
  );

  const otherClass = [{ ...first, classId: 'class-2' }];
  assert.equal(
    findScheduleConflict(otherClass, {
      classId: classItem.id,
      startAt: new Date('2026-11-16T09:00:00+07:00'),
      endAt: new Date('2026-11-16T11:00:00+07:00'),
    }),
    null,
  );
});

test('session can be opened only during its scheduled window, rejecting too-early and too-late', () => {
  const window = {
    startAt: at('2026-11-19T08:00:00+07:00'),
    endAt: at('2026-11-19T10:00:00+07:00'),
  };

  const beforeSchedule = validateSessionOpenWindow(window, new Date('2026-11-19T06:00:00+07:00'));
  assert.equal(beforeSchedule.ok, false);
  if (!beforeSchedule.ok) assert.equal(beforeSchedule.reason, 'too-early');

  const beforeScheduleStart = validateSessionOpenWindow(
    window,
    new Date('2026-11-19T07:59:59+07:00'),
  );
  assert.equal(beforeScheduleStart.ok, false);
  if (!beforeScheduleStart.ok) assert.equal(beforeScheduleStart.reason, 'too-early');

  const atStart = validateSessionOpenWindow(window, new Date('2026-11-19T08:00:00+07:00'));
  assert.deepEqual(atStart, { ok: true });

  const duringSchedule = validateSessionOpenWindow(window, new Date('2026-11-19T09:00:00+07:00'));
  assert.deepEqual(duringSchedule, { ok: true });

  const atEnd = validateSessionOpenWindow(window, new Date('2026-11-19T10:00:00+07:00'));
  assert.deepEqual(atEnd, { ok: true });

  const tooLate = validateSessionOpenWindow(window, new Date('2026-11-19T10:00:01+07:00'));
  assert.equal(tooLate.ok, false);
  if (!tooLate.ok) assert.equal(tooLate.reason, 'too-late');
});

test('schedule time helpers restrict schedules to future times between 07:00 and 22:00', () => {
  const now = new Date(2026, 10, 20, 20, 38, 0);

  assert.deepEqual(getAvailableStartTimes('2026-11-19', now), []);
  assert.deepEqual(getAvailableEndTimes('2026-11-19', '08:00', now), []);

  const todayStarts = getAvailableStartTimes('2026-11-20', now);
  assert.equal(todayStarts[0], '20:39');
  assert.equal(todayStarts[todayStarts.length - 1], '21:59');
  assert.ok(!todayStarts.includes('20:38'));
  const todayEnds = getAvailableEndTimes('2026-11-20', '21:00', now);
  assert.equal(todayEnds[0], '21:01');
  assert.equal(todayEnds[todayEnds.length - 1], '22:00');
  assert.deepEqual(getAvailableEndTimes('2026-11-20', '22:00', now), []);

  const tomorrowStarts = getAvailableStartTimes('2026-11-21', now);
  assert.equal(tomorrowStarts[0], '07:00');
  assert.equal(tomorrowStarts[tomorrowStarts.length - 1], '21:59');
  const tomorrowEnds = getAvailableEndTimes('2026-11-21', '', now);
  assert.equal(tomorrowEnds[0], '07:00');
  assert.equal(tomorrowEnds[tomorrowEnds.length - 1], '22:00');

  const minDateNormal = getMinScheduleDate(now);
  assert.equal(minDateNormal.getFullYear(), 2026);
  assert.equal(minDateNormal.getMonth(), 10);
  assert.equal(minDateNormal.getDate(), 20);

  const afterLabHours = new Date(2026, 10, 20, 22, 0, 0);
  const minDateLate = getMinScheduleDate(afterLabHours);
  assert.equal(minDateLate.getDate(), 20);
  assert.deepEqual(getAvailableStartTimes('2026-11-20', afterLabHours), []);
  assert.doesNotThrow(() => validateScheduleInput({
    classId: 'class-1',
    title: 'Tes Jam Batas',
    startAt: new Date(2026, 10, 21, 7, 0, 0),
    endAt: new Date(2026, 10, 21, 22, 0, 0),
    location: 'Lab B',
  }));
  assert.throws(
    () => validateScheduleInput({
      classId: 'class-1',
      title: 'Tes Sebelum Buka',
      startAt: new Date(2026, 10, 21, 6, 59, 0),
      endAt: new Date(2026, 10, 21, 7, 30, 0),
      location: 'Lab B',
    }),
    /07\.00 dan 22\.00/,
  );
  assert.throws(
    () => validateScheduleInput({
      classId: 'class-1',
      title: 'Tes Setelah Tutup',
      startAt: new Date(2026, 10, 21, 21, 30, 0),
      endAt: new Date(2026, 10, 21, 22, 1, 0),
      location: 'Lab B',
    }),
    /07\.00 dan 22\.00/,
  );

  assert.throws(
    () => validateScheduleNotInPast(new Date(2026, 10, 20, 20, 30, 0), now),
    /masa lalu/i,
  );
  assert.doesNotThrow(() => validateScheduleNotInPast(new Date(2026, 10, 20, 21, 0, 0), now));
});

test('ongoing schedule edits retain only their original start while new schedules reject past starts', () => {
  const now = new Date(2026, 11, 3, 10, 30);
  const originalStart = new Date(2026, 11, 3, 10, 0);
  const originalEnd = new Date(2026, 11, 3, 12, 0);
  const edited = validateScheduleInput({
    classId: 'class-1', title: 'Judul diperbaiki', location: 'Lab B',
    startAt: originalStart, endAt: originalEnd,
  });
  assert.doesNotThrow(() => validateScheduleNotInPast(edited.startAt, now, originalStart));
  assert.doesNotThrow(() => validateScheduleEndNotInPast(edited.endAt, now));
  assert.throws(() => validateScheduleNotInPast(originalStart, now), /masa lalu/);
  assert.throws(() => validateScheduleNotInPast(new Date(2026, 11, 3, 10, 15), now, originalStart), /masa lalu/);
  assert.throws(() => validateScheduleEndNotInPast(new Date(2026, 11, 3, 10, 20), now), /masih akan datang/);

  const choices = getAvailableStartTimes('2026-12-03', now, originalStart);
  assert.ok(choices.includes('10:00'));
  assert.ok(!choices.includes('10:15'));
  assert.ok(choices.includes('10:31'));
  assert.ok(!getAvailableStartTimes('2026-12-04', now, originalStart).includes('06:59'));
  assert.deepEqual(getAvailableStartTimes('2026-12-02', now, originalStart), []);
});

test('schedule form helpers select weekdays and calculate minute-accurate durations', () => {
  const fallbackDate = new Date(2026, 10, 20);
  assert.equal(nextDateForWeekday('2026-11-20', 1, fallbackDate), '2026-11-23');
  assert.equal(nextDateForWeekday('2026-11-23', 1, fallbackDate), '2026-11-23');
  assert.equal(nextDateForWeekday('2026-11-17', 5, fallbackDate), '2026-11-20');
  assert.equal(nextDateForWeekday('', 0, fallbackDate), '2026-11-22');
  assert.equal(weekdayForDate('2026-11-23'), 1);
  assert.equal(weekdayForDate('invalid'), null);

  assert.equal(getScheduleDuration('07:15', '09:45'), '2 jam 30 menit');
  assert.equal(getScheduleDuration('08:30', '10:10'), '1 jam 40 menit');
  assert.equal(getScheduleDuration('13:05', '15:35'), '2 jam 30 menit');
  assert.equal(getScheduleDuration('08:15', '08:45'), '30 menit');
  assert.equal(getScheduleDuration('08:00', '08:00'), null);
  assert.equal(getScheduleDuration('09:00', '08:59'), null);
  assert.equal(getScheduleDuration('08:00', '25:00'), null);
  assert.equal(formatDateDisplay('2026-12-03'), '03/12/2026');
  assert.equal(formatDateDisplay('invalid'), 'invalid');
  assert.equal(formatDateInput(Timestamp.fromDate(new Date(2026, 11, 3, 8, 0))), '2026-12-03');
});

test('practitioner session detail includes startsAt and endsAt for attendance window checks', () => {
  const { classItem, schedules, sessions } = recapFixture();
  const detail = toPractitionerSessionDetail(sessions[1], classItem, schedules[1], [], 'praktikan-1');

  assert.equal(detail.startsAt, sessions[1].startAt.toDate().toISOString());
  assert.equal(detail.endsAt, sessions[1].endAt.toDate().toISOString());
});

test('class default schedule validation and next weekly schedule date calculation', () => {
  assert.deepEqual(
    validateClassInput({
      className: 'PPK A-1',
      courseName: 'PPK',
      labId: 'lab-d',
      defaultWeekday: 3,
      defaultStartTime: '13:00',
      defaultEndTime: '15:00',
    }),
    {
      className: 'PPK A-1',
      courseName: 'PPK',
      assistantIds: undefined,
      labId: 'lab-d',
      defaultWeekday: 3,
      defaultStartTime: '13:00',
      defaultEndTime: '15:00',
    },
  );
  assert.equal(
    validateClassInput({
      className: 'PPK A-1',
      courseName: 'PPK',
      defaultWeekday: null,
      defaultStartTime: null,
      defaultEndTime: null,
    }).clearDefaultSchedule,
    true,
  );
  assert.throws(() =>
    validateClassInput({
      className: 'PPK A-1',
      courseName: 'PPK',
      defaultWeekday: 3,
      defaultStartTime: '13:00',
    }),
  );
  assert.throws(() =>
    validateClassInput({
      className: 'PPK A-1',
      courseName: 'PPK',
      defaultWeekday: 3,
      defaultStartTime: '15:00',
      defaultEndTime: '13:00',
    }),
  );

  assert.equal(formatDefaultScheduleLabel(3, '13:00', '15:00'), 'Rabu, 13:00–15:00');
  assert.equal(formatDefaultScheduleLabel(undefined, '13:00', '15:00'), null);

  // Kamis 3 Des 2026 14:30 -> Rabu berikutnya adalah 9 Des 2026
  const thursday = new Date(2026, 11, 3, 14, 30, 0);
  assert.equal(nextDefaultScheduleDate(3, '15:00', [], thursday), '2026-12-09');
  // Jika sudah ada pertemuan pada Rabu 9 Des -> otomatis maju ke Rabu 16 Des
  assert.equal(
    nextDefaultScheduleDate(3, '15:00', [new Date(2026, 11, 9, 13, 0, 0)], thursday),
    '2026-12-16',
  );
  // Jika hari ini Rabu 9 Des jam 16:00 (jam selesai 15:00 sudah lewat) -> maju ke Rabu 16 Des
  const wednesdayLate = new Date(2026, 11, 9, 16, 0, 0);
  assert.equal(nextDefaultScheduleDate(3, '15:00', [], wednesdayLate), '2026-12-16');
});

test('lab schedule and class routine conflict checks detect cross-class overlaps in the same lab', () => {
  const { classItem, schedules } = recapFixture();
  const baseClass: PracticumClass = {
    ...classItem,
    id: 'cls-a1',
    className: 'PPK A-1',
    labId: 'lab-d',
    defaultWeekday: 3,
    defaultStartTime: '13:00',
    defaultEndTime: '15:00',
  };

  // Kelas lain di lab sama + hari sama + jam overlap -> bentrok
  assert.equal(
    findClassRoutineConflict([baseClass], {
      labId: 'lab-d',
      defaultWeekday: 3,
      defaultStartTime: '14:00',
      defaultEndTime: '16:00',
    })?.id,
    'cls-a1',
  );
  // Persis menyambung (15:00–17:00) atau beda lab -> aman
  assert.equal(
    findClassRoutineConflict([baseClass], {
      labId: 'lab-d',
      defaultWeekday: 3,
      defaultStartTime: '15:00',
      defaultEndTime: '17:00',
    }),
    null,
  );
  assert.equal(
    findClassRoutineConflict([baseClass], {
      labId: 'lab-e',
      defaultWeekday: 3,
      defaultStartTime: '13:00',
      defaultEndTime: '15:00',
    }),
    null,
  );

  // Jadwal pertemuan lintas kelas dengan labId sama atau nama lokasi sama (legacy tanpa labId) -> bentrok
  const legacySchedule: PracticumSchedule = {
    ...schedules[0],
    id: 'sched-legacy',
    classId: 'cls-other',
    labId: undefined,
    location: 'Lab D',
    startAt: Timestamp.fromDate(new Date(2026, 11, 9, 13, 0, 0)),
    endAt: Timestamp.fromDate(new Date(2026, 11, 9, 15, 0, 0)),
  };
  assert.equal(
    findScheduleConflict([legacySchedule], {
      classId: 'cls-new',
      labId: 'lab-d',
      location: 'Lab D',
      startAt: new Date(2026, 11, 9, 14, 0, 0),
      endAt: new Date(2026, 11, 9, 16, 0, 0),
    })?.id,
    'sched-legacy',
  );
  assert.equal(
    findRoutineScheduleConflict([legacySchedule], {
      labId: 'lab-d',
      location: 'Lab D',
      defaultWeekday: 3,
      defaultStartTime: '13:30',
      defaultEndTime: '15:30',
      excludeClassId: 'cls-new',
      now: new Date(2026, 11, 3, 10, 0, 0),
    })?.id,
    'sched-legacy',
  );
});
