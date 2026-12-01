import { readFileSync } from 'node:fs';
import process from 'node:process';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, runTransaction, Timestamp } from 'firebase/firestore';

process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST ||= '127.0.0.1:9099';

function assertLoopbackEmulator(host, name) {
  const hostname = new URL(`http://${host}`).hostname;
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) {
    throw new Error(`${name} harus menunjuk ke Firebase emulator lokal, bukan layanan produksi.`);
  }
}

assertLoopbackEmulator(process.env.FIRESTORE_EMULATOR_HOST, 'Firestore');
assertLoopbackEmulator(process.env.FIREBASE_AUTH_EMULATOR_HOST, 'Firebase Auth');

const projectId = 'techlab-naylahusna-2026';
const authBase = `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1`;
const apiKey = 'demo-key';
const password = 'TechLab123!';
const adminEmail = 'admin.demo@techlab.test';
const assistantEmail = 'asisten.demo@techlab.test';
const assistant2Email = 'asisten2.demo@techlab.test';
const applicantEmail = 'calon.asprak@techlab.test';
const revokedEmail = 'dicabut.asprak@techlab.test';
const studentEmails = [
  ...Array.from({ length: 13 }, (_, index) => `praktikan${index + 1}.demo@techlab.test`),
];

async function ensureAuthUser(email) {
  const signUp = await fetch(`${authBase}/accounts:signUp?key=${apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const signUpBody = await signUp.json();
  if (signUp.ok) return signUpBody.localId;
  if (signUpBody?.error?.message === 'EMAIL_EXISTS') {
    const signIn = await fetch(`${authBase}/accounts:signInWithPassword?key=${apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    });
    const signInBody = await signIn.json();
    if (signIn.ok) return signInBody.localId;
    throw new Error(
      `Gagal login akun demo ${email}: ${signInBody?.error?.message ?? signIn.status}`,
    );
  }
  throw new Error(
    `Gagal membuat akun demo ${email}: ${signUpBody?.error?.message ?? signUp.status}`,
  );
}

const originalReference = Date.parse('2026-11-23T08:00:00+07:00');
let reference = originalReference;
const at = (iso) => Timestamp.fromMillis(reference + Date.parse(iso) - originalReference);

async function setDemoDoc(ref, data, rosterRef, userId) {
  await runTransaction(ref.firestore, async (transaction) => {
    if ((await transaction.get(ref)).exists()) return;
    if (rosterRef && !(await transaction.get(rosterRef)).data()?.studentIds?.includes(userId)) return;
    transaction.set(ref, data);
  });
}
const CLASS_A = 's4-class-if-a';
const CLASS_C = 's4-class-if-c';
const CLASS_B = 's4-class-if-b';
const SCHEDULE_A1 = 's4-schedule-a-1';
const SCHEDULE_A2 = 's4-schedule-a-2';
const SCHEDULE_B1 = 's4-schedule-b-1';

const adminId = await ensureAuthUser(adminEmail);
const assistantId = await ensureAuthUser(assistantEmail);
const assistant2Id = await ensureAuthUser(assistant2Email);
const applicantId = await ensureAuthUser(applicantEmail);
const revokedId = await ensureAuthUser(revokedEmail);
const studentIds = [];
for (const email of studentEmails) studentIds.push(await ensureAuthUser(email));
const studentNumbers = studentIds.map((_, index) => `240101${String(index + 1).padStart(3, '0')}`);
const studentNames = studentIds.map((_, index) => `Praktikan Demo ${index + 1}`);
const classAStudents = studentIds.slice(0, 11);
const classBStudents = studentIds.slice(0, 3);

const env = await initializeTestEnvironment({
  projectId,
  firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8') },
});

