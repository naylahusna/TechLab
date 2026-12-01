import { getFirebaseAuth } from '../../services/firebase/auth';
import { developmentServiceUrl } from '../../services/firebase/app';

const apiBase = developmentServiceUrl(process.env.EXPO_PUBLIC_ATTENDANCE_API_URL);

export async function submitAttendanceToServer(input: {
  sessionId: string;
  attendanceCode: string;
  location: { latitude: number; longitude: number; accuracy: number | null };
}): Promise<void> {
  if (!apiBase) throw new Error('Server presensi belum dikonfigurasi (EXPO_PUBLIC_ATTENDANCE_API_URL).');
  const user = getFirebaseAuth().currentUser;
  if (!user) throw new Error('Silakan login kembali.');
  let response: Response;
  try {
    response = await fetch(`${apiBase}/api/attendance/submit-code`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${await user.getIdToken()}`,
      },
      body: JSON.stringify(input),
    });
  } catch {
    throw new Error('Tidak dapat terhubung ke server presensi. Periksa koneksi internet lalu coba lagi.');
  }
  const payload = await response.json().catch(() => ({})) as { message?: unknown; code?: unknown; alreadyRecorded?: unknown };
  if (!response.ok) {
    throw new Error(typeof payload.message === 'string' ? payload.message : 'Presensi tidak dapat dicatat.');
  }
  if (payload.alreadyRecorded) throw new Error('Kamu sudah presensi pada sesi ini.');
}
