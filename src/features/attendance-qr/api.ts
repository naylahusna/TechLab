import { resolveCloudApiBaseUrl } from '../../services/api/cloud';
import { getFirebaseAuth } from '../../services/firebase/auth';
import { developmentServiceUrl } from '../../services/firebase/app';

const apiBase = developmentServiceUrl(
  resolveCloudApiBaseUrl(process.env.EXPO_PUBLIC_ATTENDANCE_API_URL),
);

export type AttendanceSubmitResult = {
  sessionId: string;
  attendanceTime: string | null;
  isLate: boolean;
  lateFeeStatus: 'not-applicable' | 'bill-created' | 'configuration-required' | null;
  billId: string | null;
  lateFeeAmountIdr: number | null;
};

const ATTENDANCE_SUBMIT_TIMEOUT_MS = 30_000;

export async function submitAttendanceToServer(input: {
  sessionId: string;
  classId?: string;
  attendanceCode: string;
  location: { latitude: number; longitude: number; accuracy: number | null };
}): Promise<AttendanceSubmitResult> {
  if (!apiBase) throw new Error('Server presensi belum dikonfigurasi (EXPO_PUBLIC_ATTENDANCE_API_URL).');
  const user = getFirebaseAuth().currentUser;
  if (!user) throw new Error('Silakan login kembali.');
  let response: Response;
  let payload: {
    message?: unknown;
    code?: unknown;
    alreadyRecorded?: unknown;
    sessionId?: unknown;
    attendanceTime?: unknown;
    isLate?: unknown;
    lateFeeStatus?: unknown;
    billId?: unknown;
    lateFeeAmountIdr?: unknown;
  } = {};
  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new Error('Server presensi tidak merespons tepat waktu. Periksa koneksi internet lalu coba lagi.'));
    }, ATTENDANCE_SUBMIT_TIMEOUT_MS);
  });
  const requestPromise = (async () => {
    const idToken = await user.getIdToken();
    const res = await fetch(`${apiBase}/api/attendance/submit-code`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(input),
    });
    const body = (await res.json().catch(() => ({}))) as typeof payload;
    return { res, body };
  })();
  // Prevent unhandled rejection when abort() rejects fetch() after timeoutPromise already settled.
  requestPromise.catch(() => {});
  try {
    const settled = await Promise.race([requestPromise, timeoutPromise]);
    response = settled.res;
    payload = settled.body;
  } catch (error) {
    if (timedOut && error instanceof Error) throw error;
    throw new Error('Tidak dapat terhubung ke server presensi. Periksa koneksi internet lalu coba lagi.');
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    throw new Error(typeof payload.message === 'string' ? payload.message : 'Presensi tidak dapat dicatat.');
  }
  if (payload.alreadyRecorded) throw new Error('Kamu sudah presensi pada sesi ini.');
  const rawFeeStatus = payload.lateFeeStatus;
  const lateFeeStatus =
    rawFeeStatus === 'not-applicable' ||
    rawFeeStatus === 'bill-created' ||
    rawFeeStatus === 'configuration-required'
      ? rawFeeStatus
      : null;
  return {
    sessionId: typeof payload.sessionId === 'string' ? payload.sessionId : input.sessionId,
    attendanceTime: typeof payload.attendanceTime === 'string' ? payload.attendanceTime : null,
    isLate: payload.isLate === true,
    lateFeeStatus,
    billId: typeof payload.billId === 'string' ? payload.billId : null,
    lateFeeAmountIdr:
      typeof payload.lateFeeAmountIdr === 'number' && Number.isFinite(payload.lateFeeAmountIdr)
        ? payload.lateFeeAmountIdr
        : null,
  };
}
