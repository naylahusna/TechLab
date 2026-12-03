import {
  collection, deleteField, doc, getDocFromServer, getDocsFromServer, onSnapshot, query,
  runTransaction, serverTimestamp, where,
} from 'firebase/firestore';

import { normalizeLoginEmail, parseProfile, type RejectionReason, type UserProfile } from '../auth/model';
import { getFirebaseFirestore } from '../../services/firebase/firestore';
import { getFirebaseAuth } from '../../services/firebase/auth';
import { courseLabKey } from '../assistant/lab-location-policy';
import { getPracticumRepository } from '../practicum/client';
import type { PracticumClass } from '../practicum/types';
import { resolveClassByName, type AsprakCsvEntry, type CourseAsprakCsvEntry } from './asprak-csv';

const managedRoles = ['calon_asprak', 'asisten', 'asprak_ditolak', 'asprak_dicabut'];
type NextRole = 'asisten' | 'asprak_ditolak' | 'asprak_dicabut';
export type RoleChange = { user: UserProfile; nextRole: NextRole; rejectionReason?: RejectionReason; classId?: string; classLabel?: string };

function normalizeName(value: string) {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('id');
}

function asStringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

export function watchUsers(onData: (users: UserProfile[], fromCache: boolean) => void, onError: (error: Error) => void) {
  const directory = query(collection(getFirebaseFirestore(), 'userDirectory'), where('role', 'in', managedRoles));
  return onSnapshot(directory, { includeMetadataChanges: true }, (snapshot) => {
    try {
      const users = snapshot.docs.map((entry) => parseProfile(entry.id, entry.data()));
      users.sort((a, b) => a.name.localeCompare(b.name, 'id'));
      onData(users, snapshot.metadata.fromCache);
    } catch (error) {
      onError(error instanceof Error ? error : new Error('Direktori pengguna tidak valid.'));
    }
  }, onError);
}

async function listScopedClassesForActor(actorUid: string) {
  const db = getFirebaseFirestore();
  const scope = (await getDocFromServer(doc(db, 'aslabScopes', actorUid))).data();
  const courses = asStringList(scope?.courseNames);
  if (courses.length === 0) return [];
  return getPracticumRepository().listClassesForAslab(courses);
}

export type AssignmentClassOption = {
  id: string;
  className: string;
  courseName: string;
  label: string;
  conflictReason?: string;
};

async function findPractitionerUidsByNumber(number: string): Promise<string[]> {
  const db = getFirebaseFirestore();
  const matches = await getDocsFromServer(query(
    collection(db, 'userDirectory'),
    where('role', '==', 'praktikan'),
    where('number', '==', number),
  ));
  return matches.docs.map((entry) => entry.id);
}

export async function listAssignmentClasses(user: UserProfile, nextRole: 'asisten' | 'asprak_dicabut') {
  const actor = getFirebaseAuth().currentUser;
  if (!actor) throw new Error('Silakan masuk kembali.');
  const classes = await listScopedClassesForActor(actor.uid);
  return nextRole === 'asisten' ? classes : classes.filter((item) => item.assistantIds.includes(user.uid));
}

export async function listAssignmentOptions(
  user: UserProfile,
  nextRole: 'asisten' | 'asprak_dicabut',
): Promise<AssignmentClassOption[]> {
  const classes = await listAssignmentClasses(user, nextRole);
  const practitionerUids = nextRole === 'asisten'
    ? await findPractitionerUidsByNumber(user.number)
    : [];
  const conflictUids = new Set([user.uid, ...practitionerUids]);
  return classes.map((item) => {
    const isPractitionerInClass =
      nextRole === 'asisten' && item.studentIds.some((studentId) => conflictUids.has(studentId));
    return {
      id: item.id,
      className: item.className,
      courseName: item.courseName,
      label: `${item.courseName} · ${item.className}`,
      ...(isPractitionerInClass
        ? { conflictReason: 'Sudah terdaftar sebagai Praktikan di kelas ini' }
        : {}),
    };
  });
}

