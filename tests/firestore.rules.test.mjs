import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';

let env;
before(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST)
    throw new Error('Run with the Firebase Firestore emulator; production tests are prohibited.');
  env = await initializeTestEnvironment({
    projectId: 'demo-techlab',
    firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8') },
  });
});
beforeEach(async () => {
  await env.clearFirestore();
});
after(async () => {
  await env?.cleanup();
});
const data = (uid, overrides = {}) => ({
  uid,
  name: 'Nama Praktikan',
  number: '240001',
  role: 'praktikan',
  createdAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
  ...overrides,
});
const own = (uid = 'alice') => doc(env.authenticatedContext(uid).firestore(), 'users', uid);
test('push tokens are private, owner-only and cannot be reassigned by another account', async () => {
  const token = 'ExpoPushToken[test-device]';
  const ref = (uid) => doc(env.authenticatedContext(uid).firestore(), 'userPushTokens', token);
  const fields = { uid: 'alice', token, platform: 'android', updatedAt: serverTimestamp() };
  await assertSucceeds(setDoc(ref('alice'), fields));
  await assertSucceeds(getDoc(ref('alice')));
  await assertFails(getDoc(ref('bob')));
  await assertFails(setDoc(ref('bob'), { ...fields, uid: 'bob' }));
  await assertFails(deleteDoc(ref('bob')));
  await assertSucceeds(deleteDoc(ref('alice')));
  await assertSucceeds(deleteDoc(ref('alice')));
  await assertSucceeds(setDoc(ref('bob'), { ...fields, uid: 'bob' }));
});
test('notification history is owner-readable and server-written; delivery tokens never readable by clients', async () => {
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'users/alice/notifications/n1'), { title: 'Sesi dibuka' });
    await setDoc(doc(context.firestore(), 'notificationDeliveries/n1'), { uid: 'alice', token: 'secret-token' });
  });
  const alice = env.authenticatedContext('alice').firestore();
  const bob = env.authenticatedContext('bob').firestore();
  await assertSucceeds(getDoc(doc(alice, 'users/alice/notifications/n1')));
  await assertFails(getDoc(doc(bob, 'users/alice/notifications/n1')));
  await assertFails(setDoc(doc(alice, 'users/alice/notifications/n1'), { title: 'Forged' }));
  await assertFails(getDoc(doc(alice, 'notificationDeliveries/n1')));
  await assertFails(setDoc(doc(alice, 'notificationDeliveries/new'), { uid: 'alice' }));
});
async function seed(uid = 'alice', role = 'praktikan') {
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'users', uid), data(uid, { role }));
  });
}

test('owner creates, reads, and edits profile without changing identity or role', async () => {
  const ref = own();
  await assertSucceeds(setDoc(ref, data('alice')));
  await assertSucceeds(
    updateDoc(ref, { name: 'Nama Baru', number: '240002', updatedAt: serverTimestamp() }),
  );
  assert.equal((await assertSucceeds(getDoc(ref))).data().name, 'Nama Baru');
});
test('unauthenticated and other users cannot read or write profiles; lists are forbidden', async () => {
  await seed();
  for (const context of [
    env.unauthenticatedContext(),
    env.authenticatedContext('bob'),
    env.authenticatedContext('assistant', { role: 'asisten' }),
  ]) {
    const db = context.firestore();
    const ref = doc(db, 'users', 'alice');
    await assertFails(getDoc(ref));
    await assertFails(setDoc(ref, data('alice')));
    await assertFails(updateDoc(ref, { name: 'Hijacked', updatedAt: serverTimestamp() }));
    await assertFails(deleteDoc(ref));
    await assertFails(getDocs(collection(db, 'users')));
  }
  await assertFails(getDocs(collection(env.authenticatedContext('alice').firestore(), 'users')));
});
test('create rejects self-assigned assistant role, spoofed UID, arbitrary fields and stale timestamps', async () => {
  for (const overrides of [
    { role: 'asisten' },
    { role: 'admin' },
    { uid: 'bob' },
    { isAdmin: true },
    { createdAt: Timestamp.fromMillis(0) },
    { updatedAt: Timestamp.fromMillis(0) },
  ]) {
    await assertFails(setDoc(own(), data('alice', overrides)));
  }
});
test('create and update both enforce schema, field lengths, and types', async () => {
  const invalid = [
    { name: '' },
    { name: 'x'.repeat(101) },
    { name: ' Leading' },
    { name: 42 },
    { number: '' },
    { number: 'x'.repeat(33) },
    { number: 'invalid id' },
    { number: [] },
    { createdAt: 'yesterday' },
    { updatedAt: false },
  ];
  for (const fields of invalid) await assertFails(setDoc(own(), data('alice', fields)));
  const missing = data('alice');
  delete missing.number;
  await assertFails(setDoc(own(), missing));
  await seed();
  for (const fields of invalid)
    await assertFails(updateDoc(own(), { updatedAt: serverTimestamp(), ...fields }));
  await assertFails(setDoc(own(), missing));
});
test('owner cannot escalate, transfer ownership, delete, add fields, or change creation time', async () => {
  await seed();
  for (const fields of [
    { role: 'asisten' },
    { uid: 'bob' },
    { createdAt: serverTimestamp() },
    { extra: 'pollution' },
    { updatedAt: Timestamp.fromMillis(0) },
  ]) {
    await assertFails(updateDoc(own(), { updatedAt: serverTimestamp(), ...fields }));
  }
  await assertFails(deleteDoc(own()));
});
test('operator-provisioned assistant can edit own profile but cannot change own role', async () => {
  await seed('assistant', 'asisten');
  await assertSucceeds(
    updateDoc(own('assistant'), { name: 'Asisten Baru', updatedAt: serverTimestamp() }),
  );
  await assertFails(
    updateDoc(own('assistant'), { role: 'praktikan', updatedAt: serverTimestamp() }),
  );
});
async function seedLabScope(uid, courseNames = ['Basis Data', 'Praktikum']) {
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'aslabScopes', uid), { courseNames });
  });
}

