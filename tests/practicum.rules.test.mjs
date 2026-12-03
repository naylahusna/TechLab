import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from '@firebase/rules-unit-testing';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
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

const startAt = Timestamp.fromMillis(Date.now() - 10 * 60 * 1000);
const endAt = Timestamp.fromMillis(Date.now() + 110 * 60 * 1000);

async function seedUser(uid, role = 'praktikan', number = '240101001') {
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'users', uid), {
      uid,
      name: role === 'asisten' ? 'Asisten Demo' : 'Praktikan Demo',
      number,
      role,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    });
  });
}

async function seedAslab(uid, courseNames) {
  await seedUser(uid, 'admin');
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'aslabScopes', uid), { courseNames });
  });
}

async function seedClass(classId, assistantId, studentIds = [], courseName = 'Pemrograman Perangkat Bergerak') {
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'classes', classId), {
      className: 'Informatika A',
      courseName,
      assistantIds: [assistantId],
      studentIds,
      memberIds: [assistantId, ...studentIds],
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
      archivedAt: null,
    });
  });
}

async function seedParticipant(classId, userId, studentNumber) {
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'participants', `${classId}_${userId}`), {
      classId,
      userId,
      studentName: 'Praktikan Demo',
      studentNumber,
      joinedAt: Timestamp.now(),
      leftAt: null,
    });
  });
}

async function seedSchedule(scheduleId, classId) {
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'schedules', scheduleId), {
      classId,
      title: 'Pertemuan 5',
      startAt,
      endAt,
      location: 'Lab Informatika B',
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
      archivedAt: null,
    });
  });
}

async function seedSession(sessionId, scheduleId, classId, status = 'scheduled', studentIds = []) {
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'sessions', sessionId), {
      scheduleId,
      classId,
      studentIds,
      startAt,
      endAt,
      status,
      openedAt: status === 'scheduled' ? null : Timestamp.now(),
      closedAt: status === 'closed' ? Timestamp.now() : null,
      cancelledAt: null,
      openedBy: status === 'scheduled' ? null : 'asisten-1',
      closedBy: status === 'closed' ? 'asisten-1' : null,
      cancelledBy: null,
      createdBy: 'asisten-1',
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
      locationSnapshot: {
        labId: 'lab-b',
        name: 'Lab Informatika B',
        latitude: -7.0,
        longitude: 110.0,
        radiusMeters: 100,
      },
      policySnapshot: { graceMinutes: 10 },
    });
  });
}

test('schedule overview allows empty membership queries but rejects unscoped and foreign queries', async () => {
  await seedUser('praktikan-1');
  await seedUser('asisten-1', 'asisten');
  for (const uid of ['praktikan-1', 'asisten-1']) {
    const db = env.authenticatedContext(uid).firestore();
    const result = await assertSucceeds(
      getDocs(query(collection(db, 'classes'), where(uid.startsWith('asisten') ? 'assistantIds' : 'studentIds', 'array-contains', uid))),
    );
    assert.equal(result.empty, true);
    await assertFails(getDocs(collection(db, 'classes')));
    await assertFails(
      getDocs(query(collection(db, 'classes'), where(uid.startsWith('asisten') ? 'assistantIds' : 'studentIds', 'array-contains', 'someone-else'))),
    );
  }
});

test('schedule overview queries work for both roles and deny unrelated schedules and sessions', async () => {
  await seedUser('asisten-1', 'asisten');
  await seedUser('praktikan-1');
  await seedUser('praktikan-2');
  await seedClass('class-1', 'asisten-1', ['praktikan-1']);
  await seedSchedule('schedule-1', 'class-1');
  await seedSession('schedule-1', 'schedule-1', 'class-1', 'open', ['praktikan-1']);
  for (const uid of ['asisten-1', 'praktikan-1']) {
    const db = env.authenticatedContext(uid).firestore();
    const classes = await assertSucceeds(
      getDocs(query(collection(db, 'classes'), where(uid.startsWith('asisten') ? 'assistantIds' : 'studentIds', 'array-contains', uid))),
    );
    assert.equal(classes.size, 1);
    for (const name of ['schedules', 'sessions']) {
      const result = await assertSucceeds(
        getDocs(query(collection(db, name), where('classId', '==', 'class-1'), orderBy('startAt', 'asc'))),
      );
      assert.equal(result.size, 1);
      const outsider = env.authenticatedContext('praktikan-2').firestore();
      await assertFails(
        getDocs(query(collection(outsider, name), where('classId', '==', 'class-1'), orderBy('startAt', 'asc'))),
      );
    }
  }
});