async function inspectTrackedClassIds(uid: string): Promise<{
  activeIds: string[];
  readableStaleIds: string[];
}> {
  const db = getFirebaseFirestore();
  const snap = await getDocFromServer(doc(db, 'asprakAssignments', uid));
  const tracked = snap.exists() ? asStringList(snap.data().classIds) : [];
  if (tracked.length === 0) return { activeIds: [], readableStaleIds: [] };

  const activeIds: string[] = [];
  const readableStaleIds: string[] = [];
  await Promise.all(
    tracked.map(async (id) => {
      try {
        const classSnap = await getDocFromServer(doc(db, 'classes', id));
        if (!classSnap.exists()) {
          readableStaleIds.push(id);
          return;
        }
        const data = classSnap.data();
        if (data.archivedAt != null || !asStringList(data.assistantIds).includes(uid)) {
          readableStaleIds.push(id);
          return;
        }
        activeIds.push(id);
      } catch {
        // Kelas berada di luar cakupan mata kuliah Aslab saat ini; anggap masih aktif.
        activeIds.push(id);
      }
    }),
  );
  return { activeIds, readableStaleIds };
}

export async function getTrackedAsprakClassIds(uid: string): Promise<string[]> {
  const { activeIds } = await inspectTrackedClassIds(uid);
  return activeIds;
}

export async function getDirectoryProfiles(uids: readonly string[]): Promise<UserProfile[]> {
  const unique = Array.from(new Set(uids.filter((id) => typeof id === 'string' && id.trim().length > 0)));
  if (unique.length === 0) return [];
  const db = getFirebaseFirestore();
  const results = await Promise.all(
    unique.map(async (uid) => {
      try {
        const snap = await getDocFromServer(doc(db, 'userDirectory', uid));
        return snap.exists() ? parseProfile(snap.id, snap.data()) : null;
      } catch {
        return null;
      }
    }),
  );
  return results
    .filter((item): item is UserProfile => item !== null)
    .sort((left, right) => left.name.localeCompare(right.name, 'id'));
}

export async function resolveActiveAsprakByNumber(number: string) {
  const directory = collection(getFirebaseFirestore(), 'userDirectory');
  const matches = await getDocsFromServer(query(directory, where('number', '==', number), where('role', '==', 'asisten')));
  if (matches.size > 1) throw new Error('NIM cocok dengan beberapa akun Asprak.');
  if (matches.empty) {
    const known = await getDocsFromServer(query(directory, where('number', '==', number)));
    throw new Error(known.empty ? 'NIM tidak ditemukan.' : 'Akun Asprak aktif tidak ditemukan. Periksa status pengajuan.');
  }
  return parseProfile(matches.docs[0].id, matches.docs[0].data());
}

async function resolvePractitionerUidForApplicant(user: UserProfile): Promise<string> {
  const db = getFirebaseFirestore();
  const matches = await getDocsFromServer(query(
    collection(db, 'userDirectory'),
    where('role', '==', 'praktikan'),
    where('number', '==', user.number),
  ));
  if (matches.empty) {
    throw new Error(
      'Mahasiswa ini belum memiliki akun Praktikan dengan NIM yang sama. Pastikan sudah mendaftar sebagai Praktikan terlebih dahulu.',
    );
  }
  if (matches.size === 1) return matches.docs[0].id;
  const byName = matches.docs.filter((entry) => normalizeName(String(entry.data().name ?? '')) === normalizeName(user.name));
  if (byName.length === 1) return byName[0].id;
  throw new Error('Ada beberapa akun Praktikan dengan NIM yang sama. Hubungi pengelola.');
}

