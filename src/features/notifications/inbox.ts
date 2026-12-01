/** Tone keys accepted by the shared `StatusChip` component (SRS-08 / C07). */
export type NoticeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

/** Notification types written by functions/events.mjs and server/payment-notifications.mjs. */
const NOTICE_META: Record<string, { label: string; tone: NoticeTone }> = {
  'session-opened': { label: 'Sesi dibuka', tone: 'success' },
  'session-closed': { label: 'Sesi ditutup', tone: 'neutral' },
  'schedule-changed': { label: 'Jadwal berubah', tone: 'warning' },
  'schedule-cancelled': { label: 'Jadwal batal', tone: 'danger' },
  'session-cancelled': { label: 'Sesi batal', tone: 'danger' },
  'class-cancelled': { label: 'Kelas batal', tone: 'danger' },
  'manual-attendance': { label: 'Presensi manual', tone: 'info' },
  'attendance-manual-updated': { label: 'Presensi manual', tone: 'info' },
  'permission-decided': { label: 'Izin', tone: 'info' },
  'bill-created': { label: 'Tagihan baru', tone: 'warning' },
  'bill-paid': { label: 'Pembayaran lunas', tone: 'success' },
  'payment-status': { label: 'Pembayaran', tone: 'info' },
};

export function noticeMeta(type: unknown): { label: string; tone: NoticeTone } {
  if (typeof type === 'string' && Object.hasOwn(NOTICE_META, type)) return NOTICE_META[type];
  return { label: 'Pemberitahuan', tone: 'neutral' };
}

const DETAIL_PATH = /^\/(sesi|izin|tagihan)\/[A-Za-z0-9_.-]+$/;
const LIST_PATHS = new Set(['/jadwal', '/tagihan', '/dashboard-aslab']);

/** Only in-app routes we know are safe to open from an inbox record. */
export function noticeLink(path: unknown): { path: string; label: string } | null {
  if (typeof path !== 'string') return null;
  if (DETAIL_PATH.test(path)) {
    return { path, label: path.startsWith('/tagihan/') ? 'Lihat tagihan' : 'Lihat detail' };
  }
  if (LIST_PATHS.has(path)) {
    return {
      path,
      label:
        path === '/jadwal'
          ? 'Lihat jadwal'
          : path === '/dashboard-aslab'
            ? 'Lihat dashboard'
            : 'Lihat tagihan',
    };
  }
  return null;
}

export function deliveryCopy(delivery: unknown): string {
  switch (delivery) {
    case 'confirmed':
      return 'Layanan push telah meneruskan pemberitahuan. Tampilan di perangkat mengikuti pengaturan notifikasi.';
    case 'accepted':
      return 'Diterima layanan push; penerimaan perangkat belum dikonfirmasi.';
    case 'inbox-only':
      return 'Tersimpan di kotak masuk aplikasi tanpa push ke perangkat.';
    case 'failed':
    case 'inactive':
    case 'no-device':
      return 'Push perangkat tidak tersedia atau salah satu pengirimannya gagal. Informasi tetap dapat dibaca di sini.';
    default:
      return 'Pengiriman push sedang diproses.';
  }
}