test('practitioners can read their own history when the class roster is stale', async () => {
  await seedUser('asisten-1', 'asisten');
  await seedUser('praktikan-1');
  await seedUser('praktikan-2');
  await seedClass('class-1', 'asisten-1');
  await seedParticipant('class-1', 'praktikan-1', '240101001');
  await seedSchedule('schedule-1', 'class-1');
  await seedSession('schedule-1', 'schedule-1', 'class-1', 'closed', ['praktikan-1']);
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'attendances', 'schedule-1_praktikan-1'), {
      sessionId: 'schedule-1',
      classId: 'class-1',
      userId: 'praktikan-1',
      status: 'present',
      recordedAt: Timestamp.now(),
    });
  });

  const practitioner = env.authenticatedContext('praktikan-1').firestore();
  await env.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), 'classes', 'class-1'), { studentIds: [] });
  });

  await assertSucceeds(getDoc(doc(practitioner, 'classes', 'class-1')));
  await assertSucceeds(getDoc(doc(practitioner, 'schedules', 'schedule-1')));
  await assertSucceeds(getDoc(doc(practitioner, 'attendances', 'schedule-1_praktikan-1')));

  const otherPractitioner = env.authenticatedContext('praktikan-2').firestore();
  await assertFails(getDoc(doc(otherPractitioner, 'classes', 'class-1')));
});

test('only a scoped Aslab can create a class and assign active Asprak accounts', async () => {
  await seedUser('asisten-1', 'asisten');
  await seedUser('asisten-2', 'asisten');
  await seedUser('calon-1', 'calon_asprak');
  await seedUser('praktikan-1');

  await seedAslab('admin-1', ['Pemrograman Perangkat Bergerak']);
  const admin = env.authenticatedContext('admin-1').firestore();
  await assertSucceeds(
    setDoc(doc(admin, 'classes', 'class-1'), {
      className: 'Informatika A',
      courseName: 'Pemrograman Perangkat Bergerak',
      assistantIds: [],
      studentIds: [],
      memberIds: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      archivedAt: null,
    }),
  );

  // Scoped Aslab can assign an active Asprak, but cannot assign a Praktikan or calon_asprak.
  await assertFails(updateDoc(doc(admin, 'classes', 'class-1'), {
    assistantIds: ['praktikan-1'], memberIds: ['praktikan-1'], updatedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(doc(admin, 'classes', 'class-1'), {
    assistantIds: ['calon-1'], memberIds: ['calon-1'], updatedAt: serverTimestamp(),
  }));
  await assertSucceeds(updateDoc(doc(admin, 'classes', 'class-1'), {
    assistantIds: ['asisten-1'], memberIds: ['asisten-1'], updatedAt: serverTimestamp(),
  }));
  const otherAssistant = env.authenticatedContext('asisten-2').firestore();
  await assertFails(
    updateDoc(doc(otherAssistant, 'classes', 'class-1'), {
      className: 'Hijack',
      updatedAt: serverTimestamp(),
    }),
  );

  const practitioner = env.authenticatedContext('praktikan-1').firestore();
  await assertFails(
    setDoc(doc(practitioner, 'classes', 'class-2'), {
      className: 'Kelas Palsu',
      courseName: 'Palsu',
      assistantIds: ['praktikan-1'],
      studentIds: [],
      memberIds: ['praktikan-1'],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      archivedAt: null,
    }),
  );
});

test('scoped Aslab adds participants with matching identities and Asprak cannot change distribution', async () => {
  await seedUser('asisten-1', 'asisten');
  await seedUser('praktikan-1', 'praktikan', '240101001');
  await seedUser('praktikan-2', 'praktikan', '240101002');
  await seedClass('class-1', 'asisten-1');

  await seedAslab('admin-1', ['Pemrograman Perangkat Bergerak']);
  const admin = env.authenticatedContext('admin-1').firestore();
  const assistant = env.authenticatedContext('asisten-1').firestore();
  const participant = {
    classId: 'class-1', userId: 'praktikan-1', studentName: 'Praktikan Demo',
    studentNumber: '240101001', joinedAt: serverTimestamp(), leftAt: null,
  };
  await assertFails(setDoc(doc(assistant, 'participants', 'class-1_praktikan-1'), participant));
  await assertFails(updateDoc(doc(assistant, 'classes', 'class-1'), {
    studentIds: ['praktikan-1'], memberIds: ['asisten-1', 'praktikan-1'], updatedAt: serverTimestamp(),
  }));
  await assertSucceeds(
    setDoc(doc(admin, 'participants', 'class-1_praktikan-1'), {
      classId: 'class-1',
      userId: 'praktikan-1',
      studentName: 'Praktikan Demo',
      studentNumber: '240101001',
      joinedAt: serverTimestamp(),
      leftAt: null,
    }),
  );
  await assertFails(
    setDoc(doc(admin, 'participants', 'class-1_praktikan-2'), {
      classId: 'class-1',
      userId: 'praktikan-2',
      studentName: 'Praktikan Demo 2',
      studentNumber: '999999',
      joinedAt: serverTimestamp(),
      leftAt: null,
    }),
  );
});

test('course and roster changes apply to an existing authenticated context', async () => {
  await seedAslab('admin-1', ['Basis Data']);
  await seedUser('asisten-1', 'asisten');
  await seedUser('praktikan-1');
  await seedClass('allowed', 'asisten-1', ['praktikan-1'], 'Basis Data');
  await seedClass('other', 'asisten-1', [], 'Jaringan');
  await seedSchedule('schedule-1', 'allowed');
  await seedSession('schedule-1', 'schedule-1', 'allowed');

  const admin = env.authenticatedContext('admin-1').firestore();
  const assistant = env.authenticatedContext('asisten-1').firestore();
  const student = env.authenticatedContext('praktikan-1').firestore();
  const guest = env.unauthenticatedContext().firestore();
  await assertSucceeds(getDoc(doc(admin, 'classes', 'allowed')));
  await assertSucceeds(getDocs(query(collection(admin, 'classes'), where('courseName', 'in', ['Basis Data']))));
  await assertFails(getDoc(doc(admin, 'classes', 'other')));
  await assertFails(getDocs(collection(admin, 'classes')));
  await assertFails(setDoc(doc(admin, 'aslabScopes', 'admin-1'), { courseNames: ['Jaringan'] }));
  await assertSucceeds(getDoc(doc(assistant, 'sessions', 'schedule-1')));
  await assertSucceeds(getDoc(doc(student, 'sessions', 'schedule-1')));
  await assertFails(getDoc(doc(guest, 'sessions', 'schedule-1')));

  await assertSucceeds(updateDoc(doc(admin, 'classes', 'allowed'), {
    studentIds: [], memberIds: ['asisten-1'], updatedAt: serverTimestamp(),
  }));
  await env.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), 'classes', 'allowed'), {
      assistantIds: [], memberIds: [], updatedAt: serverTimestamp(),
    });
  });
  await assertFails(getDoc(doc(assistant, 'sessions', 'schedule-1')));
  await assertFails(getDoc(doc(student, 'sessions', 'schedule-1')));
  await assertSucceeds(getDoc(doc(assistant, 'classes', 'other')));
});

