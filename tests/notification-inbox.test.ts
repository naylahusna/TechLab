import assert from 'node:assert/strict';
import test from 'node:test';

import { deliveryCopy, noticeLink, noticeMeta } from '../src/features/notifications/inbox';

test('SRS-21/22 inbox: every producer notice type maps to a StatusChip label and tone', () => {
  assert.deepEqual(noticeMeta('session-opened'), { label: 'Sesi dibuka', tone: 'success' });
  assert.deepEqual(noticeMeta('session-closed'), { label: 'Sesi ditutup', tone: 'neutral' });
  assert.deepEqual(noticeMeta('schedule-cancelled'), { label: 'Jadwal batal', tone: 'danger' });
  assert.deepEqual(noticeMeta('session-cancelled'), { label: 'Sesi batal', tone: 'danger' });
  assert.deepEqual(noticeMeta('class-cancelled'), { label: 'Kelas batal', tone: 'danger' });
  assert.deepEqual(noticeMeta('manual-attendance'), { label: 'Presensi manual', tone: 'info' });
  assert.deepEqual(noticeMeta('attendance-manual-updated'), { label: 'Presensi manual', tone: 'info' });
  assert.deepEqual(noticeMeta('bill-created'), { label: 'Tagihan baru', tone: 'warning' });
  assert.deepEqual(noticeMeta('bill-paid'), { label: 'Pembayaran lunas', tone: 'success' });
  assert.deepEqual(noticeMeta('payment-status'), { label: 'Pembayaran', tone: 'info' });
  assert.deepEqual(noticeMeta(undefined), { label: 'Pemberitahuan', tone: 'neutral' });
  assert.deepEqual(noticeMeta('toString'), { label: 'Pemberitahuan', tone: 'neutral' });
});

test('SRS-21/22 inbox: only known in-app routes become links, including /tagihan/[billId]', () => {
  assert.deepEqual(noticeLink('/tagihan/bill-1'), { path: '/tagihan/bill-1', label: 'Lihat tagihan' });
  assert.deepEqual(noticeLink('/sesi/s1'), { path: '/sesi/s1', label: 'Lihat detail' });
  assert.deepEqual(noticeLink('/izin/p1'), { path: '/izin/p1', label: 'Lihat detail' });
  assert.deepEqual(noticeLink('/jadwal'), { path: '/jadwal', label: 'Lihat jadwal' });
  assert.deepEqual(noticeLink('/dashboard-aslab'), { path: '/dashboard-aslab', label: 'Lihat dashboard' });
  assert.equal(noticeLink('https://evil.example/tagihan/x'), null);
  assert.equal(noticeLink('/tagihan/../admin'), null);
  assert.equal(noticeLink('/kelola-pengguna'), null);
  assert.equal(noticeLink(42), null);
});

test('SRS-22 inbox: server-written payment notices explain that no push was sent', () => {
  assert.match(deliveryCopy('inbox-only'), /tanpa push/);
  assert.match(deliveryCopy('no-device'), /tidak tersedia/);
  assert.match(deliveryCopy('queued'), /sedang diproses/);
});