async function approveAsprak(user: UserProfile, classId?: string): Promise<'asisten'> {
  const actor = getFirebaseAuth().currentUser;
  if (!actor) throw new Error('Silakan masuk kembali.');
  if (actor.uid === user.uid) throw new Error('Aslab tidak dapat mengubah penugasannya sendiri.');

  const db = getFirebaseFirestore();
  const practitionerUid = await resolvePractitionerUidForApplicant(user);
  const scopedClasses = await listScopedClassesForActor(actor.uid);
  const staleClassIds = scopedClasses
    .filter((item) => item.id !== classId && item.assistantIds.includes(user.uid))
    .map((item) => item.id);

  const profileRef = doc(db, 'users', user.uid);
  const directoryRef = doc(db, 'userDirectory', user.uid);
  const assignmentRef = doc(db, 'asprakAssignments', user.uid);
  const selectedRef = classId ? doc(db, 'classes', classId) : null;
  const historyRef = doc(collection(db, 'asprakAssignmentHistory'));

  await runTransaction(db, async (transaction) => {
    const [directorySnap, selectedSnap, ...staleSnaps] = await Promise.all([
      transaction.get(directoryRef),
      selectedRef ? transaction.get(selectedRef) : Promise.resolve(null),
      ...staleClassIds.map((id) => transaction.get(doc(db, 'classes', id))),
    ]);

    const listed = directorySnap.data();
    if (!listed || listed.role !== 'calon_asprak' || listed.name !== user.name || listed.number !== user.number) {
      throw new Error('Data pengajuan sudah berubah. Muat ulang daftar pengguna.');
    }

    const selected = selectedSnap?.data();
    if (selectedRef && (!selected || selected.archivedAt != null)) {
      throw new Error('Kelas berada di luar cakupan Aslab atau sudah diarsipkan.');
    }
    const selectedAssistants = selected ? asStringList(selected.assistantIds) : [];
    const selectedStudents = selected ? asStringList(selected.studentIds) : [];
    if (selectedRef && (selectedStudents.includes(practitionerUid) || selectedStudents.includes(user.uid))) {
      throw new Error('Asprak ini sudah terdaftar sebagai Praktikan di kelas tersebut. Pilih kelas lain.');
    }
    if (selectedRef && !selectedAssistants.includes(user.uid) && selectedAssistants.length >= 20) {
      throw new Error('Kelas sudah memiliki 20 Asprak.');
    }

    const stamp = serverTimestamp();
    const removedClassIds: string[] = [];
    for (const snap of staleSnaps) {
      if (!snap.exists()) continue;
      const data = snap.data();
      const currentAssistants = asStringList(data.assistantIds);
      if (!currentAssistants.includes(user.uid)) continue;
      const nextAssistants = currentAssistants.filter((id) => id !== user.uid);
      const nextStudents = asStringList(data.studentIds);
      transaction.update(snap.ref, {
        assistantIds: nextAssistants,
        memberIds: Array.from(new Set([...nextAssistants, ...nextStudents])),
        updatedAt: stamp,
      });
      removedClassIds.push(snap.id);
    }

    if (selectedRef && !selectedAssistants.includes(user.uid)) {
      const nextAssistants = [...selectedAssistants, user.uid];
      transaction.update(selectedRef, {
        assistantIds: nextAssistants,
        memberIds: Array.from(new Set([...nextAssistants, ...selectedStudents])),
        updatedAt: stamp,
      });
    }

    transaction.update(profileRef, {
      role: 'asisten',
      practitionerUid,
      rejectionReason: deleteField(),
      reappliedAt: deleteField(),
      updatedAt: stamp,
    });
    transaction.update(directoryRef, {
      role: 'asisten',
      rejectionReason: deleteField(),
      updatedAt: stamp,
    });
    transaction.set(assignmentRef, {
      uid: user.uid,
      classIds: classId ? [classId] : [],
      updatedAt: stamp,
    });
    transaction.set(historyRef, {
      action: 'approve',
      uid: user.uid,
      actorUid: actor.uid,
      classId: classId ?? null,
      removedClassIds,
      role: 'asisten',
      createdAt: stamp,
    });
  });

  return 'asisten';
}