test('roster lab can be assigned once and must be linked to the class course', async () => {
  await seedAslab('admin-1', ['Basis Data']);
  await seedClass('class-roster', 'asisten-1', [], 'Basis Data');
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'labLocations', 'linked-lab'), { name: 'Lab A', catalogVersion: 2 });
    await setDoc(doc(db, 'labLocations', 'other-lab'), { name: 'Lab B', catalogVersion: 2 });
    await setDoc(doc(db, 'courseLabSettings', 'course-Basis Data'), { labIds: ['linked-lab'] });
  });
  const admin = env.authenticatedContext('admin-1').firestore();
  const ref = doc(admin, 'classes', 'class-roster');
  const bind = (labId, courseId = 'course-Basis Data') =>
    updateDoc(ref, { labId, courseId, updatedAt: serverTimestamp() });
  await assertFails(bind('other-lab'));
  await assertFails(bind('linked-lab', 'course-lain'));
  await assertSucceeds(bind('linked-lab'));
  await assertFails(bind('other-lab'));
  assert.equal((await getDoc(ref)).data().labId, 'linked-lab');
});

test('practitioner reads only classes, schedules, and sessions of their enrollment', async () => {
  await seedUser('asisten-1', 'asisten');
  await seedUser('praktikan-1');
  await seedUser('praktikan-2');
  await seedClass('class-1', 'asisten-1', ['praktikan-1']);
  await seedParticipant('class-1', 'praktikan-1', '240101001');
  await seedSchedule('schedule-1', 'class-1');
  await seedSession('schedule-1', 'schedule-1', 'class-1', 'open');

  const enrolled = env.authenticatedContext('praktikan-1').firestore();
  await assertSucceeds(getDoc(doc(enrolled, 'classes', 'class-1')));
  await assertSucceeds(getDoc(doc(enrolled, 'schedules', 'schedule-1')));
  await assertSucceeds(getDoc(doc(enrolled, 'sessions', 'schedule-1')));

  const outsider = env.authenticatedContext('praktikan-2').firestore();
  await assertFails(getDoc(doc(outsider, 'classes', 'class-1')));
  await assertFails(getDoc(doc(outsider, 'schedules', 'schedule-1')));
  await assertFails(getDoc(doc(outsider, 'sessions', 'schedule-1')));
});

