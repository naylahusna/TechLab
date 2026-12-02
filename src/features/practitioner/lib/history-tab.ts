export type RiwayatSegment = 'presensi' | 'izin';

export function resolveRiwayatSegment(param?: string | string[] | null): RiwayatSegment {
  const value = Array.isArray(param) ? param[0] : param;
  return value === 'izin' ? 'izin' : 'presensi';
}

export function countPendingPermissions(
  items: readonly { status?: string | null }[],
): number {
  let count = 0;
  for (const item of items) {
    if (item.status === 'pending') count += 1;
  }
  return count;
}
