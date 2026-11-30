import type { Role } from './roles';

export type ActiveRole = 'praktikan' | 'asisten' | 'admin';
export type RouteAccess =
  | 'practitioner'
  | 'assistant'
  | 'aslab'
  | 'staff'
  | 'participant-or-assistant'
  | 'practitioner-or-aslab'
  | 'active';

export function isActiveRole(role: Role | undefined | null): role is ActiveRole {
  return role === 'praktikan' || role === 'asisten' || role === 'admin';
}

export function homeRouteForRole(role: Role | undefined | null): '/' | '/kelola-pengguna' | '/jadwal' {
  if (!isActiveRole(role)) return '/';
  return role === 'admin' ? '/kelola-pengguna' : '/jadwal';
}

export function routeRedirectForRole(
  role: Role | undefined | null,
  access: RouteAccess,
): '/' | '/kelola-pengguna' | '/lokasi' | '/jadwal' | null {
  if (!isActiveRole(role)) return '/';
  const allowed =
    access === 'active' ||
    (access === 'practitioner' && role === 'praktikan') ||
    (access === 'assistant' && role === 'asisten') ||
    (access === 'aslab' && role === 'admin') ||
    (access === 'staff' && (role === 'asisten' || role === 'admin')) ||
    (access === 'participant-or-assistant' && (role === 'praktikan' || role === 'asisten')) ||
    (access === 'practitioner-or-aslab' && (role === 'praktikan' || role === 'admin'));
  if (allowed) return null;
  if (role === 'admin') return access === 'assistant' ? '/lokasi' : '/kelola-pengguna';
  return '/jadwal';
}

/** Public routes stay shared; their labels and content follow the active role. */
export const navigationFor = (role: Role) => ({
  jadwal: {
    label: role === 'praktikan' ? 'Jadwal' : 'Sesi Saya',
    title: role === 'praktikan' ? 'Jadwal praktikum' : 'Sesi yang ditangani',
    subtitle:
      role === 'praktikan'
        ? 'Ruang untuk aktivitas praktikum yang kamu ikuti.'
        : 'Ruang untuk sesi praktikum yang kamu dampingi.',
    emptyTitle: 'Jadwal akan tampil di sini',
    emptyDescription:
      role === 'praktikan'
        ? 'Informasi pelaksanaan dan detail sesi praktikum akan tersedia di halaman ini.'
        : 'Informasi sesi dan pengelolaan pelaksanaan praktikum akan tersedia di halaman ini.',
  },
  catatan: {
    label: role === 'praktikan' ? 'Riwayat' : 'Rekap',
    title: role === 'praktikan' ? 'Riwayat kehadiran' : 'Rekap kehadiran',
    subtitle:
      role === 'praktikan'
        ? 'Ruang untuk catatan kehadiran pribadimu.'
        : 'Ruang untuk memantau kehadiran peserta praktikum.',
    emptyTitle: role === 'praktikan' ? 'Belum ada catatan kehadiran' : 'Belum ada rekap peserta',
    emptyDescription:
      role === 'praktikan'
        ? 'Catatan kehadiranmu akan tampil di sini setelah presensi dicatat.'
        : 'Ringkasan dan daftar kehadiran peserta akan tampil di sini setelah sesi tersedia.',
  },
  profil: { label: 'Profil', title: 'Profil pengguna' },
});
