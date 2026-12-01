import type { Timestamp } from 'firebase/firestore';

import { attendanceStatusLabels } from '../../core/selectors';
import type {
  AssistantSessionItem,
  AttendanceSummary,
  ParticipantItem,
  SessionWithSummary,
} from '../assistant/types';
import type {
  AttendanceStatus,
  PraktikanIdentity,
  RiwayatItem,
  SessionDetail,
  SessionListItem,
} from '../practitioner/types';
import { formatDateLabel, formatTimeLabel } from '../practitioner/lib/argamapping';
import type {
  PracticumAttendance,
  PracticumAttendanceOverride,
  PracticumClass,
  PracticumParticipant,
  PracticumPermission,
  PracticumRecapEntry,
  PracticumRecapStatus,
  PracticumSchedule,
  PracticumSession,
} from './types';
import { validateSessionOpenWindow } from './validation';

export function timestampDateLabel(timestamp: Timestamp): string {
  return formatDateLabel(timestamp.toDate().toISOString());
}

export function timestampTimeLabel(timestamp: Timestamp): string {
  return formatTimeLabel(timestamp.toDate().toISOString());
}

export function sessionTimeRange(session: PracticumSession): string {
  return `${timestampTimeLabel(session.startAt)} - ${timestampTimeLabel(session.endAt)}`;
}

const assistantStatus = {
  scheduled: 'upcoming',
  open: 'open',
  closed: 'closed',
  cancelled: 'closed',
} as const;

const practitionerStatus = {
  scheduled: 'belum-dibuka',
  open: 'dibuka',
  closed: 'ditutup',
  cancelled: 'ditutup',
} as const;

const sessionStatusLabel = {
  scheduled: 'Belum Dibuka',
  open: 'Dibuka',
  closed: 'Ditutup',
  cancelled: 'Dibatalkan',
} as const;

export function toAssistantSessionItem(
  session: PracticumSession,
  classItem: PracticumClass,
  schedule: PracticumSchedule | null,
  now: Date = new Date(),
): AssistantSessionItem {
  const openWindow = validateSessionOpenWindow(session, now);
  return {
    id: session.id,
    practicalName: classItem.courseName,
    meetingLabel: schedule?.title ?? 'Sesi Praktikum',
    className: classItem.className,
    lab: session.locationSnapshot?.name ?? schedule?.location ?? '-',
    dateLabel: timestampDateLabel(session.startAt),
    timeRangeLabel: sessionTimeRange(session),
    startsAt: session.startAt.toDate().toISOString(),
    status: assistantStatus[session.status],
    statusLabel: sessionStatusLabel[session.status],
    studentCount: session.studentIds.length,
    canOpenSession: openWindow.ok,
    openWindowMessage: openWindow.ok ? null : openWindow.message,
  };
}

export function toPractitionerSessionListItem(
  session: PracticumSession,
  classItem: PracticumClass,
  schedule: PracticumSchedule | null,
): SessionListItem {
  return {
    id: session.id,
    practicalName: classItem.courseName,
    meetingLabel: schedule?.title ?? 'Sesi Praktikum',
    className: classItem.className,
    lab: session.locationSnapshot?.name ?? schedule?.location ?? '-',
    ...(session.locationSnapshot?.labId ? { labId: session.locationSnapshot.labId }
      : schedule?.labId ? { labId: schedule.labId } : {}),
    dateLabel: timestampDateLabel(session.startAt),
    timeRangeLabel: sessionTimeRange(session),
    startsAt: session.startAt.toDate().toISOString(),
    endsAt: session.endAt.toDate().toISOString(),
    status: practitionerStatus[session.status],
  };
}

const manualOverrideStatus: Record<PracticumAttendanceOverride['status'], AttendanceStatus> = {
  present: 'hadir',
  excused: 'izin',
  absent: 'tidak-hadir',
  pending: 'belum-presensi',
};