function locationFields(uid) {
  return {
    name: 'Lab Informatika B', latitude: -7.0482375, longitude: 110.440765625, radiusMeters: 100,
    building: 'Gedung E FSM UNDIP', floor: 2, plusCode: '',
    pointType: 'building_map_reference', roomCenterVerified: false,
    source: 'Google Maps listing', caution: 'Building reference',
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: uid,
  };
}

function catalogBatch(db) {
  const batch = writeBatch(db);
  batch.set(doc(db, 'labCatalogRevisions', 'catalog'), { updatedAt: serverTimestamp() });
  return batch;
}

function createLab(db, id, courseName, fields) {
  const batch = catalogBatch(db);
  batch.set(doc(db, 'labLocations', id), { ...fields, catalogVersion: 2 });
  batch.set(doc(db, 'labManagers', id), { courseName });
  return batch.commit();
}

function updateLab(db, id, fields) {
  const batch = catalogBatch(db);
  batch.update(doc(db, 'labLocations', id), { ...fields, updatedAt: serverTimestamp() });
  return batch.commit();
}

function saveCourseSettings(db, key, courseName, graceMinutes, labIds = ['lab-b']) {
  const batch = catalogBatch(db);
  batch.set(doc(db, 'courseLabSettings', key), { courseName, graceMinutes, labIds, updatedAt: serverTimestamp() });
  return batch.commit();
}

test('one physical lab can serve two courses with independent grace and scoped editing', async () => {
  await seed('admin', 'admin');
  await seed('other-admin', 'admin');
  await seedLabScope('admin', ['Basis Data']);
  await seedLabScope('other-admin', ['Praktikum/PPK%']);
  const db = env.authenticatedContext('admin').firestore();
  const other = env.authenticatedContext('other-admin').firestore();
  await assertSucceeds(createLab(db, 'lab-b', 'Basis Data', locationFields('admin')));
  await assertSucceeds(saveCourseSettings(db, 'course-Basis Data', 'Basis Data', 5));
  await assertSucceeds(saveCourseSettings(other, 'course-Praktikum%2FPPK%25', 'Praktikum/PPK%', 10));
  await assertFails(saveCourseSettings(db, 'course-Praktikum%2FPPK%25', 'Praktikum/PPK%', 20));
  await assertFails(saveCourseSettings(db, 'course-Praktikum%2FPPK%25', 'Basis Data', 20));
  await assertFails(updateLab(other, 'lab-b', { radiusMeters: 500, updatedBy: 'other-admin' }));
  await assertSucceeds(updateLab(db, 'lab-b', { radiusMeters: 125, updatedBy: 'admin' }));
  assert.equal((await getDoc(doc(other, 'labLocations', 'lab-b'))).data().radiusMeters, 125);
  assert.equal((await getDoc(doc(db, 'courseLabSettings', 'course-Basis Data'))).data().graceMinutes, 5);
  assert.equal((await getDoc(doc(other, 'courseLabSettings', 'course-Praktikum%2FPPK%25'))).data().graceMinutes, 10);
  await assertFails(saveCourseSettings(db, 'course-Basis Data', 'Basis Data', 5, ['lab-b', 'bad/id']));
  await assertFails(saveCourseSettings(db, 'course-Basis Data', 'Basis Data', 5, []));
  for (const invalid of [-1, 1.5, '5']) {
    await assertFails(saveCourseSettings(db, 'course-Basis Data', 'Basis Data', invalid));
  }
});

test('physical lab validates coordinates, protects legacy fields, and keeps archive readable', async () => {
  await seed('admin', 'admin');
  await seedLabScope('admin');
  const db = env.authenticatedContext('admin').firestore();
  const location = locationFields('admin');
  await assertSucceeds(createLab(db, 'lab-b', 'Basis Data', location));
  await assertFails(createLab(db, 'outside', 'Jaringan', location));
  for (const [index, overrides] of [
    { latitude: -91 }, { longitude: 181 }, { radiusMeters: 0 }, { latitude: NaN },
    { graceMinutes: 5 }, { courseName: 'Basis Data' },
  ].entries()) {
    await assertFails(createLab(db, `invalid-${index}`, 'Basis Data', { ...location, ...overrides }));
  }
  const ref = doc(db, 'labLocations', 'lab-b');
  await assertSucceeds(updateLab(db, 'lab-b', { archivedAt: serverTimestamp() }));
  await assertSucceeds(getDoc(ref));
  await assertFails(updateLab(db, 'lab-b', { archivedAt: null }));
  await assertFails(deleteDoc(ref));
});