test('assistant opens and closes a session; closed session cannot be reopened', async () => {
  await seedUser('asisten-1', 'asisten');
  await seedUser('praktikan-1');
  await seedClass('class-1', 'asisten-1');
  await seedSchedule('schedule-1', 'class-1');
  await seedSession('schedule-1', 'schedule-1', 'class-1', 'scheduled');

  const assistant = env.authenticatedContext('asisten-1').firestore();
  await assertFails(
    updateDoc(doc(assistant, 'sessions', 'schedule-1'), {
      status: 'open',
      openedAt: serverTimestamp(),
      openedBy: 'asisten-2',
      updatedAt: serverTimestamp(),
    }),
  );
  await assertSucceeds(
    updateDoc(doc(assistant, 'sessions', 'schedule-1'), {
      status: 'open',
      openedAt: serverTimestamp(),
      openedBy: 'asisten-1',
      updatedAt: serverTimestamp(),
    }),
  );
  await assertFails(
    updateDoc(doc(assistant, 'sessions', 'schedule-1'), {
      status: 'closed',
      closedAt: serverTimestamp(),
      closedBy: 'asisten-2',
      updatedAt: serverTimestamp(),
    }),
  );
  await assertSucceeds(
    updateDoc(doc(assistant, 'sessions', 'schedule-1'), {
      status: 'closed',
      closedAt: serverTimestamp(),
      closedBy: 'asisten-1',
      updatedAt: serverTimestamp(),
    }),
  );
  await assertFails(
    updateDoc(doc(assistant, 'sessions', 'schedule-1'), {
      status: 'open',
      openedAt: serverTimestamp(),
      openedBy: 'asisten-1',
      updatedAt: serverTimestamp(),
    }),
  );

  const practitioner = env.authenticatedContext('praktikan-1').firestore();
  await assertFails(
    updateDoc(doc(practitioner, 'sessions', 'schedule-1'), {
      status: 'open',
      openedAt: serverTimestamp(),
      openedBy: 'praktikan-1',
      updatedAt: serverTimestamp(),
    }),
  );
});