async function revokeAsprak(user: UserProfile, classId?: string): Promise<'asisten' | 'asprak_dicabut'> {
  const actor = getFirebaseAuth().currentUser;
  if (!actor) throw new Error('Silakan masuk kembali.');
  if (actor.uid === user.uid) throw new Error('Aslab tidak dapat mengubah penugasannya sendiri.');

  const db = getFirebaseFirestore();
  const [scopedClasses, trackedInspection] = await Promise.all([
    listScopedClassesForActor(actor.uid),
    inspectTrackedClassIds(user.uid),
  ]);
  const scopedAssignedIds = scopedClasses
    .filter((item) => item.assistantIds.includes(user.uid))
    .map((item) => item.id);
  const readClassIds = Array.from(
    new Set([
      ...scopedAssignedIds,
      ...trackedInspection.readableStaleIds,
      ...(classId ? [classId] : []),
    ]),
  );

  const profileRef = doc(db, 'users', user.uid);
  const directoryRef = doc(db, 'userDirectory', user.uid);
  const assignmentRef = doc(db, 'asprakAssignments', user.uid);
  const historyRef = doc(collection(db, 'asprakAssignmentHistory'));

  return runTransaction(db, async (transaction) => {
    const [directorySnap, assignmentSnap, ...classSnaps] = await Promise.all([
      transaction.get(directoryRef),
      transaction.get(assignmentRef),
      ...readClassIds.map((id) => transaction.get(doc(db, 'classes', id))),
    ]);

    const listed = directorySnap.data();
    if (!listed || listed.role !== 'asisten') {
      throw new Error('Status pengajuan atau penugasan sudah berubah.');
    }

    const classById = new Map(classSnaps.map((snap) => [snap.id, snap]));
    const selectedSnap = classId ? classById.get(classId) : undefined;
    const selected = selectedSnap?.data();
    if (classId && (!selected || !asStringList(selected.assistantIds).includes(user.uid))) {
      throw new Error('Asprak sudah tidak ditugaskan pada kelas tersebut.');
    }

    const trackedIds = assignmentSnap.exists() ? asStringList(assignmentSnap.data().classIds) : [];
    const activeScopedIds: string[] = [];
    const inactiveReadIds = new Set<string>();
    for (const snap of classSnaps) {
      const data = snap.data();
      if (!snap.exists() || !data || data.archivedAt != null || !asStringList(data.assistantIds).includes(user.uid)) {
        inactiveReadIds.add(snap.id);
      } else {
        activeScopedIds.push(snap.id);
      }
    }

    const remaining = Array.from(new Set([...trackedIds, ...activeScopedIds]))
      .filter((id) => id !== classId && !inactiveReadIds.has(id));

    if (!classId && remaining.length > 0) {
      throw new Error('Asprak ini masih memiliki penugasan kelas aktif lain. Cabut penugasan kelas terlebih dahulu.');
    }

    const stamp = serverTimestamp();
    const nextRole: 'asisten' | 'asprak_dicabut' = remaining.length > 0 ? 'asisten' : 'asprak_dicabut';

    if (classId && selectedSnap && selected) {
      const nextAssistants = asStringList(selected.assistantIds).filter((id) => id !== user.uid);
      const nextStudents = asStringList(selected.studentIds);
      transaction.update(selectedSnap.ref, {
        assistantIds: nextAssistants,
        memberIds: Array.from(new Set([...nextAssistants, ...nextStudents])),
        updatedAt: stamp,
      });
    }

    transaction.set(assignmentRef, {
      uid: user.uid,
      classIds: remaining,
      updatedAt: stamp,
    });

    if (nextRole === 'asprak_dicabut') {
      transaction.update(profileRef, { role: 'asprak_dicabut', updatedAt: stamp });
      transaction.update(directoryRef, { role: 'asprak_dicabut', updatedAt: stamp });
    }

    transaction.set(historyRef, {
      action: 'revoke',
      uid: user.uid,
      actorUid: actor.uid,
      classId: classId ?? null,
      removedClassIds: classId ? [classId] : [],
      role: nextRole,
      createdAt: stamp,
    });

    return nextRole;
  });
}

