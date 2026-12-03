import type { PracticumClass, PracticumSchedule } from './types';

export type ScheduleConflictInput = Readonly<{
  classId: string;
  labId?: string;
  location?: string;
  startAt: Date;
  endAt: Date;
  /** Jadwal yang sedang diedit tidak boleh dianggap bentrok dengan dirinya sendiri. */
  excludeScheduleId?: string;
}>;

export type ClassRoutineConflictInput = Readonly<{
  labId: string;
  defaultWeekday: number;
  defaultStartTime: string;
  defaultEndTime: string;
  excludeClassId?: string;
}>;

export type RoutineScheduleConflictInput = Readonly<{
  labId: string;
  location?: string;
  defaultWeekday: number;
  defaultStartTime: string;
  defaultEndTime: string;
  excludeClassId?: string;
  now?: Date;
}>;

function normalizeLabLocation(value?: string): string {
  return (value ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('id');
}

function sameLab(
  schedule: Pick<PracticumSchedule, 'labId' | 'location'>,
  labId?: string,
  location?: string,
): boolean {
  if (labId && schedule.labId) {
    return schedule.labId === labId;
  }
  const normalizedTarget = normalizeLabLocation(location);
  const normalizedSchedule = normalizeLabLocation(schedule.location);
  if (normalizedTarget && normalizedSchedule && normalizedTarget === normalizedSchedule) {
    return true;
  }
  return false;
}

function formatLocalTime(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/**
 * Cari jadwal yang waktunya tumpang tindih pada kelas yang sama atau ruang lab yang sama.
 *
 * Jadwal arsip diabaikan, dan jadwal yang bersambung tepat di batas waktu
 * (end == start) dianggap aman.
 */
export function findScheduleConflict(
  schedules: readonly PracticumSchedule[],
  input: ScheduleConflictInput,
): PracticumSchedule | null {
  const start = input.startAt.getTime();
  const end = input.endAt.getTime();

  return (
    schedules.find((schedule) => {
      if (schedule.archivedAt) return false;
      if (schedule.id === input.excludeScheduleId) return false;
      const matchesClass = schedule.classId === input.classId;
      const matchesLab = sameLab(schedule, input.labId, input.location);
      if (!matchesClass && !matchesLab) return false;
      return schedule.startAt.toMillis() < end && schedule.endAt.toMillis() > start;
    }) ?? null
  );
}

/**
 * Cari kelas aktif lain di ruang lab yang sama yang jadwal rutinnya tumpang tindih.
 */
export function findClassRoutineConflict(
  classes: readonly PracticumClass[],
  input: ClassRoutineConflictInput,
): PracticumClass | null {
  return (
    classes.find((item) => {
      if (item.archivedAt) return false;
      if (item.id === input.excludeClassId) return false;
      if (item.labId !== input.labId) return false;
      if (
        item.defaultWeekday !== input.defaultWeekday ||
        !item.defaultStartTime ||
        !item.defaultEndTime
      ) {
        return false;
      }
      return (
        item.defaultStartTime < input.defaultEndTime &&
        item.defaultEndTime > input.defaultStartTime
      );
    }) ?? null
  );
}

/**
 * Cari jadwal pertemuan aktif (yang belum selesai) milik kelas lain di ruang lab yang sama
 * yang hari dan jamnya bentrok dengan jadwal rutin kelas.
 */
export function findRoutineScheduleConflict(
  schedules: readonly PracticumSchedule[],
  input: RoutineScheduleConflictInput,
): PracticumSchedule | null {
  const cutoffMs = (input.now ?? new Date()).getTime() - 7 * 24 * 60 * 60 * 1000;
  return (
    schedules.find((schedule) => {
      if (schedule.archivedAt) return false;
      if (input.excludeClassId && schedule.classId === input.excludeClassId) return false;
      if (schedule.endAt.toMillis() <= cutoffMs) return false;
      if (!sameLab(schedule, input.labId, input.location)) return false;
      const startDate = schedule.startAt.toDate();
      const endDate = schedule.endAt.toDate();
      if (startDate.getDay() !== input.defaultWeekday) return false;
      const scheduleStart = formatLocalTime(startDate);
      const scheduleEnd = formatLocalTime(endDate);
      return scheduleStart < input.defaultEndTime && scheduleEnd > input.defaultStartTime;
    }) ?? null
  );
}
