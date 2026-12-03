import type {
  PracticumClassInput,
  PracticumParticipantInput,
  PracticumScheduleInput,
} from './types';

const ID_PATTERN = /^[A-Za-z0-9.-]{1,64}$/;
const LAB_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const NUMBER_PATTERN = /^[A-Za-z0-9.-]{1,32}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const MIN_SCHEDULE_TIME = '07:00';
const MAX_SCHEDULE_TIME = '22:00';

export function validateClassInput(input: PracticumClassInput) {
  const className = input.className.trim();
  const courseName = input.courseName.trim();
  const labId = input.labId?.trim();
  if (className.length < 1 || className.length > 100)
    throw new Error('Nama kelas harus terdiri dari 1–100 karakter.');
  if (courseName.length < 1 || courseName.length > 100)
    throw new Error('Nama mata kuliah harus terdiri dari 1–100 karakter.');
  if (input.labId !== undefined && (!labId || !LAB_ID_PATTERN.test(labId)))
    throw new Error('ID lab roster tidak valid.');
  const assistantIds = input.assistantIds
    ? Array.from(new Set(input.assistantIds.map((id) => id.trim()).filter(Boolean)))
    : undefined;
  if (assistantIds && assistantIds.length === 0)
    throw new Error('Minimal satu asisten harus ditunjuk.');
  if (assistantIds && assistantIds.length > 20)
    throw new Error('Maksimal 20 asisten per kelas.');

  const rawWeekday = input.defaultWeekday;
  const rawStart = input.defaultStartTime?.trim() ?? '';
  const rawEnd = input.defaultEndTime?.trim() ?? '';
  const hasAnyDefault = rawWeekday != null || rawStart !== '' || rawEnd !== '';
  const clearDefaultSchedule =
    !hasAnyDefault &&
    (input.defaultWeekday === null ||
      input.defaultStartTime === null ||
      input.defaultEndTime === null);

  let defaultSchedule:
    | { defaultWeekday: number; defaultStartTime: string; defaultEndTime: string }
    | undefined;
  if (hasAnyDefault) {
    if (
      typeof rawWeekday !== 'number' ||
      !Number.isInteger(rawWeekday) ||
      rawWeekday < 0 ||
      rawWeekday > 6
    ) {
      throw new Error('Pilih hari jadwal rutin yang valid.');
    }
    if (!TIME_PATTERN.test(rawStart) || !TIME_PATTERN.test(rawEnd)) {
      throw new Error('Lengkapi jam mulai dan jam selesai jadwal rutin (format HH:mm).');
    }
    if (rawStart >= rawEnd) {
      throw new Error('Jam selesai harus lebih besar dari jam mulai.');
    }
    if (
      rawStart < MIN_SCHEDULE_TIME ||
      rawStart >= MAX_SCHEDULE_TIME ||
      rawEnd < MIN_SCHEDULE_TIME ||
      rawEnd > MAX_SCHEDULE_TIME
    ) {
      throw new Error('Jam jadwal hanya boleh antara 07.00 dan 22.00.');
    }
    defaultSchedule = {
      defaultWeekday: rawWeekday,
      defaultStartTime: rawStart,
      defaultEndTime: rawEnd,
    };
  }

  return {
    className,
    courseName,
    assistantIds,
    ...(labId ? { labId } : {}),
    ...(defaultSchedule ?? {}),
    ...(clearDefaultSchedule ? { clearDefaultSchedule: true as const } : {}),
  };
}

export function validateParticipantInput(input: PracticumParticipantInput) {
  const classId = input.classId.trim();
  const userId = input.userId.trim();
  const studentName = input.studentName.trim();
  const studentNumber = input.studentNumber.trim();
  if (!ID_PATTERN.test(classId)) throw new Error('ID kelas tidak valid.');
  if (!ID_PATTERN.test(userId)) throw new Error('ID pengguna tidak valid.');
  if (studentName.length < 2 || studentName.length > 100)
    throw new Error('Nama peserta harus terdiri dari 2–100 karakter.');
  if (!NUMBER_PATTERN.test(studentNumber))
    throw new Error('NIM/ID harus berisi 1–32 huruf, angka, titik, atau tanda hubung.');
  return { classId, userId, studentName, studentNumber };
}

export function validateScheduleInput(input: PracticumScheduleInput) {
  const classId = input.classId.trim();
  const title = input.title.trim();
  const location = input.location.trim();
  const labId = input.labId?.trim();
  if (input.labId !== undefined && (!labId || !ID_PATTERN.test(labId))) throw new Error('ID lab tidak valid.');
  if (!ID_PATTERN.test(classId)) throw new Error('ID kelas tidak valid.');
  if (title.length < 1 || title.length > 120)
    throw new Error('Judul jadwal harus terdiri dari 1–120 karakter.');
  if (location.length < 1 || location.length > 120)
    throw new Error('Lokasi harus terdiri dari 1–120 karakter.');
  if (!(input.startAt instanceof Date) || Number.isNaN(input.startAt.getTime()))
    throw new Error('Waktu mulai tidak valid.');
  if (!(input.endAt instanceof Date) || Number.isNaN(input.endAt.getTime()))
    throw new Error('Waktu selesai tidak valid.');
  if (input.startAt.getTime() >= input.endAt.getTime())
    throw new Error('Waktu selesai harus setelah waktu mulai.');
  const startTime = `${String(input.startAt.getHours()).padStart(2, '0')}:${String(input.startAt.getMinutes()).padStart(2, '0')}`;
  const endTime = `${String(input.endAt.getHours()).padStart(2, '0')}:${String(input.endAt.getMinutes()).padStart(2, '0')}`;
  if (
    startTime < MIN_SCHEDULE_TIME ||
    startTime >= MAX_SCHEDULE_TIME ||
    endTime < MIN_SCHEDULE_TIME ||
    endTime > MAX_SCHEDULE_TIME
  ) {
    throw new Error('Jam jadwal hanya boleh antara 07.00 dan 22.00.');
  }
  return { classId, title, startAt: input.startAt, endAt: input.endAt, location, ...(labId ? { labId } : {}) };
}