export async function assignActiveAsprak(uid: string, classId: string): Promise<'asisten'> {
  const actor = getFirebaseAuth().currentUser;
  if (!actor) throw new Error('Silakan masuk kembali.');
  if (actor.uid === uid) throw new Error('Aslab tidak dapat mengubah penugasannya sendiri.');

  const db = getFirebaseFirestore();
  const directoryRef = doc(db, 'userDirectory', uid);
  const classRef = doc(db, 'classes', classId);
  const assignmentRef = doc(db, 'asprakAssignments', uid);
  const historyRef = doc(collection(db, 'asprakAssignmentHistory'));

  const initialDirectory = (await getDocFromServer(directoryRef)).data();
  const practitionerUids =
    typeof initialDirectory?.number === 'string' && initialDirectory.number
      ? await findPractitionerUidsByNumber(initialDirectory.number)
      : [];
  const conflictUids = new Set([uid, ...practitionerUids]);

  await runTransaction(db, async (transaction) => {
    const [directorySnap, classSnap, assignmentSnap] = await Promise.all([
      transaction.get(directoryRef),
      transaction.get(classRef),
      transaction.get(assignmentRef),
    ]);

    const listed = directorySnap.data();
    if (!listed || listed.role !== 'asisten') {
      throw new Error('Akun Asprak aktif tidak ditemukan. Periksa status pengajuan.');
    }
    const selected = classSnap.data();
    if (!selected || selected.archivedAt != null) {
      throw new Error('Kelas berada di luar cakupan Aslab atau sudah diarsipkan.');
    }

    const rosterLab = selected.labId;
    if (typeof rosterLab !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(rosterLab)) {
      throw new Error('Tetapkan lab roster kelas terlebih dahulu.');
    }
    const key = courseLabKey(String(selected.courseName ?? ''));
    const [labSnap, settingsSnap] = await Promise.all([
      transaction.get(doc(db, 'labLocations', rosterLab)),
      transaction.get(doc(db, 'courseLabSettings', key)),
    ]);
    const labData = labSnap.data();
    const settingsData = settingsSnap.data();
    const linked = settingsSnap.exists()
      ? asStringList(settingsData?.labIds).includes(rosterLab)
      : labData?.courseName === selected.courseName;
    if (!labSnap.exists() || labData?.archivedAt != null || selected.courseId !== key || !linked) {
      throw new Error('Lab roster tidak aktif untuk mata kuliah ini.');
    }

    const currentAssistants = asStringList(selected.assistantIds);
    const currentStudents = asStringList(selected.studentIds);
    if (currentStudents.some((studentId) => conflictUids.has(studentId))) {
      throw new Error('Asprak ini sudah terdaftar sebagai Praktikan di kelas tersebut dan tidak dapat ditugaskan di kelas yang sama.');
    }
    const tracked = assignmentSnap.exists() ? asStringList(assignmentSnap.data().classIds) : [];
    const stamp = serverTimestamp();

    if (currentAssistants.includes(uid)) {
      if (!tracked.includes(classId)) {
        transaction.set(assignmentRef, {
          uid,
          classIds: Array.from(new Set([...tracked, classId])),
          updatedAt: stamp,
        });
      }
      return;
    }

    if (currentAssistants.length >= 20) {
      throw new Error('Kelas sudah memiliki 20 Asprak.');
    }

    const nextAssistants = [...currentAssistants, uid];
    transaction.update(classRef, {
      assistantIds: nextAssistants,
      memberIds: Array.from(new Set([...nextAssistants, ...currentStudents])),
      updatedAt: stamp,
    });
    transaction.set(assignmentRef, {
      uid,
      classIds: Array.from(new Set([...tracked, classId])),
      updatedAt: stamp,
    });
    transaction.set(historyRef, {
      action: 'assign',
      uid,
      actorUid: actor.uid,
      classId,
      removedClassIds: [],
      role: 'asisten',
      createdAt: stamp,
    });
  });

  return 'asisten';
}

export async function moveActiveAsprak(
  uid: string,
  fromClassId: string,
  toClassId: string,
): Promise<'asisten'> {
  const actor = getFirebaseAuth().currentUser;
  if (!actor) throw new Error('Silakan masuk kembali.');
  if (actor.uid === uid) throw new Error('Aslab tidak dapat mengubah penugasannya sendiri.');
  if (fromClassId === toClassId) throw new Error('Pilih kelas tujuan yang berbeda.');

  const db = getFirebaseFirestore();
  const directoryRef = doc(db, 'userDirectory', uid);
  const fromRef = doc(db, 'classes', fromClassId);
  const toRef = doc(db, 'classes', toClassId);
  const assignmentRef = doc(db, 'asprakAssignments', uid);
  const historyRef = doc(collection(db, 'asprakAssignmentHistory'));

  const initialDirectory = (await getDocFromServer(directoryRef)).data();
  const practitionerUids =
    typeof initialDirectory?.number === 'string' && initialDirectory.number
      ? await findPractitionerUidsByNumber(initialDirectory.number)
      : [];
  const conflictUids = new Set([uid, ...practitionerUids]);

  await runTransaction(db, async (transaction) => {
    const [directorySnap, fromSnap, toSnap, assignmentSnap] = await Promise.all([
      transaction.get(directoryRef),
      transaction.get(fromRef),
      transaction.get(toRef),
      transaction.get(assignmentRef),
    ]);

    const listed = directorySnap.data();
    if (!listed || listed.role !== 'asisten') {
      throw new Error('Akun Asprak aktif tidak ditemukan. Periksa status pengajuan.');
    }
    const fromData = fromSnap.data();
    const toData = toSnap.data();
    if (!fromData || !toData || fromData.archivedAt != null || toData.archivedAt != null) {
      throw new Error('Kelas asal atau tujuan tidak aktif atau berada di luar cakupanmu.');
    }
    if (String(fromData.courseName ?? '') !== String(toData.courseName ?? '')) {
      throw new Error('Pilih kelas tujuan dalam mata kuliah yang sama.');
    }

    const fromAssistants = asStringList(fromData.assistantIds);
    const fromStudents = asStringList(fromData.studentIds);
    const toAssistants = asStringList(toData.assistantIds);
    const toStudents = asStringList(toData.studentIds);

    if (!fromAssistants.includes(uid)) {
      throw new Error('Asprak sudah tidak ditugaskan pada kelas asal.');
    }
    if (toAssistants.includes(uid)) {
      throw new Error('Asprak sudah ditugaskan pada kelas tujuan.');
    }
    if (toStudents.some((studentId) => conflictUids.has(studentId))) {
      throw new Error(
        'Asprak ini sudah terdaftar sebagai Praktikan di kelas tujuan dan tidak dapat dipindahkan ke kelas tersebut.',
      );
    }
    if (toAssistants.length >= 20) {
      throw new Error('Kelas tujuan sudah memiliki 20 Asprak.');
    }

    const tracked = assignmentSnap.exists() ? asStringList(assignmentSnap.data().classIds) : [];
    const nextTracked = Array.from(
      new Set([...tracked.filter((id) => id !== fromClassId), toClassId]),
    );
    const nextFromAssistants = fromAssistants.filter((id) => id !== uid);
    const nextToAssistants = [...toAssistants, uid];
    const stamp = serverTimestamp();

    transaction.update(fromRef, {
      assistantIds: nextFromAssistants,
      memberIds: Array.from(new Set([...nextFromAssistants, ...fromStudents])),
      updatedAt: stamp,
    });
    transaction.update(toRef, {
      assistantIds: nextToAssistants,
      memberIds: Array.from(new Set([...nextToAssistants, ...toStudents])),
      updatedAt: stamp,
    });
    transaction.set(assignmentRef, {
      uid,
      classIds: nextTracked,
      updatedAt: stamp,
    });
    transaction.set(historyRef, {
      action: 'move',
      uid,
      actorUid: actor.uid,
      classId: toClassId,
      removedClassIds: [fromClassId],
      role: 'asisten',
      createdAt: stamp,
    });
  });

  return 'asisten';
}