test('legacy lab stays readable and an in-scope Aslab can edit it using its existing ID', async () => {
  await seed('admin', 'admin');
  await seedLabScope('admin');
  await env.withSecurityRulesDisabled((context) =>
    setDoc(doc(context.firestore(), 'labLocations', 'legacy'), {
      ...locationFields('admin'), courseName: 'Basis Data', graceMinutes: 15,
    }),
  );
  const db = env.authenticatedContext('admin').firestore();
  await assertSucceeds(updateLab(db, 'legacy', { radiusMeters: 130 }));
  await assertFails(updateLab(db, 'legacy', { graceMinutes: 30 }));
  const existing = (await getDoc(doc(db, 'labLocations', 'legacy'))).data();
  assert.equal(existing.graceMinutes, 15);
  assert.equal(existing.radiusMeters, 130);

  // Legacy shared lab (no labManagers doc, null/missing courseName & metadata) can be edited and archived by a scoped Aslab.
  await env.withSecurityRulesDisabled((context) =>
    setDoc(doc(context.firestore(), 'labLocations', 'legacy-shared'), {
      name: 'Lab Bersama Lama',
      building: 'Gedung E',
      latitude: -7.048,
      longitude: 110.44,
      radiusMeters: 100,
      courseName: null,
      graceMinutes: null,
    }),
  );
  await assertSucceeds(updateLab(db, 'legacy-shared', {
    radiusMeters: 160,
    floor: null,
    plusCode: '',
    pointType: 'building_map_reference',
    roomCenterVerified: false,
    source: 'Test',
    caution: '',
    createdAt: serverTimestamp(),
    updatedBy: 'admin',
  }));
  assert.equal((await getDoc(doc(db, 'labLocations', 'legacy-shared'))).data().radiusMeters, 160);
  await assertSucceeds(updateLab(db, 'legacy-shared', { archivedAt: serverTimestamp(), updatedBy: 'admin' }));
  assert.ok((await getDoc(doc(db, 'labLocations', 'legacy-shared'))).data().archivedAt);

  // Archiving a bare legacy lab directly (without editing metadata first) also succeeds.
  await env.withSecurityRulesDisabled((context) =>
    setDoc(doc(context.firestore(), 'labLocations', 'legacy-bare-archive'), {
      name: 'Lab Bare Lama',
      building: 'Gedung E',
      latitude: -7.048,
      longitude: 110.44,
      radiusMeters: 100,
    }),
  );
  await assertSucceeds(updateLab(db, 'legacy-bare-archive', { archivedAt: serverTimestamp(), updatedBy: 'admin' }));
  assert.ok((await getDoc(doc(db, 'labLocations', 'legacy-bare-archive'))).data().archivedAt);

  // Legacy shared lab with extra unknown fields, string createdAt, and boolean archivedAt can still edit radius and archive.
  await env.withSecurityRulesDisabled((context) =>
    setDoc(doc(context.firestore(), 'labLocations', 'legacy-extra-fields'), {
      name: 'Lab Extra Legacy',
      building: 'Gedung E',
      latitude: -7.048,
      longitude: 110.44,
      radiusMeters: 100,
      floor: 2,
      plusCode: '',
      legacyNote: 'field lama tidak dikenal',
      createdAt: '2026-01-01T00:00:00Z',
      archivedAt: false,
    }),
  );
  await assertSucceeds(updateLab(db, 'legacy-extra-fields', {
    radiusMeters: 145,
    createdAt: serverTimestamp(),
    updatedBy: 'admin',
  }));
  assert.equal((await getDoc(doc(db, 'labLocations', 'legacy-extra-fields'))).data().radiusMeters, 145);
  await assertFails(updateLab(db, 'legacy-extra-fields', { courseName: 'Basis Data', updatedBy: 'admin' }));
  await assertSucceeds(updateLab(db, 'legacy-extra-fields', { archivedAt: serverTimestamp(), updatedBy: 'admin' }));
  assert.ok((await getDoc(doc(db, 'labLocations', 'legacy-extra-fields'))).data().archivedAt);
});

test('practitioners cannot write the catalog or course settings', async () => {
  await seed('student', 'praktikan');
  const student = env.authenticatedContext('student').firestore();
  await assertFails(createLab(student, 'lab-b', 'Basis Data', locationFields('student')));
  await assertFails(saveCourseSettings(student, 'course-Basis Data', 'Basis Data', 10));
});

