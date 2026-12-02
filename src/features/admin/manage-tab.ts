export type AdminManageSegment = 'kelas' | 'pengguna';

export function resolveAdminManageSegment(
  param?: string | string[] | null,
): AdminManageSegment {
  const value = Array.isArray(param) ? param[0] : param;
  return value === 'pengguna' ? 'pengguna' : 'kelas';
}

export function countWaitingAsprak(
  users: readonly { role?: string | null }[],
): number {
  let count = 0;
  for (const user of users) {
    if (user.role === 'calon_asprak') count += 1;
  }
  return count;
}
