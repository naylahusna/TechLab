import { courseLabKey, labHasName } from '../assistant/lab-location-policy';
import type { PaymentBill } from '../payment/types';

export const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

export type DashboardPeriod = 'day' | 'week' | 'month';

export const dashboardPeriodOptions: readonly { key: DashboardPeriod; label: string }[] = [
  { key: 'day', label: 'Hari ini' },
  { key: 'week', label: 'Minggu ini' },
  { key: 'month', label: 'Bulan ini' },
];

export type TimestampLike = Date | number | { toMillis: () => number } | null | undefined;

export type DashboardLabInput = {
  id: string;
  name: string;
  building?: string;
  previousNames?: readonly string[];
  legacyCourseName?: string;
  archivedAt?: TimestampLike;
};

export type DashboardCourseSettingsInput = {
  courseName: string;
  labIds: readonly string[];
};

export type DashboardClassInput = {
  id: string;
  className: string;
  courseName: string;
  studentIds: readonly string[];
  assistantIds?: readonly string[];
  archivedAt?: TimestampLike;
};

export type DashboardScheduleInput = {
  id: string;
  classId: string;
  title: string;
  startAt: TimestampLike;
  endAt: TimestampLike;
  location: string;
  labId?: string;
  archivedAt?: TimestampLike;
  deletedAt?: TimestampLike;
  tombstone?: boolean;
};

export type DashboardSessionInput = {
  id: string;
  scheduleId: string;
  classId: string;
  status: 'scheduled' | 'open' | 'closed' | 'cancelled';
  startAt?: TimestampLike;
  endAt?: TimestampLike;
  /** Frozen when the session is first opened (SRS-11 / C04). */
  locationSnapshot?: Readonly<{ labId: string; name: string }> | null;
};

export type DashboardActivityItem = {
  scheduleId: string;
  sessionId: string | null;
  classId: string;
  className: string;
  courseName: string;
  title: string;
  location: string;
  labId: string | null;
  startMs: number;
  endMs: number;
  status: 'scheduled' | 'open' | 'closed' | 'cancelled';
};

export type DashboardLabSummary = {
  labId: string;
  name: string;
  building: string;
  status: 'ongoing' | 'upcoming' | 'idle';
  ongoing: DashboardActivityItem | null;
  upcoming: DashboardActivityItem | null;
};

export type DashboardRevenueItem = {
  billId: string;
  archiveLabel: string;
  courseName: string | null;
  amountIdr: number;
  paidAtMs: number;
  paymentType: string | null;
  paidOrderId: string | null;
};

export type DashboardOutstandingBillItem = {
  studentUid: string;
  studentName: string;
  studentNumber: string;
  classId: string;
  className: string;
  courseName: string;
  amountIdr: number;
  billCount: number;
};

export type AslabDashboardMetrics = {
  period: DashboardPeriod;
  periodStartMs: number;
  periodEndMs: number;
  periodLabel: string;
  scopedCourseNames: string[];
  totalLabs: number;
  uniquePractitioners: number;
  totalEnrollments: number;
  ongoingLabsCount: number;
  verifiedRevenueIdr: number;
  verifiedPaidCount: number;
  pendingBillsCount: number;
  labSummaries: DashboardLabSummary[];
  periodActivities: DashboardActivityItem[];
  verifiedTransactions: DashboardRevenueItem[];
  outstandingBills: DashboardOutstandingBillItem[];
};

