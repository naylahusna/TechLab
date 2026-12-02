import { deleteField, doc, runTransaction, serverTimestamp, type Firestore } from 'firebase/firestore';
import { normalizeLoginEmail, validateProfile, type ProfileFields, type RegistrationRole } from './model';

function asStringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function safeNormalizedEmail(email?: string | null): string | null {
  if (!email?.trim()) return null;
  try {
    return normalizeLoginEmail(email);
  } catch {
    return null;
  }
}

export function createProfileRepository(db: Firestore) {
  return {
    async create(
      uid: string,
      fields: ProfileFields,
      role: RegistrationRole = 'praktikan',
      email?: string | null,
    ) {
      const clean = validateProfile(fields);
      const normalizedEmail = role === 'calon_asprak' ? safeNormalizedEmail(email) : null;
      const ref = doc(db, 'users', uid);
      // Retrying never overwrites an existing profile or resets an assistant role.
      await runTransaction(db, async (transaction) => {
        const existing = await transaction.get(ref);
        if (existing.exists()) {
          const data = existing.data();
          transaction.set(doc(db, 'userDirectory', uid), {
            uid,
            name: data.name,
            number: data.number,
            role: data.role,
            ...(data.rejectionReason ? { rejectionReason: data.rejectionReason } : {}),
            updatedAt: serverTimestamp(),
          });
          return;
        }

        if (normalizedEmail) {
          const inviteRef = doc(db, 'asprakInvites', normalizedEmail);
          const inviteSnap = await transaction.get(inviteRef);
          const invite = inviteSnap.exists() ? inviteSnap.data() : null;
          const inviteClassIds = invite ? asStringList(invite.classIds) : [];
          if (
            invite &&
            invite.claimedByUid == null &&
            invite.number === clean.number &&
            inviteClassIds.length > 0
          ) {
            const classSnaps = await Promise.all(
              inviteClassIds.map((classId) => transaction.get(doc(db, 'classes', classId))),
            );
            const eligibleSnaps = classSnaps.filter((snap) => {
              if (!snap.exists()) return false;
              const data = snap.data();
              if (data.archivedAt != null) return false;
              const students = asStringList(data.studentIds);
              const assistants = asStringList(data.assistantIds);
              if (students.includes(uid)) return false;
              if (!assistants.includes(uid) && assistants.length >= 20) return false;
              return true;
            });

            if (eligibleSnaps.length > 0) {
              const stamp = serverTimestamp();
              const assignedClassIds = eligibleSnaps.map((snap) => snap.id);
              transaction.set(ref, {
                uid,
                ...clean,
                role: 'asisten',
                createdAt: stamp,
                updatedAt: stamp,
              });
              transaction.set(doc(db, 'userDirectory', uid), {
                uid,
                ...clean,
                role: 'asisten',
                updatedAt: stamp,
              });
              transaction.set(doc(db, 'asprakAssignments', uid), {
                uid,
                classIds: assignedClassIds,
                updatedAt: stamp,
              });
              for (const snap of eligibleSnaps) {
                const data = snap.data();
                if (!data) continue;
                const assistants = asStringList(data.assistantIds);
                const students = asStringList(data.studentIds);
                if (!assistants.includes(uid)) {
                  const nextAssistants = [...assistants, uid];
                  transaction.update(snap.ref, {
                    assistantIds: nextAssistants,
                    memberIds: Array.from(new Set([...nextAssistants, ...students])),
                    updatedAt: stamp,
                  });
                }
              }
              transaction.update(inviteRef, {
                claimedByUid: uid,
                claimedAt: stamp,
                updatedAt: stamp,
              });
              return;
            }
          }
        }

        transaction.set(ref, {
          uid,
          ...clean,
          role,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        transaction.set(doc(db, 'userDirectory', uid), {
          uid,
          ...clean,
          role,
          updatedAt: serverTimestamp(),
        });
      });
    },
    async claimAsprakInvite(uid: string, email?: string | null): Promise<boolean> {
      const normalizedEmail = safeNormalizedEmail(email);
      if (!normalizedEmail) return false;
      const profileRef = doc(db, 'users', uid);
      const directoryRef = doc(db, 'userDirectory', uid);
      const inviteRef = doc(db, 'asprakInvites', normalizedEmail);
      return runTransaction(db, async (transaction) => {
        const [profileSnap, inviteSnap] = await Promise.all([
          transaction.get(profileRef),
          transaction.get(inviteRef),
        ]);
        const existing = profileSnap.exists() ? profileSnap.data() : null;
        const invite = inviteSnap.exists() ? inviteSnap.data() : null;
        const inviteClassIds = invite ? asStringList(invite.classIds) : [];
        if (
          !existing ||
          existing.role !== 'calon_asprak' ||
          !invite ||
          invite.claimedByUid != null ||
          invite.number !== existing.number ||
          inviteClassIds.length === 0
        ) {
          return false;
        }
        const classSnaps = await Promise.all(
          inviteClassIds.map((classId) => transaction.get(doc(db, 'classes', classId))),
        );
        const eligibleSnaps = classSnaps.filter((snap) => {
          if (!snap.exists()) return false;
          const data = snap.data();
          if (data.archivedAt != null) return false;
          const students = asStringList(data.studentIds);
          const assistants = asStringList(data.assistantIds);
          if (students.includes(uid)) return false;
          if (!assistants.includes(uid) && assistants.length >= 20) return false;
          return true;
        });
        if (eligibleSnaps.length === 0) return false;
        const stamp = serverTimestamp();
        const assignedClassIds = eligibleSnaps.map((snap) => snap.id);
        transaction.update(profileRef, {
          role: 'asisten',
          rejectionReason: deleteField(),
          reappliedAt: deleteField(),
          updatedAt: stamp,
        });
        transaction.set(directoryRef, {
          uid,
          name: existing.name,
          number: existing.number,
          role: 'asisten',
          updatedAt: stamp,
        });
        transaction.set(doc(db, 'asprakAssignments', uid), {
          uid,
          classIds: assignedClassIds,
          updatedAt: stamp,
        });
        for (const snap of eligibleSnaps) {
          const data = snap.data();
          if (!data) continue;
          const assistants = asStringList(data.assistantIds);
          const students = asStringList(data.studentIds);
          if (!assistants.includes(uid)) {
            const nextAssistants = [...assistants, uid];
            transaction.update(snap.ref, {
              assistantIds: nextAssistants,
              memberIds: Array.from(new Set([...nextAssistants, ...students])),
              updatedAt: stamp,
            });
          }
        }
        transaction.update(inviteRef, {
          claimedByUid: uid,
          claimedAt: stamp,
          updatedAt: stamp,
        });
        return true;
      });
    },
    async reapplyAsAssistant(uid: string) {
      const profile = doc(db, 'users', uid);
      const directory = doc(db, 'userDirectory', uid);
      await runTransaction(db, async (transaction) => {
        const existing = (await transaction.get(profile)).data();
        if (existing?.role === 'calon_asprak' && existing.reappliedAt != null) return;
        if (!existing || (existing.role !== 'asprak_dicabut'
          && !(existing.role === 'asprak_ditolak' && existing.reappliedAt != null))) {
          throw new Error('Pengajuan ulang tersedia untuk akun Asprak yang aksesnya sudah dicabut.');
        }
        transaction.update(profile, {
          role: 'calon_asprak', reappliedAt: serverTimestamp(),
          rejectionReason: deleteField(), updatedAt: serverTimestamp(),
        });
        transaction.set(directory, {
          uid, name: existing.name, number: existing.number, role: 'calon_asprak', updatedAt: serverTimestamp(),
        });
      });
    },
    async continueAsPractitioner(uid: string) {
      const profile = doc(db, 'users', uid);
      const directory = doc(db, 'userDirectory', uid);
      await runTransaction(db, async (transaction) => {
        const existing = (await transaction.get(profile)).data();
        if (existing?.role === 'praktikan') return;
        if (existing?.role !== 'asprak_ditolak' || existing.rejectionReason !== 'no_practitioner_account' || existing.reappliedAt != null) {
          throw new Error('Akun ini belum bisa dilanjutkan sebagai Praktikan. Hubungi Aslab.');
        }
        const update = { role: 'praktikan', rejectionReason: deleteField(), updatedAt: serverTimestamp() };
        transaction.update(profile, update);
        transaction.set(directory, {
          uid, name: existing.name, number: existing.number, role: 'praktikan', updatedAt: serverTimestamp(),
        });
      });
    },
    async update(uid: string, fields: ProfileFields) {
      const clean = validateProfile(fields);
      const ref = doc(db, 'users', uid);
      // Transactions fail offline rather than leaving a queued write/spinner.
      await runTransaction(db, async (transaction) => {
        const profile = await transaction.get(ref);
        if (!profile.exists()) throw new Error('Profil tidak ditemukan. Muat ulang akun.');
        transaction.update(ref, { ...clean, updatedAt: serverTimestamp() });
        transaction.set(doc(db, 'userDirectory', uid), {
          uid,
          ...clean,
          role: profile.data().role,
          updatedAt: serverTimestamp(),
        });
      });
    },
  };
}