export async function changeUserRole({ user, nextRole, rejectionReason, classId }: RoleChange) {
  if (nextRole === 'asisten') return approveAsprak(user, classId);
  if (nextRole === 'asprak_dicabut') return revokeAsprak(user, classId);

  const db = getFirebaseFirestore();
  const profile = doc(db, 'users', user.uid);
  const directory = doc(db, 'userDirectory', user.uid);
  if (rejectionReason === 'no_practitioner_account') {
    const candidates = await getDocsFromServer(query(
      collection(db, 'userDirectory'),
      where('role', '==', 'praktikan'),
      where('number', '==', user.number),
    ));
    if (candidates.size > 0) {
      throw new Error(
        'Mahasiswa dengan NIM ini sudah memiliki akun Praktikan. Pilih "Tolak: alasan lain" jika tetap ingin menolak pengajuan.',
      );
    }
  }

  await runTransaction(db, async (transaction) => {
    const current = (await transaction.get(directory)).data();
    if (!current || current.role !== user.role || current.name !== user.name || current.number !== user.number || current.rejectionReason !== user.rejectionReason) {
      throw new Error('Data akun sudah berubah. Periksa daftar terbaru.');
    }
    const changes = { role: nextRole, updatedAt: serverTimestamp(), ...(rejectionReason ? { rejectionReason } : {}) };
    transaction.update(profile, changes);
    transaction.update(directory, changes);
  });
  return nextRole;
}

export type AsprakInvite = {
  email: string;
  number: string;
  name?: string;
  classIds: string[];
  claimedByUid: string | null;
  createdBy: string;
};

export function watchClassAsprakInvites(
  classId: string,
  onData: (invites: AsprakInvite[]) => void,
  onError: (error: Error) => void,
) {
  const q = query(
    collection(getFirebaseFirestore(), 'asprakInvites'),
    where('classIds', 'array-contains', classId),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items: AsprakInvite[] = [];
      for (const entry of snapshot.docs) {
        const data = entry.data();
        if (data.claimedByUid != null) continue;
        if (typeof data.email !== 'string' || typeof data.number !== 'string') continue;
        items.push({
          email: data.email,
          number: data.number,
          ...(typeof data.name === 'string' && data.name.trim() ? { name: data.name.trim() } : {}),
          classIds: asStringList(data.classIds),
          claimedByUid: null,
          createdBy: typeof data.createdBy === 'string' ? data.createdBy : '',
        });
      }
      items.sort((a, b) => a.number.localeCompare(b.number, 'id'));
      onData(items);
    },
    onError,
  );
}