export function toMillis(value: TimestampLike): number | null {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime();
  if (typeof value === 'object' && typeof value.toMillis === 'function') {
    const ms = value.toMillis();
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

const MONTHS_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

function formatWibDate(ms: number): string {
  const shifted = new Date(ms + WIB_OFFSET_MS);
  return `${shifted.getUTCDate()} ${MONTHS_ID[shifted.getUTCMonth()]} ${shifted.getUTCFullYear()}`;
}

export function formatWibTimeRange(startMs: number, endMs: number): string {
  const s = new Date(startMs + WIB_OFFSET_MS);
  const e = new Date(endMs + WIB_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${s.getUTCDate()} ${MONTHS_ID[s.getUTCMonth()]}, ${pad(s.getUTCHours())}.${pad(s.getUTCMinutes())}–${pad(e.getUTCHours())}.${pad(e.getUTCMinutes())} WIB`;
}

export function getWibPeriodBounds(
  period: DashboardPeriod,
  nowMs: number,
): { startMs: number; endMs: number; label: string } {
  const shifted = new Date(nowMs + WIB_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth();
  const date = shifted.getUTCDate();

  if (period === 'day') {
    const startMs = Date.UTC(year, month, date, 0, 0, 0, 0) - WIB_OFFSET_MS;
    const endMs = startMs + 24 * 60 * 60 * 1000;
    return { startMs, endMs, label: `${formatWibDate(startMs)} (WIB)` };
  }

  if (period === 'week') {
    const dayOfWeek = shifted.getUTCDay(); // 0 = Sunday, 1 = Monday, ...
    const daysFromMonday = (dayOfWeek + 6) % 7;
    const startMs = Date.UTC(year, month, date - daysFromMonday, 0, 0, 0, 0) - WIB_OFFSET_MS;
    const endMs = startMs + 7 * 24 * 60 * 60 * 1000;
    return {
      startMs,
      endMs,
      label: `${formatWibDate(startMs)} – ${formatWibDate(endMs - 1)} (WIB)`,
    };
  }

  const startMs = Date.UTC(year, month, 1, 0, 0, 0, 0) - WIB_OFFSET_MS;
  const endMs = Date.UTC(year, month + 1, 1, 0, 0, 0, 0) - WIB_OFFSET_MS;
  return {
    startMs,
    endMs,
    label: `${MONTHS_ID[month]} ${year} (WIB)`,
  };
}

function isScheduleDeletedOrArchived(schedule: DashboardScheduleInput): boolean {
  return Boolean(
    schedule.tombstone === true ||
      toMillis(schedule.archivedAt) != null ||
      toMillis(schedule.deletedAt) != null,
  );
}

/**
 * C04: once a session has been opened, its frozen `locationSnapshot` is authoritative.
 * Later edits to the master schedule/lab must not move an open or closed session to another lab.
 */
export function resolveActivityLocation(
  schedule: Pick<DashboardScheduleInput, 'location' | 'labId'>,
  session: Pick<DashboardSessionInput, 'status' | 'locationSnapshot'> | null | undefined,
): { location: string; labId: string | null } {
  const snapshot = session?.locationSnapshot;
  if (session && session.status !== 'scheduled' && snapshot && snapshot.labId) {
    return { location: snapshot.name || schedule.location, labId: snapshot.labId };
  }
  return { location: schedule.location, labId: schedule.labId || null };
}

function matchesLab(
  activity: Pick<DashboardActivityItem, 'labId' | 'location' | 'courseName'>,
  lab: DashboardLabInput,
): boolean {
  if (activity.labId) return activity.labId === lab.id;
  if (lab.legacyCourseName && lab.legacyCourseName !== activity.courseName) return false;
  return labHasName(
    { name: lab.name, previousNames: lab.previousNames ?? [] },
    activity.location,
  );
}

export function buildAslabDashboardMetrics({
  scopedCourseNames,
  labs,
  courseSettings = [],
  labManagers = {},
  classes,
  schedules,
  sessions,
  bills,
  practitioners = [],
  period,
  nowMs,
}: {
  scopedCourseNames: readonly string[];
  labs: readonly DashboardLabInput[];
  courseSettings?: readonly DashboardCourseSettingsInput[];
  labManagers?: Readonly<Record<string, string>>;
  classes: readonly DashboardClassInput[];
  schedules: readonly DashboardScheduleInput[];
  sessions: readonly DashboardSessionInput[];
  bills: readonly PaymentBill[];
  practitioners?: readonly { uid: string; name: string; number: string }[];
  period: DashboardPeriod;
  nowMs: number;
}): AslabDashboardMetrics {
  const normalizedCourses = [...new Set(scopedCourseNames.map((c) => c.trim()).filter(Boolean))];
  const scopeSet = new Set(normalizedCourses);
  // C01 / SRS-15: bills.courseId uses courseLabKey(courseName) ("course-..."), while legacy/test records may store raw courseName.
  const scopeCourseById = new Map<string, string>();
  for (const courseName of normalizedCourses) {
    scopeCourseById.set(courseName, courseName);
    scopeCourseById.set(courseLabKey(courseName), courseName);
  }
  const { startMs: periodStartMs, endMs: periodEndMs, label: periodLabel } = getWibPeriodBounds(
    period,
    nowMs,
  );

  // 1. Active classes strictly within Aslab's course scope.
  const scopedClasses = classes.filter(
    (item) => toMillis(item.archivedAt) == null && scopeSet.has(item.courseName),
  );
  const scopedClassMap = new Map(scopedClasses.map((item) => [item.id, item]));
  const practitionerByUid = new Map(practitioners.map((item) => [item.uid, item]));

  // Separate unique practitioner count from total enrollments across classes.
  const uniquePractitionerSet = new Set<string>();
  let totalEnrollments = 0;
  for (const klass of scopedClasses) {
    totalEnrollments += klass.studentIds.length;
    for (const uid of klass.studentIds) uniquePractitionerSet.add(uid);
  }

  // 2. Active non-deleted schedules and sessions within scope.
  const sessionByScheduleId = new Map<string, DashboardSessionInput>();
  const sessionById = new Map<string, DashboardSessionInput>();
  const scheduleById = new Map(schedules.map((item) => [item.id, item]));
  for (const session of sessions) {
    if (scopedClassMap.has(session.classId)) {
      sessionByScheduleId.set(session.scheduleId, session);
      sessionById.set(session.id, session);
    }
  }

  const scopedActivities: DashboardActivityItem[] = [];
  const referencedLabIds = new Set<string>();

  for (const schedule of schedules) {
    const klass = scopedClassMap.get(schedule.classId);
    if (!klass || isScheduleDeletedOrArchived(schedule)) continue;
    const startMs = toMillis(schedule.startAt);
    const endMs = toMillis(schedule.endAt);
    if (startMs == null || endMs == null) continue;
    const rawSession = sessionByScheduleId.get(schedule.id);
    const session = rawSession?.classId === schedule.classId ? rawSession : null;
    const { location, labId } = resolveActivityLocation(schedule, session);
    if (labId) referencedLabIds.add(labId);
    scopedActivities.push({
      scheduleId: schedule.id,
      sessionId: rawSession?.id ?? null,
      classId: schedule.classId,
      className: klass.className,
      courseName: klass.courseName,
      title: schedule.title,
      location,
      labId,
      startMs,
      endMs,
      status: session ? session.status : 'scheduled',
    });
  }

  // 3. Active physical labs linked to scoped courses (SRS-03 labId + courseLabSettings + managers + legacy).
  const settingsLinkedLabIds = new Set<string>();
  for (const setting of courseSettings) {
    if (!scopeSet.has(setting.courseName)) continue;
    for (const labId of setting.labIds) settingsLinkedLabIds.add(labId);
  }

  const scopedLabs = labs.filter((lab) => {
    if (toMillis(lab.archivedAt) != null) return false;
    if (settingsLinkedLabIds.has(lab.id)) return true;
    const managerCourse = labManagers[lab.id];
    if (managerCourse && scopeSet.has(managerCourse)) return true;
    if (lab.legacyCourseName && scopeSet.has(lab.legacyCourseName)) return true;
    return referencedLabIds.has(lab.id);
  });
  const scopedLabIds = new Set(scopedLabs.map((lab) => lab.id));

  // 4. Per-lab live status (ongoing / upcoming / idle).
  const labSummaries: DashboardLabSummary[] = scopedLabs
    .map((lab) => {
      const labActivities = scopedActivities
        .filter((activity) => {
          if (activity.status === 'cancelled' || activity.status === 'closed') return false;
          return matchesLab(activity, lab);
        })
        .sort((a, b) => a.startMs - b.startMs);

      const ongoing =
        labActivities.find((item) => item.status === 'open' && nowMs < item.endMs) ??
        labActivities.find((item) => item.startMs <= nowMs && nowMs < item.endMs) ??
        null;
      const upcoming =
        labActivities.find((item) => item.status === 'scheduled' && item.startMs > nowMs) ?? null;
      const status: DashboardLabSummary['status'] = ongoing
        ? 'ongoing'
        : upcoming
          ? 'upcoming'
          : 'idle';

      return {
        labId: lab.id,
        name: lab.name,
        building: lab.building ?? '',
        status,
        ongoing,
        upcoming,
      };
    })
    .sort((a, b) => {
      const order = { ongoing: 0, upcoming: 1, idle: 2 };
      const diff = order[a.status] - order[b.status];
      return diff !== 0 ? diff : a.name.localeCompare(b.name);
    });

  // 5. Activities overlapping the selected WIB period.
  const periodActivities = scopedActivities
    .filter((item) => item.startMs < periodEndMs && item.endMs > periodStartMs)
    .sort((a, b) => b.startMs - a.startMs);

  // 6. Verified fine revenue strictly in scope and strictly status === 'paid' within WIB period.
  const verifiedTransactions: DashboardRevenueItem[] = [];
  const outstandingByKey = new Map<string, DashboardOutstandingBillItem>();
  let verifiedRevenueIdr = 0;
  let pendingBillsCount = 0;

  // Map all schedules/sessions (including closed/archived ones) so historical paid bills resolve their course.
  const allScheduleCourseMap = new Map<string, string>();
  for (const schedule of schedules) {
    const klass = scopedClassMap.get(schedule.classId);
    if (klass) allScheduleCourseMap.set(schedule.id, klass.courseName);
  }
  const allSessionCourseMap = new Map<string, string>();
  for (const session of sessions) {
    const klass = scopedClassMap.get(session.classId);
    if (klass) allSessionCourseMap.set(session.id, klass.courseName);
  }

  for (const bill of bills) {
    // Reject bills explicitly tagged with a course outside this Aslab's scope.
    if (bill.courseId && !scopeCourseById.has(bill.courseId)) continue;
    let resolvedCourse: string | null = null;
    if (bill.courseId) {
      resolvedCourse = scopeCourseById.get(bill.courseId) ?? null;
    }
    if (!resolvedCourse && bill.scheduleId) {
      resolvedCourse = allScheduleCourseMap.get(bill.scheduleId) ?? null;
    }
    if (!resolvedCourse && bill.sessionId) {
      resolvedCourse = allSessionCourseMap.get(bill.sessionId) ?? null;
    }
    const inLabScope = Boolean(bill.labId && scopedLabIds.has(bill.labId));
    if (!resolvedCourse && !inLabScope) continue;

    if (['unpaid', 'pending', 'failed', 'expired'].includes(bill.status)) {
      const classId = (bill.sessionId ? sessionById.get(bill.sessionId)?.classId : null)
        ?? (bill.scheduleId ? scheduleById.get(bill.scheduleId)?.classId : null);
      const klass = classId ? scopedClassMap.get(classId) : undefined;
      const practitioner = practitionerByUid.get(bill.studentUid);
      if (klass && practitioner && Number.isInteger(bill.amountIdr) && bill.amountIdr > 0) {
        const key = `${bill.studentUid}:${klass.id}`;
        const existing = outstandingByKey.get(key);
        if (existing) {
          existing.amountIdr += bill.amountIdr;
          existing.billCount += 1;
        } else {
          outstandingByKey.set(key, {
            studentUid: bill.studentUid,
            studentName: practitioner.name,
            studentNumber: practitioner.number,
            classId: klass.id,
            className: klass.className,
            courseName: klass.courseName,
            amountIdr: bill.amountIdr,
            billCount: 1,
          });
        }
      }
    }

    if (bill.status === 'pending' || bill.status === 'unpaid') {
      pendingBillsCount += 1;
      continue;
    }
    if (bill.status !== 'paid') continue;

    const paidAtMs = toMillis(bill.paidAt);
    if (paidAtMs == null || paidAtMs < periodStartMs || paidAtMs >= periodEndMs) continue;

    const amountIdr = bill.paidAmountIdr ?? bill.amountIdr;
    if (!Number.isInteger(amountIdr) || amountIdr <= 0) continue;

    verifiedRevenueIdr += amountIdr;
    verifiedTransactions.push({
      billId: bill.billId,
      archiveLabel: bill.archiveLabel || 'Denda Keterlambatan Praktikum',
      courseName: resolvedCourse,
      amountIdr,
      paidAtMs,
      paymentType: bill.paymentType,
      paidOrderId: bill.paidOrderId,
    });
  }
  verifiedTransactions.sort((a, b) => b.paidAtMs - a.paidAtMs);
  const outstandingBills = [...outstandingByKey.values()].sort(
    (a, b) => b.amountIdr - a.amountIdr || a.studentName.localeCompare(b.studentName, 'id'),
  );

  return {
    period,
    periodStartMs,
    periodEndMs,
    periodLabel,
    scopedCourseNames: normalizedCourses,
    totalLabs: scopedLabs.length,
    uniquePractitioners: uniquePractitionerSet.size,
    totalEnrollments,
    ongoingLabsCount: labSummaries.filter((lab) => lab.status === 'ongoing').length,
    verifiedRevenueIdr,
    verifiedPaidCount: verifiedTransactions.length,
    pendingBillsCount,
    labSummaries,
    periodActivities,
    verifiedTransactions,
    outstandingBills,
  };
}

/** Tone keys accepted by the shared `StatusChip` component (SRS-08 / C07). */
export type DashboardStatusTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export function labStatusChip(status: DashboardLabSummary['status']): {
  label: string;
  tone: DashboardStatusTone;
} {
  switch (status) {
    case 'ongoing':
      return { label: 'Berlangsung', tone: 'success' };
    case 'upcoming':
      return { label: 'Berikutnya', tone: 'info' };
    case 'idle':
      return { label: 'Kosong', tone: 'neutral' };
  }
}

export function sessionStatusChip(status: DashboardActivityItem['status']): {
  label: string;
  tone: DashboardStatusTone;
} {
  switch (status) {
    case 'open':
      return { label: 'Dibuka', tone: 'success' };
    case 'scheduled':
      return { label: 'Terjadwal', tone: 'info' };
    case 'closed':
      return { label: 'Selesai', tone: 'neutral' };
    case 'cancelled':
      return { label: 'Dibatalkan', tone: 'danger' };
  }
}
