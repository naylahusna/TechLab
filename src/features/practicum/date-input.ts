import type { Timestamp } from 'firebase/firestore';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

export function formatDateInput(timestamp: Timestamp): string {
  const date = timestamp.toDate();
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function formatTimeInput(timestamp: Timestamp): string {
  const date = timestamp.toDate();
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatLocalDateInput(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function formatDateDisplay(dateText: string): string {
  const date = parseDateTime(dateText, '00:00');
  if (!date) return dateText;
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
}

export function weekdayForDate(dateText: string): number | null {
  const date = parseDateTime(dateText, '00:00');
  return date?.getDay() ?? null;
}

export function nextDateForWeekday(
  dateText: string,
  weekday: number,
  fallbackDate: Date,
): string {
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
    throw new RangeError('Hari dalam minggu tidak valid.');
  }
  const parsedDate = parseDateTime(dateText, '00:00');
  const earliestDate = new Date(
    fallbackDate.getFullYear(),
    fallbackDate.getMonth(),
    fallbackDate.getDate(),
  );
  const baseDate = parsedDate && parsedDate.getTime() >= earliestDate.getTime()
    ? parsedDate
    : earliestDate;
  const daysUntil = (weekday - baseDate.getDay() + 7) % 7;
  baseDate.setDate(baseDate.getDate() + daysUntil);
  return formatLocalDateInput(baseDate);
}

export function getScheduleDuration(startTime: string, endTime: string): string | null {
  const start = parseDateTime('2000-01-01', startTime);
  const end = parseDateTime('2000-01-01', endTime);
  if (!start || !end || end.getTime() <= start.getTime()) return null;

  const minutes = (end.getTime() - start.getTime()) / 60000;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  if (hours === 0) return `${remainingMinutes} menit`;
  if (remainingMinutes === 0) return `${hours} jam`;
  return `${hours} jam ${remainingMinutes} menit`;
}

export const WEEKDAY_NAMES: Readonly<Record<number, string>> = {
  0: 'Minggu',
  1: 'Senin',
  2: 'Selasa',
  3: 'Rabu',
  4: 'Kamis',
  5: 'Jumat',
  6: 'Sabtu',
};

export function formatDefaultScheduleLabel(
  weekday?: number,
  startTime?: string,
  endTime?: string,
): string | null {
  if (
    weekday === undefined ||
    !Number.isInteger(weekday) ||
    !(weekday in WEEKDAY_NAMES) ||
    !startTime ||
    !endTime
  ) {
    return null;
  }
  return `${WEEKDAY_NAMES[weekday]}, ${startTime}–${endTime}`;
}

/**
 * Menghitung tanggal pertemuan berikutnya berdasarkan hari rutin kelas dan daftar pertemuan yang sudah ada.
 * Jika sudah ada pertemuan sebelumnya, mencari hari rutin berikutnya setelah tanggal pertemuan terakhir.
 * Jika hasil jatuh pada hari ini tetapi jam selesai sudah lewat, digeser ke minggu depan.
 */
export function nextDefaultScheduleDate(
  defaultWeekday: number,
  defaultEndTime: string,
  existingScheduleStarts: readonly Date[],
  now: Date = new Date(),
): string {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let searchBase = today;
  if (existingScheduleStarts.length > 0) {
    const latestMs = Math.max(...existingScheduleStarts.map((item) => item.getTime()));
    const latest = new Date(latestMs);
    const dayAfterLatest = new Date(latest.getFullYear(), latest.getMonth(), latest.getDate() + 1);
    if (dayAfterLatest.getTime() > searchBase.getTime()) {
      searchBase = dayAfterLatest;
    }
  }
  const candidate = nextDateForWeekday('', defaultWeekday, searchBase);
  const candidateEnd = parseDateTime(candidate, defaultEndTime);
  if (candidateEnd && candidateEnd.getTime() <= now.getTime()) {
    const shifted = parseDateTime(candidate, '00:00');
    if (shifted) {
      shifted.setDate(shifted.getDate() + 7);
      return formatLocalDateInput(shifted);
    }
  }
  return candidate;
}

/** Parse input lokal `YYYY-MM-DD` + `HH:mm` menjadi Date. */
export function parseDateTime(dateText: string, timeText: string): Date | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateText.trim());
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(timeText.trim());
  if (!dateMatch || !timeMatch) return null;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour > 23 || minute > 59) return null;

  const date = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    date.getHours() !== hour ||
    date.getMinutes() !== minute
  ) {
    return null;
  }
  return date;
}