export function derivePractitionerAttendance(
  session: PracticumSession,
  record: PracticumAttendance | null,
  permission: PracticumPermission | null,
  manualOverride?: PracticumAttendanceOverride | null,
): SessionDetail['myAttendance'] {
  if (manualOverride) {
    const showRecorded = manualOverride.status === 'present' && record !== null;
    return {
      status: manualOverrideStatus[manualOverride.status],
      attendedAtLabel: showRecorded ? timestampTimeLabel(record.recordedAt) : null,
      attendedAtDateLabel: showRecorded ? timestampDateLabel(record.recordedAt) : null,
      isLate: showRecorded && record.isLate === true,
    };
  }
  if (record) {
    return {
      status: 'hadir',
      attendedAtLabel: timestampTimeLabel(record.recordedAt),
      attendedAtDateLabel: timestampDateLabel(record.recordedAt),
      isLate: record.isLate === true,
    };
  }
  if (permission?.status === 'approved') {
    return {
      status: 'izin',
      attendedAtLabel: null,
      attendedAtDateLabel: null,
      isLate: false,
    };
  }
  if (permission?.status === 'pending') {
    return {
      status: 'izin-menunggu',
      attendedAtLabel: null,
      attendedAtDateLabel: null,
      isLate: false,
    };
  }
  const closed = session.status === 'closed' || session.status === 'cancelled';
  return {
    status: closed ? 'tidak-hadir' : 'belum-presensi',
    attendedAtLabel: null,
    attendedAtDateLabel: null,
    isLate: false,
  };
}

export function toPractitionerSessionDetail(
  session: PracticumSession,
  classItem: PracticumClass,
  schedule: PracticumSchedule | null,
  attendance: PracticumAttendance[],
  userId: string,
  manualOverride?: PracticumAttendanceOverride | null,
  permission?: PracticumPermission | null,
): SessionDetail {
  const record = attendance.find((item) => item.userId === userId) ?? null;
  const myAttendance = derivePractitionerAttendance(
    session,
    record,
    permission ?? null,
    manualOverride ?? null,
  );

  return {
    id: session.id,
    practicalName: classItem.courseName,
    meetingLabel: schedule?.title ?? 'Sesi Praktikum',
    className: classItem.className,
    lab: session.locationSnapshot?.name ?? schedule?.location ?? '-',
    ...(session.locationSnapshot?.labId ? { labId: session.locationSnapshot.labId }
      : schedule?.labId ? { labId: schedule.labId } : {}),
    dateLabel: timestampDateLabel(session.startAt),
    timeRangeLabel: sessionTimeRange(session),
    startsAt: session.startAt.toDate().toISOString(),
    endsAt: session.endAt.toDate().toISOString(),
    status: practitionerStatus[session.status],
    myAttendance,
    labLocationSnapshot: session.locationSnapshot ?? null,
  };
}

export function toPractitionerHistoryItems(
  classes: readonly PracticumClass[],
  schedules: readonly PracticumSchedule[],
  sessions: readonly PracticumSession[],
  attendanceBySession: Readonly<Record<string, readonly PracticumAttendance[]>>,
  userId: string,
  permissions: readonly PracticumPermission[] = [],
  overridesBySession: Readonly<Record<string, PracticumAttendanceOverride | null | undefined>> = {},
): RiwayatItem[] {
  const classById = new Map(classes.map((item) => [item.id, item]));
  const scheduleById = new Map(schedules.map((item) => [item.id, item]));

  return [...sessions]
    .filter((session) => {
      if (!session.studentIds.includes(userId)) return false;
      const hasRecord = (attendanceBySession[session.id] ?? []).some(
        (item) => item.userId === userId,
      );
      const hasOverride = !!overridesBySession[session.id];
      return (
        hasRecord ||
        hasOverride ||
        permissions.some((p) => p.sessionId === session.id && p.userId === userId) ||
        session.status === 'closed' ||
        session.status === 'cancelled'
      );
    })
    .sort((left, right) => right.startAt.toMillis() - left.startAt.toMillis())
    .flatMap((session) => {
      const classItem = classById.get(session.classId);
      if (!classItem) return [];
      const record =
        (attendanceBySession[session.id] ?? []).find((item) => item.userId === userId) ?? null;
      const permission =
        permissions.find((p) => p.sessionId === session.id && p.userId === userId) ?? null;
      const manualOverride = overridesBySession[session.id] ?? null;
      const effective = derivePractitionerAttendance(session, record, permission, manualOverride);
      return [
        {
          id: `${session.id}:${userId}`,
          sessionId: session.id,
          practicalName: classItem.courseName,
          meetingLabel: scheduleById.get(session.scheduleId)?.title ?? 'Sesi Praktikum',
          dateLabel: timestampDateLabel(session.startAt),
          startsAt: session.startAt.toDate().toISOString(),
          status: effective.status,
          attendedAtLabel: effective.attendedAtLabel,
          attendedAtDateLabel: effective.attendedAtDateLabel,
          isLate: effective.isLate,
        },
      ];
    });
}

export function toPraktikanIdentity(profile: {
  uid: string;
  name: string;
  number: string;
}): PraktikanIdentity {
  return { id: profile.uid, name: profile.name, nim: profile.number };
}

