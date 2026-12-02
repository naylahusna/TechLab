import { getFirebaseFirestore } from '../../services/firebase/firestore';
import { createProfileRepository } from './profile-repository';
import type { ProfileFields, RegistrationRole } from './model';

export async function createOwnProfile(
  uid: string,
  fields: ProfileFields,
  role: RegistrationRole,
  email?: string | null,
) {
  await createProfileRepository(getFirebaseFirestore()).create(uid, fields, role, email);
}
export async function claimOwnAsprakInvite(uid: string, email?: string | null) {
  return createProfileRepository(getFirebaseFirestore()).claimAsprakInvite(uid, email);
}
export async function continueOwnAccountAsPractitioner(uid: string) {
  await createProfileRepository(getFirebaseFirestore()).continueAsPractitioner(uid);
}

export async function reapplyOwnAccountAsAssistant(uid: string) {
  await createProfileRepository(getFirebaseFirestore()).reapplyAsAssistant(uid);
}

export async function updateOwnProfile(uid: string, fields: ProfileFields) {
  await createProfileRepository(getFirebaseFirestore()).update(uid, fields);
}
