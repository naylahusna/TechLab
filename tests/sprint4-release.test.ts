import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  countWaitingAsprak,
  resolveAdminManageSegment,
} from '../src/features/admin/manage-tab';
import {
  countPendingPermissions,
  resolveRiwayatSegment,
} from '../src/features/practitioner/lib/history-tab';

const rootDir = resolve(__dirname, '../../..');
const readRepoFile = (relativePath: string) => readFileSync(resolve(rootDir, relativePath), 'utf8');

test('SRS-23: tab layout wires Tagihan (Praktikan), Dasbor (Aslab), and shared notification header routes without collisions', () => {
  assert.equal(existsSync(resolve(rootDir, 'src/app/(tabs)/tagihan.tsx')), true);
  assert.equal(existsSync(resolve(rootDir, 'src/app/(tabs)/dashboard-aslab.tsx')), true);
  assert.equal(existsSync(resolve(rootDir, 'src/app/tagihan/index.tsx')), false);
  assert.equal(existsSync(resolve(rootDir, 'src/app/dashboard-aslab.tsx')), false);
  assert.equal(existsSync(resolve(rootDir, 'src/app/tagihan/[billId].tsx')), true);
  assert.equal(existsSync(resolve(rootDir, 'src/app/notifikasi.tsx')), true);

  const tabsLayout = readRepoFile('src/app/(tabs)/_layout.tsx');
  assert.match(tabsLayout, /name="dashboard-aslab"/);
  assert.match(tabsLayout, /name="tagihan"/);
  assert.match(tabsLayout, /tab-dashboard-aslab/);
  assert.match(tabsLayout, /tab-tagihan/);
  assert.match(tabsLayout, /tabBarItemStyle/);
  assert.match(tabsLayout, /href:\s*isAssistant \? undefined : null/);

  const izinTab = readRepoFile('src/app/(tabs)/izin.tsx');
  assert.match(izinTab, /pathname:\s*'\/catatan'/);
  assert.match(izinTab, /tab:\s*'izin'/);

  assert.match(tabsLayout, /tab-kelola/);
  assert.match(tabsLayout, /name="kelola-kelas"[\s\S]*?href:\s*null/);

  const kelolaKelasTab = readRepoFile('src/app/(tabs)/kelola-kelas.tsx');
  assert.match(kelolaKelasTab, /pathname:\s*'\/kelola-pengguna'/);
  assert.match(kelolaKelasTab, /tab:\s*'kelas'/);

  assert.equal(resolveAdminManageSegment(undefined), 'kelas');
  assert.equal(resolveAdminManageSegment('kelas'), 'kelas');
  assert.equal(resolveAdminManageSegment('pengguna'), 'pengguna');
  assert.equal(resolveAdminManageSegment(['pengguna', 'other']), 'pengguna');
  assert.equal(resolveAdminManageSegment('unknown'), 'kelas');
  assert.equal(
    countWaitingAsprak([
      { role: 'calon_asprak' },
      { role: 'asisten' },
      { role: 'praktikan' },
      { role: 'calon_asprak' },
    ]),
    2,
  );

  assert.equal(resolveRiwayatSegment(undefined), 'presensi');
  assert.equal(resolveRiwayatSegment('presensi'), 'presensi');
  assert.equal(resolveRiwayatSegment('izin'), 'izin');
  assert.equal(resolveRiwayatSegment(['izin', 'other']), 'izin');
  assert.equal(resolveRiwayatSegment('unknown'), 'presensi');
  assert.equal(
    countPendingPermissions([
      { status: 'pending' },
      { status: 'approved' },
      { status: 'rejected' },
      { status: 'pending' },
    ]),
    2,
  );

  const screenHeader = readRepoFile('src/features/practitioner/components/ScreenHeader.tsx');
  assert.match(screenHeader, /header-notifications/);
  assert.match(screenHeader, /\/notifikasi/);

  const contracts = readRepoFile('docs/sprint-4/CONTRACTS.md');
  assert.match(contracts, /\/dashboard-aslab/);
  assert.match(contracts, /\/tagihan\/\[billId\]/);
  assert.match(contracts, /\/notifikasi/);
  assert.match(contracts, /paymentAttempts/);
  assert.match(contracts, /attendanceManualChanges/);
});

test('SRS-24: Sprint 4 demo seed covers Stage 1-3 entities (snapshots, manual override, bills, attempts, notifications)', () => {
  const seed = readRepoFile('scripts/seed-practicum.mjs');
  for (const marker of [
    'locationSnapshot',
    'policySnapshot',
    'attendanceStatusOverrides',
    'attendanceManualChanges',
    's4-bill-unpaid-p1',
    's4-bill-paid-today-p1',
    's4-bill-retry-p1',
    's4-bill-paid-week-p2',
    's4-bill-void-archived-p4',
    'paymentAttempts',
    'TLB-SEED-PAID-001',
    'TLB-SEED-EXP-001',
    's4-notif-bill-created',
    's4-notif-payment-paid',
    's4-notif-manual-override',
  ]) {
    assert.ok(seed.includes(marker), `Expected Sprint 4 seed fixture marker: ${marker}`);
  }
});
