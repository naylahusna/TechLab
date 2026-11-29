import type { PracticumSchedule } from './types';

export type ScheduleConflictInput = Readonly<{
  classId: string;
  labId?: string;
  startAt: Date;
  endAt: Date;
  /** Jadwal yang sedang diedit tidak boleh dianggap bentrok dengan dirinya sendiri. */
  excludeScheduleId?: string;
}>;

/**
 * Cari jadwal yang waktunya tumpang tindih pada kelas yang sama atau lab yang sama.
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
      if (schedule.classId !== input.classId && (!input.labId || schedule.labId !== input.labId)) return false;
      return schedule.startAt.toMillis() < end && schedule.endAt.toMillis() > start;
    }) ?? null
  );
}