test('only scoped Aslab writes schedules and new schedule labId must reference an active lab linked to the class course', async () => {
  await seed('admin', 'admin');
  await seed('assistant', 'asisten');
  await seedLabScope('admin');
  const admin = env.authenticatedContext('admin').firestore();
  const assistant = env.authenticatedContext('assistant').firestore();
  await assertSucceeds(createLab(admin, 'lab-b', 'Basis Data', locationFields('admin')));
  await assertSucceeds(saveCourseSettings(admin, 'course-Basis Data', 'Basis Data', 5));
  await env.withSecurityRulesDisabled(async (context) => {
    const seedDb = context.firestore();
    for (const [id, courseName] of [['class-bd', 'Basis Data'], ['class-ppk', 'Praktikum']]) {
      await setDoc(doc(seedDb, 'classes', id), { courseName, assistantIds: ['assistant'], studentIds: [] });
    }
  });
  const fields = {
    labId: 'lab-b', location: 'Lab Informatika B', title: 'Praktikum', classId: 'class-bd',
    startAt: new Date('2026-12-01T01:00:00Z'), endAt: new Date('2026-12-01T02:00:00Z'),
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(), archivedAt: null,
  };
  await assertFails(setDoc(doc(assistant, 'schedules', 'bd'), fields));
  await assertSucceeds(setDoc(doc(admin, 'schedules', 'bd'), fields));
  await assertFails(updateDoc(doc(assistant, 'schedules', 'bd'), { title: 'Edit Asprak', updatedAt: serverTimestamp() }));
  await assertSucceeds(updateLab(admin, 'lab-b', { archivedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(admin, 'schedules', 'archived'), fields));
  await assertSucceeds(updateDoc(doc(admin, 'schedules', 'bd'), { title: 'Judul baru', updatedAt: serverTimestamp() }));
});

test('Aslab creates sessions and syncs schedule changes while Asprak cannot', async () => {
  await seed('admin', 'admin');
  await seed('assistant', 'asisten');
  await seedLabScope('admin', ['Basis Data']);
  const adminDb = env.authenticatedContext('admin').firestore();
  const assistantDb = env.authenticatedContext('assistant').firestore();
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'classes', 'class-bd'), {
      courseName: 'Basis Data', assistantIds: ['assistant'], studentIds: ['student'],
    });
  });
  const startAt = Timestamp.fromDate(new Date('2026-12-01T01:00:00Z'));
  const endAt = Timestamp.fromDate(new Date('2026-12-01T02:00:00Z'));
  const scheduleFields = {
    classId: 'class-bd', title: 'Praktikum', location: 'Lab Informatika B',
    startAt, endAt, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), archivedAt: null,
  };
  await assertSucceeds(setDoc(doc(adminDb, 'schedules', 's1'), scheduleFields));
  await assertSucceeds(setDoc(doc(adminDb, 'schedules', 's2'), scheduleFields));
  const baseSession = {
    classId: 'class-bd', studentIds: ['student'], startAt, endAt, status: 'scheduled',
    openedAt: null, closedAt: null, cancelledAt: null, openedBy: null, closedBy: null,
    cancelledBy: null, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  };
  await assertSucceeds(setDoc(doc(adminDb, 'sessions', 's1'), {
    ...baseSession, scheduleId: 's1', createdBy: 'admin',
  }));
  await assertFails(setDoc(doc(assistantDb, 'sessions', 's2'), {
    ...baseSession, scheduleId: 's2', createdBy: 'assistant',
  }));
  await assertSucceeds(getDoc(doc(assistantDb, 'sessions', 's2')));

  const nextStartAt = Timestamp.fromDate(new Date('2026-12-01T03:00:00Z'));
  const nextEndAt = Timestamp.fromDate(new Date('2026-12-01T04:00:00Z'));
  await assertSucceeds(updateDoc(doc(adminDb, 'schedules', 's1'), {
    startAt: nextStartAt, endAt: nextEndAt, updatedAt: serverTimestamp(),
  }));
  const sync = { startAt: nextStartAt, endAt: nextEndAt, updatedAt: serverTimestamp() };
  await assertFails(updateDoc(doc(assistantDb, 'sessions', 's1'), sync));
  await assertSucceeds(updateDoc(doc(adminDb, 'sessions', 's1'), sync));
});
test('unimplemented feature collections and orphan subcollections are denied', async () => {
  const db = env.authenticatedContext('alice').firestore();
  for (const path of [
    'sessions/session-1',
    'attendance/session-1_alice',
    'permissions/request-1',
    'users/alice/private/settings',
    'users/missing/private/settings',
  ]) {
    await assertFails(getDoc(doc(db, path)));
    await assertFails(setDoc(doc(db, path), { ownerId: 'alice' }));
  }
});

test('attendance QR codes are assistant-only, tied to an open assigned session, and update safely', async () => {
  const now = Date.now();
  const expiresAt = Timestamp.fromMillis(now + 60_000);
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'users/assistant'), data('assistant', { role: 'asisten' }));
    await setDoc(doc(context.firestore(), 'users/student'), data('student'));
    await setDoc(doc(context.firestore(), 'classes/class-1'), { className: 'A', assistantIds: ['assistant'], studentIds: ['student'], memberIds: ['assistant', 'student'] });
    await setDoc(doc(context.firestore(), 'schedules/session-1'), { classId: 'class-1', archivedAt: null });
    await setDoc(doc(context.firestore(), 'sessions/session-1'), { scheduleId: 'session-1', classId: 'class-1', status: 'open', endAt: expiresAt });
    await setDoc(doc(context.firestore(), 'participants/class-1_student'), { classId: 'class-1', userId: 'student', studentName: 'Student', studentNumber: '240001', joinedAt: Timestamp.fromMillis(now - 1000), leftAt: null });
  });
  const assistantDb = env.authenticatedContext('assistant').firestore();
  const studentDb = env.authenticatedContext('student').firestore();
  const ref = doc(assistantDb, 'attendanceQrSessions/session-1');
  const record = { sessionId: 'session-1', classId: 'class-1', assistantId: 'assistant', attendanceCode: 'TL-M8ABC123-ABCDEFGH', status: 'active', expiresAt, updatedAt: serverTimestamp() };
  await assertSucceeds(setDoc(ref, record));
  await assertSucceeds(getDoc(ref));
  await assertFails(getDoc(doc(studentDb, 'attendanceQrSessions/session-1')));
  const codeRef = doc(assistantDb, 'attendanceQrCodes/TL-M8ABC123-ABCDEFGH');
  await assertSucceeds(setDoc(codeRef, record));
  await assertSucceeds(getDoc(doc(studentDb, 'attendanceQrCodes/TL-M8ABC123-ABCDEFGH')));
  await assertSucceeds(updateDoc(ref, { status: 'disabled', updatedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(codeRef, { status: 'disabled', updatedAt: serverTimestamp() }));
  await assertFails(getDoc(doc(studentDb, 'attendanceQrCodes/TL-M8ABC123-ABCDEFGH')));
  await assertFails(updateDoc(doc(studentDb, 'attendanceQrSessions/session-1'), { attendanceCode: 'FORGED', updatedAt: serverTimestamp() }));
  await assertFails(getDocs(collection(assistantDb, 'attendanceQrSessions')));

  // Once the schedule is marked deleted, reactivating or creating new QR codes must fail.
  await env.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), 'schedules/session-1'), { deletedAt: Timestamp.now() });
  });
  await assertFails(updateDoc(ref, { status: 'active', attendanceCode: 'TL-M8ABC123-ZZZZZZZZ', updatedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(assistantDb, 'attendanceQrCodes/TL-M8ABC123-ZZZZZZZZ'), {
    ...record,
    attendanceCode: 'TL-M8ABC123-ZZZZZZZZ',
  }));
});