test('attendance writes are server-only, so direct Firestore writes cannot bypass QR and location validation', async () => {
  await seedUser('asisten-1', 'asisten');
  await seedUser('praktikan-1');
  await seedUser('praktikan-2');
  await seedClass('class-1', 'asisten-1', ['praktikan-1']);
  await seedParticipant('class-1', 'praktikan-1', '240101001');
  await seedSchedule('schedule-1', 'class-1');
  await seedSession('schedule-1', 'schedule-1', 'class-1', 'open', ['praktikan-1']);

  const practitioner = env.authenticatedContext('praktikan-1').firestore();
  const attendanceRef = doc(practitioner, 'attendances', 'schedule-1_praktikan-1');
  await assertFails(
    setDoc(attendanceRef, {
      sessionId: 'schedule-1',
      classId: 'class-1',
      userId: 'praktikan-1',
      status: 'present',
      recordedAt: serverTimestamp(),
      latitude: -7.0482375,
      longitude: 110.440765625,
      accuracyMeters: 10,
      distanceMeters: 5,
      allowedRadiusMeters: 100,
      locationValidated: true,
      labName: 'Lab Informatika B',
    }),
  );
  await assertFails(
    setDoc(attendanceRef, {
      sessionId: 'schedule-1',
      classId: 'class-1',
      userId: 'praktikan-1',
      status: 'present',
      recordedAt: serverTimestamp(),
    }),
  );

  const outsider = env.authenticatedContext('praktikan-2').firestore();
  await assertFails(
    setDoc(doc(outsider, 'attendances', 'schedule-1_praktikan-2'), {
      sessionId: 'schedule-1',
      classId: 'class-1',
      userId: 'praktikan-2',
      status: 'present',
      recordedAt: serverTimestamp(),
      latitude: -7.0482375,
      longitude: 110.440765625,
      accuracyMeters: 10,
      distanceMeters: 5,
      allowedRadiusMeters: 100,
      locationValidated: true,
      labName: 'Lab Informatika B',
    }),
  );

  await seedSession('schedule-2', 'schedule-2', 'class-1', 'closed', ['praktikan-1']);
  await assertFails(
    setDoc(doc(practitioner, 'attendances', 'schedule-2_praktikan-1'), {
      sessionId: 'schedule-2',
      classId: 'class-1',
      userId: 'praktikan-1',
      status: 'present',
      recordedAt: serverTimestamp(),
      latitude: -7.0482375,
      longitude: 110.440765625,
      accuracyMeters: 10,
      distanceMeters: 5,
      allowedRadiusMeters: 100,
      locationValidated: true,
      labName: 'Lab Informatika B',
    }),
  );

  for (const [sessionId, invalidLocation] of [
    ['schedule-3', { distanceMeters: 101, allowedRadiusMeters: 100 }],
    ['schedule-4', { locationValidated: false }],
    ['schedule-5', { omitCoordinates: true }],
  ]) {
    await seedSession(sessionId, sessionId, 'class-1', 'open', ['praktikan-1']);
    const payload = {
      sessionId,
      classId: 'class-1',
      userId: 'praktikan-1',
      status: 'present',
      recordedAt: serverTimestamp(),
      latitude: -7.0482375,
      longitude: 110.440765625,
      accuracyMeters: 10,
      distanceMeters: 5,
      allowedRadiusMeters: 100,
      locationValidated: true,
      labName: 'Lab Informatika B',
      ...invalidLocation,
    };
    if (payload.omitCoordinates) {
      delete payload.latitude;
      delete payload.longitude;
      delete payload.omitCoordinates;
    }
    await assertFails(
      setDoc(doc(practitioner, 'attendances', `${sessionId}_praktikan-1`), payload),
    );
  }

  const assistant = env.authenticatedContext('asisten-1').firestore();
  const saved = await assertSucceeds(
    getDoc(doc(assistant, 'attendances', 'schedule-1_praktikan-1')),
  );
  assert.equal(saved.exists(), false);
});

