import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyPermissionReason } from '../src/features/permission/ai';
import {
  filterPermissions,
  decisionBlockReason,
  permissionStatusExplanation,
  permissionReadVisibility,
  permissionId,
  validateDecision,
  validateSubmission,
  type Permission,
} from '../src/features/permission/model';
import { getAttendanceAction } from '../src/features/practitioner/lib/attendance-action';

test('SRS-17 explains stored status while cached data never claims a confirmed decision', () => {
  assert.match(permissionStatusExplanation('pending', false), /menunggu pemeriksaan/);
  assert.match(permissionStatusExplanation('approved', false), /menyetujui/);
  assert.match(permissionStatusExplanation('rejected', false), /alasan penolakan/);
  for (const status of ['pending', 'approved', 'rejected'] as const)
    assert.match(permissionStatusExplanation(status, true), /belum dikonfirmasi server/);
});

test('SRS-17 never exposes another practitioner record or unverified assistant cache after account switch', () => {
  assert.equal(permissionReadVisibility('praktikan', 'b', 'a', true, false), 'deny');
  assert.equal(permissionReadVisibility('praktikan', 'b', 'a', false, true), 'deny');
  assert.equal(permissionReadVisibility('praktikan', 'a', 'a', true, false), 'show');
  assert.equal(permissionReadVisibility('asisten', 'assistant-b', 'a', true, false), 'wait');
  assert.equal(permissionReadVisibility('asisten', 'assistant-b', 'a', false, false), 'show');
  assert.equal(permissionReadVisibility('asisten', 'assistant-b', 'a', true, true), 'show');
  assert.equal(permissionReadVisibility('asisten', 'assistant-b', undefined, true, false), 'wait');
});

test('SRS-16 decision availability rejects stale, missing, offline and practitioner actions', () => {
  assert.equal(decisionBlockReason('asisten', 'pending', false), '');
  for (const [role, status, cached] of [
    ['praktikan', 'pending', false], ['asisten', 'approved', false],
    ['asisten', 'rejected', false], ['asisten', undefined, false], ['asisten', 'pending', true],
  ] as const) assert.ok(decisionBlockReason(role, status, cached));
  assert.throws(() => validateDecision('rejected', '  no '));
  assert.equal(validateDecision('rejected', '  Bukti belum memadai.  ').decisionReason, 'Bukti belum memadai.');
});

test('SRS-15 combines class, session, status and search filters without mutating records', () => {
  const items = Object.freeze([
    Object.freeze({ classId: 'a', sessionId: 'one', status: 'pending', studentName: 'Alya', studentNumber: '123', className: 'A', sessionTitle: 'PPK' }),
    Object.freeze({ classId: 'a', sessionId: 'two', status: 'approved', studentName: 'Bima', studentNumber: '456', className: 'A', sessionTitle: 'PPK' }),
    Object.freeze({ classId: 'b', sessionId: 'one', status: 'pending', studentName: 'Alya', studentNumber: '789', className: 'B', sessionTitle: 'PPK' }),
  ]) as unknown as readonly Permission[];
  assert.deepEqual(filterPermissions(items, 'pending', ' ALYA ', { classId: 'a', sessionId: 'one' }), [items[0]]);
  assert.equal(filterPermissions(items, 'all', '', { classId: 'missing' }).length, 0);
  assert.equal(filterPermissions(items, 'all', '').length, 3);
  assert.equal(items[1].status, 'approved');
});

test('permission input validation, deterministic IDs, rejection reasons and immutable filters', () => {
  assert.deepEqual(validateSubmission('  Saya sakit demam sejak pagi.  ', 'sakit'), {
    reason: 'Saya sakit demam sejak pagi.',
    kind: 'sakit',
  });
  for (const reason of ['', 'short', 'x'.repeat(2001)])
    assert.throws(() => validateSubmission(reason, 'sakit'));
  assert.throws(() => validateSubmission('Valid reason long enough', 'approved'));
  assert.throws(() => permissionId('../invalid', 'user'));
  assert.equal(permissionId('session-a', 'user-a'), 'session-a_user-a');
  assert.throws(() => validateDecision('pending', 'test'));
  assert.throws(() => validateDecision('rejected', '  '));
  assert.deepEqual(validateDecision('approved', ''), { status: 'approved', decisionReason: null });
  const items = Object.freeze([
    Object.freeze({
      studentName: 'Alya',
      studentNumber: '123',
      sessionTitle: 'PPK',
      className: 'A',
      status: 'pending',
    }),
    Object.freeze({
      studentName: 'Bima',
      studentNumber: '456',
      sessionTitle: 'Basis Data',
      className: 'B',
      status: 'approved',
    }),
  ]) as unknown as readonly Permission[];
  assert.deepEqual(filterPermissions(items, 'pending', 'ALYA'), [items[0]]);
  assert.deepEqual(filterPermissions(items, 'all', '456'), [items[1]]);
  assert.equal(items.length, 2);
  assert.ok(getAttendanceAction('dibuka', 'izin').disabled);
  assert.ok(getAttendanceAction('dibuka', 'izin-menunggu').disabled);
});

test('permission rationale sentiment is predicted locally, without a network request or category rewrite', () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error('Unexpected network request'); };
  try {
    const result = classifyPermissionReason('Penjelasan asisten mudah dipahami');
    assert.equal(result.aiStatus, 'completed');
    assert.equal(result.aiSentiment, 'positif');
    assert.equal(result.aiCategory, undefined);
    assert.equal(result.aiConfidence, null);
    assert.match(result.aiSource ?? '', /local:model-edom/);
    assert.equal(classifyPermissionReason('qzxvblorp').aiStatus, 'unavailable');
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