export type SessionOpenWindowResult =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; reason: 'too-early' | 'too-late'; message: string }>;

export function validateSessionOpenWindow(
  scheduleWindow: {
    startAt: Date | { toDate(): Date };
    endAt: Date | { toDate(): Date };
  },
  now: Date = new Date(),
): SessionOpenWindowResult {
  const start =
    scheduleWindow.startAt instanceof Date
      ? scheduleWindow.startAt
      : scheduleWindow.startAt.toDate();
  const end =
    scheduleWindow.endAt instanceof Date
      ? scheduleWindow.endAt
      : scheduleWindow.endAt.toDate();
  const nowMs = now.getTime();
  if (nowMs < start.getTime()) {
    return {
      ok: false,
      reason: 'too-early',
      message: 'Status sesi belum masuk waktu praktikum.',
    };
  }
  if (nowMs > end.getTime()) {
    return {
      ok: false,
      reason: 'too-late',
      message: 'Sesi tidak dapat dibuka karena waktu jadwal praktikum sudah lewat.',
    };
  }
  return { ok: true };
}

export const SCHEDULE_TIME_OPTIONS: readonly string[] = Array.from({ length: 24 * 60 }, (_, index) => {
  const totalMinutes = index;
  const hour = Math.floor(totalMinutes / 60);
  const minute = totalMinutes % 60;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
});
export const SCHEDULE_START_TIME_OPTIONS = SCHEDULE_TIME_OPTIONS.filter(
  (slot) => slot >= MIN_SCHEDULE_TIME && slot < MAX_SCHEDULE_TIME,
);
export const SCHEDULE_END_TIME_OPTIONS = SCHEDULE_TIME_OPTIONS.filter(
  (slot) => slot >= MIN_SCHEDULE_TIME && slot <= MAX_SCHEDULE_TIME,
);

function parseDateOnly(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
    ? date
    : null;
}

function slotDateTime(day: Date, slot: string): Date {
  const [hour, minute] = slot.split(':').map(Number);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute, 0, 0);
}

/**
 * Mengembalikan pilihan jam mulai masa depan dalam rentang 07.00–21.59.
 */
export function getAvailableStartTimes(
  dateValue: string,
  now: Date = new Date(),
  originalStartAt?: Date,
): string[] {
  const startSlots = SCHEDULE_START_TIME_OPTIONS;
  if (!dateValue.trim()) return [...startSlots];
  const day = parseDateOnly(dateValue);
  if (!day) return [];

  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (day.getTime() < todayStart.getTime()) return [];
  if (day.getTime() > todayStart.getTime()) return startSlots;
  return startSlots.filter((slot) => {
    const slotMs = slotDateTime(day, slot).getTime();
    // Editing may retain its stored start time; no other past time becomes selectable.
    return slotMs > now.getTime() || slotMs === originalStartAt?.getTime();
  });
}

/**
 * Pilihan jam selesai berada pada rentang 07.00–22.00, setelah mulai, dan setelah `now` hari ini.
 */
export function getAvailableEndTimes(
  dateValue: string,
  startTime: string,
  now: Date = new Date(),
): string[] {
  const endSlots = SCHEDULE_END_TIME_OPTIONS;
  if (!dateValue.trim()) {
    return endSlots.filter((slot) => !startTime || slot > startTime);
  }
  const day = parseDateOnly(dateValue);
  if (!day) return [];

  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (day.getTime() < todayStart.getTime()) return [];

  const isToday = day.getTime() === todayStart.getTime();
  return endSlots.filter((slot) => {
    if (startTime && slot <= startTime) return false;
    if (isToday && slotDateTime(day, slot).getTime() <= now.getTime()) return false;
    return true;
  });
}

/** Tanggal minimum yang bisa dipilih adalah hari ini. */
export function getMinScheduleDate(now: Date = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

export function validateScheduleNotInPast(
  startAt: Date,
  now: Date = new Date(),
  originalStartAt?: Date,
): void {
  if (originalStartAt && startAt.getTime() === originalStartAt.getTime()) return;
  if (startAt.getTime() < now.getTime()) {
    throw new Error('Tanggal dan jam mulai jadwal tidak boleh di masa lalu.');
  }
}

export function validateScheduleEndNotInPast(endAt: Date, now: Date = new Date()): void {
  if (endAt.getTime() <= now.getTime()) {
    throw new Error('Jam selesai jadwal harus masih akan datang agar sesi dapat dibuka.');
  }
}
