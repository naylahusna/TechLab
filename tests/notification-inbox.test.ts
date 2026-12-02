import assert from 'node:assert/strict';
import test from 'node:test';

import { createActivityNotificationDispatcher } from '../src/features/notifications/dispatch-core';
import { deliveryCopy, noticeLink, noticeMeta } from '../src/features/notifications/inbox';
import {
  DEFAULT_TECHLAB_CLOUD_API_URL,
  resolveCloudApiBaseUrl,
  resolvePermissionAiEndpoint,
} from '../src/services/api/cloud';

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

test('SRS-21 cloud dispatcher sends Bearer ID token and payload and fails silently without throwing', async () => {
  const calls: Array<{ url: string; auth: string | null; body: unknown }> = [];
  const dispatch = createActivityNotificationDispatcher({
    baseUrl: 'https://techlab-payment-sandbox.vercel.app/',
    getIdToken: async () => 'id-tok-123',
    fetcher: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      calls.push({
        url: String(input),
        auth: headers.get('Authorization'),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch,
  });

  const ok = await dispatch({ kind: 'session-opened', sessionId: 'ses-42' });
  assert.equal(ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://techlab-payment-sandbox.vercel.app/api/notifications/dispatch');
  assert.equal(calls[0].auth, 'Bearer id-tok-123');
  assert.deepEqual(calls[0].body, { kind: 'session-opened', sessionId: 'ses-42' });

  // Unconfigured URL, missing token, HTTP error, and network failure all resolve false without throwing.
  const noUrl = createActivityNotificationDispatcher({
    baseUrl: '',
    getIdToken: async () => 'id-tok-123',
  });
  assert.equal(await noUrl({ kind: 'class-cancelled', classId: 'c1' }), false);

  const noToken = createActivityNotificationDispatcher({
    baseUrl: 'https://techlab-payment-sandbox.vercel.app',
    getIdToken: async () => null,
  });
  assert.equal(await noToken({ kind: 'class-cancelled', classId: 'c1' }), false);

  const networkFail = createActivityNotificationDispatcher({
    baseUrl: 'https://techlab-payment-sandbox.vercel.app',
    getIdToken: async () => 'id-tok-123',
    fetcher: (async () => {
      throw new Error('offline');
    }) as typeof fetch,
  });
  assert.equal(await networkFail({ kind: 'permission-decided', permissionId: 'p1' }), false);
});

test('cloud API URL resolvers default to unified Vercel backend and honor explicit overrides', () => {
  assert.equal(resolveCloudApiBaseUrl(undefined), DEFAULT_TECHLAB_CLOUD_API_URL);
  assert.equal(resolveCloudApiBaseUrl('   '), DEFAULT_TECHLAB_CLOUD_API_URL);
  assert.equal(resolveCloudApiBaseUrl('http://127.0.0.1:8789/'), 'http://127.0.0.1:8789');

  assert.equal(
    resolvePermissionAiEndpoint(undefined),
    `${DEFAULT_TECHLAB_CLOUD_API_URL}/permission/classify`,
  );
  assert.equal(
    resolvePermissionAiEndpoint('http://127.0.0.1:8787/permission/classify'),
    'http://127.0.0.1:8787/permission/classify',
  );
});
