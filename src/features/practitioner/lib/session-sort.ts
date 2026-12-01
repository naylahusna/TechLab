import type { RiwayatItem, SessionListItem } from '../types';

function timestampOf(value: string | undefined): number {
  if (!value) return Number.NEGATIVE_INFINITY;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

/** Jadwal Praktikan ditampilkan dari tanggal terbaru ke terlama. */
export function sortSessionsForSchedule(sessions: SessionListItem[]): SessionListItem[] {
  return [...sessions].sort((a, b) => timestampOf(b.startsAt) - timestampOf(a.startsAt));
}

/** Riwayat terbaru tampil lebih dulu. */
export function sortHistoryByDate(items: RiwayatItem[]): RiwayatItem[] {
  return [...items].sort((a, b) => timestampOf(b.startsAt) - timestampOf(a.startsAt));
}