async function findDirectoryByNumberAndRole(number: string, role: 'asisten' | 'calon_asprak') {
  const directory = collection(getFirebaseFirestore(), 'userDirectory');
  const matches = await getDocsFromServer(
    query(directory, where('number', '==', number), where('role', '==', role)),
  );
  return matches.docs.map((entry) => parseProfile(entry.id, entry.data()));
}

export async function previewAsprakEntryForClass(
  entry: AsprakCsvEntry,
  classItem: Pick<PracticumClass, 'id' | 'studentIds' | 'assistantIds'>,
): Promise<string> {
  const activeMatches = await findDirectoryByNumberAndRole(entry.number, 'asisten');
  if (activeMatches.length > 1) throw new Error('NIM cocok dengan beberapa akun Asprak.');
  const practitionerUids = await findPractitionerUidsByNumber(entry.number);
  const enrolledConflict = practitionerUids.some((uid) => classItem.studentIds.includes(uid));

  if (activeMatches.length === 1) {
    const user = activeMatches[0];
    if (classItem.studentIds.includes(user.uid) || enrolledConflict) {
      throw new Error(`${user.name} sudah terdaftar sebagai Praktikan di kelas ini.`);
    }
    if (classItem.assistantIds.includes(user.uid)) {
      return `${user.name} · ${user.number} (sudah bertugas di kelas ini)`;
    }
    return `${user.name} · ${user.number} (Asprak aktif)`;
  }

  if (enrolledConflict) {
    throw new Error('NIM ini sudah terdaftar sebagai Praktikan di kelas ini.');
  }

  const applicantMatches = await findDirectoryByNumberAndRole(entry.number, 'calon_asprak');
  if (applicantMatches.length === 1) {
    const candidate = applicantMatches[0];
    if (practitionerUids.length === 1) {
      return `${candidate.name} · ${candidate.number} (akan langsung disetujui & ditugaskan)`;
    }
    if (entry.email) {
      const normalizedEmail = normalizeLoginEmail(entry.email);
      return `${candidate.name} · ${candidate.number} · ${normalizedEmail} (undangan aktif saat perbarui status)`;
    }
    throw new Error(
      'Akun masih menunggu persetujuan dan belum memiliki akun Praktikan. Isi kolom email agar bisa diaktifkan otomatis.',
    );
  }

  if (!entry.email) {
    throw new Error(
      'NIM belum terdaftar sebagai Asprak aktif. Isi kolom email agar otomatis aktif & masuk kelas saat mendaftar.',
    );
  }
  const normalizedEmail = normalizeLoginEmail(entry.email);
  const inviteSnap = await getDocFromServer(doc(getFirebaseFirestore(), 'asprakInvites', normalizedEmail));
  if (inviteSnap.exists()) {
    const existing = inviteSnap.data();
    if (existing.number !== entry.number) {
      throw new Error(`Email ${normalizedEmail} sudah dipakai undangan Asprak untuk NIM lain.`);
    }
    if (existing.claimedByUid == null && asStringList(existing.classIds).includes(classItem.id)) {
      return `${entry.number} · ${normalizedEmail} (sudah ada di daftar undangan kelas ini)`;
    }
  }
  return `${entry.number} · ${normalizedEmail} (undangan Asprak — otomatis aktif saat daftar)`;
}