test('attendance QR stays generatable and regeneratable for late sessions left open past scheduled endAt', async () => {
  const now = Date.now();
  const pastEndAt = Timestamp.fromMillis(now - 60_000);
  const openEndedExpiry = Timestamp.fromMillis(253402300799999);
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'users/assistant'), data('assistant', { role: 'asisten' }));
    await setDoc(doc(context.firestore(), 'users/student'), data('student'));
    await setDoc(doc(context.firestore(), 'classes/class-late'), { className: 'A', assistantIds: ['assistant'], studentIds: ['student'], memberIds: ['assistant', 'student'] });
    await setDoc(doc(context.firestore(), 'schedules/session-late'), { classId: 'class-late', archivedAt: null });
    await setDoc(doc(context.firestore(), 'sessions/session-late'), { scheduleId: 'session-late', classId: 'class-late', status: 'open', endAt: pastEndAt });
    // Seed a legacy QR session that expired at pastEndAt to verify regeneration upgrades expiresAt cleanly.
    await setDoc(doc(context.firestore(), 'attendanceQrSessions/session-late-legacy'), {
      sessionId: 'session-late-legacy',
      classId: 'class-late',
      assistantId: 'assistant',
      attendanceCode: 'TL-OLD12345-ABCDEFGH',
      status: 'active',
      expiresAt: pastEndAt,
      updatedAt: pastEndAt,
    });
    await setDoc(doc(context.firestore(), 'schedules/session-late-legacy'), { classId: 'class-late', archivedAt: null });
    await setDoc(doc(context.firestore(), 'sessions/session-late-legacy'), { scheduleId: 'session-late-legacy', classId: 'class-late', status: 'open', endAt: pastEndAt });
  });
  const assistantDb = env.authenticatedContext('assistant').firestore();
  const studentDb = env.authenticatedContext('student').firestore();

  const lateRecord = {
    sessionId: 'session-late',
    classId: 'class-late',
    assistantId: 'assistant',
    attendanceCode: 'TL-LATE0001-ABCDEFGH',
    status: 'active',
    expiresAt: openEndedExpiry,
    updatedAt: serverTimestamp(),
  };
  await assertSucceeds(setDoc(doc(assistantDb, 'attendanceQrSessions/session-late'), lateRecord));
  await assertSucceeds(setDoc(doc(assistantDb, 'attendanceQrCodes/TL-LATE0001-ABCDEFGH'), lateRecord));
  await assertSucceeds(getDoc(doc(studentDb, 'attendanceQrCodes/TL-LATE0001-ABCDEFGH')));

  // Regenerating a legacy expired QR on an open session updates expiresAt cleanly.
  const regeneratedRecord = {
    sessionId: 'session-late-legacy',
    classId: 'class-late',
    assistantId: 'assistant',
    attendanceCode: 'TL-LATE0002-ABCDEFGH',
    status: 'active',
    expiresAt: openEndedExpiry,
    updatedAt: serverTimestamp(),
  };
  await assertSucceeds(setDoc(doc(assistantDb, 'attendanceQrSessions/session-late-legacy'), regeneratedRecord));
  await assertSucceeds(setDoc(doc(assistantDb, 'attendanceQrCodes/TL-LATE0002-ABCDEFGH'), regeneratedRecord));

  // Expired timestamps must still be rejected.
  await assertFails(setDoc(doc(assistantDb, 'attendanceQrCodes/TL-PAST0001-ABCDEFGH'), {
    ...lateRecord,
    attendanceCode: 'TL-PAST0001-ABCDEFGH',
    expiresAt: pastEndAt,
  }));
});

