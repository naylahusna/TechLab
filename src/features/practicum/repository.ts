import { courseLabKey, resolveCourseLabs } from '../assistant/lab-location-policy';
import { toLabLocation, toSettings } from '../assistant/lab-locations';
import { FirebaseError } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  getDocsFromServer,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type DocumentData,
  type DocumentReference,
  type DocumentSnapshot,
  type Firestore,
  type Query,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { PracticumError } from './errors';
import {
  submitAttendanceToServer,
  type AttendanceSubmitResult,
} from '../attendance-qr/api';
import { dispatchActivityNotification } from '../notifications/dispatch';
import { useEmulators } from '../../services/firebase/app';
import { getFirebaseFunctions } from '../../services/firebase/functions';
import {
  deleteScheduleOnCloudServer,
  syncClassSessionRostersOnCloudServer,
} from './cloud-ops';
import { attendanceId, participantId, PRACTICUM_COLLECTIONS, sessionIdForSchedule } from './ids';
import type {
  PracticumAttendance,
  PracticumAttendanceOverride,
  AttendanceOverrideStatus,
  PracticumClass,
  PracticumClassInput,
  PracticumDirectoryUser,
  PracticumParticipant,
  PracticumParticipantInput,
  PracticumPermission,
  PracticumPermissionAiStatus,
  PracticumPermissionStatus,
  PracticumRecapEntry,
  PracticumRecapStatus,
  PracticumSchedule,
  PracticumScheduleInput,
  PracticumSession,
  PracticumSessionStatus,
} from './types';
import {
  findClassRoutineConflict,
  findRoutineScheduleConflict,
  findScheduleConflict,
} from './schedule-conflict';
import {
  validateClassInput,
  validateParticipantInput,
  validateScheduleInput,
  validateSessionOpenWindow,
} from './validation';

type SubscriptionListener = (fromCache: boolean) => void;
type SubscriptionErrorHandler = (error: Error) => void;

function asTimestamp(value: unknown): Timestamp {
  if (value instanceof Timestamp) return value;
  if (
    value &&
    typeof value === 'object' &&
    'toMillis' in value &&
    typeof (value as { toMillis?: unknown }).toMillis === 'function'
  ) {
    return value as Timestamp;
  }
  return Timestamp.fromMillis(0);
}