export async function assignOrInviteAsprak(entry: AsprakCsvEntry, classId: string): Promise<string> {
  const actor = getFirebaseAuth().currentUser;
  if (!actor) throw new Error('Silakan masuk kembali.');

  const activeMatches = await findDirectoryByNumberAndRole(entry.number, 'asisten');
  if (activeMatches.length > 1) throw new Error('NIM cocok dengan beberapa akun Asprak.');
  if (activeMatches.length === 1) {
    const user = activeMatches[0];
    await assignActiveAsprak(user.uid, classId);
    return `${user.name} (${user.number}) berhasil ditugaskan ke kelas ini.`;
  }

  const practitionerUids = await findPractitionerUidsByNumber(entry.number);
  const applicantMatches = await findDirectoryByNumberAndRole(entry.number, 'calon_asprak');
  if (applicantMatches.length === 1 && practitionerUids.length === 1) {
    const candidate = applicantMatches[0];
    await approveAsprak(candidate, classId);
    return `${candidate.name} (${candidate.number}) disetujui dan langsung ditugaskan ke kelas ini.`;
  }

  if (!entry.email) {
    throw new Error(
      'NIM belum terdaftar sebagai Asprak aktif. Isi email Asprak agar otomatis aktif dan masuk kelas saat mendaftar.',
    );
  }
  const normalizedEmail = normalizeLoginEmail(entry.email);
  const db = getFirebaseFirestore();
  const classRef = doc(db, 'classes', classId);
  const inviteRef = doc(db, 'asprakInvites', normalizedEmail);
  let claimedUid: string | null = null;

  await runTransaction(db, async (transaction) => {
    const [classSnap, inviteSnap] = await Promise.all([
      transaction.get(classRef),
      transaction.get(inviteRef),
    ]);
    const classData = classSnap.exists() ? classSnap.data() : null;
    if (!classData || classData.archivedAt != null) {
      throw new Error('Kelas berada di luar cakupan Aslab atau sudah diarsipkan.');
    }
    if (typeof classData.labId !== 'string' || !classData.labId) {
      throw new Error('Tetapkan lab roster kelas terlebih dahulu.');
    }
    const students = asStringList(classData.studentIds);
    if (practitionerUids.some((uid) => students.includes(uid))) {
      throw new Error('NIM ini sudah terdaftar sebagai Praktikan di kelas ini.');
    }

    if (inviteSnap.exists()) {
      const existing = inviteSnap.data();
      if (existing.number !== entry.number) {
        throw new Error(`Email ${normalizedEmail} sudah dipakai undangan Asprak untuk NIM lain.`);
      }
      if (typeof existing.claimedByUid === 'string' && existing.claimedByUid.length > 0) {
        claimedUid = existing.claimedByUid;
        return;
      }
      const nextClassIds = Array.from(new Set([...asStringList(existing.classIds), classId]));
      transaction.update(inviteRef, {
        ...(entry.name?.trim() ? { name: entry.name.trim().slice(0, 100) } : {}),
        classIds: nextClassIds,
        updatedAt: serverTimestamp(),
      });
      return;
    }

    const stamp = serverTimestamp();
    transaction.set(inviteRef, {
      email: normalizedEmail,
      number: entry.number,
      ...(entry.name?.trim() ? { name: entry.name.trim().slice(0, 100) } : {}),
      classIds: [classId],
      createdBy: actor.uid,
      claimedByUid: null,
      claimedAt: null,
      createdAt: stamp,
      updatedAt: stamp,
    });
  });

  if (claimedUid) {
    await assignActiveAsprak(claimedUid, classId);
    return `Akun Asprak (${entry.number}) sudah aktif dan berhasil ditugaskan ke kelas ini.`;
  }

  return `Undangan Asprak (${entry.name ? `${entry.name} · ` : ''}${entry.number} · ${normalizedEmail}) tersimpan. Otomatis aktif & masuk kelas saat mendaftar.`;
}

export async function previewCourseAsprakEntry(
  entry: CourseAsprakCsvEntry,
  courseClasses: readonly PracticumClass[],
): Promise<string> {
  const activeClasses = courseClasses.filter((cls) => !cls.archivedAt);
  const target = resolveClassByName(activeClasses, entry.className);
  if (!target.labId) {
    throw new Error(`Kelas "${target.className}" belum memiliki lab roster.`);
  }
  const detail = await previewAsprakEntryForClass(
    { number: entry.number, email: entry.email, name: entry.name },
    target,
  );
  return `${target.className} · ${detail}`;
}

export async function assignOrInviteCourseAsprak(
  entry: CourseAsprakCsvEntry,
  courseClasses: readonly PracticumClass[],
): Promise<string> {
  const activeClasses = courseClasses.filter((cls) => !cls.archivedAt);
  const target = resolveClassByName(activeClasses, entry.className);
  const result = await assignOrInviteAsprak(
    { number: entry.number, email: entry.email, name: entry.name },
    target.id,
  );
  return `${target.className}: ${result}`;
}

export async function cancelAsprakInviteForClass(email: string, classId: string): Promise<void> {
  const normalizedEmail = normalizeLoginEmail(email);
  const db = getFirebaseFirestore();
  const inviteRef = doc(db, 'asprakInvites', normalizedEmail);
  await runTransaction(db, async (transaction) => {
    const snap = await transaction.get(inviteRef);
    if (!snap.exists()) return;
    const data = snap.data();
    if (data.claimedByUid != null) return;
    const remaining = asStringList(data.classIds).filter((id) => id !== classId);
    if (remaining.length === 0) {
      transaction.delete(inviteRef);
    } else {
      transaction.update(inviteRef, {
        classIds: remaining,
        updatedAt: serverTimestamp(),
      });
    }
  });
}