test('manual attendance requires an assigned Asprak and a paired immutable audit record', async () => {
  await seedUser('asisten-1', 'asisten');
  await seedUser('asisten-2', 'asisten');
  await seedUser('praktikan-1');
  await seedClass('class-1', 'asisten-1', ['praktikan-1']);
  await seedParticipant('class-1', 'praktikan-1', '240101001');
  await seedSchedule('schedule-1', 'class-1');
  await seedSession('schedule-1', 'schedule-1', 'class-1', 'open', ['praktikan-1']);

  const assistant = env.authenticatedContext('asisten-1').firestore();
  const overrideRef = doc(assistant, 'attendanceStatusOverrides', 'schedule-1_praktikan-1');
  const auditRef = doc(assistant, 'attendanceManualChanges', 'manual-action-1');
  await assertSucceeds(runTransaction(assistant, async (transaction) => {
    await Promise.all([
      transaction.get(doc(assistant, 'sessions', 'schedule-1')),
      transaction.get(doc(assistant, 'participants', 'class-1_praktikan-1')),
      transaction.get(overrideRef),
      transaction.get(doc(assistant, 'attendances', 'schedule-1_praktikan-1')),
      transaction.get(doc(assistant, 'permissions', 'schedule-1_praktikan-1')),
    ]);
    transaction.set(overrideRef, {
      sessionId: 'schedule-1', classId: 'class-1', userId: 'praktikan-1',
      status: 'present', beforeStatus: 'pending', reason: 'Hadir terkonfirmasi oleh asisten.',
      source: 'assistant-manual', actionId: 'manual-action-1', version: 1,
      updatedBy: 'asisten-1', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    transaction.set(auditRef, {
      actionId: 'manual-action-1', version: 1, action: 'status-change', source: 'assistant-manual',
      sessionId: 'schedule-1', classId: 'class-1', userId: 'praktikan-1', actorId: 'asisten-1',
      beforeStatus: 'pending', afterStatus: 'present', reason: 'Hadir terkonfirmasi oleh asisten.',
      createdAt: serverTimestamp(),
    });
  }));
  const savedAudit = await assertSucceeds(getDoc(auditRef));
  assert.equal(savedAudit.data().version, 1);

  const otherAssistant = env.authenticatedContext('asisten-2').firestore();
  await assertFails(setDoc(doc(otherAssistant, 'attendanceStatusOverrides', 'schedule-1_praktikan-1'), {
    sessionId: 'schedule-1', classId: 'class-1', userId: 'praktikan-1',
    status: 'absent', beforeStatus: 'pending', reason: 'Tanpa penugasan.',
    source: 'assistant-manual', actionId: 'manual-action-2', version: 2,
    updatedBy: 'asisten-2', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(auditRef, { reason: 'Mengubah log lama.' }));
});

test('manual attendance overrides and audit records are blocked once schedule is marked deleted or archived', async () => {
  await seedUser('asisten-1', 'asisten');
  await seedUser('praktikan-1');
  await seedClass('class-1', 'asisten-1', ['praktikan-1']);
  await seedParticipant('class-1', 'praktikan-1', '240101001');
  await seedSchedule('schedule-del', 'class-1');
  await seedSession('schedule-del', 'schedule-del', 'class-1', 'open', ['praktikan-1']);
  await seedSchedule('schedule-arch', 'class-1');
  await seedSession('schedule-arch', 'schedule-arch', 'class-1', 'open', ['praktikan-1']);

  const assistant = env.authenticatedContext('asisten-1').firestore();

  // Baseline: override succeeds while schedule is active.
  await assertSucceeds(runTransaction(assistant, async (transaction) => {
    const overrideRef = doc(assistant, 'attendanceStatusOverrides', 'schedule-del_praktikan-1');
    const auditRef = doc(assistant, 'attendanceManualChanges', 'manual-active-1');
    await transaction.get(overrideRef);
    transaction.set(overrideRef, {
      sessionId: 'schedule-del', classId: 'class-1', userId: 'praktikan-1',
      status: 'present', beforeStatus: 'pending', reason: 'Hadir saat jadwal masih aktif.',
      source: 'assistant-manual', actionId: 'manual-active-1', version: 1,
      updatedBy: 'asisten-1', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    transaction.set(auditRef, {
      actionId: 'manual-active-1', version: 1, action: 'status-change', source: 'assistant-manual',
      sessionId: 'schedule-del', classId: 'class-1', userId: 'praktikan-1', actorId: 'asisten-1',
      beforeStatus: 'pending', afterStatus: 'present', reason: 'Hadir saat jadwal masih aktif.',
      createdAt: serverTimestamp(),
    });
  }));

  // Mark schedules deleted / archived (simulating schedule deletion while cleanup is pending).
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await updateDoc(doc(db, 'schedules', 'schedule-del'), { deletedAt: Timestamp.now() });
    await updateDoc(doc(db, 'schedules', 'schedule-arch'), { archivedAt: Timestamp.now() });
  });

  // Updating existing override on deleted schedule must fail.
  await assertFails(runTransaction(assistant, async (transaction) => {
    const overrideRef = doc(assistant, 'attendanceStatusOverrides', 'schedule-del_praktikan-1');
    const auditRef = doc(assistant, 'attendanceManualChanges', 'manual-deleted-2');
    const current = await transaction.get(overrideRef);
    transaction.set(overrideRef, {
      sessionId: 'schedule-del', classId: 'class-1', userId: 'praktikan-1',
      status: 'excused', beforeStatus: 'present', reason: 'Koreksi saat jadwal dihapus.',
      source: 'assistant-manual', actionId: 'manual-deleted-2', version: 2,
      updatedBy: 'asisten-1', createdAt: current.data().createdAt, updatedAt: serverTimestamp(),
    });
    transaction.set(auditRef, {
      actionId: 'manual-deleted-2', version: 2, action: 'status-change', source: 'assistant-manual',
      sessionId: 'schedule-del', classId: 'class-1', userId: 'praktikan-1', actorId: 'asisten-1',
      beforeStatus: 'present', afterStatus: 'excused', reason: 'Koreksi saat jadwal dihapus.',
      createdAt: serverTimestamp(),
    });
  }));

  // Creating new override on archived schedule must also fail.
  await assertFails(runTransaction(assistant, async (transaction) => {
    const overrideRef = doc(assistant, 'attendanceStatusOverrides', 'schedule-arch_praktikan-1');
    const auditRef = doc(assistant, 'attendanceManualChanges', 'manual-archived-1');
    await transaction.get(overrideRef);
    transaction.set(overrideRef, {
      sessionId: 'schedule-arch', classId: 'class-1', userId: 'praktikan-1',
      status: 'excused', beforeStatus: 'pending', reason: 'Koreksi saat jadwal diarsipkan.',
      source: 'assistant-manual', actionId: 'manual-archived-1', version: 1,
      updatedBy: 'asisten-1', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    transaction.set(auditRef, {
      actionId: 'manual-archived-1', version: 1, action: 'status-change', source: 'assistant-manual',
      sessionId: 'schedule-arch', classId: 'class-1', userId: 'praktikan-1', actorId: 'asisten-1',
      beforeStatus: 'pending', afterStatus: 'excused', reason: 'Koreksi saat jadwal diarsipkan.',
      createdAt: serverTimestamp(),
    });
  }));
});

test('scoped Aslab creates class, sets roster lab, and adds participant via transaction', async () => {
  await seedAslab('admin-1', ['Basis Data']);
  await seedUser('praktikan-1', 'praktikan', '240101001');
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'userDirectory', 'praktikan-1'), {
      uid: 'praktikan-1',
      name: 'Praktikan Demo',
      number: '240101001',
      role: 'praktikan',
      updatedAt: Timestamp.now(),
    });
    await setDoc(doc(db, 'labLocations', 'lab-1'), {
      name: 'Lab Informatika B',
      catalogVersion: 2,
      archivedAt: null,
    });
    await setDoc(doc(db, 'courseLabSettings', 'course-Basis Data'), {
      courseName: 'Basis Data',
      labIds: ['lab-1'],
    });
  });

  const admin = env.authenticatedContext('admin-1').firestore();
  for (const classId of ['autoClassId123', 'class_with_underscore']) {
    await assertSucceeds(
      setDoc(doc(admin, 'classes', classId), {
        className: 'IF-A',
        courseName: 'Basis Data',
        assistantIds: [],
        studentIds: [],
        memberIds: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        archivedAt: null,
      }),
    );
    await assertSucceeds(
      updateDoc(doc(admin, 'classes', classId), {
        labId: 'lab-1',
        courseId: 'course-Basis Data',
        updatedAt: serverTimestamp(),
      }),
    );
    await assertSucceeds(
      getDocs(query(collection(admin, 'participants'), where('classId', '==', classId))),
    );
    await assertSucceeds(
      runTransaction(admin, async (tx) => {
        await tx.get(doc(admin, 'classes', classId));
        await tx.get(doc(admin, 'participants', `${classId}_praktikan-1`));
        tx.set(doc(admin, 'participants', `${classId}_praktikan-1`), {
          classId,
          userId: 'praktikan-1',
          studentName: 'Praktikan Demo',
          studentNumber: '240101001',
          joinedAt: serverTimestamp(),
          leftAt: null,
        });
        tx.update(doc(admin, 'classes', classId), {
          studentIds: ['praktikan-1'],
          memberIds: ['praktikan-1'],
          updatedAt: serverTimestamp(),
        });
      }),
    );
    await assertSucceeds(
      getDocs(query(collection(admin, 'sessions'), where('classId', '==', classId))),
    );
  }

  // An Asprak whose practitionerUid is already enrolled as Praktikan in a class cannot be assigned to that same class.
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'users', 'asisten-conflict'), {
      uid: 'asisten-conflict',
      name: 'Praktikan Demo',
      number: '240101001',
      role: 'asisten',
      practitionerUid: 'praktikan-1',
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    });
  });
  await assertFails(
    updateDoc(doc(admin, 'classes', 'autoClassId123'), {
      assistantIds: ['asisten-conflict'],
      memberIds: ['praktikan-1', 'asisten-conflict'],
      updatedAt: serverTimestamp(),
    }),
  );

  // Aslab syncing active session studentIds after adding/removing participants succeeds even if only studentIds changes.
  await seedSchedule('sched-sync-1', 'autoClassId123');
  await seedSession('sched-sync-1', 'sched-sync-1', 'autoClassId123', 'open', []);
  await assertSucceeds(
    updateDoc(doc(admin, 'sessions', 'sched-sync-1'), {
      studentIds: ['praktikan-1'],
      updatedAt: serverTimestamp(),
    }),
  );

  // Fellow Asprak can read partner Asprak directory profile, but cannot read Praktikan directory profile.
  await seedUser('asisten-1', 'asisten', 'AS-001');
  await seedUser('asisten-2', 'asisten', 'AS-002');
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'userDirectory', 'asisten-2'), {
      uid: 'asisten-2',
      name: 'Partner Asprak',
      number: 'AS-002',
      role: 'asisten',
      updatedAt: Timestamp.now(),
    });
  });
  const assistantDb = env.authenticatedContext('asisten-1').firestore();
  await assertSucceeds(getDoc(doc(assistantDb, 'userDirectory', 'asisten-2')));
  await assertFails(getDoc(doc(assistantDb, 'userDirectory', 'praktikan-1')));
});