function asNullableTimestamp(value: unknown): Timestamp | null {
  return value == null ? null : asTimestamp(value);
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asStringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function asNullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function asNullableNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function asPermissionStatus(value: unknown): PracticumPermissionStatus {
  if (value === 'pending' || value === 'approved' || value === 'rejected') return value;
  return 'pending';
}

function asPermissionAiStatus(value: unknown): PracticumPermissionAiStatus {
  if (
    value === 'processing' ||
    value === 'completed' ||
    value === 'failed' ||
    value === 'unavailable'
  )
    return value;
  return 'unavailable';
}

function deriveRecapStatus(
  attendance: PracticumAttendance | null,
  permission: PracticumPermission | null,
  sessionStatus: PracticumSessionStatus,
  override?: PracticumAttendanceOverride | null,
): PracticumRecapStatus {
  if (override) return override.status;
  if (attendance) return 'present';
  if (permission?.status === 'approved') return 'excused';
  if (permission?.status === 'pending') return 'pending';
  if (sessionStatus === 'closed' || sessionStatus === 'cancelled') return 'absent';
  return 'belum-presensi';
}

function asSessionStatus(value: unknown): PracticumSessionStatus {
  if (value === 'scheduled' || value === 'open' || value === 'closed' || value === 'cancelled')
    return value;
  throw new PracticumError('INVALID_INPUT', 'Status sesi tidak valid.');
}

function toClass(snapshot: DocumentSnapshot<DocumentData>): PracticumClass {
  const data = snapshot.data() ?? {};
  const hasDefaultSchedule =
    typeof data.defaultWeekday === 'number' &&
    Number.isInteger(data.defaultWeekday) &&
    data.defaultWeekday >= 0 &&
    data.defaultWeekday <= 6 &&
    typeof data.defaultStartTime === 'string' &&
    typeof data.defaultEndTime === 'string';
  return {
    id: snapshot.id,
    className: asString(data.className),
    courseName: asString(data.courseName),
    ...(typeof data.courseId === 'string' ? { courseId: data.courseId } : {}),
    ...(typeof data.labId === 'string' ? { labId: data.labId } : {}),
    ...(hasDefaultSchedule
      ? {
          defaultWeekday: data.defaultWeekday as number,
          defaultStartTime: data.defaultStartTime as string,
          defaultEndTime: data.defaultEndTime as string,
        }
      : {}),
    assistantIds: asStringList(data.assistantIds),
    studentIds: asStringList(data.studentIds),
    memberIds: asStringList(data.memberIds),
    createdAt: asTimestamp(data.createdAt),
    updatedAt: asTimestamp(data.updatedAt),
    archivedAt: asNullableTimestamp(data.archivedAt),
  };
}

function toParticipant(snapshot: DocumentSnapshot<DocumentData>): PracticumParticipant {
  const data = snapshot.data() ?? {};
  return {
    id: snapshot.id,
    classId: asString(data.classId),
    userId: asString(data.userId),
    studentName: asString(data.studentName),
    studentNumber: asString(data.studentNumber),
    joinedAt: asTimestamp(data.joinedAt),
    leftAt: asNullableTimestamp(data.leftAt),
  };
}

function toDirectoryUser(snapshot: DocumentSnapshot<DocumentData>): PracticumDirectoryUser {
  const data = snapshot.data() ?? {};
  return {
    uid: asString(data.uid, snapshot.id),
    name: asString(data.name),
    number: asString(data.number),
    role: data.role === 'asisten' ? 'asisten' : 'praktikan',
    updatedAt: asTimestamp(data.updatedAt),
  };
}

function toPermission(snapshot: DocumentSnapshot<DocumentData>): PracticumPermission {
  const data = snapshot.data() ?? {};
  return {
    id: snapshot.id,
    sessionId: asString(data.sessionId),
    classId: asString(data.classId),
    userId: asString(data.userId),
    reason: asString(data.reason),
    aiCategory: asNullableString(data.aiCategory),
    aiConfidence: asNullableNumber(data.aiConfidence),
    aiStatus: asPermissionAiStatus(data.aiStatus),
    status: asPermissionStatus(data.status),
    decidedBy: asNullableString(data.decidedBy),
    decidedAt: asNullableTimestamp(data.decidedAt),
    createdAt: asTimestamp(data.createdAt),
    updatedAt: asTimestamp(data.updatedAt),
  };
}

function toAttendanceOverride(snapshot: DocumentSnapshot<DocumentData>): PracticumAttendanceOverride {
  const data = snapshot.data() ?? {};
  const status = data.status === 'present' || data.status === 'excused' || data.status === 'absent' || data.status === 'pending'
    ? data.status
    : 'pending';
  return {
    id: snapshot.id,
    sessionId: asString(data.sessionId),
    classId: asString(data.classId),
    userId: asString(data.userId),
    status,
    updatedBy: asString(data.updatedBy),
    source: 'assistant-manual',
    actionId: asString(data.actionId),
    version: typeof data.version === 'number' ? data.version : 1,
    beforeStatus: data.beforeStatus === 'present' || data.beforeStatus === 'excused' || data.beforeStatus === 'absent' || data.beforeStatus === 'pending' ? data.beforeStatus : 'pending',
    reason: asString(data.reason),
    updatedAt: asTimestamp(data.updatedAt),
    createdAt: asTimestamp(data.createdAt),
  };
}

function toSchedule(snapshot: DocumentSnapshot<DocumentData>): PracticumSchedule {
  const data = snapshot.data() ?? {};
  return {
    id: snapshot.id,
    classId: asString(data.classId),
    title: asString(data.title),
    startAt: asTimestamp(data.startAt),
    endAt: asTimestamp(data.endAt),
    location: asString(data.location),
    ...(typeof data.labId === 'string' ? { labId: data.labId } : {}),
    createdAt: asTimestamp(data.createdAt),
    updatedAt: asTimestamp(data.updatedAt),
    archivedAt: asNullableTimestamp(data.archivedAt),
  };
}

function toSession(snapshot: DocumentSnapshot<DocumentData>): PracticumSession {
  const data = snapshot.data() ?? {};
  const location = data.locationSnapshot;
  const policy = data.policySnapshot;
  return {
    id: snapshot.id,
    scheduleId: asString(data.scheduleId),
    classId: asString(data.classId),
    studentIds: asStringList(data.studentIds),
    startAt: asTimestamp(data.startAt),
    endAt: asTimestamp(data.endAt),
    status: asSessionStatus(data.status),
    openedAt: asNullableTimestamp(data.openedAt),
    closedAt: asNullableTimestamp(data.closedAt),
    cancelledAt: asNullableTimestamp(data.cancelledAt),
    openedBy: asNullableString(data.openedBy),
    closedBy: asNullableString(data.closedBy),
    cancelledBy: asNullableString(data.cancelledBy),
    createdBy: asString(data.createdBy),
    createdAt: asTimestamp(data.createdAt),
    updatedAt: asTimestamp(data.updatedAt),
    ...(location && typeof location === 'object' ? { locationSnapshot: {
      labId: asString(location.labId), name: asString(location.name),
      latitude: Number(location.latitude), longitude: Number(location.longitude), radiusMeters: Number(location.radiusMeters),
    } } : { locationSnapshot: null }),
    ...(policy && typeof policy === 'object' ? { policySnapshot: {
      graceMinutes: typeof policy.graceMinutes === 'number' ? policy.graceMinutes : null,
      ...(policy.scheduledStartAt ? { scheduledStartAt: asTimestamp(policy.scheduledStartAt) } : {}),
      ...(typeof policy.courseId === 'string' ? { courseId: policy.courseId } : {}),
      ...(typeof policy.labId === 'string' ? { labId: policy.labId } : {}),
    } } : { policySnapshot: null }),
  };
}

function toAttendance(snapshot: DocumentSnapshot<DocumentData>): PracticumAttendance {
  const data = snapshot.data() ?? {};
  if (data.status !== 'present')
    throw new PracticumError('INVALID_INPUT', 'Status presensi tidak valid.');
  return {
    id: snapshot.id,
    sessionId: asString(data.sessionId),
    classId: asString(data.classId),
    userId: asString(data.userId),
    status: 'present',
    recordedAt: asTimestamp(data.recordedAt),
    ...(typeof data.isLate === 'boolean' ? { isLate: data.isLate } : {}),
    ...(data.scheduledStartAt ? { scheduledStartAt: asTimestamp(data.scheduledStartAt) } : {}),
    ...(Number.isInteger(data.graceMinutes) ? { graceMinutes: data.graceMinutes } : {}),
    latitude: typeof data.latitude === 'number' ? data.latitude : null,
    longitude: typeof data.longitude === 'number' ? data.longitude : null,
    accuracyMeters: typeof data.accuracyMeters === 'number' ? data.accuracyMeters : null,
    distanceMeters: typeof data.distanceMeters === 'number' ? data.distanceMeters : null,
    allowedRadiusMeters: typeof data.allowedRadiusMeters === 'number' ? data.allowedRadiusMeters : null,
    locationValidated: data.locationValidated === true,
    labName: typeof data.labName === 'string' ? data.labName : null,
    ...(data.source === 'qr' ? { source: 'qr' as const } : {}),
    ...(typeof data.attendanceCode === 'string' ? { attendanceCode: data.attendanceCode } : {}),
  };
}

function byStartAt<T extends { startAt: Timestamp }>(left: T, right: T): number {
  return left.startAt.toMillis() - right.startAt.toMillis();
}

function byRecordedAt(left: PracticumAttendance, right: PracticumAttendance): number {
  return left.recordedAt.toMillis() - right.recordedAt.toMillis();
}

/**
 * Repository praktikum untuk SRS-06–12.
 *
 * Semua method menerima `Firestore` agar bisa dipakai di aplikasi, tes emulator,
 * dan seed. Otorisasi tetap ditegakkan Security Rules; repository hanya
 * menyediakan operasi yang aman dan pesan error yang ramah.
 */
export function createPracticumRepository(db: Firestore) {
  const classes = collection(db, PRACTICUM_COLLECTIONS.classes);
  const participants = collection(db, PRACTICUM_COLLECTIONS.participants);
  const schedules = collection(db, PRACTICUM_COLLECTIONS.schedules);
  const sessions = collection(db, PRACTICUM_COLLECTIONS.sessions);
  const attendances = collection(db, PRACTICUM_COLLECTIONS.attendances);
  const permissions = collection(db, PRACTICUM_COLLECTIONS.permissions);
  const attendanceOverrides = collection(db, 'attendanceStatusOverrides');
  const userDirectory = collection(db, PRACTICUM_COLLECTIONS.userDirectory);

  async function classesForAssistant(assistantId: string): Promise<PracticumClass[]> {
    const snapshot = await getDocs(
      query(classes, where('assistantIds', 'array-contains', assistantId)),
    );
    return snapshot.docs
      .map(toClass)
      .filter((item) => !item.archivedAt)
      .sort((left, right) => left.className.localeCompare(right.className));
  }

  async function classesForPractitioner(userId: string): Promise<PracticumClass[]> {
    const snapshot = await getDocs(query(classes, where('studentIds', 'array-contains', userId)));
    return snapshot.docs
      .map(toClass)
      .filter((item) => !item.archivedAt)
      .sort((left, right) => left.className.localeCompare(right.className));
  }

  async function classIdsForPractitioner(userId: string): Promise<string[]> {
    return (await classesForPractitioner(userId)).map((item) => item.id);
  }

  async function listParticipantsForClass(
    classId: string,
    includeLeft = false,
  ): Promise<PracticumParticipant[]> {
    const snapshot = await getDocs(query(participants, where('classId', '==', classId)));
    return snapshot.docs
      .map(toParticipant)
      .filter((item) => includeLeft || !item.leftAt)
      .sort((left, right) => left.studentNumber.localeCompare(right.studentNumber));
  }

  async function participantsByIds(
    classId: string,
    userIds: readonly string[],
  ): Promise<PracticumParticipant[]> {
    const snapshots = await Promise.all(
      userIds.map((userId) => getDoc(doc(participants, participantId(classId, userId)))),
    );
    return snapshots
      .filter((snapshot) => snapshot.exists())
      .map(toParticipant)
      .sort((left, right) => left.studentNumber.localeCompare(right.studentNumber));
  }

  async function listAttendanceForSession(
    session: PracticumSession,
  ): Promise<PracticumAttendance[]> {
    const snapshot = await getDocs(
      query(
        attendances,
        where('sessionId', '==', session.id),
        where('classId', '==', session.classId),
      ),
    );
    return snapshot.docs.map(toAttendance).sort(byRecordedAt);
  }

  async function listPermissionsForSession(
    session: PracticumSession,
  ): Promise<PracticumPermission[]> {
    const snapshot = await getDocs(
      query(
        permissions,
        where('sessionId', '==', session.id),
        where('classId', '==', session.classId),
      ),
    );
    return snapshot.docs.map(toPermission);
  }

  function subscribeToQuery(
    target: Query<DocumentData>,
    onChange: SubscriptionListener,
    onError?: SubscriptionErrorHandler,
  ) {
    return onSnapshot(
      target,
      { includeMetadataChanges: true },
      (snapshot) => onChange(snapshot.metadata.fromCache),
      onError,
    );
  }

  function subscribeToDocument(
    target: DocumentReference<DocumentData>,
    onChange: SubscriptionListener,
    onError?: SubscriptionErrorHandler,
  ) {
    return onSnapshot(
      target,
      { includeMetadataChanges: true },
      (snapshot) => onChange(snapshot.metadata.fromCache),
      onError,
    );
  }

  function subscribeToMemberClasses(
    memberId: string,
    membershipField: 'assistantIds' | 'studentIds',
    onChange: SubscriptionListener,
    onError?: SubscriptionErrorHandler,
  ) {
    return subscribeToQuery(
      query(classes, where(membershipField, 'array-contains', memberId)),
      onChange,
      onError,
    );
  }

  async function getFreshDocs(target: Query<DocumentData>) {
    try {
      return await getDocsFromServer(target);
    } catch (cause) {
      if (cause instanceof FirebaseError && cause.code === 'permission-denied') throw cause;
      return getDocs(target);
    }
  }

  async function schedulesForLabConflictCheck(
    labId?: string,
    location?: string,
  ): Promise<PracticumSchedule[]> {
    const docs: DocumentSnapshot<DocumentData>[] = [];
    if (labId) {
      try {
        docs.push(...(await getFreshDocs(query(schedules, where('labId', '==', labId)))).docs);
      } catch (cause) {
        if (!(cause instanceof FirebaseError && cause.code === 'permission-denied')) {
          throw cause;
        }
      }
    }
    const cleanLocation = location?.trim();
    if (cleanLocation) {
      try {
        docs.push(
          ...(await getFreshDocs(query(schedules, where('location', '==', cleanLocation)))).docs,
        );
      } catch (cause) {
        if (!(cause instanceof FirebaseError && cause.code === 'permission-denied')) {
          throw cause;
        }
      }
    }
    return Array.from(new Map(docs.map((item) => [item.id, toSchedule(item)])).values());
  }

  async function schedulesForConflictCheck(
    classId: string,
    labId?: string,
    location?: string,
  ): Promise<PracticumSchedule[]> {
    const [classSnapshot, labSchedules] = await Promise.all([
      getFreshDocs(query(schedules, where('classId', '==', classId))),
      schedulesForLabConflictCheck(labId, location),
    ]);
    return Array.from(
      new Map(
        [...classSnapshot.docs.map(toSchedule), ...labSchedules].map((item) => [item.id, item]),
      ).values(),
    );
  }

  function formatConflictTimeRange(schedule: PracticumSchedule): string {
    const pad = (value: number) => String(value).padStart(2, '0');
    const s = schedule.startAt.toDate();
    const e = schedule.endAt.toDate();
    return `${pad(s.getHours())}:${pad(s.getMinutes())}–${pad(e.getHours())}:${pad(e.getMinutes())}`;
  }

  async function describeScheduleConflict(
    conflict: PracticumSchedule,
    prefix: string,
    currentClassId?: string,
  ): Promise<string> {
    const timeRange = formatConflictTimeRange(conflict);
    if (currentClassId && conflict.classId === currentClassId) {
      return `${prefix} "${conflict.title}" (${timeRange}). Pilih waktu lain.`;
    }
    let classDetail = '';
    try {
      const classSnap = await getDoc(doc(classes, conflict.classId));
      if (classSnap.exists()) {
        const cls = toClass(classSnap);
        classDetail = ` · ${cls.className} (${cls.courseName})`;
      }
    } catch {
      // Kelas milik cakupan mata kuliah lain; tetap tampilkan nama pertemuan, lab, dan jam.
    }
    return `${prefix} "${conflict.title}"${classDetail} di ${conflict.location} (${timeRange}). Pilih waktu atau ruang lab lain.`;
  }

  async function assertNoClassRoutineConflict(params: {
    courseName: string;
    labId?: string;
    defaultWeekday?: number;
    defaultStartTime?: string;
    defaultEndTime?: string;
    excludeClassId?: string;
  }): Promise<void> {
    const { courseName, labId, defaultWeekday, defaultStartTime, defaultEndTime, excludeClassId } =
      params;
    if (!labId || defaultWeekday === undefined || !defaultStartTime || !defaultEndTime) return;

    let scopeCourses = [courseName];
    const uid = currentAuthUid();
    if (uid) {
      try {
        const scopeSnap = await getDoc(doc(db, 'aslabScopes', uid));
        const scoped = asStringList(scopeSnap.data()?.courseNames);
        if (scoped.length > 0) scopeCourses = scoped;
      } catch {
        // Fallback ke mata kuliah kelas saat ini
      }
    }

    let labName: string | undefined;
    try {
      const labSnap = await getDoc(doc(db, 'labLocations', labId));
      const name = labSnap.data()?.name;
      if (typeof name === 'string' && name.trim()) labName = name.trim();
    } catch {
      // Abaikan bila detail lab tidak terbaca
    }

    const [scopedClassSnap, labSchedules] = await Promise.all([
      getFreshDocs(query(classes, where('courseName', 'in', scopeCourses.slice(0, 30)))).catch(
        () => null,
      ),
      schedulesForLabConflictCheck(labId, labName),
    ]);

    if (scopedClassSnap) {
      const routineConflict = findClassRoutineConflict(scopedClassSnap.docs.map(toClass), {
        labId,
        defaultWeekday,
        defaultStartTime,
        defaultEndTime,
        excludeClassId,
      });
      if (routineConflict) {
        throw new PracticumError(
          'SCHEDULE_CONFLICT',
          `Jadwal rutin bentrok dengan ${routineConflict.className} (${routineConflict.courseName}) di ${labName ?? 'ruang lab yang sama'} (${routineConflict.defaultStartTime}–${routineConflict.defaultEndTime}).`,
        );
      }
    }

    const scheduleConflict = findRoutineScheduleConflict(labSchedules, {
      labId,
      location: labName,
      defaultWeekday,
      defaultStartTime,
      defaultEndTime,
      excludeClassId,
    });
    if (scheduleConflict) {
      throw new PracticumError(
        'SCHEDULE_CONFLICT',
        await describeScheduleConflict(scheduleConflict, 'Jadwal rutin bentrok dengan'),
      );
    }
  }

  function currentAuthUid(): string | undefined {
    try {
      return getAuth(db.app).currentUser?.uid ?? undefined;
    } catch {
      return undefined;
    }
  }

  function sameStringList(left: readonly string[], right: readonly string[]): boolean {
    return left.length === right.length && left.every((item, index) => item === right[index]);
  }

  async function ensureSessionForSchedule(
    scheduleId: string,
    createdBy?: string,
  ): Promise<string> {
    return runTransaction(db, async (transaction) => {
      const scheduleRef = doc(schedules, scheduleId);
      const scheduleSnapshot = await transaction.get(scheduleRef);
      if (!scheduleSnapshot.exists())
        throw new PracticumError('NOT_FOUND', 'Jadwal praktikum tidak ditemukan.');
      const schedule = toSchedule(scheduleSnapshot);
      if (schedule.archivedAt)
        throw new PracticumError('INVALID_INPUT', 'Jadwal sudah diarsipkan.');

      const classRef = doc(classes, schedule.classId);
      const classSnapshot = await transaction.get(classRef);
      if (!classSnapshot.exists())
        throw new PracticumError('NOT_FOUND', 'Kelas tidak ditemukan.');
      const classItem = toClass(classSnapshot);

      const actorUid =
        createdBy?.trim() || currentAuthUid() || classItem.assistantIds[0] || '';
      if (!actorUid)
        throw new PracticumError('INVALID_INPUT', 'Pelaku pembuatan sesi tidak valid.');

      const sessionId = sessionIdForSchedule(scheduleId);
      const sessionRef = doc(sessions, sessionId);
      const existing = await transaction.get(sessionRef);
      if (existing.exists()) {
        const currentSession = toSession(existing);
        if (
          (currentSession.status === 'scheduled' || currentSession.status === 'open') &&
          (!sameStringList(currentSession.studentIds, classItem.studentIds) ||
            currentSession.startAt.toMillis() !== schedule.startAt.toMillis() ||
            currentSession.endAt.toMillis() !== schedule.endAt.toMillis())
        ) {
          transaction.update(sessionRef, {
            studentIds: classItem.studentIds,
            startAt: schedule.startAt,
            endAt: schedule.endAt,
            updatedAt: serverTimestamp(),
          });
        }
        return sessionId;
      }

      transaction.set(sessionRef, {
        scheduleId,
        classId: schedule.classId,
        studentIds: classItem.studentIds,
        startAt: schedule.startAt,
        endAt: schedule.endAt,
        status: 'scheduled',
        openedAt: null,
        closedAt: null,
        cancelledAt: null,
        openedBy: null,
        closedBy: null,
        cancelledBy: null,
        createdBy: actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return sessionId;
    });
  }

  async function syncActiveSessionStudents(classId: string): Promise<void> {
    let hadFailure = false;
    try {
      const [classSnapshot, sessionSnapshots] = await Promise.all([
        getDoc(doc(classes, classId)),
        getDocs(query(sessions, where('classId', '==', classId))),
      ]);
      if (!classSnapshot.exists()) return;
      const classItem = toClass(classSnapshot);
      await Promise.all(
        sessionSnapshots.docs.map(async (snapshot) => {
          const session = toSession(snapshot);
          if (
            (session.status === 'scheduled' || session.status === 'open') &&
            !sameStringList(session.studentIds, classItem.studentIds)
          ) {
            try {
              await updateDoc(doc(sessions, session.id), {
                studentIds: classItem.studentIds,
                updatedAt: serverTimestamp(),
              });
            } catch (cause) {
              hadFailure = true;
              console.warn(`syncActiveSessionStudents(${session.id}) dilewati:`, cause);
            }
          }
        }),
      );
    } catch (cause) {
      hadFailure = true;
      console.warn(`syncActiveSessionStudents(${classId}) dilewati:`, cause);
    }
    if (hadFailure && !useEmulators) {
      void syncClassSessionRostersOnCloudServer(classId);
    }
  }

  async function transitionSession(
    sessionId: string,
    next: 'open' | 'closed' | 'cancelled',
    actorId: string,
    now: Date = new Date(),
  ): Promise<void> {
    if (!actorId.trim())
      throw new PracticumError('INVALID_INPUT', 'Pelaku perubahan sesi tidak valid.');

    await runTransaction(db, async (transaction) => {
      const ref = doc(sessions, sessionId);
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists())
        throw new PracticumError('NOT_FOUND', 'Sesi praktikum tidak ditemukan.');
      const session = toSession(snapshot);
      const allowed =
        (next === 'open' && session.status === 'scheduled') ||
        (next === 'closed' && session.status === 'open') ||
        (next === 'cancelled' && (session.status === 'scheduled' || session.status === 'open'));
      if (!allowed)
        throw new PracticumError(
          'INVALID_TRANSITION',
          'Sesi hanya dapat dibuka saat statusnya Belum Dibuka.',
        );

      if (next === 'open') {
        const windowCheck = validateSessionOpenWindow(session, now);
        if (!windowCheck.ok) {
          throw new PracticumError('INVALID_TIME', windowCheck.message);
        }
      }

      const patch: Record<string, unknown> = {
        status: next,
        updatedAt: serverTimestamp(),
      };
      if (next === 'open') {
        const [classSnapshot, scheduleSnapshot] = await Promise.all([
          transaction.get(doc(classes, session.classId)),
          transaction.get(doc(schedules, session.scheduleId)),
        ]);
        if (!classSnapshot.exists()) throw new PracticumError('NOT_FOUND', 'Kelas penugasan tidak ditemukan.');
        if (!scheduleSnapshot.exists()) throw new PracticumError('NOT_FOUND', 'Jadwal penugasan tidak ditemukan.');
        const classItem = toClass(classSnapshot);
        const schedule = toSchedule(scheduleSnapshot);
        if (!schedule.labId) throw new PracticumError('INVALID_INPUT', 'Jadwal belum terhubung ke ID lab. Perbarui lokasi jadwal terlebih dahulu.');
        const [labSnapshot, settingsSnapshot] = await Promise.all([
          transaction.get(doc(db, 'labLocations', schedule.labId)),
          transaction.get(doc(db, 'courseLabSettings', courseLabKey(classItem.courseName))),
        ]);
        if (!labSnapshot.exists() || labSnapshot.data().archivedAt != null)
          throw new PracticumError('NOT_FOUND', 'Lab penugasan sudah tidak tersedia.');
        const lab = labSnapshot.data();
        if (typeof lab.latitude !== 'number' || typeof lab.longitude !== 'number' || typeof lab.radiusMeters !== 'number')
          throw new PracticumError('INVALID_INPUT', 'Koordinat atau radius lab penugasan tidak valid.');
        if (typeof lab.name !== 'string' || lab.name.trim().toLowerCase() !== schedule.location.trim().toLowerCase())
          throw new PracticumError('INVALID_INPUT', 'Nama lab pada jadwal tidak cocok dengan katalog lokasi. Perbarui jadwal sebelum membuka sesi.');
        const graceMinutes = settingsSnapshot.exists()
          ? (typeof settingsSnapshot.data().graceMinutes === 'number' ? settingsSnapshot.data().graceMinutes : null)
          : (typeof lab.graceMinutes === 'number' ? lab.graceMinutes : null);
        patch.studentIds = classItem.studentIds;
        patch.locationSnapshot = {
          labId: schedule.labId, name: lab.name,
          latitude: lab.latitude, longitude: lab.longitude, radiusMeters: lab.radiusMeters,
        };
        patch.policySnapshot = {
          graceMinutes,
          scheduledStartAt: schedule.startAt,
          courseId: classItem.courseId ?? courseLabKey(classItem.courseName),
          labId: schedule.labId,
        };
        patch.openedAt = serverTimestamp();
        patch.openedBy = actorId;
      }
      if (next === 'closed') {
        const classSnapshot = await transaction.get(doc(classes, session.classId));
        if (classSnapshot.exists()) {
          patch.studentIds = [...new Set([...session.studentIds, ...toClass(classSnapshot).studentIds])];
        }
        patch.closedAt = serverTimestamp();
        patch.closedBy = actorId;
      }
      if (next === 'cancelled') {
        patch.cancelledAt = serverTimestamp();
        patch.cancelledBy = actorId;
      }
      transaction.update(ref, patch);
    });

    const dispatchKind =
      next === 'open'
        ? 'session-opened'
        : next === 'closed'
          ? 'session-closed'
          : 'session-cancelled';
    void dispatchActivityNotification({ kind: dispatchKind, sessionId });
  }

  return {
    // SRS-06 — Class Management
    async getClass(classId: string): Promise<PracticumClass | null> {
      const snapshot = await getDoc(doc(classes, classId));
      return snapshot.exists() ? toClass(snapshot) : null;
    },

    async listClassesForAssistant(assistantId: string): Promise<PracticumClass[]> {
      return classesForAssistant(assistantId);
    },

    async listClassesForAslab(courseNames: string[]): Promise<PracticumClass[]> {
      if (courseNames.length === 0) return [];
      const result = await getDocs(query(classes, where('courseName', 'in', courseNames)));
      return result.docs.map(toClass).filter((item) => !item.archivedAt)
        .sort((left, right) => left.className.localeCompare(right.className));
    },

    async listClassesForPractitioner(userId: string): Promise<PracticumClass[]> {
      return classesForPractitioner(userId);
    },

    async createClass(input: PracticumClassInput, assistantId?: string): Promise<string> {
      const clean = validateClassInput(input);
      await assertNoClassRoutineConflict({
        courseName: clean.courseName,
        labId: clean.labId,
        defaultWeekday: clean.defaultWeekday,
        defaultStartTime: clean.defaultStartTime,
        defaultEndTime: clean.defaultEndTime,
      });
      const assistantIds = Array.from(new Set([...(clean.assistantIds ?? []), ...(assistantId ? [assistantId] : [])]));
      const ref = doc(classes);
      await setDoc(ref, {
        className: clean.className,
        courseName: clean.courseName,
        ...(clean.labId
          ? { labId: clean.labId, courseId: courseLabKey(clean.courseName) }
          : {}),
        ...(clean.defaultWeekday !== undefined && clean.defaultStartTime && clean.defaultEndTime
          ? {
              defaultWeekday: clean.defaultWeekday,
              defaultStartTime: clean.defaultStartTime,
              defaultEndTime: clean.defaultEndTime,
            }
          : {}),
        assistantIds,
        studentIds: [],
        memberIds: assistantIds,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        archivedAt: null,
      });
      return ref.id;
    },

    async listSchedulesForLab(labId: string, location?: string): Promise<PracticumSchedule[]> {
      return schedulesForLabConflictCheck(labId, location);
    },

    async checkLabSlotsConflict(
      labId: string,
      location: string,
      slots: readonly { title: string; startAt: Date; endAt: Date }[],
    ): Promise<void> {
      if (!labId || slots.length === 0) return;
      const labSchedules = await schedulesForLabConflictCheck(labId, location);
      for (const slot of slots) {
        const conflict = findScheduleConflict(labSchedules, {
          classId: '__pending_class__',
          labId,
          location,
          startAt: slot.startAt,
          endAt: slot.endAt,
        });
        if (conflict) {
          throw new PracticumError(
            'SCHEDULE_CONFLICT',
            await describeScheduleConflict(conflict, `${slot.title} bentrok dengan`),
          );
        }
      }
    },

    async updateClass(classId: string, input: PracticumClassInput): Promise<void> {
      const clean = validateClassInput(input);
      const existingSnap = await getDoc(doc(classes, classId));
      if (!existingSnap.exists()) throw new PracticumError('NOT_FOUND', 'Kelas tidak ditemukan.');
      const existingClass = toClass(existingSnap);
      await assertNoClassRoutineConflict({
        courseName: clean.courseName,
        labId: clean.labId ?? existingClass.labId,
        defaultWeekday: clean.defaultWeekday,
        defaultStartTime: clean.defaultStartTime,
        defaultEndTime: clean.defaultEndTime,
        excludeClassId: classId,
      });
      await runTransaction(db, async (transaction) => {
        const ref = doc(classes, classId);
        const snapshot = await transaction.get(ref);
        if (!snapshot.exists()) throw new PracticumError('NOT_FOUND', 'Kelas tidak ditemukan.');
        const current = toClass(snapshot);
        const patch: Record<string, unknown> = {
          className: clean.className,
          courseName: clean.courseName,
          updatedAt: serverTimestamp(),
        };
        if (clean.labId && !current.labId && !current.archivedAt) {
          patch.labId = clean.labId;
          patch.courseId = courseLabKey(clean.courseName);
        }
        if (clean.defaultWeekday !== undefined && clean.defaultStartTime && clean.defaultEndTime) {
          patch.defaultWeekday = clean.defaultWeekday;
          patch.defaultStartTime = clean.defaultStartTime;
          patch.defaultEndTime = clean.defaultEndTime;
        } else if (clean.clearDefaultSchedule && current.defaultWeekday !== undefined) {
          patch.defaultWeekday = deleteField();
          patch.defaultStartTime = deleteField();
          patch.defaultEndTime = deleteField();
        }
        if (clean.assistantIds) {
          patch.assistantIds = clean.assistantIds;
          patch.memberIds = Array.from(new Set([...clean.assistantIds, ...current.studentIds]));
        }
        transaction.update(ref, patch);
      });
    },

    async setRosterLab(classId: string, labId: string): Promise<void> {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(labId)) throw new PracticumError('INVALID_INPUT', 'ID lab tidak valid.');
      const ref = doc(classes, classId);
      await runTransaction(db, async (transaction) => {
        const [snapshot, labSnapshot] = await Promise.all([
          transaction.get(ref), transaction.get(doc(db, 'labLocations', labId)),
        ]);
        if (!snapshot.exists()) throw new PracticumError('NOT_FOUND', 'Kelas tidak ditemukan.');
        if (!labSnapshot.exists()) throw new PracticumError('NOT_FOUND', 'Lab tidak ditemukan.');
        const current = toClass(snapshot);
        if (current.archivedAt || (current.labId && current.labId !== labId)) {
          throw new PracticumError('INVALID_INPUT', 'Lab roster kelas ini sudah ditetapkan atau kelas telah diarsipkan.');
        }
        const settingsSnapshot = await transaction.get(doc(db, 'courseLabSettings', courseLabKey(current.courseName)));
        const lab = toLabLocation(labSnapshot.id, labSnapshot.data());
        const labIds = settingsSnapshot.exists() ? toSettings(settingsSnapshot.data()).labIds : undefined;
        if (!resolveCourseLabs([lab], current.courseName, labIds).length) {
          throw new PracticumError('INVALID_INPUT', 'Lab ini belum terhubung ke mata kuliah kelas.');
        }
        transaction.update(ref, { labId, courseId: courseLabKey(current.courseName), updatedAt: serverTimestamp() });
      });
    },

    async archiveClass(classId: string): Promise<void> {
      await updateDoc(doc(classes, classId), {
        archivedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      void dispatchActivityNotification({ kind: 'class-cancelled', classId });
    },

    // SRS-07 — Participant Management
    async listParticipants(classId: string, includeLeft = false): Promise<PracticumParticipant[]> {
      return listParticipantsForClass(classId, includeLeft);
    },

    async getParticipant(classId: string, userId: string): Promise<PracticumParticipant | null> {
      const snapshot = await getDoc(doc(participants, participantId(classId, userId)));
      return snapshot.exists() ? toParticipant(snapshot) : null;
    },

    async listParticipantsByIds(
      classId: string,
      userIds: readonly string[],
    ): Promise<PracticumParticipant[]> {
      return participantsByIds(classId, userIds);
    },

    async searchDirectoryUsers(term: string): Promise<PracticumDirectoryUser[]> {
      const normalized = term.trim();
      if (!normalized) return [];
      const [byNumber, byName] = await Promise.all([
        getDocs(
          query(
            userDirectory,
            where('role', '==', 'praktikan'),
            where('number', '>=', normalized),
            where('number', '<=', `${normalized}\uf8ff`),
            limit(10),
          ),
        ),
        getDocs(
          query(
            userDirectory,
            where('role', '==', 'praktikan'),
            where('name', '>=', normalized),
            where('name', '<=', `${normalized}\uf8ff`),
            limit(10),
          ),
        ),
      ]);
      const merged = new Map<string, PracticumDirectoryUser>();
      [...byNumber.docs, ...byName.docs].forEach((snapshot) => {
        const user = toDirectoryUser(snapshot);
        merged.set(user.uid, user);
      });
      return Array.from(merged.values()).sort((left, right) => left.name.localeCompare(right.name));
    },

    async resolvePractitionerByNumber(number: string): Promise<PracticumDirectoryUser> {
      const matches = await getDocsFromServer(query(userDirectory,
        where('number', '==', number), where('role', '==', 'praktikan'), limit(2)));
      if (matches.size > 1) throw new PracticumError('INVALID_INPUT', 'NIM cocok dengan lebih dari satu akun Praktikan.');
      if (matches.empty) {
        const existing = await getDocsFromServer(query(userDirectory, where('number', '==', number), limit(1)));
        throw new PracticumError('NOT_FOUND', existing.empty ? 'NIM tidak ditemukan. Periksa atau minta Praktikan mendaftar.'
          : 'Akun dengan NIM tersebut tidak berperan Praktikan.');
      }
      return toDirectoryUser(matches.docs[0]);
    },

    async addParticipant(input: PracticumParticipantInput, allowExisting = false): Promise<string> {
      const clean = validateParticipantInput(input);
      const addedId = await runTransaction(db, async (transaction) => {
        const classRef = doc(classes, clean.classId);
        const classSnapshot = await transaction.get(classRef);
        if (!classSnapshot.exists())
          throw new PracticumError('NOT_FOUND', 'Kelas tidak ditemukan.');
        const classItem = toClass(classSnapshot);
        if (classItem.archivedAt)
          throw new PracticumError('INVALID_INPUT', 'Kelas sudah diarsipkan.');

        const ref = doc(participants, participantId(clean.classId, clean.userId));
        const [existing, ...assistantDirSnaps] = await Promise.all([
          transaction.get(ref),
          ...classItem.assistantIds.map((id) => transaction.get(doc(userDirectory, id))),
        ]);
        const normalizedStudentNumber = clean.studentNumber.trim().toLowerCase();
        const isAssistantInClass =
          classItem.assistantIds.includes(clean.userId) ||
          assistantDirSnaps.some((snap) => {
            const number = snap.data()?.number;
            return typeof number === 'string' && number.trim().toLowerCase() === normalizedStudentNumber;
          });
        if (isAssistantInClass) {
          throw new PracticumError(
            'INVALID_INPUT',
            'Pengguna ini sudah menjadi Asprak di kelas ini dan tidak dapat ditambahkan sebagai Praktikan.',
          );
        }
        if (existing.exists()) {
          const participant = toParticipant(existing);
          if (!participant.leftAt) {
            if (!allowExisting) throw new PracticumError('DUPLICATE', 'Peserta sudah terdaftar pada kelas ini.');
          } else {
            transaction.update(ref, {
              leftAt: null,
              studentName: clean.studentName,
              studentNumber: clean.studentNumber,
            });
          }
        } else {
          transaction.set(ref, {
            classId: clean.classId,
            userId: clean.userId,
            studentName: clean.studentName,
            studentNumber: clean.studentNumber,
            joinedAt: serverTimestamp(),
            leftAt: null,
          });
        }

        if (!classItem.studentIds.includes(clean.userId)) {
          transaction.update(classRef, {
            studentIds: [...classItem.studentIds, clean.userId],
            memberIds: Array.from(new Set([...classItem.assistantIds, ...classItem.studentIds, clean.userId])),
            updatedAt: serverTimestamp(),
          });
        }
        return ref.id;
      });
      await syncActiveSessionStudents(clean.classId);
      return addedId;
    },

    async moveParticipant(fromId: string, toId: string, uid: string): Promise<void> {
      if (fromId === toId) throw new PracticumError('INVALID_INPUT', 'Pilih kelas tujuan yang berbeda.');
      await runTransaction(db, async (transaction) => {
        const sourceClass = doc(classes, fromId);
        const targetClass = doc(classes, toId);
        const source = doc(participants, participantId(fromId, uid));
        const target = doc(participants, participantId(toId, uid));
        const [fromSnapshot, toSnapshot, oldMembership, newMembership, directoryUser] = await Promise.all([
          transaction.get(sourceClass), transaction.get(targetClass), transaction.get(source),
          transaction.get(target), transaction.get(doc(userDirectory, uid)),
        ]);
        if (!fromSnapshot.exists() || !toSnapshot.exists()) throw new PracticumError('NOT_FOUND', 'Kelas asal atau tujuan tidak ditemukan.');
        const from = toClass(fromSnapshot);
        const to = toClass(toSnapshot);
        const old = oldMembership.data();
        const existing = newMembership.data();
        const person = directoryUser.data();
        const targetAssistantDirSnaps = await Promise.all(
          to.assistantIds.map((id) => transaction.get(doc(userDirectory, id))),
        );
        if (from.courseName !== to.courseName || from.archivedAt || to.archivedAt) {
          throw new PracticumError('INVALID_INPUT', 'Pilih kelas tujuan aktif dalam mata kuliah yang sama.');
        }
        if (old?.leftAt != null && !from.studentIds.includes(uid) && existing?.leftAt === null && to.studentIds.includes(uid)) return;
        if (!old || old.leftAt != null || !from.studentIds.includes(uid) || person?.role !== 'praktikan') {
          throw new PracticumError('NOT_FOUND', 'Keanggotaan Praktikan di lab asal sudah berubah.');
        }
        const normalizedMoveNumber = typeof person.number === 'string' ? person.number.trim().toLowerCase() : '';
        const isTargetAssistant =
          to.assistantIds.includes(uid) ||
          (normalizedMoveNumber !== '' &&
            targetAssistantDirSnaps.some((snap) => {
              const number = snap.data()?.number;
              return typeof number === 'string' && number.trim().toLowerCase() === normalizedMoveNumber;
            }));
        if (isTargetAssistant) {
          throw new PracticumError(
            'INVALID_INPUT',
            'Pengguna ini sudah menjadi Asprak di kelas tujuan dan tidak dapat dipindahkan sebagai Praktikan.',
          );
        }
        if (existing?.leftAt === null || to.studentIds.includes(uid)) {
          throw new PracticumError('DUPLICATE', 'Praktikan sudah aktif di lab tujuan.');
        }
        const now = serverTimestamp();
        transaction.update(source, { leftAt: now });
        const identity = { studentName: person.name, studentNumber: person.number, leftAt: null };
        if (existing) transaction.update(target, identity);
        else transaction.set(target, { ...identity, classId: toId, userId: uid, joinedAt: now });
        for (const [ref, item, students] of [
          [sourceClass, from, from.studentIds.filter((id) => id !== uid)],
          [targetClass, to, [...to.studentIds, uid]],
        ] as const) {
          transaction.update(ref, {
            studentIds: students, memberIds: [...new Set([...item.assistantIds, ...students])], updatedAt: now,
          });
        }
      });
      await Promise.all([syncActiveSessionStudents(fromId), syncActiveSessionStudents(toId)]);
    },

    async removeParticipant(classId: string, userId: string): Promise<void> {
      await runTransaction(db, async (transaction) => {
        const classRef = doc(classes, classId);
        const classSnapshot = await transaction.get(classRef);
        if (!classSnapshot.exists())
          throw new PracticumError('NOT_FOUND', 'Kelas tidak ditemukan.');
        const participantRef = doc(participants, participantId(classId, userId));
        const participantSnapshot = await transaction.get(participantRef);
        if (!participantSnapshot.exists())
          throw new PracticumError('NOT_FOUND', 'Peserta tidak ditemukan.');

        transaction.update(participantRef, { leftAt: serverTimestamp() });
        const classItem = toClass(classSnapshot);
        transaction.update(classRef, {
          studentIds: classItem.studentIds.filter((id) => id !== userId),
          memberIds: Array.from(new Set([...classItem.assistantIds, ...classItem.studentIds.filter((id) => id !== userId)])),
          updatedAt: serverTimestamp(),
        });
      });
      await syncActiveSessionStudents(classId);
    },

    // SRS-08 — Schedule Management
    async getSchedule(scheduleId: string): Promise<PracticumSchedule | null> {
      const snapshot = await getDoc(doc(schedules, scheduleId));
      return snapshot.exists() ? toSchedule(snapshot) : null;
    },

    async listSchedules(classId: string): Promise<PracticumSchedule[]> {
      const snapshot = await getDocs(
        query(schedules, where('classId', '==', classId), orderBy('startAt', 'asc')),
      );
      return snapshot.docs
        .map(toSchedule)
        .filter((item) => !item.archivedAt)
        .sort(byStartAt);
    },

    async listSchedulesForAssistant(assistantId: string): Promise<PracticumSchedule[]> {
      const assistantClasses = await classesForAssistant(assistantId);
      const snapshots = await Promise.all(
        assistantClasses.map((classItem) =>
          getDocs(
            query(schedules, where('classId', '==', classItem.id), orderBy('startAt', 'asc')),
          ),
        ),
      );
      return snapshots
        .flatMap((snapshot) => snapshot.docs.map(toSchedule))
        .filter((item) => !item.archivedAt)
        .sort(byStartAt);
    },

    async listSchedulesForPractitioner(userId: string): Promise<PracticumSchedule[]> {
      const classIds = await classIdsForPractitioner(userId);
      const snapshots = await Promise.all(
        classIds.map((classId) =>
          getDocs(query(schedules, where('classId', '==', classId), orderBy('startAt', 'asc'))),
        ),
      );
      return snapshots
        .flatMap((snapshot) => snapshot.docs.map(toSchedule))
        .filter((item) => !item.archivedAt)
        .sort(byStartAt);
    },

    async createSchedule(input: PracticumScheduleInput, createdBy?: string): Promise<string> {
      const clean = validateScheduleInput(input);
      const conflict = findScheduleConflict(
        await schedulesForConflictCheck(clean.classId, clean.labId, clean.location),
        {
          classId: clean.classId,
          labId: clean.labId,
          location: clean.location,
          startAt: clean.startAt,
          endAt: clean.endAt,
        },
      );
      if (conflict) {
        throw new PracticumError(
          'SCHEDULE_CONFLICT',
          await describeScheduleConflict(conflict, 'Jadwal bentrok dengan', clean.classId),
        );
      }

      const ref = doc(schedules);
      await setDoc(ref, {
        classId: clean.classId,
        title: clean.title,
        startAt: Timestamp.fromDate(clean.startAt),
        endAt: Timestamp.fromDate(clean.endAt),
        location: clean.location,
        ...(clean.labId ? { labId: clean.labId } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        archivedAt: null,
      });
      await ensureSessionForSchedule(ref.id, createdBy);
      return ref.id;
    },

    async updateSchedule(scheduleId: string, input: PracticumScheduleInput): Promise<void> {
      const clean = validateScheduleInput(input);
      const ref = doc(schedules, scheduleId);
      const nextStartAt = Timestamp.fromDate(clean.startAt);
      const nextEndAt = Timestamp.fromDate(clean.endAt);
      const snapshot = await getDoc(ref);
      if (!snapshot.exists()) throw new PracticumError('NOT_FOUND', 'Jadwal praktikum tidak ditemukan.');
      const current = toSchedule(snapshot);
      if (clean.classId !== current.classId)
        throw new PracticumError('INVALID_INPUT', 'Kelas jadwal tidak dapat diubah.');
      if (current.labId && !clean.labId && clean.location !== current.location)
        throw new PracticumError('INVALID_INPUT', 'Pilih ID lab saat mengganti lokasi jadwal.');

      const conflict = findScheduleConflict(
        await schedulesForConflictCheck(current.classId, clean.labId, clean.location),
        {
          classId: current.classId,
          labId: clean.labId,
          location: clean.location,
          startAt: clean.startAt,
          endAt: clean.endAt,
          excludeScheduleId: scheduleId,
        },
      );
      if (conflict) {
        throw new PracticumError(
          'SCHEDULE_CONFLICT',
          await describeScheduleConflict(conflict, 'Jadwal bentrok dengan', current.classId),
        );
      }

      await updateDoc(ref, {
        title: clean.title,
        startAt: nextStartAt,
        endAt: nextEndAt,
        location: clean.location,
        ...(clean.labId ? { labId: clean.labId } : {}),
        updatedAt: serverTimestamp(),
      });

      const sessionRef = doc(sessions, sessionIdForSchedule(scheduleId));
      const [sessionSnapshot, classSnapshot] = await Promise.all([
        getDoc(sessionRef),
        getDoc(doc(classes, current.classId)),
      ]);
      if (sessionSnapshot.exists() && classSnapshot.exists()) {
        const session = toSession(sessionSnapshot);
        if (session.status === 'scheduled' || session.status === 'open') {
          await updateDoc(sessionRef, {
            studentIds: toClass(classSnapshot).studentIds,
            startAt: nextStartAt,
            endAt: nextEndAt,
            updatedAt: serverTimestamp(),
          });
        }
      }

      void dispatchActivityNotification({
        kind: 'schedule-changed',
        scheduleId,
        previous: {
          title: current.title,
          startAtMs: current.startAt.toMillis(),
          endAtMs: current.endAt.toMillis(),
          location: current.location,
        },
      });
    },

    async archiveSchedule(scheduleId: string): Promise<void> {
      await updateDoc(doc(schedules, scheduleId), {
        archivedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      void dispatchActivityNotification({ kind: 'schedule-cancelled', scheduleId });
    },

    async deleteSchedule(scheduleId: string): Promise<void> {
      if (useEmulators) {
        const callDeleteSchedule = httpsCallable<{ scheduleId: string }, { ok: boolean }>(
          getFirebaseFunctions(),
          'deleteSchedule',
        );
        await callDeleteSchedule({ scheduleId });
        return;
      }
      await deleteScheduleOnCloudServer(scheduleId);
    },

    // SRS-09 — Practicum Session Management
    async getSession(sessionId: string): Promise<PracticumSession | null> {
      const snapshot = await getDoc(doc(sessions, sessionId));
      return snapshot.exists() ? toSession(snapshot) : null;
    },

    async listSessions(classId: string): Promise<PracticumSession[]> {
      const [sessionSnapshot, scheduleSnapshot] = await Promise.all([
        getDocs(query(sessions, where('classId', '==', classId), orderBy('startAt', 'asc'))),
        getDocs(query(schedules, where('classId', '==', classId))),
      ]);
      const archivedScheduleIds = new Set(
        scheduleSnapshot.docs
          .map(toSchedule)
          .filter((item) => item.archivedAt !== null)
          .map((item) => item.id),
      );
      return sessionSnapshot.docs
        .map(toSession)
        .filter((item) => !archivedScheduleIds.has(item.scheduleId))
        .sort(byStartAt);
    },

    async listSessionsForAssistant(assistantId: string): Promise<PracticumSession[]> {
      const assistantClasses = await classesForAssistant(assistantId);
      const [sessionSnapshots, scheduleSnapshots] = await Promise.all([
        Promise.all(
          assistantClasses.map((classItem) =>
            getDocs(
              query(sessions, where('classId', '==', classItem.id), orderBy('startAt', 'asc')),
            ),
          ),
        ),
        Promise.all(
          assistantClasses.map((classItem) =>
            getDocs(query(schedules, where('classId', '==', classItem.id))),
          ),
        ),
      ]);
      const archivedScheduleIds = new Set(
        scheduleSnapshots
          .flatMap((snapshot) => snapshot.docs.map(toSchedule))
          .filter((item) => item.archivedAt !== null)
          .map((item) => item.id),
      );
      return sessionSnapshots
        .flatMap((snapshot) => snapshot.docs.map(toSession))
        .filter((item) => !archivedScheduleIds.has(item.scheduleId))
        .sort(byStartAt);
    },

    async listSessionsForPractitioner(userId: string): Promise<PracticumSession[]> {
      const classIds = await classIdsForPractitioner(userId);
      const [sessionSnapshots, scheduleSnapshots] = await Promise.all([
        Promise.all(
          classIds.map((classId) =>
            getDocs(query(sessions, where('classId', '==', classId), orderBy('startAt', 'asc'))),
          ),
        ),
        Promise.all(
          classIds.map((classId) => getDocs(query(schedules, where('classId', '==', classId)))),
        ),
      ]);
      const archivedScheduleIds = new Set(
        scheduleSnapshots
          .flatMap((snapshot) => snapshot.docs.map(toSchedule))
          .filter((item) => item.archivedAt !== null)
          .map((item) => item.id),
      );
      return sessionSnapshots
        .flatMap((snapshot) => snapshot.docs.map(toSession))
        .filter((item) => !archivedScheduleIds.has(item.scheduleId))
        .sort(byStartAt);
    },

    async listPractitionerHistoryData(userId: string): Promise<{
      classes: PracticumClass[];
      schedules: PracticumSchedule[];
      sessions: PracticumSession[];
    }> {
      const sessionSnapshot = await getDocs(query(sessions, where('studentIds', 'array-contains', userId)));
      const sessionItems = sessionSnapshot.docs.map(toSession).sort(byStartAt);
      const classIds = [...new Set(sessionItems.map((item) => item.classId))];
      const scheduleIds = [...new Set(sessionItems.map((item) => item.scheduleId))];
      const [classSnapshots, scheduleSnapshots] = await Promise.all([
        Promise.all(classIds.map((classId) => getDoc(doc(classes, classId)))),
        Promise.all(scheduleIds.map((scheduleId) => getDoc(doc(schedules, scheduleId)))),
      ]);
      const classItems = classSnapshots.filter((item) => item.exists()).map(toClass);
      const scheduleItems = scheduleSnapshots.filter((item) => item.exists()).map(toSchedule);
      const archivedScheduleIds = new Set(scheduleItems.filter((item) => item.archivedAt).map((item) => item.id));
      return {
        classes: classItems,
        schedules: scheduleItems.filter((item) => !item.archivedAt),
        sessions: sessionItems.filter((item) => !archivedScheduleIds.has(item.scheduleId)),
      };
    },

    async createSessionFromSchedule(scheduleId: string, createdBy: string): Promise<string> {
      return ensureSessionForSchedule(scheduleId, createdBy);
    },

    openSession(sessionId: string, actorId: string, now?: Date): Promise<void> {
      return transitionSession(sessionId, 'open', actorId, now);
    },

    closeSession(sessionId: string, actorId: string): Promise<void> {
      return transitionSession(sessionId, 'closed', actorId);
    },

    cancelSession(sessionId: string, actorId: string): Promise<void> {
      return transitionSession(sessionId, 'cancelled', actorId);
    },

    // SRS-10 — Practicum Attendance
    async getAttendance(sessionId: string, userId: string): Promise<PracticumAttendance | null> {
      const snapshot = await getDoc(doc(attendances, attendanceId(sessionId, userId)));
      return snapshot.exists() ? toAttendance(snapshot) : null;
    },

    async listAttendance(sessionId: string): Promise<PracticumAttendance[]> {
      const sessionSnapshot = await getDoc(doc(sessions, sessionId));
      if (!sessionSnapshot.exists())
        throw new PracticumError('NOT_FOUND', 'Sesi praktikum tidak ditemukan.');
      return listAttendanceForSession(toSession(sessionSnapshot));
    },

    async listPermissions(sessionId: string, classId: string): Promise<PracticumPermission[]> {
      const snapshot = await getDocs(
        query(permissions, where('sessionId', '==', sessionId), where('classId', '==', classId)),
      );
      return snapshot.docs.map(toPermission);
    },

    async listAttendanceOverrides(sessionId: string, classId: string): Promise<PracticumAttendanceOverride[]> {
      const snapshot = await getDocs(query(
        attendanceOverrides,
        where('sessionId', '==', sessionId),
        where('classId', '==', classId),
      ));
      return snapshot.docs.map(toAttendanceOverride);
    },

    async getOwnAttendanceOverride(sessionId: string, userId: string): Promise<PracticumAttendanceOverride | null> {
      const snapshot = await getDoc(doc(attendanceOverrides, attendanceId(sessionId, userId)));
      return snapshot.exists() ? toAttendanceOverride(snapshot) : null;
    },

    async setAttendanceOverride(sessionId: string, classId: string, userId: string, status: AttendanceOverrideStatus, reason: string): Promise<void> {
      const assistantId = getAuth(db.app).currentUser?.uid;
      if (!assistantId) throw new PracticumError('FORBIDDEN', 'Silakan login sebagai asisten.');
      const cleanReason = reason.trim();
      if (cleanReason.length < 3 || cleanReason.length > 500)
        throw new PracticumError('INVALID_INPUT', 'Alasan harus terdiri dari 3–500 karakter.');
      const ref = doc(attendanceOverrides, attendanceId(sessionId, userId));
      const actionId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      await runTransaction(db, async (transaction) => {
        const attendanceRef = doc(attendances, attendanceId(sessionId, userId));
        const permissionRef = doc(permissions, attendanceId(sessionId, userId));
        const [sessionSnapshot, participantSnapshot, overrideSnapshot, attendanceSnapshot, permissionSnapshot] = await Promise.all([
          transaction.get(doc(sessions, sessionId)),
          transaction.get(doc(participants, participantId(classId, userId))),
          transaction.get(ref),
          transaction.get(attendanceRef),
          transaction.get(permissionRef),
        ]);
        if (!sessionSnapshot.exists() || toSession(sessionSnapshot).classId !== classId)
          throw new PracticumError('NOT_FOUND', 'Sesi tidak ditemukan pada kelas tersebut.');
        const session = toSession(sessionSnapshot);
        if (!['open', 'closed'].includes(session.status))
          throw new PracticumError('SESSION_NOT_OPEN', 'Status kehadiran manual hanya dapat diubah pada sesi yang sudah dibuka.');
        const scheduleSnapshot = await transaction.get(doc(schedules, session.scheduleId));
        if (!scheduleSnapshot.exists())
          throw new PracticumError('NOT_FOUND', 'Jadwal kegiatan tidak ditemukan.');
        const scheduleData = scheduleSnapshot.data();
        if (scheduleData.deletedAt || scheduleData.archivedAt)
          throw new PracticumError(
            'INVALID_TRANSITION',
            'Jadwal kegiatan ini sudah dihapus atau diarsipkan sehingga status presensi tidak dapat diubah.',
          );
        if (!participantSnapshot.exists() || toParticipant(participantSnapshot).leftAt)
          throw new PracticumError('NOT_ENROLLED', 'Praktikan tidak terdaftar aktif pada kelas ini.');
        const beforeStatus: AttendanceOverrideStatus = overrideSnapshot.exists()
          ? (overrideSnapshot.data().status as AttendanceOverrideStatus)
          : attendanceSnapshot.exists()
            ? 'present'
            : permissionSnapshot.data()?.status === 'approved'
              ? 'excused'
              : permissionSnapshot.data()?.status === 'pending'
                ? 'pending'
                : session.status === 'closed' ? 'absent' : 'pending';
        const version = overrideSnapshot.exists() && typeof overrideSnapshot.data().version === 'number'
          ? overrideSnapshot.data().version + 1
          : 1;
        const now = serverTimestamp();
        transaction.set(ref, {
          sessionId, classId, userId, status, beforeStatus, reason: cleanReason,
          source: 'assistant-manual', updatedBy: assistantId, actionId, version,
          createdAt: overrideSnapshot.exists() ? overrideSnapshot.data().createdAt : now,
          updatedAt: now,
        });
        transaction.set(doc(db, 'attendanceManualChanges', actionId), {
          actionId, version, action: 'status-change', source: 'assistant-manual',
          sessionId, classId, userId, actorId: assistantId, beforeStatus,
          afterStatus: status, reason: cleanReason, createdAt: now,
        });
      });
      void dispatchActivityNotification({
        kind: 'attendance-manual-updated',
        overrideId: attendanceId(sessionId, userId),
      });
    },

    subscribeToClass(
      classId: string,
      onChange: SubscriptionListener,
      onError?: SubscriptionErrorHandler,
    ) {
      return subscribeToDocument(doc(classes, classId), onChange, onError);
    },

    subscribeToClassesForAssistant(
      assistantId: string,
      onChange: SubscriptionListener,
      onError?: SubscriptionErrorHandler,
    ) {
      return subscribeToMemberClasses(assistantId, 'assistantIds', onChange, onError);
    },

    subscribeToClassesForMember(
      memberId: string,
      onChange: SubscriptionListener,
      onError?: SubscriptionErrorHandler,
    ) {
      return subscribeToMemberClasses(memberId, 'studentIds', onChange, onError);
    },

    subscribeToMapActivity(
      uid: string,
      asAssistant: boolean,
      onChange: (data: { classes: PracticumClass[]; schedules: PracticumSchedule[]; sessions: PracticumSession[] }, fromCache: boolean) => void,
      onError: SubscriptionErrorHandler,
      aslabCourses?: readonly string[],
    ) {
      type ClassActivity = {
        schedules?: PracticumSchedule[];
        sessions?: PracticumSession[];
        scheduleCache: boolean;
        sessionCache: boolean;
        stop: (() => void)[];
      };
      const feeds = new Map<string, ClassActivity>();
      let visibleClasses: PracticumClass[] = [];
      let classCache = true;
      let active = true;
      let failed = false;

      function emit() {
        if (!active || failed) return;
        const entries = [...feeds.values()];
        if (entries.some((entry) => !entry.schedules || !entry.sessions)) return;
        onChange({
          classes: visibleClasses,
          schedules: entries.flatMap((entry) => entry.schedules ?? []),
          sessions: entries.flatMap((entry) => entry.sessions ?? []),
        }, classCache || entries.some((entry) => entry.scheduleCache || entry.sessionCache));
      }

      function fail(error: Error) {
        if (active && !failed) {
          failed = true;
          onError(error);
        }
      }

      if (aslabCourses !== undefined && aslabCourses.length === 0) {
        onChange({ classes: [], schedules: [], sessions: [] }, false);
        return () => {};
      }

      const classQuery = aslabCourses !== undefined
        ? query(classes, where('courseName', 'in', aslabCourses.slice(0, 30)))
        : query(classes, where(asAssistant ? 'assistantIds' : 'studentIds', 'array-contains', uid));

      const stopClasses = onSnapshot(
        classQuery,
        { includeMetadataChanges: true },
        (snapshot) => {
          if (!active || failed) return;
          classCache = snapshot.metadata.fromCache;
          visibleClasses = snapshot.docs.map(toClass).filter((course) => !course.archivedAt
            && (aslabCourses !== undefined
              ? aslabCourses.includes(course.courseName)
              : (asAssistant ? course.assistantIds : course.studentIds).includes(uid)));
          const visibleIds = new Set(visibleClasses.map((course) => course.id));
          for (const [id, feed] of feeds) {
            if (visibleIds.has(id)) continue;
            feeds.delete(id);
            feed.stop.forEach((unsubscribe) => unsubscribe());
          }
          for (const id of visibleIds) {
            if (feeds.has(id)) continue;
            const feed: ClassActivity = { scheduleCache: true, sessionCache: true, stop: [] };
            feeds.set(id, feed);
            feed.stop.push(onSnapshot(
              query(schedules, where('classId', '==', id), orderBy('startAt', 'asc')),
              { includeMetadataChanges: true },
              (update) => {
                if (feeds.get(id) !== feed || !active) return;
                feed.schedules = update.docs.map(toSchedule);
                feed.scheduleCache = update.metadata.fromCache;
                emit();
              },
              (error) => { if (feeds.get(id) === feed) fail(error); },
            ));
            feed.stop.push(onSnapshot(
              query(sessions, where('classId', '==', id), orderBy('startAt', 'asc')),
              { includeMetadataChanges: true },
              (update) => {
                if (feeds.get(id) !== feed || !active) return;
                feed.sessions = update.docs.map(toSession);
                feed.sessionCache = update.metadata.fromCache;
                emit();
              },
              (error) => { if (feeds.get(id) === feed) fail(error); },
            ));
          }
          emit();
        },
        fail,
      );

      return () => {
        active = false;
        stopClasses();
        for (const feed of feeds.values()) feed.stop.forEach((unsubscribe) => unsubscribe());
        feeds.clear();
      };
    },

    subscribeToAdminMapActivity(
      adminUid: string,
      onChange: (data: { classes: PracticumClass[]; schedules: PracticumSchedule[]; sessions: PracticumSession[] }, fromCache: boolean) => void,
      onError: SubscriptionErrorHandler,
    ) {
      type CourseClassesFeed = {
        classes?: PracticumClass[];
        fromCache: boolean;
        stop: () => void;
      };
      type ClassActivityFeed = {
        schedules?: PracticumSchedule[];
        sessions?: PracticumSession[];
        scheduleCache: boolean;
        sessionCache: boolean;
        stop: (() => void)[];
      };
      const courseFeeds = new Map<string, CourseClassesFeed>();
      const classFeeds = new Map<string, ClassActivityFeed>();
      let scopedCourses: string[] | null = null;
      let scopeCache = true;
      let active = true;
      let failed = false;

      function fail(error: Error) {
        if (active && !failed) {
          failed = true;
          onError(error);
        }
      }

      function visibleClasses(): PracticumClass[] {
        const byId = new Map<string, PracticumClass>();
        for (const feed of courseFeeds.values()) {
          for (const course of feed.classes ?? []) {
            if (!course.archivedAt) byId.set(course.id, course);
          }
        }
        return [...byId.values()];
      }

      function emit() {
        if (!active || failed || scopedCourses === null) return;
        const courseEntries = [...courseFeeds.values()];
        if (courseEntries.some((entry) => entry.classes === undefined)) return;
        const activityEntries = [...classFeeds.values()];
        if (activityEntries.some((entry) => !entry.schedules || !entry.sessions)) return;
        onChange(
          {
            classes: visibleClasses(),
            schedules: activityEntries.flatMap((entry) => entry.schedules ?? []),
            sessions: activityEntries.flatMap((entry) => entry.sessions ?? []),
          },
          scopeCache ||
            courseEntries.some((entry) => entry.fromCache) ||
            activityEntries.some((entry) => entry.scheduleCache || entry.sessionCache),
        );
      }

      function syncClassFeeds() {
        const current = visibleClasses();
        const visibleIds = new Set(current.map((course) => course.id));
        for (const [id, feed] of classFeeds) {
          if (visibleIds.has(id)) continue;
          classFeeds.delete(id);
          feed.stop.forEach((unsubscribe) => unsubscribe());
        }
        for (const id of visibleIds) {
          if (classFeeds.has(id)) continue;
          const feed: ClassActivityFeed = { scheduleCache: true, sessionCache: true, stop: [] };
          classFeeds.set(id, feed);
          feed.stop.push(
            onSnapshot(
              query(schedules, where('classId', '==', id), orderBy('startAt', 'asc')),
              { includeMetadataChanges: true },
              (update) => {
                if (classFeeds.get(id) !== feed || !active) return;
                feed.schedules = update.docs.map(toSchedule);
                feed.scheduleCache = update.metadata.fromCache;
                emit();
              },
              (error) => {
                if (classFeeds.get(id) === feed) fail(error);
              },
            ),
          );
          feed.stop.push(
            onSnapshot(
              query(sessions, where('classId', '==', id), orderBy('startAt', 'asc')),
              { includeMetadataChanges: true },
              (update) => {
                if (classFeeds.get(id) !== feed || !active) return;
                feed.sessions = update.docs.map(toSession);
                feed.sessionCache = update.metadata.fromCache;
                emit();
              },
              (error) => {
                if (classFeeds.get(id) === feed) fail(error);
              },
            ),
          );
        }
        emit();
      }

      const stopScope = onSnapshot(
        doc(db, 'aslabScopes', adminUid),
        { includeMetadataChanges: true },
        (snapshot) => {
          if (!active || failed) return;
          scopeCache = snapshot.metadata.fromCache;
          const raw: unknown = snapshot.data()?.courseNames;
          scopedCourses = Array.isArray(raw)
            ? [...new Set(raw.filter((value): value is string => typeof value === 'string' && value.trim().length > 0))]
            : [];
          const desired = new Set(scopedCourses);
          for (const [courseName, feed] of courseFeeds) {
            if (desired.has(courseName)) continue;
            courseFeeds.delete(courseName);
            feed.stop();
          }
          for (const courseName of desired) {
            if (courseFeeds.has(courseName)) continue;
            const feed: CourseClassesFeed = { fromCache: true, stop: () => {} };
            courseFeeds.set(courseName, feed);
            feed.stop = onSnapshot(
              query(classes, where('courseName', '==', courseName)),
              { includeMetadataChanges: true },
              (update) => {
                if (courseFeeds.get(courseName) !== feed || !active) return;
                feed.classes = update.docs.map(toClass);
                feed.fromCache = update.metadata.fromCache;
                syncClassFeeds();
              },
              (error) => {
                if (courseFeeds.get(courseName) === feed) fail(error);
              },
            );
          }
          syncClassFeeds();
        },
        fail,
      );

      return () => {
        active = false;
        stopScope();
        for (const feed of courseFeeds.values()) feed.stop();
        courseFeeds.clear();
        for (const feed of classFeeds.values()) feed.stop.forEach((unsubscribe) => unsubscribe());
        classFeeds.clear();
      };
    },

    subscribeToScheduleOverview(
      memberId: string,
      onChange: SubscriptionListener,
      onError?: SubscriptionErrorHandler,
      asAssistant = true,
    ) {
      let stopClassQueries: (() => void)[] = [];
      let activeClassKey: string | null = null;
      const cacheStates = new Map<string, boolean>();
      const emit = () => {
        onChange(Array.from(cacheStates.values()).some(Boolean));
      };
      const listen = (key: string, target: Query<DocumentData>) =>
        subscribeToQuery(
          target,
          (fromCache) => {
            cacheStates.set(key, fromCache);
            emit();
          },
          onError,
        );

      const stopClasses = onSnapshot(
        query(classes, where(asAssistant ? 'assistantIds' : 'studentIds', 'array-contains', memberId)),
        { includeMetadataChanges: true },
        (snapshot) => {
          cacheStates.set('classes', snapshot.metadata.fromCache);
          const classIds = snapshot.docs.map((item) => item.id).sort();
          const key = classIds.join('|');
          if (key !== activeClassKey) {
            activeClassKey = key;
            stopClassQueries.forEach((stop) => stop());
            for (const cacheKey of [...cacheStates.keys()]) {
              if (cacheKey !== 'classes') cacheStates.delete(cacheKey);
            }
            stopClassQueries = classIds.flatMap((classId) => [
              listen(
                `schedules:${classId}`,
                query(schedules, where('classId', '==', classId), orderBy('startAt', 'asc')),
              ),
              listen(
                `sessions:${classId}`,
                query(sessions, where('classId', '==', classId), orderBy('startAt', 'asc')),
              ),
              listen(
                `attendance:${classId}`,
                query(
                  attendances,
                  where('classId', '==', classId),
                  ...(snapshot.docs
                    .find((item) => item.id === classId)
                    ?.data()
                    .assistantIds.includes(memberId)
                    ? []
                    : [where('userId', '==', memberId)]),
                ),
              ),
              listen(
                `permissions:${classId}`,
                query(
                  permissions,
                  where('classId', '==', classId),
                  ...(snapshot.docs
                    .find((item) => item.id === classId)
                    ?.data()
                    .assistantIds.includes(memberId)
                    ? []
                    : [where('userId', '==', memberId)]),
                ),
              ),
            ]);
          }
          emit();
        },
        onError,
      );

      return () => {
        stopClasses();
        stopClassQueries.forEach((stop) => stop());
      };
    },

    subscribeToSchedules(
      classId: string,
      onChange: SubscriptionListener,
      onError?: SubscriptionErrorHandler,
    ) {
      return subscribeToQuery(
        query(schedules, where('classId', '==', classId), orderBy('startAt', 'asc')),
        onChange,
        onError,
      );
    },

    subscribeToSessions(
      classId: string,
      onChange: SubscriptionListener,
      onError?: SubscriptionErrorHandler,
    ) {
      return subscribeToQuery(
        query(sessions, where('classId', '==', classId), orderBy('startAt', 'asc')),
        onChange,
        onError,
      );
    },

    subscribeToParticipants(
      classId: string,
      onChange: SubscriptionListener,
      onError?: SubscriptionErrorHandler,
    ) {
      return subscribeToQuery(
        query(participants, where('classId', '==', classId)),
        onChange,
        onError,
      );
    },

    subscribeToSession(
      sessionId: string,
      onChange: SubscriptionListener,
      onError?: SubscriptionErrorHandler,
    ) {
      return subscribeToDocument(doc(sessions, sessionId), onChange, onError);
    },

    subscribeToOwnAttendance(
      sessionId: string,
      userId: string,
      onChange: SubscriptionListener,
      onError?: SubscriptionErrorHandler,
    ) {
      return subscribeToDocument(
        doc(attendances, attendanceId(sessionId, userId)),
        onChange,
        onError,
      );
    },

    subscribeToOwnAttendanceOverride(
      sessionId: string,
      userId: string,
      onChange: SubscriptionListener,
      onError?: SubscriptionErrorHandler,
    ) {
      return subscribeToDocument(doc(attendanceOverrides, attendanceId(sessionId, userId)), onChange, onError);
    },

    subscribeToRecap(
      sessionId: string,
      onChange: SubscriptionListener,
      onError?: SubscriptionErrorHandler,
    ) {
      let stopAttendance: (() => void) | undefined;
      let stopPermissions: (() => void) | undefined;
      let stopOverrides: (() => void) | undefined;
      let stopRoster: (() => void) | undefined;
      let lastClassId: string | null = null;
      const cacheStates = new Map<string, boolean>();
      const emit = () => {
        onChange(Array.from(cacheStates.values()).some(Boolean));
      };

      const stopSession = onSnapshot(
        doc(sessions, sessionId),
        { includeMetadataChanges: true },
        (snapshot) => {
          cacheStates.set('session', snapshot.metadata.fromCache);
          if (!snapshot.exists()) {
            stopAttendance?.();
            stopPermissions?.();
            stopOverrides?.();
            stopRoster?.();
            stopRoster = undefined;
            cacheStates.delete('roster');
            stopAttendance = undefined;
            stopPermissions = undefined;
            stopOverrides = undefined;
            lastClassId = null;
            cacheStates.delete('attendance');
            cacheStates.delete('permissions');
            cacheStates.delete('overrides');
            emit();
            return;
          }
          const session = toSession(snapshot);
          if (session.classId !== lastClassId) {
            lastClassId = session.classId;
            stopAttendance?.();
            stopPermissions?.();
            stopOverrides?.();
            stopRoster?.();
            stopRoster = subscribeToDocument(doc(classes, session.classId), (fromCache) => {
              cacheStates.set('roster', fromCache);
              emit();
            }, onError);
            stopAttendance = subscribeToQuery(
              query(
                attendances,
                where('sessionId', '==', sessionId),
                where('classId', '==', session.classId),
              ),
              (fromCache) => {
                cacheStates.set('attendance', fromCache);
                emit();
              },
              onError,
            );
            stopPermissions = subscribeToQuery(
              query(
                permissions,
                where('sessionId', '==', sessionId),
                where('classId', '==', session.classId),
              ),
              (fromCache) => {
                cacheStates.set('permissions', fromCache);
                emit();
              },
              onError,
            );
            stopOverrides = subscribeToQuery(
              query(attendanceOverrides, where('sessionId', '==', sessionId), where('classId', '==', session.classId)),
              (fromCache) => {
                cacheStates.set('overrides', fromCache);
                emit();
              },
              onError,
            );
          }
          emit();
        },
        onError,
      );

      return () => {
        stopSession();
        stopAttendance?.();
        stopPermissions?.();
        stopOverrides?.();
        stopRoster?.();
      };
    },

    async listRecap(sessionId: string): Promise<PracticumRecapEntry[]> {
      const sessionSnapshot = await getDoc(doc(sessions, sessionId));
      if (!sessionSnapshot.exists())
        throw new PracticumError('NOT_FOUND', 'Sesi praktikum tidak ditemukan.');
      const session = toSession(sessionSnapshot);
      const [activeClass, attendance, permissionsList, overrides] = await Promise.all([
        session.status === 'scheduled' || session.status === 'open' ? getDoc(doc(classes, session.classId)) : undefined,
        listAttendanceForSession(session),
        listPermissionsForSession(session),
        getDocs(query(attendanceOverrides, where('sessionId', '==', session.id), where('classId', '==', session.classId))),
      ]);
      const currentRoster = activeClass?.exists() ? toClass(activeClass).studentIds : session.studentIds;
      const participantIds = [...new Set([
        ...currentRoster, ...attendance.map((item) => item.userId),
        ...permissionsList.map((item) => item.userId), ...overrides.docs.map((item) => toAttendanceOverride(item).userId),
      ])];
      const participants = await participantsByIds(session.classId, participantIds);
      const attendanceByUser = new Map(attendance.map((item) => [item.userId, item]));
      const permissionByUser = new Map(permissionsList.map((item) => [item.userId, item]));
      const overrideByUser = new Map(overrides.docs.map((snapshot) => {
        const override = toAttendanceOverride(snapshot);
        return [override.userId, override] as const;
      }));
      return participants.map((participant) => {
        const attendanceRecord = attendanceByUser.get(participant.userId) ?? null;
        const permission = permissionByUser.get(participant.userId) ?? null;
        const override = overrideByUser.get(participant.userId) ?? null;
        return {
          participant,
          attendance: attendanceRecord,
          permission,
          status: deriveRecapStatus(attendanceRecord, permission, session.status, override),
        };
      });
    },

    async recordAttendanceWithResult(
      sessionId: string,
      userId: string,
      location: { latitude: number; longitude: number; accuracy: number | null },
      labLocationId: string,
      attendanceCode: string,
      classId?: string,
    ): Promise<AttendanceSubmitResult & { attendanceId: string }> {
      if (!location || !Number.isFinite(location.latitude) || !Number.isFinite(location.longitude))
        throw new PracticumError('INVALID_INPUT', 'Koordinat perangkat belum tersedia. Presensi tidak dapat dicatat.');
      const cleanAttendanceCode = attendanceCode?.trim().toUpperCase();
      if (!cleanAttendanceCode) throw new PracticumError('INVALID_INPUT', 'Barcode presensi tidak valid.');
      void labLocationId;
      const submitted = await submitAttendanceToServer({
        sessionId,
        classId,
        attendanceCode: cleanAttendanceCode,
        location,
      });
      return {
        ...submitted,
        attendanceId: attendanceId(sessionId, userId),
      };
    },

    async recordAttendance(
      sessionId: string,
      userId: string,
      location: { latitude: number; longitude: number; accuracy: number | null },
      labLocationId: string,
      attendanceCode: string,
      classId?: string,
    ): Promise<string> {
      const submitted = await this.recordAttendanceWithResult(
        sessionId,
        userId,
        location,
        labLocationId,
        attendanceCode,
        classId,
      );
      return submitted.attendanceId;
    },
  };
}

export type PracticumRepository = ReturnType<typeof createPracticumRepository>;