test('Aslab approves, revokes (partial and final) via Firestore rules, and revoked account can reapply and be re-approved', async () => {
  await seed('admin', 'admin');
  await seedLabScope('admin', ['Basis Data', 'Pemrograman Perangkat Bergerak']);
  await seed('assistant', 'asisten');
  await seed('alice');
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'userDirectory', 'alice'), {
      uid: 'alice', name: 'Nama Praktikan', number: '240001', role: 'praktikan', updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'users', 'mismatch'), data('mismatch', { number: '999' }));
    for (const [id, courseName] of [['class-1', 'Basis Data'], ['class-2', 'Pemrograman Perangkat Bergerak']]) {
      await setDoc(doc(db, 'classes', id), {
        className: id, courseName, assistantIds: [], studentIds: [], memberIds: [],
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(), archivedAt: null,
      });
    }
  });

  const candidateDb = env.authenticatedContext('candidate').firestore();
  const candidateProfile = doc(candidateDb, 'users', 'candidate');
  const setup = writeBatch(candidateDb);
  setup.set(candidateProfile, data('candidate', { role: 'calon_asprak' }));
  setup.set(doc(candidateDb, 'userDirectory', 'candidate'), {
    uid: 'candidate', name: 'Nama Praktikan', number: '240001', role: 'calon_asprak', updatedAt: serverTimestamp(),
  });
  await assertSucceeds(setup.commit());
  await assertFails(getDocs(collection(candidateDb, 'labLocations')));
  await assertFails(getDocs(collection(candidateDb, 'userDirectory')));
  await assertFails(updateDoc(candidateProfile, { number: '999', updatedAt: serverTimestamp() }));

  const adminDb = env.authenticatedContext('admin').firestore();
  const profile = doc(adminDb, 'users', 'candidate');
  const directory = doc(adminDb, 'userDirectory', 'candidate');

  function assign(db, uid, role, extra = {}, classIds = null) {
    const batch = writeBatch(db);
    const fields = { role, updatedAt: serverTimestamp() };
    batch.update(doc(db, 'users', uid), { ...fields, ...extra });
    batch.update(doc(db, 'userDirectory', uid), fields);
    if (classIds !== null) {
      batch.set(doc(db, 'asprakAssignments', uid), { uid, classIds, updatedAt: serverTimestamp() });
    }
    return batch.commit();
  }

  await assertSucceeds(getDocs(collection(adminDb, 'userDirectory')));
  await assertFails(getDoc(profile));
  await assertFails(assign(candidateDb, 'candidate', 'asisten', { practitionerUid: 'alice' }, []));
  await assertFails(assign(env.authenticatedContext('assistant').firestore(), 'candidate', 'asisten', { practitionerUid: 'alice' }, []));
  await assertFails(assign(adminDb, 'candidate', 'asisten', { practitionerUid: 'mismatch' }, []));
  await assertFails(assign(adminDb, 'candidate', 'asisten', { practitionerUid: 'candidate' }, []));
  await assertFails(assign(adminDb, 'candidate', 'admin', {}, []));
  await assertFails(assign(adminDb, 'alice', 'asisten', { practitionerUid: 'mismatch' }, []));
  await assertFails(updateDoc(profile, { role: 'asisten', practitionerUid: 'alice', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(directory, { role: 'asisten', updatedAt: serverTimestamp() }));
  // Approval requires atomic asprakAssignments write.
  await assertFails(assign(adminDb, 'candidate', 'asisten', { practitionerUid: 'alice' }));

  // Valid Firestore approval with class-1 assignment + audit history.
  const approveBatch = writeBatch(adminDb);
  approveBatch.update(profile, {
    role: 'asisten', practitionerUid: 'alice', rejectionReason: deleteField(), reappliedAt: deleteField(), updatedAt: serverTimestamp(),
  });
  approveBatch.update(directory, { role: 'asisten', rejectionReason: deleteField(), updatedAt: serverTimestamp() });
  approveBatch.update(doc(adminDb, 'classes', 'class-1'), {
    assistantIds: ['candidate'], memberIds: ['candidate'], updatedAt: serverTimestamp(),
  });
  approveBatch.set(doc(adminDb, 'asprakAssignments', 'candidate'), {
    uid: 'candidate', classIds: ['class-1'], updatedAt: serverTimestamp(),
  });
  approveBatch.set(doc(adminDb, 'asprakAssignmentHistory', 'op-approve-1'), {
    action: 'approve', uid: 'candidate', actorUid: 'admin', classId: 'class-1',
    removedClassIds: [], role: 'asisten', createdAt: serverTimestamp(),
  });
  await assertSucceeds(approveBatch.commit());
  await assertSucceeds(getDocs(collection(candidateDb, 'labLocations')));

  // Assign second class (class-2), then revoke only class-1 (cannot revoke role while class-2 remains).
  const assignSecond = writeBatch(adminDb);
  assignSecond.update(doc(adminDb, 'classes', 'class-2'), {
    assistantIds: ['candidate'], memberIds: ['candidate'], updatedAt: serverTimestamp(),
  });
  assignSecond.set(doc(adminDb, 'asprakAssignments', 'candidate'), {
    uid: 'candidate', classIds: ['class-1', 'class-2'], updatedAt: serverTimestamp(),
  });
  await assertSucceeds(assignSecond.commit());
  await assertFails(assign(adminDb, 'candidate', 'asprak_dicabut', {}, ['class-2']));

  // Final revocation clears classIds and immediately revokes role.
  const revokeBatch = writeBatch(adminDb);
  revokeBatch.update(doc(adminDb, 'classes', 'class-1'), { assistantIds: [], memberIds: [], updatedAt: serverTimestamp() });
  revokeBatch.update(doc(adminDb, 'classes', 'class-2'), { assistantIds: [], memberIds: [], updatedAt: serverTimestamp() });
  revokeBatch.set(doc(adminDb, 'asprakAssignments', 'candidate'), { uid: 'candidate', classIds: [], updatedAt: serverTimestamp() });
  revokeBatch.update(profile, { role: 'asprak_dicabut', updatedAt: serverTimestamp() });
  revokeBatch.update(directory, { role: 'asprak_dicabut', updatedAt: serverTimestamp() });
  revokeBatch.set(doc(adminDb, 'asprakAssignmentHistory', 'op-revoke-1'), {
    action: 'revoke', uid: 'candidate', actorUid: 'admin', classId: 'class-2',
    removedClassIds: ['class-2'], role: 'asprak_dicabut', createdAt: serverTimestamp(),
  });
  await assertSucceeds(revokeBatch.commit());
  await assertFails(getDocs(collection(candidateDb, 'labLocations')));

  // Revoked account cannot reapply without syncing directory; valid reapply succeeds once.
  await assertFails(updateDoc(candidateProfile, {
    role: 'calon_asprak', reappliedAt: serverTimestamp(), updatedAt: serverTimestamp(),
  }));
  const resubmit = () => {
    const batch = writeBatch(candidateDb);
    const changedAt = serverTimestamp();
    const fields = { role: 'calon_asprak', updatedAt: changedAt };
    batch.update(candidateProfile, { ...fields, reappliedAt: changedAt });
    batch.update(doc(candidateDb, 'userDirectory', 'candidate'), fields);
    return batch.commit();
  };
  await assertSucceeds(resubmit());
  console.log('before duplicate resubmit');
  await assertFails(resubmit());
  console.log('before stored read');
  const stored = (await getDoc(candidateProfile)).data();
  assert.equal(stored.uid, 'candidate');
  assert.equal(stored.practitionerUid, 'alice');
  assert.equal(stored.number, '240001');
  assert.equal(stored.role, 'calon_asprak');
  await assertFails(getDocs(collection(candidateDb, 'labLocations')));
  await assertFails(assign(candidateDb, 'candidate', 'asisten', { practitionerUid: 'alice' }, []));
  await assertFails(updateDoc(doc(adminDb, 'users', 'admin'), { role: 'praktikan', updatedAt: serverTimestamp() }));

  // Re-approval clears reappliedAt and restores active Asprak access with new class assignment.
  const reapprove = writeBatch(adminDb);
  reapprove.update(profile, {
    role: 'asisten', practitionerUid: 'alice', rejectionReason: deleteField(), reappliedAt: deleteField(), updatedAt: serverTimestamp(),
  });
  reapprove.update(directory, { role: 'asisten', rejectionReason: deleteField(), updatedAt: serverTimestamp() });
  reapprove.update(doc(adminDb, 'classes', 'class-2'), {
    assistantIds: ['candidate'], memberIds: ['candidate'], updatedAt: serverTimestamp(),
  });
  reapprove.set(doc(adminDb, 'asprakAssignments', 'candidate'), {
    uid: 'candidate', classIds: ['class-2'], updatedAt: serverTimestamp(),
  });
  await assertSucceeds(reapprove.commit());
  assert.equal((await getDoc(candidateProfile)).data().reappliedAt, undefined);
  await assertSucceeds(getDocs(collection(candidateDb, 'labLocations')));
});

