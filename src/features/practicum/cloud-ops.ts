import { resolveCloudApiBaseUrl } from '../../services/api/cloud';
import { developmentServiceUrl } from '../../services/firebase/app';
import { getFirebaseAuth } from '../../services/firebase/auth';
import { PracticumError } from './errors';

function resolveOpsBaseUrl(): string | undefined {
  return developmentServiceUrl(resolveCloudApiBaseUrl(process.env.EXPO_PUBLIC_PAYMENT_API_URL));
}

export async function deleteScheduleOnCloudServer(scheduleId: string): Promise<void> {
  const apiBase = resolveOpsBaseUrl();
  if (!apiBase) {
    throw new Error('Server backend TechLab belum dikonfigurasi.');
  }
  const user = getFirebaseAuth().currentUser;
  if (!user) {
    throw new PracticumError('FORBIDDEN', 'Silakan login kembali.');
  }

  let response: Response;
  let payload: { message?: unknown; code?: unknown } = {};
  try {
    const idToken = await user.getIdToken();
    response = await fetch(
      `${apiBase}/api/practicum/schedules/${encodeURIComponent(scheduleId)}/delete`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({}),
      },
    );
    payload = (await response.json().catch(() => ({}))) as typeof payload;
  } catch {
    throw new Error(
      'Tidak dapat terhubung ke server penghapusan jadwal. Periksa koneksi internet lalu coba lagi.',
    );
  }

  if (!response.ok) {
    const message =
      typeof payload.message === 'string' && payload.message.trim()
        ? payload.message
        : 'Jadwal tidak dapat dihapus saat ini.';
    if (response.status === 401 || response.status === 403) {
      throw new PracticumError('FORBIDDEN', message);
    }
    if (response.status === 404) {
      throw new PracticumError('NOT_FOUND', message);
    }
    throw new PracticumError('INVALID_INPUT', message);
  }
}

export async function syncClassSessionRostersOnCloudServer(classId: string): Promise<boolean> {
  try {
    const apiBase = resolveOpsBaseUrl();
    if (!apiBase) return false;
    const user = getFirebaseAuth().currentUser;
    if (!user) return false;
    const idToken = await user.getIdToken();
    const response = await fetch(
      `${apiBase}/api/practicum/classes/${encodeURIComponent(classId)}/sync-rosters`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({}),
      },
    );
    return response.ok;
  } catch {
    return false;
  }
}
