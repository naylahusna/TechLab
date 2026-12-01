import type { UserProfile } from '../auth/model';
import { getFirebaseAuth } from '../../services/firebase/auth';
import { classifyPermissionReason } from './ai';
import { getPermissionRepository } from './hooks';
import type { Classification } from './model';

export async function classifySavedPermission(id: string, actor: UserProfile, reason: string) {
  const user = getFirebaseAuth().currentUser;
  if (!user || user.uid !== actor.uid || actor.role !== 'praktikan')
    throw new Error('Masuk sebagai pemohon untuk menganalisis alasan izin.');
  const repository = getPermissionRepository();
  const started = await repository.beginClassification(id, actor);
  if (!started) return false;

  let result: Classification;
  try {
    result = classifyPermissionReason(reason);
  } catch {
    result = {
      aiStatus: 'failed',
      aiSentiment: null,
      aiConfidence: null,
      aiSource: 'local:model-edom.json (LinearSVC; eksperimental)',
      aiError: 'Model sentimen tidak dapat digunakan. Pengajuan tetap tersedia untuk tinjauan manual.',
    };
  }
  await repository.saveClassification(id, actor, result);
  return true;
}