test('Aslab can reject a candidate and manage a class in their course scope', async () => {
  await seed('admin', 'admin');
  await seedLabScope('admin');
  await seed('rejected', 'calon_asprak');
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'userDirectory', 'rejected'), {
      uid: 'rejected', name: 'Nama Praktikan', number: '240001', role: 'calon_asprak', updatedAt: serverTimestamp(),
    });
  });
  const db = env.authenticatedContext('admin').firestore();
  const fields = { role: 'asprak_ditolak', updatedAt: serverTimestamp() };
  const batch = writeBatch(db);
  batch.update(doc(db, 'users', 'rejected'), fields);
  batch.update(doc(db, 'userDirectory', 'rejected'), fields);
  await assertSucceeds(batch.commit());
  assert.equal((await getDoc(own('rejected'))).data().role, 'asprak_ditolak');
  const classRef = doc(db, 'classes', 'admin-class');
  await assertSucceeds(setDoc(classRef, {
    className: 'Informatika A', courseName: 'Praktikum', assistantIds: [], studentIds: [],
    memberIds: [], createdAt: serverTimestamp(), updatedAt: serverTimestamp(), archivedAt: null,
  }));
  await assertSucceeds(updateDoc(classRef, { className: 'Informatika B', updatedAt: serverTimestamp() }));
});