try {
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    const labLocations = [
      { id: 'lab-informatika-b', name: 'Lab Informatika B', building: 'Gedung E FSM UNDIP', floor: 2, latitude: -7.0482375, longitude: 110.440765625, plusCode: '6P4GXC2R+P82' },
      { id: 'lab-informatika-c', name: 'Lab Informatika C', building: 'Gedung E FSM UNDIP', floor: 2, latitude: -7.0482375, longitude: 110.440765625, plusCode: '6P4GXC2R+P82' },
      { id: 'lab-informatika-d', name: 'Lab Informatika D', building: 'Gedung E FSM UNDIP', floor: 2, latitude: -7.0482375, longitude: 110.440765625, plusCode: '6P4GXC2R+P82' },
      { id: 'dekanat-fsm', name: 'Dekanat FSM UNDIP', building: 'Gedung Dekanat FSM UNDIP', floor: null, latitude: -7.0490375, longitude: 110.441484375, plusCode: '6P4GXC2R+9HQ' },
    ];
    const labLocationSource = 'Google Maps business listing Plus Codes, converted to grid cell centers; UNDIP UTBK 2026 for lab floor';
    const labLocationCaution = 'Building-level map reference points only; NOT independently surveyed room coordinates and NOT adequate to distinguish nearby labs with GPS geofencing.';
    const users = [
      { uid: adminId, name: 'Admin Lab Demo', number: 'ADM-001', role: 'admin' },
      { uid: assistantId, name: 'Dimas Aditya', number: 'AS-001', role: 'asisten' },
      { uid: assistant2Id, name: 'Rina Kusuma', number: 'AS-002', role: 'asisten' },
      { uid: applicantId, name: 'Praktikan Demo 12', number: studentNumbers[11], role: 'calon_asprak' },
      { uid: revokedId, name: 'Praktikan Demo 13', number: studentNumbers[12], role: 'asprak_dicabut' },
      ...studentIds.map((uid, index) => ({
        uid,
        name: `Praktikan Demo ${index + 1}`,
        number: studentNumbers[index],
        role: 'praktikan',
      })),
    ];
    for (const user of users) {
      const profile = (await getDoc(doc(db, 'users', user.uid))).data();
      if (profile && (profile.uid !== user.uid || profile.role !== user.role || profile.number !== user.number)) {
        throw new Error(`Profil akun demo bentrok untuk ${user.number}. Gunakan basis uji terpisah.`);
      }
    }

    const clock = doc(db, 'demoFixtures', 'sprint-4-basic');
    reference = await runTransaction(db, async (transaction) => {
      const old = (await transaction.get(clock)).data();
      if (typeof old?.referenceMs === 'number' && Number.isFinite(old.referenceMs)) return old.referenceMs;
      const referenceMs = Date.now() - 10 * 60 * 1000;
      transaction.set(clock, { referenceMs });
      return referenceMs;
    });
    const now = Timestamp.fromMillis(reference);
    await Promise.all(
      users.map((user) =>
        setDemoDoc(doc(db, 'users', user.uid), {
          ...user,
          createdAt: now,
          updatedAt: now,
        }),
      ),
    );

    await setDemoDoc(doc(db, 'aslabScopes', adminId), {
      courseNames: ['Pengembangan Platform Khusus', 'Pembelajaran Mesin'],
    });

    const courseLabs = [
      { courseName: 'Pengembangan Platform Khusus', labIds: ['lab-informatika-b', 'lab-informatika-c'], graceMinutes: 10 },
      { courseName: 'Pembelajaran Mesin', labIds: ['lab-informatika-b', 'lab-informatika-d'], graceMinutes: 5 },
    ];
    await Promise.all(courseLabs.map((course) =>
      setDemoDoc(doc(db, 'courseLabSettings', 'course-' + course.courseName), { ...course, updatedAt: now }),
    ));
    await Promise.all(labLocations.map((item) => setDemoDoc(doc(db, 'labLocations', item.id), {
      name: item.name,
      catalogVersion: 2,
      latitude: item.latitude,
      longitude: item.longitude,
      radiusMeters: 100,
      building: item.building,
      floor: item.floor,
      plusCode: item.plusCode,
      pointType: 'building_map_reference',
      roomCenterVerified: false,
      source: labLocationSource,
      caution: labLocationCaution,
      createdAt: now,
      updatedAt: now,
      updatedBy: assistantId,
    })));

    await Promise.all(labLocations.map((item) => setDemoDoc(doc(db, 'labManagers', item.id), {
      courseName: ['lab-informatika-b', 'lab-informatika-c'].includes(item.id) ? 'Pengembangan Platform Khusus' : 'Pembelajaran Mesin',
    })));

    await Promise.all(users.map((user) =>
      setDemoDoc(doc(db, 'userDirectory', user.uid), { ...user, updatedAt: now }),
    ));

    await Promise.all([
      setDemoDoc(doc(db, 'asprakAssignments', assistantId), {
        uid: assistantId,
        classIds: [CLASS_A, CLASS_B, CLASS_C],
        updatedAt: now,
      }),
      setDemoDoc(doc(db, 'asprakAssignments', assistant2Id), {
        uid: assistant2Id,
        classIds: [CLASS_A, CLASS_C],
        updatedAt: now,
      }),
      setDemoDoc(doc(db, 'asprakAssignments', revokedId), {
        uid: revokedId,
        classIds: [],
        updatedAt: now,
      }),
    ]);

    const classes = [
      {
        id: CLASS_A,
        className: 'Informatika A-1',
        labId: 'lab-informatika-b',
        courseName: 'Pengembangan Platform Khusus',
        assistantIds: [assistantId, assistant2Id],
        studentIds: classAStudents,
        createdAt: at('2026-11-01T00:00:00+07:00'),
      },
      {
        id: CLASS_B,
        className: 'Informatika B-1',
        labId: 'lab-informatika-d',
        courseName: 'Pembelajaran Mesin',
        assistantIds: [assistantId],
        studentIds: classBStudents,
        createdAt: at('2026-11-02T00:00:00+07:00'),
      },
      {
        id: CLASS_C,
        className: 'Informatika A-2',
        courseName: 'Pengembangan Platform Khusus',
        labId: 'lab-informatika-c',
        assistantIds: [assistantId, assistant2Id],
        studentIds: [],
        createdAt: at('2026-11-01T00:00:00+07:00'),
      },
    ];
    await Promise.all(
      classes.map((item) =>
        setDemoDoc(doc(db, 'classes', item.id), {
          className: item.className,
          courseName: item.courseName,
          courseId: 'course-' + item.courseName,
          labId: item.labId,
          assistantIds: item.assistantIds,
          studentIds: item.studentIds,
          memberIds: [...item.assistantIds, ...item.studentIds],
          createdAt: item.createdAt,
          updatedAt: item.createdAt,
          archivedAt: null,
        }),
      ),
    );

    const joinedAt = at('2026-11-01T00:00:00+07:00');
    const participantWrites = [];
    for (const classId of [CLASS_A, CLASS_B]) {
      const ids = classId === CLASS_A ? classAStudents : classBStudents;
      ids.forEach((userId) => {
        const index = studentIds.indexOf(userId);
        participantWrites.push(
          setDemoDoc(doc(db, 'participants', `${classId}_${userId}`), {
            classId,
            userId,
            studentName: studentNames[index],
            studentNumber: studentNumbers[index],
            joinedAt,
            leftAt: null,
          }, doc(db, 'classes', classId), userId),
        );
      });
    }
    await Promise.all(participantWrites);

    const schedules = [
      {
        id: SCHEDULE_A1,
        classId: CLASS_A,
        title: 'Pertemuan 5 — UI dan Navigasi',
        startAt: at('2026-11-16T08:00:00+07:00'),
        endAt: at('2026-11-16T10:00:00+07:00'),
        location: 'Lab Informatika B', labId: 'lab-informatika-b',
      },
      {
        id: SCHEDULE_A2,
        classId: CLASS_A,
        title: 'Pertemuan 6 — State dan API',
        startAt: at('2026-11-23T08:00:00+07:00'),
        endAt: at('2026-11-23T10:00:00+07:00'),
        location: 'Lab Informatika C', labId: 'lab-informatika-c',
      },
      {
        id: SCHEDULE_B1,
        classId: CLASS_B,
        title: 'Pertemuan 4 — Klasifikasi & Evaluasi Model',
        startAt: at('2026-11-24T08:00:00+07:00'),
        endAt: at('2026-11-24T10:00:00+07:00'),
        location: 'Lab Informatika D', labId: 'lab-informatika-d',
      },
    ];
    await Promise.all(
      schedules.map((item) =>
        setDemoDoc(doc(db, 'schedules', item.id), {
          classId: item.classId,
          title: item.title,
          startAt: item.startAt,
          endAt: item.endAt,
          location: item.location,
          labId: item.labId,
          createdAt: joinedAt,
          updatedAt: joinedAt,
          archivedAt: null,
        }),
      ),
    );

    const sessions = [
      {
        id: SCHEDULE_A1,
        scheduleId: SCHEDULE_A1,
        classId: CLASS_A,
        studentIds: classAStudents,
        startAt: schedules[0].startAt,
        endAt: schedules[0].endAt,
        status: 'closed',
        openedAt: at('2026-11-16T07:55:00+07:00'),
        closedAt: at('2026-11-16T10:05:00+07:00'),
        cancelledAt: null,
        openedBy: assistantId,
        closedBy: assistantId,
        cancelledBy: null,
        locationSnapshot: {
          labId: 'lab-informatika-b',
          name: 'Lab Informatika B',
          latitude: -7.0482375,
          longitude: 110.440765625,
          radiusMeters: 100,
        },
        policySnapshot: {
          courseId: 'course-Pengembangan Platform Khusus',
          graceMinutes: 10,
          scheduledStartAt: schedules[0].startAt,
        },
      },
      {
        id: SCHEDULE_A2,
        scheduleId: SCHEDULE_A2,
        classId: CLASS_A,
        studentIds: classAStudents,
        startAt: schedules[1].startAt,
        endAt: schedules[1].endAt,
        status: 'open',
        openedAt: at('2026-11-23T07:55:00+07:00'),
        closedAt: null,
        cancelledAt: null,
        openedBy: assistantId,
        closedBy: null,
        cancelledBy: null,
        locationSnapshot: {
          labId: 'lab-informatika-c',
          name: 'Lab Informatika C',
          latitude: -7.0482375,
          longitude: 110.440765625,
          radiusMeters: 100,
        },
        policySnapshot: {
          courseId: 'course-Pengembangan Platform Khusus',
          graceMinutes: 10,
          scheduledStartAt: schedules[1].startAt,
        },
      },
      {
        id: SCHEDULE_B1,
        scheduleId: SCHEDULE_B1,
        classId: CLASS_B,
        studentIds: classBStudents,
        startAt: schedules[2].startAt,
        endAt: schedules[2].endAt,
        status: 'scheduled',
        openedAt: null,
        closedAt: null,
        cancelledAt: null,
        openedBy: null,
        closedBy: null,
        cancelledBy: null,
      },
    ];
    await Promise.all(
      sessions.map((item) =>
        setDemoDoc(doc(db, 'sessions', item.id), {
          scheduleId: item.scheduleId,
          classId: item.classId,
          studentIds: item.studentIds,
          startAt: item.startAt,
          endAt: item.endAt,
          status: item.status,
          openedAt: item.openedAt,
          closedAt: item.closedAt,
          cancelledAt: item.cancelledAt,
          openedBy: item.openedBy,
          closedBy: item.closedBy,
          cancelledBy: item.cancelledBy,
          ...(item.locationSnapshot ? { locationSnapshot: item.locationSnapshot } : {}),
          ...(item.policySnapshot ? { policySnapshot: item.policySnapshot } : {}),
          createdBy: assistantId,
          createdAt: joinedAt,
          updatedAt: joinedAt,
        }),
      ),
    );

    await Promise.all([
      setDemoDoc(doc(db, 'attendances', `${SCHEDULE_A1}_${studentIds[0]}`), {
        sessionId: SCHEDULE_A1,
        classId: CLASS_A,
        userId: studentIds[0],
        status: 'present',
        recordedAt: at('2026-11-16T08:05:00+07:00'),
        latitude: -7.0482375,
        longitude: 110.440765625,
        accuracyMeters: 10,
        distanceMeters: 5,
        allowedRadiusMeters: 100,
        locationValidated: true,
        labName: 'Lab Informatika B',
      }),
      setDemoDoc(doc(db, 'attendances', `${SCHEDULE_A2}_${studentIds[0]}`), {
        sessionId: SCHEDULE_A2,
        classId: CLASS_A,
        userId: studentIds[0],
        status: 'present',
        recordedAt: at('2026-11-23T08:03:00+07:00'),
        latitude: -7.0482375,
        longitude: 110.440765625,
        accuracyMeters: 10,
        distanceMeters: 5,
        allowedRadiusMeters: 100,
        locationValidated: true,
        labName: 'Lab Informatika C',
      }),
    ]);

    const permissionFields = (student, schedule) => ({
      kind: 'lainnya',
      studentName: studentNames[student],
      studentNumber: studentNumbers[student],
      className: 'Informatika A-1',
      sessionTitle: schedules[schedule].title,
      sessionStartAt: schedules[schedule].startAt,
      decisionReason: schedule === 1 ? 'Kegiatan tidak memenuhi ketentuan izin kelas.' : null,
      aiConsent: false,
      aiSource: null,
      aiClassifiedAt: null,
      aiError: 'Data contoh seed. Klasifikasi AI belum diaktifkan.',
      aiCategory: null,
      aiSentiment: null,
      aiConfidence: null,
      aiStatus: 'unavailable',
    });
    const permissionWrites = [];
    if (studentIds[1]) {
      permissionWrites.push(
        setDemoDoc(doc(db, 'permissions', `${SCHEDULE_A1}_${studentIds[1]}`), {
          sessionId: SCHEDULE_A1,
          classId: CLASS_A,
          userId: studentIds[1],
          reason: 'Sakit demam sejak pagi.',
          ...permissionFields(1, 0),
          status: 'approved',
          decidedBy: assistantId,
          decidedAt: at('2026-11-15T19:00:00+07:00'),
          createdAt: at('2026-11-15T18:30:00+07:00'),
          updatedAt: at('2026-11-15T19:00:00+07:00'),
        }),
        setDemoDoc(doc(db, 'permissions', `${SCHEDULE_A2}_${studentIds[1]}`), {
          sessionId: SCHEDULE_A2,
          classId: CLASS_A,
          userId: studentIds[1],
          reason: 'Mengikuti kegiatan organisasi kampus.',
          ...permissionFields(1, 1),
          status: 'rejected',
          decidedBy: assistantId,
          decidedAt: at('2026-11-22T19:00:00+07:00'),
          createdAt: at('2026-11-22T18:30:00+07:00'),
          updatedAt: at('2026-11-22T19:00:00+07:00'),
        }),
      );
    }
    if (studentIds[2]) {
      permissionWrites.push(
        setDemoDoc(doc(db, 'permissions', `${SCHEDULE_A1}_${studentIds[2]}`), {
          sessionId: SCHEDULE_A1,
          classId: CLASS_A,
          userId: studentIds[2],
          reason: 'Ada urusan keluarga di luar kota.',
          ...permissionFields(2, 0),
          status: 'pending',
          decidedBy: null,
          decidedAt: null,
          createdAt: at('2026-11-15T20:00:00+07:00'),
          updatedAt: at('2026-11-15T20:00:00+07:00'),
        }),
      );
    }
    // Extra praktikan provide independent identities for manual edge-case testing:
    // no attendance/permission, plus multiple permission states on each session status.
    const additionalPermissions = [
      { student: 0, session: SCHEDULE_B1, classId: CLASS_B, scheduleIndex: 2, status: 'pending', aiConsent: true },
      { student: 1, session: SCHEDULE_B1, classId: CLASS_B, scheduleIndex: 2, status: 'approved', aiConsent: false },
      { student: 2, session: SCHEDULE_B1, classId: CLASS_B, scheduleIndex: 2, status: 'rejected', aiConsent: false },
      { student: 6, session: SCHEDULE_A2, classId: CLASS_A, scheduleIndex: 1, status: 'pending', aiConsent: false },
      { student: 7, session: SCHEDULE_A2, classId: CLASS_A, scheduleIndex: 1, status: 'approved', aiConsent: true },
      { student: 8, session: SCHEDULE_A2, classId: CLASS_A, scheduleIndex: 1, status: 'rejected', aiConsent: true },
      { student: 9, session: SCHEDULE_A1, classId: CLASS_A, scheduleIndex: 0, status: 'pending', aiConsent: false },
    ];
    for (const item of additionalPermissions) {
      const decided = item.status !== 'pending';
      const created = at('2026-11-15T18:30:00+07:00');
      permissionWrites.push(setDemoDoc(doc(db, 'permissions', `${item.session}_${studentIds[item.student]}`), {
        sessionId: item.session,
        classId: item.classId,
        userId: studentIds[item.student],
        reason: item.session === SCHEDULE_B1 && item.student === 0 ? 'Demam dan perlu beristirahat.' : 'Keperluan keluarga yang perlu ditangani.',
        ...permissionFields(item.student, item.scheduleIndex),
        className: item.classId === CLASS_B ? 'Informatika B-1' : 'Informatika A-1',
        aiConsent: item.aiConsent,
        aiError: item.aiConsent ? 'Seed uji: klasifikasi belum dijalankan.' : 'Pemohon tidak memilih analisis AI.',
        status: item.status,
        decidedBy: decided ? assistantId : null,
        decidedAt: decided ? at('2026-11-15T19:00:00+07:00') : null,
        decisionReason: item.status === 'rejected' ? 'Silakan lengkapi bukti atau hubungi asisten.' : null,
        createdAt: created,
        updatedAt: decided ? at('2026-11-15T19:00:00+07:00') : created,
      }));
    }
    await Promise.all(permissionWrites);

    // Sprint 4 Stage 2 & 3 complete demo fixtures (SRS-12, SRS-15, SRS-17..22, SRS-24):
    // late attendance, manual override + audit, bills & payment attempts across all states, and inbox notices.
    const twoDaysAgo = Timestamp.fromMillis(reference - 2 * 24 * 60 * 60 * 1000);
    const yesterday = Timestamp.fromMillis(reference - 24 * 60 * 60 * 1000);
    const stage3Writes = [];

    if (studentIds[3]) {
      stage3Writes.push(
        setDemoDoc(doc(db, 'attendances', `${SCHEDULE_A1}_${studentIds[3]}`), {
          sessionId: SCHEDULE_A1,
          classId: CLASS_A,
          userId: studentIds[3],
          status: 'present',
          isLate: true,
          lateMinutes: 15,
          fineAmountIdr: 15000,
          recordedAt: at('2026-11-16T08:15:00+07:00'),
          latitude: -7.0482375,
          longitude: 110.440765625,
          accuracyMeters: 10,
          distanceMeters: 6,
          allowedRadiusMeters: 100,
          locationValidated: true,
          labName: 'Lab Informatika B',
        }),
      );
    }

    if (studentIds[4]) {
      const manualActionId = 's4-manual-a1-p5';
      stage3Writes.push(
        setDemoDoc(doc(db, 'attendanceStatusOverrides', `${SCHEDULE_A1}_${studentIds[4]}`), {
          sessionId: SCHEDULE_A1,
          classId: CLASS_A,
          userId: studentIds[4],
          status: 'excused',
          beforeStatus: 'absent',
          reason: 'Surat keterangan dokter diverifikasi oleh asisten.',
          source: 'assistant-manual',
          updatedBy: assistantId,
          actionId: manualActionId,
          version: 1,
          createdAt: at('2026-11-16T10:15:00+07:00'),
          updatedAt: at('2026-11-16T10:15:00+07:00'),
        }),
        setDemoDoc(doc(db, 'attendanceManualChanges', manualActionId), {
          actionId: manualActionId,
          version: 1,
          action: 'status-change',
          source: 'assistant-manual',
          sessionId: SCHEDULE_A1,
          classId: CLASS_A,
          userId: studentIds[4],
          actorId: assistantId,
          beforeStatus: 'absent',
          afterStatus: 'excused',
          reason: 'Surat keterangan dokter diverifikasi oleh asisten.',
          createdAt: at('2026-11-16T10:15:00+07:00'),
        }),
      );
    }

    const demoBills = [
      {
        id: 's4-bill-unpaid-p1',
        data: {
          billId: 's4-bill-unpaid-p1',
          studentUid: studentIds[0],
          attendanceId: `${SCHEDULE_A1}_${studentIds[0]}`,
          sessionId: SCHEDULE_A1,
          scheduleId: SCHEDULE_A1,
          classId: CLASS_A,
          labId: 'lab-informatika-b',
          courseId: 'course-Pengembangan Platform Khusus',
          amountIdr: 15000,
          status: 'unpaid',
          archiveLabel: 'Pengembangan Platform Khusus · Informatika A-1 · Pertemuan 5 — UI dan Navigasi',
          activeOrderId: null,
          activeAttemptId: null,
          activeSnapToken: null,
          activeCheckoutUrl: null,
          activeAttemptExpiresAt: null,
          paidOrderId: null,
          paidAt: null,
          paidAmountIdr: null,
          paymentType: null,
          scheduleDeletedAt: null,
          voidedAt: null,
          createdAt: yesterday,
          updatedAt: yesterday,
        },
      },
      {
        id: 's4-bill-paid-today-p1',
        data: {
          billId: 's4-bill-paid-today-p1',
          studentUid: studentIds[0],
          attendanceId: `${SCHEDULE_A2}_${studentIds[0]}`,
          sessionId: SCHEDULE_A2,
          scheduleId: SCHEDULE_A2,
          classId: CLASS_A,
          labId: 'lab-informatika-c',
          courseId: 'course-Pengembangan Platform Khusus',
          amountIdr: 15000,
          status: 'paid',
          archiveLabel: 'Pengembangan Platform Khusus · Informatika A-1 · Pertemuan 6 — State dan API',
          activeOrderId: null,
          activeAttemptId: null,
          activeSnapToken: null,
          activeCheckoutUrl: null,
          activeAttemptExpiresAt: null,
          paidOrderId: 'TLB-SEED-PAID-001',
          paidAt: now,
          paidAmountIdr: 15000,
          paymentType: 'bank_transfer',
          scheduleDeletedAt: null,
          voidedAt: null,
          createdAt: now,
          updatedAt: now,
        },
      },
      {
        id: 's4-bill-retry-p1',
        data: {
          billId: 's4-bill-retry-p1',
          studentUid: studentIds[0],
          attendanceId: `s4-retry_${studentIds[0]}`,
          sessionId: SCHEDULE_B1,
          scheduleId: SCHEDULE_B1,
          classId: CLASS_B,
          labId: 'lab-informatika-d',
          courseId: 'course-Pembelajaran Mesin',
          amountIdr: 10000,
          status: 'unpaid',
          archiveLabel: 'Pembelajaran Mesin · Informatika B-1 · Pertemuan 3 — Pra-Evaluasi',
          activeOrderId: null,
          activeAttemptId: null,
          activeSnapToken: null,
          activeCheckoutUrl: null,
          activeAttemptExpiresAt: null,
          paidOrderId: null,
          paidAt: null,
          paidAmountIdr: null,
          paymentType: null,
          scheduleDeletedAt: null,
          voidedAt: null,
          createdAt: twoDaysAgo,
          updatedAt: yesterday,
        },
      },
      {
        id: 's4-bill-paid-week-p2',
        data: {
          billId: 's4-bill-paid-week-p2',
          studentUid: studentIds[1],
          attendanceId: `${SCHEDULE_B1}_${studentIds[1]}`,
          sessionId: SCHEDULE_B1,
          scheduleId: SCHEDULE_B1,
          classId: CLASS_B,
          labId: 'lab-informatika-d',
          courseId: 'course-Pembelajaran Mesin',
          amountIdr: 20000,
          status: 'paid',
          archiveLabel: 'Pembelajaran Mesin · Informatika B-1 · Pertemuan 3 — Pra-Evaluasi',
          activeOrderId: null,
          activeAttemptId: null,
          activeSnapToken: null,
          activeCheckoutUrl: null,
          activeAttemptExpiresAt: null,
          paidOrderId: 'TLB-SEED-PAID-002',
          paidAt: twoDaysAgo,
          paidAmountIdr: 20000,
          paymentType: 'qris',
          scheduleDeletedAt: null,
          voidedAt: null,
          createdAt: twoDaysAgo,
          updatedAt: twoDaysAgo,
        },
      },
      {
        id: 's4-bill-void-archived-p4',
        data: {
          billId: 's4-bill-void-archived-p4',
          studentUid: studentIds[3],
          attendanceId: `${SCHEDULE_A1}_${studentIds[3]}`,
          sessionId: SCHEDULE_A1,
          scheduleId: 's4-schedule-deleted-demo',
          classId: CLASS_A,
          labId: 'lab-informatika-b',
          courseId: 'course-Pengembangan Platform Khusus',
          amountIdr: 15000,
          status: 'void',
          archiveLabel: 'Pengembangan Platform Khusus · Informatika A-1 · Sesi Tambahan (Dihapus)',
          activeOrderId: null,
          activeAttemptId: null,
          activeSnapToken: null,
          activeCheckoutUrl: null,
          activeAttemptExpiresAt: null,
          paidOrderId: null,
          paidAt: null,
          paidAmountIdr: null,
          paymentType: null,
          scheduleDeletedAt: yesterday,
          voidedAt: yesterday,
          createdAt: twoDaysAgo,
          updatedAt: yesterday,
        },
      },
    ];

    for (const bill of demoBills) {
      stage3Writes.push(setDemoDoc(doc(db, 'bills', bill.id), bill.data));
    }

    const demoAttempts = [
      {
        id: 'TLB-SEED-PAID-001',
        data: {
          orderId: 'TLB-SEED-PAID-001',
          billId: 's4-bill-paid-today-p1',
          studentUid: studentIds[0],
          amountIdr: 15000,
          status: 'paid',
          gatewayStatus: 'settlement',
          paymentType: 'bank_transfer',
          transactionId: 'seed-midtrans-tx-001',
          snapToken: null,
          checkoutUrl: null,
          createdAt: now,
          updatedAt: now,
          settledAt: now,
        },
      },
      {
        id: 'TLB-SEED-EXP-001',
        data: {
          orderId: 'TLB-SEED-EXP-001',
          billId: 's4-bill-retry-p1',
          studentUid: studentIds[0],
          amountIdr: 10000,
          status: 'expired',
          gatewayStatus: 'expire',
          paymentType: 'qris',
          transactionId: 'seed-midtrans-tx-exp-001',
          snapToken: null,
          checkoutUrl: null,
          createdAt: twoDaysAgo,
          updatedAt: yesterday,
          settledAt: null,
        },
      },
      {
        id: 'TLB-SEED-PAID-002',
        data: {
          orderId: 'TLB-SEED-PAID-002',
          billId: 's4-bill-paid-week-p2',
          studentUid: studentIds[1],
          amountIdr: 20000,
          status: 'paid',
          gatewayStatus: 'settlement',
          paymentType: 'qris',
          transactionId: 'seed-midtrans-tx-002',
          snapToken: null,
          checkoutUrl: null,
          createdAt: twoDaysAgo,
          updatedAt: twoDaysAgo,
          settledAt: twoDaysAgo,
        },
      },
    ];

    for (const attempt of demoAttempts) {
      stage3Writes.push(setDemoDoc(doc(db, 'paymentAttempts', attempt.id), attempt.data));
    }

    const demoNotifications = [
      {
        uid: studentIds[0],
        id: 's4-notif-session-open',
        data: {
          type: 'session-opened',
          title: 'Presensi praktikum dibuka',
          body: 'Pengembangan Platform Khusus · Informatika A-1 · Pertemuan 6 — State dan API · Lab Informatika C. Sesi presensi telah dibuka.',
          path: `/sesi/${SCHEDULE_A2}`,
          classId: CLASS_A,
          scheduleId: SCHEDULE_A2,
          sessionId: SCHEDULE_A2,
          delivery: 'inbox-only',
          createdAt: now,
        },
      },
      {
        uid: studentIds[0],
        id: 's4-notif-bill-created',
        data: {
          type: 'bill-created',
          title: 'Tagihan denda baru',
          body: 'Pengembangan Platform Khusus · Informatika A-1 · Pertemuan 5 — UI dan Navigasi · Rp 15.000. Tagihan dapat dibayar melalui menu Tagihan.',
          path: '/tagihan/s4-bill-unpaid-p1',
          billId: 's4-bill-unpaid-p1',
          scheduleId: SCHEDULE_A1,
          sessionId: SCHEDULE_A1,
          delivery: 'inbox-only',
          createdAt: yesterday,
        },
      },
      {
        uid: studentIds[0],
        id: 's4-notif-payment-paid',
        data: {
          type: 'payment-status',
          title: 'Pembayaran denda terverifikasi',
          body: 'Pengembangan Platform Khusus · Informatika A-1 · Pertemuan 6 — State dan API · Rp 15.000. Pembayaran diverifikasi server dan Midtrans Sandbox; tagihan lunas.',
          path: '/tagihan/s4-bill-paid-today-p1',
          billId: 's4-bill-paid-today-p1',
          targetId: 'TLB-SEED-PAID-001',
          delivery: 'inbox-only',
          createdAt: now,
        },
      },
      {
        uid: studentIds[1],
        id: 's4-notif-perm-approved',
        data: {
          type: 'permission-decided',
          title: 'Pengajuan izin disetujui',
          body: 'Informatika A-1 · Pertemuan 5 — UI dan Navigasi. Izin disetujui oleh asisten.',
          path: `/izin/${SCHEDULE_A1}_${studentIds[1]}`,
          classId: CLASS_A,
          scheduleId: SCHEDULE_A1,
          sessionId: SCHEDULE_A1,
          delivery: 'inbox-only',
          createdAt: yesterday,
        },
      },
      {
        uid: studentIds[4],
        id: 's4-notif-manual-override',
        data: {
          type: 'attendance-manual-updated',
          title: 'Status presensi diperbarui',
          body: 'Asisten memperbarui status presensimu menjadi Izin. Alasan: Surat keterangan dokter diverifikasi oleh asisten.',
          path: `/sesi/${SCHEDULE_A1}`,
          classId: CLASS_A,
          scheduleId: SCHEDULE_A1,
          sessionId: SCHEDULE_A1,
          source: 'assistant-manual',
          actionId: 's4-manual-a1-p5',
          version: 1,
          delivery: 'inbox-only',
          createdAt: yesterday,
        },
      },
      {
        uid: assistantId,
        id: 's4-notif-asprak-schedule',
        data: {
          type: 'schedule-changed',
          title: 'Jadwal praktikum berubah',
          body: 'Pengembangan Platform Khusus · Informatika A-1 · Pertemuan 6 — State dan API. Lab: Lab Informatika C.',
          path: `/sesi/${SCHEDULE_A2}`,
          classId: CLASS_A,
          scheduleId: SCHEDULE_A2,
          sessionId: SCHEDULE_A2,
          delivery: 'inbox-only',
          createdAt: yesterday,
        },
      },
      {
        uid: adminId,
        id: 's4-notif-aslab-schedule',
        data: {
          type: 'schedule-changed',
          title: 'Jadwal praktikum diperbarui',
          body: 'Pembelajaran Mesin · Informatika B-1 · Pertemuan 4 — Klasifikasi & Evaluasi Model siap dipantau di Dashboard Aslab.',
          path: '/dashboard-aslab',
          classId: CLASS_B,
          scheduleId: SCHEDULE_B1,
          delivery: 'inbox-only',
          createdAt: yesterday,
        },
      },
    ];

    for (const notice of demoNotifications) {
      stage3Writes.push(
        setDemoDoc(doc(db, 'users', notice.uid, 'notifications', notice.id), notice.data),
      );
    }

    await Promise.all(stage3Writes);

    const storedRoster = (await getDoc(doc(db, 'classes', CLASS_A))).data()?.studentIds ?? [];
    const activePractitioners = classAStudents.filter((uid) => storedRoster.includes(uid)).length;
    if (activePractitioners < classAStudents.length) {
      console.warn('Roster yang sudah ada dipertahankan. Gunakan basis uji kosong untuk demo 11 Praktikan aktif.');
    }

    console.log('Seed praktikum selesai:', {
      classIds: classes.map((item) => item.id),
      scheduleIds: schedules.map((item) => item.id),
      sessionIds: sessions.map((item) => item.id),
      labLocationIds: labLocations.map((item) => item.id),
      billIds: demoBills.map((item) => item.id),
      attemptIds: demoAttempts.map((item) => item.id),
      notificationCount: demoNotifications.length,
      activePractitioners,
      lateJoinAccounts: studentEmails.slice(11),
    });
  });
} finally {
  await env.cleanup();
}

console.log('\nAkun demo (Firebase Auth emulator):');
console.log(`Admin Lab      : ${adminEmail} / ${password}`);
console.log(`Asisten 1      : ${assistantEmail} / ${password}`);
console.log(`Asisten 2      : ${assistant2Email} / ${password}`);
console.log(`Calon Asprak   : ${applicantEmail} / ${password}`);
console.log(`Asprak Dicabut : ${revokedEmail} / ${password}`);
studentEmails.forEach((email, index) =>
  console.log(`Praktikan ${index + 1}   : ${email} / ${password}`),
);
console.log('\nAktifkan EXPO_PUBLIC_USE_FIREBASE_EMULATORS=true di .env sebelum menjalankan app.');