test('assigned Asprak can still approve or reject legacy local-AI permissions (aiConsent=false, aiStatus=completed) while new AI writes remain blocked without consent', async () => {
  await seedUser('asisten-1', 'asisten', 'AS-001');
  await seedUser('praktikan-1', 'praktikan', '240101001');
  await seedUser('praktikan-2', 'praktikan', '240101002');
  await seedClass('class-legacy', 'asisten-1', ['praktikan-1', 'praktikan-2']);
  await seedParticipant('class-legacy', 'praktikan-1', '240101001');
  await seedParticipant('class-legacy', 'praktikan-2', '240101002');
  await seedSchedule('sched-legacy', 'class-legacy');
  await seedSession('sched-legacy', 'sched-legacy', 'class-legacy', 'open', ['praktikan-1', 'praktikan-2']);

  const legacyBase = (userId, studentNumber) => ({
    sessionId: 'sched-legacy',
    classId: 'class-legacy',
    userId,
    kind: 'lainnya',
    reason: 'Saya sedang sakit dan perlu beristirahat di rumah.',
    studentName: 'Praktikan Demo',
    studentNumber,
    sessionTitle: 'Pertemuan 1',
    className: 'Kelas Demo',
    sessionStartAt: Timestamp.fromDate(new Date('2026-11-19T08:00:00+07:00')),
    status: 'pending',
    decidedBy: null,
    decidedAt: null,
    decisionReason: null,
    aiConsent: false,
    aiStatus: 'completed',
    aiCategory: null,
    aiSentiment: 'negatif',
    aiConfidence: null,
    aiSource: 'local:model-edom.json (LinearSVC; eksperimental)',
    aiClassifiedAt: Timestamp.now(),
    aiError: null,
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  });

  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'permissions', 'sched-legacy_praktikan-1'), legacyBase('praktikan-1', '240101001'));
    await setDoc(doc(db, 'permissions', 'sched-legacy_praktikan-2'), legacyBase('praktikan-2', '240101002'));
  });

  // New AI classification writes are still blocked when aiConsent is false.
  const practitioner1 = env.authenticatedContext('praktikan-1').firestore();
  await assertFails(
    updateDoc(doc(practitioner1, 'permissions', 'sched-legacy_praktikan-1'), {
      aiStatus: 'processing',
      aiCategory: null,
      aiSentiment: null,
      aiConfidence: null,
      aiSource: null,
      aiError: 'Mencoba ulang tanpa consent.',
      aiClassifiedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );

  // Assigned Asprak can approve and reject legacy documents without altering aiConsent.
  const assistant = env.authenticatedContext('asisten-1').firestore();
  await assertSucceeds(
    updateDoc(doc(assistant, 'permissions', 'sched-legacy_praktikan-1'), {
      status: 'approved',
      decidedBy: 'asisten-1',
      decidedAt: serverTimestamp(),
      decisionReason: 'Semoga lekas sembuh.',
      updatedAt: serverTimestamp(),
    }),
  );
  await assertSucceeds(
    updateDoc(doc(assistant, 'permissions', 'sched-legacy_praktikan-2'), {
      status: 'rejected',
      decidedBy: 'asisten-1',
      decidedAt: serverTimestamp(),
      decisionReason: 'Bukti belum sesuai ketentuan kelas.',
      updatedAt: serverTimestamp(),
    }),
  );

  const approvedDoc = await assertSucceeds(getDoc(doc(assistant, 'permissions', 'sched-legacy_praktikan-1')));
  const rejectedDoc = await assertSucceeds(getDoc(doc(assistant, 'permissions', 'sched-legacy_praktikan-2')));
  assert.equal(approvedDoc.data().status, 'approved');
  assert.equal(approvedDoc.data().aiConsent, false);
  assert.equal(rejectedDoc.data().status, 'rejected');
  assert.equal(rejectedDoc.data().aiConsent, false);
});