test('only eligible rejected applicants can continue as Practitioner using the same UID', async () => {
  await seed('admin', 'admin');
  const admin = env.authenticatedContext('admin').firestore();
  async function seedCandidate(uid, role = 'calon_asprak') {
    await seed(uid, role);
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'userDirectory', uid), {
        uid, name: 'Nama Praktikan', number: '240001', role, updatedAt: serverTimestamp(),
      });
    });
  }
  function updateAccount(db, uid, fields) {
    const batch = writeBatch(db);
    for (const path of ['users', 'userDirectory']) {
      batch.update(doc(db, path, uid), { ...fields, updatedAt: serverTimestamp() });
    }
    return batch.commit();
  }
  function continueAccount(uid, overrides = {}) {
    const db = env.authenticatedContext(uid).firestore();
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', uid), {
      role: 'praktikan', rejectionReason: deleteField(), updatedAt: serverTimestamp(), ...overrides,
    });
    batch.set(doc(db, 'userDirectory', uid), {
      uid, name: 'Nama Praktikan', number: '240001', role: 'praktikan', updatedAt: serverTimestamp(),
    });
    return batch.commit();
  }

  await seedCandidate('candidate');
  await seedCandidate('other');
  await seedCandidate('legacy', 'asprak_ditolak');
  const candidate = env.authenticatedContext('candidate').firestore();
  await assertFails(continueAccount('candidate'));
  await assertFails(continueAccount('legacy'));
  await assertFails(updateAccount(candidate, 'candidate', {
    role: 'asprak_ditolak', rejectionReason: 'no_practitioner_account',
  }));
  await assertSucceeds(updateAccount(admin, 'other', { role: 'asprak_ditolak', rejectionReason: 'other' }));
  await assertFails(continueAccount('other'));
  await assertFails(updateAccount(admin, 'other', { rejectionReason: 'no_practitioner_account' }));
  await assertSucceeds(updateAccount(admin, 'legacy', { rejectionReason: 'no_practitioner_account' }));
  await assertSucceeds(continueAccount('legacy'));

  await assertSucceeds(updateAccount(admin, 'candidate', {
    role: 'asprak_ditolak', rejectionReason: 'no_practitioner_account',
  }));
  const profile = doc(candidate, 'users', 'candidate');
  const directory = doc(candidate, 'userDirectory', 'candidate');
  await assertFails(updateDoc(profile, {
    role: 'praktikan', rejectionReason: deleteField(), updatedAt: serverTimestamp(),
  }));
  await assertFails(continueAccount('candidate', { role: 'asisten' }));
  await assertSucceeds(continueAccount('candidate'));
  for (const ref of [profile, directory]) {
    const data = (await getDoc(ref)).data();
    assert.equal(data.uid, 'candidate');
    assert.equal(data.role, 'praktikan');
    assert.equal(data.rejectionReason, undefined);
  }
});

test('bills, paymentAttempts, and paymentWebhookLogs enforce owner-read and server-only writes', async () => {
  await seed('alice', 'praktikan');
  await seed('bob', 'praktikan');
  await seed('admin', 'admin');
  await env.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.firestore();
    await setDoc(doc(adminDb, 'bills', 'bill-alice-1'), {
      billId: 'bill-alice-1',
      studentUid: 'alice',
      amountIdr: 15000,
      status: 'unpaid',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(adminDb, 'paymentAttempts', 'TLB-TEST-ORDER-1'), {
      orderId: 'TLB-TEST-ORDER-1',
      billId: 'bill-alice-1',
      studentUid: 'alice',
      amountIdr: 15000,
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(adminDb, 'paymentWebhookLogs', 'evt-1'), {
      orderId: 'TLB-TEST-ORDER-1',
      outcome: 'applied',
      receivedAt: serverTimestamp(),
    });
  });

  const alice = env.authenticatedContext('alice').firestore();
  const bob = env.authenticatedContext('bob').firestore();
  const admin = env.authenticatedContext('admin').firestore();
  const anon = env.unauthenticatedContext().firestore();

  // Owner and admin can read bills and attempts; other practitioner & anonymous cannot.
  await assertSucceeds(getDoc(doc(alice, 'bills', 'bill-alice-1')));
  await assertSucceeds(getDocs(query(collection(alice, 'bills'), where('studentUid', '==', 'alice'))));
  await assertSucceeds(getDoc(doc(alice, 'paymentAttempts', 'TLB-TEST-ORDER-1')));
  await assertSucceeds(getDocs(query(collection(alice, 'paymentAttempts'), where('studentUid', '==', 'alice'))));
  await assertSucceeds(getDoc(doc(admin, 'bills', 'bill-alice-1')));
  await assertSucceeds(getDocs(collection(admin, 'bills')));
  await assertSucceeds(getDoc(doc(admin, 'paymentAttempts', 'TLB-TEST-ORDER-1')));

  await assertFails(getDoc(doc(bob, 'bills', 'bill-alice-1')));
  await assertFails(getDocs(collection(bob, 'bills')));
  await assertFails(getDoc(doc(bob, 'paymentAttempts', 'TLB-TEST-ORDER-1')));
  await assertFails(getDocs(collection(bob, 'paymentAttempts')));
  await assertFails(getDoc(doc(anon, 'bills', 'bill-alice-1')));

  // Webhook logs are strictly server-only (not even admin or owner can read or write).
  await assertFails(getDoc(doc(alice, 'paymentWebhookLogs', 'evt-1')));
  await assertFails(getDoc(doc(admin, 'paymentWebhookLogs', 'evt-1')));
  await assertFails(setDoc(doc(admin, 'paymentWebhookLogs', 'evt-2'), { outcome: 'fake' }));

  // No client (including owner or admin) can directly create, update, or delete bills or attempts.
  await assertFails(updateDoc(doc(alice, 'bills', 'bill-alice-1'), { status: 'paid' }));
  await assertFails(updateDoc(doc(admin, 'bills', 'bill-alice-1'), { status: 'paid' }));
  await assertFails(deleteDoc(doc(admin, 'bills', 'bill-alice-1')));
  await assertFails(setDoc(doc(alice, 'bills', 'bill-forged'), { studentUid: 'alice', amountIdr: 1, status: 'paid' }));
  await assertFails(updateDoc(doc(alice, 'paymentAttempts', 'TLB-TEST-ORDER-1'), { status: 'paid' }));
  await assertFails(setDoc(doc(alice, 'paymentAttempts', 'TLB-FORGED'), { billId: 'bill-alice-1', studentUid: 'alice', status: 'paid' }));
  await assertFails(deleteDoc(doc(admin, 'paymentAttempts', 'TLB-TEST-ORDER-1')));
});