export function toAssistantParticipants(
  participants: PracticumParticipant[],
  attendance: PracticumAttendance[],
  sessionStatus: PracticumSession['status'],
  permissions: readonly PracticumPermission[] = [],
  overrides: readonly PracticumAttendanceOverride[] = [],
): ParticipantItem[] {
  const byUser = new Map(attendance.map((item) => [item.userId, item]));
  const overridesByUser = new Map(overrides.map((item) => [item.userId, item]));
  const closed = sessionStatus === 'closed' || sessionStatus === 'cancelled';
  return participants.map((participant) => {
    const record = byUser.get(participant.userId) ?? null;
    const override = overridesByUser.get(participant.userId);
    const permission = permissions.find((p) => p.userId === participant.userId);
    const status = override?.status ?? (record ? 'present' : permission?.status === 'approved' ? 'excused' : closed ? 'absent' : 'pending');
    return {
      id: participant.userId,
      name: participant.studentName,
      nim: participant.studentNumber,
      group: '',
      status,
      statusLabel:
        override?.status === 'present' ? 'Hadir (Manual)' : override?.status === 'excused' ? 'Izin (Manual)' : override?.status === 'absent' ? 'Tidak Hadir (Manual)' : override?.status === 'pending' ? 'Belum Presensi' : permission?.status === 'approved'
          ? 'Izin Disetujui'
          : permission?.status === 'pending'
            ? 'Izin Menunggu'
            : status === 'excused' ? 'Izin' : attendanceStatusLabels[status],
      attendedAtLabel: record && (!override || override.status === 'present') ? timestampTimeLabel(record.recordedAt) : null,
      hasRecordedAttendance: !!record,
      ...(override ? { overrideStatus: override.status } : {}),
      ...(permission ? { permissionStatus: permission.status } : {}),
    };
  });
}

export function toAttendanceSummary(
  participants: PracticumParticipant[],
  attendance: PracticumAttendance[],
  overrides: readonly PracticumAttendanceOverride[] = [],
): AttendanceSummary {
  const participantIds = new Set(participants.map((item) => item.userId));
  const presentUsers = new Set(attendance.filter((item) => participantIds.has(item.userId)).map((item) => item.userId));
  for (const item of overrides) {
    if (!participantIds.has(item.userId)) continue;
    if (item.status === 'present') presentUsers.add(item.userId);
    else presentUsers.delete(item.userId);
  }
  return {
    total: participants.length,
    present: presentUsers.size,
    notPresent: participants.length - presentUsers.size,
  };
}

export function toAssistantRecapItems(
  classes: readonly PracticumClass[],
  schedules: readonly PracticumSchedule[],
  sessions: readonly PracticumSession[],
  attendanceBySession: Readonly<Record<string, readonly PracticumAttendance[]>>,
  overridesBySession: Readonly<Record<string, readonly PracticumAttendanceOverride[]>> = {},
): SessionWithSummary[] {
  const classById = new Map(classes.map((item) => [item.id, item]));
  const scheduleById = new Map(schedules.map((item) => [item.id, item]));

  return [...sessions]
    .sort((left, right) => left.startAt.toMillis() - right.startAt.toMillis())
    .flatMap((session) => {
      const classItem = classById.get(session.classId);
      if (!classItem) return [];
      const participantIds = new Set(session.studentIds);
      const presentUsers = new Set((attendanceBySession[session.id] ?? [])
        .filter((record) => participantIds.has(record.userId))
        .map((record) => record.userId));
      for (const override of overridesBySession[session.id] ?? []) {
        if (!participantIds.has(override.userId)) continue;
        if (override.status === 'present') presentUsers.add(override.userId);
        else presentUsers.delete(override.userId);
      }
      const present = presentUsers.size;
      const total = session.studentIds.length;
      return [
        {
          session: toAssistantSessionItem(
            session,
            classItem,
            scheduleById.get(session.scheduleId) ?? null,
          ),
          summary: {
            total,
            present,
            notPresent: total - present,
          },
        },
      ];
    });
}

export const RECAP_STATUS_LABEL: Record<PracticumRecapStatus, string> = {
  present: 'Hadir',
  excused: 'Izin',
  absent: 'Tidak Hadir',
  pending: 'Izin Menunggu',
  'belum-presensi': 'Belum Presensi',
};

export const RECAP_STATUS_TONE: Record<
  PracticumRecapStatus,
  'neutral' | 'info' | 'success' | 'warning' | 'danger'
> = {
  present: 'success',
  excused: 'info',
  absent: 'danger',
  pending: 'warning',
  'belum-presensi': 'neutral',
};

export function recapTimeLabel(entry: PracticumRecapEntry): string | null {
  return entry.attendance ? timestampTimeLabel(entry.attendance.recordedAt) : null;
}
