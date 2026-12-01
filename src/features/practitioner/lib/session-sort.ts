import type { RiwayatItem, SessionListItem } from '../types';

function timestampOf(value: string | undefined): number {
  if (!value) return Number.NEGATIVE_INFINITY;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

const statusPriority: Record<SessionListItem['status'], number> = {
  dibuka: 0,
  'belum-dibuka': 1,
  ditutup: 2,
};

/** Urutan dibuka -> belum dibuka -> ditutup; tanggal di tiap kelompok terbaru ke terlama. */
export function sortSessionsForSchedule(sessions: SessionListItem[]): SessionListItem[] {
  return [...sessions].sort((a, b) => {
    const byStatus = statusPriority[a.status] - statusPriority[b.status];
    return byStatus || timestampOf(b.startsAt) - timestampOf(a.startsAt);
  });
}

/** Riwayat terbaru tampil lebih dulu. */
export function sortHistoryByDate(items: RiwayatItem[]): RiwayatItem[] {
  return [...items].sort((a, b) => timestampOf(b.startsAt) - timestampOf(a.startsAt));
}
